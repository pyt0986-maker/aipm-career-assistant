import type { WeeklyReview } from "./review";
/**
 * 学习计划数据层与本地降级逻辑
 *
 * 职责边界（对齐 TechDesign v0.3 的 AI/程序分工）：
 * - AI（服务端 route.ts）：理解诊断结果和用户的自由文本反馈，决定「选哪门课 / 换哪门课」。
 *   只允许输出课程 ID，不允许输出名称、链接、章节——那些一律由本文件从已核实 courses 表还原。
 * - 程序（本文件）：生成骨架、校验课程 ID 存在、按维度匹配、计算时长预算、渲染前还原真实字段。
 *
 * 无 Key 或 AI 失败时走本地规则：
 * - 计划：按「本次尚未表现 > 部分表现 > 待确认」的优先级挑维度，每维一门课或自主练习。
 * - 换课：按反馈关键词（太难 / 废话多 / 太基础 / 不对口）在同维度候选里换一门。
 *
 * 所有任务总时长受每周预算约束；没有对口课、或换无可换时，用「自主练习」补位。
 */
import type { AssessmentResult } from "./assess";
import { COURSES, coursesForDimension, coursesForSkill, getCourse, isKnownCourse, type Course } from "./courses";

/** 任务来源：AI 决策 / 本地规则 */
export type PlanSource = "ai" | "local-rules";

/** 换课动作 */
export type SwapAction = "swap" | "keep" | "practice";

export interface PlanTask {
  id: string;
  questionId: string;
  dimension: string;
  week: number;
  /** 课程 ID；"practice" 表示自主练习，不占课程库 */
  courseId: string;
  /** 由 courseId 还原的真实字段，渲染只读这些，不读 AI 输出 */
  title: string;
  url: string;
  owner: string;
  verifiedChapter: string;
  verifiedAt: string;
  minutes: number;
  timing?: { courseId: string; watch: number; basis: string };
  level: "入门" | "进阶" | "练习";
  pace: "紧凑" | "平缓" | "自主";
  /** AI 或本地规则给出的推荐理由 */
  reason: string;
  /** 该任务对应的下一步练习 */
  exercise: string;
  source: PlanSource;
  /** 用户是否对这条任务提过反馈 */
  feedbackCount: number;
  /** 该任务放不下当前周期的时长预算——界面要如实提示，不能偷偷塞进去 */
  overBudget?: boolean;
}

export interface PlanFeedbackRecord {
  id: string;
  taskId: string;
  questionId: string;
  text: string;
  action: SwapAction;
  reason: string;
  beforeCourseId: string;
  afterCourseId: string;
  source: PlanSource;
  createdAt: string;
}

/** 用户对整份计划提的意见（不是单门课的意见），原文保留，可回看 */
export interface PlanNote {
  id: string;
  text: string;
  createdAt: string;
}

export interface LearningPlan {
  weekNumber?: number;
  confirmedAt?: string;
  reviews?: WeeklyReview[];
  /** 针对整份计划的整体意见历史；单门课的意见在 feedbacks 里 */
  planNotes?: PlanNote[];
  id: string;
  createdAt: string;
  weeklyHours: number;
  weeks: number;
  weeklyGoal?: string;
  tasks: PlanTask[];
  backlog?: PlanTask[];
  feedbacks: PlanFeedbackRecord[];
  confirmed: boolean;
  source: PlanSource;
  summary: string;
}

export interface PlanVersions {
  confirmedPlan: LearningPlan | null;
  draft: LearningPlan | null;
}

export function readPlanVersions(saved: PlanVersions | LearningPlan | null): PlanVersions {
  if (saved && "confirmedPlan" in saved) return saved;
  return { confirmedPlan: saved?.confirmed ? saved : null, draft: saved?.confirmed ? null : saved };
}

export function recordPlan(previous: PlanVersions, plan: LearningPlan): PlanVersions {
  return plan.confirmed ? { confirmedPlan: plan, draft: previous.confirmedPlan?.id === plan.id ? previous.draft : null } : { ...previous, draft: plan };
}

/** 技能的熟悉程度；null = 用户没有勾选这项技能（待确认） */
export type SkillFamiliarity = "熟悉" | "一般" | "不确定";
export interface SkillPreference {
  name: string;
  familiarity: SkillFamiliarity | null;
  /** 用户举的实际例子（任何熟悉度都可填），供计划引用真实场景 */
  example?: string;
  group?: string;
}

/** 计划生成请求（前端 → 服务端） */
export interface PlanRequest {
  workBackground?: {choices:{question:string;selected:string[]}[];summary?:string};
  foundationAnswers?: Record<string,string>;
  reviewContext?: { goal:string; preference:string; judgement:string; evidence:string; progress?: {courseId:string;dimension:string;exercise:string;status:string}[] };
  excludedCourseIds?: string[];
  weeklyHours: number;
  weeks: number;
  weeklyGoal?: string;
  results: Pick<AssessmentResult, "questionId" | "dimension" | "status" | "gap" | "nextExercise">[];
  /** 已确认的纠正文本，作为补充证据 */
  corrections?: string[];
  /** 用户点的技能标签及熟悉度，用于安排技能练习（没勾选的技能不排期） */
  skills?: SkillPreference[];
  /** 前端实时搜到的自定义技能课程（只传 bvid，服务端会重新核实，不信任前端字段） */
  extraCourses?: { bvid: string; skill: string }[];
  /** 用户对上一版「整份计划」的整体意见；只用于 AI 选课决策，原文由前端保留 */
  planNote?: string;
}

/** 换课请求（前端 → 服务端） */
export interface SwapRequest {
  task: PlanTask;
  feedback: string;
  /** 用户已提过的反馈，避免反复换同一门 */
  history: string[];
  checkpoint?: string;
}

const PRIORITY: Record<string, number> = {
  本次尚未表现: 0,
  部分表现: 1,
  待确认: 2,
  已表现: 3,
};

/** 用户反馈关键词 → 换课偏好 */
export interface SwapPreference {
  harder: boolean;
  easier: boolean;
  fasterPace: boolean;
  slowerPace: boolean;
  offTopic: boolean;
}

