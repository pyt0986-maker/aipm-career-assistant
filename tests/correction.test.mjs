import assert from "node:assert/strict";
import test from "node:test";
import { assessAnswer, reassessWithCorrection } from "../lib/assess.ts";
import { QUESTIONS } from "../lib/questions.ts";

const q1 = QUESTIONS.find(({ id }) => id === "q1");

test("纠正后状态、差距和下一项练习一起重算", () => {
  const original = "做一个系统让他自己看";
  const before = assessAnswer(q1, original);
  assert.equal(before.status, "本次尚未表现");

  const after = reassessWithCorrection(
    q1,
    original,
    undefined,
    "其实我当时先问了他卡在哪一步，他说是第三步不知道怎么操作，原因是没人带过；后来我做了分步清单，他照着能独立做完，就算解决了",
    before.status
  );

  assert.equal(after.corrected, true);
  assert.equal(after.previousStatus, "本次尚未表现");
  assert.equal(after.status, "已表现");
  assert.notEqual(after.gap, before.gap);
});

test("补充说明没有新证据时，不做虚假提升", () => {
  const original = "做一个系统让他自己看";
  const before = assessAnswer(q1, original);
  const after = reassessWithCorrection(q1, original, undefined, "反正就是这样", before.status);

  assert.equal(after.status, before.status);
  assert.equal(after.previousStatus, before.status);
  assert.equal(after.gap, before.gap);
});

test("纠正说明原文与纠正前的判断都保留，可回看", () => {
  const note = "我只整理了学员反馈，课程是同事设计的";
  const after = reassessWithCorrection(q1, "我负责课程上线", undefined, note, "已表现");

  assert.equal(after.correctionNote, note);
  assert.equal(after.previousStatus, "已表现");
  assert.equal(after.corrected, true);
});

test("撤回证据后不沿用原来的能力结论", () => {
  const r = reassessWithCorrection(q1, "先问用户卡在哪一步", undefined, "那是同事的工作", "已表现", "withdraw");
  assert.equal(r.status, "待确认");
  assert.equal(r.evidence, "");
  assert.deepEqual(r.signals, []);
  assert.equal(r.correctionNote, "那是同事的工作");
});

test("评审举例：用户澄清「只是协助」后要收回原先的高估", () => {
  const original = "先问用户当时为什么卡住，因为可能是操作顺序问题，我按影响和成本排序后先处理了反馈最多的那一项";
  const note = "课程是同事设计的，我只整理了反馈";
  const before = assessAnswer(q1, original, undefined, false);
  assert.equal(before.status, "已表现");

  // 显式选择「保留原证据，补充细节」时尊重用户选择，不自动撤回
  const appended = reassessWithCorrection(q1, original, undefined, note, before.status, "append");
  assert.equal(appended.status, "已表现");

  // 界面默认的「替换」遇到撤回说明，自动按撤回处理 → 收回高估
  const replaced = reassessWithCorrection(q1, original, undefined, note, before.status, "replace");
  assert.equal(replaced.status, "待确认");
  assert.equal(replaced.evidence, "");
  assert.equal(replaced.previousStatus, "已表现");
  assert.equal(replaced.correctionNote, note);

  const withdrawn = reassessWithCorrection(q1, original, undefined, note, before.status, "withdraw");
  assert.equal(withdrawn.status, "待确认");
});

test("撤回识别不会误伤「自己也动手做了」的纠正", () => {
  const r = reassessWithCorrection(
    q1,
    "我负责课程上线",
    undefined,
    "我只是参与了讨论，但自己设计了问卷并验证了结果",
    "本次尚未表现",
    "replace"
  );
  assert.notEqual(r.evidence, "");
  assert.notEqual(r.status, "待确认");
});
