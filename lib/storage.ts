/**
 * 数据层：真实登录 + 云端持久化。
 *
 * 权威数据源是云端 user_progress 表，按 owner_id 做行级隔离（RLS）。
 * 内存里只保留「当前页面的即时镜像」，用于渲染和秒开；刷新页面时一律
 * 重新从云端读取，不再依赖浏览器 localStorage 冒充已保存。
 *
 * 三条硬规则：
 *  1. 读写用户数据前必须先拿到会话；未登录时不写云端，也不假装保存成功。
 *  2. 客户端永远不传 owner_id，由表上的 DEFAULT auth.uid() 填充，
 *     RLS 的 WITH CHECK 再校验一次，防止伪造他人身份。
 *  3. 写入失败要给出明确提示，不能静默吞掉。
 */
import { getCloud } from "./cloud";
import type { LearningPlan } from "./plan";

export type Familiarity = "熟悉" | "一般" | "不确定";

export interface SkillItem {
  id: string;
  name: string;
  familiarity: Familiarity;
  example: string;
}

export interface OpenAnswer {
  id: string;
  question: string;
  answer: string;
  confirmed: boolean;
}

export interface UserProfile {
  userId: string;
  displayName: string;
  createdAt: string;
}

export interface IntakeState {
  skills: SkillItem[];
  openAnswers: OpenAnswer[];
  savedAt?: string;
}

export interface QuestionAnswer {
  questionId: string;
  answer: string;
  choice?: string;
  skipped: boolean;
}

export interface AssessmentState {
  answers: QuestionAnswer[];
  results: import("./assess").AssessmentResult[];
  confirmed: boolean;
  savedAt?: string;
}

export interface Progress {
  intake: IntakeState;
  assessment: AssessmentState;
  plan: LearningPlan | null;
}

export type SyncStatus = "idle" | "guest" | "saving" | "saved" | "error";
export interface SyncInfo {
  status: SyncStatus;
  message: string;
}

const EMPTY_INTAKE: IntakeState = { skills: [], openAnswers: [] };
const EMPTY_ASSESSMENT: AssessmentState = { answers: [], results: [], confirmed: false };
const EMPTY_PROGRESS: Progress = {
  intake: EMPTY_INTAKE,
  assessment: EMPTY_ASSESSMENT,
  plan: null,
};

/** 当前页面镜像。云端是权威数据源，这里只用于即时渲染。 */
let cache: Progress = { ...EMPTY_PROGRESS };
let currentUser: UserProfile | null = null;
/** 已存在的云端行 id；null 表示还没查过或该用户还没有记录。 */
let rowId: number | null = null;
let hasRow = false;

let syncInfo: SyncInfo = { status: "idle", message: "" };
const listeners = new Set<(info: SyncInfo) => void>();
let flushTimer: ReturnType<typeof setTimeout> | null = null;
let pendingFlush: Promise<void> | null = null;

function setSync(status: SyncStatus, message: string) {
  syncInfo = { status, message };
  listeners.forEach((fn) => fn(syncInfo));
}

export function subscribeSync(fn: (info: SyncInfo) => void): () => void {
  listeners.add(fn);
  fn(syncInfo);
  return () => { listeners.delete(fn); };
}

export function getSyncInfo(): SyncInfo {
  return syncInfo;
}

export function peekUser(): UserProfile | null {
  return currentUser;
}

export function getProgress(): Progress {
  return cache;
}

function now(): string {
  return new Date().toISOString();
}

/** 把会话用户映射成页面用的展示信息，不往日志或界面输出完整邮箱/手机号。 */
function profileFromUser(user: {
  id?: string;
  uid?: string;
  email?: string;
  phone?: string;
  phoneNumber?: string;
  name?: string;
}): UserProfile {
  const userId = user.id ?? user.uid ?? "unknown";
  const rawName = user.name?.trim();
  const label = rawName
    ? rawName
    : user.email
      ? user.email.split("@")[0]
      : "已登录用户";
  return { userId, displayName: label, createdAt: now() };
}

/**
 * 从云端读取当前用户的进度。会话本身由 SDK 持久化并自动刷新，
 * 所以刷新页面、换设备登录同一账号都能接着用。
 */
