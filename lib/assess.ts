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
}

type SignalGroup = { level: "已表现" | "部分表现" | "本次尚未表现"; patterns: RegExp[]; label: string };

/** 每题的信号词组：命中高等级优先，低等级作为兜底 */
const SIGNAL_GROUPS: Record<string, SignalGroup[]> = {
  q1: [
    {
      level: "已表现",
      label: "说出用户 + 场景 + 原因",
      patterns: [
        /用户|学员|学生|客户|对象|对方|他|他们|顾客|居民|患者|会员|员工|同事|家长|听众/,
        /场景|当时|情况|动手|上手|自己|操作|反馈|提交/,
        /原因|因为|可能|大概|由于|导致|是不是/,
      ],
    },
    {
      level: "部分表现",
      label: "说出遇到的问题",
      patterns: [/问题|困难|不会|卡|听懂|明白|做不出|不会做/, /作业|任务|学员|用户|客户|他|反馈|提交/],
    },
    {
      level: "本次尚未表现",
      label: "直接跳到功能方案",
      patterns: [/做个|开发|做一个|加个|上线一个|做个功能|做个系统|做个小程序|做个app/i],
    },
  ],
  q2: [
    {
      level: "已表现",
      label: "按影响/紧急/成本排序并说明舍弃",
      patterns: [/影响|紧急|急|投诉|严重|多少|人数|范围/, /成本|时间|精力|工作量|简单|难|后天|明天|下周|几天|小时|分钟/, /舍弃|放弃|后置|推后|牺牲|先.{0,8}再|排序|优先级|其次|最后/],
    },
    {
      level: "部分表现",
      label: "说出先做哪个但理由笼统",
      patterns: [/先做|优先|第一|先处理|先解决/, /因为|重要|急/],
    },
  ],
  q3: [
    {
      level: "已表现",
      label: "用户 + 场景 + 步骤 + 可观察验收",
      patterns: [
        /用户|学员|学生|客户|对象|对方|他|顾客|居民|患者|会员|员工|同事/,
        /场景|情况|当|自己|动手|上手|操作|作业/,
        /步骤|第一|然后|先|提供|设计|安排|增加|引导/,
        /验收|算完成|标准|指标|通过|能独立|检查|结果|完成率/,
      ],
    },
    {
      level: "部分表现",
      label: "有步骤但无验收标准",
      patterns: [/步骤|第一|然后|先|提供|设计|安排|做/, /解决|帮助|让/],
    },
  ],
  q4: [
    {
      level: "已表现",
      label: "成功 + 失败 + 数据来源",
      patterns: [/成功|提升|下降|完成率|变好|通过|能独立|会用/, /失败|仍然|还是|没|错误|投诉|不足|不做/, /数据|后台|问卷|访谈|反馈|记录|统计|系统|表格|埋点/],
    },
    {
      level: "部分表现",
      label: "提到看数据/反馈但无具体指标",
      patterns: [/数据|反馈|看看|观察|统计|问卷|指标|复盘/],
    },
  ],
  q5: [
    {
      level: "已表现",
      label: "选得合适 + 收益 + 出错后果 + 检查办法",
      patterns: [
        /省|效率|快|时间|归纳|总结|分类|减少|人工/,
        /错|影响|后果|失误|误导|学员|用户|客户|对象|投诉|不准|风险/,
        /检查|核对|抽查|人工|确认|验证|复核|看几条/,
      ],
    },
    {
      level: "部分表现",
      label: "选了适合 AI 的任务，但只说收益",
      patterns: [/省|效率|快|时间|归纳|总结|分类|减少/],
    },
  ],
  q6: [
    {
      level: "已表现",
      label: "错句 + 改法 + 新测试题",
      patterns: [
        /错误|不对|承诺|依据|没有|不能|一定|不用交|不用提交|不提交|编|幻觉|夸大|违反/,
        /改|应该|改为|纠正|准确|说明|写成/,
        /测试|检验|提问|问题|验证|再问|出一道|新题/,
      ],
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
  if (skipped || uncertainChoice || (text.length < 8 && !hasChoice)) {
    return {
      ...base,
      status: "待确认",
      rubricMatched: question.rubric["待确认"],
      gap: gapFor("待确认", question),
      signals: [],
    };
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
    } else if (choice === "A" && text.length < 16 && !/错|影响|后果|检查|核对|抽查/.test(text)) {
      // 选对了但只说省时间——只记录本次选择，按 rubric「部分表现」下限
      status = "部分表现";
      rubricMatched = question.rubric["部分表现"];
      signals.push("只记录了本次选择，未说出错后果与检查办法");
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
