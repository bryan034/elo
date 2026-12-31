import { afterNs } from './after-ns';
import { careerSwitch } from './career-switch';
import { cvSkillsGap } from './cv-skills-gap';
import { dataAnalyst } from './data-analyst';
import { softwareEngineer } from './software-engineer';
import type { Guide } from './types';

export const guides = [dataAnalyst, softwareEngineer, cvSkillsGap, afterNs, careerSwitch];

export function guidePath(guide: Guide) {
 return `/${guide.section}/${guide.slug}`;
}

export function guideParams(section: Guide['section']) {
 return guides.filter(guide => guide.section === section).map(({ slug }) => ({ slug }));
}
