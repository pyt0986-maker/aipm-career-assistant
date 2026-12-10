"use client";

import { useEffect, useRef, useState } from "react";
import WeekReview from "@/components/WeekReview";
import CourseChange from "@/components/CourseChange";
import { applyCourseChange, type WeeklyReview } from "@/lib/review";
import ExperienceCard from "@/components/ExperienceCard";
import { readExperiences, type Experience } from "@/lib/experiences";
import VoiceTextarea from "@/components/VoiceTextarea";
import {
  bootstrap,
  subscribeSync,
  getSyncInfo,
  getProgress,
  sendLoginCode,
  verifyLoginCode,
  logout,
  renameUser,
  flushNow,
  saveIntake,
  saveAssessment,
  savePlan,
  type Familiarity,
  type IntakeState,
  type SkillItem,
  type UserProfile,
  type QuestionAnswer,
  type AssessmentState,
  type SyncInfo,
} from "@/lib/storage";
import { QUESTIONS } from "@/lib/questions";
import { assessAnswer, reassessWithCorrection, type AssessmentResult } from "@/lib/assess";
import { requiredFoundations, scheduleTasks } from "@/lib/plan";
import type { LearningPlan, PlanTask, PlanVersions, SwapAction } from "@/lib/plan";
import { apiUrl } from "@/lib/api-url";

/**
 * 技能清单来源：调研报告里的岗位样本（大禹节水 AI 应用产品经理 /
 * 滴普科技 AI 产品经理 / 小米手机 AI 产品经理）的任职要求正文，
 * 补充工具类与数据类这两块面试常问的能力。
 * 这是「岗位要求的能力」，不是「用户做过的事」——诊断需要外部参照系。
 * 带 desc 的条目都是外行看不懂的词，用一句人话解释；名字本身尽量不用缩写。
 */
type SkillItemDef = { name: string; desc?: string };

const SKILL_GROUPS: { label: string; hint: string; items: SkillItemDef[] }[] = [
  {
    label: "AI 应用能力",
    hint: "AI PM 区别于通用产品岗的部分",
    items: [
      { name: "AI 工具应用", desc: "ChatGPT、DeepSeek 这类工具，日常真的在用" },
      { name: "AI 场景判断", desc: "能判断什么事该交给 AI、什么事不能" },
      { name: "提示词编写", desc: "把要求写清楚，让 AI 按你的格式输出" },
      { name: "AI 输出核查", desc: "会核对 AI 说得对不对，不当成事实直接用" },
      { name: "效果评测与评测集", desc: "准备一批题，检验 AI 答得好不好" },
      { name: "知识库问答", desc: "让 AI 先查你的资料再回答，少瞎编（业内叫 RAG）" },
      { name: "AI 智能体", desc: "让 AI 自己分几步、调用工具把事做完（业内叫 Agent）" },
      { name: "模型选型与成本", desc: "知道什么任务用哪个模型、大概花多少钱" },
      { name: "AI 编程", desc: "用大白话让 AI 写出能跑的网页（Vibe Coding / Web Coding）" },
    ],
  },
  {
    label: "产品核心能力",
    hint: "三条岗位样本反复出现的通用要求",
    items: [
      { name: "需求调研", desc: "从用户和数据里弄清真实需求" },
      { name: "用户访谈", desc: "一对一问出对方真实怎么做的" },
      { name: "竞品分析" },
      { name: "PRD 撰写", desc: "把要做什么写清楚，开发能照着做" },
      { name: "流程图与信息架构", desc: "画出流程怎么走、页面怎么组织" },
      { name: "原型设计", desc: "画出能点的界面草图" },
      { name: "数据分析", desc: "看数据找原因、下结论" },
    ],
  },
  {
    label: "工具与软件",
    hint: "面试里最常被问「会不会用」的一类",
    items: [
      { name: "Excel / 表格处理", desc: "函数、透视表、清洗数据" },
      { name: "Xmind 思维导图", desc: "拆结构、理清需求分支" },
      { name: "Axure 原型" },
      { name: "Figma", desc: "界面设计、标注交付" },
      { name: "SQL 取数", desc: "自己写查询把数据拉出来" },
      { name: "多维表格", desc: "飞书 / 钉钉，用来管需求、管排期" },
      { name: "Jira / TAPD", desc: "提需求、跟进度" },
      { name: "汇报材料", desc: "PPT 讲结论，不是念流水账" },
    ],
  },
  {
    label: "数据与实验",
    hint: "「这个方案到底有没有用」要靠这些验证",
    items: [
      { name: "指标与埋点", desc: "定指标，记录用户真实行为" },
      { name: "A/B 测试", desc: "两版对比，看哪个更好" },
      { name: "数据看板", desc: "把关键数据做成一眼能看懂的图" },
      { name: "用户行为分析", desc: "看用户在哪一步走掉、为什么" },
    ],
  },
  {
    label: "协作与推进",
    hint: "把方案落地的推进能力",
    items: [
      { name: "跨部门协作" },
      { name: "项目推进", desc: "拆任务、盯节点、解决卡点" },
      { name: "复盘总结" },
      { name: "流程优化" },
      { name: "向上汇报", desc: "讲结论和取舍，不是汇报过程" },
    ],
  },
];

const WORK_CHOICES = [
  { id:"people", question:"上一份工作里，你主要和谁打交道？", options:["客户或学员","同事或其他部门","供应商或合作方","主要独立工作"] },
  { id:"actions", question:"哪些事情是你亲手做过的？", options:["收集意见或处理投诉","教别人使用工具","整理表格或看数据","协调排期和交付","改进流程","测试工具或检查结果"] },
  { id:"role", question:"回想其中一件事，你承担了什么？", options:["按要求执行","参与讨论并提建议","自己决定具体做法","组织大家一起完成"] },
  { id:"outcome", question:"你怎么知道这件事做得怎么样？", options:["听当事人的反馈","看数据或前后对比","检查交付结果","当时没有跟踪结果"] },
];
const SUMMARY = "上一份工作里，你做过哪件事，觉得转做 AI 产品经理时也用得上？";

type Stage = "login" | "intake" | "assess" | "result" | "plan";

