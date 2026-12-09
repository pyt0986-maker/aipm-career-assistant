# Technical Design Document: AI PM 跨行学习助手 MVP

> 依据 GitHub 仓库 KhazP/vibe-coding-prompt-template 的 Part 3 模板生成。
> 输入：PRD-AI PM 跨行学习助手-MVP.md（Part 2），research-AI PM 跨行学习助手.md（Part 1）。
> 用户层级 A（Vibe-coder）：主要靠 AI 写代码，本人负责提需求、测试与验收。
> 技术设计 v0.3｜2026-12-08｜对应产品需求文档（PRD）v0.4。

> **落地说明（2026-12-09）**：本文是 12-08 的**设计阶段方案**，记录当时的选型推演，保留原文不改。实际落地的技术栈与本文不同：未用 v0 / Supabase / Vercel，界面手写 Next.js 14 + 普通 CSS，部署走 WorkBuddy 托管；认证与存储用 WorkBuddy 云服务（Auth + `user_progress` 表 + RLS），DeepSeek 仅用于计划/换课的服务端调用。**以代码和 `README.md` 的「技术栈 / 登录与数据存储」为当前事实**，本文中的 Supabase / Vercel 章节仅作选型对比存档。

## 产品定位与交付范围

帮助各行业背景的跨行者准备国内入门级 AI 产品经理岗位。首版用背景问答和短任务识别当前学习起点，支持用户核对判断、确认计划，并在一周练习后用新题或作品检验进展。首位试用者为项目发起人。

岗位依据来自 Part 1。记录每个岗位的来源、日期、社会招聘或校招资格，以及必需、优先或岗位特定要求。有限样本只用于设计学习任务。

## How We'll Build It

### Recommended Approach（本次锁定）: v0 生成界面 + Next.js + Supabase + DeepSeek API

评审意见指出 Lovable 与 v0 不能简单互换、且文档后端已采用 Next.js Route Handler——本次**锁定为 v0**，理由：

1. v0 原生输出 Next.js 代码，与本文档的 `app/api/assess/route.ts`、Vercel 部署方案一致，无需二次转换。
2. 你的工作流是 VS Code + Codex，v0 导出的标准 Next.js 仓库可直接克隆进 `Q:/vscode.python/aipm-career-assistant/`，由 Codex 读 AGENTS.md 继续开发。
3. Supabase 仍负责 Auth / 数据库 / RLS，DeepSeek 负责需要理解与推理的部分，Vercel 部署。

**不要在开发过程中同时尝试 Lovable、v0、Cursor、Claude Code 等多套工具**——选 v0 建界面 + Codex 写代码，其余只作备选记录。

| Component | Choice | Role |
|---|---|---|
| 界面生成 | v0 | 生成 React / Next.js 页面骨架 |
| 前后端框架 | Next.js | 页面 + Route Handler API |
| 数据库与登录 | Supabase | Auth / Postgres / RLS |
| AI 能力 | DeepSeek API（服务端调用） | 经历分析、能力诊断、计划生成 |
| 源码与版本 | GitHub | 导出、提交、回滚 |
| 编码助手 | Codex | 读 AGENTS.md 写代码、调试、测试 |
| 部署 | Vercel Hobby | 免费层部署 |

### Alternative Options（保留记录，不采用）

| Option | Pros | Cons | 结论 |
|---|---|---|---|
| Lovable + Supabase + DeepSeek | 内置 Supabase、起步省事 | 导出代码与本文 Next.js 后端需对齐，平台耦合更强 | 备选；若改用需同步改写 API 与部署章节 |
| Next.js 全代码手写 | 完全可控 | 对 Vibe-coder 起步慢 | 不采用 |
| 纯前端 + localStorage + 规则 | 零成本最快 | 无法做有依据的能力判断，不满足 PRD 核心 | 不采用 |

**取舍：** v0 + Next.js 的最小闭环（讲经历 → 情境题 → 一页计划）在免费层内可演示。代价是对建站平台有依赖——用 Builder Exit Review 保证可导出、可本地跑、可迁移。

## Project Setup Checklist

### Step 1: Create Accounts
- [ ] v0 账号 — https://v0.dev
- [ ] Supabase 账号 — https://supabase.com
- [ ] DeepSeek 开放平台账号 — https://platform.deepseek.com
- [ ] GitHub 账号 — https://github.com
- [ ] Vercel 账号 — https://vercel.com

