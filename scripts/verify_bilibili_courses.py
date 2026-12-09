"""
批量核实 B 站课程，为 lib/courses.ts 生成可复现的数据源。

流程：按技能标签搜课 -> 按反引流规则过滤 -> 用 view 接口逐条核实元数据 -> 每个标签保留 >=2 门。
所有字段来自 B 站公开接口，脚本不生成任何链接、标题或章节。

用法：python scripts/verify_bilibili_courses.py
输出：data/verified-courses.json
"""
import json
import math
import os
import re
import time
import urllib.parse
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "data", "verified-courses.json")
VERIFIED_AT = "2026-12-09"

HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)",
    "Referer": "https://www.bilibili.com/",
}

# 与 app/page.tsx 的 SKILL_GROUPS 一一对应；每个标签给 1~2 个更容易搜到正经课程的关键词
SKILL_KEYWORDS = [
    ("AI 工具应用", ["DeepSeek 使用教程", "AI 工具 入门 教程"]),
    ("AI 场景判断", ["AI 产品经理 落地 场景", "AI 应用场景 案例"]),
    ("提示词编写", ["提示词 教程 Prompt", "Prompt 工程 入门"]),
    ("AI 输出核查", ["大模型 幻觉 评测", "AI 输出 准确性 核查"]),
    ("效果评测与评测集", ["大模型 评测集 教程", "LLM 评测 方法"]),
    ("知识库问答", ["RAG 知识库 教程", "RAG 实战 入门"]),
    ("AI 智能体", ["AI Agent 教程 入门", "智能体 搭建 教程"]),
    ("模型选型与成本", ["大模型 选型 对比", "模型 API 成本 对比"]),
    ("AI 编程", ["AI 编程 网页 教程", "Vibe Coding 教程"]),
    ("需求调研", ["需求调研 方法 教程", "用户调研 方法"]),
    ("用户访谈", ["用户访谈 方法 教程", "用户访谈 技巧"]),
    ("竞品分析", ["竞品分析 教程", "竞品分析 方法"]),
    ("PRD 撰写", ["PRD 文档 教程", "产品需求文档 怎么写"]),
    ("流程图与信息架构", ["信息架构 教程 产品", "业务流程图 画法"]),
    ("原型设计", ["原型设计 教程 产品经理", "产品原型 入门"]),
    ("数据分析", ["数据分析 入门 教程", "数据分析 方法 教程"]),
    ("Excel / 表格处理", ["Excel 函数 教程", "Excel 数据透视表 教程"]),
    ("Xmind 思维导图", ["Xmind 教程", "思维导图 教程 入门"]),
    ("Axure 原型", ["Axure 教程", "Axure 入门"]),
    ("Figma", ["Figma 教程 入门", "Figma 界面设计"]),
    ("SQL 取数", ["SQL 入门 教程", "SQL 查询 教程"]),
    ("多维表格", ["飞书多维表格 教程", "多维表格 入门"]),
    ("Jira / TAPD", ["Jira 使用教程", "TAPD 使用教程"]),
    ("汇报材料", ["PPT 工作汇报 教程", "结构化汇报 教程"]),
    ("指标与埋点", ["数据埋点 教程", "埋点 设计 方法"]),
    ("A/B 测试", ["A/B 测试 教程", "AB测试 原理"]),
    ("数据看板", ["数据看板 教程", "BI 看板 制作"]),
    ("用户行为分析", ["用户行为分析 教程", "用户行为 数据分析"]),
    ("跨部门协作", ["跨部门协作 沟通", "跨部门沟通 方法"]),
    ("项目推进", ["项目管理 入门 教程", "项目推进 方法"]),
    ("复盘总结", ["复盘 方法 教程", "工作复盘 怎么做的"]),
    ("流程优化", ["流程优化 方法", "业务流程 梳理 教程"]),
    ("向上汇报", ["向上汇报 技巧", "结构化表达 汇报"]),
]

BAD_TITLE = re.compile(
    r"学完即就业|包就业|内部版|籽料|资料自取|免费领|领取资料|加群|公众号|助教|"
    r"私聊|加微|微信|QQ群|副业|接单|赚钱|训练营|报名|试听|2026必看|全网最|"
    r"B站强推|三天精通|七天精通|速成|一刀不剪|合集领取|白嫖|保姆级.*领|"
    r"零基础.*就业|转行.*必看|点击.*获取",
    re.I,
)
BAD_DESC = re.compile(r"公众号|助教|加群|领取资料|加微|微信|QQ群|私信|课程资料|获取视频文档", re.I)
GOOD_HINT = re.compile(r"教程|入门|基础|实战|讲解|方法|原理|案例|详解|从零|手把手|系统", re.I)


def api(url):
    req = urllib.request.Request(url, headers=HEADERS)
    with urllib.request.urlopen(req, timeout=15) as r:
        return json.load(r)


