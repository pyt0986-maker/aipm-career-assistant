import assert from "node:assert/strict";
import test from "node:test";
import { assessAnswer, mergeAIAssessment } from "../lib/assess.ts";
import { QUESTIONS } from "../lib/questions.ts";

const q5 = QUESTIONS.find(({ id }) => id === "q5");

// 用户真实作答：没有「省时间」，但说清了出错后果与交叉核查办法。
// 关键词规则曾把它判成「只说收益 / 只说省时间」，这是本次修复的回归样本。
const REAL_ANSWER =
  "我觉得应该用a来用AI。如果AI弄错了的话，可能会导致有些最常见的问题没有被归纳到。" +
  "然后有些少见的问题却又被归纳为常见的问题。可以。用不同的AI去判断吧，" +
  "然后再总结不同AI的结果，然后取到我们想要的答案。";

test("题库与本地规则不再出现「只说省时间」这类写死话术", () => {
  assert.ok(!q5.rubric["部分表现"].includes("省时间"), "判据不该预设用户说了什么");
  const local = assessAnswer(q5, REAL_ANSWER, "A");
  assert.ok(!local.rubricMatched.includes("省时间"));
  assert.ok(!local.signals.join("").includes("省时间"));
  assert.ok(!local.signals.join("").includes("只说收益"));
});

test("AI 判定覆盖本地结论，但题号/维度/证据原文仍由程序侧给", () => {
  const local = assessAnswer(q5, REAL_ANSWER, "A");
  const merged = mergeAIAssessment(
    local,
    {
      questionId: "q5",
      status: "已表现",
      aiReason:
        "你写了「AI弄错了的话，可能会导致有些最常见的问题没有被归纳到」，这是出错后果；" +
        "「用不同的AI去判断吧」是交叉核查办法。",
      evidenceQuotes: ["AI弄错了的话", "用不同的AI去判断吧"],
      gap: "还差一句上线前抽查多少条、由谁来抽查",
    },
    q5
  );
  assert.equal(merged.status, "已表现");
  assert.equal(merged.assessedBy, "ai-model");
  assert.equal(merged.evidence, REAL_ANSWER);
  assert.equal(merged.questionId, "q5");
  assert.equal(merged.dimension, "AI 场景判断");
  assert.equal(merged.jdRequirement, q5.jdRequirement);
  assert.equal(merged.rubricMatched, q5.rubric["已表现"]);
  assert.ok(merged.aiReason.includes("AI弄错了"));
  assert.equal(merged.signals.length, 0, "AI 版不再显示关键词命中的模板标签");
  assert.equal(merged.gap, "还差一句上线前抽查多少条、由谁来抽查");
});

test("模型给出非法档位或空依据时回退本地结论，不生成臆造内容", () => {
  const local = assessAnswer(q5, REAL_ANSWER, "A");
  const merged = mergeAIAssessment(
    local,
    {
      questionId: "q5",
      status: "乱判",
      aiReason: "",
      evidenceQuotes: ["", "  ", null],
      gap: "",
      nextExercise: "",
    },
    q5
  );
  assert.equal(merged.status, local.status);
  assert.equal(merged.gap, local.gap);
  assert.equal(merged.nextExercise, local.nextExercise);
  assert.equal(merged.aiReason, undefined);
  assert.deepEqual(merged.evidenceQuotes, []);
});

test("依据片段去空白、最多保留 4 条", () => {
  const local = assessAnswer(q5, REAL_ANSWER, "A");
  const merged = mergeAIAssessment(
    local,
    {
      questionId: "q5",
      status: "部分表现",
      aiReason: "引用原话说明",
      evidenceQuotes: ["  AI弄错了  ", "归纳到", "少见的问题", "不同的AI", "第五条应被丢掉"],
      gap: "x",
    },
    q5
  );
  assert.deepEqual(merged.evidenceQuotes, ["AI弄错了", "归纳到", "少见的问题", "不同的AI"]);
});

test("夹带一条非用户原话的判断退回待确认", () => {
  const local = assessAnswer(q5, REAL_ANSWER, "A");
  const merged = mergeAIAssessment(local, { status: "已表现", evidenceQuotes: ["AI弄错了", "我审核了所有结果"] }, q5);
  assert.equal(merged.status, "待确认");
  assert.deepEqual(merged.evidenceQuotes, []);
});
