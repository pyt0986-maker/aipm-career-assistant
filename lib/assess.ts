/**
 * 本地规则判分引擎（首版 Demo）
 *
 * 重要：这是「基于 rubric 信号词的演示判断」，不是 AI 模型判断。
 * 正式版把本文件换成服务端 app/api/assess/route.ts 调 DeepSeek：
 *   - 输入不变（作答 + 岗位标准 + 经历证据），按 questions.rubric 逐档匹配
 *   - 输出结构不变（AssessmentResult），前端与存储无需改动
 *
 * 判定原则与 AI 版一致：
 *   - 跳过 / 过短 → 待确认，不判作零基础
 *   - 不做超出证据的推断（点选只记录选择，不推断可独立实践）
 *   - 命中哪档 rubric 就把该档原文存进 rubricMatched，供「为什么这样判断」展示
 */
import type { Question, QuestionStatus } from "./questions";

export interface AssessmentResult {
  questionId: string;
  dimension: string;
  group: "product" | "ai";
  status: QuestionStatus;
  evidence: string;
  gap: string;
  nextExercise: string;
  rubricMatched: string;
  jdRequirement: string;
  signals: string[];
  skipped: boolean;
  corrected: boolean;
  /** 用户纠正前的判断，用来告诉用户「哪一项变了」 */
  previousStatus?: QuestionStatus;
  /** 用户提交的纠正说明原文 */
  correctionNote?: string;
  assessedBy: "local-rules" | "ai-model";
  /** AI 判分的说明：必须引用用户原话，不能套判据模板 */
  aiReason?: string;
  /** AI 从用户原话里摘出的依据片段，逐条可核对 */
  evidenceQuotes?: string[];
}

type SignalGroup = { level: "已表现" | "部分表现" | "本次尚未表现"; patterns: RegExp[]; label: string };

/** 每题的信号词组：命中高等级优先，低等级作为兜底 */
const SIGNAL_GROUPS: Record<string, SignalGroup[]> = {
  q1: [
    {
      level: "已表现",
      label: "描述了定位困难或帮助同事上手的做法",
      patterns: [/哪一?步|卡在.{0,8}哪|演示|做一遍|上一次|当时为什么卡住|操作过程|怎么操作|分步清单|操作清单|步骤卡|带.{0,5}练|陪.{0,5}练|独立.{0,5}(试|操作|完成)|手把手/],
    },
    {
      level: "部分表现",
      label: "说出遇到的问题",
      patterns: [/问题|困难|不会|卡|听懂|明白|做不出|不会做/, /作业|任务|学员|用户|客户|他|反馈|提交/],
    },
    {
      level: "本次尚未表现",
      label: "提出了方案，具体如何帮助同事仍不清楚",
      patterns: [/做个|开发|做一个|加个|上线一个|做个功能|做个系统|做个小程序|做个app/i],
    },
  ],
  q5: [
    {
      level: "已表现",
      label: "根据任务特点解释选择",
      patterns: [/归纳|分类|总结|语义|相似|表述|自然语言|意思|主题|共同点|固定公式/],
    },
    {
      level: "部分表现",
      label: "给出了一般性的理由",
      patterns: [/省|效率|快|时间|归纳|总结|分类|减少/],
    },
  ],
  q6: [
    {
      level: "已表现",
      label: "根据漏交作业判断尚未完成",
      patterns: [/漏交|少交|缺交|没交|未交|缺一次|少一次/, /未完成|没完成|尚未|还没|不能算|不算|不满足|未达到|没达到|未达标|还差/],
    },
    {
      level: "部分表现",
      label: "能指出缺乏依据的句子",
      patterns: [/错误|不对|承诺|依据|没有根据|不能|一定|不用交|不用提交|不提交|幻觉/],
    },
  ],
};

// 只在整段回答都由犹豫或猜选组成时弃判，保留带具体理由的作答。
function hasOnlyUncertainty(answer: string): boolean {
  const clauses = answer.split(/[，,。.!！?？、；;\s]+/u).filter(Boolean);
  return clauses.length > 0 && clauses.every((clause) =>
    /^(?:我)?(?:也|还|是)?(?:不(?:太|怎么)?(?:确定|清楚|知道)(?:为什么|原因|选哪[个项])?|没(?:有)?把握|(?:随便|随机|瞎|蒙|猜)(?:选|猜|蒙)?(?:了)?(?:的|一个)?|选[AB])$/iu.test(clause)
  );
}

function countHits(answer: string, group: SignalGroup): number {
  return group.patterns.reduce((n, p) => n + (p.test(answer) ? 1 : 0), 0);
}

/** 判断某档是否命中：该组每个信号词都至少出现一次（全组命中） */
function groupMatched(answer: string, group: SignalGroup): boolean {
  return group.patterns.every((p) => p.test(answer));
}