def search(keyword, page=1):
    qs = urllib.parse.urlencode({"search_type": "video", "keyword": keyword, "page": page})
    d = api("https://api.bilibili.com/x/web-interface/wbi/search/type?" + qs)
    if d.get("code") != 0:
        return []
    return d.get("data", {}).get("result") or []


def view(bvid):
    d = api("https://api.bilibili.com/x/web-interface/view?bvid=" + bvid)
    if d.get("code") != 0:
        return None
    return d.get("data")


def clean(s):
    return re.sub(r"<[^>]+>", "", s or "").strip()


def duration_minutes(raw):
    s = str(raw)
    if ":" in s:
        parts = s.split(":")
        try:
            if len(parts) == 2:
                return int(parts[0]) + int(parts[1]) / 60
            if len(parts) == 3:
                return int(parts[0]) * 60 + int(parts[1]) + int(parts[2]) / 60
        except ValueError:
            return 0
    try:
        return int(s) / 60
    except ValueError:
        return 0


def core_token(keyword):
    """取搜索词里最核心的一段，用于判断标题是否相关。"""
    first = keyword.split()[0]
    return first[:4] if len(first) > 4 else first


def candidate_ok(row, token):
    title = clean(row.get("title"))
    desc = clean(row.get("description"))
    mins = duration_minutes(row.get("duration"))
    play = int(row.get("play") or 0)
    if not title or len(title) > 90:
        return False
    if BAD_TITLE.search(title) or BAD_DESC.search(desc):
        return False
    if mins < 5 or mins > 600:
        return False
    if play < 5000:
        return False
    if token and token.lower() not in title.lower():
        return False
    return True


def score(row):
    play = max(1, int(row.get("play") or 0))
    mins = duration_minutes(row.get("duration"))
    s = math.log10(play)
    if GOOD_HINT.search(clean(row.get("title"))):
        s += 0.6
    if 10 <= mins <= 180:
        s += 0.5
    if mins > 300:
        s -= 0.8
    return s


def main():
    all_courses = {}   # bvid -> record
    by_skill = {}
    report = []

    for skill, keywords in SKILL_KEYWORDS:
        rows, seen = [], set()
        for kw in keywords:
            try:
                found = search(kw)
            except Exception as e:
                report.append(f"SEARCH_FAIL {skill} {kw}: {e}")
                continue
            token = core_token(kw)
            for r in found:
                bvid = r.get("bvid")
                if not bvid or bvid in seen:
                    continue
                seen.add(bvid)
                if candidate_ok(r, token):
                    rows.append(r)
            time.sleep(0.25)
        rows.sort(key=score, reverse=True)

        picked = []
        for r in rows[:10]:
            if len(picked) >= 3:
                break
            bvid = r.get("bvid")
            try:
                v = view(bvid)
            except Exception as e:
                report.append(f"VIEW_FAIL {bvid}: {e}")
                continue
            time.sleep(0.25)
            if not v:
                continue
            pages = v.get("pages") or []
            title = clean(v.get("title"))
            desc = clean(v.get("desc") or v.get("description") or "")
            if BAD_TITLE.search(title) or BAD_DESC.search(desc):
                continue
            rec = {
                "bvid": bvid,
                "title": title,
                "url": "https://www.bilibili.com/video/" + bvid,
                "owner": (v.get("owner") or {}).get("name", ""),
                "publishedAt": time.strftime("%Y-%m-%d", time.localtime(v.get("pubdate", 0))),
                "episodeCount": int(v.get("videos") or len(pages) or 1),
                "verifiedChapter": clean(pages[0].get("part")) if pages else title,
                "seconds": int(v.get("duration") or 0),
                "verifiedAt": VERIFIED_AT,
                "play": int((v.get("stat") or {}).get("view") or 0),
            }
            if not rec["owner"] or not rec["title"]:
                continue
            all_courses.setdefault(bvid, rec)
            picked.append(bvid)

        by_skill[skill] = picked
        report.append(f"{skill}: {len(picked)} 门 -> {', '.join(picked)}")
        print(f"[{len(by_skill)}/{len(SKILL_KEYWORDS)}] {skill}: {len(picked)}", flush=True)

    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(
            {"verifiedAt": VERIFIED_AT, "source": "api.bilibili.com/x/web-interface/view + wbi/search/type",
             "courses": list(all_courses.values()), "bySkill": by_skill},
            f, ensure_ascii=False, indent=2,
        )
    with open(os.path.join(ROOT, "data", "verify-report.txt"), "w", encoding="utf-8") as f:
        f.write("\n".join(report))
    print("TOTAL courses:", len(all_courses), " skills:", len(by_skill), flush=True)
    missing = [s for s, v in by_skill.items() if len(v) < 2]
    print("SKILLS WITH <2:", missing, flush=True)


if __name__ == "__main__":
    main()
