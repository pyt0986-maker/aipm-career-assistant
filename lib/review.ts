import type { LearningPlan, PlanTask } from "./plan";

export interface WeeklyReview {
  displayWeek?: number;
  planId: string;
  week: number;
  date: string;
  tasks: { id: string; title: string; status: string }[];
  reflection: string;
  unplanned: string;
  topic: string;
  evidence: string;
  quote: string;
  judgement: string;
  change: string;
  priorQuote: string;
  nextGoal: string;
  preferences: string;
}

export function reviewWeek(plan: LearningPlan) {
  return 1 + (plan.reviews ?? []).filter(r => r.planId === plan.id).length;
}

export function reviewDue(plan: LearningPlan) {
  const date = new Date(plan.confirmedAt ?? plan.createdAt);
  date.setDate(date.getDate() + 7 * reviewWeek(plan));
  date.setHours(0, 0, 0, 0);
  return date;
}

export function verifiedReview(ai: Record<string, unknown>, evidence: string, prior: string) {
  const quote = typeof ai.quote === "string" ? ai.quote.trim() : "";
  const supported = !!quote && evidence.includes(quote) && typeof ai.judgement === "string";
  const priorQuote = typeof ai.priorQuote === "string" ? ai.priorQuote.trim() : "";
  const comparable = supported && !!priorQuote && prior.includes(priorQuote) && typeof ai.change === "string";
  return {
    quote: supported ? quote : "",
    judgement: supported ? String(ai.judgement).slice(0, 300) : "能力待确认",
    priorQuote: comparable ? priorQuote : "",
    change: comparable ? String(ai.change).slice(0, 300) : "",
  };
}

export function applyCourseChange(plan: LearningPlan, task: PlanTask, replacement: PlanTask, feedback: string) {
  return {
    ...plan,
    tasks: plan.tasks.map(t => t.id === task.id ? { ...replacement, week: t.week, minutes: t.minutes } : t),
    feedbacks: [...plan.feedbacks, { id: crypto.randomUUID(), taskId: task.id, questionId: task.questionId,
      text: feedback, action: "swap" as const, reason: replacement.reason, beforeCourseId: task.courseId,
      afterCourseId: replacement.courseId, source: replacement.source, createdAt: new Date().toISOString() }],
  };
}
