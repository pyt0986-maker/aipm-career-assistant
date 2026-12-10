import { NextResponse } from "next/server";
import { callDeepSeekJSON, hasApiKey } from "@/lib/deepseek";
import { validLinks } from "@/lib/experiences";

export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  if (!body || typeof body.text !== "string" || !body.text.trim() || body.text.length > 5000 || !Array.isArray(body.skills))
    return NextResponse.json({error:"请填写不超过 5000 字的经历"}, {status:400});
  const skills = body.skills.filter((s:unknown) => typeof s === "string").slice(0,100);
  if (hasApiKey()) {
    try {
      const result = await callDeepSeekJSON<{links:unknown}>("只依据用户亲自做过的动作，从候选技能中选出有证据的项。返回 JSON {links:[{skill,quote}]}。quote 逐字引用动作原文，不推断掌握程度。没有依据返回空数组。",JSON.stringify({text:body.text,skills}));
      return NextResponse.json({links:validLinks(result.links,skills,body.text)});
    } catch {}
  }
  return NextResponse.json({links:[],manual:true});
}