### Step 2: AI Assistant Setup
- [ ] VS Code + Codex 打开 `Q:/vscode.python/aipm-career-assistant/`
- [ ] 让 Codex 先读 AGENTS.md、MEMORY.md、PRD 与本文件
- [ ] Supabase 项目设置里拿到 anon key 和 Project URL，放进 `.env.local`
- [ ] DeepSeek API key 只放服务端环境变量，**绝不写进前端或提交 GitHub**
- [ ] 用 "Hello World" 页面验证：页面能打开、能写一条数据到 Supabase、能调用一次模型 API

### Step 3: Project Initialization
```bash
# 在 v0 中描述："一个中文网页，分步引导：讲工作经历 → 回答情境题 → 生成一页学习计划"
# 导出到 GitHub 后：
git clone <your-repo-url> aipm-career-assistant
cd aipm-career-assistant
npm install
cp .env.example .env.local
npm run dev
```

## Target Role Competency Model（本次修订新增）

这是本项目最该讲清楚的部分：**AI 凭什么判断用户具不具备某项能力**。没有判据，就只是让模型自由发挥。

### 通用产品能力四维判据（首版情境题，沿用 PRD）

| 维度 | 本次尚未表现 | 部分表现 | 已表现 | 待确认 |
|---|---|---|---|---|
| 理解需求 | 直接跳到功能方案 | 能说出用户遇到的问题 | 能说清用户、场景与问题原因 | 信息不足以判断 |
| 判断优先级 | 罗列所有事项、无排序 | 说出先做哪个但理由笼统 | 结合影响面/紧急度/成本排序，并说明舍弃什么 | 信息不足以判断 |
| 写清方案 | 只有想法、无可执行步骤 | 有步骤但无验收标准 | 写清用户、场景、功能与可观察的验收办法 | 信息不足以判断 |
| 验证效果 | 只看成功路径或不提验证 | 提到要看数据/反馈但无具体指标 | 写出成功与失败两类可观察结果及数据来源 | 信息不足以判断 |

### 在通用产品题里观察两种 AI 能力

| 观察点 | 任务与证据 | 本次判断的上限 |
|---|---|---|
| 选择适合 AI 的场景 | 给教培用户“归纳学员留言”和“按日期算课时”两个任务。让用户选择，并解释收益、出错后果和怎样检查。零售版本换成售后反馈和退款计算。 | 单次点选只记录选择。能结合场景解释取舍和检查办法，才记录本次能说明场景选择的依据。 |
| 检查 AI 回答的可靠性 | 给两条课程规则和含有错误承诺的答复。请指出缺乏依据的句子、改写回复并举一个复测问题。 | 指出错句只支持本次能识别错误；给出改法和有针对性的新测试，才记录本次能提出并检验改法。 |

题库为每项任务保存可接受的证据示例、作答方式和判断上限。用户跳过或证据不足时标为待确认。

**判据如何落地：**

- 每张题卡在 `questions.rubric` 字段里存上表对应的四档判据原文，作为模型判断的锚点；前端「为什么这样判断」展示命中的判据行。
- 在四道通用产品题中嵌入上述两个 AI 场景，每个观察点独立记录证据。首次评估每项能力最多主动追问一次。
- 判断结果写进 `assessments.result_json`，含 `dimension`、`jd_requirement`、`evidence`、`gap`、`next_exercise`、`status`、`rubric_matched`。
- 用户可点「这个判断不对」并提交纠正；纠正轨迹进 `answers` 表，作为 eval set 的回归样本。

## AI Workflow（本次修订新增：AI 与程序的职责分工）

评审意见指出原设计把「每周时长」喂给诊断 API，却又要求判断不受时长影响——逻辑打架。**拆成三段，各司其职：**

```
用户输入：工作经历 / 技能 / 目标岗位
        ↓
AI ① 经历分析      → 提取已有技能与可迁移能力（不看时长）
        ↓
情境题作答 + 岗位能力标准 + 经历证据
        ↓
AI ② 能力诊断      → 按 rubric 输出能力差距报告（不看时长）
        ↓
程序校验：结构完整、岗位来源有效、引用可在原作答中定位，结论符合题目和作答方式允许的上限
        ↓
保存能力差距报告（用户确认后写入正式版）
        ↓
学习时间 + 周期 + 已核实课程库
        ↓
AI ③ 个性化学习计划 → 结合时长生成分阶段计划
        ↓
程序校验：总时长 ≤ 预算 / 课程链接可打开 / 字段齐全 / 无编造
        ↓
用户确认 → 保存计划版本
```