export function parseFeedback(text: string): SwapPreference {
  const t = (text || "").toLowerCase();
  return {
    harder: /太基础|太简单|早会了|太浅|进阶|深一点|不够深/.test(t),
    easier: /太难|听不懂|看不懂|跟不上|基础差|门槛高|太复杂/.test(t),
    fasterPace: /废话|啰嗦|啰唆|太慢|拖沓|水分|讲得慢|节奏慢/.test(t),
    slowerPace: /太快|跟不上节奏|讲太快/.test(t),
    offTopic: /不对口|不相关|行业|用不上|没用|不实用/.test(text || ""),
  };
}

/** 本地换课：在同维度候选里按反馈挑一门，挑不出就转自主练习 */
export function swapCandidates(task: PlanTask, history: string[]) {
  let list: Course[];
  if (task.questionId === "weekly-goal") {
    // 自选目标任务的 dimension 形如「本周自选目标 · excel」
    const goal = task.dimension.split("·").slice(1).join("·").trim() || task.reason;
    list = coursesForSkill(goal);
  } else if (task.dimension.startsWith("技能·")) {
    list = coursesForSkill(task.dimension.slice(3));
  } else {
    list = coursesForDimension(task.questionId);
  }
  return list.filter(c => c.id !== task.courseId && !history.includes(c.id));
}

export function localSwap(
  task: PlanTask,
  feedback: string,
  history: string[]
): { action: SwapAction; courseId: string; reason: string } {
  const pref = parseFeedback(feedback);
  const candidates = swapCandidates(task, history);

  let picked: Course | undefined;
  if (/分节|分集|分段/.test(feedback)) picked = candidates.find(c => c.episodeCount > 1);
  else if (pref.easier) picked = candidates.find((c) => c.level === "入门");
  else if (pref.harder) picked = candidates.find((c) => c.level === "进阶");
  else if (pref.fasterPace) picked = candidates.find((c) => c.pace === "紧凑");
  else if (pref.slowerPace) picked = candidates.find((c) => c.pace === "平缓");
  else if (pref.offTopic) picked = candidates[0];
  else picked = candidates[0]; // 未识别的反馈：也换一门，回应"我调整了"

  if (picked) {
    return {
      action: "swap",
      courseId: picked.id,
      reason: describeSwap(picked, pref),
    };
  }
  return {
    action: "practice",
    courseId: "practice",
    reason:
      "这个维度目前没有其他已核实的课程可换，我把这项改成自主练习——照题目里的练习要求自己写一遍，比反复看同一门课更管用。",
  };
}

function describeSwap(course: Course, pref: SwapPreference): string {
  const hits: string[] = [];
  if (pref.easier) hits.push("换成更入门的");
  if (pref.harder) hits.push("换成更进阶的");
  if (pref.fasterPace) hits.push("换成节奏更紧凑的");
  if (pref.slowerPace) hits.push("换成讲得慢一些的");
  if (pref.offTopic) hits.push("换一门更贴这个能力的");
  if (hits.length === 0) hits.push("换一门");
  return `${hits.join("、")}《${course.title}》，同样经过核实，起始章节：${course.verifiedChapter}。`;
}

/** 校验 AI 输出的课程 ID：不存在 / 维度不匹配 → 降级为自主练习 */
export function validateCourseChoice(
  courseId: string,
  questionId: string,
  allowedIds?: string[]
): { courseId: string; valid: boolean } {
  if (courseId === "practice") return { courseId: "practice", valid: true };
  if (!isKnownCourse(courseId)) return { courseId: "practice", valid: false };
  if (allowedIds && !allowedIds.includes(courseId)) return { courseId: "practice", valid: false };
  const course = getCourse(courseId)!;
  if (!course.dimensions.includes(questionId)) return { courseId: "practice", valid: false };
  return { courseId, valid: true };
}

/** 用课程 ID 还原真实字段——渲染唯一的课程信息来源 */
export function taskTime(task: PlanTask) {
  const linked = task.timing?.courseId === task.courseId ? task.timing : undefined;
  const watch = task.courseId === "practice" ? 0 : Math.min(task.minutes, linked?.watch ?? Math.floor(task.minutes / 2));
  return { watch, practice: task.minutes - watch };
}

function estimateTask(task: PlanTask, request: PlanRequest, limit: number): PlanTask {
  const course = getCourse(task.courseId);
  const intro = task.level === "进阶" ? 25 : 15;
  const duration = course?.episodeCount === 1 ? course.minutes : undefined;
  const plannedWatch = task.courseId === "practice" ? 0 : Math.min(duration ?? intro, task.level === "进阶" ? 35 : 25);
  const exercise = task.exercise;
  let practice = 20;
  let activity = "完成一个上手练习";
  if (/三张测试卡|三条模拟访谈|三个有参考答案|评测集|可点击|原型页面/.test(exercise)) {
    practice = 50;
    activity = "制作并检验一组样例或原型";
  } else if (/修改前后|两版|修订稿|演示|三栏/.test(exercise)) {
    practice = 35;
    activity = "演示、整理材料或比较两版产出";
  } else if (/核对|标出|验证/.test(exercise)) {
    practice = 25;
    activity = "逐项核对并记录依据";
  }
  const beginner = request.skills?.some(s=>task.dimension.includes(s.name) && s.familiarity==="不确定");
  if (beginner) practice += 10;
  const minutes = Math.min(plannedWatch + practice,limit);
  const watch = Math.round(minutes * plannedWatch / (plannedWatch + practice));
  const viewing = plannedWatch ? (duration ? "参考单集时长 "+duration+" 分钟" : "章节时长待核实，按难度预留观看时间") : "自主练习";
  const basis = viewing+"；实操按「"+activity+"」估算"+(beginner?"，含首次上手时间":"")+
    (minutes < plannedWatch + practice ? "。本次按可用时间分段，未完成可接着做" : "");
  return {...task,minutes,timing:{courseId:task.courseId,watch,basis}};
}

