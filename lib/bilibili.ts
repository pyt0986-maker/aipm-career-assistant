/**
 * 服务端实时搜课（用户补充自定义技能时调用）
 *
 * 硬约束：课程名称、链接、UP 主、章节一律来自 B 站公开接口，
 * 模型只负责把口语化的能力名转成搜索关键词，绝不生成任何课程字段。
 *
 * 流程：关键词 -> wbi/search/type 搜索 -> 反引流过滤 -> view 逐条核实 -> 返回 Course。
 * 任一环节失败都返回空数组，由调用方降级为「自主练习」，不编造课程。
 */
import type { Course } from "./courses";

const HEADERS = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)",
  Referer: "https://www.bilibili.com/",
};

const BAD_TITLE =
  /学完即就业|包就业|内部版|籽料|资料自取|免费领|领取资料|加群|公众号|助教|私聊|加微|微信|QQ群|副业|接单|赚钱|训练营|报名|试听|2026必看|2027最新|全网最|B站强推|三天精通|七天精通|速成|速通|一刀不剪|合集领取|白嫖|全\d+集|最新完整版|草履虫|公认最好|一键|保姆级|喂饭级|年薪\d+W|花冤枉钱|效率提升100倍|零基础.*就业|转行.*必看|点击.*获取/i;
const BAD_DESC = /公众号|助教|加群|领取资料|加微|微信|QQ群|私信|课程资料|获取视频文档/;

interface SearchRow {
  bvid?: string;
  title?: string;
  author?: string;
  pubdate?: number;
  duration?: string | number;
  play?: number;
  description?: string;
  /** 来自搜索页 HTML 兜底时，记录用于核实相关性的搜索词 */
  fallbackKeyword?: string;
}
interface ViewData {
  bvid?: string;
  title?: string;
  owner?: { name?: string };
  pubdate?: number;
  videos?: number;
  pages?: { part?: string; duration?: number }[];
  duration?: number;
  desc?: string;
}

function clean(s: unknown): string {
  return String(s ?? "").replace(/<[^>]+>/g, "").trim();
}

/** duration 可能是 "247:36"、"12:34" 或秒数；统一换算成分钟 */
function durationMinutes(raw: unknown): number {
  const s = String(raw ?? "0");
  if (s.includes(":")) {
    const p = s.split(":").map((x) => Number(x) || 0);
    if (p.length === 2) return p[0] + p[1] / 60;
    if (p.length === 3) return p[0] * 60 + p[1] + p[2] / 60;
    return 0;
  }
  return (Number(s) || 0) / 60;
}

/** B 站 view 接口对无 cookie 的请求可能返回 412；先取一次站点 cookie 复用 */
let siteCookie = "";
async function bilibiliCookie(): Promise<string> {
  if (siteCookie) return siteCookie;
  try {
    const r = await fetch("https://www.bilibili.com/", {
      headers: HEADERS,
      signal: AbortSignal.timeout(8000),
      cache: "no-store",
    });
    const raw = r.headers.get("set-cookie") ?? "";
    siteCookie = raw
      .split(/,\s*/)
      .map((s) => s.split(";")[0].trim())
      .filter((s) => /^(buvid3|buvid4|b_nut)=/.test(s))
      .join("; ");
  } catch {
    siteCookie = "";
  }
  return siteCookie;
}

// 单次外部请求上限压到 6s：B 站正常响应在 1s 内，超时就降级，
// 避免某个请求长时间挂住，进而把整个 Next 实例拖到网关 502。
async function apiJson<T>(url: string, timeoutMs = 6000): Promise<T | null> {
  try {
    const cookie = await bilibiliCookie();
    const res = await fetch(url, {
      headers: { ...HEADERS, ...(cookie ? { Cookie: cookie } : {}) },
      signal: AbortSignal.timeout(timeoutMs),
      cache: "no-store",
    });
    if (!res.ok) return null;
    const d = (await res.json()) as { code?: number } & T;
    return d?.code === 0 ? d : null;
  } catch {
    return null;
  }
}

