import { NextResponse } from "next/server";
import { callDeepSeekJSON, hasApiKey } from "@/lib/deepseek";
import { verifiedReview } from "@/lib/review";

export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  if (!body || typeof body.evidence !== "string" || typeof body.topic !== "string")
    return NextResponse.json({error:"复盘内容无效"}, {status:400});
  const field = (key: string) => typeof body[key] === "string" ? body[key].slice(0, 3000) : "";
  const evidence = field("evidence"), prior = field("prior");
  const fallback = { ...verifiedReview({}, evidence, prior), nextGoal: field("topic"), source: "本地记录" };
  if (!hasApiKey()) return NextResponse.json(fallback);
  try {
    const data = await callDeepSeekJSON<Record<string, unknown>>(
      "你是学习复盘助手。返回 JSON {quote,judgement,priorQuote,change,nextGoal}。仅根据本次作品 evidence 判断本次表现，quote 必须逐字摘自作品。只有 prior 是同能力可比的作品时，才引用其原话并写出具体变化。缺证据留空。感受、换课与计划外自述只用于建议，不能证明掌握。nextGoal 给一个具体的下周学习目标，不编课程。",
      JSON.stringify({topic:field("topic"), evidence, prior, reflection:field("reflection"), unplanned:field("unplanned"), preferences:field("preferences")}));
    return NextResponse.json({...verifiedReview(data, evidence, prior), nextGoal:typeof data.nextGoal === "string" ? data.nextGoal.slice(0,500) : fallback.nextGoal, source:"DeepSeek"});
  } catch { return NextResponse.json(fallback); }
}