export function hydrateTask(
  task: Pick<PlanTask, "id" | "questionId" | "dimension" | "week" | "courseId" | "reason" | "exercise" | "source">,
  feedbackCount = 0
): PlanTask {
  if (task.courseId === "practice") {
    return {
      ...task,
      title: "自主练习",
      url: "",
      owner: "",
      verifiedChapter: "",
      verifiedAt: "",
      minutes: 30,
      level: "练习",
      pace: "自主",
      feedbackCount,
    };
  }
  const course = getCourse(task.courseId);
  if (!course) {
    // 兜底：理论上 validateCourseChoice 已拦截，这里再防一层，绝不渲染编造字段
    return hydrateTask({ ...task, courseId: "practice" }, feedbackCount);
  }
  return {
    ...task,
    title: course.title,
    url: course.url,
    owner: course.owner,
    verifiedChapter: course.verifiedChapter,
    verifiedAt: course.verifiedAt,
    minutes: course.minutes ?? Math.max(20, Math.round(90 / Math.max(1, course.episodeCount))),
    level: course.level,
    pace: course.pace,
    feedbackCount,
  };
}

/**
 * 按技能熟悉度生成技能练习任务。
 *
 * 规则（用户明确要求）：标「不确定」→练最多；「一般」次之；「熟悉」不重复安排。
 * 用「时长 + 名额」两个维度同时体现强弱：不确定 30 分钟/项且名额最多，熟悉不单独排。
 *
 * 每项技能绑一门「已核实的对口课程」：课程库按 SKILL_GROUPS 标签挂课，
 * 用户补充的自定义技能由服务端实时搜索并核实后注册。课程 ID 只来自课程库，
 * 名称/链接/章节一律由 hydrateTask 还原，绝不编造。
 * minutes 仍是按熟悉度分层的「本周投入时长」，课程全片多久会在理由里如实写明。
 * 查不到对口课就退回「自主练习」。
 */
export function buildSkillTasks(
  skills: SkillPreference[] = [], excluded: string[] = []
): { tasks: PlanTask[]; omitted: number } {
  const rank = (f: SkillFamiliarity | null) =>
    f === "不确定" ? 0 : f === "一般" ? 1 : 2;   // 不确定最弱，熟悉最强
  const CAP = [4, 2, 0];         // 不确定 / 一般 / 熟悉 的名额
  const MINUTES = [30, 20, 0];
  const LABEL = ["标了「不确定」", "标了「一般」", "标了「熟悉」"];

  const sorted = [...skills].sort((a, b) => rank(a.familiarity) - rank(b.familiarity));
  const used = [0, 0, 0];
  const usedCourses = new Set<string>();
  const tasks: PlanTask[] = [];
  let omitted = 0;

  for (const s of sorted) {
    const name = s.name?.trim();
    if (!name || s.familiarity == null) continue;
    const r = rank(s.familiarity);
    if (r === 2 || used[r] >= CAP[r] || tasks.length >= 6) {
      omitted++;
      continue;
    }
    used[r]++;

    // 优先选这门技能里还没被别的任务用掉的课，避免整份计划反复推同一门
    const candidates = coursesForSkill(name).filter(c => !excluded.includes(c.id));
    const course = candidates.find((c) => !usedCourses.has(c.id)) ?? candidates[0];
    if (course) usedCourses.add(course.id);
    const minutes = MINUTES[r];
    const courseNote = course ? "从「"+course.verifiedChapter+"」开始。" : "用自己的一个真实案例练习。";

    tasks.push({
      ...hydrateTask({
        id: `skill_${tasks.length}_${encodeURIComponent(name).slice(0, 12)}`,
        questionId: `skill_${tasks.length}`,
        dimension: `技能·${name}`,
        week: 1,
        courseId: course?.id ?? "practice",
        source: "local-rules",
        reason: `你在这项技能上${LABEL[r]}，所以安排了${r === 0 ? "最多" : "一次"}上手练习${r === 0 ? "——先补不确定的" : ""}。${courseNote}`,
        exercise: course
          ? `照着《${course.title}》的 P1 做一遍，再用「${name}」完成一件自己手头的小事，记下卡在哪一步。`
          : `用「${name}」做一件你手头真实的小事：写下具体步骤、用到了什么、卡在哪里。`,
      }),
      minutes,
    });
  }
  return { tasks, omitted };
}

/** 自选目标练习时长：最多 30 分钟，但不能超过用户给的一周预算，否则会被排进候补清单。 */
export function goalPracticeMinutes(weeklyHours: number): number {
  return Math.min(30, Math.max(1, Math.round(weeklyHours * 60)));
}

/**
 * 程序算出来的事实：自选目标最终排的是「已核实课程」还是「自主练习」。
 * 摘要不能交给模型声称，否则会出现「推荐了课却写预留练习」这种对不上的表述。
 */
export function goalSummaryText(tasks: PlanTask[], backlog: PlanTask[], goalText?: string): string {
  const goal = goalText?.trim();
  if (!goal) return "";
  // 周复盘确认的目标走 review-goal，普通自选目标走 weekly-goal，两者都要统计
  const isGoal = (x: PlanTask) => x.questionId === "weekly-goal" || x.questionId === "review-goal";
  if (goalTopics(goal).length > 1) {
    return [...tasks,...backlog].filter(isGoal).map(t =>
      t.dimension+"："+(t.courseId==="practice"?"暂无已核实课程，安排练习":t.title)+
      (t.week ? "（第"+t.week+"周）" : "（待安排）")).join("；")+"。";
  }
  const t = tasks.find(isGoal) ?? backlog.find(isGoal);
  if (!t || !tasks.includes(t)) return `你的自选目标「${goal}」暂时放不进当前时间预算，已放进待安排清单。`;
  if (t.week > 1) return `自选目标「${goal}」已排在第 ${t.week} 周，预计 ${t.minutes} 分钟。`;
  if (t.courseId !== "practice") {
    return `已为你的自选目标「${goal}」找到已核实课程，本周先投入 ${t.minutes} 分钟。`;
  }
  return `已为你的自选目标预留 ${t.minutes} 分钟练习；暂时没找到已核实的对口课程，先安排自主练习。`;
}

/**
 * 程序校验 AI 摘要：模型只看得到诊断维度课，看不到技能课与自选目标的实际排期，
 * 不许它声称「课程库没有某课 / 改成自主练习 / 总投入几分钟 / 没给某项排课」。
 * 命中任一事实性断言就整段丢弃，改用程序算出来的兜底句。
 */
