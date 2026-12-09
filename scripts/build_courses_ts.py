"""
把 data/verified-courses.json 编译成自包含的 lib/courses.ts。

lib/courses.ts 不 import JSON / 其他模块，是为了让 tests/*.mjs 的轻量 TS loader
能直接加载（该 loader 会把相对 import 解析成空对象）。

用法：python scripts/build_courses_ts.py
"""
import json
import os
import re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, "data", "verified-courses.json")
OUT = os.path.join(ROOT, "lib", "courses.ts")

# 人工核实、按诊断维度挂课的 6 门（精简为三题后全部重挂到 q1 / q5 / q6）
MANUAL = [
    dict(id="course_pm_basics", title="产品经理基础入门到实战，2小时快速学会做项目！",
         bvid="BV1oa411W7EC", owner="黑马产品经理", dimensions=["q1"],
         basis="用一个实际项目讲立项、可行性分析、产品规划到方案设计，帮你把「听懂了但不会做」的问题拆成谁、什么场景、卡在哪一步，以及怎么算真的解决了。全片 7 集，标题标注 2 小时，适合作为第一周主线课。",
         chapter="1.项目开发设计流程-1", published="2022-07-01", episodes=7, minutes=None,
         level="入门", pace="紧凑"),
    dict(id="course_ai_prototype", title="AI产品经理Gemini3 & ai studio实践教程",
         bvid="BV1SdBvBLEoA", owner="AI产品经理PMGao", dimensions=["q5", "q6"],
         basis="演示把 AI 能力插进应用、部署成网页、再迭代，对应「AI 场景判断」和「AI 输出核查」：改完要能验证。全片 8 集，可挑 P2「将gemini3开发的APP为网页应用的流程演示」和 P3「如何在应用中插入ai大模型能力」看。",
         chapter="AI产品经理Gemini3 & ai studio实践教程", published="2025-12-26", episodes=8, minutes=None,
         level="进阶", pace="平缓"),
    dict(id="course_data_analysis", title="DeepSeek文本挖掘实战",
         bvid="BV1QYJtzAEVL", owner="和鲸社区", dimensions=["q1"],
         basis="从数据采集到洞察呈现的完整流程，适合学习「怎么确认自己的判断是对的」：看什么数据、从哪个渠道拿到。单集，UP 主为数据科学社区，非引流号。",
         chapter="DeepSeek文本挖掘实战", published="2025-05-20", episodes=1, minutes=56,
         level="进阶", pace="紧凑"),
    dict(id="course_research_basic", title="面试必备！每个人都应该掌握的快速调研法",
         bvid="BV1pF411f7yD", owner="老蒋巨靠谱", dimensions=["q1"],
         basis="讲怎么把一件事调研清楚、怎么提问与取舍，对应「理解需求」：先问清卡点、当时的情况和可能原因，而不是急着给方案。单集约 22 分钟，UP 主为商业分析类创作者，非引流号。适合作为理解需求的第一门课。",
         chapter="面试必备！每个人都应该掌握的快速调研法", published="2023-08-04", episodes=1, minutes=22,
         level="入门", pace="紧凑"),
    dict(id="course_research_advanced", title="每个人都应该掌握的快速调研法2.0！",
         bvid="BV1XXk7YUEsS", owner="老蒋巨靠谱", dimensions=["q1"],
         basis="1.0 的进阶版，用 AI 辅助整理调研问题、以新能源汽车为例，对应「理解需求」的追问设计：怎么把卡点和原因问出来。单集约 19 分钟。觉得 1.0 太浅可换这门。",
         chapter="每个人都应该掌握的快速调研法2.0！", published="2024-12-17", episodes=1, minutes=19,
         level="进阶", pace="紧凑"),
    dict(id="course_business_ten", title="小白想要理解商业，从这十个问题开始",
         bvid="BV14w411D7qk", owner="老蒋巨靠谱", dimensions=["q1"],
         basis="用十个问题搭起理解业务的框架，附属于「快速调研」系列下集，对应「理解需求」的业务背景：先弄清事情发生在什么情况下。单集约 23 分钟，节奏平缓，适合觉得调研法太绕的换课。",
         chapter="理解商业的十个问题【学会快速调研(下)】", published="2023-09-02", episodes=1, minutes=23,
         level="入门", pace="平缓"),
]


