# AI PM 跨行学习助手

面向「想转 AI 产品经理的跨行者」的学习诊断工具：讲清你的经历 → 用情境题测出你和岗位的差距 → 生成一份带真实课程的学习计划。

在线体验：https://aipm-career-assistant.app.workbuddy.host/?sharecode=MGYYNDNAMC

## 它解决什么问题

跨行者最缺的不是课程，而是「我到底差在哪、先补哪个」。市面上的推荐都是「人人都该学的 10 门课」，而这个工具先让你讲经历，再用六道情境题判断你在六个能力维度上处于哪一档，最后只推荐你真正缺的那一项。

## 主流程

1. **讲经历**——选技能、写一段工作经历，支持语音输入
2. **测一测**——六道固定情境题，覆盖理解需求、判断优先级、写清方案、验证效果、AI 场景判断、AI 输出核查
3. **看诊断**——每题给出四档判断（本次尚未表现 / 部分表现 / 已表现 / 待确认）、证据、差距和下一项练习，可当场纠正
4. **看计划**——按时长和周期生成分阶段计划，每项配一门已核实的 B 站课程；不满意可以一句话反馈当场换课

## 两个关键设计

**AI 只做判断，不做取数。** DeepSeek 只输出课程编号 `course_id` 和一句推荐理由，课程标题、链接、起始章节、核验日期一律由程序从 `lib/courses.ts` 还原。这样模型再怎么想编造 B 站链接也编不出来。

**没有 Key 也能跑。** Key 缺失、调用超时、返回格式不对，都自动降级成本地关键词规则，用户照常走完流程，页面会标明当前是「AI 生成」还是「本地规则」。

## 技术栈

- Next.js 14（App Router）+ TypeScript + 普通 CSS
- DeepSeek `deepseek-chat`（服务端 Route Handler 调用，Key 不出服务端）
- 存储：`lib/storage.ts`，Demo 阶段用 localStorage 按 userId 隔离

## 本地运行

```bash
npm install
cp .env.example .env.local   # 填入 DEEPSEEK_API_KEY，不填会走本地降级
npm run dev
```

打开 http://localhost:3000。

## 测试

```bash
npm test          # 18 项：第 5 题判分边界、纠正后重判、计划时长预算
npm run typecheck # tsc --noEmit
```

测试直接跑 `.ts` 源码（Node 22+ 的类型剥离），不额外引入测试框架。

## 目录

```
app/page.tsx              主界面（四个阶段）
app/api/plan/route.ts     生成计划：AI 选课 + 程序校验
app/api/feedback/route.ts 反馈换课
lib/questions.ts          六道情境题与四档判据
lib/assess.ts             本地判分规则引擎
lib/courses.ts            已核实的课程库
lib/plan.ts               计划数据层、课程 ID 校验、本地降级
lib/deepseek.ts           DeepSeek 调用封装
docs/                     PRD、技术设计、调研报告
```

## 课程库的收录原则

只收能用 B 站公开接口逐字段核实到标题、UP 主、发布日期、分P章节、集数的课程。核实不到的字段留空，不编。标题带「学完即就业」「内部资料」这类引流话术的一律不收，链接真实也不收。当前 6 门，六个维度全覆盖。

## 已知边界

- 数据存在浏览器本地，换设备或换浏览器进度会丢（真实登录待接 Supabase）
- 每周反馈与考察（学完一周后复测、调整下周计划）尚未实现
- 课程只覆盖 B 站，且只有 6 门核实过的；没有对口课时转成自主练习，不硬塞