export async function bootstrap(): Promise<{ user: UserProfile | null; progress: Progress }> {
  const cloud = getCloud();
  const { data: session, error: authError } = await cloud.auth.getSession();
  if (authError || !session) {
    currentUser = null;
    rowId = null;
    hasRow = false;
    cache = { ...EMPTY_PROGRESS };
    setSync("guest", "还没登录，这一遍的内容不会保存");
    return { user: null, progress: cache };
  }

  currentUser = profileFromUser(session.user ?? {});
  const { data, error } = await cloud.database
    .from("user_progress")
    .select("id, intake, assessment, plan")
    .maybeSingle();

  if (error) {
    setSync("error", `读取云端进度失败：${error.message}`);
    return { user: currentUser, progress: cache };
  }

  if (data) {
    rowId = data.id;
    hasRow = true;
    cache = {
      intake: (data.intake as IntakeState) ?? EMPTY_INTAKE,
      assessment: (data.assessment as AssessmentState) ?? EMPTY_ASSESSMENT,
      plan: (data.plan as LearningPlan | null) ?? null,
    };
  } else {
    rowId = null;
    hasRow = false;
    // 老用户在新表上还没有记录时，保留当前页面草稿（可能是刚从游客态登录过来的）
    setSync("idle", "");
  }
  setSync("saved", "已从云端恢复进度");
  return { user: currentUser, progress: cache };
}

/** 把整份进度写回云端。未登录时直接跳过，由调用方给出「先登录」提示。 */
export async function flushNow(): Promise<{ ok: boolean; message?: string }> {
  if (!currentUser) return { ok: false, message: "还没登录，内容不会保存" };
  if (pendingFlush) {
    await pendingFlush;
    return { ok: syncInfo.status !== "error", message: syncInfo.message };
  }

  const snapshot = cache;
  setSync("saving", "正在保存到云端…");
  pendingFlush = (async () => {
    try {
      const cloud = getCloud();
      const { data: session, error: authError } = await cloud.auth.getSession();
      if (authError || !session) {
        setSync("error", "登录状态已失效，请重新登录后保存");
        return;
      }
      const payload = {
        intake: snapshot.intake,
        assessment: snapshot.assessment,
        plan: snapshot.plan,
        updated_at: now(),
      };
      let result: { data: unknown; error: { message: string } | null };
      if (hasRow && rowId !== null) {
        result = await cloud.database
          .from("user_progress")
          .update(payload)
          .eq("id", rowId)
          .select("id");
        // RLS 拦下的更新会返回空数组而不是报错
        if (!result.error && Array.isArray(result.data) && result.data.length === 0) {
          setSync("error", "保存被拒绝：这条记录不属于当前账号");
          return;
        }
      } else {
        result = await cloud.database.from("user_progress").insert(payload).select("id");
        if (!result.error && Array.isArray(result.data) && result.data[0]) {
          rowId = (result.data[0] as { id: number }).id;
          hasRow = true;
        }
      }
      if (result.error) {
        setSync("error", `保存失败：${result.error.message}`);
      } else {
        setSync("saved", `已保存到云端 · ${new Date().toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })}`);
      }
    } catch (e) {
      setSync("error", `保存失败：${e instanceof Error ? e.message : "网络异常"}`);
    } finally {
      pendingFlush = null;
    }
  })();
  await pendingFlush;
  return { ok: syncInfo.status === "saved", message: syncInfo.message };
}

/** 防抖写入：输入停止 500ms 后同步一次，避免每个字都打一次网络请求。 */
function scheduleFlush() {
  if (!currentUser) {
    setSync("guest", "还没登录，这一遍的内容不会保存");
    return;
  }
  if (flushTimer) clearTimeout(flushTimer);
  flushTimer = setTimeout(() => {
    flushTimer = null;
    void flushNow();
  }, 500);
}

// ---------- 登录：邮箱验证码 ----------

type OtpChallenge = { email: string; verificationId: string; isExistingUser: boolean };
let pendingOtp: OtpChallenge | null = null;

function friendlyAuthError(message: string): string {
  if (/not.?enabled|disabled|未打开|未开启/i.test(message)) {
    return "邮箱登录还没在应用管理里开启，请到「设置 → 数据管理 → 应用 → 认证」打开邮箱登录，或改用 WorkBuddy 账号登录。";
  }
  if (/rate|limit|429|too many/i.test(message)) {
    return "操作太频繁了，请稍等一会再试。";
  }
  return message || "操作失败，请重试";
}

export async function sendEmailCode(email: string): Promise<{ ok: boolean; message?: string }> {
  const value = email.trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
    return { ok: false, message: "请输入正确的邮箱地址" };
  }
  try {
    const sent = await getCloud().auth.sendOtp({ email: value });
    if (sent.error) return { ok: false, message: friendlyAuthError(sent.error.message) };
    const data = sent.data as { verificationId: string; isExistingUser: boolean };
    pendingOtp = {
      email: value,
      verificationId: data.verificationId,
      isExistingUser: data.isExistingUser,
    };
    return { ok: true };
  } catch (e) {
    return { ok: false, message: friendlyAuthError(e instanceof Error ? e.message : "发送失败") };
  }
}