export default function Home() {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [stage, setStage] = useState<Stage>("login");
  const [booting, setBooting] = useState(true);
  const [loginChannel, setLoginChannel] = useState<"email" | "phone">("email");
  const [accountInput, setAccountInput] = useState("");
  const [codeInput, setCodeInput] = useState("");
  const [otpSent, setOtpSent] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState("");
  const [syncInfo, setSyncInfo] = useState<SyncInfo>(getSyncInfo());
  const [renameOpen, setRenameOpen] = useState(false);
  const [renameInput, setRenameInput] = useState("");
  const [renameBusy, setRenameBusy] = useState(false);
  const [renameError, setRenameError] = useState("");
  const [intake, setIntake] = useState<IntakeState>({ skills: [], openAnswers: [] });
  const [customSkill, setCustomSkill] = useState("");
  // 用户自定义技能实时搜到的课程（只存 BV 号，生成计划时服务端会重新核实）
  const [liveCourses, setLiveCourses] = useState<{ bvid: string; skill: string }[]>([]);
  const [courseSearchNote, setCourseSearchNote] = useState("");
  const [saveStatus, setSaveStatus] = useState("");
  const [assessment, setAssessment] = useState<AssessmentState>({
    answers: [],
    results: [],
    confirmed: false,
  });
  const [questionIndex, setQuestionIndex] = useState(0);
  const [expandedResult, setExpandedResult] = useState<string | null>(null);
  const [correctionFor, setCorrectionFor] = useState<string | null>(null);
  const [correctionMode, setCorrectionMode] = useState<"withdraw" | "replace" | "append">("replace");
  const [correctionText, setCorrectionText] = useState("");
  const [assessing, setAssessing] = useState(false);
  const [assessNotice, setAssessNotice] = useState("");

  // ---------- 第 ④ 步：看计划 ----------
  const [plan, setPlan] = useState<LearningPlan | null>(null);
  // 输入框用字符串存，允许中途清空（存数字的话删光会被立刻改回 1，删不掉）
  const [foundationAnswers,setFoundationAnswers] = useState<Record<string,string>>({});
  const [weeklyGoal, setWeeklyGoal] = useState("");
  const planRequest = useRef(0);
  const [weeklyHours, setWeeklyHours] = useState("3");
  const [weeks, setWeeks] = useState("6");
  const [planLoading, setPlanLoading] = useState(false);
  const [planNotice, setPlanNotice] = useState("");
  // 针对整份计划的整体意见（单门课的意见在各课程卡片的反馈框里）
  const [planNote, setPlanNote] = useState("");
  // 订阅云端保存状态：登录/保存/失败都如实显示在页面上，不静默降级
  useEffect(() => subscribeSync(setSyncInfo), []);

  /** 把云端读回的进度铺到页面上，决定停在哪一步 */
  function applyProgress(profile: UserProfile, progress: {
    intake: IntakeState;
    assessment: AssessmentState;
    plan: PlanVersions;
  }) {
    setUser(profile);
    setIntake(progress.intake);
    const saved = progress.assessment;
    setAssessment(saved);
    const savedPlan = progress.plan.confirmedPlan ?? progress.plan.draft;
    setPlan(savedPlan && !savedPlan.backlog ? { ...savedPlan, ...scheduleTasks(savedPlan.tasks, savedPlan.weeklyHours, savedPlan.weeks) } : savedPlan);
    if (savedPlan) {
      setWeeklyGoal(savedPlan.weeklyGoal ?? "");
      setWeeklyHours(String(savedPlan.weeklyHours));
      setWeeks(String(savedPlan.weeks));
      setStage("plan");
    } else if (saved.results.length > 0) setStage("result");
    else setStage("intake");
  }

  // 启动：恢复云端会话；刷新页面、换设备登录同一账号都会走这里。
  // 云端偶发慢或请求挂起时，不能把人卡在 loading：8 秒后按游客态继续，
  // 登录入口照常出现；请求若晚到且确实有会话，进度仍会自动恢复。
  useEffect(() => {
    let alive = true;
    const finish = () => { if (alive) setBooting(false); };
    const fallback = setTimeout(finish, 8000);
    (async () => {
      try {
        const { user: restored, progress } = await bootstrap();
        if (!alive) return;
        if (restored) applyProgress(restored, progress);
      } catch (e) {
        // 恢复失败不该阻断登录：按游客态继续，用户仍可重新登录。
        console.warn("恢复登录状态失败，按游客态继续", e);
      } finally {
        clearTimeout(fallback);
        finish();
      }
    })();
    return () => { alive = false; clearTimeout(fallback); };
  }, []);

  // 自动保存：任何输入（含语音听写）停下 300ms 后写入；未登录时只更新页面镜像
  useEffect(() => {
    if (booting || stage === "login") return;
    const timer = setTimeout(() => {
      saveIntake(intake);
      if (assessment.answers.length > 0 || assessment.results.length > 0) {
        saveAssessment(assessment);
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [intake, assessment, stage, booting]);

  async function handleSendCode(e?: React.SyntheticEvent) {
    e?.preventDefault();
    if (authBusy || !accountInput.trim()) return;
    setAuthBusy(true);
    setAuthError("");
    const result = await sendLoginCode(loginChannel, accountInput);
    setAuthBusy(false);
    if (!result.ok) { setAuthError(result.message ?? "验证码发送失败"); return; }
    setOtpSent(true);
  }

  async function handleVerifyCode(e: React.FormEvent) {
    e.preventDefault();
    if (authBusy || !codeInput.trim()) return;
    setAuthBusy(true);
    setAuthError("");
    const result = await verifyLoginCode(codeInput);
    setAuthBusy(false);
    if (!result.ok || !result.user || !result.progress) {
      setAuthError(result.message ?? "登录失败，请重试");
      return;
    }
    applyProgress(result.user, result.progress);
    setAccountInput("");
    setCodeInput("");
    setOtpSent(false);
  }

  function switchChannel(channel: "email" | "phone") {
    if (authBusy || channel === loginChannel) return;
    setLoginChannel(channel);
    setAccountInput("");
    setCodeInput("");
    setOtpSent(false);
    setAuthError("");
  }

  function handleGuest() {
    setStage("intake");
    setAuthError("");
  }

  async function handleLogout() {
    await logout();
    setUser(null);
    setStage("login");
    setIntake({ skills: [], openAnswers: [] });
    setAssessment({ answers: [], results: [], confirmed: false });
    planRequest.current++;
    setPlanLoading(false);
    setFoundationAnswers({});
    setWeeklyGoal("");
    setPlan(null);
    setQuestionIndex(0);
    setSaveStatus("");
    setPlanNotice("");
    setOtpSent(false);
    setCodeInput("");
    setRenameOpen(false);
    setRenameError("");
  }

  function openRename() {
    if (!user) return;
    setRenameInput(user.displayName);
    setRenameError("");
    setRenameOpen(true);
  }

  async function submitRename(e: React.FormEvent) {
    e.preventDefault();
    if (renameBusy) return;
    setRenameBusy(true);
    setRenameError("");
    const result = await renameUser(renameInput);
    setRenameBusy(false);
    if (!result.ok || !result.user) {
      setRenameError(result.message ?? "改名失败，请重试");
      return;
    }
    setUser(result.user);
    setRenameOpen(false);
  }

  async function resetToAccountName() {
    if (renameBusy || !user) return;
    setRenameBusy(true);
    setRenameError("");
    const result = await renameUser(user.account);
    setRenameBusy(false);
    if (!result.ok || !result.user) {
      setRenameError(result.message ?? "恢复失败，请重试");
      return;
    }
    setUser(result.user);
    setRenameOpen(false);
  }

  function toggleSkill(name: string) {
    setIntake((prev) => {
      const exists = prev.skills.find((s) => s.name === name);
      if (exists) {
        return { ...prev, experiences: readExperiences(prev).map(e => ({...e, links:e.links.filter(l=>l.skill!==name)})), skills: prev.skills.filter((s) => s.name !== name) };
      }
      const item: SkillItem = {
        id: `skill_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        name,
        familiarity: "不确定",
        example: "",
      };
      return { ...prev, skills: [...prev.skills, item] };
    });
    setSaveStatus("");
  }

  async function addCustomSkill() {
    const name = customSkill.trim();
    if (!name) return;
    const isPreset = SKILL_GROUPS.some((g) => g.items.some((i) => i.name === name));
    if (!intake.skills.find((s) => s.name === name)) toggleSkill(name);
    setCustomSkill("");
    // 预设标签在课程库里已有对口课；只有用户自己补的能力才需要实时找课
    if (isPreset || liveCourses.some((c) => c.skill === name)) return;
    setCourseSearchNote(`正在为「${name}」找已核实的 B 站课程…`);
    try {
      const res = await fetch(apiUrl("/api/courses/search"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ skill: name }),
      });
      const data = await res.json();
      const found: { bvid: string }[] = Array.isArray(data.courses) ? data.courses : [];
      if (found.length) {
        setLiveCourses((prev) => [
          ...prev.filter((c) => c.skill !== name),
          ...found.slice(0, 2).map((c) => ({ bvid: c.bvid, skill: name })),
        ]);
        setCourseSearchNote(`已为「${name}」找到 ${found.length} 门已核实课程，会排进你的计划。`);
      } else {
        setCourseSearchNote(`暂时没为「${name}」找到合适的已核实课程，计划里会先安排自主练习。`);
      }
    } catch {
      setCourseSearchNote(`「${name}」的找课请求失败，计划里会先安排自主练习。`);
    }
  }

  function setFamiliarity(id: string, value: Familiarity) {
    setIntake((prev) => ({
      ...prev,
      skills: prev.skills.map((s) => (s.id === id ? { ...s, familiarity: value } : s)),
    }));
    setSaveStatus("");
  }

  const stories = readExperiences(intake);
  function updateStory(story: Experience) {
    setIntake(prev => {
      const rows = readExperiences(prev);
      return {...prev, experiences: rows.some(r => r.id===story.id) ? rows.map(r=>r.id===story.id?story:r) : [...rows,story]};
    });
    setSaveStatus("");
  }

  function setAnswer(id: string, value: string) {
    setIntake((prev) => ({
      ...prev,
      openAnswers: prev.openAnswers.map((a) =>
        a.id === id ? { ...a, answer: value, confirmed: false } : a
      ),
    }));
    setSaveStatus("");
  }

  function handleSave() {
    const next = saveIntake(intake);
    setIntake(next);
    setSaveStatus(
      user
        ? `已保存 · ${new Date(next.savedAt!).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })} 登录同一账号可在其他设备继续`
        : "已记录 · 还没登录，这一遍不会保存，登录后会自动补上"
    );
  }

  // ---------- 第 ② 步：情境题诊断 ----------

  function currentAnswer(questionId: string): QuestionAnswer {
    return (
      assessment.answers.find((a) => a.questionId === questionId) ?? {
        questionId,
        answer: "",
        skipped: false,
      }
    );
  }

  function updateAnswer(questionId: string, patch: Partial<QuestionAnswer>) {
    setAssessment((prev) => {
      const existing = prev.answers.find((a) => a.questionId === questionId) ?? {
        questionId,
        answer: "",
        skipped: false,
      };
      const next = { ...existing, ...patch };
      return {
        ...prev,
        results: prev.results.filter(r => r.questionId !== questionId),
        confirmed: false,
        answers: prev.answers.some((a) => a.questionId === questionId)
          ? prev.answers.map((a) => (a.questionId === questionId ? next : a))
          : [...prev.answers, next],
      };
    });
    setSaveStatus("");
  }

  /** 调服务端 AI 判分；失败返回 null，由调用方降级到本地规则 */
  async function judgeWithAI(
    payload: { questionId: string; answer: string; choice?: string; skipped: boolean }[]
  ): Promise<{ results: AssessmentResult[]; degraded?: string } | null> {
    try {
      const res = await fetch(apiUrl("/api/assess"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ answers: payload }),
        signal: AbortSignal.timeout(20000),
      });
      if (!res.ok) return null;
      const data = await res.json();
      if (!Array.isArray(data.results)) return null;
      return { results: data.results as AssessmentResult[], degraded: data.degraded };
    } catch {
      return null;
    }
  }

  async function handleAssessmentDone() {
    if (assessing) return;
    setAssessing(true);
    setAssessNotice("助手正在判断中，逐题读你的作答…");

    const payload = QUESTIONS.map((q) => {
      const a = currentAnswer(q.id);
      return { questionId: q.id, answer: a.answer, choice: a.choice, skipped: a.skipped };
    });
    // 本地规则只作兜底：AI 成功就整体替换
    const localResults = QUESTIONS.map((q, i) =>
      assessAnswer(q, payload[i].answer, payload[i].choice, payload[i].skipped)
    );
    const judged = await judgeWithAI(payload);
    const useAI = Boolean(judged && !judged.degraded && judged.results.length === QUESTIONS.length);
    const source = useAI ? judged!.results : localResults;

    const results = source.map((r) => {
      // 保留用户已纠正过的标记
      const prior = assessment.results.find((x) => x.questionId === r.questionId);
      return prior?.corrected ? prior : r;
    });

    setAssessNotice(
      useAI
        ? ""
        : `AI 判断暂不可用${judged?.degraded ? `（${judged.degraded}）` : ""}，本次用本地规则兜底`
    );
    const next = { ...assessment, results };
    setAssessment(next);
    saveAssessment(next);
    setStage("result");
    setAssessing(false);
  }

  function handleConfirmReport() {
    const next = { ...assessment, confirmed: true };
    setAssessment(next);
    saveAssessment(next);
    setSaveStatus(user ? "报告已确认，登录同一账号可回看" : "报告已确认 · 还没登录，内容不会保存");
  }

  async function handleCorrection(questionId: string) {
    if (assessing) return;
    const note = correctionText.trim();
    if (!note && correctionMode !== "withdraw") return;
    const question = QUESTIONS.find((q) => q.id === questionId);
    const answer = assessment.answers.find((a) => a.questionId === questionId);
    const before = assessment.results.find((r) => r.questionId === questionId);
    if (!question || !before) return;

    // 纠正不能只是往证据里追加一句话：并进原答案重新判一次，
    // 让能力状态、差距和下一项练习一起跟着变，否则「可以纠正」只是装饰。
    const local = reassessWithCorrection(
      question,
      before.corrected ? before.evidence : answer?.answer ?? "",
      before.corrected ? undefined : answer?.choice,
      note,
      before.status,
      correctionMode
    );

    let reassessed = local;
    // 撤回原证据不需要 AI 判断；其余纠正同样交给模型重判，失败才用本地规则。
    if (correctionMode !== "withdraw" && !local.skipped && local.status !== "待确认") {
      setAssessing(true);
      const judged = await judgeWithAI([
        {
          questionId,
          answer: local.evidence,
          choice:
            correctionMode === "append" && !before.corrected ? answer?.choice : undefined,
          skipped: false,
        },
      ]);
      const ai =
        judged && !judged.degraded
          ? judged.results.find((r) => r.questionId === questionId)
          : undefined;
      if (ai) {
        reassessed = {
          ...ai,
          evidence: local.evidence,
          corrected: true,
          correctionNote: local.correctionNote,
          previousStatus: before.status,
        };
        setAssessNotice("");
      } else {
        setAssessNotice("AI 重判暂不可用，这条纠正用本地规则兜底");
      }
      setAssessing(false);
    }

    const next = {
      ...assessment,
      confirmed: false,
      results: assessment.results.map((r) =>
        r.questionId === questionId ? reassessed : r
      ),
    };
    setAssessment(next);
    saveAssessment(next);
    setCorrectionFor(null);
    setCorrectionText("");
  }

  // ---------- 第 ④ 步逻辑 ----------

  /** 把输入框的字符串安全转成数字：空或非法返回 0，交给调用方拦下来提示 */
  function readNumber(raw: string) {
    const n = parseInt(raw.replace(/\D/g, ""), 10);
    return Number.isFinite(n) ? n : 0;
  }

  const goalField = (<>
    <label className="field-label">
      这周有没有特别想学或马上要用的内容？（选填）
      <textarea rows={2} maxLength={500} value={weeklyGoal}
        placeholder="例如：我想把项目收到的一条用户反馈写成一页产品需求文档"
        onChange={event => {
          planRequest.current++;
          setPlanLoading(false);
          setWeeklyGoal(event.target.value);
        }} />
      <span className="field-hint">留空时按能力诊断安排。填写后会优先为它找一门已核实的 B 站课程；暂时找不到才安排自主练习，本周最多预留 30 分钟。</span>
    </label>
    {requiredFoundations(weeklyGoal,intake.skills).map(f=><label className="field-label" key={f.skill}>
      {f.title} · {f.question}
      <select value={foundationAnswers[f.skill] ?? ""} onChange={e=>{
        planRequest.current++; setPlanLoading(false);
        setFoundationAnswers({...foundationAnswers,[f.skill]:e.target.value});
      }}>
        <option value="">跳过小题，先学基础</option>
        {f.options.map(o=><option key={o}>{o}</option>)}
      </select>
      <span className="field-hint">{foundationAnswers[f.skill]===f.correct ? "这项入门练习可以跳过。" : "生成计划时会优先安排这项基础。"}</span>
    </label>)}</>
  );

  async function handleGeneratePlan(noteOverride?: string): Promise<boolean> {
    if (planLoading) return false;
    const hoursNum = readNumber(weeklyHours);
    const weeksNum = readNumber(weeks);
    if (hoursNum < 1 || weeksNum < 1) {
      setPlanNotice("请先填写每周可投入的小时数和计划周期，两项都要大于 0。");
      return false;
    }
    // onClick 直接传函数时 React 会把事件对象塞进来，这里只认字符串
    const note = (typeof noteOverride === "string" ? noteOverride : "").trim();
    const requestId = ++planRequest.current;
    setPlanLoading(true);
    setPlanNotice("");
    try {
      const basePlan = getProgress().plan.confirmedPlan;
      const lastReview = basePlan?.reviews?.at(-1);
      const corrections = assessment.results
        .filter((r) => r.corrected)
        .map((r) => `${r.dimension}：${r.evidence}`);
      const res = await fetch(apiUrl("/api/plan"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          weeklyGoal: weeklyGoal.trim(), foundationAnswers,
          weeklyHours: hoursNum,
          weeks: weeksNum,
          results: assessment.results.map((r) => ({
            questionId: r.questionId,
            dimension: r.dimension,
            status: r.status,
            gap: r.gap,
            nextExercise: r.nextExercise,
          })),
          skills: intake.skills.map(s => ({
            name: s.name, familiarity: s.familiarity, example: stories.flatMap(e=>e.links.filter(l=>l.skill===s.name).map(l=>l.quote)).join("；") || undefined,
          })),
          workBackground: {choices: WORK_CHOICES.map(q=>({question:q.question,selected:intake.workChoices?.[q.id] ?? []})).filter(q=>q.selected.length), summary:intake.openAnswers.find(a=>a.question===SUMMARY)?.answer},
          corrections,
          reviewContext: lastReview ? { goal:lastReview.nextGoal, preference:lastReview.preferences, judgement:lastReview.judgement, evidence:lastReview.quote } : undefined,
          excludedCourseIds: basePlan?.feedbacks.map(f => f.beforeCourseId),
          // 用户自定义技能实时找到的课程：只传 BV 号，服务端会重新核实真实字段
          extraCourses: liveCourses,
          // 针对整份计划的整体意见，只在本次生成时生效；原文由前端留存可回看
          planNote: note || undefined,
        }),
      });
      const data = await res.json();
      if (requestId !== planRequest.current) return false;
      if (!res.ok || !data.plan) throw new Error(data.error || "生成失败");
      const history = [...(basePlan?.planNotes ?? plan?.planNotes ?? [])];
      const planNotes = note
        ? [...history, { id: `note_${Date.now()}`, text: note, createdAt: new Date().toISOString() }]
        : history;
      const next: LearningPlan = { ...data.plan, reviews: basePlan?.reviews ?? [], planNotes };
      setPlan(next);
      savePlan(next);
      if (data.degraded) {
        setPlanNotice(
          (data.degraded === "no-api-key"
            ? "当前未配置 AI 密钥，已用本地规则生成计划。功能照常可用。"
            : `AI 生成遇到问题（${data.degraded}），已自动切换本地规则，计划可用。`) +
          (note ? " 你对整份计划的意见已记录，但本版由本地规则生成，未据此调整。" : "")
        );
      } else {
        setPlanNotice(note
          ? "已按你对整份计划的意见重新生成草稿，请核对；原计划仍可回看。"
          : "计划已由 AI 根据你的诊断结果生成，课程均来自已核实课程库。");
      }
      setStage("plan");
      return true;
    } catch (e) {
      if (requestId !== planRequest.current) return false;
      setPlanNotice(`生成失败：${e instanceof Error ? e.message : "未知错误"}，请重试。`);
      return false;
    } finally {
      if (requestId === planRequest.current) setPlanLoading(false);
    }
  }

  /** 提交对整份计划的整体意见：重新生成草稿，原计划保留可回看 */
  async function submitPlanNote() {
    const note = planNote.trim();
    if (!note) return;
    const ok = await handleGeneratePlan(note);
    if (ok) setPlanNote("");
  }

  function finishReview(review: WeeklyReview) {
    if (!plan?.confirmed || plan.reviews?.some(r => r.planId === review.planId && r.week === review.week)) return;
    const next = {...plan, reviews:[...(plan.reviews ?? []),review]};
    savePlan(next);
    setPlan(next);
    setWeeklyGoal(review.nextGoal);
    setWeeks("1");
    setStage("result");
    setPlanNotice("周总结已确认。核对下周目标和可用时间，再生成新草稿。");
  }

  function handleConfirmPlan() {
    if (!plan) return;
    const next = { ...plan, confirmed: true, confirmedAt: plan.confirmedAt ?? new Date().toISOString() };
    setPlan(next);
    savePlan(next);
    setPlanNotice(user ? "计划已确认并保存，登录同一账号可回看。" : "计划已确认 · 还没登录，内容不会保存");
  }

  return (
    <main className="app-shell">
      <div className="topbar">
        <div>
          <div className="brand">AI PM 跨行学习助手</div>
          <div className="brand-sub">面向跨行者的能力诊断与学习规划</div>
        </div>
        {user ? (
          <div className="user-chip">
            <button
              type="button"
              className="user-name-btn"
              onClick={openRename}
              title="点击修改显示名字"
            >
              {user.displayName}
              <span className="user-name-edit" aria-hidden="true">✎</span>
            </button>
            <button onClick={handleLogout}>退出</button>
          </div>
        ) : stage !== "login" ? (
          <div className="user-chip">
            <span className="guest-chip">未登录 · 不保存</span>
            <button onClick={() => setStage("login")}>登录</button>
          </div>
        ) : null}
      </div>

      {stage !== "login" && (
        <div className={`sync-bar sync-${syncInfo.status}`} role="status">
          {syncInfo.message ||
            (user ? "内容会自动保存到云端" : "还没登录，这一遍的内容不会保存")}
        </div>
      )}

      {renameOpen && user && (
        <div className="modal-backdrop" onClick={() => !renameBusy && setRenameOpen(false)}>
          <div className="modal-card" role="dialog" aria-modal="true" aria-labelledby="rename-title" onClick={(e) => e.stopPropagation()}>
            <h2 id="rename-title" className="modal-title">改个名字</h2>
            <p className="modal-desc">
              现在显示的是你的登录账号。你可以取一个自己喜欢的名字，别人看到的就是这个名字；名字会跟着账号存到云端，换设备也在。
            </p>
            <form onSubmit={submitRename}>
              <label className="field-label" htmlFor="rename-input">
                显示名字
                <span className="field-hint">最多 24 个字，留空会恢复成账号名</span>
              </label>
              <input
                id="rename-input"
                type="text"
                value={renameInput}
                onChange={(e) => { setRenameInput(e.target.value); setRenameError(""); }}
                placeholder={user.account}
                maxLength={24}
                autoFocus
                disabled={renameBusy}
              />
              {renameError && <div className="auth-error" role="alert">{renameError}</div>}
              <div className="modal-actions">
                <button type="submit" className="btn btn-primary" disabled={renameBusy || !renameInput.trim()}>
                  {renameBusy ? "保存中…" : "保存名字"}
                </button>
                <button type="button" className="btn btn-ghost" onClick={() => setRenameOpen(false)} disabled={renameBusy}>
                  取消
                </button>
                {user.isCustomName && (
                  <button type="button" className="btn btn-ghost modal-reset" onClick={resetToAccountName} disabled={renameBusy}>
                    恢复账号名
                  </button>
                )}
              </div>
            </form>
            <p className="modal-foot">登录账号：{user.account}（改名字不会改账号）</p>
          </div>
        </div>
      )}

      {stage !== "login" && (
        <div className="stages">
          <div className={`stage ${stage === "intake" ? "active" : "done"}`}>① 了解你</div>
          <div className={`stage ${stage === "assess" ? "active" : ["result", "plan"].includes(stage) ? "done" : ""}`}>② 测一测</div>
          <div className={`stage ${stage === "result" ? "active" : stage === "plan" ? "done" : ""}`}>③ 看诊断</div>
          <div className={`stage ${stage === "plan" ? "active" : ""}`}>④ 看计划</div>
        </div>
      )}

      {stage === "login" ? (
        <section className="card">
          <h1 className="hero-title">登录或注册</h1>
          {booting ? (
            <div className="auth-loading">正在恢复登录状态…</div>
          ) : (
            <>
              <div className="auth-tabs" role="tablist" aria-label="登录方式">
                <button
                  type="button"
                  role="tab"
                  aria-selected={loginChannel === "email"}
                  className={`auth-tab ${loginChannel === "email" ? "active" : ""}`}
                  onClick={() => switchChannel("email")}
                  disabled={authBusy}
                >
                  邮箱登录
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={loginChannel === "phone"}
                  className={`auth-tab ${loginChannel === "phone" ? "active" : ""}`}
                  onClick={() => switchChannel("phone")}
                  disabled={authBusy}
                >
                  手机号登录
                </button>
              </div>
              <form onSubmit={otpSent ? handleVerifyCode : handleSendCode}>
                {loginChannel === "email" ? (
                  <>
                    <label className="field-label" htmlFor="account">
                      邮箱
                      <span className="field-hint">只用来登录，不会给你发营销邮件</span>
                    </label>
                    <input
                      id="account"
                      type="email"
                      value={accountInput}
                      onChange={(e) => {
                        setAccountInput(e.target.value);
                        if (otpSent) { setOtpSent(false); setCodeInput(""); }
                        setAuthError("");
                      }}
                      placeholder="name@example.com"
                      autoComplete="email"
                      spellCheck={false}
                      disabled={authBusy}
                    />
                  </>
                ) : (
                  <>
                    <label className="field-label" htmlFor="account">
                      手机号
                      <span className="field-hint">只用来接收一次验证码，不会给你发营销短信</span>
                    </label>
                    <input
                      id="account"
                      type="tel"
                      inputMode="numeric"
                      maxLength={11}
                      value={accountInput}
                      onChange={(e) => {
                        setAccountInput(e.target.value.replace(/\D/g, ""));
                        if (otpSent) { setOtpSent(false); setCodeInput(""); }
                        setAuthError("");
                      }}
                      placeholder="11 位手机号"
                      autoComplete="tel"
                      spellCheck={false}
                      disabled={authBusy}
                    />
                  </>
                )}
                {otpSent && (
                  <>
                    <label className="field-label" htmlFor="code">
                      验证码
                      <span className="field-hint">
                        {loginChannel === "email" ? "填邮箱里收到的" : "填短信里收到的"}那串数字；填错可以用同一个验证码重试
                      </span>
                    </label>
                    <input
                      id="code"
                      type="text"
                      inputMode="numeric"
                      value={codeInput}
                      onChange={(e) => { setCodeInput(e.target.value); setAuthError(""); }}
                      placeholder="6 位验证码"
                      autoComplete="one-time-code"
                      spellCheck={false}
                      disabled={authBusy}
                    />
                  </>
                )}
                {authError && <div className="auth-error" role="alert">{authError}</div>}
                <button
                  type="submit"
                  className="btn btn-primary btn-block"
                  disabled={authBusy || !accountInput.trim() || (otpSent && !codeInput.trim())}
                >
                  {authBusy ? "处理中…" : otpSent ? "登录 / 注册" : "发送验证码"}
                </button>
              </form>
              {otpSent && (
                <button
                  type="button"
                  className="btn btn-ghost btn-block auth-secondary"
                  onClick={handleSendCode}
                  disabled={authBusy}
                >
                  重新发送验证码
                </button>
              )}
              <button type="button" className="guest-link" onClick={handleGuest}>
                先随便逛逛，不保存内容
              </button>
            </>
          )}
          <div className="notice">
            说明：邮箱验证码和手机号验证码都是真实登录；进度存在云端数据库并按账号隔离。
            未登录时也能完整体验，但内容不会保存。情境题判断与学习计划都由 AI 模型完成；模型不可用时自动降级为本地规则，并在报告里如实标明。
          </div>
        </section>
      ) : (
        <section className="card">
          <span className="section-tag">第 ① 步 · 了解你</span>
          <h1 className="hero-title">从你做过的事讲起</h1>
          <p className="hero-desc">
            选出接触过的技能和做过的事，最后用一两句话说说上一份工作。
          </p>

          <label className="field-label" htmlFor="skill-input">
            你接触过哪些技能
            <span className="field-hint">点下面的标签，或在框里输入名字后点 ＋ 添加；不会的不用点，不影响诊断</span>
          </label>
          <div className="skill-add">
            <input
              id="skill-input"
              type="text"
              value={customSkill}
              onChange={(e) => setCustomSkill(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  addCustomSkill();
                }
              }}
              placeholder="输入技能名称，例如：PPT"
            />
            <button
              type="button"
              className="btn btn-ghost skill-add-btn"
              onClick={addCustomSkill}
              disabled={!customSkill.trim()}
              aria-label="添加技能"
            >
              ＋
            </button>
          </div>
          {courseSearchNote && (
            <div className="voice-tip" style={{ marginTop: 8 }}>{courseSearchNote}</div>
          )}
          {SKILL_GROUPS.map((group) => (
            <div key={group.label} style={{ marginTop: 18 }}>
              <div className="skill-group-label">
                {group.label}<span>{group.hint}</span>
              </div>
              <div className="skill-grid">
                {group.items.map((s) => (
                  <button
                    key={s.name}
                    type="button"
                    className={`skill-chip ${intake.skills.some((x) => x.name === s.name) ? "selected" : ""}`}
                    onClick={() => toggleSkill(s.name)}
                  >
                    <span className="chip-name">{s.name}</span>
                    {s.desc && <span className="chip-desc">{s.desc}</span>}
                  </button>
                ))}
              </div>
            </div>
          ))}

          {intake.skills.length > 0 && (
            <div style={{ marginTop: 24 }}>
              <div className="field-label" style={{ marginTop: 0 }}>
                每项你熟悉到什么程度
                <span className="field-hint">按自己的实际情况选择即可。</span>
              </div>
              {intake.skills.map((s) => (
                <div className="skill-row" key={s.id}>
                  <div className="skill-row-head">
                    <span className="skill-row-name">{s.name}</span>
                    <button className="skill-row-remove" onClick={() => toggleSkill(s.name)} aria-label="移除">×</button>
                  </div>
                  <div className="fam-group">
                    {(["熟悉", "一般", "不确定", "没接触过"] as Familiarity[]).map((f) => (
                      <button
                        key={f}
                        type="button"
                        className={`fam-btn ${s.familiarity === f ? "active" : ""}`}
                        onClick={() => setFamiliarity(s.id, f)}
                      >
                        {f}
                      </button>
                    ))}
                  </div>

                </div>
              ))}
              {stories.length > 0 && <details><summary>查看或修改以前填写的经历</summary>
                {stories.map(story=><ExperienceCard key={story.id} story={story} skills={intake.skills.map(s=>s.name)} onChange={updateStory}/>)}
              </details>}
            </div>
          )}

          {WORK_CHOICES.map(q => <fieldset className="q-block" key={q.id}>
            <legend>{q.question}（可多选，也可跳过）</legend>
            <div className="skill-grid">{q.options.map(option => {
              const checked = intake.workChoices?.[q.id]?.includes(option) ?? false;
              return <button type="button" key={option} aria-pressed={checked} className={`skill-chip ${checked ? "selected" : ""}`}
                onClick={() => setIntake(prev => {
                  const values = prev.workChoices?.[q.id] ?? [];
                  return {...prev,workChoices:{...prev.workChoices,[q.id]:values.includes(option) ? values.filter(v=>v!==option) : [...values,option]}};
                })}>{option}</button>;
            })}</div>
          </fieldset>)}
          <div className="q-block"><div className="q-text">{SUMMARY}</div>
            <VoiceTextarea value={intake.openAnswers.find(a=>a.question===SUMMARY)?.answer ?? ""} rows={2}
              placeholder="例如：我把学员经常问的问题整理给老师，这个经验可以用来了解用户需求。实习或项目经历也可以。"
              onChange={answer=>{
                const existing=intake.openAnswers.find(a=>a.question===SUMMARY);
                if(existing) setAnswer(existing.id,answer);
                else setIntake(prev=>({...prev,openAnswers:[...prev.openAnswers,{id:"transfer-summary",question:SUMMARY,answer,confirmed:false}]}));
              }}/>
          </div>

          <button
            className="btn btn-primary btn-block"
            onClick={() => {
              handleSave();
              setStage("assess");
            }}
          >
            保存并进入测一测
          </button>
          <div className="save-status">{saveStatus || "内容会自动保存，刷新也不会丢"}</div>
        </section>
      )}

      {stage === "assess" && (
        <section className="card">
          <span className="section-tag">第 ② 步 · 测一测</span>
          <h1 className="hero-title">看你能不能在真实场景里用出来</h1>
          <p className="hero-desc">
            共 {QUESTIONS.length} 道短题，按你真实想法回答，也可以用语音说。
            跳过不会判你不会，只会标成「待确认」。
          </p>

          <div className="q-progress">
            第 {questionIndex + 1} / {QUESTIONS.length} 题 ·
            <span className="q-dimension">{QUESTIONS[questionIndex].dimension}</span>
          </div>

          {(() => {
            const q = QUESTIONS[questionIndex];
            const a = currentAnswer(q.id);
            return (
              <div className="assess-block">
                <div className="assess-scenario">{q.scenario}</div>
                <div className="assess-hint">提示：{q.hint}</div>

                {q.options && (
                  <div className="choice-group">
                    {q.options.map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        className={`choice-btn ${a.choice === opt.value ? "active" : ""}`}
                        onClick={() => updateAnswer(q.id, { choice: opt.value, skipped: false })}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                )}

                <VoiceTextarea
                  key={q.id}
                  value={a.answer}
                  onChange={(v) => updateAnswer(q.id, { answer: v, skipped: false })}
                  placeholder={q.id === "q1" ? "我会……" : q.id === "q6" ? "小林，……" : "我选这项，因为……"}
                />

                <div className="assess-actions">
                  <button
                    className="btn btn-ghost"
                    disabled={assessing}
                    onClick={() => {
                      updateAnswer(q.id, { skipped: true });
                      if (questionIndex < QUESTIONS.length - 1) setQuestionIndex(questionIndex + 1);
                      else handleAssessmentDone();
                    }}
                  >
                    跳过（标为待确认）
                  </button>
                  <button
                    className="btn btn-primary"
                    disabled={assessing}
                    onClick={() => {
                      if (questionIndex < QUESTIONS.length - 1) setQuestionIndex(questionIndex + 1);
                      else handleAssessmentDone();
                    }}
                  >
                    {questionIndex < QUESTIONS.length - 1
                      ? "下一题"
                      : assessing
                        ? "助手正在判断中…"
                        : "生成诊断报告"}
                  </button>
                </div>
                {questionIndex > 0 && (
                  <button className="link-btn" onClick={() => setQuestionIndex(questionIndex - 1)}>
                    ← 上一题
                  </button>
                )}
              </div>
            );
          })()}

          <div className="notice">
            提交后，系统会把需要评估的作答文字交给 DeepSeek 判断。跳过的题直接标为待确认；模型不可用时使用本地规则。
            每题都写明「为什么这样判断」，你可以点开核对、也可以直接纠正。
            切换题目会自动停止录音，下一题需要重新点语音按钮。
          </div>
        </section>
      )}

      {stage === "result" && (
        <section className="card">
          <span className="section-tag">第 ③ 步 · 看诊断</span>
          <h1 className="hero-title">你的能力差距报告</h1>
          <p className="hero-desc">
            每项都写明岗位要求、你的作答证据、差距和下一项练习。
            判断只针对这次作答，不代表你的整体水平；展开「为什么这样判断」能看到 AI 引用了你的哪句原话。
          </p>
          {assessNotice && <div className="notice">{assessNotice}</div>}
          <div className="result-summary">
            {(["已表现", "部分表现", "本次尚未表现", "待确认"] as const).map((s) => (
              <div className="summary-item" key={s}>
                <div className={`summary-num status-${s}`}>
                  {assessment.results.filter((r) => r.status === s).length}
                </div>
                <div className="summary-label">{s}</div>
              </div>
            ))}
          </div>

          {assessment.results.map((r, i) => (
            <div className="result-card" key={r.questionId}>
              <div className="result-head">
                <div>
                  <span className="result-index">能力 {i + 1} · {r.assessedBy === "ai-model" ? "DeepSeek 评估" : "本地规则"}</span>
                  <span className="result-dim">{r.dimension}</span>
                </div>
                <span className={`status-badge status-${r.status}`}>{r.status}</span>
              </div>

              <div className="result-row">
                <span className="result-key">岗位要求</span>
                <span className="result-value">{r.jdRequirement}</span>
              </div>
              <div className="result-row">
                <span className="result-key">你的证据</span>
                <span className="result-value">{r.evidence || "（未作答）"}</span>
              </div>
              <div className="result-row">
                <span className="result-key">差距</span>
                <span className="result-value">{r.gap}</span>
              </div>
              <div className="result-row">
                <span className="result-key">下一项练习</span>
                <span className="result-value">{r.nextExercise}</span>
              </div>
              {r.corrected && (
                <div className="corrected-tag">
                  {r.previousStatus && r.previousStatus !== r.status
                    ? `你补充说明后，这项判断已由「${r.previousStatus}」改为「${r.status}」，差距和下一项练习已一起更新。`
                    : `你已补充说明，这项判断仍是「${r.status}」——补充的内容还不够构成新的证据。`}
                </div>
              )}

              <button
                className="link-btn"
                onClick={() => setExpandedResult(expandedResult === r.questionId ? null : r.questionId)}
              >
                {expandedResult === r.questionId ? "收起" : "为什么这样判断？"} ▾
              </button>
              {expandedResult === r.questionId && (
                <div className="why-box">
                  <div className="why-line">
                    {r.correctionNote && <p>纠正记录：{r.correctionNote}</p>}
                    {r.assessedBy === "ai-model" ? (
                      <><strong>判断依据：</strong>{r.aiReason || r.rubricMatched}</>
                    ) : (
                      <><strong>命中的判据：</strong>{r.rubricMatched}</>
                    )}
                  </div>
                  {r.assessedBy === "ai-model" ? (
                    r.evidenceQuotes && r.evidenceQuotes.length > 0 && (
                      <div className="why-line">
                        <strong>依据你的原话：</strong>
                        {r.evidenceQuotes.map((q) => `「${q}」`).join("；")}
                      </div>
                    )
                  ) : (
                    r.signals.length > 0 && (
                      <div className="why-line">
                        <strong>命中的信号：</strong>{r.signals.join("；")}
                      </div>
                    )
                  )}
                  <div className="why-line">
                    <strong>判断方式：</strong>
                    {r.assessedBy === "local-rules"
                      ? "本地规则"
                      : "AI 模型逐题判断（引用你的原话，不套模板）"}
                  </div>
                  <button
                    className="link-btn"
                    onClick={() => {
                      setCorrectionMode("replace");
                      setCorrectionFor(correctionFor === r.questionId ? null : r.questionId);
                      setCorrectionText("");
                    }}
                  >
                    这个判断不对，我要补充
                  </button>
                  {correctionFor === r.questionId && (
                    <div className="correction-box">
                      <label>如何纠正这条证据？
                        <select value={correctionMode} onChange={e => setCorrectionMode(e.target.value as typeof correctionMode)}>
                          <option value="replace">用新的作答替换原证据</option>
                          <option value="withdraw">撤回原证据，暂时无法判断</option>
                          <option value="append">保留原证据，补充细节</option>
                        </select>
                      </label>
                      <VoiceTextarea
                        key={r.questionId}
                        value={correctionText}
                        onChange={setCorrectionText}
                        placeholder={correctionMode === "withdraw" ? "可选：记录撤回原因" : "写下你自己做过的具体步骤"}
                        rows={2}
                      />
                      <button className="btn btn-ghost" disabled={assessing} onClick={() => handleCorrection(r.questionId)}>
                        {assessing ? "助手正在重新判断中…" : "提交纠正"}
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          ))}

          <button className="btn btn-primary btn-block" onClick={handleConfirmReport}>
            {assessment.confirmed ? "报告已确认 ✓" : "确认这份报告"}
          </button>
          <div className="save-status">
            {assessment.confirmed ? "刷新后可回看这份报告" : saveStatus}
          </div>
          <div className="plan-entry">
            <div className="plan-entry-title">第 ④ 步 · 生成学习计划</div>
            <p className="plan-entry-desc">
              按诊断结果挑出最该补的能力，结合你每周能投入的时间，生成一份分阶段计划。
              课程只从已核实的 B 站课程库里选，AI 不能编造链接。
            </p>
            <div className="plan-fields">
              <label className="field-label" htmlFor="weekly-hours">
                每周可投入（小时）
                <span className="field-hint">任务总时长会控制在这个预算内</span>
              </label>
              <input
                id="weekly-hours"
                type="text"
                inputMode="numeric"
                value={weeklyHours}
                onChange={(e) => setWeeklyHours(e.target.value.replace(/\D/g, "").slice(0, 2))}
                placeholder="例如：3"
                spellCheck={false}
              />
              <label className="field-label" htmlFor="weeks" style={{ marginTop: 12 }}>
                计划周期（周）
              </label>
              <input
                id="weeks"
                type="text"
                inputMode="numeric"
                value={weeks}
                onChange={(e) => setWeeks(e.target.value.replace(/\D/g, "").slice(0, 2))}
                placeholder="例如：6"
                spellCheck={false}
              />
              {goalField}
            </div>
            {planNotice && <div className="notice">{planNotice}</div>}
            <button
              className="btn btn-primary btn-block"
              onClick={() => handleGeneratePlan()}
              disabled={planLoading || !assessment.confirmed}
            >
              {planLoading ? "正在生成，请稍候…" : "生成我的学习计划"}
            </button>
            {!assessment.confirmed && (
              <div className="progress-note" style={{ textAlign: "center" }}>
                请先点上方「确认这份报告」，再生成计划
              </div>
            )}
          </div>
          <button
            className="link-btn"
            onClick={() => setStage("assess")}
          >
            ← 返回修改作答
          </button>
        </section>
      )}

      {stage === "plan" && plan && (
        <section className="card">
          <span className="section-tag">第 ④ 步 · 看计划</span>
          <h1 className="hero-title">你的分阶段学习计划</h1>
          <p className="hero-desc">{plan.summary}</p>

          <p>{plan.confirmed ? "当前查看：已确认计划" : "当前查看：计划草稿"}</p>
          {(plan.confirmed ? getProgress().plan.draft : getProgress().plan.confirmedPlan) && (
            <button className="link-btn" disabled={planLoading} onClick={() => {
              const versions = getProgress().plan;
              const other = plan.confirmed ? versions.draft : versions.confirmedPlan;
              if (!other) return;
              setPlan(other);
              setWeeklyGoal(other.weeklyGoal ?? "");
              setWeeklyHours(String(other.weeklyHours));
              setWeeks(String(other.weeks));
              setPlanNotice("");
            }}>{plan.confirmed ? "继续编辑草稿" : "查看已确认计划"}</button>
          )}
          {plan.confirmed && <WeekReview key={plan.id+"-"+(plan.reviews?.length ?? 0)} plan={plan} onSave={finishReview}/>}
          <div className="plan-meta">
            <div className="plan-meta-item">
              <span className="plan-meta-num">{plan.weeklyHours}</span>
              <span className="plan-meta-label">小时 / 周</span>
            </div>
            <div className="plan-meta-item">
              <span className="plan-meta-num">{plan.weeks}</span>
              <span className="plan-meta-label">周</span>
            </div>
            <div className="plan-meta-item">
              <span className="plan-meta-num">{plan.tasks.length}</span>
              <span className="plan-meta-label">项任务</span>
            </div>
            <div className="plan-meta-item">
              <span className={`plan-source ${plan.source === "ai" ? "ai" : "local"}`}>
                {plan.source === "ai" ? "AI 生成" : "本地规则"}
              </span>
            </div>
          </div>

          {planNotice && <div className="notice">{planNotice}</div>}

          {!!plan.backlog?.length && (
            <section className="week-block">
              <h3>待安排 · {plan.backlog.length} 项</h3>
              <p>这些任务放不进当前时间预算，未计入每周计划。</p>
              <ul>{plan.backlog.map(task => <li key={task.id}>{task.dimension} · {task.title} · {task.minutes} 分钟</li>)}</ul>
            </section>
          )}
          {Array.from(new Set(plan.tasks.map((t) => t.week))).map((week) => {
            const weekTasks = plan.tasks.filter((t) => t.week === week);
            const weekMinutes = weekTasks.reduce((n, t) => n + t.minutes, 0);
            const budgetMinutes = Math.round(plan.weeklyHours * 60);
            const overBudget = weekMinutes > budgetMinutes;
            return (
            <div className="week-block" key={week}>
              <div className="week-head">
                第 {week} 周
                <span className="week-budget">{weekMinutes} / {budgetMinutes} 分钟</span>
              </div>
              {overBudget && (
                <div className="week-over">
                  这周排了 {weekMinutes} 分钟，比你给的 {budgetMinutes} 分钟多 {weekMinutes - budgetMinutes} 分钟。
                  把计划周期调长一点，或者这周只做其中一项。
                </div>
              )}
              {weekTasks
                .map((task) => (
                  <div className="task-card" key={task.id}>
                    <div className="task-head">
                      <span className="task-dim">{task.dimension}</span>
                      <span className="task-len">{task.minutes} 分钟 · {task.level}</span>
                    </div>
                    <div className="task-reason">{task.reason}</div>

                    {task.courseId === "practice" ? (
                      <div className="task-practice">
                        <div className="practice-label">自主练习</div>
                        <div className="practice-exercise">{task.exercise}</div>
                      </div>
                    ) : (
                      <div className="task-course">
                        <a href={task.url} target="_blank" rel="noopener noreferrer" className="course-link">
                          {task.title} ↗
                        </a>
                        <div className="course-row">
                          <span>UP 主</span><span>{task.owner}</span>
                        </div>
                        <div className="course-row">
                          <span>起始章节</span><span>{task.verifiedChapter}</span>
                        </div>
                        <div className="course-row">
                          <span>核验日期</span><span>{task.verifiedAt} · 已通过 B 站接口核实</span>
                        </div>
                      </div>
                    )}

                    {task.exercise && task.courseId !== "practice" && (
                      <div className="task-exercise">配套练习：{task.exercise}</div>
                    )}

                    {task.feedbackCount > 0 && (
                      <div className="task-adjusted">已按你的反馈调整 {task.feedbackCount} 次</div>
                    )}

                    {task.courseId !== "practice" && <CourseChange key={plan.id+task.id+task.courseId} task={task} plan={plan}
                      onApply={(replacement,note) => {
                        const next = applyCourseChange(plan,task,replacement,note);
                        setPlan(next); savePlan(next); setPlanNotice("已换课，其他任务和复盘日期保持原安排。");
                      }}/>}
                  </div>
                ))}
            </div>
            );
          })}

          {plan.feedbacks.length > 0 && (
            <div className="feedback-history">
              <div className="feedback-history-title">你的反馈记录</div>
              {plan.feedbacks.map((f) => (
                <div className="feedback-item" key={f.id}>
                  <div className="feedback-item-text">「{f.text}」</div>
                  <div className="feedback-item-result">
                    {f.action === "swap" ? "已换课" : f.action === "practice" ? "改为自主练习" : "保留原课"}
                    {f.source === "local-rules" ? " · 本地规则" : " · AI"} · {f.reason}
                  </div>
                </div>
              ))}
            </div>
          )}

          {goalField}
          <label className="field-label">
            对整份计划有什么想调整的？（选填）
            <textarea rows={3} maxLength={500} value={planNote}
              placeholder="例如：这周排得太满了，想先只学 Excel；或者把课程顺序调一下"
              onChange={event => setPlanNote(event.target.value)} />
            <span className="field-hint">这是针对整份计划的意见；只想换某一门课，请用该课程卡片下的「这门课哪里不合适？」。填写后点下方按钮才会生效，原计划仍可回看。</span>
          </label>
          <button className="btn btn-ghost" onClick={submitPlanNote} disabled={!planNote.trim() || planLoading}>
            {planLoading ? "正在调整…" : "按这条意见调整整份计划"}
          </button>
          {!!plan?.planNotes?.length && (
            <div className="feedback-history">
              <div className="feedback-history-title">你对整份计划的意见</div>
              {plan.planNotes.map(n => (
                <div className="feedback-item" key={n.id}>
                  <div className="feedback-item-text">「{n.text}」</div>
                  <div className="feedback-item-result">{new Date(n.createdAt).toLocaleString()} · 已记录并重新生成草稿</div>
                </div>
              ))}
            </div>
          )}
          <button className="btn btn-ghost" onClick={() => handleGeneratePlan()} disabled={planLoading}>
            {planLoading ? "正在调整…" : "按当前目标重新生成草稿"}
          </button>
          <button className="btn btn-primary btn-block" onClick={handleConfirmPlan}
            disabled={plan.confirmed || planLoading || weeklyGoal.trim() !== (plan.weeklyGoal ?? "")}>
            {plan.confirmed ? "计划已确认 ✓" : "确认这份计划"}
          </button>
          <div className="save-status">
            {plan.confirmed ? "刷新后可回看这份计划与反馈历史" : "确认后保存，下次进入可直接查看"}
          </div>
          <div className="plan-foot-actions">
            <button className="link-btn" onClick={() => setStage("result")}>← 返回诊断报告</button>
          </div>
        </section>
      )}
    </main>
  );
}