export function sanitizePlanSummary(raw: string | undefined | null, dimensions: string[]): string {
  const fallback = dimensions.length
    ? `按诊断结果，优先补 ${dimensions.join("、")}。`
    : "按诊断结果生成本周计划。";
  const text = String(raw ?? "").trim();
  if (!text) return fallback;
  const forbidden = /课程库|没有[^，。；]{0,12}课程|自主练习|自选目标|总投入|\d+\s*分钟|暂不排课|不排课|只安排|本周目标|以[^，。]{0,8}为主/;
  return forbidden.test(text) ? fallback : text.slice(0, 200);
}

/** 把用户主动选择的目标安排在第一周，并从同一份时间预算中扣除。 */
type Stage = { skill:string; needs:string[]; names:string[]; exercise:string };
const curriculum: Stage[] = [
  {"skill": "AI 工具应用", "needs": [], "names": [], "exercise": "用同一段文字试两种提问，比较输出。"},
  {"skill": "AI 场景判断", "needs": ["AI 工具应用"], "names": [], "exercise": "区分固定规则计算和开放文本归纳。"},
  {"skill": "提示词编写", "needs": ["AI 工具应用"], "names": ["提示词"], "exercise": "把任务、输入和输出要求写清楚。"},
  {"skill": "AI 输出核查", "needs": ["AI 工具应用"], "names": [], "exercise": "用原文逐条检查回答。"},
  {"skill": "效果评测与评测集", "needs": ["AI 输出核查"], "names": ["评测集"], "exercise": "用同一批样例比较两版回答。"},
  {"skill": "知识库问答", "needs": ["AI 输出核查"], "names": ["RAG", "检索增强"], "exercise": "先找支持答案的原文，再生成回答。"},
  {"skill": "AI 智能体", "needs": ["AI 工具应用"], "names": ["Agent"], "exercise": "区分聊天建议和实际工具执行记录。"},
  {"skill": "模型选型与成本", "needs": ["AI 场景判断", "效果评测与评测集"], "names": ["模型选型"], "exercise": "在同一批任务上比较质量和成本。"},
  {"skill": "AI 编程", "needs": ["AI 智能体"], "names": ["Vibe Coding", "Web Coding", "Vibecoding", "Codex", "Cursor", "氛围编程"], "exercise": "交给智能体一个小改动并检查文件。"},
  {"skill": "需求调研", "needs": [], "names": [], "exercise": "从真实经历中写清谁在何时遇到什么困难。"},
  {"skill": "用户访谈", "needs": ["需求调研"], "names": [], "exercise": "用开放问题询问最近一次实际经历。"},
  {"skill": "竞品分析", "needs": ["需求调研"], "names": [], "exercise": "用同一个用户任务比较两种产品。"},
  {"skill": "PRD 撰写", "needs": ["需求调研"], "names": ["PRD", "需求文档"], "exercise": "为一条需求写出可检查的验收条件。"},
  {"skill": "流程图与信息架构", "needs": ["需求调研"], "names": ["流程图", "信息架构"], "exercise": "画出用户从入口到完成任务的关键步骤。"},
  {"skill": "原型设计", "needs": ["流程图与信息架构"], "names": ["交互原型"], "exercise": "用可点击草图演示一条完整流程。"},
  {"skill": "数据分析", "needs": ["Excel / 表格处理"], "names": [], "exercise": "按统一口径比较两组数据并解释差异。"},
  {"skill": "Excel / 表格处理", "needs": [], "names": ["Excel", "表格处理"], "exercise": "区分每行记录和每列字段。"},
  {"skill": "Xmind 思维导图", "needs": [], "names": ["Xmind", "思维导图"], "exercise": "把问题分成主题和子问题。"},
  {"skill": "Axure 原型", "needs": ["流程图与信息架构"], "names": ["Axure"], "exercise": "连接两个原型页面并验证跳转。"},
  {"skill": "Figma", "needs": ["流程图与信息架构"], "names": [], "exercise": "用两个画面表达操作前后的状态。"},
  {"skill": "SQL 取数", "needs": ["Excel / 表格处理"], "names": ["SQL"], "exercise": "用筛选条件从表里取出所需记录。"},
  {"skill": "多维表格", "needs": ["Excel / 表格处理"], "names": [], "exercise": "用关联字段连接任务和负责人。"},
  {"skill": "Jira / TAPD", "needs": ["项目推进"], "names": ["Jira", "TAPD"], "exercise": "把任务拆成可跟踪的工单。"},
  {"skill": "汇报材料", "needs": ["向上汇报"], "names": ["PPT"], "exercise": "把结论、依据和需要的决定放在一页。"},
  {"skill": "指标与埋点", "needs": [], "names": [], "exercise": "说清一次完成事件的触发条件与统计口径。"},
  {"skill": "A/B 测试", "needs": ["指标与埋点", "数据分析"], "names": ["AB测试", "A/B测试"], "exercise": "比较两组同口径指标并说明分组办法。"},
  {"skill": "数据看板", "needs": ["指标与埋点", "数据分析"], "names": [], "exercise": "为一个决策选择指标并展示趋势。"},
  {"skill": "用户行为分析", "needs": ["指标与埋点", "数据分析"], "names": [], "exercise": "用行为记录找出流失发生在哪一步。"},
  {"skill": "跨部门协作", "needs": [], "names": [], "exercise": "确认各方目标、责任人和交付物。"},
  {"skill": "项目推进", "needs": ["跨部门协作"], "names": [], "exercise": "拆任务，明确依赖、负责人和期限。"},
  {"skill": "复盘总结", "needs": ["项目推进"], "names": [], "exercise": "对照目标和实际结果找出偏差。"},
  {"skill": "流程优化", "needs": ["复盘总结"], "names": [], "exercise": "围绕一次重复卡点修改流程并验证。"},
  {"skill": "向上汇报", "needs": ["跨部门协作"], "names": [], "exercise": "用结论和依据提出需要主管决定的事项。"},
 ];
const normalizeGoal = (text:string) => text.toLowerCase().replace(/\s+/g,"");
function targetsFor(goal:string, skills:SkillPreference[]) {
  const text=normalizeGoal(goal);
  return curriculum.filter(stage => [stage.skill,...stage.names].some(n=>text.includes(normalizeGoal(n))) ||
    skills.some(s=>s.name===stage.skill && s.familiarity && s.familiarity!=="熟悉"));
}

