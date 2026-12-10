# AGENTS.md — AI PM 跨行学习助手

> 本文件只写 AI 助手无法从仓库本身推断出的项目约束。每一行都会在每次会话中被加载，所以保持精简。

## Project

- **What this is:** 一个中文网页工具，帮助想转 AI 产品经理的跨行者从自身经历出发，判断能力差距、定下周学习计划、逐周检验掌握程度。首版按 PRD v0.4 与技术设计 v0.3 的六项功能验收。
- **Who it is for:** 想转 AI 产品经理的跨行者；首位用户是项目发起人本人（教培背景、电子信息本科、雅思 7）。
- **Capability model:** 在理解需求、判断优先级、写清方案、验证效果四项通用能力题中，观察 AI 场景选择和输出可靠性。按题目、作答方式和引用证据限制结论；只点选不推断能独立实践。 岗位来源、日期、适用人群和要求类型可追溯。

## Commands

以下命令已在本机实际跑通（2026-12-09 复核）：

- `npm install` — 安装依赖（含 `@tencent-ai/workbuddy-cloud-sdk@dev`）
- `npm run dev` — 本地启动，固定端口 3100（`http://localhost:3100`）
- `npm run build` — 构建检查
- `npm run typecheck` — `tsc --noEmit`
- `npm test` — 跑 `tests/` 下 42 项断言（node --test），改判分或排期逻辑后必跑

模型密钥放 `.env.local` 的 `DEEPSEEK_API_KEY`，该文件已在 `.gitignore` 中。无 Key 时判分与计划都自动降级为本地规则，不报错，但页面必须如实标明降级。登录与云存储用 `lib/cloud.ts` 里的应用公开配置（`endpoint` / `oauthRelayBaseUrl` / `publishableKey`），这些是面向终端用户的公开值，不是密钥；真正的数据面凭证留在服务端。

## Read first — when relevant

- 产品范围与验收标准：`docs/PRD-AI PM 跨行学习助手-MVP.md`
- 架构与集成选择：`docs/TechDesign-AI PM 跨行学习助手-MVP.md`
- 产品约束（为什么这么做）：`agent_docs/project_brief.md`
- 技术栈与安装：`agent_docs/tech_stack.md`
- 选什么检查、怎么查：`agent_docs/testing.md`
- 当前进度与下一步：`MEMORY.md`

按需读，不必每次全读。文档路径以实际保存位置为准。

## Gotchas

这是本文件最重要的部分——看起来安全但实际上有坑的地方：

