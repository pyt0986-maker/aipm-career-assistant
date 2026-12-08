/**
 * 已核实课程库（公共表 courses 的本地 Demo 版）
 *
 * 来源与核实方式（2026-12-08）：
 * - 通过 B 站公开接口 https://api.bilibili.com/x/web-interface/view?bvid=... 逐条核实
 * - 每条记录核实了：标题、UP 主、发布日期、分P数量、起始章节原文、全片时长
 * - verified_at = 实际核实的日期；verifiedChapter = 接口返回的 P1 章节原文
 * - 单P课程的 minutes 取接口 duration（此时全片时长=单集时长，可信）
 *
 * 收录原则：
 * - 只收真实存在、接口能返回、章节明确的课程
 * - 剔除标题带「学完即就业」「字节内部版」「籽料自取」的引流营销课
 * - 无法核实的字段一律留空，不编造链接、不编造章节
 *
 * 字段对齐 TechDesign 的 courses 表：
 * { id, title, url, match_basis, verified_chapter, verified_at }
 * 额外加 dimensions / owner / publishedAt / episodeCount / minutes / level / pace
 * 供 Demo 的计划生成与反馈换课使用。
 *
 * 六个维度覆盖情况：
 * - q1 理解需求：3 门（老蒋调研法 1.0 / 2.0 / 商业十问）
 * - q2 判断优先级：3 门（复用调研法，含取舍判断；未找到独立对口非引流课，如实标注）
 * - q3 写清方案：1 门（黑马产品经理）
 * - q4 验证效果：1 门（和鲸 DeepSeek 文本挖掘）
 * - q5 / q6：1 门（Gemini3 实践）
 * - 「自主练习」始终可用，不占课程库，计划生成时用于补位或换课兜底
 */
export interface Course {
  id: string;
  title: string;
  url: string;
  owner: string;
  /** 对应能力维度（questions.ts 的 id） */
  dimensions: string[];
  /** 为什么推荐这门课 */
  matchBasis: string;
  /** 接口返回的 P1 章节原文 */
  verifiedChapter: string;
  /** 核实日期 */
  verifiedAt: string;
  /** 发布日期，来自接口 pubdate */
  publishedAt: string;
  /** 分P数量，来自接口 pages.length */
  episodeCount: number;
  /** 全片时长（分钟），来自接口 duration；多P课程不填，避免误导只看几集的预算校验 */
  minutes?: number;
  /** 难度标注（编辑判断，非接口核实） */
  level: "入门" | "进阶";
  /** 节奏标注（编辑判断，非接口核实），用于「废话多 / 太啰嗦」的换课依据 */
  pace: "紧凑" | "平缓";
}

/** 全站核实日期：本库所有条目均在这一天通过接口核对 */
export const VERIFIED_AT = "2026-12-08";

