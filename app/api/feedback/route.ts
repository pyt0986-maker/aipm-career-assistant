/**
 * 课程反馈换课 API（服务端）
 *
 * 用户用自由文本说「太啰嗦 / 太难 / 不对口」，AI 负责理解意图，
 * 在同维度的已核实课程里挑一门替换，或判断改成自主练习。
 * 和计划 API 一样：AI 只输出 course_id + 理由，真实字段由 courses 表还原。
 *
 * 失败兜底：无 Key / 超时 / 非法输出 → 走本地关键词规则 localSwap。
 */
import { NextRequest, NextResponse } from "next/server";
import { callDeepSeekJSON, hasApiKey } from "@/lib/deepseek";
import { registerCourses } from "@/lib/courses";
import {
  hydrateTask,
  localSwap,
  swapCandidates,
  type PlanTask,
  type SwapAction,
  type SwapRequest,
} from "@/lib/plan";

import { verifiedChapters, searchVerifiedCourses } from "@/lib/bilibili";

export const runtime = "nodejs";

interface AISwapOutput {
  action?: string;
  courseId?: string;
  reason?: string;
}

const SYSTEM = `你是学习计划助手，负责处理用户对推荐课程的反馈并换课。
用户会用大白话说感受，比如「废话太多」「太难了」「这个用不上」「想要更基础的」。
你要理解他的真实意图，从【该能力的候选课程】里挑一门更合适的替换。

严格规则：
1. 只能输出候选课程里的 ID，或者 "practice"（改成自主练习）。绝不编造课程名称、链接、章节。
2. action 只能是三个值之一：swap（换一门课）、practice（改成自主练习）、keep（不换，向用户解释为什么建议保留）。
3. reason 用中文、口语化、不超过 80 字，直接回应用户的反馈，说清换成什么、为什么。
4. 如果用户反馈无法判断，就选一门最贴近该能力的候选课，并说明你按什么调整。
5. 输出 JSON：{"action":"swap","courseId":"course_xxx","reason":"..."}
   action 为 practice 时 courseId 填 "practice"；action 为 keep 时 courseId 填原课程 ID。`;

export async function POST(req: NextRequest) {
  let body: SwapRequest;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "INVALID_REQUEST" }, { status: 400 });
  }

  const { task, feedback, history } = body;
  if (!task || !task.questionId || typeof feedback !== "string") {
    return NextResponse.json({ error: "INVALID_REQUEST" }, { status: 400 });
  }

  const skill = task.dimension.replace(/^技能·/, "");
  let candidates = swapCandidates(task, history || []);
  if (!candidates.length && task.dimension.startsWith("技能·")) {
    registerCourses(await searchVerifiedCourses(skill, [], 4));
    candidates = swapCandidates(task, history || []);
  }
  if (!candidates.length) return NextResponse.json({action:"keep", reason:"暂时没有核实到同主题的其他课程，已保留原课。"});
  const fallback = localSwap(task, feedback, history || []);

  if (!hasApiKey()) {
    return respondWithSwap(task, fallback, "no-api-key");
  }

  const candidateText = candidates.length
    ? candidates
        .map(
          (c) =>
            `- ID=${c.id} | 标题=${c.title} | 难度=${c.level} | 节奏=${c.pace} | 分集数=${c.episodeCount} | 已核实起始章节=${c.verifiedChapter} | 依据=${c.matchBasis}`
        )
        .join("\n")
    : "- （该能力没有其他已核实候选课，只能选 practice）";

  const userPrompt = [
    `当前任务的能力：${task.dimension}（${task.questionId}）`,
    `当前推荐课程 ID：${task.courseId}`,
    `用户反馈原话：「${feedback}」`,
    `用户此前已换过的课程 ID：${(history || []).join(",") || "无"}`,
    "",
    `已学到或卡住的位置：${body.checkpoint || "未填写"}。未核实的单集时长、风格与章节匹配程度请写未知。`,
    "【该能力的候选课程（唯一可信来源）】",
    candidateText,
    "",
    "请理解用户反馈并输出换课决策 JSON。",
  ].join("\n");

  let output: AISwapOutput;
  try {
    output = await callDeepSeekJSON<AISwapOutput>(SYSTEM, userPrompt);
  } catch (e) {
    const reason = e instanceof Error ? e.message : "UNKNOWN";
    return respondWithSwap(task, fallback, reason);
  }

  const actionRaw = String(output.action || "swap").toLowerCase();
  const action: SwapAction =
    actionRaw === "keep" ? "keep" : actionRaw === "practice" ? "practice" : "swap";

  if (action === "keep") {
    return respondWithSwap(
      task,
      {
        action: "keep",
        courseId: task.courseId,
        reason: String(output.reason || "建议先保留这门，按原计划试一周。").slice(0, 160),
      },
      null
    );
  }

  const chosenId = action === "practice" ? "practice" : String(output.courseId || "practice");
  const valid = candidates.some(c => c.id === chosenId);
  if (!valid) return NextResponse.json({action:"keep",reason:"没有核实到符合这些条件的新课，已保留原课。"});
  const validated = {valid, courseId:chosenId};

  return respondWithSwap(
    task,
    {
      action: validated.valid ? action : "practice",
      courseId: validated.courseId,
      reason: validated.valid
        ? String(output.reason || "已按你的反馈换课。").slice(0, 160)
        : `AI 建议的课程不在已核实候选中，已改成自主练习：${task.exercise || "按题目要求写一遍。"}`,
    },
    validated.valid ? null : "ai-invalid-course"
  );
}

async function respondWithSwap(
  task: PlanTask,
  decision: { action: SwapAction; courseId: string; reason: string },
  degraded: string | null
) {
  if (decision.action !== "swap") return NextResponse.json({action:"keep", reason:decision.action === "keep" ? decision.reason : "没有符合条件的已核实替代课程。"});
  const updated = hydrateTask(
    {
      id: task.id,
      questionId: task.questionId,
      dimension: task.dimension,
      week: task.week,
      courseId: decision.courseId,
      reason: decision.reason,
      exercise: task.exercise,
      source: degraded ? "local-rules" : "ai",
    },
    task.feedbackCount + 1
  );
  const chapters = await verifiedChapters(updated.url);
  return NextResponse.json({ chapters, task: updated, action: decision.action, reason: decision.reason, degraded });
}
