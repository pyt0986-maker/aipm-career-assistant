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

test("AI 摘要若编造课程库状态或自主练习，程序整段丢弃", () => {
  const bad = "本周按你的意愿只安排 Excel 相关学习，其他能力项暂不排课。课程库里没有 Excel 对口课程，因此本周以自主练习为主，投入不超过 30 分钟。";
  const out = plan.sanitizePlanSummary(bad, ["理解需求", "方案表达"]);
  assert.match(out, /按诊断结果，优先补/);
  assert.ok(!out.includes("自主练习") && !out.includes("课程库") && !out.includes("分钟"));
});

test("正常的 AI 摘要原样保留，空摘要回落程序兜底", () => {
  assert.equal(plan.sanitizePlanSummary("优先补需求理解与方案表达。", ["理解需求"]), "优先补需求理解与方案表达。");
  assert.equal(plan.sanitizePlanSummary("  ", ["理解需求"]), "按诊断结果，优先补 理解需求。");
});

test("本地规则生成的计划如实说明整体意见未据此调整", () => {
  const p = plan.buildLocalPlan(req("excel", { planNote: "这周太满了" }));
  assert.match(p.summary, /本版由本地规则生成，未据此调整/);
});

test("三个自选主题分别返回结果，周预算、板块名额和全计划课程去重同时生效", () => {
  const goal = "我想先学excel。word，ppt这些";
  const skills = plan.SKILL_GROUPS.flatMap(g => g.items.map(i=>({name:i.name,familiarity:"一般"})));
  const result = plan.buildLocalPlan(req(goal,{skills,weeklyHours:2}));
  const all = [...result.tasks,...result.backlog];
  const selected = all.filter(t=>t.questionId==="weekly-goal");
  assert.equal(selected.length,3);
  assert.ok(selected.some(t=>/Excel/i.test(t.title)));
  assert.ok(selected.some(t=>/ppt/i.test(t.title)));
  assert.match(result.summary,/word/i);
  const urls = result.tasks.filter(t=>t.courseId!=="practice").map(t=>t.url);
  assert.equal(new Set(urls).size,urls.length);
  for (let week=1;week<=6;week++) {
    const tasks=result.tasks.filter(t=>t.week===week);
    assert.ok(tasks.reduce((sum,t)=>sum+t.minutes,0)<=120);
    assert.ok(tasks.filter(t=>t.questionId!=="weekly-goal").length<=5);
  }
});

test("相同时长，小白和有产品经验的 AI 新手按实际诊断分周学习", () => {
  const questions = load("lib/questions.ts");
  const assess = load("lib/assess.ts", {"./questions": questions});
  for (const experienced of [false,true]) {
    const answer = experienced ? "请他当场演示，看看具体卡在哪一步，记录当时的操作，改完让他独立再试一次，验证是否解决。" : "我会让他再听一遍培训。";
    const results = questions.QUESTIONS.map((q,i)=>assess.assessAnswer(q,i===0?answer:"不确定",undefined,i!==0));
    const skills = experienced ? ["需求调研","用户访谈","PRD 撰写","项目推进"].map(name=>({name,familiarity:"熟悉"})) : [];
    const request = {weeklyHours:3,weeks:4,weeklyGoal:"",skills,results};
    const {tasks} = plan.buildLocalPlan(request);
    assert.equal(tasks.some(t=>t.questionId==="q1"),!experienced);
    assert.ok(tasks.every(t=>t.level!=="进阶"));
    assert.deepEqual([...new Set(tasks.map(t=>t.week))].sort(),[1,2,3,4]);
    assert.match(tasks.find(t=>t.questionId==="q5").exercise,experienced?/访谈记录/:/生活/);
    for(let w=1;w<=4;w++) assert.ok(tasks.filter(t=>t.week===w).reduce((n,t)=>n+t.minutes,0)<=180);
    const audit = tasks.find(t=>t.dimension==="AI 输出核查" || t.dimension==="技能·AI 输出核查");
    assert.match(audit.exercise,experienced?/过度概括/:/退换货/);
    for (const task of tasks) {
      const {watch,practice} = plan.taskTime(task);
      assert.equal(watch+practice,task.minutes);
      if (task.courseId!=="practice") assert.ok(task.verifiedChapter && watch>0);
    }
    if(process.env.SHOW_PLAN_COMPARISON) console.log(JSON.stringify({experienced,tasks:tasks.map(t=>[t.week,t.verifiedChapter,plan.taskTime(t),t.exercise])}));
  }
});

test("三题同选时，经历只改变练习素材，诊断与进阶门槛独立", () => {
  const questions = load("lib/questions.ts");
  const assess = load("lib/assess.ts", {"./questions":questions});
  const results = questions.QUESTIONS.map((q,i)=>assess.assessAnswer(q,"",["B","A","C"][i],false));
  const statuses = results.map(r=>r.status);
  const request = {weeklyHours:3,weeks:4,weeklyGoal:"",results};
  const experiencedSkills = ["需求调研","用户访谈","PRD 撰写","项目推进"].map(name=>({name,familiarity:"熟悉"}));
  for (const skills of [[],experiencedSkills]) {
    const {tasks} = plan.buildLocalPlan({...request,skills});
    assert.deepEqual(results.map(r=>r.status),["部分表现","待确认","部分表现"]);
    assert.ok(tasks.every(t=>t.level!=="进阶"));
    assert.match(tasks.find(t=>t.questionId==="q6").exercise,skills.length?/访谈记录/:/退换货/);
    const weeks = [1,2,3,4].map(w=>tasks.filter(t=>t.week===w).reduce((n,t)=>n+t.minutes,0));
    assert.ok(weeks.every(n=>n>0 && n<=180));
    if(process.env.SHOW_PLAN_COMPARISON) console.log(JSON.stringify({choiceOnly:true,experienced:!!skills.length,statuses,weeks,exercises:tasks.map(t=>[t.week,t.title,t.exercise])}));
  }
  const {tasks} = plan.buildLocalPlan({...request,workBackground:{choices:[{question:"哪些事情是你亲手做过的？",selected:["整理表格或看数据"]}]}});
  assert.match(tasks.find(t=>t.questionId==="q6").exercise,/整理表格或看数据/);
});

test("复盘进度决定下周继续或换案例，单周草稿不排未来周任务", () => {
  const first = plan.buildLocalPlan(req("Excel",{weeks:1}));
  const prior = first.tasks.find(t=>t.questionId==="weekly-goal");
  for (const status of ["完成","完成一部分","没开始"]) {
    const reviewContext = {goal:"",preference:"",judgement:"待确认",evidence:"",
      progress:[{courseId:prior.courseId,dimension:prior.dimension,exercise:prior.exercise,status}]};
    const next = plan.buildLocalPlan(req("",{weeks:1,reviewContext}));
    assert.ok(next.tasks.length && next.tasks.every(t=>t.week===1));
    assert.equal(next.tasks[0].id,status==="完成"?"review-application":"resume-0");
    if(status!=="完成") assert.equal(next.tasks[0].courseId,prior.courseId);
  }
});
