import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

function load(rel, deps = {}) {
  const src = fs.readFileSync(path.join(root, rel), "utf8");
  const js = ts.transpileModule(src, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const mod = { exports: {} };
  const require = (id) => (id in deps ? deps[id] : {});
  new Function("module", "exports", "require", js)(mod, mod.exports, require);
  return mod.exports;
}

const courses = load("lib/courses.ts");
const plan = load("lib/plan.ts", { "./courses": courses, "./assess": {} });

const S = (name, familiarity) => ({ name, familiarity });

test("明确选择未接触的技能安排最多，熟悉的技能不安排", () => {
  const skills = [
    S("Excel", "没接触过"),
    S("Figma", "没接触过"),
    S("SQL", "熟悉"),
    S("AI 工具应用", "熟悉"),
  ];
  const { tasks, omitted } = plan.buildSkillTasks(skills);
  assert.equal(tasks.length, 2, "只有两项没接触的技能被安排");
  assert.equal(omitted, 2, "两项熟悉的技能被跳过");
  assert.ok(tasks.every((t) => t.minutes === 30), "未接触的技能每项 30 分钟（最多）");
  assert.ok(
    tasks.every((t) => t.courseId === "practice" || courses.isKnownCourse(t.courseId)),
    "技能任务只绑课程库里已核实的课程，绝不编造"
  );
  assert.ok(
    tasks.every((t) => t.courseId === "practice" || /^https:\/\/www\.bilibili\.com\/video\/BV/.test(t.url)),
    "课程链接来自已核实库，指向真实 B 站视频"
  );
  assert.ok(tasks.every((t) => t.dimension.startsWith("技能·")), "任务维度标明是技能");
});

test("熟悉度分层：未接触 > 不确定 > 一般 > 熟悉（时长递减）", () => {
  const skills = [
    S("未接触A", "没接触过"),
    S("未接触B", "没接触过"),
    S("不确定A", "不确定"),
    S("一般A", "一般"),
    S("熟悉A", "熟悉"),
  ];
  const { tasks } = plan.buildSkillTasks(skills);
  assert.equal(tasks.length, 4, "熟悉的那个不安排，其余四项都安排");
  assert.deepEqual(tasks.map((t) => t.minutes), [30, 30, 25, 20], "时长按熟悉度递减");
  // 排序：未接触排在最前
  assert.ok(tasks[0].dimension.includes("未接触"), "未接触的技能排在计划最前");
  assert.ok(tasks[3].dimension.includes("一般A"), "一般的排在最后");
});

test("技能任务数量有上限，不会把几十项技能全塞进计划", () => {
  const skills = Array.from({ length: 30 }, (_, i) => S(`技能${i}`, "没接触过"));
  const { tasks, omitted } = plan.buildSkillTasks(skills);
  assert.ok(tasks.length <= 6, `技能任务最多 6 项，实际 ${tasks.length}`);
  assert.equal(tasks.length + omitted, 30, "没排入的都计入 omitted，摘要会如实说明");
});

test("本地计划把技能练习和诊断课程一起排期，且技能任务在前", () => {
  const req = {
    weeklyHours: 5,
    weeks: 4,
    results: [
      { questionId: "q1", dimension: "理解需求", status: "部分表现", gap: "x", nextExercise: "y" },
      { questionId: "q2", dimension: "判断优先级", status: "已表现", gap: "x", nextExercise: "y" },
    ],
    skills: [S("Excel", "没接触过"), S("Figma", "熟悉")],
  };
  const p = plan.buildLocalPlan(req);
  assert.ok(p.tasks.length >= 2, "既有诊断任务也有技能任务");
  assert.ok(p.tasks[0].dimension.startsWith("技能·"), "技能任务排在诊断课程前");
  assert.ok(p.summary.includes("技能练习"), "摘要如实说明安排了技能练习");
  assert.ok(!p.tasks.some((t) => t.dimension === "技能·Figma"), "熟悉的技能不出现在计划里");
});

test("没有技能数据时行为与之前一致，不产生技能任务", () => {
  const req = {
    weeklyHours: 3,
    weeks: 4,
    results: [{ questionId: "q1", dimension: "理解需求", status: "部分表现", gap: "x", nextExercise: "y" }],
  };
  const p = plan.buildLocalPlan(req);
  assert.ok(!p.tasks.some((t) => t.dimension.startsWith("技能·")));
  assert.ok(!p.summary.includes("技能练习"));
});

// 与 app/page.tsx 的 SKILL_GROUPS 一一对应；用户明确要求「每个标签都要有课，至少两门」
const SKILL_NAMES = [
  "AI 工具应用", "AI 场景判断", "提示词编写", "AI 输出核查", "效果评测与评测集",
  "知识库问答", "AI 智能体", "模型选型与成本", "AI 编程",
  "需求调研", "用户访谈", "竞品分析", "PRD 撰写", "流程图与信息架构", "原型设计", "数据分析",
  "Excel / 表格处理", "Xmind 思维导图", "Axure 原型", "Figma", "SQL 取数",
  "多维表格", "Jira / TAPD", "汇报材料",
  "指标与埋点", "A/B 测试", "数据看板", "用户行为分析",
  "跨部门协作", "项目推进", "复盘总结", "流程优化", "向上汇报",
];

test("每个预设技能标签至少有两门已核实的 B 站课程", () => {
  assert.equal(SKILL_NAMES.length, 33, "标签清单与页面预设一致");
  const weak = SKILL_NAMES.filter((n) => courses.coursesForSkill(n).length < 2);
  assert.deepEqual(weak, [], `这些标签不足两门课：${weak.join("、")}`);
  const all = SKILL_NAMES.flatMap((n) => courses.coursesForSkill(n));
  assert.ok(all.length >= SKILL_NAMES.length * 2, "总挂载数至少每标签两门");
  assert.ok(
    all.every((c) => /^https:\/\/www\.bilibili\.com\/video\/BV/.test(c.url)),
    "课程链接全部指向真实 B 站视频"
  );
  assert.ok(
    all.every((c) => c.verifiedChapter && c.owner && c.verifiedAt && c.publishedAt),
    "标题、UP 主、P1 章节、核实日期、发布日期都来自接口"
  );
});

test("实时核实后注册的课程能被自定义技能任务绑定", () => {
  courses.registerCourses([{
    id: "live_BV1TEST00001",
    title: "测试课程",
    url: "https://www.bilibili.com/video/BV1TEST00001",
    owner: "测试UP",
    dimensions: [],
    skills: ["自研数据平台"],
    matchBasis: "服务端实时核实",
    verifiedChapter: "P1 概述",
    verifiedAt: "2026-12-09",
    publishedAt: "2025-01-01",
    episodeCount: 1,
    minutes: 25,
    level: "入门",
    pace: "紧凑",
    live: true,
  }]);
  assert.ok(courses.isKnownCourse("live_BV1TEST00001"), "注册后 ID 可查");
  assert.equal(courses.coursesForSkill("自研数据平台").length, 1);
  const { tasks } = plan.buildSkillTasks([{ name: "自研数据平台", familiarity: "没接触过" }]);
  assert.equal(tasks[0].courseId, "live_BV1TEST00001", "自定义技能绑到实时核实过的课程");
  assert.equal(tasks[0].title, "测试课程", "标题由课程库还原，不信任前端");
});

test("没有勾选的技能不占练习预算", () => {
  assert.deepEqual(plan.buildSkillTasks([S("Python", null)]), { tasks: [], omitted: 0 });
});