/** 把「我想学做数据看板」这类口语，整理成可用于 B 站搜索的关键词 */
export function keywordsForSkill(skill: string, aiKeywords: string[] = []): string[] {
  const cleaned = skill
    .replace(/我想学|想学|我要学|要学|需要学|补一下|学一下|学习|掌握|了解|熟悉|会一点|不熟|没接触过|其他|能力|技能|方面|相关/g, "")
    .trim();
  const base = (cleaned || skill).trim().slice(0, 30) || "教程";
  const ai = aiKeywords
    .filter((k) => typeof k === "string" && k.trim())
    .map((k) => k.trim().slice(0, 40));
  const list = ai.length ? ai : [`${base} 教程`, `${base} 入门`, base];
  return Array.from(new Set(list)).slice(0, 4);
}

function dateOf(unix?: number): string {
  if (!unix) return "";
  try {
    return new Date(unix * 1000).toISOString().slice(0, 10);
  } catch {
    return "";
  }
}

function toCourse(d: ViewData, skill: string): Course | null {
  const title = clean(d.title);
  const owner = clean(d.owner?.name);
  if (!d.bvid || !title || !owner) return null;
  if (BAD_TITLE.test(title) || BAD_DESC.test(clean(d.desc))) return null;
  const pages = d.pages ?? [];
  return {
    id: `live_${d.bvid}`,
    title,
    url: `https://www.bilibili.com/video/${d.bvid}`,
    owner,
    dimensions: [],
    skills: [skill],
    matchBasis: "用户补充的技能：服务端实时搜索 B 站并用公开接口核实后加入，非人工预设。",
    verifiedChapter: clean(pages[0]?.part) || title,
    verifiedAt: new Date().toISOString().slice(0, 10),
    publishedAt: dateOf(d.pubdate),
    episodeCount: Math.max(1, Number(d.videos || pages.length || 1)),
    minutes: Math.round(durationMinutes(d.duration ?? 0)) || undefined,
    level: "入门",
    pace: "紧凑",
    live: true,
  };
}

/**
 * 搜索 API 被风控时（code=0 但结果为空），退回 B 站搜索页 HTML 提取真实 BV 号。
 * 只提取页面里已存在的 BV 号，不生成任何课程字段；后续仍要逐条走 view 核实。
 */
async function bvidsFromSearchPage(keyword: string): Promise<string[]> {
  try {
    const url = `https://search.bilibili.com/all?keyword=${encodeURIComponent(keyword)}`;
    const res = await fetch(url, {
      headers: HEADERS,
      signal: AbortSignal.timeout(6000),
      cache: "no-store",
    });
    if (!res.ok) return [];
    const html = await res.text();
    return Array.from(new Set(html.match(/BV[0-9A-Za-z]{10}/g) ?? [])).slice(0, 20);
  } catch {
    return [];
  }
}

/**
 * view 接口被风控（412）时的降级：直接用 B 站搜索接口返回的真实字段建课程。
 * 不编造任何内容；拿不到 P1 章节就用标题占位，并在 matchBasis 里如实说明。
 */
function courseFromSearchRow(r: SearchRow, skill: string): Course | null {
  const title = clean(r.title);
  const owner = clean(r.author);
  if (!r.bvid || !title || !owner) return null;
  if (BAD_TITLE.test(title) || BAD_DESC.test(clean(r.description))) return null;
  return {
    id: `live_${r.bvid}`,
    title,
    url: `https://www.bilibili.com/video/${r.bvid}`,
    owner,
    dimensions: [],
    skills: [skill],
    matchBasis: "用户补充的技能：字段来自 B 站搜索接口实时返回；视频详情接口受限，未取 P1 章节。",
    verifiedChapter: title,
    verifiedAt: new Date().toISOString().slice(0, 10),
    publishedAt: dateOf(r.pubdate),
    episodeCount: 1,
    minutes: Math.round(durationMinutes(r.duration ?? 0)) || undefined,
    level: "入门",
    pace: "紧凑",
    live: true,
  };
}

/**
 * 服务端会话缓存：/api/courses/search 已核实过的课程先记下来，
 * 生成计划时前端只回传 bvid，服务端从这里取回同一份对象。
 * 这样即使 view 接口被风控，也不必信任前端传来的标题/链接。
 */
const remembered = new Map<string, Course>();
export function rememberCourses(list: Course[]): void {
  for (const c of list) if (c?.id) remembered.set(c.id, c);
}
export function getRememberedCourse(bvid: string, skill: string): Course | null {
  const c = remembered.get(`live_${bvid}`);
  return c && (c.skills ?? []).includes(skill) ? c : null;
}

