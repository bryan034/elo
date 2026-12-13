import type { Expert, ExpertMatch } from '@/lib/api/socials';

export function matchReason(expert: Expert, match: ExpertMatch) {
 const name = expert.name.split(' ')[0];
 const skills = match.matched_skills.map(item => item.name);
 if (skills.length) return `${name} can discuss ${new Intl.ListFormat('en-SG').format(skills)}.`;
 return match.role_match ? `${name} has experience in your target role.` : `${name} works in your chosen field, ${expert.field}.`;
}