export function requiredFoundations(goal:string, skills:SkillPreference[]=[]) {
  const ordered = new Set<Stage>();
  function visit(stage:Stage) {
    for (const name of stage.needs) {
      const parent=curriculum.find(s=>s.skill===name)!;
      if (ordered.has(parent) || skills.some(s=>s.name===name && s.familiarity==="熟悉")) continue;
      visit(parent);
      ordered.add(parent);
    }
  }
  targetsFor(goal,skills).forEach(visit);
  return [...ordered].map(stage => {
    const correct=stage.exercise;
    const distractor=curriculum[(curriculum.indexOf(stage)+5)%curriculum.length].exercise;
    return {skill:stage.skill,title:"前置基础："+stage.skill,exercise:correct,
      question:"要练习「"+stage.skill+"」，哪一种做法更合适？",correct,
      options:curriculum.indexOf(stage)%2 ? [correct,distractor] : [distractor,correct]};
  });
}

type SkillItemDef = { name: string; desc?: string };

export const SKILL_GROUPS: { label: string; hint: string; items: SkillItemDef[] }[] = [
  {
    label: "AI 应用能力",
    hint: "AI PM 区别于通用产品岗的部分",
    items: [
      { name: "AI 工具应用", desc: "ChatGPT、DeepSeek 这类工具，日常真的在用" },
      { name: "AI 场景判断", desc: "能判断什么事该交给 AI、什么事不能" },
      { name: "提示词编写", desc: "把要求写清楚，让 AI 按你的格式输出" },
      { name: "AI 输出核查", desc: "会核对 AI 说得对不对，不当成事实直接用" },
      { name: "效果评测与评测集", desc: "准备一批题，检验 AI 答得好不好" },
      { name: "知识库问答", desc: "让 AI 先查你的资料再回答，少瞎编（业内叫 RAG）" },
      { name: "AI 智能体", desc: "让 AI 自己分几步、调用工具把事做完（业内叫 Agent）" },
      { name: "模型选型与成本", desc: "知道什么任务用哪个模型、大概花多少钱" },
      { name: "AI 编程", desc: "用大白话让 AI 写出能跑的网页（Vibe Coding / Web Coding）" },
    ],
  },
  {
    label: "产品核心能力",
    hint: "三条岗位样本反复出现的通用要求",
    items: [
      { name: "需求调研", desc: "从用户和数据里弄清真实需求" },
      { name: "用户访谈", desc: "一对一问出对方真实怎么做的" },
      { name: "竞品分析" },
      { name: "PRD 撰写", desc: "把要做什么写清楚，开发能照着做" },
      { name: "流程图与信息架构", desc: "画出流程怎么走、页面怎么组织" },
      { name: "原型设计", desc: "画出能点的界面草图" },
      { name: "数据分析", desc: "看数据找原因、下结论" },
    ],
  },
  {
    label: "工具与软件",
    hint: "面试里最常被问「会不会用」的一类",
    items: [
      { name: "Excel / 表格处理", desc: "函数、透视表、清洗数据" },
      { name: "Xmind 思维导图", desc: "拆结构、理清需求分支" },
      { name: "Axure 原型" },
      { name: "Figma", desc: "界面设计、标注交付" },
      { name: "SQL 取数", desc: "自己写查询把数据拉出来" },
      { name: "多维表格", desc: "飞书 / 钉钉，用来管需求、管排期" },
      { name: "Jira / TAPD", desc: "提需求、跟进度" },
      { name: "汇报材料", desc: "PPT 讲结论，不是念流水账" },
    ],
  },
  {
    label: "数据与实验",
    hint: "「这个方案到底有没有用」要靠这些验证",
    items: [
      { name: "指标与埋点", desc: "定指标，记录用户真实行为" },
      { name: "A/B 测试", desc: "两版对比，看哪个更好" },
      { name: "数据看板", desc: "把关键数据做成一眼能看懂的图" },
      { name: "用户行为分析", desc: "看用户在哪一步走掉、为什么" },
    ],
  },
  {
    label: "协作与推进",
    hint: "把方案落地的推进能力",
    items: [
      { name: "跨部门协作" },
      { name: "项目推进", desc: "拆任务、盯节点、解决卡点" },
      { name: "复盘总结" },
      { name: "流程优化" },
      { name: "向上汇报", desc: "讲结论和取舍，不是汇报过程" },
    ],
  },
];

export function goalTopics(text: string) {
  return [...new Set(text.split(/[、，,。；;\n]+/).map(part => part.trim()
    .replace(/^(?:我想先学|我想学|我想要学|先学习|先学)/, "")
    .replace(/(?:这些|这几项)$/, "").trim()).filter(Boolean))];
}

