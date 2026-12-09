# Memory

在重大决策、阶段完成、或出现未来助手需要知道的 bug 后更新本文件。保持简短。这是项目共享交接记录，和编码工具的私有自动记忆是两回事。

## Current State

- Current task: **技能熟悉度进入学习计划**（2026-12-09 用户要求）。`lib/plan.ts` 新增 `buildSkillTasks`：没点标签(未接触)30分钟练最多、不确定25、一般20、熟悉不安排；名额 4/3/2/0、总上限 6。AI 与本地两条路径都先排技能任务再排诊断课程，一起走 `scheduleWithGoal` 受预算约束。前端把完整技能清单（含未勾选项标 null）传给 `/api/plan`。`npm test` 28 项 / `tsc` 通过；本地 build 被安全护栏拦下（清 .next 缓存被判批量删除，用户取消），由云端部署时的 build 兜底验证。
- 权威数据源 = 云端 `user_progress` 表（RLS 按 `owner_id` 隔离，只授权 `authenticated`）；未登录游客可浏览不保存，四种未登录读写已用 SDK 实测返回 `42501`。
- 历史：真实登录 `9434acd`、邮箱/手机号登录 `708c659` 均已推送 main 并上线（部署 `verified=true`，线上 chunk 含邮箱/手机号登录、无 WorkBuddy，sharecode 不变）。
- 手机号发码通道已用 SDK 实测：`sendOtp({ phone })` 返回 verificationId，平台侧 Phone 开关已开，不需要用户去管理页开通。
- **显示名实现要点**：`getSession().user` 不带 email/phone，账号要从 `user.raw`（email / phone_number / phone）取，否则会落到"已登录用户"兜底。默认显示账号，点顶栏可改名，存 `owner_name`，可恢复账号名。
- **唯一未闭环项**：真人「收码 → 登录 → 写入 → 退出 → 重登读回」无法自动验证（测试环境收不到码/短信，Agent 邮箱未开通），需本人手动走一遍。
- Next step: 提交并推送本次改名改动 → 用户已授权「改完直接同步」，用同一 `appId` 重新部署 → 本人跑完整登录闭环 → 收集试用反馈。周反馈（PRD 第 ⑥ 项）用户明确暂缓，因为「还没一周无法给反馈」。
- Blocked by: 无代码阻塞；端到端 OTP 验证受收件能力限制。

## Where it lives

- 代码：`Q:\vscode.python\aipm-career-assistant`（Next.js 14 App Router + TypeScript + 普通 CSS）
- 仓库：https://github.com/pyt0986-maker/aipm-career-assistant （main）
- 线上：https://aipm-career-assistant.app.workbuddy.host/?sharecode=MGYYNDNAMC
- 本地：`http://localhost:3100`
- 云服务应用：`wbapp_9QnZxvsFu8cCAZlN4G4Xjo`，`billingStatus: normal` / `lifecycleState: active`，单应用环境

## Decisions

- 2026-12-08 走 Vibe-coder 路径：本人用自然语言提需求、AI 写代码、本人测试和验收。依据：PRD Handoff Context 的 User level A。
- 2026-12-08 技术栈**锁定 v0** 建界面 + Next.js + Supabase + DeepSeek API + GitHub + Codex + Vercel 部署（设计阶段方案，见 docs/TechDesign；落地未采用，见下条）。
- 2026-12-08 产品含 AI：情境题能力判断、学习计划生成、每周考察；AI 判断需结构化输出、可展开依据、用户可纠正。
- 2026-12-08 首版六项均需验收：登录、经历问答与语音、情境评估、计划与课程、生成中纠正及回看、周反馈与考察。
- 2026-12-08 题库保存评分判据；诊断结果引用作答证据并受判据约束。诊断不传时长，制定计划时才使用每周时间。
- 2026-12-08 目标是国内入门级 AI 产品经理，用户背景不限。按题目、作答方式和引用证据限制结论；只点选不推断能独立实践。
- 2026-12-08 课程只从本地已核实的 B 站清单选，不实时抓取、不编造。
- 2026-12-08 **落地时改为**：不用 v0、不用 Supabase、不用 Vercel。界面手写 Next.js + 普通 CSS；MVP 阶段数据存 localStorage（按 userId 隔离）；部署用 WorkBuddy 托管。理由：先跑通路径再补登录。
- 2026-12-08 **题库改为固定 6 题**，四档 rubric。曾试过按用户经历做变量注入生成题目，连续产出语病且无法横向比较，已放弃。
- 2026-12-08 **AI 只决策不取数**：DeepSeek 只输出 `course_id` + 理由，名称/链接/章节由程序还原；非法 ID 降级练习，无 Key 或失败自动本地规则。
- 2026-12-08 课程 6 门逐条 B 站接口核实，无法核实的字段留空不编。
- 2026-12-09 **接入真实登录与云端存储**（用户明确选它优先于周反馈）：开通 WorkBuddy 云服务（Auth + Database），SDK `@tencent-ai/workbuddy-cloud-sdk@dev`。理由：换设备不丢进度、可给朋友试用、挂简历时可讲清账号体系。弃用 localStorage 假登录。
- 2026-12-09 **安全默认值**：`user_progress` 表 `owner_id TEXT DEFAULT auth.uid()`，客户端永不传；四条 RLS 策略限定 `owner_id = auth.uid()` 且只授权 `authenticated`。发现 `anon` 可因 `auth.uid()` 返回字面量 `anon` 而写入，已 `REVOKE ALL FROM anon` 并把策略角色收窄为 `authenticated`。不要重新给 `anon` 授权。
- 2026-12-09 **两套账**：DeepSeek（服务端 Route Handler，Key 在 `.env.local`）与 WorkBuddy 云服务各自独立计费/配额，计划生成不走云服务 LLM。
- 2026-12-09 云服务 LLM 开关对齐为 `enabled: true / accessMode: authenticated`（app 本身不调用云 LLM，纯收紧避免匿名调用消耗额度）。

