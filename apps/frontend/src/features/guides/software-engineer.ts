import type { Guide } from './types';

export const softwareEngineer: Guide = {
 section: 'careers',
 slug: 'software-engineer-singapore',
 title: 'Junior software engineer interviews in Singapore',
 description: 'Prepare for coding and project interviews with a booking app example. Reproduce a bug, write a regression test and explain the fix to another engineer.',
 brief: 'Fix a booking conflict, add a test and talk a teammate through your change.',
 introduction: `
## Which project should you bring?

Pick a piece of code you can explain from the first user complaint to the final test. A small feature from a school project works if you can separate your contribution from the team’s work. Bring a sample you have permission to share.

Singapore’s Open Government Products (OGP) describes [what it looks for in software engineers](https://www.open.gov.sg/careers/what-we-do/software-engineer/), including fluency in one language, debugging and the ability to explain code. Its [hiring guide](https://www.open.gov.sg/careers/hiring/) says most roles involve three or four rounds and may include practical work. Other teams can use different formats, so check your invitation.

**For a coding round**, work through one small input aloud and agree on the expected output before coding. **For a project discussion**, bring a failing example, show the change that fixed it and name one case your fix still leaves open.
`,
 example: {
  name: 'Arun',
  background: 'Arun built the booking form for a university club’s equipment desk. Two members could reserve the same camera at overlapping times.',
  skills: [
   { name: 'JavaScript', status: 'match', evidence: 'Wrote the form logic that checks start and end times before a booking goes through.' },
   { name: 'Debugging', status: 'partial', evidence: 'Reproduced the clash by hand. He has yet to identify which comparison lets it through.' },
   { name: 'Unit testing', status: 'gap', evidence: 'His project shows a working demo, with no automated check for conflicting bookings.' },
  ],
  week: [
   { day: 'Tuesday', minutes: 25, task: 'Draw the bookings', instruction: 'Sketch two time ranges on paper. Mark one clash and one valid handover.' },
   { day: 'Thursday', minutes: 30, task: 'Catch the failure in a test', instruction: 'Write a test for a booking inside an existing one. Watch it fail before changing the comparison.' },
   { day: 'Sunday', minutes: 30, task: 'Walk through the fix', instruction: 'Run the tests again. Record a two-minute explanation of the rule and one limitation.' },
  ],
 },
 exercise: {
  title: 'Can the next booking start at 11 am?',
  question: `A camera is booked from 10 to 11 am. The club allows an immediate handover. Should the form accept a booking from 11 am to noon? What about 10.15 to 10.45 am?`,
  answer: `**Accept the first and reject the second.** The first starts exactly when the camera becomes available. The second sits entirely inside the existing booking.

For two valid time ranges on the same camera, a clash occurs when each booking starts before the other one ends. Test an exact handover, a booking inside another and the same times on a different camera. A form check alone still leaves a risk if two people submit at the same time.`,
 },
 invitation: 'Turn a junior engineering job description into a practice plan for your next interview.',
};