export function scheduleWithGoal(tasks: PlanTask[], req: PlanRequest) {
  const goal = req.weeklyGoal?.trim();
  function arrange(items: PlanTask[]) {
    const basics = requiredFoundations(goal ?? "",req.skills).filter(f=>req.foundationAnswers?.[f.skill] !== f.correct);
    const prerequisites = basics.map(f=>{
      const minutes = Math.min(20,goalPracticeMinutes(req.weeklyHours));
      const course = coursesForSkill(f.skill).find(c=>!req.excludedCourseIds?.includes(c.id) && c.level==="入门");
      const task = hydrateTask({id:"foundation-"+f.skill,questionId:"foundation-"+f.skill,dimension:"技能·"+f.skill,week:1,
        courseId:course?.id ?? "practice",reason:"前置基础："+f.skill+"。先完成这一步，再进入目标实践。",exercise:f.exercise,source:"local-rules"});
      return {...task,minutes};
    });
    const remaining = items.filter(t=>!prerequisites.some(p=>p.dimension===t.dimension && t.id.startsWith("skill_")));
    const tasks: PlanTask[] = [], backlog: PlanTask[] = [];
    const seen = new Set<string>();
    const groups = Array.from({length:req.weeks}, () => new Set<string>());
    const minutes = groups.map(() => 0);
    const budget = Math.round(req.weeklyHours * 60);
    const goals = remaining.filter(t => ["weekly-goal","review-goal"].includes(t.questionId));
    const goalNeeds = new Set(requiredFoundations(goal ?? "", []).map(f => f.skill));
    const first = prerequisites.filter(t => goalNeeds.has(t.dimension.slice(3)));
    const ordered = [...first,...goals,...prerequisites.filter(t => !first.includes(t)),...remaining.filter(t => !goals.includes(t))];
    const progress = req.reviewContext?.progress ?? [];
    const resumed = progress.filter(p=>p.status==="完成一部分" || p.status==="没开始").map((p,i)=>
      hydrateTask({id:"resume-"+i,questionId:"resume-"+i,dimension:p.dimension,week:1,courseId:p.courseId,
        reason:p.status==="完成一部分" ? "上周已完成一部分，从上次停下的位置继续。" : "上周尚未开始，本周保留这项练习。",
        exercise:p.exercise,source:"local-rules"}));
    for (const done of progress.filter(p=>p.status==="完成")) {
      const url = getCourse(done.courseId)?.url;
      if (url) seen.add(url);
    }
    if (progress.length && !resumed.length && !goals.length) {
      const completed = progress[0];
      ordered.unshift(hydrateTask({id:"review-application",questionId:"review-application",
        dimension:completed.dimension,week:1,courseId:"practice",source:"local-rules",
        reason:"上周已提交完成记录，本周换一个案例检验能否独立应用。",
        exercise:"换一份材料独立完成上周的练习："+completed.exercise+"。对比两次结果，记录一处差异。"}));
    }
    ordered.unshift(...resumed);
    const productReady = req.results.some(r => r.questionId === "q1" && r.status === "已表现");
    const reportedSkills = (req.skills ?? []).filter(s=>s.example?.trim() || s.familiarity==="熟悉" || s.familiarity==="一般");
    const actions = req.workBackground?.choices?.find(c=>c.question.includes("亲手做过"))?.selected ?? [];
    const useInterview = reportedSkills.some(s=>["需求调研","用户访谈"].includes(s.name)) ||
      actions.includes("收集意见或处理投诉") || productReady;
    // Self-report only chooses a context for practice. Assessment and AI prerequisites use answers.
    const otherContext = req.workBackground?.summary?.trim() || actions[0] || reportedSkills[0]?.name;
    const aiReady = ["q5","q6"].every(id => req.results.some(r => r.questionId === id && r.status === "已表现"));
    const scenario = useInterview ? "用一条已有的访谈记录" : "用一个生活中遇到的小问题";
    // Future exercises build on the previous deliverable. A planned week is not evidence of mastery.
    if (!aiReady && req.results.some(r => ["q5","q6"].includes(r.questionId))) {
      const stages = [
        ["提示词编写", scenario+"，写清任务、输入和所需输出，保存第一次回答。"],
        ["AI 输出核查", "把上一步的回答与原始材料逐句比较，标出一处有依据和一处待核实的说法。"],
        ["效果评测与评测集", "针对上一步的问题修改提问，自己准备三个有参考答案的例子，对比两版结果。"],
        ["效果评测与评测集", "自己准备三个有参考答案的例子，检验修改是否对新例子也有效。"],
      ];
      for (let week = 2; week <= req.weeks; week++) {
        const [skill, exercise] = stages[Math.min(week-2,stages.length-1)];
        const course = week <= stages.length+1 ? coursesForSkill(skill).find(c=>c.level==="入门" &&
          !req.excludedCourseIds?.includes(c.id) && !ordered.some(t=>t.courseId===c.id)) : undefined;
        ordered.push({...hydrateTask({id:"progression-"+week,questionId:"progression-"+week,
          dimension:"技能·"+skill,week,courseId:course?.id ?? "practice",source:"local-rules",
          reason:"先检查上一阶段的作品，再用它完成本周练习。",exercise:week>5 ?
            "换一个真实案例，复测上周发现的问题，并记录仍然失败的情况。" : exercise}),minutes:20});
      }
    }
    const skillWeek = new Map<string,number>();
    for (const candidate of ordered) {
      let t = candidate;
      const skillName = t.dimension.replace(/^技能·/, "");
      const isAi = ["q5","q6"].includes(t.questionId) || SKILL_GROUPS[0].items.some(i =>
        i.name===skillName || getCourse(t.courseId)?.skills.includes(i.name));
      if (!aiReady && isAi && t.level==="进阶") {
        const topic = t.questionId==="q5" ? "AI 工具应用" : t.questionId==="q6" ? "AI 输出核查" : skillName;
        const intro = coursesForSkill(topic).find(c => c.level==="入门" && !seen.has(c.url) && !req.excludedCourseIds?.includes(c.id));
        t = {...hydrateTask({...t,courseId:intro?.id ?? "practice",reason:"AI 基础尚待验证，先从入门任务开始。",
          exercise:t.questionId==="q5" ? scenario+"，分别说明哪一步适合交给 AI、哪一步由人核对。" : t.exercise}),minutes:t.minutes};
      }
      // Use the task being taught, even when group limits move it to a later week.
      const topic = t.dimension.replace(/^技能·/, "");
      const lessons: Record<string,[RegExp,string,string]> = {
        "理解需求":[/需求|访谈|提问|调研/,"请一个人演示一件卡住的小事。记下他原本想做什么、卡在哪一步、你准备怎样验证。","从访谈记录挑一句原话，写下需求假设，以及可能推翻它的证据。"],
        "AI 场景判断":[/场景|DeepSeek|入门|AI工具/i,"选一个生活问题，用 AI 拟一份建议，列出可以交给 AI 的一步和必须自己核对的一步。","用一段模拟访谈记录让 AI 提取一个需求，交付「用户原话、AI 推断、需要追问」三栏。"],
        "AI 输出核查":[/核查|幻觉|事实核|可靠/,"选一条公开退换货规则，让 AI 回答一个问题。交付原文、回答和一处需要核对的说法。","检查 AI 对模拟访谈记录的总结，标出一条有原话支持的需求和一条过度概括，写出修订稿。"],
        "提示词编写":[/提示词|prompt/i,"把退换货问题写成一条含背景、任务和输出格式的提示词，保存修改前后的两份回答。","围绕上一次访谈总结的误判修改提示词，要求每条需求附原话；保存两版输出并比较。"],
        "效果评测与评测集":[/评测|测评|评估/,"根据公开规则做三张测试卡：正常退货、超过期限、信息不足。每张写预期回答，再记录实际结果。","做三条模拟访谈样例：明确需求、含糊表达、个人偏好。写参考结论，核对 AI 是否虚构或夸大需求。"],
      };
      const lesson = lessons[topic];
      if (lesson && !candidate.id.startsWith("resume-") && candidate.id!=="review-application") {
        let exercise = lesson[useInterview ? 2 : 1];
        if (!useInterview && otherContext) {
          const activities: Record<string,string> = {
            "理解需求":"请参与者演示一个困难步骤，记录原话，写出一项待验证的需求。",
            "AI 场景判断":"列出两个工作步骤，说明哪一步可请 AI 协助，哪一步需要人核对。",
            "AI 输出核查":"写三条模拟工作记录，让 AI 总结，对照记录指出一处有依据的结论和一处待核实的推断。",
            "提示词编写":"写一条带任务、材料和输出格式的提示词，保存两版回答并解释调整原因。",
            "效果评测与评测集":"准备三条模拟工作样例，分别写出预期结果，逐条核对并记录偏差。",
          };
          exercise = "以你提到的「"+otherContext.slice(0,100)+"」为背景，"+activities[topic];
        }
        // The catalog verifies chapter names, not lesson transcripts. Prefer a chapter
        // whose visible subject supports this exercise; otherwise provide the exercise.
        if (t.courseId !== "practice" && !lesson[0].test(t.verifiedChapter)) {
          const alternative = [...coursesForDimension(t.questionId),...coursesForSkill(topic)]
            .find(c=>lesson[0].test(c.verifiedChapter) && c.level==="入门" &&
              !seen.has(c.url) && !req.excludedCourseIds?.includes(c.id));
          t = {...hydrateTask({...t,courseId:alternative?.id ?? "practice",exercise,
            reason:alternative ? "本节主题与本次练习对应。" : "尚未找到章节主题明确对应的课程，先完成以下练习。"}),minutes:t.minutes};
        } else t = {...t,exercise};
      }
      const skill = t.dimension.replace(/^技能·/, "");
      const requested = goals.includes(candidate);
      const reserved = first.includes(candidate) ? goals.reduce((sum,g)=>sum+g.minutes,0) : 0;
      const limit = reserved && budget >= reserved + candidate.minutes ? Math.min(candidate.minutes,budget-reserved) : budget;
      t = estimateTask(t,req,requested ? candidate.minutes : limit);
      const stage = curriculum.find(s => s.skill === skill);
      const earliest = Math.max(0,...(requested ? first.map(p=>p.dimension.slice(3)) : stage?.needs ?? []).map(n=>skillWeek.get(n) ?? 0));
      const key = t.url || t.courseId;
      if (t.courseId !== "practice" && seen.has(key)) continue;
      const group = SKILL_GROUPS.find(g=>g.items.some(i=>i.name===skill))?.label ??
        (/AI/.test(skill) ? "AI 应用能力" : "产品核心能力");
      let w = Math.max(earliest,t.week-1);
      while (w < groups.length && (minutes[w]+t.minutes>budget || (!requested && groups[w].has(group)))) w++;
      if (t.courseId !== "practice") seen.add(key);
      skillWeek.set(skill,w);
      if (w >= groups.length) backlog.push({...t,week:0,overBudget:true});
      else {
        minutes[w]+=t.minutes;
        if (!requested) groups[w].add(group);
        tasks.push({...t,week:w+1});
      }
    }
    return {tasks,backlog};
  }
  const topics = goalTopics(goal ?? "");
  if (topics.length > 1) {
    const minutes = goalPracticeMinutes(req.weeklyHours);
    const goals = topics.map((topic,i) => {
      const course = coursesForSkill(topic).find(c=>!req.excludedCourseIds?.includes(c.id));
      return {...hydrateTask({id:"weekly-goal-"+i,questionId:"weekly-goal",dimension:"本周自选目标 · "+topic,
        week:1,courseId:course?.id ?? "practice",source:"local-rules",
        reason:course ? "按你点名的主题匹配："+topic : "暂未找到已核实的"+topic+"课程。",
        exercise:"围绕「"+topic+"」做一个小样例，记录结果。"}),
        minutes:Math.max(1,Math.floor(minutes/topics.length)+(i<minutes%topics.length?1:0))};
    });
    return arrange([...goals,...tasks]);
  }
  if (req.reviewContext && goal) {
    const matches = coursesForSkill(goal).filter(c => !req.excludedCourseIds?.includes(c.id));
    const course = matches[0];
    if (course) {
      const followup = hydrateTask({id:"review-goal", questionId:"review-goal", dimension:"技能·"+(course.skills[0] ?? goal),
        week:1, courseId:course.id, reason:"根据周复盘中确认的目标："+goal, exercise:"完成一个小样例，保存可核对的作品。", source:"local-rules"});
      followup.minutes = goalPracticeMinutes(req.weeklyHours);
      return arrange([followup,...tasks.filter(t => t.courseId !== course.id)]);
    }
  }
  if (!goal) return arrange(tasks);

  // 自选目标优先绑定一门已核实课程：课程库按技能标签挂课，陌生目标由服务端实时检索注册。
  // 名称 / 链接 / UP主 / 章节一律由 hydrateTask 从课程库还原，这里绝不编造。
  const matches = coursesForSkill(goal).filter((c) => !req.excludedCourseIds?.includes(c.id));
  const course = matches.find((c) => !tasks.some((t) => t.courseId === c.id)) ?? matches[0];
  if (course) {
    const minutes = goalPracticeMinutes(req.weeklyHours);
    const goalTask: PlanTask = {
      ...hydrateTask({
        id: "weekly-goal",
        questionId: "weekly-goal",
        dimension: `本周自选目标 · ${goal}`,
        week: 1,
        courseId: course.id,
        source: "local-rules" as PlanSource,
        reason: `你想学「${goal}」，这门课按该技能标签检索并核实。${course.matchBasis}`.slice(0, 300),
        exercise: `照着《${course.title}》的起始章节做一遍，再用「${goal}」完成一件自己手头的小事，记下卡在哪一步。`,
      }),
      minutes,
    };
    // 同一门课不重复出现在整份计划里
    return arrange([goalTask, ...tasks.filter((t) => t.courseId !== course.id)]);
  }

  const exercises: [RegExp, string][] = [
    [/产品需求文档|需求文档|PRD/i, "选一条用户反馈，写出谁遇到了什么问题、准备改什么，以及一条可检查的验收条件。"],
    [/评估|评测|可靠|靠不靠谱|靠谱不靠谱|幻觉|核查|准确率/, "用 3 个有参考答案的问题测试助手，对照原文逐题标出正确、错误或遗漏，并保存一条判断依据。"],
    [/访谈|调研/, "围绕一个真实使用场景写 3 个开放问题，请一位潜在用户回忆最近一次经历，记下原话和一个待验证的需求。"],
    [/原型|figma|axure/i, "为项目选一个用户动作，画出操作前、操作后两个页面，标明按钮和用户能看到的结果。"],
    [/python|编程|脚本/i, "选三条项目里的文本，在代码中读入并统计条数。记录输入、运行结果，以及你怎么核对结果。"],
  ];
  const exercise = exercises.find(([pattern]) => pattern.test(goal))?.[1]
    ?? `围绕「${goal}」，找一个真实例子，写下要解决的问题，试做一个最小样例，并记录输入、产出和一条检查标准。`;
  const practice = {
    ...hydrateTask({
      id: "weekly-goal", questionId: "weekly-goal", dimension: "本周自选目标",
      week: 1, courseId: "practice", source: "local-rules" as PlanSource,
      reason: goal, exercise,
    }),
    minutes: goalPracticeMinutes(req.weeklyHours),
  };
  return arrange([practice, ...tasks]);
}