## AI / Tooling Decisions

- 2026-12-08 按技术设计使用 DeepSeek 服务端接口；语音转写属首版，核实服务原音不留存后接入（后改为不承诺原音不留存）。
- 2026-12-08 主力编码助手为 Codex；实际由 WorkBuddy 落地。
- 2026-12-09 登录方式先做邮箱验证码 `sendOtp/verifyOtp` + WorkBuddy OAuth；**同日用户明确不要 WorkBuddy 登录**，改为「邮箱或手机号验证码」二选一。`lib/storage.ts` 暴露 `sendLoginCode(channel, value)` / `verifyLoginCode(token)`，pendingOtp 记 `channel`；彻底删掉 `startWorkBuddyLogin` / `handleAuthCallback` OAuth 分支和页面按钮。email/phone 在 sendOtp/verifyOtp 里互斥，验码渠道须与发码一致。

## Known Issues

- **端到端真人闭环未验证**：邮箱与手机号发码通道都已用 SDK 实测能拿到 verificationId，但测试环境收不到码/短信、Agent 邮箱未开通，无法自动完成真人 OTP 登录。未登录写库被拒绝已实测；完整「登录→写入→退出→重登读回」需本人手动确认。
- ~~**邮箱/手机号改动尚未上线**~~ 已于 2026-12-09 13:51 部署完成（`708c659`，verified=true，线上已验证无 WorkBuddy）。本轮改名改动待提交部署。发布复用同一 `applicationId`。
- **周反馈与考察未做**：PRD 第 ⑥ 项（每周反馈、新题或作品考察、下周计划确认）没有入口。「本周自选目标」是生成计划时的**当周调整**，不是学完之后的复盘；别对外说成第 ⑥ 项已完成。用户因「还没一周无法给反馈」明确暂缓。
- **语音不承诺原音不留存**：音频由浏览器送它自己的识别服务，本项目只保证自己不保存，厂商是否留存无法证明。
- **课程只在 B 站**：选课范围锁定已核实的 6 门，换课只能在这 6 门里换。
- **AI 判断有波动**：同一答案两次调用可能不同侧重；失败/超时降级本地规则，页面判断不等于模型能力上限。
- 真实跨周学习成效尚未验证；当前只有本人与少数朋友的单次试用。
- 求职线缺口仍在：简历项目段、作品集页、试用证据、「这是 AI 写的吗」答辩准备。

## Completed

- [x] Part 1 调研报告 / Part 2 PRD / Part 3 技术设计 / Part 4 六个配置文件
- [x] 项目初始化（Next.js 14 + TypeScript，未用 v0 导出）
- [x] 经历问答 → 6 题诊断 → 能力差距 → 学习计划 闭环
- [x] 课程库 6 门，逐条 B 站接口核实
- [x] 计划按每周时长预算排期，超预算进 `backlog`「待安排」；旧存档自动迁移
- [x] 诊断可纠正：三种方式（替换 / 撤回 / 补充），撤回及「只是协助」类说明收回为「待确认」
- [x] 选课/换课走 DeepSeek，只输出 `course_id`，程序还原真实字段
- [x] 生成计划前可填「这周想学什么」，程序在预算内预留一次练习（最多 30 分钟）
- [x] `npm test` 28 项（q5 误判 11、纠正/撤回 6、预算排期 6、技能熟悉度 5）；typecheck 通过
- [x] 部署上线 + 推送 GitHub（main 干净，截至上一版）
- [x] **真实登录**：邮箱/手机号验证码二选一、会话恢复、退出、游客不保存、同步状态条（WorkBuddy OAuth 已按用户要求移除）
- [x] **云端存储**：`user_progress` 表 + RLS owner-only + 未登录写库拒绝（实测 42501）
- [x] **文档同步**：README / AGENTS.md / MEMORY.md 更新到邮箱/手机号登录状态
- [x] **显示名可改**：顶栏显示账号、可点开改名（owner_name），账号从 user.raw 提取
- [ ] 真人 OTP 端到端闭环（本人手动）
- [ ] 提交/推送本次邮箱/手机号改动 + 重新部署上线（待用户明确「同步到线上」）
- [ ] 周反馈、新题或作品考察、下周计划确认
- [ ] 本人与朋友的试用反馈记录
