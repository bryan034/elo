import type { Guide } from './types';

export const afterNs: Guide = {
 section: 'guides',
 slug: 'career-after-ns-singapore',
 title: 'Planning your first job after NS in Singapore',
 description: 'Turn National Service, polytechnic and university experience into CV examples a civilian employer can understand, with a first week of practice after ORD.',
 brief: 'Coordinate volunteers for a weekend event, update the roster and send a handover to the next shift.',
 introduction: `
## What can you put on a CV after ORD?

Start with one responsibility you can describe to someone outside National Service (NS). [MINDEF’s guide to the Certificate of Service](https://www.mindef.gov.sg/news-and-events/latest-releases/05oct17_fs2/) explains what the service transcript records, including courses and achievements. Use it privately to jog your memory. Leave out names, unit details, locations, schedules and operational information.

Translate a duty into three things a civilian manager will recognise. **What changed? Who needed to know? How did you check they understood?** If the work is sensitive, use a school or volunteering example instead.

Pair each example with a different skill. A polytechnic club event can show how you organised a roster. A university group project can show how you briefed someone who missed a meeting. If you are still serving, [LifeSG’s guide to learning during NS](https://www.life.gov.sg/guides/pe/learning-opportunities-ns) lists employability workshops you can explore before your Operationally Ready Date (ORD).
`,
 example: {
  name: 'Daniel',
  background: 'Daniel is applying for an events assistant role after NS. He has experience helping a teammate take over a task and organising volunteers at a polytechnic open house.',
  skills: [
   { name: 'Communication', status: 'match', evidence: 'Explained an unfinished task to a teammate and checked that they knew what to do next.' },
   { name: 'Planning', status: 'partial', evidence: 'Assigned volunteers to open house shifts. Someone else handled last-minute changes.' },
   { name: 'Excel', status: 'gap', evidence: 'The job asks for a spreadsheet roster. His CV has no example of maintaining one.' },
  ],
  week: [
   { day: 'Tuesday', minutes: 20, task: 'Write a plain-language handover', instruction: 'Use the open house to describe an unfinished job, its owner and the next action.' },
   { day: 'Thursday', minutes: 30, task: 'Build a practice roster', instruction: 'Use invented names in Excel. Give each shift a time, post and owner, then check for gaps.' },
   { day: 'Saturday', minutes: 25, task: 'Handle a cancellation', instruction: 'Remove a volunteer, find a replacement and draft an update that asks for confirmation.' },
  ],
 },
 exercise: {
  title: 'How would you explain “in charge of manpower”?',
  question: 'At the polytechnic open house, Daniel collected availability, assigned volunteers to welcome desks and shared the roster. A classmate arranged replacements. What belongs on Daniel’s CV?',
  answer: `“Collected volunteer availability, assigned welcome desk shifts and shared the roster with the open house team.”

Daniel can describe the part he owned without taking credit for cover arrangements. In an interview he can then explain how he would handle a cancellation using his practice roster.`,
 },
 invitation: 'Add examples from NS or school and build a plan for a first job, even if you have no CV yet.',
};