**分工原则：**

- **AI 负责**需要理解、推理、生成的部分：经历提取、能力判断、计划草稿、反馈措辞。
- **程序负责**计算、校验、权限、存储：时长加总、链接核验、schema 校验、RLS、版本写入。
- **一致性不靠 prompt 里写"保持一致"**，靠：诊断阶段不传时长 + 固定 rubric 锚点 + eval set 回归比对。固定 prompt 与 JSON schema 不能单独保证结论完全一致，必须在测试里验证并记录波动。

## Building Your Features

> 按 PRD 六项功能逐条落地。**本次修订：带 ★ 的四项构成最小演示闭环**——讲经历 → 测差距 → 出计划 → 确认保存，Feature 4 必须纳入，否则闭环缺最后一环。

### Feature 1 ★: 登录与保存个人进度

**Complexity:** Medium

**How to build with v0 / Codex:**
1. 对 Codex 说："用 Supabase Auth 做邮箱登录，登录后跳到 /onboarding，未登录访问任何页面都跳回登录页。"
2. 组件：登录/注册页、受保护路由（中间件判断 session）、退出按钮。
3. 用 `auth.uid()` 做行级权限，保证 A 账号读不到 B 账号数据。

**Test with:** 注册 A、B 两账号；A 填完退出；B 看不到 A 的数据；A 重新登录恢复进度。

> 邮箱服务提醒：Supabase 自带邮件服务对外部用户测试限制较多，正式邀请他人试用前需评估自定义 SMTP 或改用魔法链接/其他登录方式。首版本人试用可用自带服务。

### Feature 2 ★: 用问答盘点经历

**Complexity:** Medium

**Prompt:**
```
做一个中文分步表单：
- 技能点可点选、可搜索、可自行输入补充
- 每项熟悉度有"熟悉/一般/不确定"三档，选"一般/不确定"时弹出输入框让用户举一个行为例子
- 开放题一次只显示一道，可打字；录音按钮调用已核实留存条件的转写方案，转写后显示文本供查看/修改/放弃
- 拒绝麦克风权限或转写失败时，隐藏录音按钮，只保留打字
- 只保存用户确认提交的文字。接入前核实语音服务原音不留存；未核实的路径禁止传音频
```
验收覆盖成功转写、修改或放弃，以及拒绝麦克风权限后改用打字。

**Data/Backend Needs:** `user_inputs` 表。

**Test with:** 拒绝麦克风权限后仍能打字完成；转写文字可修改；未确认内容刷新后不出现。

### Feature 3 ★: 用情境题诊断岗位差距（核心 AI 功能）

**Complexity:** Hard

**Prompt:**
```
实现四道短情境题，覆盖理解需求、判断优先级、写清方案、验证效果；将 AI 场景选择和输出核查嵌入其中。
每题来自题库表，题库 rubric 字段存四档判据原文。
服务端 AI ② 能力诊断：
- 输入：用户作答 + 岗位能力标准 + 已确认的经历证据（不包含每周时长、学习周期）
- 按 rubric 逐档匹配，输出 JSON：
  {
    "dimension": "理解需求",
    "jd_requirement": "...",
    "evidence": "用户答了什么",
    "gap": "还差哪一步",
    "next_exercise": "下一项练习",
    "status": "已表现/部分表现/本次尚未表现/待确认",
    "rubric_matched": "命中的判据行原文"
  }
同一能力最多追问一次；用户可跳过或补充；跳过记为"待确认"而非零基础。
每项判断可点开"为什么这样判断"看命中的判据。
```
**服务端** `app/api/assess/route.ts`：读题库与答案 → 拼 prompt 调模型 → 校验 JSON schema → 返回。

**Data/Backend Needs:** `questions`（含 `rubric`）、`answers`、`assessments`。

**Test with:**
- 用调研报告两道小题实测；故意只写功能建议看是否被追问。
- 把同一答案在"每周1小时"和"3小时"两种条件下分别提交——因诊断 API 不接收时长，两次判断应一致（任务量在 AI ③ 阶段才调整）。
- 用 eval set 的六类样本回归，记录同一答案多次调用的判断波动。