/** 本地生成计划：按差距优先级挑维度，每维一门课，预算内分配周次 */
export function buildLocalPlan(req: PlanRequest): LearningPlan {
  const ranked = [...req.results].sort((a, b) => {
    const d = (PRIORITY[a.status] ?? 9) - (PRIORITY[b.status] ?? 9);
    return d;
  });
  // 已表现的能力不占计划名额；全都会就把六项都放进来做实战巩固
  const focus = ranked.filter((r) => r.status !== "已表现");
  const targets = focus.length > 0 ? focus : ranked;

  const weeklyMinutes = req.weeklyHours * 60;

  const tasks: PlanTask[] = targets.map((r, i) => {
    const candidates = coursesForDimension(r.questionId).filter(c => !req.excludedCourseIds?.includes(c.id));
    const course = candidates[i % Math.max(1, candidates.length)];
    return hydrateTask({
      id: `task_${r.questionId}_${i}`,
      questionId: r.questionId,
      dimension: r.dimension,
      week: 1,
      courseId: course?.id ?? "practice",
      reason: course
        ? `这项本次判为「${r.status}」。${course.matchBasis}`
        : `这项本次判为「${r.status}」。目前没有核实的对口课，先用自主练习补上。`,
      exercise: r.nextExercise,
      source: "local-rules" as PlanSource,
    });
  });

  // 技能练习与诊断课程一起排期：不确定 / 一般的技能优先补，熟悉的暂不重复安排
  const { tasks: skillTasks, omitted: omittedSkills } = buildSkillTasks(req.skills, req.excludedCourseIds);
  const allTasks = [...skillTasks, ...tasks];
  // 与 AI 路径共用同一套排期，避免两条路径算出不同的周次
  const schedule = scheduleWithGoal(allTasks, req);
  const overCount = schedule.backlog.length;
  const targetText = targets.map((t) => t.dimension).join("、");
  const goalText = req.weeklyGoal?.trim();
  // 「自选目标到底排了课还是练习」「技能怎么安排」都是程序算出来的事实，不能交给模型写摘要
  const goalLead = goalSummaryText(schedule.tasks, schedule.backlog, goalText);
  const skillLead = skillTasks.length
    ? `按你标的熟悉度，先安排了 ${skillTasks.length} 项技能练习（不确定的练最多、熟悉的暂不重复）${omittedSkills > 0 ? `，另有 ${omittedSkills} 项技能本轮未排入` : ""}。`
    : "";
  const noteLead = req.planNote?.trim()
    ? "已记录你对整份计划的意见；本版由本地规则生成，未据此调整。"
    : "";

  return {
    id: `plan_${Date.now()}`,
    createdAt: new Date().toISOString(),
    weeklyHours: req.weeklyHours,
    weeks: req.weeks,
    weeklyGoal: goalText || undefined,
    ...schedule,
    feedbacks: [],
    confirmed: false,
    source: "local-rules",
    summary:
      goalLead + skillLead + noteLead +
      (overCount > 0
        ? `按诊断结果，先补 ${targetText}。每周约 ${req.weeklyHours} 小时，有 ${overCount} 项放不进当前周期，建议延长周期或先做其中一项。`
        : `按诊断结果，先补 ${targetText}。每周约 ${req.weeklyHours} 小时，任务在预算内分配。`),
  };
}