- **能力判断必须可纠正、可追溯**：每次判断都要展示「岗位要求—回答中的证据—差在哪一步—下一项练习」四段，并允许点开「为什么这样判断」。不要让模型只给一个结论。
- **前端 API 必须带 sharecode**：发布链接的 `?sharecode=...` 不只在首页，网关对 `/api/*` 同源请求也要求 URL 上带该参数；只带 Cookie 会返回「链接不完整」HTML（HTTP 200），`res.json()` 抛错后前端会误报「AI 不可用」。所有 `fetch` 统一走 `lib/api-url.ts` 的 `apiUrl()`，`tests/api-url.test.mjs` 锁住五个调用点（assess / plan / courses/search / feedback / review）。
- **判分必须走 AI 主路径，禁止套模板**：`app/api/assess/` 用 DeepSeek 按作答原文逐题判断，`lib/assess.ts` 的关键词规则只在跳过/无 Key/超时/非法输出时兜底。模型 prompt 的硬约束：不得把判据档位描述（如「只说省时间」「只说收益」）当成用户说过的话，不得替用户补写收益/风险/做法，按语义理解而非关键词匹配。AI 结果展示「判断依据 + 依据你的原话」，本地兜底才展示「命中的判据 / 命中的信号」，并标明降级。用户曾因报告写死「只说省时间」而明确指出判断不能靠规则。
- **跳过不等于零基础**：用户跳过或答"不确定"时，状态记为「待确认」，不能判为没能力。首次评估同一能力最多追问一次。
- **计划只有用户确认才保存**：生成中插话后，旧输出要停止展示，迟到的旧响应不能覆盖新意见（用 requestId 过滤）。只有点「确认」才写入正式版。
- **诊断阶段不接收每周时长**：AI ② 能力诊断的输入只有作答 + 岗位能力标准 + 经历证据；时长只在 AI ③ 生成计划时使用。回归测试另记录模型对相同证据的判断波动。判断结果仍保留 `rubricMatched`（四档外部参照系）供本地兜底展示，但 AI 判分时不把它当成对用户答案的描述。
- **AI 与程序分工**：AI 负责理解、推理、生成（经历分析/能力判断/计划草稿）；程序负责计算、校验、权限、存储（时长加总、schema 校验、RLS、版本写入）。不要让模型做它能算准的事。
- **课程不能编**：只从 `lib/courses.ts` 里已核实的 B 站清单选，输出名称、链接、匹配依据、已核实起始章节、核验日期；无法核实的字段写「未知」，不要生成听起来合理的假链接。AI 只输出 `course_id` + 理由，名称和链接由程序从库里还原。课程库同时按三个诊断维度与 33 个技能标签挂课，每个技能标签至少 2 门；用户补充预设之外的技能时，由服务端（`lib/bilibili.ts`）调 B 站接口实时搜索并逐条核实，模型只负责把口语化能力名转成搜索关键词，**绝不生成课程名称/链接/UP主/章节**；前端只传 BV 号，`/api/plan` 会重新核实后才注册进库。
- **密钥只在服务端**：模型 API key 只放 `.env.local` 或部署环境变量，绝不能进前端代码或提交到 GitHub。云服务只用公开配置初始化，不要手写 `/.cloud/**` fetch、不要引入 `@cloudbase/js-sdk` 或 Supabase `createClient`。
- **登录才写云端**：`user_progress` 表是权威数据源，按 `owner_id` 做 RLS 行级隔离，只授权 `authenticated`。客户端永远不传 `owner_id`（由 `DEFAULT auth.uid()` 填充 + `WITH CHECK` 二次校验）；未登录游客可浏览但不保存，`scheduleFlush()` 在 `!currentUser` 时只标记 guest，绝不静默写本地存储冒充已保存。
- **登录方式只有邮箱 / 手机号验证码**：用户明确不要 WorkBuddy 账号登录，不要再接回 OAuth。`sendOtp({ email } | { phone })` 与 `verifyOtp` 里 email/phone 二选一、验码渠道须与发码一致；手机号按大陆 11 位校验，SDK 自动归一化，应用代码不要重复加 `+86`。
- **显示名 ≠ 账号**：顶栏显示账号（手机号/邮箱）或自定义名字，点名字可改。账号从 `getSession().user.raw`（TCB 原始对象）里取，**不要以为 `session.user.email/phone` 有值**——SDK 的 session user 被精简过，不带这两个字段。自定义名存 `user_progress.owner_name`，`renameUser()` 独立写、不覆盖进度；恢复账号名就是写 null。
- **不承诺原音不留存**：音频由浏览器送它自己的语音识别服务，本项目只能保证自己不保存音频，无法证明厂商是否留存。转写文本要能查看、修改、放弃；只保存用户确认提交的文字。
- **两套账别混**：DeepSeek Key（服务端 Route Handler）与 WorkBuddy 云服务（Auth + Database）是各自独立的配额与计费，计划生成的花费不走云服务。
- **部署必须复用同一个 `applicationId`**：重新发布要用现有 `wbapp_` id 作为 `appId`，否则 reserved domain 变了、云登录的精确 Origin 校验会失败。`sharecode` 不变。
- **自选目标也要有真实课程**：`weeklyGoal` 不是只给一句自主练习。先 `coursesForSkill()` 找已核实课，库里没有由 `/api/plan` 实时检索并注册（与自定义技能同一条链路）；找到就绑定课程，字段由 `hydrateTask` 还原，找不到才退回自主练习。`coursesForSkill` 必须容忍大小写 / 斜杠写法（「excel」要能命中「Excel / 表格处理」）。摘要用 `goalSummaryText()` 由程序算，不能让模型声称「预留练习」却给了课。
- **两类反馈别混**：单门课意见走 `CourseChange` → `feedbacks`；对整份计划的整体意见走 `planNotes` + `planNote` 请求字段，只影响本次 AI 选课决策，原文保留可回看，本地兜底时如实说明「未据此调整」，不假装听懂了。
- **AI 看不到技能课**：`courseSummaryForPrompt()` 只列诊断维度课，模型会据此误写「课程库没有 Excel 课、因此改成自主练习」，与实际排期矛盾。`/api/plan` 必须在 prompt 里明确告知程序为 `weeklyGoal` 绑定的课程，并用 `sanitizePlanSummary()` 把模型对课程库状态 / 自主练习 / 时长 / 是否排课的事实性断言整段丢弃；`goalLead` 一律用 `goalSummaryText()` 由程序算。

## 发布窗口：每次重新部署都会短暂 502（平台机制，非代码 bug）