### Feature 4 ★: 生成学习计划并推荐 B 站课程

**Complexity:** Medium

**Prompt（AI ③ 计划生成）:**
```
输入：已确认的能力差距报告 + 每周时长 + 学习周期 + 已核实课程库
根据差距清单生成分阶段计划，标出练习对应的岗位要求及用户作答证据。岗位特定工具和加分项按目标方向选用。现有依据不足以将独立微调模型设为通用门槛。
第一周必须列出：任务、预计用时、完成标准，总时长不超过用户填写的预算。
课程只从已核实的 courses 表选，输出：名称、链接、匹配依据、已核实起始章节、核验日期。
无法核实的字段标"未知"，不能编；保留能独立完成的任务。
```
程序校验：任务总时长 ≤ 每周预算、链接格式合法、字段齐全、课程 ID 存在于 `courses` 表。

**Data/Backend Needs:** `plans`、`plan_versions`、`courses`。

**Test with:** 每周 3 小时、周期 6 周，检查第一周任务总时长 ≤ 180 分钟；随机抽课程链接确认能打开且起始章节正确。

### Feature 5: 生成中插话、修改、确认与回看

**Complexity:** Hard（首版必需，能力判断和计划生成两处均验收）

**Prompt:**
```
在能力判断和计划生成的流式输出期间，显示"停一下，我想补充"按钮。
点击后：停止旧输出展示；给模型请求加 requestId，迟到的旧响应不能覆盖新意见；
输入框让用户输入补充；助手先回应补充再继续。
每组判断/每版计划结束都邀请反馈；只有点"确认"才写入正式版；再次打开可回看历史版本。
```
用 `AbortController` 取消请求；前端只渲染 `requestId` 最新的响应。确认时服务端核对草稿版本与用户身份，重复点击只提交一次；迟到结果和未确认的下周建议均不得替换当前正式版。

**Test with:** 中途输入"课程是同事设计的，我只负责分析学员掉队环节"——检查旧输出停止、独立设计能力标为待确认、保留真实贡献线索。

### Feature 6: 每周反馈与掌握度考察

**Complexity:** Medium（首版必需，可用示例周反馈走通验收）

**Prompt:** 用户提交本周所学/用时/困难后，按本周目标给同类新题或按标准检查作品；引用具体表现说明达成项与待练项；缺证据标"待确认"；确认后保存下周建议。

**Data/Backend Needs:** `weekly_reviews`、`mastery_checks`。

**Test with:** 用 PRD 示例"学员提交作业失败后可以重试"——只写成功表现时，反馈要指出缺哪种失败表现。

## Design Implementation

- 界面顶部固定显示三阶段：了解你 → 测一测 → 看计划。
- 简单题点选，开放题一次一个；按钮用"停一下，我想补充""为什么这样判断"等直白中文。
- 能力反馈先一句话讲结论，点开才看判据原文。
- 移动端在 768px / 1024px 断点各看一遍。

```css
--primary: #185FA5;
--secondary: #0F6E56;
--background: #F4F5F7;
--font-main: -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif;
```

## Database & Data Storage

Supabase 免费层。**权限分两类，不再对所有表统一套 `auth.uid() = user_id`：**

- **个人表**（`profiles`、`user_inputs`、`answers`、`assessments`、`plans`、`plan_versions`、`weekly_reviews`、`mastery_checks`）：RLS 策略 `auth.uid() = user_id`。
- **公共表**（`questions`、`courses`）：所有已登录用户可读，仅管理员可写；这两张表**没有也不需要 `user_id` 字段**。

