import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

// 与 plan-budget.test.mjs 同样的做法：把 TS 源码转译为 CommonJS 后注入依赖，
// 确保测的是同一份生产代码，而不是复制出来的逻辑。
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
const plan = load("lib/plan.ts", { "./courses": courses, "./assess": {}, "./review": {} });

const req = (weeklyGoal, extra = {}) => ({ weeklyHours: 3, weeks: 6, results: [], weeklyGoal, ...extra });

test("小写 excel 也能命中已核实的 Excel 课程", () => {
  const list = courses.coursesForSkill("excel");
  assert.ok(list.length >= 2, `每个技能标签至少两门课，实际 ${list.length}`);
  assert.ok(list.every((c) => /excel/i.test(c.title)));
});

test("大小写 / 斜杠 / 空格等不同写法命中同一批课程", () => {
  const a = courses.coursesForSkill("EXCEL / 表格处理").map((c) => c.id).sort();
  const b = courses.coursesForSkill("excel").map((c) => c.id).sort();
  assert.deepEqual(a, b);
});

test("空字符串不返回课程", () => {
  assert.deepEqual(courses.coursesForSkill("  "), []);
});

test("自选目标 excel 排的是真实课程，不是自主练习", () => {
  const { tasks, backlog } = plan.scheduleWithGoal([], req("excel"));
  const goal = [...tasks, ...backlog].find((t) => t.questionId === "weekly-goal");
  assert.ok(goal, "自选目标任务应存在");
  assert.notEqual(goal.courseId, "practice");
  assert.match(goal.url, /bilibili\.com\/video\/BV/);
  assert.ok(goal.title && goal.owner && goal.verifiedChapter && goal.verifiedAt, "课程字段必须由课程库还原");
  assert.ok(goal.minutes <= 30, "本周投入时长不能超过 30 分钟");
  assert.match(goal.dimension, /excel/i);
});

test("同一门课不会在整份计划里重复出现", () => {
  const { tasks } = plan.scheduleWithGoal([], req("excel"));
  const ids = tasks.map((t) => t.courseId);
  assert.equal(new Set(ids).size, ids.length);
});

test("找不到对口课的目标如实退回自主练习", () => {
  const { tasks } = plan.scheduleWithGoal([], req("量子拓扑序与超弦实验"));
  const goal = tasks.find((t) => t.questionId === "weekly-goal");
  assert.equal(goal.courseId, "practice");
  assert.equal(goal.title, "自主练习");
});

test("摘要如实区分「找到课程」与「没找到课程」，不声称预留了练习", () => {
  const withCourse = plan.scheduleWithGoal([], req("excel"));
  const without = plan.scheduleWithGoal([], req("量子拓扑序与超弦实验"));
  assert.match(plan.goalSummaryText(withCourse.tasks, withCourse.backlog, "excel"), /找到已核实课程/);
  assert.doesNotMatch(plan.goalSummaryText(withCourse.tasks, withCourse.backlog, "excel"), /预留/);
  assert.match(plan.goalSummaryText(without.tasks, without.backlog, "量子拓扑序与超弦实验"), /没找到/);
  assert.equal(plan.goalSummaryText([], [], undefined), "");
});

test("本地计划带整体意见时结构完整，摘要不编造用户没说过的话", () => {
  const p = plan.buildLocalPlan(req("excel", { planNote: "这周排得太满了" }));
  assert.equal(p.weeklyGoal, "excel");
  assert.ok(Array.isArray(p.tasks) && p.tasks.length >= 1);
  assert.match(p.summary, /找到已核实课程/);
  assert.ok(!p.summary.includes("省时间"), "摘要不能替用户补收益");
});