export async function verifyEmailCode(
  token: string
): Promise<{ ok: boolean; user?: UserProfile; progress?: Progress; message?: string }> {
  const pending = pendingOtp;
  if (!pending) return { ok: false, message: "请先获取验证码" };
  const code = token.trim();
  if (!code) return { ok: false, message: "请输入收到的验证码" };
  try {
    // 提交验证码时不重新发码；输错可以拿同一个 challenge 重试。
    const done = await getCloud().auth.verifyOtp({
      email: pending.email,
      verificationId: pending.verificationId,
      isExistingUser: pending.isExistingUser,
      token: code,
    });
    if (done.error) return { ok: false, message: friendlyAuthError(done.error.message) };
    pendingOtp = null;
    const restored = await bootstrap();
    if (!restored.user) return { ok: false, message: "登录成功但没能恢复会话，请刷新页面重试" };
    // 新账号在云端还没有记录时，把游客态填写的内容补写上去。
    if (!hasRow) await flushNow();
    return { ok: true, user: restored.user, progress: getProgress() };
  } catch (e) {
    return { ok: false, message: friendlyAuthError(e instanceof Error ? e.message : "验证失败") };
  }
}

/** WorkBuddy 账号登录：由 SDK 生成跳转地址，在同源标签页里打开。 */
export async function startWorkBuddyLogin(): Promise<{ ok: boolean; message?: string }> {
  try {
    const url = new URL(window.location.href);
    url.pathname = "/";
    // 回调参数不能带过去，但应用自己的参数（sharecode 等）必须保留
    for (const key of ["code", "state", "provider", "error"]) url.searchParams.delete(key);
    const { data, error } = await getCloud().auth.signInWithOAuth({
      provider: "workbuddy",
      redirectTo: url.toString(),
    });
    if (error) return { ok: false, message: friendlyAuthError(error.message) };
    if (!data?.url) return { ok: false, message: "没有拿到登录地址，请重试" };
    window.location.assign(data.url);
    return { ok: true };
  } catch (e) {
    return { ok: false, message: friendlyAuthError(e instanceof Error ? e.message : "发起登录失败") };
  }
}

/**
 * 页面启动时处理 OAuth 回调。只在 URL 带 code/error 时调用对应 handler，
 * 普通访问直接走 bootstrap 恢复会话。
 */
export async function handleAuthCallback(): Promise<{
  handled: boolean;
  ok: boolean;
  message?: string;
}> {
  const url = new URL(window.location.href);
  const hasCode = url.searchParams.has("code");
  const hasError = url.searchParams.has("error");
  if (!hasCode && !hasError) return { handled: false, ok: true };

  const provider = url.searchParams.get("provider");
  if (provider !== "workbuddy") {
    return { handled: true, ok: false, message: "登录回调缺少有效的登录方式，请重新登录" };
  }
  const handler = (getCloud().auth as unknown as {
    handleWorkBuddyCallback?: () => Promise<{ error?: { message: string } }>;
  }).handleWorkBuddyCallback;
  if (typeof handler !== "function") {
    return { handled: true, ok: false, message: "当前 SDK 不支持这种登录方式，请改用邮箱验证码" };
  }
  const result = await handler.call(getCloud().auth);
  if (result?.error) {
    return { handled: true, ok: false, message: friendlyAuthError(result.error.message) };
  }
  // 只删回调参数，保留 sharecode 等应用自己的参数
  for (const key of ["code", "state", "provider", "error"]) url.searchParams.delete(key);
  window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
  const restored = await bootstrap();
  if (!restored.user) {
    return { handled: true, ok: false, message: "授权成功但没能恢复会话，请重新登录" };
  }
  return { handled: true, ok: true };
}

export async function logout(): Promise<void> {
  try {
    await getCloud().auth.signOut();
  } catch {
    // 退出失败也要清掉页面状态，避免残留上一个账号的数据
  }
  currentUser = null;
  rowId = null;
  hasRow = false;
  cache = { ...EMPTY_PROGRESS };
  pendingOtp = null;
  if (flushTimer) clearTimeout(flushTimer);
  flushTimer = null;
  setSync("guest", "已退出，这一遍的内容不会保存");
}

// ---------- 页面写入口：同步更新镜像 + 异步写云端 ----------

/** 游客也能继续操作；只有登录后才会真正写云端。 */
export function saveIntake(state: IntakeState): IntakeState {
  const next: IntakeState = { ...state, savedAt: now() };
  cache = { ...cache, intake: next };
  scheduleFlush();
  return next;
}

export function saveAssessment(state: AssessmentState): AssessmentState {
  const next: AssessmentState = { ...state, savedAt: now() };
  cache = { ...cache, assessment: next };
  scheduleFlush();
  return next;
}

export function savePlan(plan: LearningPlan): LearningPlan {
  cache = { ...cache, plan };
  scheduleFlush();
  return plan;
}

export function clearIntake(): void {
  cache = { ...cache, intake: EMPTY_INTAKE };
  scheduleFlush();
}

export function clearPlan(): void {
  cache = { ...cache, plan: null };
  scheduleFlush();
}
