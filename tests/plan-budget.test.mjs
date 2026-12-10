import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

// plan.ts 里有无扩展名的值导入（"./courses"），Node 的 ESM 解析不认。
// 用 TypeScript 转成 CommonJS 再注入依赖，测的仍是同一份源码。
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

function task(id, minutes) {
  return {
    id,
    questionId: "q1",
    dimension: "理解需求",
    week: 1,
    courseId: "course_research_basic",
    title: "标题",
    url: "https://www.bilibili.com/video/BV1oa411W7EC",
    owner: "UP",
    verifiedChapter: "章节",
    verifiedAt: "2026-12-08",
    minutes,
    level: "入门",
    pace: "平缓",
    reason: "理由",
    exercise: "练习",
    source: "local-rules",
    feedbackCount: 0,
  };
}

test("最后一周放不下时不再堆任务，明确标为超出预算", () => {
  const out = plan.distributeWeeks([task("a", 40), task("b", 40)], 1, 1);
  assert.equal(out[0].overBudget, undefined);
  assert.equal(out[1].week, 0);
  assert.equal(out[1].overBudget, true);
});

test("周期充足时不标记超出，且每周不超过预算", () => {
  const out = plan.distributeWeeks([task("a", 40), task("b", 40), task("c", 30)], 1, 6);
  const byWeek = {};
  for (const t of out) byWeek[t.week] = (byWeek[t.week] ?? 0) + t.minutes;
  for (const [w, mins] of Object.entries(byWeek)) {
    assert.ok(mins <= 60, `第 ${w} 周 ${mins} 分钟超过 60 分钟预算`);
  }
  assert.equal(out.some((t) => t.overBudget), false);
});

test("单个任务就超过整周预算时也标出来", () => {
  const out = plan.distributeWeeks([task("big", 90)], 1, 4);
  assert.equal(out[0].overBudget, true);
});

test("本地计划周期不够时，摘要如实说明放不下", () => {
  const results = [
    { questionId: "q1", dimension: "理解需求", status: "本次尚未表现", gap: "g", nextExercise: "e" },
    { questionId: "q2", dimension: "判断优先级", status: "部分表现", gap: "g", nextExercise: "e" },
    { questionId: "q3", dimension: "写清方案", status: "部分表现", gap: "g", nextExercise: "e" },
    { questionId: "q4", dimension: "验证效果", status: "本次尚未表现", gap: "g", nextExercise: "e" },
  ];
  const local = plan.buildLocalPlan({ weeklyHours: 1, weeks: 1, results });
  const total = local.tasks.reduce((n, t) => n + t.minutes, 0);

  assert.ok(total <= 60, "正式任务必须在预算内");
  assert.ok(local.backlog.some((t) => t.overBudget), "应当有任务被标记超出预算");
  assert.ok(local.summary.includes("放不进当前周期"), "摘要要如实说明，不能声称预算内");
});

test("自选目标占用第一周预算，不改变诊断，留空时按原计划生成", () => {
  const results = [{ questionId: "q3", dimension: "写清方案", status: "已表现", gap: "", nextExercise: "练习" }];
  const req = { weeklyHours: 1, weeks: 1, results };
  const normal = plan.buildLocalPlan(req);
  assert.deepEqual(plan.buildLocalPlan({ ...req, weeklyGoal: "  " }).tasks, normal.tasks);
  const withGoal = plan.buildLocalPlan({ ...req, weeklyGoal: " 写 PRD " });
  const goal = withGoal.tasks.find((t) => t.id === "weekly-goal");
  assert.ok(goal, "自选目标任务应存在");
  assert.ok(goal.reason.includes("写 PRD"), "理由要引用用户填的目标原文");
  assert.equal(goal.week, 1);
  assert.ok(goal.minutes <= 30, "自选目标最多占 30 分钟");
  // 现在优先绑定已核实课程；无论排课还是自主练习，字段都必须由程序还原
  if (goal.courseId !== "practice") {
    assert.match(goal.url, /bilibili\.com\/video\/BV/);
    assert.ok(goal.verifiedChapter && goal.verifiedAt, "课程字段来自已核实课程库");
  } else {
    assert.match(goal.exercise, /用户反馈/);
  }
  assert.ok(withGoal.tasks.reduce((sum, t) => sum + t.minutes, 0) <= 60);
  assert.equal(results[0].status, "已表现");
  assert.match(withGoal.summary, /自选目标/, "摘要要由程序说明，不能让模型声称");
});

