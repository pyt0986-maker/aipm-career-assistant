/**
 * 学习计划生成 API（服务端）
 *
 * 架构：AI 只做「选哪门课」的决策，输出课程 ID + 理由；
 *       程序校验 ID 是否存在、维度是否匹配，再用真实字段还原任务。
 *       AI 永远无法输出名称、链接、章节——那些只来自已核实 courses 表。
 *
 * 失败兜底：无 Key / 超时 / JSON 解析失败 / 输出非法 → 走本地规则 buildLocalPlan。
 */
import { NextRequest, NextResponse } from "next/server";
import { callDeepSeekJSON, hasApiKey } from "@/lib/deepseek";
import { coursesForSkill, registerCourses, type Course } from "@/lib/courses";
import { getRememberedCourse, searchVerifiedCourses, verifyCourseByBvid } from "@/lib/bilibili";
import {
  buildLocalPlan,
  courseSummaryForPrompt,
  goalSummaryText,
  sanitizePlanSummary,
  scheduleWithGoal,
  hydrateTask,
  validateCourseChoice,
  buildSkillTasks,
  type PlanRequest,
} from "@/lib/plan";

export const runtime = "nodejs";

interface AIChoice {
  questionId: string;
  courseId: string;
  reason: string;
}
interface AIPlanOutput {
  summary?: string;
  choices?: AIChoice[];
}

const SYSTEM = `你是一个学习计划助手，为跨行者推荐入门级 AI 产品经理的学习任务。
你会收到：一份能力诊断结果、一份【已核实的课程库】、每周可用时长与周数。

严格规则：
1. 只能从课程库里选课程，且只能输出该课程的 ID（形如 course_xxx）。课程库的字段是唯一可信来源，绝对不要自己编造课程名称、B站链接、UP主、章节或时长。
2. 每门课有 dimensions 字段，只有包含该能力 questionId 的课才能选，否则必须用 "practice"（自主练习）。
3. 如果诊断结果为「已表现」的能力，可以不安排课程任务，把名额留给更弱的项。
4. 理由要具体说明：这门课为什么能补上这项差距，一句话，不超过 60 字。
5. 输出 JSON，结构：{"summary":"总体说明，80字内","choices":[{"questionId":"q1","courseId":"course_xxx","reason":"..."}]}
6. choices 里每个 questionId 最多出现一次；不要输出课程库之外的任何 ID。
7. summary 只描述「按诊断结果优先补哪些能力、为什么」，不超过 80 字。不得提及本周自选目标、课程库里有没有某门课、是否改成自主练习、总投入或分钟数、是否给某项排课——这些都是程序计算的事实，写了会被丢弃。你收到的课程清单只列诊断维度课，不含技能课与自选目标绑定的课，不要据此推断「没有对口课」。`;

