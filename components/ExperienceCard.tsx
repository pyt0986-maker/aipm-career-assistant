"use client";
import { useState } from "react";
import VoiceTextarea from "./VoiceTextarea";
import { apiUrl } from "@/lib/api-url";
import { validLinks, type Experience, type Link } from "@/lib/experiences";

export default function ExperienceCard({story,skills,onChange}:{story:Experience; skills:string[]; onChange:(s:Experience)=>void}) {
  const [suggestions,setSuggestions]=useState<Link[]>([]);
  const [message,setMessage]=useState("");
  const [busy,setBusy]=useState(false);
  async function suggest() {
    setBusy(true); setSuggestions([]); setMessage("");
    try {
      const res=await fetch(apiUrl("/api/experience"),{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({text:story.text,skills})});
      if(!res.ok) throw new Error();
      const data=await res.json();
      setSuggestions(validLinks(data.links,skills,story.text));
      setMessage(data.manual ? "助手暂不可用，可以自己关联。" : data.links.length ? "请核对动作原话，再选择要关联的技能。" : "没有找到明确的动作，可补充经历或自己关联。");
    } catch {setMessage("暂时无法分析，可以自己关联。");}
    finally {setBusy(false);}
  }
  return <fieldset className="q-block" disabled={busy}><legend>讲一件你参与过的事，你具体做了什么？</legend>
    <VoiceTextarea value={story.text} rows={3} placeholder="例如：我整理了学员反馈，和老师商量先改哪几题，又和助教约好周五收新版。" onChange={text=>{
      setSuggestions([]); setMessage(""); onChange({...story,text,links:validLinks(story.links,skills,text)});
    }}/>
    <button type="button" className="link-btn" disabled={!story.text.trim() || story.text.length>5000} onClick={suggest}>{busy?"正在匹配…":"请助手从这段经历里找技能"}</button>
    {message && <p role="status">{message}</p>}
    {story.text.trim() && <><p>这件事用到了哪些技能？可多选。</p>{skills.map(skill=>{
      const link=story.links.find(l=>l.skill===skill);
      const proposed=suggestions.find(l=>l.skill===skill);
      return <div key={skill}><label><input type="checkbox" checked={!!link} onChange={()=>onChange({...story,links:link?story.links.filter(l=>l.skill!==skill):[...story.links,{skill,quote:proposed?.quote ?? story.text.trim()}]})}/> {skill}</label>
        {(link || proposed) && <small>　对应动作：{(link ?? proposed)?.quote}</small>}</div>;
    })}</>}
  </fieldset>;
}