export const COURSES: Course[] = [
  {
    id: "course_pm_basics",
    title: "产品经理基础入门到实战，2小时快速学会做项目！",
    url: "https://www.bilibili.com/video/BV1oa411W7EC",
    owner: "黑马产品经理",
    dimensions: ["q3"],
    matchBasis:
      "用一个实际项目讲立项、可行性分析、产品规划到方案设计，对应「写清方案」：谁、什么情况、做什么、怎么算完成。全片 7 集，标题标注 2 小时，适合作为第一周主线课。",
    verifiedChapter: "1.项目开发设计流程-1",
    verifiedAt: VERIFIED_AT,
    publishedAt: "2022-07-01",
    episodeCount: 7,
    level: "入门",
    pace: "紧凑",
  },
  {
    id: "course_ai_prototype",
    title: "AI产品经理Gemini3 & ai studio实践教程",
    url: "https://www.bilibili.com/video/BV1SdBvBLEoA",
    owner: "AI产品经理PMGao",
    dimensions: ["q5", "q6"],
    matchBasis:
      "演示把 AI 能力插进应用、部署成网页、再迭代，对应「AI 场景判断」和「AI 输出核查」：改完要能验证。全片 8 集，可挑 P2「将gemini3开发的APP为网页应用的流程演示」和 P3「如何在应用中插入ai大模型能力」看。",
    verifiedChapter: "AI产品经理Gemini3 & ai studio实践教程",
    verifiedAt: VERIFIED_AT,
    publishedAt: "2025-12-26",
    episodeCount: 8,
    level: "进阶",
    pace: "平缓",
  },
  {
    id: "course_data_analysis",
    title: "DeepSeek文本挖掘实战",
    url: "https://www.bilibili.com/video/BV1QYJtzAEVL",
    owner: "和鲸社区",
    dimensions: ["q4"],
    matchBasis:
      "从数据采集到洞察呈现的完整流程，对应「验证效果」：成功/失败各看到了什么、数据从哪来。单集，UP 主为数据科学社区，非引流号。",
    verifiedChapter: "DeepSeek文本挖掘实战",
    verifiedAt: VERIFIED_AT,
    publishedAt: "2025-05-20",
    episodeCount: 1,
    minutes: 56,
    level: "进阶",
    pace: "紧凑",
  },
  {
    id: "course_research_basic",
    title: "面试必备！每个人都应该掌握的快速调研法",
    url: "https://www.bilibili.com/video/BV1pF411f7yD",
    owner: "老蒋巨靠谱",
    dimensions: ["q1", "q2"],
    matchBasis:
      "讲怎么把一件事调研清楚、怎么提问与取舍，对应「理解需求」与「判断优先级」。单集约 22 分钟，UP 主为商业分析类创作者，非引流号。适合作为理解需求的第一门课。",
    verifiedChapter: "面试必备！每个人都应该掌握的快速调研法",
    verifiedAt: VERIFIED_AT,
    publishedAt: "2023-08-04",
    episodeCount: 1,
    minutes: 22,
    level: "入门",
    pace: "紧凑",
  },
  {
    id: "course_research_advanced",
    title: "每个人都应该掌握的快速调研法2.0！",
    url: "https://www.bilibili.com/video/BV1XXk7YUEsS",
    owner: "老蒋巨靠谱",
    dimensions: ["q1", "q2"],
    matchBasis:
      "1.0 的进阶版，用 AI 辅助整理调研问题、以新能源汽车为例，对应「理解需求」的追问设计与「判断优先级」的取舍。单集约 19 分钟。觉得 1.0 太浅可换这门。",
    verifiedChapter: "每个人都应该掌握的快速调研法2.0！",
    verifiedAt: VERIFIED_AT,
    publishedAt: "2024-12-17",
    episodeCount: 1,
    minutes: 19,
    level: "进阶",
    pace: "紧凑",
  },
  {
    id: "course_business_ten",
    title: "小白想要理解商业，从这十个问题开始",
    url: "https://www.bilibili.com/video/BV14w411D7qk",
    owner: "老蒋巨靠谱",
    dimensions: ["q1", "q2"],
    matchBasis:
      "用十个问题搭起理解业务的框架，附属于「快速调研」系列下集，对应「理解需求」的业务背景与「判断优先级」的影响面判断。单集约 23 分钟，节奏平缓，适合觉得调研法太绕的换课。",
    verifiedChapter: "理解商业的十个问题【学会快速调研(下)】",
    verifiedAt: VERIFIED_AT,
    publishedAt: "2023-09-02",
    episodeCount: 1,
    minutes: 23,
    level: "入门",
    pace: "平缓",
  },
];

/** 按能力维度取推荐课；没有对口课时返回空数组，由计划生成用自主练习补位 */
export function coursesForDimension(dimensionId: string): Course[] {
  return COURSES.filter((c) => c.dimensions.includes(dimensionId));
}

/** 核对课程 ID 是否存在，供计划生成后的程序校验使用 */
export function isKnownCourse(id: string): boolean {
  return COURSES.some((c) => c.id === id);
}

/** 按 ID 取课程，用于渲染时从 ID 还原真实字段（不信任 AI 输出的名称/链接） */
export function getCourse(id: string): Course | undefined {
  return COURSES.find((c) => c.id === id);
}
