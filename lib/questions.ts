/**
 * 情境题题库：一道通用产品能力题 + 两个 AI 观察点。
 *
 * 设计原则（2026-12-08 定稿，2026-12-09 精简为三题）：
 * 1. 固定题目，不按用户经历注入变量。之前的「工作对象 + 载体」模板
 *    产生了「处理课程」「学生额度」「参加验收」等不伦不类的搭配，
 *    可读性损失远大于个性化收益。
 * 2. 场景必须自足：没做过这一行的人也能一眼看懂。动词和对象自然搭配，
 *    不靠抽象词填空。
 * 3. 考点与四档 rubric 固定，这是诊断的外部参照系。
 * 4. 三题各自独立，但**每题内部可含多个追问**（q1 四个追问、q5/q6 各三问），
 *    用一个场景问深，而不是靠堆题数。此前六题中 q1/q3 共用场景被反馈「像」，
 *    且整卷偏长，故合并精简；被砍维度（q2/q3/q4）的判分信号与课程挂载已同步调整。
 */
export type QuestionStatus = "已表现" | "部分表现" | "本次尚未表现" | "待确认";

export interface Rubric {
  本次尚未表现: string;
  部分表现: string;
  已表现: string;
  待确认: string;
}

export interface Question {
  id: string;
  dimension: string;
  group: "product" | "ai";
  scenario: string;
  hint: string;
  jdRequirement: string;
  rubric: Rubric;
  nextExercise: string;
  options?: { value: string; label: string }[];
}

export const QUESTIONS: Question[] = [
  {
    id: "q1",
    dimension: "理解需求",
    group: "product",
    scenario:
      "同事说：「培训时我听懂了，回去自己做还是不会。」你会怎么解决这个问题？",
    hint: "选出你最可能先做的一件事。",
    options: [{value:"A",label:"再讲一遍操作步骤"}, {value:"B",label:"请同事演示一次，看看具体卡在哪里"}, {value:"C",label:"先发一份更详细的说明书"}],
    jdRequirement: "调研业务与用户需求、梳理业务逻辑（大禹节水 / 滴普科技 JD）",
    rubric: {
      本次尚未表现: "只给出笼统建议，看不出怎样帮助同事上手",
      部分表现: "提出了处理方向，具体做法还不清楚",
      已表现: "提出能找出具体困难或帮助同事独立操作的可行做法",
      待确认: "信息不足以判断",
    },
    nextExercise: "想一想，你怎么知道这个做法真的帮到了同事？",
  },
  {
    id: "q5",
    dimension: "AI 场景判断",
    group: "ai",
    scenario:
      "今天有两件事要做：从 100 条学员留言里找出常见抱怨，或按固定规则算出勤率。你更愿意先把哪件事交给 AI？",
    hint: "选一项即可继续。",
    jdRequirement: "判断哪些场景适合使用 AI，能识别风险与核查方式（滴普科技 JD）",
    rubric: {
      本次尚未表现: "选了规则明确、无需 AI 判断的任务且无合理说明",
      部分表现: "给出选择和一般性的理由",
      已表现: "根据任务特点解释为什么适合或无需使用 AI",
      待确认: "跳过、只点选，或只表达了不确定、猜选，理由待补充",
    },
    nextExercise: "再举一个适合用固定公式处理的任务。",
    options: [
      { value: "A", label: "A · 归纳留言" },
      { value: "B", label: "B · 算出勤率" },
    ],
  },
  {
    id: "q6",
    dimension: "AI 输出核查",
    group: "ai",
    scenario:
      "课程规定：参加满 8 次，而且每次都交了作业，才算完成。小林参加了 8 次，漏交了 1 次作业。AI 回复他：「你已经完成了。」如果由你回复小林，你会怎么说？",
    hint: "选出你会发给小林的回复。",
    options: [{value:"A",label:"你已经参加了八次，算完成了"}, {value:"B",label:"你漏交一次，所以参加次数也得重新算"}, {value:"C",label:"出勤次数够了，但还缺一次作业，目前未满足完成条件"}],
    jdRequirement: "AI 效果评估、幻觉与失败处理（滴普科技 JD）",
    rubric: {
      本次尚未表现: "没找出无依据的承诺，或只说「感觉不对」",
      部分表现: "指出判断有误，但未说明是哪项条件未满足",
      已表现: "结合漏交作业这一事实，准确说明尚未达到完成条件",
      待确认: "跳过或作答过短",
    },
    nextExercise: "把参加次数和作业情况分别与规定核对，再写一句给学员的回复。",
  },
];

export function findQuestion(id: string): Question | undefined {
  return QUESTIONS.find((q) => q.id === id);
}
