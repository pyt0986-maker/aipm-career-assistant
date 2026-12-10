/**
 * 能力诊断判分 API（AI 主路径）
 *
 * 一次调用判完全部题目，减少等待与费用。本地规则只在以下情况兜底：
 * 跳过 / 只点选项 / 无 Key / 模型超时或返回非法 —— 并如实告诉前端 degraded。
 *
 * 与课程库同样的原则：模型只做「理解与判断」，不碰事实字段。
 * 题号、维度、证据原文、岗位要求全部由程序侧给出，模型无权改写。
 */
import { NextRequest, NextResponse } from "next/server";
import { callDeepSeekJSON, hasApiKey } from "@/lib/deepseek";
import { QUESTIONS } from "@/lib/questions";
import {
  assessAnswer,
  mergeAIAssessment,
  type AIJudgement,
  type AssessmentResult,
} from "@/lib/assess";

export const runtime = "nodejs";

interface IncomingAnswer {
  questionId?: string;
  answer?: string;
  choice?: string;
  skipped?: boolean;
}

const SYSTEM = `你是「AI PM 跨行学习助手」的能力评估员。只依据用户实际写下的作答原文，对照每题的四档判据给出判定。

铁律（违反即为错误输出）：
1. 禁止臆造：绝不能把判据档位描述里的示例（例如「只说省时间」「只说收益」）当成用户说过的话；不得替用户补写动机、收益、风险、做法。用户没写的，只能写「未提及」。
2. 按语义理解，不做关键词匹配：用户换个说法表达同一件事也算。例如「用不同的 AI 判断、再汇总结果」「多找几个人对一遍」属于检查/核查办法；「AI 弄错会导致常见问题没被归纳到」属于出错后果。
3. status 只能取：已表现 / 部分表现 / 本次尚未表现 / 待确认。跳过、只点选项没写理由、整段只是犹豫猜选 → 待确认，不能判作零基础。
4. evidenceQuotes：逐条摘录用户原话里的连续片段（可截取，不可改写、不可编造），每条不超过 40 字，最多 4 条；没有可引用的就给空数组。
5. aiReason：引用用户原话说明为什么落在这一档、距上一档还差什么。不要复述判据模板，不要出现任何用户没说过的内容。
6. gap：针对这次作答具体差在哪一句，不要套通用话术。
7. nextExercise：给一条可执行的下一步；可沿用题目自带的建议，但要结合用户这次答案具体化。
8. 只输出 JSON：{"results":[{"questionId":"q1","status":"...","aiReason":"...","evidenceQuotes":["..."],"gap":"...","nextExercise":"..."}]}
9. 传入的每道题都要给一条结果，questionId 必须原样返回，不要增删题目。`;

export async function POST(req: NextRequest) {
  let body: { answers?: IncomingAnswer[] } = {};
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "INVALID_REQUEST" }, { status: 400 });
  }
  const incoming = Array.isArray(body.answers) ? body.answers.slice(0, 12) : [];

  const locals: AssessmentResult[] = [];
  const pending: { id: string; blocks: string[] }[] = [];

  for (const q of QUESTIONS) {
    const a = incoming.find((x) => x?.questionId === q.id);
    const answer = String(a?.answer ?? "");
    const choice = a?.choice ? String(a.choice) : undefined;
    const skipped = Boolean(a?.skipped);
    const local = assessAnswer(q, answer, choice, skipped);
    locals.push(local);

    // 跳过 / 证据不足的题不需要模型判断，直接给「待确认」
    if (skipped || !answer.trim() || local.status === "待确认") continue;

    const optionLabel = choice
      ? q.options?.find((o) => o.value === choice)?.label ?? choice
      : "未选择";
    pending.push({
      id: q.id,
      blocks: [
        `【${q.id} | ${q.dimension}】`,
        `题目场景：${q.scenario}`,
        `岗位要求：${q.jdRequirement}`,
        `判据：`,
        `- 本次尚未表现：${q.rubric["本次尚未表现"]}`,
        `- 部分表现：${q.rubric["部分表现"]}`,
        `- 已表现：${q.rubric["已表现"]}`,
        `- 待确认：${q.rubric["待确认"]}`,
        `用户选择：${optionLabel}`,
        `用户作答原文：${JSON.stringify(answer)}`,
      ],
    });
  }

  if (!pending.length) return NextResponse.json({ results: locals });
  if (!hasApiKey()) {
    return NextResponse.json({ results: locals, degraded: "NO_API_KEY" });
  }

  const userPrompt = [
    "以下是需要判断的题目与用户作答。请逐题给出结果，只能依据「用户作答原文」。",
    "",
    ...pending.flatMap((p) => [...p.blocks, ""]),
  ].join("\n");

  try {
    const out = await callDeepSeekJSON<{ results?: AIJudgement[] }>(SYSTEM, userPrompt, 15000);
    const list = Array.isArray(out.results) ? out.results : [];
    const byId = new Map(list.filter((x) => x?.questionId).map((x) => [x.questionId, x]));

    const results = locals.map((local) => {
      if (local.skipped || local.status === "待确认") return local;
      const ai = byId.get(local.questionId);
      if (!ai) return local; // 模型漏判这题，保留本地结果
      const q = QUESTIONS.find((x) => x.id === local.questionId)!;
      return mergeAIAssessment(local, ai, q);
    });
    return NextResponse.json({ results, assessedBy: "ai-model" });
  } catch (e) {
    const reason = e instanceof Error ? e.message : "AI_FAILED";
    return NextResponse.json({ results: locals, degraded: reason });
  }
}