/** 按每周时长预算把任务分到各周——这是计算，由程序做，AI 不参与 */
export function distributeWeeks(tasks: PlanTask[], weeklyHours: number, weeks: number): PlanTask[] {
  const budget = Math.round(weeklyHours * 60);
  const used: number[] = [];
  return tasks.map(({ overBudget: _oldFlag, ...task }) => {
    for (let index = 0; index < weeks && task.minutes <= budget; index++) {
      const total = (used[index] ?? 0) + task.minutes;
      if (total <= budget) {
        used[index] = total;
        return { ...task, week: index + 1 };
      }
    }
    return { ...task, week: 0, overBudget: true };
  });
}

export function scheduleTasks(candidates: PlanTask[], weeklyHours: number, weeks: number) {
  const ranked = distributeWeeks(candidates, weeklyHours, weeks);
  return {
    tasks: ranked.filter(task => !task.overBudget),
    backlog: ranked.filter(task => task.overBudget),
  };
}

/** 供服务端 prompt 使用的课程摘要——只给已核实字段，AI 无法凭空引用 */
export function courseSummaryForPrompt(): string {
  // 只把按诊断维度挂的课交给 AI 选；技能课由程序按标签绑定，不进 prompt，避免撑爆上下文
  return COURSES.filter((c) => c.dimensions.length > 0).map((c) => {
    const dur = c.minutes ? `${c.minutes}分钟` : `${c.episodeCount}集`;
    return `- ID=${c.id} | 维度=${c.dimensions.join(",")} | 标题=${c.title} | 难度=${c.level} | 节奏=${c.pace} | 时长=${dur} | 依据=${c.matchBasis}`;
  }).join("\n");
}