- **原因**：发布工具上传的是源码，**明确排除 `node_modules/` / `.git/` / 构建产物**，所以部署沙箱里必须重新 `npm install && npm run build`，再 `next start`。旧实例被替换、新实例未就绪的那段窗口，网关直接返回 **HTTP 502「当前无法使用此页面」**。平台不上传 `.next`，因此不能靠「本地预构建好直接启动」消除窗口；去掉 build 或改 startCmd 只会让线上起不来。
- **实测**：2026-12-09 18:30、2026-12-10 09:56 用户两次撞上该窗口；窗口结束后首页连续 10/10 200、主 `app/page-*.js` chunk 200、五个 API 均返回 JSON（空 body 是正常 400 校验，不是网关 HTML）。`X-Nextjs-Cache: HIT` 说明首页本身已被缓存，页面代码没坏。
- **发布前必做**：先在消息里明确告知「现在开始重新发布，约 1~2 分钟页面会打不开，先别刷新 / 别试用」，不要闷头调用部署工具。
- **发布后必做**：连续探测首页 + 主 chunk（**必须带 `?sharecode=` 抓，否则网关返回「链接不完整」HTML**）+ 各 API 全部正常，才回复「可以打开了」。只压测首页不够。
- **减少窗口次数**：能合并的改动一次发完；纯文档 / 注释 / 测试改动**不重新部署**（不进前端 bundle）。`userAskedToPublish` 仍要求当次最新消息有明确发布指令，不能沿用上一轮的同意。
- **下次发布参数（缩短窗口）**：`installCmd="npm install --no-audit --no-fund --prefer-offline && NEXT_TELEMETRY_DISABLED=1 npm run build"`、`startCmd="npx next start -H 0.0.0.0 -p 3000"`；其余沿用 `appId=wbapp_9QnZxvsFu8cCAZlN4G4Xjo`、`domainPrefix=aipm-career-assistant`、`port=3000`、`sharecode=MGYYNDNAMC`。
- **用户侧口径**：遇到这个页面点「刷新」或等 1~2 分钟即可，链接与 sharecode 不变、云端进度不丢；裸域名（不带 `?sharecode=`）是 **403**，属于另一种打不开，要完整复制链接。

## Protected areas

密钥、凭据、私有日志、生产数据不进提交，不进未授权的外发。保留工作区里无关的改动。在请求范围内，可以连续完成本地实现、相关检查和修复，不需要逐步反复确认。但涉及对外发送、部署、扣费、生产环境迁移、破坏性数据操作、权限变更，必须先确认行为和对象在用户授权范围内。只针对缺失的授权或有后果的决策提问——多文件改动本身不是审批边界。

项目特定：模型 API 调用属于外发（用户经历片段会被发送），只能在用户已提交内容范围内进行；不要把手机号、账号凭据、私有日志发给模型。测试用的示例数据可丢弃，真实用户试用记录不可随意删除。

## AI features

- **Model can see:** 用户主动提交的经历叙述、技能自评、每周可用时间、学习周期、小任务回答；课程查询只传主题、难度、公开筛选条件。
- **Never send:** 账号凭据、手机号、私有日志、生产数据导出、未提交的原录音。
- **AI can do:** 依据固定 prompt 和 JSON schema 起草能力判断、生成学习计划、给每周反馈；只读本地已核实课程清单。
- **Needs approval:** 任何写入正式版的判断/计划（用户点「确认」）；对外发送、部署、扣费、生产写操作。
- **How to verify behavior:** 用 `agent_docs/testing.md` 里的 eval set（直接/间接/负面/需登录/失败/多轮纠正）跑；检查相同答案在不同时长下判断一致。
- **Fallback:** 生成失败保留已提交文字、提供重试和打字入口；搜索失败标「课程待核验」；被中断或并发返回时已确认计划可恢复。

## Done means

完成请求的行为，运行与改动相关的检查，修复由改动引起的失败。运行时工作要在环境允许时走一遍相关用户路径。复用仍然有效的结果，代码变了或出现新证据时重跑。

最终报告要写 **Changed**、**Checked**（实际证据）、**Not checked**、**Next decision**、**Recovery**（回滚说明或"无"）。如果被卡住，说明具体阻塞点和剩余工作，不要把未检查的实现说成完成。

---

**当本文件变长时，说明该拆分了**：把任务级流程（部署步骤、发布清单、API 参考）移到 `.agents/skills/<name>/SKILL.md`（Claude Code 用 `.claude/skills/`），上下文里只留一行描述；把目录级约定移到 `<subdir>/AGENTS.md`。通用约束和安全禁令永远留在本文件。
- 本项目改动完成并通过相关检查后，默认推送到 GitHub 的 pyt0986-maker/aipm-career-assistant。用户明确要求暂缓时只保留本地改动。WorkBuddy 部署单独授权。