function gapFor(status: QuestionStatus, question: Question): string {
  switch (status) {
    case "已表现":
      return "本次表现已达到题目允许的判断上限；下一步是把这项能力用到真实任务里。";
    case "部分表现":
      return `差一步：${question.rubric["已表现"]}。`;
    case "本次尚未表现":
      return `本次作答没有体现这项能力；判据：${question.rubric["部分表现"]}。`;
    case "待确认":
      return "证据不足，不能据此判断你具不具备这项能力——这不是零基础，补一句具体做法即可。";
  }
}

/**
 * 对单题作答给出判断。
 * @param answer 用户文字作答
 * @param choice 选择题选中的值（仅 q5）
 * @param skipped 是否跳过
 */
export function assessAnswer(
  question: Question,
  answer: string,
  choice?: string,
  skipped = false
): AssessmentResult {
  const text = (answer ?? "").trim();
  const base = {
    questionId: question.id,
    dimension: question.dimension,
    group: question.group,
    evidence: text || (skipped ? "用户跳过本题" : ""),
    nextExercise: question.nextExercise,
    jdRequirement: question.jdRequirement,
    assessedBy: "local-rules" as const,
    skipped,
    corrected: false,
  };

  // 跳过 → 待确认（不判作零基础）
  // 选择题只要有选项就是有效证据，不受字数门槛限制
  const hasChoice = Boolean(choice);
  const uncertainChoice = question.id === "q5" && (!text || hasOnlyUncertainty(text));
  if (skipped || uncertainChoice || ((!text || hasOnlyUncertainty(text)) && !hasChoice)) {
    return {
      ...base,
      status: "待确认",
      rubricMatched: question.rubric["待确认"],
      gap: gapFor("待确认", question),
      signals: [],
    };
  }

  if (!text && choice && question.id !== "q5") {
    const picked = question.options?.find(o => o.value === choice);
    const recognised = picked && ((question.id === "q1" && choice === "B") || (question.id === "q6" && choice === "C"));
    const status = recognised ? "部分表现" : "待确认";
    return {...base,status,evidence:picked?.label ?? "未选择",signals:recognised ? ["能从选项中识别合适做法"] : [],
      rubricMatched:recognised ? "从选项中识别合适做法，独立实践待验证" : "仅凭这次选择，能力待确认",gap:gapFor(status,question)};
  }
  const signals: string[] = [];
  let status: QuestionStatus = "本次尚未表现";
  let rubricMatched = question.rubric["本次尚未表现"];

  // q5 特殊处理：选 B（规则明确、无需 AI）且无合理说明 → 本次尚未表现；
  // 若解释中明确说"规则固定不该用 AI"，反而说明场景判断到位 → 已表现。
  if (question.id === "q5") {
    // 选 B 但明确说出「这是确定规则、不该用 AI」——本身说明场景判断到位，先走高等级匹配
    const knowsDeterministic = /(?:固定|明确|确定)的?(?:表格|规则|公式)|(?:规则|公式)(?:是|很)?(?:固定|明确|确定)/.test(text)
      && /(?:不该|不应|不用|无需|不必|没必要|不适合)(?:使用|用|让|交给)?\s*AI|(?:按|用)(?:固定)?(?:公式|规则)(?:核对|计算|检查)/i.test(text);
    const bWithReason = choice === "B" && knowsDeterministic;
    if (bWithReason) {
      // 选 B 并说明理由——正确识别了「规则明确的任务不该用 AI」，场景判断到位
      status = "已表现";
      rubricMatched = question.rubric["已表现"];
      signals.push("选了规则明确的任务，并说清了不该用 AI 的理由");
    } else if (choice === "B" && !knowsDeterministic) {
      status = "本次尚未表现";
      rubricMatched = question.rubric["本次尚未表现"];
      signals.push("选了规则明确的任务，且未说明为何不适合 AI");
    } else if (choice === "A" && !groupMatched(text, SIGNAL_GROUPS.q5[0]) && text.length < 16 && !/错|影响|后果|检查|核对|抽查/.test(text)) {
      // 选对了但只说省时间——只记录本次选择，按 rubric「部分表现」下限
      status = "部分表现";
      rubricMatched = question.rubric["部分表现"];
      signals.push("给出了选择，任务特点仍待说明");
    } else {
      const groups = SIGNAL_GROUPS.q5;
      const hit = groups.find((g) => groupMatched(text, g));
      if (hit) {
        status = hit.level;
        rubricMatched = question.rubric[hit.level];
        signals.push(hit.label);
      } else {
        const partialHits = groups
          .filter((g) => g.level !== "已表现")
          .map((g) => ({ g, n: countHits(text, g) }))
          .sort((a, b) => b.n - a.n)[0];
        if (partialHits && partialHits.n > 0) {
          status = partialHits.g.level;
          rubricMatched = question.rubric[partialHits.g.level];
          signals.push(partialHits.g.label);
        }
      }
    }
  } else {
    const groups = SIGNAL_GROUPS[question.id] ?? [];
    // 先按「全组命中」判高等级
    const full = groups.find((g) => groupMatched(text, g));
    if (full) {
      status = full.level;
      rubricMatched = question.rubric[full.level];
      signals.push(full.label);
    } else {
      // 否则按信号覆盖度取最高的低档
      const partial = groups
        .filter((g) => g.level !== "已表现")
        .map((g) => ({ g, n: countHits(text, g) }))
        .sort((a, b) => b.n - a.n)[0];
      if (partial && partial.n > 0) {
        status = partial.g.level;
        rubricMatched = question.rubric[partial.g.level];
        signals.push(`${partial.g.label}（命中 ${partial.n}/${partial.g.patterns.length} 项信号）`);
      }
    }
  }

  return {
    ...base,
    status,
    rubricMatched,
    gap: gapFor(status, question),
    signals,
  };
}

