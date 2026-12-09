"""
课程库质量清洗 + 定向补齐。

批量核实阶段靠「相关视频 / 关键词」扩展，会混进标题命中但内容跑题的课
（例：门锁 A/B/C 级锁被当成 A/B 测试）。本脚本按每个标签的
「标题必须命中 / 标题禁止出现」规则清洗，不足两门的用 B 站搜索页
定向找课并逐条 view 核实补回。所有字段依旧只来自 B 站接口。

用法：python scripts/clean_and_refill.py
输出：合并写回 data/verified-courses.json，并打印每标签最终课程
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

# skill -> (搜索关键词, 标题必须命中, 标题禁止出现)
RULES = {
    "AI 工具应用": (["DeepSeek 使用教程", "AI 工具 入门教程"], r"DeepSeek|ChatGPT|AI工具|大模型.*使用|AI.*入门", r"视频制作|剪辑|Harness|年薪|就业|保姆级|全\d+集|付费使用|满血版|Flash"),
    "AI 场景判断": (["AI 产品经理 场景 落地", "AI 应用场景 案例"], r"AI.*场景|场景.*AI|AI.*落地|AI产品经理|AI-native|AI.*应用", r"年薪|就业|保姆级"),
    "提示词编写": (["提示词工程 教程", "Prompt 教程"], r"提示词|Prompt|prompt", r"草履虫|公认最好|年薪|一口气|Comfyui|ComfyUI|反推|翻译提示词|绘图|画出"),
    "AI 输出核查": (["大模型 幻觉 评测", "AI 输出 核查 教程"], r"幻觉|核查|评测|评估|准确性|大模型.*测试|AI.*测试", r"年薪|转型|就业|最牛|入门到精通.*软件测试|Whisper|Transcribe|语音识别|游戏开发|找Bug|GUT"),
    "效果评测与评测集": (["大模型 评测集 教程", "LLM 评测 方法"], r"评测集|评测|模型评估|测试用例|Benchmark|benchmark|效果评估", r"装进背包|最牛|年薪|就业"),
    "知识库问答": (["RAG 知识库 教程", "RAG 实战 入门"], r"RAG|知识库", r"喂饭级|年薪"),
    "AI 智能体": (["AI Agent 教程 入门", "智能体 搭建 教程"], r"Agent|智能体|AI代理", r"村里姑姑|保姆级|花冤枉钱|年薪|全套教程|2027"),
    "模型选型与成本": (["大模型 选型 对比", "模型 API 成本 对比"], r"模型.*选型|模型.*对比|模型.*横评|API.*成本|免费.*API|模型配置|大模型.*横评", r"花冤枉钱|年薪"),
    "AI 编程": (["AI 编程 教程", "Vibe Coding 教程"], r"AI编程|AI 编程|Vibe Coding|Codex|Trae|Cursor|AI.*开发|AI.*写代码", r"年薪|就业"),
    "需求调研": (["需求调研 方法 教程", "用户调研 方法"], r"需求调研|用户调研", r"年薪|就业"),
    "用户访谈": (["用户访谈 方法 教程", "用户访谈 技巧"], r"用户访谈|访谈", r"年薪|就业"),
    "竞品分析": (["竞品分析 教程", "竞品分析 方法"], r"竞品分析", r"年薪|就业"),
    "PRD 撰写": (["PRD 文档 教程", "产品需求文档 怎么写"], r"PRD|需求文档", r"年薪|就业"),
    "流程图与信息架构": (["信息架构 教程 产品", "业务流程图 画法"], r"流程图|信息架构", r"年薪|就业"),
    "原型设计": (["原型设计 教程 产品经理", "产品原型 入门"], r"原型设计|产品原型|画原型|原型", r"年薪|就业"),
    "数据分析": (["数据分析 入门 教程 产品经理", "数据分析 方法 教程"], r"数据分析|数据统计|分析方法", r"液相色谱|色谱仪|Excel、Word|论文|SPSS|办公软件实操|文员"),
    "Excel / 表格处理": (["Excel 函数 教程", "Excel 数据透视表 教程"], r"Excel|EXCEL|表格", r"文员|年薪|就业"),
    "Xmind 思维导图": (["Xmind 教程", "思维导图 教程"], r"Xmind|xmind|思维导图", r"年薪|就业"),
    "Axure 原型": (["Axure 教程", "Axure 入门"], r"Axure|axure", r"年薪|就业"),
    "Figma": (["Figma 教程 入门", "Figma UI 设计"], r"Figma|figma", r"年薪|就业"),
    "SQL 取数": (["SQL 入门 教程", "SQL 查询 教程"], r"\bSQL\b|sql|MySQL|mysql", r"Java.*面试|八股文|面试突击|年薪|SQL注入|注入|网络安全|强登|无密码|渗透"),
    "多维表格": (["飞书多维表格 教程", "多维表格 入门教程"], r"多维表格|飞书.*表格|飞书多维", r"Codex|自动化办公|进销存|出入库|剪辑"),
    "Jira / TAPD": (["Jira 教程", "TAPD 教程"], r"Jira|jira|TAPD|tapd", r"年薪|就业"),
    "汇报材料": (["工作汇报 PPT 教程", "结构化汇报 教程"], r"PPT|ppt|汇报|幻灯片|述职", r"效率提升100倍|一口气搞定|最适合小白|100倍"),
    "指标与埋点": (["数据埋点 教程", "数据指标 体系 教程"], r"埋点|数据指标|指标体系", r"年薪|就业"),
    "A/B 测试": (["A/B测试 教程 原理", "AB实验 教程"], r"A/B测试|AB测试|AB实验|A/B 测试|对照实验|假设检验", r"门锁|锁区别|A/B/C|锁芯"),
    "数据看板": (["数据看板 教程", "BI 看板 制作"], r"看板|BI|数据可视化|Dashboard", r"年薪|就业"),
    "用户行为分析": (["用户行为分析 教程", "漏斗分析 留存 教程"], r"用户行为|漏斗|留存|转化率|行为分析", r"年薪|就业"),
    "跨部门协作": (["跨部门协作 沟通 教程", "跨部门沟通 方法"], r"跨部门|跨团队|部门协作|团队协作|协作.*沟通", r"Agent|agent|多agent|Orca|智能体"),
    "项目推进": (["项目管理 入门 教程", "敏捷项目管理 教程"], r"项目管理|项目推进|敏捷开发|Scrum|进度管理", r"软考|考前|串讲|速通|年薪"),
    "复盘总结": (["复盘 方法 教程", "项目复盘 怎么做"], r"复盘", r"鱼灾|养鱼|大肥鱼|游戏|比赛复盘|行测|公考|考研|申论"),
    "流程优化": (["流程优化 方法", "业务流程 梳理 教程"], r"流程优化|业务流程|SOP|流程梳理", r"年薪|就业"),
    "向上汇报": (["向上汇报 技巧", "结构化表达 汇报"], r"汇报|表达|金字塔原理|结构化", r"年薪|就业"),
}

BAD_TITLE = re.compile(
    r"学完即就业|包就业|内部版|籽料|资料自取|免费领|领取资料|加群|公众号|助教|"
    r"私聊|加微|微信|QQ群|副业|接单|赚钱|训练营|报名|试听|2026必看|全网最|"
    r"B站强推|三天精通|七天精通|速成|一刀不剪|合集领取|白嫖|零基础.*就业|"
    r"转行.*必看|点击.*获取|保姆级|全\d+集|最新完整版|草履虫|公认最好|一键|"
    r"喂饭级|村里姑姑|年薪\d+W|花冤枉钱|效率提升100倍", re.I)
BAD_DESC = re.compile(r"公众号|助教|加群|领取资料|加微|微信|QQ群|私信|课程资料|获取视频文档")


def get(url):
    req = urllib.request.Request(url, headers=HEADERS)
    with urllib.request.urlopen(req, timeout=15) as r:
        return r.read()


def clean(s):
    return re.sub(r"<[^>]+>", "", str(s or "")).strip()


def bvids_from_page(kw):
    try:
        html = get("https://search.bilibili.com/all?keyword=" + urllib.parse.quote(kw)).decode("utf-8", "ignore")
        return list(dict.fromkeys(re.findall(r"BV[0-9A-Za-z]{10}", html)))[:30]
    except Exception as e:
        print("PAGE_FAIL", kw, e, flush=True)
        return []


def acceptable(title, must, ban):
    if not re.search(must, title, re.I):
        return False
    if re.search(ban, title, re.I):
        return False
    if BAD_TITLE.search(title):
        return False
    return True


def main():
    data = json.load(open(PATH, encoding="utf-8"))
    records = {c["bvid"]: c for c in data["courses"]}
    by_skill = data["bySkill"]

    # 1) 清洗：按标签规则剔除跑题/营销课
    for skill, (_, must, ban) in RULES.items():
        kept = [b for b in by_skill.get(skill, [])
                if b in records and acceptable(records[b]["title"], must, ban)]
        dropped = len(by_skill.get(skill, [])) - len(kept)
        by_skill[skill] = kept
        if dropped:
            print(f"clean {skill}: -{dropped}", flush=True)

    # 2) 定向补齐：搜索页 BV 号 -> view 核实 -> 规则过滤
    for skill, (keywords, must, ban) in RULES.items():
        need = 2 - len(by_skill.get(skill, []))
        if need <= 0:
            continue
        cands = []
        for kw in keywords:
            cands.extend(bvids_from_page(kw))
            time.sleep(0.4)
        got = []
        for bvid in dict.fromkeys(cands):
            if len(got) >= need:
                break
            if bvid in by_skill[skill] or bvid in records:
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
            if not acceptable(title, must, ban):
                continue
            if BAD_DESC.search(clean(v.get("desc"))):
                continue
            secs = int(v.get("duration") or 0)
            if secs < 300 or secs > 36000:
                continue
            pages = v.get("pages") or []
            records[bvid] = {
                "bvid": bvid, "title": title,
                "url": "https://www.bilibili.com/video/" + bvid,
                "owner": (v.get("owner") or {}).get("name", ""),
                "publishedAt": time.strftime("%Y-%m-%d", time.localtime(v.get("pubdate", 0))),
                "episodeCount": int(v.get("videos") or len(pages) or 1),
                "verifiedChapter": clean(pages[0].get("part")) if pages else title,
                "seconds": secs, "verifiedAt": VERIFIED_AT,
                "play": int((v.get("stat") or {}).get("view") or 0),
            }
            got.append(bvid)
            print(f"  refill {skill}: + {bvid} {title[:45]}", flush=True)
        by_skill[skill] = by_skill.get(skill, []) + got

    # 3) 只保留仍被标签引用的课程，避免库里出现无标签的孤立条目
    used = {b for bvs in by_skill.values() for b in bvs}
    data["courses"] = [r for b, r in records.items() if b in used]
    data["bySkill"] = by_skill
    with open(PATH, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)

    print("=== FINAL ===", flush=True)
    for skill, bvs in by_skill.items():
        print(f"{skill}: {len(bvs)}", flush=True)
        for b in bvs:
            print("   ", records.get(b, {}).get("title", "")[:60], flush=True)
    print("TOTAL", len(data["courses"]), "STILL <2:", [s for s, v in by_skill.items() if len(v) < 2], flush=True)


if __name__ == "__main__":
    main()
