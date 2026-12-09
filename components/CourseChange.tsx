"use client";
import { apiUrl } from "@/lib/api-url";
import { useState } from "react";
import type { LearningPlan, PlanTask } from "@/lib/plan";

interface Chapter { page:number; title:string; minutes:number|null }
export default function CourseChange({task,plan,onApply}:{task:PlanTask;plan:LearningPlan;onApply:(task:PlanTask,note:string)=>void}) {
  const [note,setNote]=useState("");
  const [point,setPoint]=useState("");
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState("");
  const [candidate,setCandidate]=useState<PlanTask|null>(null);
  const [chapters,setChapters]=useState<Chapter[]>([]);
  const [page,setPage]=useState(0);
  async function search() {
    setBusy(true); setMessage(""); setCandidate(null);
    try {
      const history=plan.feedbacks.filter(f=>f.taskId===task.id).flatMap(f=>[f.beforeCourseId,f.afterCourseId]);
      const res=await fetch(apiUrl("/api/feedback"),{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({task,feedback:note,checkpoint:point,history})});
      if (!res.ok) throw new Error();
      const data=await res.json();
      if (!data.task) {setMessage(data.reason || "没有找到匹配的课程。");return;}
      const parts:Chapter[]=data.chapters ?? [];
      const matched=point.trim() && parts.find(c=>c.title.includes(point.trim()));
      setChapters(parts);setPage(matched ? matched.page : 0);setCandidate(data.task);
      setMessage((data.degraded ? "按本地规则推荐。" : "") + (point && !matched ? "尚未核实与你的进度完全匹配的章节，请核对起点。" : ""));
    } catch {setMessage("查找失败，原课和反馈已保留，可以重试。");}
    finally {setBusy(false);}
  }
  return <fieldset disabled={busy} className="task-feedback">
    <label>这门课哪里不合适？<textarea value={note} maxLength={500} onChange={e=>{setNote(e.target.value);setCandidate(null);}} placeholder="例如：太难、每集太长，或者希望分节更清晰"/></label>
    <label>已学到哪里，想从哪儿接着学？（选填）<input value={point} maxLength={200} onChange={e=>{setPoint(e.target.value);setCandidate(null);}}/></label>
    <button className="link-btn" disabled={!note.trim()} onClick={search}>{busy?"正在查找…":"找一门替代课程"}</button><p>{message}</p>
    {candidate && <div><a href={candidate.url} target="_blank" rel="noreferrer">{candidate.title}</a><p>{candidate.reason}</p>
      <label>开始章节<select value={page} onChange={e=>setPage(Number(e.target.value))}><option value={0}>{candidate.verifiedChapter || "起始章节未知"}</option>
      {chapters.map(c=><option key={c.page} value={c.page}>P{c.page} {c.title} {c.minutes && "约"+c.minutes+"分钟"}</option>)}</select></label>
      <p>本周仍为这项学习留出 {task.minutes} 分钟。</p>
      <button className="btn btn-primary" onClick={()=>{
        const c=chapters.find(c=>c.page===page);
        onApply({...candidate,verifiedChapter:c ? "P"+c.page+" "+c.title : candidate.verifiedChapter,url:c ? candidate.url.split("?")[0]+"?p="+c.page : candidate.url},
          note+(point ? "；已学到／想接着学："+point : ""));
      }}>确认换成这门</button></div>}
  </fieldset>;
}