def ts(s):
    """转成 TS 双引号字符串字面量。"""
    return json.dumps(str(s or ""), ensure_ascii=False)


def main():
    data = json.load(open(SRC, encoding="utf-8"))
    records = {c["bvid"]: c for c in data["courses"]}
    by_skill = data["bySkill"]

    # 一门课可能被多个标签命中：反过来建 bvid -> [标签]
    skill_of = {}
    for skill, bvids in by_skill.items():
        for b in bvids:
            skill_of.setdefault(b, []).append(skill)

    lines = []
    a = lines.append
    a("/**")
    a(" * 已核实课程库（公共表 courses 的本地 Demo 版）")
    a(" *")
    a(" * 数据分两类，全部来自 B 站公开接口，没有任何编造的链接/标题/章节：")
    a(" * 1) 人工核实的 6 门：按诊断维度 q1 / q5 / q6 挂课，含人工判断的难度与节奏；")
    a(" * 2) 批量核实的课程：按技能标签挂载，由 scripts/verify_bilibili_courses.py 用")
    a(" *    wbi/search/type 搜索 + view 逐条核对（标题/UP主/发布日期/分P/P1章节/时长），")
    a(" *    反引流规则剔除营销课后收录。批量条目未做人工内容审查，难度与节奏统一标注")
    a(" *    为「入门 / 紧凑」，仅用于计划展示，不代表对课程质量的承诺。")
    a(" *")
    a(" * 收录原则：只收真实存在、接口能返回的课程；多P课程不填 minutes，")
    a(" * 避免用全片时长误导只看几集的预算校验；无法核实的字段一律留空。")
    a(" *")
    a(" * 运行时扩展：用户补充预设之外的技能时，服务端实时搜课并核实后")
    a(" * 由 registerCourses() 注册，getCourse/coursesForSkill 会一并查到。")
    a(" */")
    a('export interface Course {')
    a('  id: string;')
    a('  title: string;')
    a('  url: string;')
    a('  owner: string;')
    a('  /** 对应能力维度（questions.ts 的 id）；按技能挂载的课为空 */')
    a('  dimensions: string[];')
    a('  /** 对应 SKILL_GROUPS 里的技能标签 */')
    a('  skills: string[];')
    a('  /** 为什么推荐这门课 */')
    a('  matchBasis: string;')
    a('  /** 接口返回的 P1 章节原文 */')
    a('  verifiedChapter: string;')
    a('  /** 核实日期 */')
    a('  verifiedAt: string;')
    a('  /** 发布日期，来自接口 pubdate */')
    a('  publishedAt: string;')
    a('  /** 分P数量，来自接口 pages.length */')
    a('  episodeCount: number;')
    a('  /** 全片时长（分钟）；多P课程不填 */')
    a('  minutes?: number;')
    a('  /** 难度标注（人工 6 门为编辑判断，批量条目统一「入门」） */')
    a('  level: "入门" | "进阶";')
    a('  /** 节奏标注（同上） */')
    a('  pace: "紧凑" | "平缓";')
    a('  /** 是否运行时实时核实后注册 */')
    a('  live?: boolean;')
    a('}')
    a('')
    a('/** 全站核实日期 */')
    a(f'export const VERIFIED_AT = {ts(data["verifiedAt"])};')
    a('')
    a('export const COURSES: Course[] = [')

    def emit(c):
        a("  {")
        a(f"    id: {ts(c['id'])},")
        a(f"    title: {ts(c['title'])},")
        a(f"    url: {ts(c['url'])},")
        a(f"    owner: {ts(c['owner'])},")
        a(f"    dimensions: {json.dumps(c['dimensions'], ensure_ascii=False)},")
        a(f"    skills: {json.dumps(c['skills'], ensure_ascii=False)},")
        a(f"    matchBasis: {ts(c['matchBasis'])},")
        a(f"    verifiedChapter: {ts(c['verifiedChapter'])},")
        a(f"    verifiedAt: {ts(c['verifiedAt'])},")
        a(f"    publishedAt: {ts(c['publishedAt'])},")
        a(f"    episodeCount: {c['episodeCount']},")
        if c["minutes"] is not None:
            a(f"    minutes: {c['minutes']},")
        a(f"    level: {ts(c['level'])},")
        a(f"    pace: {ts(c['pace'])},")
        a("  },")

    for m in MANUAL:
        c = dict(
            id=m["id"], title=m["title"],
            url="https://www.bilibili.com/video/" + m["bvid"],
            owner=m["owner"], dimensions=m["dimensions"], skills=[],
            matchBasis=m["basis"], verifiedChapter=m["chapter"],
            verifiedAt=data["verifiedAt"], publishedAt=m["published"],
            episodeCount=m["episodes"], minutes=m["minutes"],
            level=m["level"], pace=m["pace"],
        )
        a("  // 人工核实：按诊断维度挂课")
        emit(c)

    a("  // 批量核实：按技能标签挂课")
    for bvid, r in records.items():
        skills = skill_of.get(bvid, [])
        mins = round(r["seconds"] / 60) if r["episodeCount"] == 1 and r["seconds"] else None
        c = dict(
            id="v_" + bvid, title=r["title"], url=r["url"], owner=r["owner"],
            dimensions=[], skills=skills,
            matchBasis="按「" + "、".join(skills) + "」检索并核实：标题、UP主、发布日期、分P数与 P1 章节均来自 B 站接口；未做人工内容审查。",
            verifiedChapter=r["verifiedChapter"], verifiedAt=r["verifiedAt"],
            publishedAt=r["publishedAt"], episodeCount=r["episodeCount"],
            minutes=mins, level="入门", pace="紧凑",
        )
        emit(c)

    a("];")
    a("")
    a("/** 运行时注册：服务端实时核实后的课程，先查静态库再查这里 */")
    a("const registered = new Map<string, Course>();")
    a("")
    a("export function registerCourses(list: Course[]): void {")
    a("  for (const c of list) {")
    a("    if (c && c.id && !registered.has(c.id)) registered.set(c.id, c);")
    a("  }")
    a("}")
    a("")
    a("function allCourses(): Course[] {")
    a("  return [...COURSES, ...registered.values()];")
    a("}")
    a("")
    a("/** 按能力维度取推荐课；没有对口课时返回空数组，由计划生成用自主练习补位 */")
    a("export function coursesForDimension(dimensionId: string): Course[] {")
    a("  return allCourses().filter((c) => c.dimensions.includes(dimensionId));")
    a("}")
    a("")
    a("/** 按技能标签取课：先精确匹配，再退化为包含匹配（用户自定义技能写法可能略有出入） */")
    a("export function coursesForSkill(skill: string): Course[] {")
    a("  const key = skill.trim();")
    a("  if (!key) return [];")
    a("  const all = allCourses();")
    a("  const exact = all.filter((c) => (c.skills ?? []).some((s) => s === key));")
    a("  if (exact.length) return exact;")
    a("  return all.filter((c) => (c.skills ?? []).some((s) => key.includes(s) || s.includes(key)));")
    a("}")
    a("")
    a("/** 核对课程 ID 是否存在，供计划生成后的程序校验使用 */")
    a("export function isKnownCourse(id: string): boolean {")
    a("  return Boolean(getCourse(id));")
    a("}")
    a("")
    a("/** 按 ID 取课程，用于渲染时从 ID 还原真实字段（不信任 AI 输出的名称/链接） */")
    a("export function getCourse(id: string): Course | undefined {")
    a("  return COURSES.find((c) => c.id === id) ?? registered.get(id);")
    a("}")

    with open(OUT, "w", encoding="utf-8", newline="\n") as f:
        f.write("\n".join(lines) + "\n")

    counts = {s: len(v) for s, v in by_skill.items()}
    print("wrote", OUT, "courses:", len(MANUAL) + len(records), "skills:", len(counts))
    print("skills with <2:", [s for s, n in counts.items() if n < 2])


if __name__ == "__main__":
    main()