/**
 * 纠正文本是不是在「撤回原证据」：明确说事情不是自己做的、自己只是协助。
 * 这类说明不是在补充新证据，而是收回原先的高估；若仍按普通作答评分，
 * 「同事」「反馈」等词还会把判断顶在部分表现，用户会看到「纠正了却没收回」。
 */
const WITHDRAWAL_PATTERNS = [
  /(?:不是|并非|没有|没)(?:我|自己)?(?:亲手|独立|亲自|主导)?(?:做|设计|负责|写|完成|主导|经手)的?/,
  /(?:只|仅仅|就)(?:是)?(?:在)?(?:整理|收集|汇总|协助|帮忙|旁听|记录|转发|参与)(?:了|过|一下)?/,
  /(?:同事|别人|他人|团队|领导|导师|别的组)(?:设计|做|负责|写|主导|完成|经手)的?/,
  /(?:其实|实际上)(?:是|由)(?:同事|别人|他人|团队|领导|导师)/,
];
/** 出现「我亲手做了什么」时不算撤回，避免把补充说明误判成撤回 */
const OWN_WORK = /(?:我|自己)(?:亲手|独立|亲自|主导|主责)?(?:设计|负责|主导|完成|写|做|搭建|验证|落地)|亲手完成|独立完成|独立设计/;

/** 模型对单题的判定（服务端 /api/assess 产出） */
export interface AIJudgement {
  questionId: string;
  status: QuestionStatus;
  aiReason: string;
  evidenceQuotes: string[];
  gap: string;
  nextExercise?: string;
}

const VALID_STATUSES: QuestionStatus[] = ["已表现", "部分表现", "本次尚未表现", "待确认"];

/**
 * 把模型判定合并进本地结果：只覆盖「判断相关」字段，
 * 题号、维度、证据原文等事实仍由程序侧提供，模型无权改写。
 */
export function mergeAIAssessment(
  local: AssessmentResult,
  ai: AIJudgement,
  question: Question
): AssessmentResult {
  if (!VALID_STATUSES.includes(ai.status)) return { ...local, evidenceQuotes: [] };
  const status = ai.status;
  const quotes = (Array.isArray(ai.evidenceQuotes) ? ai.evidenceQuotes : [])
    .filter((q): q is string => typeof q === "string")
    .map(q => q.trim()).filter(Boolean).slice(0, 4);
  if (!quotes.length || !quotes.every(q => local.evidence.includes(q))) {
    return {
      ...local, status: "待确认", rubricMatched: question.rubric["待确认"],
      gap: "模型给出的判断未能与作答原文核对，证据待确认。",
      nextExercise: "补充一句你实际做过的步骤，再核对判断。",
      signals: [], evidenceQuotes: [], assessedBy: "local-rules",
    };
  }
  return {
    ...local,
    status,
    rubricMatched: question.rubric[status],
    gap: String(ai.gap ?? "").trim() || local.gap,
    nextExercise: String(ai.nextExercise ?? "").trim() || local.nextExercise,
    signals: [],
    aiReason: String(ai.aiReason ?? "").trim() || undefined,
    evidenceQuotes: quotes,
    assessedBy: "ai-model",
  };
}

export function looksLikeWithdrawal(text: string): boolean {
  const t = (text || "").trim();
  return !OWN_WORK.test(t) && WITHDRAWAL_PATTERNS.some((p) => p.test(t));
}

/** 撤回后等待新证据；替换时仅使用新作答。 */
export function reassessWithCorrection(
  question: Question,
  originalAnswer: string,
  choice: string | undefined,
  note: string,
  previousStatus: QuestionStatus,
  mode: "append" | "replace" | "withdraw" = "append"
): AssessmentResult {
  const evidence = mode === "append" ? [originalAnswer, note].filter(Boolean).join("\n") : note;
  // 「替换」是界面的默认选项。用户写的是撤回说明（不是自己做的、只是协助）时，
  // 即便没手动切到「撤回原证据」，也应当作撤回来处理，不能留下高估。
  const withdrawal = mode === "withdraw" || (mode === "replace" && looksLikeWithdrawal(note));
  const result = withdrawal
    ? assessAnswer(question, "")
    : assessAnswer(question, evidence, mode === "append" ? choice : undefined);
  return {
    ...result,
    nextExercise: result.status === "待确认" ? "请举一个自己亲手完成的例子，说明你具体做了哪一步。" : result.nextExercise,
    corrected: true,
    correctionNote: note.trim(),
    previousStatus,
  };
}
