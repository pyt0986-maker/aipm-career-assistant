/**
 * 本地数据层（Feature 1/2 首版 Demo 用）
 *
 * 设计原则：接口按技术设计 v0.3 的 Supabase 表结构命名，未来接后端时
 * 只需替换本文件的实现，UI 组件不动。
 *   - profiles      → 用户档案（按 user_id 隔离）
 *   - user_inputs   → 用户提交的经历内容（type: skill / open_answer）
 *   - 公共表 questions / courses 首版不涉 AI 诊断，暂不建。
 *
 * 跨账号隔离：所有 key 以 user_id 为前缀，A 账号读不到 B 账号数据。
 */

export type Familiarity = "熟悉" | "一般" | "不确定";

export interface SkillItem {
  id: string;
  name: string;
  familiarity: Familiarity;
  example: string; // "一般/不确定"时用户举的行为例子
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

const PREFIX = "aipm-demo";
const SESSION_KEY = `${PREFIX}:session`;

function profileKey(userId: string) {
  return `${PREFIX}:${userId}:profile`;
}
function intakeKey(userId: string) {
  return `${PREFIX}:${userId}:intake`;
}
function assessmentKey(userId: string) {
  return `${PREFIX}:${userId}:assessment`;
}
function planKey(userId: string) {
  return `${PREFIX}:${userId}:plan`;
}

function safeParse<T>(raw: string | null, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

/** 当前登录用户（会话） */
export function getSession(): UserProfile | null {
  if (typeof window === "undefined") return null;
  return safeParse<UserProfile | null>(localStorage.getItem(SESSION_KEY), null);
}

export function setSession(profile: UserProfile | null): void {
  if (typeof window === "undefined") return;
  if (profile) {
    localStorage.setItem(SESSION_KEY, JSON.stringify(profile));
    localStorage.setItem(profileKey(profile.userId), JSON.stringify(profile));
  } else {
    localStorage.removeItem(SESSION_KEY);
  }
}

/** 登录：同名显示名视为同一账号，重新登录恢复其数据 */
export function login(displayName: string): UserProfile {
  const name = displayName.trim();
  const userId = `user_${name.toLowerCase().replace(/\s+/g, "_")}`;
  const existing = safeParse<UserProfile | null>(localStorage.getItem(profileKey(userId)), null);
  const profile: UserProfile = existing ?? {
    userId,
    displayName: name,
    createdAt: new Date().toISOString(),
  };
  setSession(profile);
  return profile;
}

export function logout(): void {
  setSession(null);
}

/** 讲经历：读取该用户的已提交内容 */
export function getIntake(userId: string): IntakeState {
  if (typeof window === "undefined") return { skills: [], openAnswers: [] };
  return safeParse<IntakeState>(localStorage.getItem(intakeKey(userId)), {
    skills: [],
    openAnswers: [],
  });
}

/** 讲经历：保存（只有点「保存并继续」才写入） */
export function saveIntake(userId: string, state: IntakeState): IntakeState {
  const next: IntakeState = { ...state, savedAt: new Date().toISOString() };
  localStorage.setItem(intakeKey(userId), JSON.stringify(next));
  return next;
}

export function clearIntake(userId: string): void {
  localStorage.removeItem(intakeKey(userId));
}

/** 测一测：读取该用户已保存的情境题作答与诊断结果 */
export function getAssessment(userId: string): AssessmentState {
  if (typeof window === "undefined") {
    return { answers: [], results: [], confirmed: false };
  }
  return safeParse<AssessmentState>(localStorage.getItem(assessmentKey(userId)), {
    answers: [],
    results: [],
    confirmed: false,
  });
}

/** 测一测：保存（作答自动保存；诊断结果需点「确认这份报告」才算正式版） */
export function saveAssessment(userId: string, state: AssessmentState): AssessmentState {
  const next: AssessmentState = { ...state, savedAt: new Date().toISOString() };
  localStorage.setItem(assessmentKey(userId), JSON.stringify(next));
  return next;
}

/** 看计划：读取该用户已生成的学习计划与课程反馈历史 */
export function getPlan(userId: string): import("./plan").LearningPlan | null {
  if (typeof window === "undefined") return null;
  return safeParse<import("./plan").LearningPlan | null>(localStorage.getItem(planKey(userId)), null);
}

/** 看计划：保存（换课、确认后写入；下一次生成会读取反馈历史） */
export function savePlan(userId: string, plan: import("./plan").LearningPlan): import("./plan").LearningPlan {
  localStorage.setItem(planKey(userId), JSON.stringify(plan));
  return plan;
}

export function clearPlan(userId: string): void {
  localStorage.removeItem(planKey(userId));
}
