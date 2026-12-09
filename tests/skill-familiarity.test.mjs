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

test("没点标签（未接触）的技能安排最多，熟悉的技能不安排", () => {
  const skills = [
    S("Excel", null),
    S("Figma", null),
    S("SQL", "熟悉"),
    S("AI 工具应用", "熟悉"),
  ];
  const { tasks, omitted } = plan.buildSkillTasks(skills);
  assert.equal(tasks.length, 2, "只有两项没接触的技能被安排");
  assert.equal(omitted, 2, "两项熟悉的技能被跳过");
  assert.ok(tasks.every((t) => t.minutes === 30), "未接触的技能每项 30 分钟（最多）");
  assert.ok(tasks.every((t) => t.courseId === "practice"), "技能任务一律是自主练习，不编造课程");
  assert.ok(tasks.every((t) => t.dimension.startsWith("技能·")), "任务维度标明是技能");
});

test("熟悉度分层：未接触 > 不确定 > 一般 > 熟悉（时长递减）", () => {
  const skills = [
    S("未接触A", null),
    S("未接触B", null),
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
  const skills = Array.from({ length: 30 }, (_, i) => S(`技能${i}`, null));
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
    skills: [S("Excel", null), S("Figma", "熟悉")],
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