test("预算不足 30 分钟时，自选目标缩短到预算内而不是被丢进候补", () => {
  const results = [{ questionId: "q3", dimension: "写清方案", status: "已表现", gap: "", nextExercise: "练习" }];
  const p = plan.buildLocalPlan({ weeklyHours: 0.25, weeks: 1, weeklyGoal: "写 PRD", skills:[{name:"需求调研",familiarity:"熟悉"}], results });

  assert.ok(p.tasks.some((t) => t.id === "weekly-goal"), "自选目标不能消失");
  assert.ok(p.tasks.reduce((sum, t) => sum + t.minutes, 0) <= 15, "不能超过 15 分钟预算");
  const goal = p.tasks.find((t) => t.id === "weekly-goal");
  assert.ok(p.summary.includes(`${goal.minutes} 分钟`), "摘要里的分钟数要与实际排期一致");
});

test("确认 A 后生成草稿 B，刷新仍保留 A，确认 B 后才替换", () => {
  const a = { id: "a", confirmed: true };
  const b = { id: "b", confirmed: false };
  const saved = plan.recordPlan(plan.readPlanVersions(a), b);
  const restored = plan.readPlanVersions(JSON.parse(JSON.stringify(saved)));
  assert.deepEqual(restored, { confirmedPlan: a, draft: b });
  assert.deepEqual(plan.recordPlan(restored, { ...b, confirmed: true }), {
    confirmedPlan: { ...b, confirmed: true }, draft: null,
  });
  assert.deepEqual(plan.readPlanVersions(b), { confirmedPlan: null, draft: b });
});

const review = load("lib/review.ts");
test("确认后的第七个日历日提醒，同周换课不改预算、周次和复盘日", () => {
  const a = task("a", 30), b = task("b", 20);
  const original = {id:"p",confirmed:true,createdAt:"2026-11-01",confirmedAt:"2026-12-09T15:00:00",tasks:[a,b],feedbacks:[]};
  const next = review.applyCourseChange(original,a,{...a,courseId:"new",minutes:120},"已学到第三章");
  assert.equal(review.reviewDue(next).getDate(),16);
  assert.equal(next.tasks[0].minutes,30);
  assert.equal(next.tasks[1],b);
  assert.equal(next.feedbacks[0].text,"已学到第三章");
  assert.equal(review.reviewWeek({...next,reviews:[{planId:"p",week:1}]}),2);
});
test("复盘需原话，有本周作品但缺可比上周作品时不写进步",()=>{
  const ai = {quote:"验收标准", judgement:"写出了验收标准", priorQuote:"仅有描述",change:"补上了验收条件"};
  assert.equal(review.verifiedReview(ai,"喜欢短课","仅有描述").judgement,"能力待确认");
  assert.equal(review.verifiedReview(ai,"验收标准","").change,"");
  assert.equal(review.verifiedReview(ai,"验收标准","仅有描述").change,ai.change);
});

test("五个板块的进阶目标均按依赖顺序排期", () => {
  for (const [goal,needs] of [
    ["Web Coding",["AI 工具应用","AI 智能体"]],
    ["原型设计",["需求调研","流程图与信息架构"]],
    ["Jira",["跨部门协作","项目推进"]],
    ["A/B 测试",["指标与埋点","Excel / 表格处理","数据分析"]],
    ["流程优化",["跨部门协作","项目推进","复盘总结"]]
  ]) {
    const steps=plan.requiredFoundations(goal);
    assert.deepEqual(steps.map(s=>s.skill),needs);
    const req={weeklyGoal:goal,weeklyHours:0.5,weeks:6,results:[]};
    assert.deepEqual(plan.buildLocalPlan(req).tasks.slice(0,needs.length).map(t=>t.id),needs.map(n=>"foundation-"+n));
    const answers=Object.fromEntries(steps.map(s=>[s.skill,s.correct]));
    assert.equal(plan.buildLocalPlan({...req,foundationAnswers:answers}).tasks[0].id,"weekly-goal");
    const limited=plan.buildLocalPlan({...req,weeks:1});
    assert.ok(limited.backlog.some(t=>t.id==="weekly-goal"));
  }
});
