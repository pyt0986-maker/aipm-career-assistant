"""
补齐最后几个标签：B 站搜索 API 被风控时，改用搜索页 HTML 提取 BV 号，
再用 view 接口逐条核实真实字段。字段依旧只来自 B 站接口。

用法：python scripts/fill_by_search_page.py
输出：合并写回 data/verified-courses.json
"""
import json
import os
import re
import time
import urllib.parse
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PATH = os.path.join(ROOT, "data", "verified-courses.json")
VERIFIED_AT = "2026-12-09"
HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36",
    "Referer": "https://www.bilibili.com/",
}

TARGETS = [
    ("Jira / TAPD", ["Jira 教程", "TAPD 教程"], r"jira|tapd|禅道"),
    ("A/B 测试", ["A/B测试 教程", "AB实验 教程"], r"A\s*/?\s*B|AB测试|AB实验|ab实验|对照实验|假设检验"),
]

BAD_TITLE = re.compile(
    r"学完即就业|包就业|内部版|籽料|资料自取|免费领|领取资料|加群|公众号|助教|"
    r"私聊|加微|微信|QQ群|副业|接单|赚钱|训练营|报名|试听|2026必看|全网最|"
    r"B站强推|三天精通|七天精通|速成|一刀不剪|合集领取|白嫖|零基础.*就业|"
    r"转行.*必看|点击.*获取|保姆级|全\d+集|最新完整版|草履虫|公认最好|一键", re.I)
BAD_DESC = re.compile(r"公众号|助教|加群|领取资料|加微|微信|QQ群|私信|课程资料|获取视频文档")


def get(url):
    req = urllib.request.Request(url, headers=HEADERS)
    with urllib.request.urlopen(req, timeout=15) as r:
        return r.read()


def clean(s):
    return re.sub(r"<[^>]+>", "", str(s or "")).strip()


def bvids_from_page(keyword):
    url = "https://search.bilibili.com/all?keyword=" + urllib.parse.quote(keyword)
    html = get(url).decode("utf-8", "ignore")
    return list(dict.fromkeys(re.findall(r"BV[0-9A-Za-z]{10}", html)))[:30]


def main():
    data = json.load(open(PATH, encoding="utf-8"))
    records = {c["bvid"]: c for c in data["courses"]}
    by_skill = data["bySkill"]

    for skill, keywords, must in TARGETS:
        need = 2 - len(by_skill.get(skill, []))
        if need <= 0:
            continue
        pat = re.compile(must, re.I)
        candidates = []
        for kw in keywords:
            try:
                candidates.extend(bvids_from_page(kw))
            except Exception as e:
                print("PAGE_FAIL", kw, e, flush=True)
            time.sleep(0.4)
        print(f"{skill}: page bvids={len(set(candidates))}", flush=True)

        got = []
        for bvid in dict.fromkeys(candidates):
            if len(got) >= need:
                break
            if bvid in records:
                continue
            try:
                d = json.loads(get("https://api.bilibili.com/x/web-interface/view?bvid=" + bvid))
            except Exception:
                continue
            time.sleep(0.25)
            v = d.get("data") or {}
            if d.get("code") != 0 or not v.get("title") or not (v.get("owner") or {}).get("name"):
                continue
            title = clean(v.get("title"))
            if not pat.search(title) or BAD_TITLE.search(title) or BAD_DESC.search(clean(v.get("desc"))):
                continue
            secs = int(v.get("duration") or 0)
            if secs < 300 or secs > 36000:
                continue
            pages = v.get("pages") or []
            records[bvid] = {
                "bvid": bvid,
                "title": title,
                "url": "https://www.bilibili.com/video/" + bvid,
                "owner": (v.get("owner") or {}).get("name", ""),
                "publishedAt": time.strftime("%Y-%m-%d", time.localtime(v.get("pubdate", 0))),
                "episodeCount": int(v.get("videos") or len(pages) or 1),
                "verifiedChapter": clean(pages[0].get("part")) if pages else title,
                "seconds": secs,
                "verifiedAt": VERIFIED_AT,
                "play": int((v.get("stat") or {}).get("view") or 0),
            }
            got.append(bvid)
            print("  +", bvid, title[:50], flush=True)
        by_skill.setdefault(skill, []).extend(got)

    data["courses"] = list(records.values())
    data["bySkill"] = by_skill
    with open(PATH, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
    print("TOTAL", len(records), "STILL <2:", [s for s, v in by_skill.items() if len(v) < 2], flush=True)


if __name__ == "__main__":
    main()
