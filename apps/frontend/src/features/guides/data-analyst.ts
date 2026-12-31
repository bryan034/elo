import type { Guide } from './types';

export const dataAnalyst: Guide = {
 section: 'careers',
 slug: 'data-analyst-singapore',
 title: 'Data analyst skills for a first job in Singapore',
 description: 'See how a polytechnic graduate can build on Excel experience, practise SQL joins and explain a sales trend in a junior data analyst interview.',
 brief: 'Combine sales and customer records, then explain the monthly change to the retail team.',
 introduction: `
## What does an entry-level role ask for?

Start with the report you would have to deliver. For the retail brief above, you need to combine two tables, check whether the numbers still add up and explain a change in plain English. In an interview, walk through the checks you made before showing the chart.

The National Youth Council’s [data analyst profile](https://discover.nyc.gov.sg/toolkit/careers/data-analyst) lists Excel, SQL and presenting findings. It describes a relevant degree as preferred. Check the qualifications in each vacancy. If you have a diploma, look for roles that accept it and show what you did during an internship or final-year project.

For a local portfolio piece, download [SingStat’s monthly Retail Sales Index](https://data.gov.sg/datasets/d_2aa8f9b2f1a607e67ee9da9e977ab20c/view). Pick one category and plot six months. Label the vertical axis **index points**. The values in this series are relative to the 2025 base of 100, so a rise from 100 to 105 would mean 5% growth in the index. It would tell you nothing about an individual shop’s dollar sales.
`,
 example: {
  name: 'Mei',
  background: 'Mei is a polytechnic graduate applying for a junior data analyst role. The job asks her to combine sales records and explain what changed.',
  skills: [
   { name: 'Excel', status: 'match', evidence: 'Built a monthly sales report using pivot tables during her internship.' },
   { name: 'SQL', status: 'partial', evidence: 'Filtered one table in a school project. The role also needs joins across tables.' },
   { name: 'Data visualisation', status: 'gap', evidence: 'Her CV has no example of presenting a trend to a team.' },
  ],
  week: [
   { day: 'Monday', minutes: 25, task: 'Match each sale to a customer', instruction: 'Use a customer ID to join two sample tables in SQL.' },
   { day: 'Wednesday', minutes: 25, task: 'Check the totals', instruction: 'Compare monthly sales with the Excel report. Look for missing or duplicated rows.' },
   { day: 'Saturday', minutes: 30, task: 'Explain one trend', instruction: 'Chart the monthly totals and write two sentences about the biggest change.' },
  ],
 },
 exercise: {
  title: 'Why did a S$100 month become S$140?',
  question: `In a practice dataset, customer A spent S$40 and customer B spent S$60. The customer table lists A twice and B once. Mei joins the sales to customers by ID. What should she check before showing the chart?`,
  answer: `The S$40 sale matched both rows for A. The result has **three rows for two sales**. Group the customer table by ID and count the rows for each ID. Then check why A has two records.

If the rows are versions of a profile, choose the record valid on the sale date. Check that each sale ID now appears once and that the total is S$100. Explain this check alongside the chart so an interviewer can follow the result.`,
 },
 invitation: 'Compare your CV with a data analyst vacancy and plan your first week of practice.',
};