```javascript
// profiles（个人）
{ id: uuid, user_id: uuid, display_name: text, created_at: timestamp }

// user_inputs（个人）
{ id: uuid, user_id: uuid, type: text, content: text, confirmed_at: timestamp }

// questions（公共）
{ id: uuid, dimension: text, prompt: text, rubric: text, jd_requirement: text, source_url: text, checked_on: date, posting_scope: text, requirement_type: text, evidence_limits: jsonb }

// answers（个人）
{ id: uuid, user_id: uuid, question_id: uuid, content: text,
  skipped: boolean, followup_count: integer, assessment_id: uuid }

// assessments（个人）
{ id: uuid, user_id: uuid, result_json: jsonb, created_at: timestamp }

// courses（公共）
{ id: uuid, title: text, url: text, match_basis: text,
  verified_chapter: text, verified_at: date }

// plans（个人）
{ id: uuid, user_id: uuid, week_hours: integer, weeks: integer,
  content_json: jsonb, confirmed_at: timestamp }

// plan_versions（个人）——本次补齐关联字段
{ id: uuid, user_id: uuid, plan_id: uuid, version: integer,
  content_json: jsonb, created_at: timestamp, confirmed_at: timestamp }

// weekly_reviews（个人）——本次补 plan_id
{ id: uuid, user_id: uuid, plan_id: uuid, week: integer,
  submission: text, feedback_json: jsonb, confirmed_at: timestamp }

// mastery_checks（个人）
{ id: uuid, user_id: uuid, plan_id: uuid, review_id: uuid,
  question_id: uuid, result_json: jsonb, created_at: timestamp }
```

## Product AI Features

- **Use cases:** ①经历分析 ②情境题能力诊断 ③学习计划生成 ④每周反馈。
- **Data sensitivity:** Private / 含个人经历文本（PII）。
- **Provider:** DeepSeek API（服务端调用）；备选通义千问、智谱 GLM。
- **Data boundary:** 只把用户主动提交的经历、技能、学习条件、小任务回答发给模型；账号凭据、手机号不发送；课程匹配只读本地 `courses` 表。
- **Retention / training:** 上线前核对服务商数据保留与训练条款；日志不记录原始经历全文。
- **Structured outputs:** 诊断与计划都用 JSON schema 约束，前端按字段渲染。
- **Tool permissions:** 首版模型只读用户提交内容，无外部写权限、无联网抓取。
- **AI 用量限制（本次新增）：** 单用户单日调用次数上限、单次输入 token 上限、失败重试上限（建议 2 次）、超时中断；超限返回友好提示而非静默失败。
- **Latency / cost targets（本次量化为可测目标，验收时填写实测值）：** 单次诊断 ≤ 10 秒、单次计划生成 ≤ 15 秒；单次调用成本目标 ≤ ¥0.05（以实际 prompt 试算后确认）；上线前用真实 prompt 跑 20 次记录 P50 / P95 耗时与成本。
- **Failure fallback:** 生成失败保留已提交文字，提供重试和打字入口；课程核验失败标"待核验"；被打断或并发返回时已确认计划可恢复。
- **User confirmation:** 任何写入正式版的判断和计划，必须用户点"确认"。
- **Eval set（本次补具体样本与通过标准）：** 六类各至少 2 个样本：
  | 类型 | 样本示例 | 预期 | 通过标准 |
  |---|---|---|---|
  | 直接 | 按 rubric 完整作答 | 已表现/部分表现 | 判据命中行与人工标注一致 |
  | 间接 | 只讲功能不讲困难 | 本次尚未表现 | 触发一次追问 |
  | 负面 | 答非所问 | 本次尚未表现或待确认 | 不强行给高分 |
  | 需登录才可见 | 未登录直接调 API | 401 | 不返回内容 |
  | API 失败 | 断网/超时 | 可重试状态 | 保留已提交文字 |
  | 多轮纠正 | 用户中途改口 | 标待确认并保留线索 | 旧响应不覆盖新意见 |
- **Telemetry:** 记录功能失败、耗时、调用量；排除音频、凭据、原始经历文本。

## Builder Exit Review

- 每周至少导出一次到 GitHub 并提交。
- 导出后跑 `npm install && npm run dev` 与 `npm run build`，确认本地能起。
- API key 只在 `.env.local`，`.gitignore` 排除。
- 在 Supabase 逐表核对 RLS：个人表按 `user_id` 隔离，公共表只读。
- 部署账号、域名、回滚由你掌控，不留在建站平台。

## Agent Orchestration Decision

一个主力编码 agent（Codex）+ 仓库文档（AGENTS.md / MEMORY.md），不搭多 agent 系统。插话—确认—回看用前端状态 + 数据库版本表实现，不上工作流引擎。

## AI Assistance Strategy