/** 复核单个 BV 号：前端传来的课程一律重新核实，防止伪造字段 */
export async function verifyCourseByBvid(bvid: string, skill: string): Promise<Course | null> {
  if (!/^BV[0-9A-Za-z]{10}$/.test(bvid)) return null;
  const d = await apiJson<{ data?: ViewData }>(
    `https://api.bilibili.com/x/web-interface/view?bvid=${bvid}`
  );
  return d?.data ? toCourse(d.data, skill) : null;
}

/** 实时搜索 + 核实；返回 0~limit 门真实课程 */
export async function searchVerifiedCourses(
  skill: string,
  aiKeywords: string[] = [],
  limit = 3
): Promise<Course[]> {
  const keywords = keywordsForSkill(skill, aiKeywords);
  const rows: SearchRow[] = [];
  const seen = new Set<string>();
  // 整次找课最多 10 秒。B 站被风控时多次请求会累加，必须给总预算，
  // 否则单个请求可能挂几分钟，把实例拖到网关 502（用户就打不开页面了）。
  const deadline = Date.now() + 10_000;
  const budget = () => Math.max(500, Math.min(6000, deadline - Date.now()));

  for (const kw of keywords) {
    if (Date.now() >= deadline) break;
    const qs = new URLSearchParams({ search_type: "video", keyword: kw });
    const d = await apiJson<{ data?: { result?: SearchRow[] } }>(
      `https://api.bilibili.com/x/web-interface/wbi/search/type?${qs.toString()}`,
      budget()
    );
    for (const r of d?.data?.result ?? []) {
      const bvid = r.bvid;
      if (!bvid || seen.has(bvid)) continue;
      seen.add(bvid);
      const title = clean(r.title);
      const mins = durationMinutes(r.duration);
      if (!title || title.length > 90 || BAD_TITLE.test(title) || BAD_DESC.test(clean(r.description))) continue;
      if (mins < 5 || mins > 600 || Number(r.play ?? 0) < 5000) continue;
      rows.push(r);
    }
    if (rows.length >= limit * 4) break;
  }

  // 搜索 API 可能对当前 IP 静默限流（code=0 但结果为空）：退回搜索页 HTML 取真实 BV 号
  if (rows.length === 0) {
    for (const kw of keywords.slice(0, 2)) {
      if (Date.now() >= deadline) break;
      const bvids = await bvidsFromSearchPage(kw);
      for (const bvid of bvids) {
        if (seen.has(bvid)) continue;
        seen.add(bvid);
        rows.push({ bvid, fallbackKeyword: kw });
      }
      if (rows.length >= limit * 3) break;
    }
  }

  rows.sort((a, b) => Number(b.play ?? 0) - Number(a.play ?? 0));
  const out: Course[] = [];
  const used = new Set<string>();
  for (const r of rows.slice(0, limit * 3)) {
    if (out.length >= limit || !r.bvid || Date.now() >= deadline) break;
    const d = await apiJson<{ data?: ViewData }>(
      `https://api.bilibili.com/x/web-interface/view?bvid=${r.bvid}`,
      budget()
    );
    const course = d?.data
      ? toCourse(d.data, skill)
      : r.fallbackKeyword
        ? null
        : courseFromSearchRow(r, skill);
    // HTML 兜底只拿到 BV 号，核实后要确认标题确实与搜索词相关，避免塞进无关视频
    if (r.fallbackKeyword && course) {
      const core = r.fallbackKeyword.split(/\s+/)[0].slice(0, 12);
      if (core && !course.title.toLowerCase().includes(core.toLowerCase())) continue;
    }
    if (course && !used.has(course.id)) {
      used.add(course.id);
      out.push(course);
    }
  }
  return out;
}

export async function verifiedChapters(url: string) {
  const bvid = /\/video\/(BV[a-zA-Z0-9]+)/.exec(url)?.[1];
  if (!bvid) return [];
  const result = await apiJson<{data?: ViewData}>(`https://api.bilibili.com/x/web-interface/view?bvid=${bvid}`);
  return (result?.data?.pages ?? []).map((p,i) => ({
    page:i+1, title:clean(p.part), minutes:p.duration ? Math.ceil(p.duration/60) : null,
  })).filter(p => p.title);
}
