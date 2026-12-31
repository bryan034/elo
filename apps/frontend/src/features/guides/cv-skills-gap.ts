import type { Guide } from './types';

export const cvSkillsGap: Guide = {
 section: 'guides',
 slug: 'cv-skills-gap-analysis',
 title: 'How to compare your CV with a job description',
 description: 'Try a CV skills gap analysis on a Singapore internship example. See which CV lines to rewrite, which skills to practise and how to tell the difference.',
 brief: 'Track customer enquiries in Excel, identify recurring delays and present a weekly recommendation.',
 introduction: `
## Does the skill need work, or does the CV?

Take one vacancy you would actually apply for. Highlight the action in each requirement and the result someone expects. The [NUS résumé guide](https://www.nus.edu.sg/cfg/students/career-resources/create-an-impressive-resume) explains how to identify technical and transferable skills in a job description. [MySkillsFuture](https://www.myskillsfuture.gov.sg/content/student/en/preu/education-guide/courses/article-listing/dos-and-don-ts-when-writing-a-resume.html) recommends tailoring your experience to each application.

1. **Split the sentence.** The brief above has three tasks. Entering enquiries, finding patterns and recommending a change each need their own example.
2. **Find the closest line in your CV.** Underline the action you took. If you wrote “helped with customer support”, ask what a teammate could have watched you do.
3. **Choose the next step.** If you did the work but left out the details, rewrite the line. If you have only done part of the task, practise the missing step. If you have no example, start with a small exercise.

Keep formal requirements such as a compulsory licence on a separate checklist. A good practice project cannot substitute for a required credential.
`,
 example: {
  name: 'Aisha',
  background: 'Aisha wants a service operations internship. Her part-time job involved logging customer enquiries and flagging overdue replies to the shift lead.',
  skills: [
   { name: 'Excel', status: 'match', evidence: 'Recorded each enquiry, its owner and the date of the first reply in an Excel tracker.' },
   { name: 'Data analysis', status: 'partial', evidence: 'Flagged individual late replies. She has yet to compare delays across enquiry types.' },
   { name: 'Presentations', status: 'gap', evidence: 'Her CV gives no example of presenting a recommendation to a team.' },
  ],
  week: [
   { day: 'Monday', minutes: 20, task: 'Rewrite one CV line', instruction: 'Name the tracker, the fields Aisha maintained and who used the information.' },
   { day: 'Wednesday', minutes: 30, task: 'Look for a pattern', instruction: 'Make ten fictional enquiries. For each type, count late replies and divide by all replies of that type.' },
   { day: 'Friday', minutes: 25, task: 'Make one recommendation', instruction: 'Show the counts and rates on one slide. Explain what the team could try next and how to check the result.' },
  ],
 },
 exercise: {
  title: 'Which claim can Aisha defend?',
  question: 'Aisha’s draft says “Improved response times through data analysis.” She kept the tracker and flagged overdue enquiries, but the team did not measure a change in response time. How would you rewrite the line?',
  answer: `“Maintained an Excel tracker of customer enquiries, recorded first replies and flagged overdue cases to the shift lead.”

This names the tool, the action and the person who used the work. If Aisha finishes the slide exercise, she can list it separately as a **practice project**. An observed improvement at work would need its own evidence.`,
 },
 invitation: 'Compare a job description with your own CV, or add examples of your skills by hand.',
};
