/**
 * 学习计划生成 API（服务端）
 *
 * 架构：AI 只做「选哪门课」的决策，输出课程 ID + 理由；
 *       程序校验 ID 是否存在、维度是否匹配，再用真实字段还原任务。
 *       AI 永远无法输出名称、链接、章节——那些只来自已核实 courses 表。
 *
 * 失败兜底：无 Key / 超时 / JSON 解析失败 / 输出非法 → 走本地规则 buildLocalPlan。
 */
import { NextRequest, NextResponse } from "next/server";
import { callDeepSeekJSON, hasApiKey } from "@/lib/deepseek";
import {
  buildLocalPlan,
  courseSummaryForPrompt,
  goalPracticeMinutes,
  scheduleWithGoal,
  hydrateTask,
  validateCourseChoice,
  type PlanRequest,
} from "@/lib/plan";

export const runtime = "nodejs";

interface AIChoice {
  questionId: string;
  courseId: string;
  reason: string;
}
interface AIPlanOutput {
  summary?: string;
  choices?: AIChoice[];
}

const SYSTEM = `你是一个学习计划助手，为跨行者推荐入门级 AI 产品经理的学习任务。
你会收到：一份能力诊断结果、一份【已核实的课程库】、每周可用时长与周数。

严格规则：
1. 只能从课程库里选课程，且只能输出该课程的 ID（形如 course_xxx）。课程库的字段是唯一可信来源，绝对不要自己编造课程名称、B站链接、UP主、章节或时长。
2. 每门课有 dimensions 字段，只有包含该能力 questionId 的课才能选，否则必须用 "practice"（自主练习）。
3. 如果诊断结果为「已表现」的能力，可以不安排课程任务，把名额留给更弱的项。
4. 理由要具体说明：这门课为什么能补上这项差距，一句话，不超过 60 字。
5. 输出 JSON，结构：{"summary":"总体说明，80字内","choices":[{"questionId":"q1","courseId":"course_xxx","reason":"..."}]}
6. choices 里每个 questionId 最多出现一次；不要输出课程库之外的任何 ID。`;

export async function POST(req: NextRequest) {
  let body: PlanRequest;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "INVALID_REQUEST" }, { status: 400 });
  }

  if (body?.weeklyGoal !== undefined && (typeof body.weeklyGoal !== "string" || body.weeklyGoal.length > 500)) {
    return NextResponse.json({ error: "本周学习目标最多 500 字" }, { status: 400 });
  }
  const { weeklyHours, weeks, results, corrections } = body;
  // weeks 也必须校验：缺失或为 0 时排期循环一次都不跑，会返回一份零任务的空计划。
  if (!Array.isArray(results) || !Number.isFinite(weeklyHours) || weeklyHours <= 0 ||
      !Number.isFinite(weeks) || weeks <= 0) {
    return NextResponse.json({ error: "INVALID_REQUEST" }, { status: 400 });
  }

  // 无论 AI 是否可用，先准备本地计划作为兜底
  const fallback = buildLocalPlan(body);

  if (!hasApiKey()) {
    return NextResponse.json({ plan: fallback, degraded: "no-api-key" });
  }

  const userPrompt = [
    `每周可用时长：${weeklyHours} 小时；计划周期：${weeks} 周。`,
    "",
    ...(body.weeklyGoal?.trim() ? ["用户提交的本周学习意愿：" + JSON.stringify(body.weeklyGoal.trim()), "程序会在本周预算内为这个目标安排一次练习（最多 30 分钟）。优先选择能同时支持该目标和已有诊断的课程，保持能力判断不变。"] : []),
    "【能力诊断结果】",
    ...results.map(
      (r) =>
        `- ${r.questionId} ${r.dimension}：${r.status}。差距：${r.gap}。下一步练习：${r.nextExercise}`
    ),
    ...(corrections?.length ? ["", "【用户对自己情况的补充】", ...corrections.map((c) => `- ${c}`)] : []),
    "",
    "【已核实课程库（唯一可信来源）】",
    courseSummaryForPrompt(),
    "",
    "请按 JSON 结构输出你的选课决策。",
  ].join("\n");

  let output: AIPlanOutput;
  try {
    output = await callDeepSeekJSON<AIPlanOutput>(SYSTEM, userPrompt);
  } catch (e) {
    const reason = e instanceof Error ? e.message : "UNKNOWN";
    return NextResponse.json({ plan: fallback, degraded: reason });
  }

  // 校验 AI 输出：非法 ID / 维度不匹配 → 降级为自主练习；整份输出不可用 → 全量本地兜底
  if (!Array.isArray(output.choices) || output.choices.length === 0) {
    return NextResponse.json({ plan: fallback, degraded: "ai-empty-choices" });
  }

  const used = new Set<string>();
  const { tasks, backlog } = scheduleWithGoal(
    output.choices
      .filter((c) => c && c.questionId && !used.has(c.questionId))
      .map((c, i) => {
        used.add(c.questionId);
        const source = results.find((r) => r.questionId === c.questionId);
        const validated = validateCourseChoice(
          String(c.courseId || "practice"),
          c.questionId
        );
        return hydrateTask({
          id: `task_${c.questionId}_${i}`,
          questionId: c.questionId,
          dimension: source?.dimension ?? c.questionId,
          week: 1,
          courseId: validated.courseId,
          reason: validated.valid
            ? String(c.reason || "AI 根据这项差距推荐。").slice(0, 160)
            : `AI 推荐了不在已核实库中的课程，已自动改为自主练习。${rubricHint(source?.nextExercise)}`,
          exercise: source?.nextExercise ?? "",
          source: "ai",
        });
      }),
    body
  );

  // 摘要可以交给 AI 写，但「是否超出时长预算」是程序算出来的事实，
  // 不能由模型声称——它看不到实际排期结果。
  const aiSummary = String(
    output.summary || `按诊断结果，优先补 ${tasks.map((t) => t.dimension).join("、")}。`
  ).slice(0, 200);
  const overCount = backlog.length;
  // 「已预留练习」是程序算出来的事实，和本地路径一样由程序追加，不让模型替我们声称
  const goalLead = body.weeklyGoal?.trim()
    ? `已为你的自选目标预留 ${goalPracticeMinutes(weeklyHours)} 分钟练习。`
    : "";

  return NextResponse.json({
    plan: {
      id: `plan_${Date.now()}`,
      createdAt: new Date().toISOString(),
      weeklyHours,
      weeks,
      weeklyGoal: body.weeklyGoal?.trim() || undefined,
      tasks,
      backlog,
      feedbacks: [],
      confirmed: false,
      source: "ai",
      summary:
        (goalLead +
          (overCount > 0
            ? `${aiSummary}（另外：有 ${overCount} 项放不进当前周期，建议延长周期或先做其中一项。）`
            : aiSummary)).slice(0, 300),
    },
    degraded: null,
  });
}

function rubricHint(exercise?: string): string {
  return exercise ? `练习建议：${exercise}` : "按题目里的练习要求写一遍。";
}
