import { test, expect, type Page } from '@playwright/test';
import { review, roadmap, workspace } from '../fixtures/roadmap-workspace';
import type { Session, WeekSummary, PlanOverview } from '../../src/features/roadmap/types';
import { addDays } from '../../src/features/roadmap/roadmap-calendar';

const OUT = process.env.SWEEP_OUT ?? 'test-results/screenshots';
const WIDTHS = (process.env.SWEEP_WIDTHS ?? '320,375,390,430,600,768,820,900,1024,1180,1280,1440,1920').split(',').map(Number);
const PAGES = (process.env.SWEEP_PAGES ?? 'day,week,month,week-overview,progress,backlog,overview,calendar,settings,pip').split(',');

const titles = ['Write a tested routing endpoint for the orders service', 'Read: choosing a chart type for survey data', 'Practise window functions', 'Mock interview: system design for a backend developer role', 'Fix date formats in the survey file', 'Review pull request'];
const sessions: Session[] = [];
['2030-01-07', '2030-01-08', '2030-01-09', '2030-01-10', '2030-01-11', '2030-01-12', '2030-01-13'].forEach((date, d) => titles.forEach((title, i) => {
 if ((d + i) % 3 === 2 && d !== 2) return;
 sessions.push({ id: `s${d}${i}`, task_id: `t${d}${i}`, title, instructions: 'Do the thing.', description: 'Start with the sample API project and work through each route.', steps: [{ text: 'Assert the response status is 200.', minutes: 30 }], completion_criterion: 'The test passes and you can explain each assertion in your own words.', date, start_time: i < 4 ? `${String(8 + i * 2).padStart(2, '0')}:00` : null, duration_minutes: [30, 45, 60, 90, 25, 120][i], status: d < 2 ? 'completed' : 'scheduled', missed: false, origin: 'generated', milestone_key: 'm1', category: 'practice', skills: [{ name: 'Python', canonical_skill_id: 'python' } as never], skill_gains: [{ name: 'Python', canonical_skill_id: 'python', points: 0.2, level: 3, projected_level: 3.2 }] } as Session);
}));

const summary: WeekSummary = {
 block_id: 'block-1', week_start: '2030-01-07', start_date: '2030-01-07', end_date: '2030-01-13',
 focus: 'Turn raw survey data into a clean dataset you can query.',
 skills: ['SQL', 'Data cleaning', 'Dashboard design', 'Case interviews', 'Statistics'],
 planned_minutes: 725, budget_minutes: 750, tasks_total: 14, study_days: 6, rest_days: 1,
 last_week: { tasks_completed_rate: { value: 0.86, previous: 0.77 }, minutes_completed: { value: 580, previous: 517 }, skill_points: { value: 1.2, previous: 0.8 }, rescheduled_rate: { value: 0.14, previous: 0.2 } },
 skills_projection: [
  { name: 'SQL', canonical_skill_id: 'sql', gap_id: 'g1', level: 5, gain: 0.8, target: 7, sub_skills: [{ name: 'Joins', canonical_skill_id: 'joins', level: 5, gain: 0.4, target: 7 }, { name: 'Window functions', canonical_skill_id: 'window', level: 4, gain: 0.3, target: 7 }] },
  { name: 'Data cleaning', canonical_skill_id: 'cleaning', gap_id: 'g2', level: 4, gain: 0.5, target: 6, sub_skills: [] },
 ],
 priorities: [{ name: 'SQL', kind: 'job_skill', priority: 1, new_minutes: 190, carried_minutes: 60 }, { name: 'Case interviews', kind: 'interview_preparation', priority: 3, new_minutes: 90, carried_minutes: 0 }],
 carried: { minutes: 220, tasks: [{ task_id: 't2', title: 'Write a LEFT JOIN query on orders' }, { task_id: 't1', title: 'Fix date formats in the survey file' }, { task_id: 't3', title: 'Read: choosing a chart type' }] },
 added: { tasks: 10, minutes: 505, categories: [{ category: 'practice', tasks: 5 }, { category: 'learn', tasks: 2 }, { category: 'project', tasks: 2 }, { category: 'review', tasks: 1 }, { category: 'other', tasks: 0 }] },
 daily_limit_minutes: 150,
 days: [90, 60, 60, 150, 105, 40, 0].map((n, i) => ({ date: addDays('2030-01-07', i), new_minutes: n, carried_minutes: i * 10 })),
 trackers: { longest_session_minutes: { value: 90, previous: 75 }, days_over_limit: { value: 1, previous: 2 }, new_tasks: { value: 10, previous: 12 } },
 history: [{ week_start: '2029-12-24', tasks: 14, completed: 0.62, rescheduled: 0.27, not_done: 0.11, to_do: 0, current: false }, { week_start: '2029-12-31', tasks: 12, completed: 0.86, rescheduled: 0.14, not_done: 0, to_do: 0, current: false }, { week_start: '2030-01-07', tasks: 14, completed: 0.31, rescheduled: 0, not_done: 0, to_do: 0.69, current: true }],
} as WeekSummary;