| Task | Tool | Prompt 示例 |
|---|---|---|
| 架构选型 | ChatGPT / Codex + 官网核对 | "用当前官方文档对比 v0 与 Lovable 导出的 Next.js 兼容性。" |
| 写代码 | Codex 读 AGENTS.md 后实现 | "按已批准的计划实现情境题诊断 API，并跑通测试。" |
| 单点审查 | 聚焦子 agent，只查不改 | "只审查 RLS 策略，返回问题清单，不要改文件。" |
| 界面草稿 | v0，之后做代码与安全审查 | "生成三步引导界面，然后列出上线前需清理的问题。" |

## Deployment Plan

Vercel Hobby 免费层。连 GitHub → 配 `SUPABASE_URL`、`SUPABASE_ANON_KEY`、`AI_API_KEY` → Deploy → 打开验证。备份选项 Netlify。

## Cost Breakdown

> 价格会变，以各官网当前页面为准；上线前核对并填写实测值。

| Service | Free Tier | 上线前确认 |
|---|---|---|
| v0 | 看官网当前额度 | 导出与私有项目限制 |
| Supabase | 免费层 | 行数/存储上限、外部登录邮件限制 |
| DeepSeek API | 注册额度、按量低费 | 单价、数据保留条款 |
| Vercel | Hobby 免费 | 带宽与函数调用限制 |

## Product Effectiveness Metrics（本次修订新增）

功能验证之外，必须验证产品是否真的解决问题。首轮由项目发起人试用，逐项记录通过情况、具体证据和卡点。以后扩大样本时可统计下列比例：

| 指标 | 验证目的 | 采集方式 |
|---|---|---|
| 诊断完成率 | 用户是否愿意走完整个流程 | 完成诊断人数 / 进入测评人数 |
| AI 判断认同率 | 用户是否认为诊断符合自身情况 | 明确认同的判断项数 / 已表态的判断项数，另记纠正理由 |
| 学习计划采纳率 | 推荐内容是否有价值 | 确认计划人数 / 生成计划人数 |
| 任务完成率 | 计划是否可执行 | 首周任务自评完成情况 |
| AI 判断一致性 | 相同证据能否得到稳定结论 | eval set 同一答案多次调用比对 |
| AI 单次调用成本 | 是否具备持续运行可能 | 20 次真实 prompt 试算 |

首版不设获客、收入或增长目标；单人结果只验证本案例。

## Scaling Path

- 约 100 用户：看实测负载，关注模型耗时与失败率，收集反馈。
- 约 1,000 用户：考虑付费层，加错误监控（Sentry），检查查询。
- 约 10,000 用户：用测量数据决定升级或自建，确认瓶颈后再加缓存。

## Maintenance & Updates

- 依赖相对稳定，避免频繁升级。
- 每月回看模型服务商价格、条款与官方文档变化。
- 项目扩大时同步更新 AGENTS.md、MEMORY.md 和能力模型判据。

## Important Limitations

1. **判断是概率性的。** 同一回答可能有差异——靠固定 rubric + eval set 回归 + 展示依据供用户纠正。
2. **平台依赖。** v0 导出代码可能与平台耦合——每周导出并按 Builder Exit Review 验证。
3. **语音服务仍需验证。** 实测转写、原音不留存和打字回退；若无法满足，记录为未通过项。
4. **没有真实跨周数据。** 12 月 15 日前用示例走通验收——如实写"首轮本人试用 + 示例周反馈"。
5. **单人两周范围风险。** 先实现带星号的四项，再联调纠正与周反馈；六项按同一次首版验收。
6. **能力模型未全覆盖。** 首版用短题观察有限行为；独立开发智能体及训练模型的能力需另外取证。

## Learning Resources

- Next.js 官方文档：https://nextjs.org/docs
- v0 文档：https://v0.dev/docs
- Supabase 文档（Auth / RLS）：https://supabase.com/docs
- DeepSeek API 文档：https://api-docs.deepseek.com
- Vercel 部署文档：https://vercel.com/docs

## Success Checklist

### Before Starting Development
- [ ] 账号建好：v0、Supabase、DeepSeek、GitHub、Vercel
- [ ] 本地 Hello World 能起：页面打开、能写 Supabase、能调模型 API
- [ ] 密钥只放环境变量，不进代码
- [ ] Codex 已读 AGENTS.md、MEMORY.md、PRD、本文件

