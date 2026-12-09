"""
补齐课程库里不足两门的技能标签。

B 站搜索接口可能对本机 IP 静默限流（返回 code=0 但结果为空），
因此改用不受搜索风控的「相关视频」接口做候选扩展：
  已核实课程 -> archive/related 扩展候选池 -> 按标签关键词过滤 -> view 逐条核实。
所有字段依旧只来自 B 站接口，不编造。

用法：python scripts/fill_missing_courses.py
输出：合并写回 data/verified-courses.json
"""
import json
import os
import re
import time
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PATH = os.path.join(ROOT, "data", "verified-courses.json")
VERIFIED_AT = "2026-12-09"
HEADERS = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)", "Referer": "https://www.bilibili.com/"}

# 缺失标签 -> 标题必须命中的关键词（尽量具体，避免宽泛词误匹配）
PATTERNS = {
    "AI 输出核查": r"幻觉|评测|评估|核查|准确率|准确性|大模型.*测|AI.*错",
    "Axure 原型": r"Axure|axure|AXURE",
    "Figma": r"Figma|figma|FIGMA",
    "SQL 取数": r"\bSQL\b|sql|MySQL|mysql|数据库.*查询",
    "多维表格": r"多维表格|飞书|钉钉|Notion|在线表格|表格.*管理",
    "Jira / TAPD": r"Jira|jira|JIRA|TAPD|tapd|禅道|需求管理|研发管理|缺陷管理",
    "汇报材料": r"PPT|ppt|汇报|述职|幻灯片|演示文稿",
    "指标与埋点": r"埋点|指标体系|数据指标|北极星",
    "A/B 测试": r"A/B|AB测试|ab测试|灰度|对照实验|实验设计|假设检验|增长实验",
    "数据看板": r"看板|仪表盘|数据可视化|Dashboard|dashboard|BI.*报",
    "用户行为分析": r"用户行为|行为分析|漏斗|留存|转化|用户画像|用户.*分析",
    "跨部门协作": r"跨部门|跨团队|协作|协同办公|沟通技巧",
    "项目推进": r"项目管理|项目推进|敏捷|Scrum|scrum|进度管理|PMP|研发流程",
    "复盘总结": r"复盘|复盘方法|项目总结|retro",
    "流程优化": r"流程优化|业务流程|流程梳理|SOP|流程管理",
    "向上汇报": r"向上汇报|向上管理|结构化表达|结构化汇报|金字塔原理|汇报|工作汇报|表达",
}

BAD_TITLE = re.compile(
    r"学完即就业|包就业|内部版|籽料|资料自取|免费领|领取资料|加群|公众号|助教|"
    r"私聊|加微|微信|QQ群|副业|接单|赚钱|训练营|报名|试听|2026必看|全网最|"
    r"B站强推|三天精通|七天精通|速成|一刀不剪|合集领取|白嫖|零基础.*就业|"
    r"转行.*必看|点击.*获取|保姆级|全\d+集|最新完整版|草履虫|公认最好|一键",
    re.I,
)
BAD_DESC = re.compile(r"公众号|助教|加群|领取资料|加微|微信|QQ群|私信|课程资料|获取视频文档")


def api(url):
    req = urllib.request.Request(url, headers=HEADERS)
    with urllib.request.urlopen(req, timeout=12) as r:
        return json.load(r)


def clean(s):
    return re.sub(r"<[^>]+>", "", str(s or "")).strip()


def main():
    data = json.load(open(PATH, encoding="utf-8"))
    records = {c["bvid"]: c for c in data["courses"]}
    by_skill = data["bySkill"]
    missing = [s for s, v in by_skill.items() if len(v) < 2]
    print("missing:", len(missing), missing, flush=True)

    # 1) 从所有已核实课程出发，扩展候选池
    seeds = list(records.keys())
    pool = {}
    for i, bvid in enumerate(seeds):
        try:
            d = api("https://api.bilibili.com/x/web-interface/archive/related?bvid=" + bvid)
            rows = d.get("data") or []
        except Exception as e:
            print("RELATED_FAIL", bvid, e, flush=True)
            rows = []
        for r in rows:
            b = r.get("bvid")
            if b and b not in records:
                pool[b] = {"bvid": b, "title": clean(r.get("title")),
                           "duration": r.get("duration", 0),
                           "owner": (r.get("owner") or {}).get("name", "")}
        time.sleep(0.2)
        if (i + 1) % 15 == 0:
            print(f"related {i+1}/{len(seeds)} pool={len(pool)}", flush=True)
    print("pool size:", len(pool), flush=True)

    # 2) 为每个缺失标签挑候选并核实
    used = set()
    for skill in missing:
        pat = re.compile(PATTERNS.get(skill, re.escape(skill[:2])), re.I)
        cands = [c for c in pool.values()
                 if pat.search(c["title"])
                 and not BAD_TITLE.search(c["title"])
                 and 300 <= int(c.get("duration") or 0) <= 36000
                 and c["bvid"] not in used]
        print(f"{skill}: candidates={len(cands)}", flush=True)
        need = 2 - len(by_skill.get(skill, []))
        got = []
        for c in cands[:12]:
            if len(got) >= need:
                break
            try:
                v = api("https://api.bilibili.com/x/web-interface/view?bvid=" + c["bvid"])
            except Exception:
                continue
            time.sleep(0.2)
            d = v.get("data") or {}
            if v.get("code") != 0 or not d.get("title") or not (d.get("owner") or {}).get("name"):
                continue
            title = clean(d.get("title"))
            desc = clean(d.get("desc"))
            if BAD_TITLE.search(title) or BAD_DESC.search(desc):
                continue
            pages = d.get("pages") or []
            rec = {
                "bvid": c["bvid"],
                "title": title,
                "url": "https://www.bilibili.com/video/" + c["bvid"],
                "owner": (d.get("owner") or {}).get("name", ""),
                "publishedAt": time.strftime("%Y-%m-%d", time.localtime(d.get("pubdate", 0))),
                "episodeCount": int(d.get("videos") or len(pages) or 1),
                "verifiedChapter": clean(pages[0].get("part")) if pages else title,
                "seconds": int(d.get("duration") or 0),
                "verifiedAt": VERIFIED_AT,
                "play": int((d.get("stat") or {}).get("view") or 0),
            }
            records[c["bvid"]] = rec
            used.add(c["bvid"])
            got.append(c["bvid"])
        by_skill.setdefault(skill, []).extend(got)
        print(f"  -> {skill}: +{len(got)}", flush=True)

    data["courses"] = list(records.values())
    data["bySkill"] = by_skill
    with open(PATH, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
    still = [s for s, v in by_skill.items() if len(v) < 2]
    print("TOTAL", len(records), "STILL <2:", still, flush=True)


if __name__ == "__main__":
    main()
