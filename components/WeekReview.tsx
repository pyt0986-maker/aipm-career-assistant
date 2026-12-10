"use client";
import { apiUrl } from "@/lib/api-url";
import { useEffect, useState } from "react";
import type { LearningPlan } from "@/lib/plan";
import { reviewDue, reviewWeek, type WeeklyReview } from "@/lib/review";

export default function WeekReview({plan, onSave}: {plan: LearningPlan; onSave: (r: WeeklyReview) => void}) {
  const week = reviewWeek(plan);
  const tasks = plan.tasks.filter(t => t.week === week);
  const [today,setToday] = useState(() => new Date());
  const [open,setOpen] = useState(false);
  const [statuses,setStatuses] = useState<Record<string,string>>({});
  const [reflection,setReflection] = useState("");
  const [unplanned,setUnplanned] = useState("");
  const [topic,setTopic] = useState(tasks[0]?.dimension ?? "");
  const [tryTask,setTryTask] = useState(false);
  const [evidence,setEvidence] = useState("");
  const [draft,setDraft] = useState<WeeklyReview | null>(null);
  const [message,setMessage] = useState("");
  const [busy,setBusy] = useState(false);
  useEffect(() => {
    const refresh = () => setToday(new Date());
    const timer = setInterval(refresh, 60000);
    window.addEventListener("focus",refresh);
    return () => { clearInterval(timer); window.removeEventListener("focus",refresh); };
  }, []);
  const due = reviewDue(plan);
  const preferences = plan.feedbacks.map(f => f.text).join("；");
  async function summarize() {
    setBusy(true); setMessage("");
    const prior = [...(plan.reviews ?? [])].reverse().find(r => r.topic === topic.trim() && r.evidence)?.evidence ?? "";
    const input = {topic:topic.trim(), reflection, unplanned, evidence, prior, preferences};
    try {
      const res = await fetch(apiUrl("/api/review"),{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(input)});
      if (!res.ok) throw new Error();
      const data = await res.json();
      setDraft({planId:plan.id,week,displayWeek:plan.weekNumber ?? week,date:new Date().toISOString(), tasks:tasks.map(t => ({id:t.id,title:t.title,status:statuses[t.id]})),
        reflection,unplanned,topic:input.topic,evidence,preferences,quote:data.quote,judgement:data.judgement,
        change:data.change,priorQuote:data.priorQuote,nextGoal:data.nextGoal});
      setMessage(data.source === "DeepSeek" ? "DeepSeek 已整理本周记录，请核对。" : "已整理学习记录。模型暂不可用，能力待确认。");
    } catch { setMessage("生成失败，你填写的内容已保留，可以重试。"); }
    finally {setBusy(false);}
  }
  return <section className="week-block review-panel"><h2>每周复盘</h2>
    {(plan.reviews ?? []).map(r => <details key={r.planId + r.week}><summary>{new Date(r.date).toLocaleDateString()} · 第 {r.displayWeek ?? r.week} 周总结</summary>
      <p>{r.tasks.map(t => t.title+"："+t.status).join("；")}</p><p>本周感受：{r.reflection || "未填写"}</p>
      <p>计划外学习：{r.unplanned || "未填写"}</p><p>{r.judgement} {r.quote && "「"+r.quote+"」"}</p>
      {r.change && <p>{r.change}（上次：{r.priorQuote}）</p>}<p>下周建议：{r.nextGoal}</p></details>)}
    {week <= plan.weeks && (today < due ? <p>下次站内提醒：{due.toLocaleDateString()}。换课不改变这个日期。</p> :
      !open ? <button className="btn btn-primary" onClick={() => setOpen(true)}>第 {plan.weekNumber ?? week} 周可以复盘了</button> :
      draft ? <div><p>{message}</p><p>本次判断：{draft.judgement}</p><p>本次依据：{draft.quote || "待确认"}</p>
        <p>{draft.change ? draft.change+"（上次作品："+draft.priorQuote+"）" : "尚无可确认的进步对比。"}</p>
        <label>下周想学什么？<textarea maxLength={500} value={draft.nextGoal} onChange={e=>setDraft({...draft,nextGoal:e.target.value})}/></label>
        <button className="link-btn" onClick={()=>setDraft(null)}>纠正我的记录并重新判断</button>
        <button className="btn btn-primary" onClick={()=>onSave(draft)}>确认总结，调整下周计划</button></div> :
      <fieldset disabled={busy}>
        {tasks.map(t=><label key={t.id}>{t.dimension} · {t.title}<select value={statuses[t.id] ?? ""} onChange={e=>setStatuses({...statuses,[t.id]:e.target.value})}>
          <option value="">选择进度</option>{["完成","完成一部分","没开始"].map(v=><option key={v}>{v}</option>)}</select></label>)}
        {preferences && <p>之前的课程反馈：{preferences}</p>}
        <label>这周学下来感觉如何？<textarea value={reflection} onChange={e=>setReflection(e.target.value)} maxLength={3000}/></label>
        <label>计划外还做了什么？（选填）<textarea value={unplanned} onChange={e=>setUnplanned(e.target.value)} maxLength={3000}/></label>
        <label>这次想检验哪项能力？<input value={topic} onChange={e=>setTopic(e.target.value)} maxLength={120}/></label>
        <button type="button" className="link-btn" onClick={()=>setTryTask(!tryTask)}>{tryTask ? "收起小题" : "还没有作品？试一道小题"}</button>
        {tryTask && <p>假设同事要把「{topic || "本周学的内容"}」用进一个真实项目。请选一个场景，写下你会做的第一步、一份示例产出，以及验证它是否有用的方法。</p>}
        <label>贴一段作品，或写出自己实际完成的步骤（选填，也可以在这里回答小题，或跳过）<textarea value={evidence} onChange={e=>setEvidence(e.target.value)} maxLength={3000}/></label>
        <button className="btn btn-primary" disabled={tasks.some(t=>!statuses[t.id]) || !(tasks.length || reflection.trim() || unplanned.trim())} onClick={summarize}>{busy?"整理中…":"生成复盘草稿"}</button>
        <p>{message}</p></fieldset>)}
  </section>;
}
