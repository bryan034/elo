import type { Guide } from './types';

export const careerSwitch: Guide = {
 section: 'guides',
 slug: 'career-switch-singapore',
 title: 'How to plan a career switch in Singapore',
 description: 'Test a move from retail to business analysis. Map transferable skills, try a sample task and fit four weeks of study around your shifts.',
 brief: 'Interview frontline staff about returns, document the problem and write a rule the team can test.',
 introduction: `
## Which parts of your current job carry over?

Choose two Singapore vacancies for the same target role. Find a task both mention and describe a time you did something similar. [GovTech’s career switch guide](https://www.tech.gov.sg/technews/considering-a-mid-career-switch-in-singapore-meet-career-kaki/) suggests starting with transferable skills and researching the roles you could move into.

For a retail supervisor moving into business analysis, “handled returns” is a starting point. Asking cashiers where a refund got stuck shows interviewing experience. Describing when a refund needs approval gives the team a rule it can test. These are separate pieces of work.

**Try a four-week schedule.** Two 30-minute sessions and one 45-minute session each week give you seven hours in total. Spend the first week drafting a rule, the second checking exceptions and the third asking someone to try it. Use the fourth to revise the example and compare it with a fresh vacancy.

If you need more structured practice, the [SkillsFuture Career Transition Programme](https://www.myskillsfuture.gov.sg/content/portal/en/career-resources/career-resources/education-career-personal-development/skillsfuture-career-transition-programme.html) offers part-time and full-time options for mid-career learners. Check the actual timetable and course requirements against the hours you managed to protect.
`,
 example: {
  name: 'Priya',
  background: 'Priya supervises a shop and wants to move into business analysis. She regularly speaks to cashiers about delayed returns, but a manager decides the policy.',
  skills: [
   { name: 'Communication', status: 'match', evidence: 'Asked cashiers to walk through delayed returns and summarised the issue for her manager.' },
   { name: 'Requirements gathering', status: 'partial', evidence: 'Collected examples of delays. She has yet to confirm which exceptions staff need the system to handle.' },
   { name: 'Testing', status: 'gap', evidence: 'Her CV gives no example of turning a policy into cases with an expected result.' },
  ],
  week: [
   { day: 'Monday', minutes: 30, task: 'Describe one delay', instruction: 'Invent a return and list who handles it at each step. Mark the point where the cashier has to wait.' },
   { day: 'Thursday', minutes: 30, task: 'Clarify the rule', instruction: 'Write one question about the approval threshold and one about exceptions. Record the assumptions.' },
   { day: 'Sunday', minutes: 45, task: 'Test the boundary', instruction: 'Write three examples with expected results. Ask a friend to apply the rule without help and compare answers.' },
  ],
 },
 exercise: {
  title: 'Does a S$50 refund need approval?',
  question: 'A fictional shop says “Refunds above S$50 require a manager.” Write the expected outcome for S$49.99, S$50 and S$50.01. What would you ask the manager?',
  answer: `Only **S$50.01** requires approval under this wording. “Above” excludes the exact threshold. Ask whether the policy owner intended to include S$50, and whether the limit applies to each item or the total refund.

Keep the first draft, the questions and the revised rule together. That gives you a short portfolio example of how you found and resolved ambiguity.`,
 },
 invitation: 'Compare your experience with a new role and build a study plan around your working week.',
};