export async function POST(req: NextRequest) {
  let body: PlanRequest;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "INVALID_REQUEST" }, { status: 400 });
  }

  if (body?.weeklyGoal !== undefined && (typeof body.weeklyGoal !== "string" || body.weeklyGoal.length > 500)) {
    return NextResponse.json({ error: "本周学习目标最多 500 字" }, { status: 400 });
  }
  if (body?.planNote !== undefined && (typeof body.planNote !== "string" || body.planNote.length > 500)) {
    return NextResponse.json({ error: "对计划的整体意见最多 500 字" }, { status: 400 });
  }
  if (Array.isArray(body.skills)) body.skills = body.skills.filter(s => s?.familiarity != null);
  const { weeklyHours, weeks, results, corrections } = body;
  // weeks 也必须校验：缺失或为 0 时排期循环一次都不跑，会返回一份零任务的空计划。
  if (!Array.isArray(results) || !Number.isFinite(weeklyHours) || weeklyHours <= 0 ||
      !Number.isFinite(weeks) || weeks <= 0) {
    return NextResponse.json({ error: "INVALID_REQUEST" }, { status: 400 });
  }

  // 用户补充的自定义技能：前端只传 BV 号，服务端重新用 B 站接口核实真实字段，
  // 核实通过才注册进课程库——不信任前端传来的标题/链接，避免伪造课程。
  if (Array.isArray(body.extraCourses) && body.extraCourses.length) {
    const verified = await Promise.all(
      body.extraCourses.slice(0, 8).map(async (x) => {
        const bvid = String(x?.bvid ?? "");
        const skill = String(x?.skill ?? "");
        // 优先重新核实；详情接口被风控时，复用本次会话里服务端自己搜到并核实过的那份
        return (await verifyCourseByBvid(bvid, skill)) ?? getRememberedCourse(bvid, skill);
      })
    );
    registerCourses(verified.filter(Boolean) as Course[]);
  }

  // 预设课程库里没有对口课的自定义技能：服务端自己实时找课并注册。
  // 不依赖前端传来的课程字段（前端那一步只用于即时提示），避免详情接口被风控时整条链路失效。
  const unknownSkills = (body.skills ?? [])
    .filter((s) => s?.name?.trim() && coursesForSkill(s.name.trim()).length === 0)
    .slice(0, 3);
  if (unknownSkills.length) {
    // 12 秒硬顶：外部接口卡住时也要保证计划接口按时返回，不拖住实例
    const batches = await Promise.race([
      Promise.all(unknownSkills.map((s) => searchVerifiedCourses(s.name.trim(), [], 2))),
      new Promise<Course[][]>((resolve) => setTimeout(() => resolve([]), 12_000)),
    ]);
    registerCourses(batches.flat());
  }

  // 用户填的「这周想学」也要有真实课程：课程库里没有对口课时，服务端实时检索并核实后注册。
  // 与自定义技能走同一条链路，不信任前端传来的任何课程字段。
  const goalText = body.weeklyGoal?.trim();
  if (goalText && coursesForSkill(goalText).length === 0) {
    const found = await Promise.race([
      searchVerifiedCourses(goalText, [], 2),
      new Promise<Course[]>((resolve) => setTimeout(() => resolve([]), 12_000)),
    ]);
    registerCourses(found);
  }
  // 供 prompt 明确告诉模型「程序已经绑定了什么」，避免它凭不完整的课程清单推断
  const goalCourse = goalText
    ? coursesForSkill(goalText).filter((c) => !body.excludedCourseIds?.includes(c.id))[0]
    : undefined;

  // 无论 AI 是否可用，先准备本地计划作为兜底
  const fallback = buildLocalPlan(body);

  if (!hasApiKey()) {
    return NextResponse.json({ plan: fallback, degraded: "no-api-key" });
  }

  const userPrompt = [
    ...(body.workBackground ? ["用户自述的上一份工作背景，仅用于选择贴近经历的练习场景，不能据此判定熟练度。",JSON.stringify(body.workBackground).slice(0,2000)] : []),
    `每周可用时长：${weeklyHours} 小时；计划周期：${weeks} 周。`,
    "",
    ...(goalText ? ["用户提交的本周学习意愿：" + JSON.stringify(goalText), `程序已为这个目标单独安排：${goalCourse ? `绑定已核实课程《${goalCourse.title}》（ID=${goalCourse.id}）` : "自主练习"}。这是程序事实，不要在 summary 里改写，也不要在 choices 里为该目标输出课程。你收到的课程清单只列诊断维度课，不含技能课与自选目标绑定的课，不要据此推断「没有对口课」。`, "本周最多投入 30 分钟。优先选择能同时支持该目标和已有诊断的课程，保持能力判断不变。"] : []),
    ...(body.planNote?.trim() ? ["", "【用户对上一版整份计划的整体意见】", JSON.stringify(body.planNote.trim()), "请按语义理解这条意见，只在选课与理由里体现；不得替用户补充他没说过的事实、困难或收益；每周时长与周期仍由程序控制，不要声称已经改了时长。意见与单门课无关时（例如整体太满、想换顺序），把它体现在课程取舍和理由里。"] : []),
    ...(body.reviewContext ? ["上一周由用户确认的复盘。将学习偏好用于选课；只有有作品证据的内容可用于说明能力。",JSON.stringify(body.reviewContext).slice(0,4000)] : []),
    "【能力诊断结果】",
    ...results.map(
      (r) =>
        `- ${r.questionId} ${r.dimension}：${r.status}。差距：${r.gap}。下一步练习：${r.nextExercise}`
    ),
    ...(body.skills?.length
      ? ["", "【用户技能熟悉度】", "- 明确选择「没接触过」：最多安排上手练习", "- 标了「不确定」或「一般」：安排一次练习", "- 标了「熟悉」：不重复安排", "- 每项后面的「例子」是用户做过的事，选课理由与总体说明可引用它，让建议贴合实际；但练习时长仍严格按上面的熟悉度分层，例子不改变优先级。", ...body.skills.map((s) => `- ${s.name}：${s.familiarity ?? "没点标签"}${s.example?.trim() ? `；例子：${s.example.trim().slice(0, 120)}` : ""}`), "注意：技能练习任务由程序单独生成，不要在 choices 里为技能输出课程。"]
      : []),
    ...(corrections?.length ? ["", "【用户对自己情况的补充】", ...corrections.map((c) => `- ${c}`)] : []),
    "",
    "【已核实课程库（唯一可信来源）】",
    courseSummaryForPrompt(),
    "",
    "请按 JSON 结构输出你的选课决策。",
  ].join("\n");

  let output: AIPlanOutput;
  try {
    output = await callDeepSeekJSON<AIPlanOutput>(SYSTEM, userPrompt, 8000);
  } catch (e) {
    const reason = e instanceof Error ? e.message : "UNKNOWN";
    return NextResponse.json({ plan: fallback, degraded: reason });
  }

  // 校验 AI 输出：非法 ID / 维度不匹配 → 降级为自主练习；整份输出不可用 → 全量本地兜底
  if (!Array.isArray(output.choices) || output.choices.length === 0) {
    return NextResponse.json({ plan: fallback, degraded: "ai-empty-choices" });
  }

  // 技能练习任务由程序按熟悉度生成
  const { tasks: skillTasks, omitted: omittedSkills } = buildSkillTasks(body.skills, body.excludedCourseIds);
  const used = new Set<string>();
  const courseTasks = output.choices
    .filter((c) => c && c.questionId && !used.has(c.questionId))
    .map((c, i) => {
      used.add(c.questionId);
      const source = results.find((r) => r.questionId === c.questionId);
      const validated = validateCourseChoice(
        body.excludedCourseIds?.includes(c.courseId) ? "practice" : String(c.courseId || "practice"),
        c.questionId
      );
      return hydrateTask({
        id: `task_${c.questionId}_${i}`,
        questionId: c.questionId,
        dimension: source?.dimension ?? c.questionId,
        week: 1,
        courseId: validated.courseId,
        reason: validated.valid
          ? String(c.reason || "AI 根据这项差距推荐。").slice(0, 160)
          : `AI 推荐了不在已核实库中的课程，已自动改为自主练习。${rubricHint(source?.nextExercise)}`,
        exercise: source?.nextExercise ?? "",
        source: "ai",
      });
    });
  // 技能任务排在课程任务之前，一起按预算排期——技能任务同样受每周时长约束
  const { tasks, backlog } = scheduleWithGoal([...skillTasks, ...courseTasks], body);

  // 摘要可以交给 AI 写，但课程库状态、自选目标排期、时长都是程序事实：
  // 模型只看得到诊断维度课，一旦它声称「没有对口课 / 改成自主练习 / 总投入 N 分钟」就整段丢弃。
  const aiSummary = sanitizePlanSummary(output.summary, tasks.map((t) => t.dimension));
  const noteLead = body.planNote?.trim() ? "已参考你对整份计划的意见重新生成草稿。" : "";
  const overCount = backlog.length;
  // 「找到课还是练习」是程序算出来的事实，和本地路径一样由程序追加，不让模型替我们声称
  const goalLead = goalSummaryText(tasks, backlog, body.weeklyGoal);
  const skillLead = skillTasks.length
    ? `按你标的熟悉度，先安排了 ${skillTasks.length} 项技能练习（没接触过的练最多、熟悉的暂不重复）${omittedSkills > 0 ? `，另有 ${omittedSkills} 项技能本轮未排入` : ""}。`
    : "";

  return NextResponse.json({
    plan: {
      id: `plan_${Date.now()}`,
      createdAt: new Date().toISOString(),
      weeklyHours,
      weeks,
      weeklyGoal: body.weeklyGoal?.trim() || undefined,
      tasks,
      backlog,
      feedbacks: [],
      confirmed: false,
      source: "ai",
      summary:
        (goalLead + skillLead + noteLead +
          (overCount > 0
            ? `${aiSummary}（另外：有 ${overCount} 项放不进当前周期，建议延长周期或先做其中一项。）`
            : aiSummary)).slice(0, 340),
    },
    degraded: null,
  });
}

function rubricHint(exercise?: string): string {
  return exercise ? `练习建议：${exercise}` : "按题目里的练习要求写一遍。";
}
