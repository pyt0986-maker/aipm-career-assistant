export type Link = { skill: string; quote: string };
export type Experience = { id: string; text: string; links: Link[] };

export function readExperiences(intake: { experiences?: Experience[]; skills: { name: string; example?: string }[] }): Experience[] {
  if (intake.experiences) return intake.experiences;
  const stories: Experience[] = [];
  for (const skill of intake.skills) {
    const text = skill.example?.trim();
    if (!text) continue;
    let story = stories.find(s => s.text === text);
    if (!story) { story = {id:"legacy-"+stories.length,text,links:[]}; stories.push(story); }
    story.links.push({skill:skill.name,quote:text});
  }
  return stories;
}

export function validLinks(raw: unknown, skills: string[], text: string): Link[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((x): x is Link => !!x && skills.includes(x.skill) && typeof x.quote === "string" && !!x.quote.trim() && text.includes(x.quote))
    .filter((x,i,all) => all.findIndex(y => y.skill === x.skill) === i);
}
