import assert from "node:assert/strict";
import test from "node:test";
import { assessAnswer } from "../lib/assess.ts";
import { QUESTIONS } from "../lib/questions.ts";

const question = QUESTIONS.find(({ id }) => id === "q5");

for (const choice of ["A", "B"]) {
  for (const answer of ["我不确定为什么，随便选的", "不知道", "瞎选的", ""]) {
    test(choice + " / " + (answer || "仅点选"), () => {
      const result = assessAnswer(question, answer, choice);
      assert.equal(result.status, "待确认");
      assert.equal(result.rubricMatched, question.rubric.待确认);
      assert.deepEqual(result.signals, []);
    });
  }
}

test("犹豫之后给出具体的收益、风险和检查办法", () => {
  const answer = "我不确定，但归纳留言能省时间，归错会误导用户，我会人工抽查。";
  assert.equal(assessAnswer(question, answer, "A").status, "已表现");
});

test("明确解释固定规则任务的处理方式", () => {
  const answer = "规则固定，不用 AI，直接按规则核对。";
  assert.equal(assessAnswer(question, answer, "B").status, "已表现");
});

test("提到规则本身并不能说明理解了规则", () => {
  assert.notEqual(assessAnswer(question, "我确定要让 AI 处理规则", "B").status, "已表现");
});