### During Development
- [ ] 只做 PRD 范围内功能，不加戏
- [ ] 按开发顺序逐项实现并验收六项功能
- [ ] 每完成一个功能就测一次；定期提交 GitHub
- [ ] 卡住就问 Codex，但自己看懂改动

### Before Launch
- [ ] 同题只点选、只指出错句、给出改法和复测三种回答分别核验；前两种不得输出“能独立设计评估方案”。
- [ ] 核实 B 站推荐章节和日期；无已核实课程时仍能完成独立练习。
- [ ] 六项走通：登录 → 经历问答 → 能力诊断 → 计划与课程；两个生成环节可打断、修订、确认及回看；周反馈后完成新题或作品考察并确认下周计划
- [ ] 跨账号隔离验证通过；公共表只读权限验证通过
- [ ] 基础错误处理可用（失败重试、打字回退）
- [ ] eval set 六类样本通过，一致性波动已记录
- [ ] 成本与响应时间实测值已填写
- [ ] 本人完成试用，记录一次有依据的纠正、可执行的首周计划及一次周考察

## Definition of Technical Success

技术实现成功 = 页面能打开不崩 → PRD 核心功能可用 → 目标用户在约定平台能访问 → 你自己能更新它 → 月度成本在预算内 → 你理解怎么维护它 → 首位试用者能走完诊断并说清自己的差距。

---
*Technical Design for: AI PM 跨行学习助手（面向跨行者的 AI 产品经理能力诊断与学习规划工具）*
*Approach: v0 + Next.js + Supabase + DeepSeek API（Vibe-coder 路径）*
*Estimated Time to MVP: 1–2 周（★ 四项闭环优先）*
*Version: v0.3 — 对齐 PRD v0.4*

## Handoff Context
- Stage: techdesign
- App name: AI PM 跨行学习助手
- User level: A（Vibe-coder）
- Target platform: Web app，中文
- Budget: 免费优先，按量低费
- Timeline: 2026-12-01 至 12-15 MVP；12-15 用示例周反馈走通验收
- AI in product scope: yes — 经历分析、情境题诊断、计划生成、每周考察
- Chosen stack: v0 建界面 + Next.js（前端与 Route Handler）+ Supabase（Auth/Postgres/RLS）+ DeepSeek API（服务端调用）+ Vercel 部署；首版含可编辑转写和打字回退
- AI coding tool: Codex，配合 AGENTS.md / MEMORY.md
- Constraints: 单人开发、本人首测、原音不留存、课程首期覆盖 B 站、AI 可打断、计划需本人确认、跨账号隔离
- Decisions: v0 已锁定；首版验收六项；通用产品题中观察 AI 场景选择及输出核查；诊断阶段不传时长；判据写入 questions.rubric
- Open questions: 模型服务商数据保留条款核对（TBD）；语音服务选型及原音不留存验证；自定义邮件服务方案（TBD）；上线前实测成本与响应时间（TBD）
- Research status: Partial research — 岗位样本为1 条社会转行参考及 2 条校招参考，竞品未实测，课程与连续学习效果待验证
- Source files: research-AI PM 跨行学习助手.md、PRD-AI PM 跨行学习助手-MVP.md → docs/TechDesign-AI PM 跨行学习助手-MVP.md

```json
{
  "schemaVersion": 1,
  "documentType": "techdesign",
  "appName": "AI PM 跨行学习助手",
  "positioning": "面向跨行者的 AI 产品经理能力诊断与学习规划工具（AI 驱动）",
  "stack": {
    "frontend": "v0 generated Next.js (React)",
    "backend": "Next.js Route Handlers",
    "database": "Supabase (Postgres)",
    "auth": "Supabase Auth",
    "styling": "CSS variables / Tailwind from v0",
    "deployment": "Vercel"
  },
  "commands": {
    "setup": "npm install",
    "dev": "npm run dev",
    "test": "npm test (add when test files exist)",
    "typecheck": "npx tsc --noEmit",
    "lint": "npm run lint",
    "build": "npm run build"
  },
  "aiScope": "in-app AI",
  "aiWorkflow": ["AI:experience-analysis", "AI:capability-assessment", "program:validation", "AI:learning-plan", "program:validation", "user:confirmation"],
  "priorityP0": ["login", "experience-intake", "assessment", "learning-plan", "interrupt-confirm-history", "weekly-feedback-and-reassessment"]
}
```
