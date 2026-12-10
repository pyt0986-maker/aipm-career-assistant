import { readPlanVersions, recordPlan, type PlanVersions } from "./plan";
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

export type Familiarity = "熟悉" | "一般" | "不确定" | "没接触过";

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
  /** 登录账号原文（邮箱或手机号），用作默认显示名，也用于「恢复账号名」。 */
  account: string;
  /** 当前显示名：自定义名优先，否则等于 account。 */
  displayName: string;
  /** displayName 是否来自用户自定义（而不是登录账号）。 */
  isCustomName: boolean;
  createdAt: string;
}

export interface IntakeState {
  experiences?: import("./experiences").Experience[];
  workChoices?: Record<string,string[]>;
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
  plan: PlanVersions;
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
  plan: readPlanVersions(null),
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

function str(v: unknown): string | undefined {
  return typeof v === "string" && v.trim() ? v.trim() : undefined;
}

/** SDK 的手机号常带 +86；展示时还原成用户熟悉的 11 位。 */
function normalizeAccount(value: string): string {
  const m = /^\+?86\s*(\d{11})$/.exec(value.trim());
  return m ? m[1] : value.trim();
}

/**
 * 把会话用户映射成页面用的展示信息。
 *
 * 关键点：SDK 的 `getSession().user` 被精简过，**不带 email / phone**，
 * 账号要么在 `raw`（TCB 原始对象）里，要么得调 `getUser()` 才拿得到。
 * 所以账号来源按可靠度排序：
 *   1. accountHint —— 用户刚输入的原文（登录当下最准）
 *   2. user.email / user.phone —— getUser() 归一化后的字段
 *   3. raw 里的 email / phone_number / phone
 *   4. 兜底"已登录用户"（只在三条都拿不到时才出现）
 * 账号按用户要求完整展示（是他自己的账号），但不写进任何日志。
 */
function profileFromUser(
  user: {
    id?: string;
    uid?: string;
    email?: string;
    phone?: string;
    name?: string;
    raw?: Record<string, unknown>;
  },
  accountHint?: string | null,
  ownerName?: string | null
): UserProfile {
  const userId = user.id ?? user.uid ?? "unknown";
  const raw = user.raw ?? {};
  const hint = str(accountHint);
  const fromSdk = str(user.email) ?? str(user.phone);
  const fromRaw = str(raw.email) ?? str(raw.phone_number) ?? str(raw.phone);
  const account = normalizeAccount(hint ?? fromSdk ?? fromRaw ?? "已登录用户");
  const custom = str(ownerName);
  return {
    userId,
    account,
    displayName: custom ?? account,
    isCustomName: Boolean(custom),
    createdAt: now(),
  };
}

/**
 * 从云端读取当前用户的进度。会话本身由 SDK 持久化并自动刷新，
 * 所以刷新页面、换设备登录同一账号都能接着用。
 */
export async function bootstrap(
  inputAccountHint?: string
): Promise<{ user: UserProfile | null; progress: Progress }> {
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

  // getSession() 的 user 不带 email/phone，必须用 getUser() 那个接口拿账号。
  // 失败也不影响主流程：profileFromUser 还有 raw 兜底。
  let accountHint: string | null = str(inputAccountHint) ?? null;
  if (!accountHint) {
    try {
      const detail = await cloud.auth.getUser();
      if (!detail.error && detail.data) {
        accountHint = str(detail.data.email) ?? str(detail.data.phone) ?? null;
      }
    } catch {
      // getUser 失败不算错误，账号退回 raw 或兜底显示
    }
  }
  currentUser = profileFromUser(session.user ?? {}, accountHint);
  const { data, error } = await cloud.database
    .from("user_progress")
    .select("id, owner_name, intake, assessment, plan")
    .maybeSingle();

  if (error) {
    setSync("error", `读取云端进度失败：${error.message}`);
    return { user: currentUser, progress: cache };
  }

  if (data) {
    rowId = data.id;
    hasRow = true;
    // 云端存了自定义名字就用它，否则退回账号名
    currentUser = profileFromUser(session.user ?? {}, accountHint, data.owner_name);
    cache = {
      intake: (data.intake as IntakeState) ?? EMPTY_INTAKE,
      assessment: (data.assessment as AssessmentState) ?? EMPTY_ASSESSMENT,
      plan: readPlanVersions(data.plan),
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
  if (currentUser && snapshot !== cache && syncInfo.status === "saved") return flushNow();
  return { ok: syncInfo.status === "saved", message: syncInfo.message };
}

/**
 * 改显示名。名字只存在 user_progress.owner_name，跟账号走、换设备可见。
 * 传空字符串或传账号原文 = 恢复成默认账号名（云端存 null）。
 * 刚登录、云端还没建行时也能改：插入一行只带名字和空进度，不碰其他数据。
 */
export async function renameUser(
  name: string
): Promise<{ ok: boolean; user?: UserProfile; message?: string }> {
  if (!currentUser) return { ok: false, message: "请先登录后再改名" };
  const clean = name.trim().slice(0, 24);
  if (!clean) return { ok: false, message: "名字不能为空" };
  const isDefault = clean === currentUser.account;
  const ownerName = isDefault ? null : clean;

  try {
    const cloud = getCloud();
    const { data: session, error: authError } = await cloud.auth.getSession();
    if (authError || !session) {
      return { ok: false, message: "登录状态已失效，请重新登录后再改名" };
    }
    if (hasRow && rowId !== null) {
      const result = await cloud.database
        .from("user_progress")
        .update({ owner_name: ownerName, updated_at: now() })
        .eq("id", rowId)
        .select("id");
      if (!result.error && Array.isArray(result.data) && result.data.length === 0) {
        return { ok: false, message: "改名被拒绝：这条记录不属于当前账号" };
      }
      if (result.error) return { ok: false, message: `改名失败：${result.error.message}` };
    } else {
      const result = await cloud.database
        .from("user_progress")
        .insert({
          owner_name: ownerName,
          intake: cache.intake,
          assessment: cache.assessment,
          plan: cache.plan,
          updated_at: now(),
        })
        .select("id");
      if (result.error) return { ok: false, message: `改名失败：${result.error.message}` };
      const inserted = Array.isArray(result.data) ? result.data[0] : null;
      if (inserted && typeof (inserted as { id?: unknown }).id === "number") {
        rowId = (inserted as { id: number }).id;
        hasRow = true;
      }
    }
    currentUser = {
      ...currentUser,
      displayName: isDefault ? currentUser.account : clean,
      isCustomName: !isDefault,
    };
    return { ok: true, user: currentUser };
  } catch (e) {
    return { ok: false, message: `改名失败：${e instanceof Error ? e.message : "网络异常"}` };
  }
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

// ---------- 登录：邮箱 / 手机号验证码（email 与 phone 二选一） ----------

export type LoginChannel = "email" | "phone";

type OtpChallenge = {
  channel: LoginChannel;
  recipient: string;
  verificationId: string;
  isExistingUser: boolean;
};
let pendingOtp: OtpChallenge | null = null;

function friendlyAuthError(message: string, channel?: LoginChannel): string {
  if (/not.?enabled|disabled|未打开|未开启/i.test(message)) {
    const what = channel === "phone" ? "手机号" : channel === "email" ? "邮箱" : "验证码";
    return `${what}登录还没在应用管理里开启，请到「设置 → 数据管理 → 应用 → 认证」打开${what}登录。`;
  }
  if (/rate|limit|429|too many/i.test(message)) {
    return "操作太频繁了，请稍等一会再试。";
  }
  return message || "操作失败，请重试";
}

/** 发码：email 与 phone 互斥，由传入字段决定投递渠道。 */
export async function sendLoginCode(
  channel: LoginChannel,
  value: string
): Promise<{ ok: boolean; message?: string }> {
  const input = value.trim();
  if (channel === "email" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input)) {
    return { ok: false, message: "请输入正确的邮箱地址" };
  }
  // 中国大陆号码：11 位、以 1 开头；SDK 会自动归一化成 +86 形式，应用不要重复处理。
  if (channel === "phone" && !/^1\d{10}$/.test(input)) {
    return { ok: false, message: "请输入正确的 11 位手机号" };
  }
  try {
    // email / phone 必须只传一个，SDK 运行时也会校验，这里用两个分支保证不会同时出现。
    const sent = channel === "email"
      ? await getCloud().auth.sendOtp({ email: input })
      : await getCloud().auth.sendOtp({ phone: input });
    if (sent.error) return { ok: false, message: friendlyAuthError(sent.error.message, channel) };
    const data = sent.data as { verificationId: string; isExistingUser: boolean };
    pendingOtp = {
      channel,
      recipient: input,
      verificationId: data.verificationId,
      isExistingUser: data.isExistingUser,
    };
    return { ok: true };
  } catch (e) {
    return { ok: false, message: friendlyAuthError(e instanceof Error ? e.message : "发送失败", channel) };
  }
}

/** 验码并登录/注册。verify 时不重新发码；输错可用同一个 challenge 重试。 */
export async function verifyLoginCode(
  token: string
): Promise<{ ok: boolean; user?: UserProfile; progress?: Progress; message?: string }> {
  const pending = pendingOtp;
  if (!pending) return { ok: false, message: "请先获取验证码" };
  const code = token.trim();
  if (!code) return { ok: false, message: "请输入收到的验证码" };
  try {
    const done = await getCloud().auth.verifyOtp({
      ...(pending.channel === "email" ? { email: pending.recipient } : { phone: pending.recipient }),
      verificationId: pending.verificationId,
      isExistingUser: pending.isExistingUser,
      token: code,
    });
    if (done.error) return { ok: false, message: friendlyAuthError(done.error.message, pending.channel) };
    pendingOtp = null;
    // 把用户刚输的账号传下去，顶栏立刻显示它，不等 getUser 往返
    const restored = await bootstrap(pending.recipient);
    if (!restored.user) return { ok: false, message: "登录成功但没能恢复会话，请刷新页面重试" };
    // 新账号在云端还没有记录时，把游客态填写的内容补写上去。
    if (!hasRow) await flushNow();
    return { ok: true, user: restored.user, progress: getProgress() };
  } catch (e) {
    return { ok: false, message: friendlyAuthError(e instanceof Error ? e.message : "验证失败", pending.channel) };
  }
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
  cache = { ...cache, plan: recordPlan(cache.plan, plan) };
  scheduleFlush();
  return plan;
}

export function clearIntake(): void {
  cache = { ...cache, intake: EMPTY_INTAKE };
  scheduleFlush();
}

export function clearPlan(): void {
  cache = { ...cache, plan: readPlanVersions(null) };
  scheduleFlush();
}
