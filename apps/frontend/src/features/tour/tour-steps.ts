export type TourStepId = 'intro' | 'goal' | 'skills' | 'evaluation' | 'roadmap' | 'home' | 'pip';

export type TourStep = {
 id: TourStepId;
 route: string;
 anchors: string[];
 emptyWhen?: string;
 pose: string;
 title: string;
 body: string;
 next: string;
 example?: 'skill' | 'session';
};

export const tourSteps: TourStep[] = [
 {
  id: 'intro',
  route: '/dashboard', anchors: [], pose: 'wave', title: 'Hi, I’m Pip.', next: 'Show me around',
  body: 'elo helps you get job-ready in Singapore. Pick a career goal, see how your skills compare, then follow a weekly study plan built around your time. Let me show you how it fits together.',
 },
 {
  id: 'goal',
  route: '/career-goal', anchors: ['[data-tour="career-goal"]'], pose: 'point', title: 'Pick a direction.', next: 'Next',
  body: 'Got a job listing? Bring it here and I’ll pull out what the role asks for. Still exploring? Tell me what you enjoy and we’ll find a direction together.',
 },
 {
  id: 'skills',
  route: '/cv', anchors: ['[data-tour="skills-profile"]'], pose: 'working', title: 'Show me what you can do.', next: 'Next',
  body: 'Upload a CV and we’ll review what you’ve done. No CV? Tell me about a project, a class or some work you’ve done.',
 },
 {
  id: 'evaluation',
  route: '/career-goal', anchors: ['[data-tour="skills-needed"]'], emptyWhen: '[data-tour="career-goal"]', pose: 'thinking', title: 'See where you stand.', next: 'Next', example: 'skill',
  body: 'Once your goal and skills are ready, I’ll compare them. Each skill shows your level, the target for the role and the evidence behind it.',
 },
 {
  id: 'roadmap',
  route: '/roadmap', anchors: ['[data-tour="roadmap-settings"]', '[data-tour="roadmap-start"]'], pose: 'point', title: 'Make a plan that fits your week.', next: 'Next', example: 'session',
  body: 'Tell me when you’re aiming to be ready and how much time you can spend. I’ll use your gaps to decide what to work on first.',
 },
 {
  id: 'home',
  route: '/dashboard', anchors: ['[data-tour="home-next"]', '[data-tour="home-today"]'], pose: 'gentle-wave', title: 'Pick up where you left off.', next: 'Next',
  body: 'Home shows your next setup step. Once your plan is in place, you’ll see what to work on today.',
 },
 {
  id: 'pip',
  route: '/dashboard', anchors: ['[data-tour="pip-chats"]', '[data-tour="more"]'], pose: 'thumbs-up', title: 'Find me when you need me.', next: 'Finish tour',
  body: 'Tap me on any page to ask what you can do there. Open Pip chats in the sidebar to return to a conversation. On your phone, it’s under More.',
 },
];
