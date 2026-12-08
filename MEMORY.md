# Memory

在重大决策、阶段完成、或出现未来助手需要知道的 bug 后更新本文件。保持简短。这是项目共享交接记录，和编码工具的私有自动记忆是两回事。

## Current State

- Current task: MVP 已实现、已部署、已推送 GitHub。本地 `npm run dev`（3100）与线上链接均可用，`npm test` 18 项通过。
- Current phase: 等待外部评审意见与小范围试用，按反馈迭代。
- Next step: 收集试用者反馈；若要多人跨设备使用，需接真实账号与云端存储（当前无）。
- Blocked by: 无阻塞。已知边界见下方 Known Issues。

## Where it lives

- 代码：`Q:\vscode.python\aipm-career-assistant`（Next.js 14 App Router + TypeScript + 普通 CSS）
- 仓库：https://github.com/pyt0986-maker/aipm-career-assistant （main）
- 线上：https://aipm-career-assistant.app.workbuddy.host/?sharecode=MGYYNDNAMC
- 本地：`http://localhost:3100`

## Decisions

- 2026-12-08 走 Vibe-coder 路径：本人用自然语言提需求、AI 写代码、本人测试和验收。依据：PRD Handoff Context 的 User level A。
- 2026-12-08 技术栈**锁定 v0** 建界面 + Next.js（前端与 Route Handler）+ Supabase（Auth/Postgres/RLS）+ DeepSeek API（服务端调用）+ GitHub + Codex + Vercel 部署，以免费优先，模型调用费用待实测。依据：v0 原生输出 Next.js，与本文档 API 和部署方案一致；不再同时尝试 Lovable/Cursor/Claude Code，避免花时间学工具。
- 2026-12-08 产品含 AI：情境题能力判断、学习计划生成、每周考察；AI 判断需结构化输出、可展开依据、用户可纠正。
- 2026-12-08 首版六项均需验收：登录、经历问答与语音、情境评估、计划与课程、生成中纠正及回看、周反馈与考察。首轮本人试用，12 月 15 日可用示例周反馈验证完整路径。
- 2026-12-08 题库保存评分判据；诊断结果引用作答证据并受判据约束。诊断不传时长，制定计划时才使用每周时间。
- 2026-12-08 目标是国内入门级 AI 产品经理，用户背景不限。在理解需求、判断优先级、写清方案、验证效果四项通用能力题中，观察 AI 场景选择和输出可靠性。按题目、作答方式和引用证据限制结论；只点选不推断能独立实践。
- 2026-12-08 课程只从本地已核实的 B 站清单选，不实时抓取、不编造。
- 2026-12-08 每周导出源码到 GitHub，避免建站平台锁定。
- 2026-12-08 **落地时改为**：不用 v0、不用 Supabase、不用 Vercel。界面手写 Next.js + 普通 CSS；数据存 localStorage（按 userId 隔离）；部署用 WorkBuddy 托管。理由：MVP 只给本人和几个朋友试，接登录和数据库会拖慢验证；先跑通路径再补。
- 2026-12-08 **题库改为固定 6 题**（理解需求 / 判断优先级 / 写清方案 / 验证效果 / AI 场景判断 / AI 输出核查），四档 rubric。曾试过按用户经历做变量注入生成题目，连续产出语病（「学生做课程卡住」「处理课程」），且每人题目不同无法横向比较，已放弃。
- 2026-12-08 **AI 只决策不取数**：DeepSeek 只输出 `course_id` + 理由，名称/链接/章节由程序从已核实课程库还原；输出经 `validateCourseChoice` 校验，非法 ID 降级为练习任务。无 Key 或调用失败自动走本地规则。
- 2026-12-08 课程 6 门，逐条用 B 站公开接口核实标题、UP 主、分P、发布日期、集数，核验日期写进库里；无法核实的字段留空不编。

## AI / Tooling Decisions

- 2026-12-08 按技术设计使用 DeepSeek 服务端接口，价格、费用上限和数据条款待核实。
- 2026-12-08 语音转写属于首版；核实服务原音不留存后接入，支持编辑、放弃和打字回退。
- 2026-12-08 主力编码助手为 Codex。

## Known Issues

- **没有真实登录**：userId 是浏览器本地生成的，换设备/换浏览器/清缓存就丢进度，两个设备之间不互通。多人试用会各自独立，不会串数据。
- **数据只在浏览器**：localStorage，不落库、不备份。清站点数据等于清空。
- **周反馈与考察未做**：PRD 第 ⑥ 项（每周反馈、新题或作品考察、下周计划确认）当前没有入口。
- **语音不承诺原音不留存**：音频由浏览器送它自己的识别服务，本项目只能保证自己不保存，厂商是否留存无法证明。
- **课程只在 B 站**：选课范围锁定已核实的 6 门，换课只能在这 6 门里换；不实时抓取、不接其它平台。
- **AI 判断有波动**：同一答案两次调用模型可能给出不同侧重点；失败或超时会降级本地规则，所以页面上的判断不等于模型能力上限。
- 真实跨周学习成效尚未验证；当前只有本人与少数朋友的单次试用。

## Completed

- [x] Part 1 调研报告（docs/research-AI PM 跨行学习助手.md）
- [x] Part 2 PRD（docs/PRD-AI PM 跨行学习助手-MVP.md）
- [x] Part 3 技术设计（docs/TechDesign-AI PM 跨行学习助手-MVP.md）
- [x] Part 4 六个配置文件（AGENTS.md、本文件、REVIEW-CHECKLIST.md、agent_docs/ 三个）
- [x] 项目初始化（Next.js 14 + TypeScript，未用 v0 导出）
- [x] 经历问答 → 6 题诊断 → 能力差距 → 学习计划 闭环
- [x] 课程库 6 门，逐条 B 站接口核实
- [x] 计划排期按每周时长预算，超预算标记并在界面提示
- [x] 诊断可纠正：纠正后并进原答案重判，界面显示「由 X 改为 Y」
- [x] 选课/换课走 DeepSeek，只输出 course_id，程序还原真实字段
- [x] `npm test` 18 项（q5 误判 11 项、纠正重判 3 项、预算排期 4 项）
- [x] 部署上线 + 推送 GitHub（main 干净）
- [ ] 真实登录与云端存储（Supabase 或等价方案）
- [ ] 周反馈、新题或作品考察、下周计划确认
- [ ] 本人与朋友的试用反馈记录