const sub = (name: string, c = {}) => ({ name, canonical_skill_id: null, importance: 'important', weight: 0.4, baseline: 1, target: 4, projected: 2, coverage: 0.5, needed_minutes: 120, status: 'at_risk', ...c });
const week = (start: string, c = {}) => ({ week_start: start, start_date: start, end_date: addDays(start, 6), objective: `Build a Python API with tested routes and clear errors ${start}`, expected_outcome: `You can walk someone through a small API ${start}`, topic: `Topic ${start.slice(5)}`, minutes: 120, planned: false, status: 'projected', milestone_key: 'm1', milestone_name: 'Build a Python API', gap_names: ['Python'], covers: [], locked: false, tasks_total: 0, tasks_completed: 0, ...c });
const expectation = (name: string, c = {}) => ({ gap_id: name.toLowerCase(), name, priority: 1, baseline: 2, projected: 4, target: 4, baseline_summary: 'You have used it on one small project.', target_summary: 'Comfortable building and testing services on your own.', coverage: 1, closes: true, needed_minutes: 600, beyond_minutes: 0, planned_minutes: 600, status: 'on_track', kind: 'job_skill', importance: null, sub_skills: [sub('Routing'), sub('Testing', { status: 'on_track' })], ...c });
const overview = {
 target_date: '2030-02-06', summary: 'Build Python depth first, then SQL.', achievable_by_target: ['A basic API'], beyond_deadline: [], readiness: 0.72, interview_date: null,
 milestones: [{ key: 'm1', name: 'Build a Python API with tested routes', start_date: '2030-01-07', target_date: '2030-01-27', outcome: 'Demonstrate a small API', gap_names: ['Python'], estimated_minutes: 600, status: 'upcoming', tasks_total: 4, tasks_completed: 1 }],
 expectations: [expectation('Python'), expectation('SQL', { priority: 2, status: 'at_risk', closes: false, coverage: 0.63 }), expectation('Mock interviews', { priority: 3, kind: 'interview_preparation', baseline: null, projected: null, target: null }), expectation('JavaScript', { priority: 4, status: 'behind', closes: false, coverage: 0.41 })],
 syllabus: [{ gap_id: 'python', name: 'Python', kind: 'job_skill', first_week: 0, last_week: 1, status: 'on_track' }, { gap_id: 'sql', name: 'SQL', kind: 'job_skill', first_week: 1, last_week: 2, status: 'at_risk' }, { gap_id: 'mock', name: 'Mock interviews', kind: 'interview_preparation', first_week: 2, last_week: 2, status: 'on_track' }],
 time: { budget_minutes_per_week: 1470, budget_minutes_per_day: 210, recommended_minutes_per_day: 290, needed_minutes: 600, available_minutes: 480, blocked_minutes: 0, shortfall_minutes: 120, extra_minutes_per_week: 560, recommended_minutes_per_week: 2030, short_gap_names: ['SQL'], recommendation: null },
 weeks: [week('2030-01-07', { planned: true, status: 'planned', minutes: 90, tasks_total: 2, tasks_completed: 1 }), week('2030-01-14'), week('2030-01-21', { minutes: 0 })],
} as unknown as PlanOverview;

