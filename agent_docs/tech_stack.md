# Tech Stack

> **落地说明（2026-12-09）**：下表是 12-08 的**拟定方案**，保留作选型存档。实际落地技术栈已不同，以 `README.md` 和 `AGENTS.md` 为当前事实：Next.js 14 App Router（手写，未用 v0）+ TypeScript + 普通 CSS；认证/存储 = WorkBuddy 云服务（Auth + `user_progress` 表 + RLS `owner_id = auth.uid()`，只授权 `authenticated`）；计划/换课 = 服务端 DeepSeek（`DEEPSEEK_API_KEY`）；部署 = WorkBuddy 托管（未用 Vercel）。本地命令见 `AGENTS.md` Commands，均已跑通。

Last verified: 2026-12-09（见上方落地说明；下表仍为拟定存档）

## Stack（拟定，非当前）

| Area | Choice | Notes |
|------|--------|-------|
| Frontend | v0 生成的 Next.js（React） | 已锁定 v0：原生输出 Next.js，与 API 和部署一致；导出后必须本地构建验证 |
| Backend | Next.js Route Handlers | 模型 API 在服务端调用，密钥不进前端 |
| Database | Supabase（Postgres） | 免费层起步；个人表 RLS `auth.uid() = user_id`，公共表 questions/courses 已登录可读、管理员可写 |
| Auth | Supabase Auth | 邮箱登录；跨账号隔离是硬验收项 |
| Styling | 建站工具自带样式 / CSS variables | 主色 #185FA5，辅色 #0F6E56，背景 #F4F5F7；中文字体栈 |
| Deployment | Vercel（Hobby 免费层） | 连 GitHub 仓库，环境变量在 Vercel 项目设置里配 |

## Commands

以下均为**拟定命令，尚未运行验证**。项目初始化后按实际工具更新：

- Setup: `npm install`
- Dev: `npm run dev`
- Test: `npm test`（测试文件建立后补充）
- Typecheck: `npx tsc --noEmit`
- Lint/format: `npm run lint`
- Build: `npm run build`
- Browser/device check: 手动在 iPhone/Android/平板尺寸预览；关键断点 768px、1024px

## AI Runtime

- Provider/runtime: DeepSeek，服务端调用；费用和数据留存条款上线前核实。
- Model can see:
  - Public: 公开的岗位要求摘要、已核实的课程标题与链接
  - User-owned: 用户主动提交的经历叙述、技能自评、每周时长、学习周期、小任务回答
  - Never send: 账号凭据、手机号、私有日志、生产数据导出、未提交的原录音
- Tools/actions: 只读本地已核实课程清单；首版无外部写权限、无联网抓取
- Approval gates: 判断/计划写入正式版需用户点「确认」；外发、部署、扣费、生产写需单独确认
- Retention/training setting to verify: 上线前核对所选服务商的数据保留与模型训练条款，并在产品里说明
- Fallback: 生成失败保留已提交文字 + 重试 + 打字入口；搜索失败标「课程待核验」；被中断/并发返回时已确认计划可恢复

## Important Patterns

- Data fetching: 服务端 Route Handler 调模型；前端只接收结构化 JSON，按字段渲染，不让模型自由发挥格式
- State management: 生成中的插话/修改用前端状态 + requestId 过滤迟到响应；确认时校验用户身份和草稿版本，重复提交只保存一次；正式版存 Supabase
- Forms/validation: 开放题一次一个；技能可点选/搜索/自行补充；熟悉度含「不确定」；边界处校验清洗
- Error handling: 任何 AI 调用失败都要给出可见状态与重试路径，不能静默空白
- Logging/monitoring: 记录功能失败、耗时、调用量；排除音频、凭据、原始经历文本

- 题库记录岗位来源、核对日期、适用范围、要求类型和证据上限。诊断输入排除学习时长；按证据上限校验结论。
- 语音服务须先核实原音不留存，再传送音频；只保存用户确认的文字。
