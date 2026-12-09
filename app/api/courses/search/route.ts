/**
 * 自定义技能实时找课 API（服务端）
 *
 * 用户补充「想学 / 掌握了」一项预设之外的能力时调用：
 * 1. 有 DeepSeek Key 时，让模型把口语化能力名转成更准的搜索关键词（只出关键词，不出课程）；
 * 2. 用 B 站公开搜索接口找课，再用 view 接口逐条核实真实字段；
 * 3. 返回核实过的课程。任何一步失败都返回空数组，前端降级为自主练习。
 *
 * 模型永远无法输出课程名称、链接、UP 主、章节——那些只来自 B 站接口。
 */
import { NextRequest, NextResponse } from "next/server";
import { callDeepSeekJSON, hasApiKey } from "@/lib/deepseek";
import { rememberCourses, searchVerifiedCourses } from "@/lib/bilibili";

export const runtime = "nodejs";

const SYSTEM = `你是课程检索助手。把用户口语化写下的能力名，转成 2 个适合在 B 站搜索的中文关键词。
严格规则：
1. 只输出 JSON：{"keywords":["关键词1","关键词2"]}
2. 关键词要具体可搜，例如「数据看板 制作教程」「Excel 数据透视表 入门」。
3. 不要输出课程名称、B站链接、UP主、章节或任何课程信息；你只负责搜索词。
4. 用户写的是能力，不是课程名，不要照抄成课程标题。`;

export async function POST(req: NextRequest) {
  let skill = "";
  try {
    const b = await req.json();
    skill = String(b?.skill ?? "").trim();
  } catch {
    return NextResponse.json({ error: "INVALID_REQUEST" }, { status: 400 });
  }
  if (!skill || skill.length > 60) {
    return NextResponse.json({ error: "技能名称需为 1~60 字" }, { status: 400 });
  }

  let keywords: string[] = [];
  let aiExpanded = false;
  if (hasApiKey()) {
    try {
      const out = await callDeepSeekJSON<{ keywords?: string[] }>(SYSTEM, skill, 5000);
      if (Array.isArray(out.keywords)) {
        keywords = out.keywords.filter((k) => typeof k === "string" && k.trim()).slice(0, 2);
        aiExpanded = keywords.length > 0;
      }
    } catch {
      // 模型超时或不可用：降级为规则关键词，不阻塞找课
    }
  }

  // 12 秒硬顶：无论外部接口多慢，这个请求都必须在网关超时前返回，避免连累整站
  const courses = await Promise.race([
    searchVerifiedCourses(skill, keywords, 3),
    new Promise<never[]>((resolve) => setTimeout(() => resolve([]), 12_000)),
  ]);
  // 记下这次核实过的课程，生成计划时前端只回传 BV 号即可复用，不必再受 view 接口风控影响
  rememberCourses(courses);

  // 诊断入口（?debug=1）：确认部署环境到 B 站各端点的连通性，正常请求不会走这里
  if (req.nextUrl.searchParams.get("debug") === "1") {
    const probe: Record<string, string> = {};
    const targets: [string, string][] = [
      ["searchApi", "https://api.bilibili.com/x/web-interface/wbi/search/type?search_type=video&keyword=Excel"],
      ["view", "https://api.bilibili.com/x/web-interface/view?bvid=BV1ME411T7xY"],
      ["searchPage", "https://search.bilibili.com/all?keyword=Excel"],
    ];
    for (const [k, u] of targets) {
      try {
        const r = await fetch(u, {
          headers: {
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)",
            Referer: "https://www.bilibili.com/",
          },
          signal: AbortSignal.timeout(14000),
          cache: "no-store",
        });
        const t = await r.text();
        probe[k] = `${r.status} bytes=${t.length} ${t.slice(0, 70)}`;
      } catch (e) {
        probe[k] = "ERR " + (e instanceof Error ? e.message : String(e));
      }
    }
    return NextResponse.json({ skill, keywords, aiExpanded, found: courses.length, probe });
  }

  return NextResponse.json({
    skill,
    keywords,
    aiExpanded,
    courses: courses.map((c) => ({
      id: c.id,
      bvid: c.id.replace(/^live_/, ""),
      title: c.title,
      url: c.url,
      owner: c.owner,
      verifiedChapter: c.verifiedChapter,
      episodeCount: c.episodeCount,
      minutes: c.minutes,
    })),
    source: "api.bilibili.com（实时搜索并核实）",
  });
}