async function setup(page: Page, width: number) {
 await page.setViewportSize({ width, height: width < 600 ? 800 : 900 });
 await page.clock.setFixedTime(new Date('2030-01-09T09:15:00Z'));
 await page.addInitScript(() => { localStorage.setItem('elo.access-epoch', '1'); sessionStorage.setItem('elo.session', JSON.stringify({ marker: 'synthetic-session', epoch: '1' })); });
 await page.route('**/api/v1/profile**', route => { const url = new URL(route.request().url()).pathname;
  return route.fulfill({ json: url.endsWith('/auth-config') ? { mode: 'email', google_enabled: false } : url.endsWith('/auth/session') ? { id: 'synthetic-owner', name: 'Synthetic User', email_verified: true, provider: 'email', account_type: process.env.ACCOUNT ?? 'premium' } : { version: 1, onboarding_complete: true, occupational_status: 'employed', education: {} } }); });
 const plan = roadmap();
 const state = workspace();
 state.planner = { ...state.planner, active: plan, active_review: review(plan), active_sessions: sessions, week_summary: summary, overview, week_planning: { action: 'plan_next', week_start: '2030-01-14', available: true, plan_day: '2030-01-13', week_done: false, unfinished_count: 2, unfinished: [{ task_id: 'a', title: 'Write the tests', minutes: 45 }], focus: 'Testing error cases' } } as never;
 await page.route('**/api/v1/roadmaps/**', route => route.fulfill({ json: state }));
 await page.route('**/api/v1/roadmaps/calendars**', route => route.fulfill({ json: { available: ['google', 'apple'], connections: [{ provider: 'google', calendars: [{ id: 'w', name: 'Work calendar with a long name' }, { id: 'f', name: 'Family' }], destination: 'elo', synced_at: '2030-01-09T02:00:00Z', error: null }], busy: [{ date: '2030-01-09', start_time: '10:00', end_time: '11:30', title: 'Busy' }], workspace_version: 1 } }));
}

const urls: Record<string, string> = {
 day: '/roadmap?view=day&date=2030-01-09', week: '/roadmap?view=week&date=2030-01-09', month: '/roadmap?view=month&date=2030-01-09',
 'week-overview': '/roadmap?view=week-overview', progress: '/roadmap?view=progress', backlog: '/roadmap?view=backlog', overview: '/roadmap?view=overview',
 checkin: '/roadmap?view=day&date=2030-01-09', task: '/roadmap?view=day&date=2030-01-09', calendar: '/calendar', settings: '/roadmap?view=day&date=2030-01-09', pip: '/roadmap?view=week&date=2030-01-09',
};

for (const width of WIDTHS) for (const name of PAGES) {
 test(`${name} @${width}`, async ({ page }) => {
  await setup(page, width);
  await page.goto(urls[name]);
  await expect(page.locator(name === 'calendar' ? '.cal-layout' : '.rv-tabs')).toBeVisible();
  if (name === 'pip') { await page.getByRole('button', { name: 'Open Pip' }).click(); await page.waitForTimeout(700); }
  if (name === 'checkin') { await page.getByRole('button', { name: 'Plan next week' }).first().click(); await page.waitForTimeout(500); }
  if (name === 'task') { await page.getByRole('button', { name: titles[0], exact: true }).first().click(); await page.waitForTimeout(600); }
  if (name === 'settings') { await page.getByRole('button', { name: /^Plan settings/ }).click(); await page.waitForTimeout(500); }
  const over = await page.evaluate(() => { const w = innerWidth; return { sw: document.documentElement.scrollWidth, w, offenders: [...document.querySelectorAll('main *')].filter(e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.right > w + 1 && getComputedStyle(e).position !== 'fixed'; }).slice(0, 6).map(e => `${e.tagName}.${(e as HTMLElement).className}`.slice(0, 80)) }; });
  await page.screenshot({ path: `${OUT}/${name}-${width}.png`, fullPage: name !== 'checkin' && name !== 'task' });
  console.log(`OVERFLOW ${name}@${width} sw=${over.sw} ${over.offenders.join(' | ')}`);
  expect(over.sw).toBeLessThanOrEqual(width);
 });
}
