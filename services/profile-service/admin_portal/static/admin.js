'use strict';
const $ = selector => document.querySelector(selector);
const number = value => value === 0 ? 'None' : value.toLocaleString('en-SG');
const percent = (part, total) => {
  if (!total) return '—';
  if (!part) return 'None';
  const share = part / total * 100;
  return share < 1 ? '<1%' : number(Math.round(share * 10) / 10) + '%';
};
function duration(value) {
  if (!value) return 'None';
  const seconds = Math.round(value);
  if (!seconds) return '<1s';
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map((unit, i) => unit ? unit + ['h', 'm', 's'][i] : '').filter(Boolean).join(' ');
}
const singapore = { timeZone: 'Asia/Singapore' };
const fullDate = value => new Date(value).toLocaleDateString('en-GB', { ...singapore, day: 'numeric', month: 'short', year: 'numeric' });
const shortDate = value => new Date(value).toLocaleDateString('en-GB', { ...singapore, day: 'numeric', month: 'short' });
const timestamp = value => fullDate(value) + ', ' + new Date(value).toLocaleTimeString('en-US', { ...singapore, timeStyle: 'short' });
const today = () => new Date().toLocaleDateString('sv-SE', singapore);
const addDays = count => new Date(Date.parse(today()) + count * 86400000).toISOString().slice(0, 10);
const names = { dashboard: 'Home', cv: 'Skills Profile', 'career-goal': 'Career goal', 'chats-socials': 'Network' };
const titles = { activity: 'Activity', premium: 'Accounts & Premium', overview: 'Overview', requests: 'Premium requests', users: 'User records', team: 'Team access' };
const guidance = {
  activity: 'Verified accounts sharing workspace analytics. Dates use Singapore time. Account views are logged.',
  premium: 'Search existing accounts by name or email. For someone who hasn’t signed up, use Premium by email.',
  requests: 'Review waitlist forms matched to a verified elo email. Only eligible requests can receive Premium here.',
  users: 'Open a profile to view saved records. Searches and record views are logged.',
  team: 'Invite a teammate with their verified elo email. They have 30 minutes to set up admin access.',
};
let tab = 'overview';
let offset = 0;
let search = '';
let revision = 0;

function node(tag, text, className) {
  const item = document.createElement(tag);
  if (text !== undefined) item.textContent = text;
  if (className) item.className = className;
  return item;
}

function group(className, ...children) {
  const item = node('div', undefined, className);
  item.append(...children);
  return item;
}

function button(label, action, primary = false) {
  const item = node('button', label, primary ? 'primary' : '');
  item.onclick = action;
  return item;
}

function notify(message = '', error = false) {
  $('#notice').textContent = message;
  $('#notice').classList.toggle('error', error);
}

function signedOut() {
  revision++;
  $('dialog').close();
  $('#content').replaceChildren();
  $('#lookup').reset();
  $('#email-list').replaceChildren();
  $('#rules-list').replaceChildren();
  $('#directory').reset();
  $('#email-grant').reset();
  $('#domain').reset();
  $('#search').reset();
  selected = null;
  search = '';
  for (const selector of ['#workspace', 'nav', '#logout']) $(selector).hidden = true;
  $('#login').hidden = false;
}

async function api(path, data) {
  const response = await fetch('api/' + path, data ? {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
  } : {});
  if (response.status === 404) {
    revision++;
    document.body.hidden = true;
    location.replace('/');
    throw new Error('Admin access ended.');
  }
  if (response.status === 403 && path.startsWith('premium')) {
    $('dialog').close();
    $('[data-tab=premium]').hidden = true;
    show('overview');
    throw new Error('Only the owner can manage Premium access.');
  }
  if (response.status === 403 && ['users', 'records'].includes(path)) {
    if ($('[data-tab=users]').hidden) return;
    $('[data-tab=activity]').hidden = $('[data-tab=users]').hidden = true;
    show('overview');
    notify('User record permission required.', true);
    return;
  }
  if (response.status === 401 && path !== 'login') {
    if (path === 'me' && $('#workspace').hidden) return null;
    signedOut();
    location.replace(location.pathname);
    throw new Error('Sign in to continue.');
  }
  if (response.status === 403 && (path === 'grant' || path.startsWith('requests?'))) {
    $('dialog').close();
    $('[data-tab=requests]').hidden = true;
    show('overview');
    throw new Error('Premium permission required. Contact the owner or reload to check your access.');
  }
  if (!response.ok) {
    const result = await response.json().catch(() => ({}));
    throw new Error(result.detail || 'Unable to load data. Try again.');
  }
  return response.json();
}

function handle(form, action) {
  $(form).onsubmit = async event => {
    event.preventDefault();
    const submit = event.submitter;
    if (submit) submit.disabled = true;
    notify();
    try { await action(); }
    catch (error) {
      if ($('dialog').open) $('dialog [role=alert]').textContent = error.message;
      else notify(error.message, true);
    } finally { if (submit) submit.disabled = false; }
  };
}

function metric(title, value, hint) {
  return group('metric', node('span', title), node('b', value), node('small', hint));
}

function line(title, value) {
  return group('row line', node('span', title), node('strong', typeof value === 'number' ? number(value) : value));
}

function activity(m, end = m.daily.length) {
  if (!m.daily.length) return group('panel activity', node('h2', 'Daily activity'),
    node('p', 'Activity for these dates has expired. Daily totals are kept for 37 days.'));
  const days = m.daily.slice(Math.max(0, end - 30), end);
  const panel = group('panel activity', group('row', node('h2', 'Daily activity'),
    node('span', 'Regular in the final 7 days · ' + number(m.regular))));
  if (!m.active) {
    panel.append(node('p', 'No activity recorded in this period.', 'empty'));
    return panel;
  }
  const chart = group('chart');
  const high = Math.max(1, ...m.daily.map(day => day.active));
  const readout = group('legend');
  const activeCount = node('span');
  const regularCount = node('span');
  const current = node('strong');
  readout.append(current, activeCount, regularCount);
  let selectedDay, selectedDate;
  const drill = button('View active accounts', () => show('activity', selectedDate));
  days.forEach(({ day, active, regular }, index) => {
    const bar = group('bar');
    const segment = node('i');
    bar.style.height = active / high * 100 + '%';
    segment.style.height = regular / (active || 1) * 100 + '%';
    bar.append(segment);
    const date = shortDate(day);
    const column = button('', selectDay);
    function selectDay() {
      selectedDay?.removeAttribute('aria-pressed');
      selectedDay = column;
      selectedDate = day;
      column.setAttribute('aria-pressed', 'true');
      current.textContent = m.daily.length > 30 ? fullDate(day) : date;
      drill.hidden = day < addDays(-29);
      activeCount.textContent = active ? number(active) + ' active' : 'None active';
      regularCount.textContent = regular ? number(regular) + ' regular' : 'None regular';
    }
    column.className = 'column';
    column.setAttribute('aria-label', date + ', active accounts ' + number(active) + ', regular ' + number(regular));
    column.onfocus = column.onpointerenter = selectDay;
    column.onkeydown = event => {
      if (event.key === 'ArrowLeft') column.previousElementSibling?.focus();
      if (event.key === 'ArrowRight') column.nextElementSibling?.focus();
    };
    if (days.length <= 7 && active) bar.append(node('b', number(active)));
    column.append(bar);
    const tick = Math.round(index * 6 / Math.max(1, days.length - 1));
    if (index === Math.round(tick * (days.length - 1) / 6)) {
      column.append(node('small', date, tick % 2 ? 'minor' : ''));
    }
    chart.append(column);
    if (index === days.length - 1) selectDay();
  });
  if (!$('[data-tab=activity]').hidden) {
    panel.append(drill);
  }
  if (m.daily.length > 30) {
    const controls = group('row');
    if (end > 30) controls.append(button('Earlier days', () => panel.replaceWith(activity(m, end - 30))));
    if (end < m.daily.length) controls.append(button('Later days', () => panel.replaceWith(activity(m, end + 30))));
    panel.append(controls);
  }
  panel.append(readout, chart,
    node('p', 'Regular accounts are part of the daily total. They visited on at least 3 of the past 7 days.'));
  return panel;
}

function pages(m) {
  const panel = group('panel', node('h2', 'Workspace usage'),
    node('p', 'Share of active accounts that visited each section and average visible time per visitor.'));
  if (!m.pages.length) {
    panel.append(node('p', m.daily.length ? 'No page activity recorded for this period.' : 'Page activity for these dates has expired.', 'empty'));
    return panel;
  }
  const table = node('table');
  table.createTHead().insertRow().append(...['Section', 'Accounts', 'Reach', 'Avg. time'].map(title => node('th', title)));
  const body = table.createTBody();
  for (const entry of m.pages.toSorted((a, b) => b.users - a.users)) {
    const row = body.insertRow();
    row.insertCell().textContent = names[entry.page] || entry.page[0].toUpperCase() + entry.page.slice(1);
    row.insertCell().textContent = number(entry.users);
    const progress = node('progress');
    progress.setAttribute('aria-hidden', 'true');
    progress.max = m.active || 1;
    progress.value = entry.users;
    row.insertCell().append(progress, percent(entry.users, m.active));
    row.insertCell().textContent = duration(entry.seconds / entry.users);
  }
  panel.append(table);
  return panel;
}

function plans(m) {
  const panel = group('panel plans', node('h2', 'Plans today'),
    group('total', node('b', number(m.accounts)), node('span', 'verified accounts')));
  const split = group('split');
  const counts = [
    ['Free', m.accounts - m.premium],
    ['Premium subscription', m.subscriptions],
    ['Other Premium access', m.premium - m.subscriptions],
  ];
  for (const [, count] of counts) {
    const bar = node('i');
    bar.style.flexGrow = count;
    split.append(bar);
  }
  if (m.accounts) panel.append(split);
  for (const [name, count] of counts) panel.append(line(name, count));
  if (m.premium) panel.append(node('p', 'Total Premium · ' + number(m.premium) + ' (' + percent(m.premium, m.accounts) + ')'));
  if (!$('[data-tab=premium]').hidden) {
    panel.append(button('Find an account or grant Premium', () => {
      show('premium');
      $('#directory input').focus();
    }));
  }
  return panel;
}

function performancePanel(traffic) {
  const panel = group('panel', node('h2', 'App performance'));
  if (!traffic) {
    panel.append(node('p', 'Browser timings unavailable. Connect Umami under Website traffic to load timings and browser errors.'));
    return panel;
  }
  const timing = traffic.performance;
  if (timing?.count) {
    const time = ({ p75 }) => {
      if (!p75) return '—';
      if (p75 < 1) return '<1 ms';
      return p75 < 1000 ? number(Math.round(p75)) + ' ms' : number(Math.round(p75 / 10) / 100) + ' s';
    };
    panel.append(node('p', 'For each measure, 75% of recorded times were this fast or faster.'),
      line('Main content appears (LCP)', time(timing.lcp)),
      line('Interaction response (INP)', time(timing.inp)),
      line('First byte received (TTFB)', time(timing.ttfb)),
      node('p', 'Browser samples · ' + number(timing.count)));
    if (!timing.lcp.p75 || !timing.inp.p75 || !timing.ttfb.p75) panel.append(node('p', 'A dash means no timing was reported.'));
  } else {
    panel.append(node('p', timing ? 'No browser timings recorded for this period.' : 'Browser timings unavailable.'));
  }
  if (traffic?.errors) {
    panel.append(line('Browser errors', traffic.errors.occurrences), line('Visits with errors', traffic.errors.visits));
  } else panel.append(node('p', 'Browser error report unavailable.'));
  return panel;
}

function overview({ metrics: m, traffic: u, umami_status }) {
  const first = m.start || m.daily[0].day;
  const last = m.daily.at(-1);
  const end = last?.day || period.end;
  const usage = value => last ? number(value) : '—';
  const all = m.previous_signups === null;
  const historical = end !== today();
  const format = period.days === 'custom' || all ? fullDate : shortDate;
  $('#fresh').textContent = format(first) + ' – ' + format(end) + ' · Through ' + timestamp(m.end) + ' SGT · Refreshes every 5 minutes';
  const seconds = m.pages.reduce((sum, row) => sum + row.seconds, 0);
  const stats = group('panel metrics',
    metric('New accounts', number(m.signups), all ? 'All time' : m.previous_signups ? number(m.previous_signups) + ' in prior period' : 'None in prior period'),
    metric('Active accounts', usage(m.active), last ? number(last.active) + (historical ? ' active on ' + shortDate(end) : ' active today') : 'Outside retention period'),
    metric('Repeat visitors', last ? percent(m.repeat_users, m.active) : '—', m.repeat_users ? number(m.repeat_users) + ' active on 2+ days' : 'Active on 2+ days'),
    metric('Avg. visible time', m.active ? duration(seconds / m.active) : '—', 'Per active account'));
  const coverage = node('p', 'Usage covers the last 37 days for accounts sharing analytics. ' + (m.first_day
    ? 'Recorded activity starts on ' + fullDate(m.first_day) + '.' : 'No activity recorded yet.'));
  const interest = group('panel', node('h2', 'Purchase interest'),
    node('p', 'Link clicks show interest. They don’t confirm a form submission or a payment.'),
    line('Accounts opening the Premium waitlist', m.waitlist_clickers),
    line('Accounts opening Buy a week', usage(m.clickers)),
    line('Buy a week clicks', usage(m.clicks)), line('Week purchase attempts', m.week_interest));
  const traffic = group('panel', node('h2', 'Website traffic'));
  if (u) traffic.append(node('p', 'Umami reports retained traffic separately from signed-in accounts.'),
    line('Anonymous visitors', u.visitors), line('Visits', u.visits), line('Page views', u.pageviews),
    line('Bounces', u.bounces), line('Bounce rate', percent(u.bounces, u.visits)));
  else {
    const issues = {
      website: 'Set a valid Umami website ID in the deployment settings.',
      credentials: 'In self-hosted Umami, open Settings → API keys as a viewer. Set UMAMI_REPORT_API_KEY or a reporting login, then recreate the admin portal.',
      login: 'Umami rejected the reporting login. Check the username and password.',
      two_factor: 'This Umami login requires two-factor authentication. Use a read-only API key for reporting.',
      access: 'Check the API key, website ID and the reporting user’s access to the website’s team.',
      unavailable: 'The portal couldn’t reach Umami. Check that the analytics service is running.',
      invalid_report: 'Umami returned an unexpected report. Check the installed version.',
    };
    traffic.append(node('p', issues[umami_status] || 'Umami unavailable. Check reporting access and refresh.', 'empty'),
      button('Retry Umami', refresh));
  }
  return [stats, group('layout', activity(m), plans(m)),
    group('layout', group('stack', pages(m), performancePanel(u)), group('stack', interest, traffic)),
    group('notes', coverage, node('p', 'New accounts include verified accounts created during the period. Plan totals reflect current accounts.'))];
}

function confirmation(email, title, explanation, label, action, grant = false) {
  $('#recipient').textContent = email;
  $('#confirm-title').textContent = title;
  $('#explain').textContent = explanation;
  const permanent = $('#permanent input');
  permanent.checked = false;
  $('#permanent').hidden = $('#length').hidden = $('#dated').hidden = !grant;
  const date = $('#dated input');
  permanent.onchange = () => {
    date.disabled = $('#length').hidden = $('#dated').hidden = permanent.checked;
    $('#explain').textContent = permanent.checked
      ? 'Premium starts immediately and continues until revoked. There is no charge.' : explanation;
  };
  date.disabled = !grant;
  date.min = today();
  date.max = addDays(364);
  date.value = addDays(29);
  const presets = document.querySelectorAll('#length button');
  for (const preset of presets) {
    preset.onclick = () => {
      date.value = addDays(Number(preset.value) - 1);
      date.oninput();
    };
  }
  date.oninput = () => {
    for (const preset of presets) preset.setAttribute('aria-pressed', date.value === addDays(Number(preset.value) - 1));
    $('#end-date').textContent = date.validity.valid && date.value ? fullDate(date.value) : '';
    $('#duration').textContent = date.validity.valid
      ? 'Access ends at 11:59 pm on this date.'
      : 'Choose today or a date up to ' + fullDate(date.max) + '.';
  };
  date.oninput();
  $('dialog [role=alert]').textContent = '';
  $('dialog .primary').textContent = label;
  $('dialog .primary').classList.toggle('danger', /^(Remove|Revoke|Confirm revocation|Confirm removal)/.test(label));
  handle('#confirm', async () => {
    const message = await action(permanent.checked ? null : date.value);
    $('dialog').close();
    await refresh();
    if (!$('#workspace').hidden) {
      const error = $('#notice').textContent;
      notify(error ? message + ' Refresh failed. ' + error : message, Boolean(error));
    }
  });
  $('dialog').showModal();
}

function confirmGrant(email, requestId) {
  confirmation(email, 'Grant complimentary Premium?', 'Access starts immediately. There is no charge or automatic renewal.',
    'Confirm grant', async through => {
      await api('grant', { request_id: requestId, through });
      return 'Premium granted to ' + email + (through ? ' through ' + fullDate(through) + ' SGT.' : ' · No expiry.');
    }, true);
}

function confirmRole(email, role) {
  const enable = role === 'manager';
  const label = enable ? 'Allow grants' : 'Remove permission';
  confirmation(email, enable ? 'Allow Premium grants?' : 'Remove Premium permission?',
    enable ? 'This admin can review submitted waitlist forms and grant Premium.' :
      'This admin will keep analytics access. Existing Premium grants will continue.', label, async () => {
      await api('role', { email, role });
      return enable ? 'Premium grants enabled.' : 'Premium permission removed.';
    });
}

function changePremium(target, action, data, currentGrant) {
  const details = {
    grant: ['Grant complimentary Premium?', 'Access starts now. The account won’t be charged or renewed automatically.', 'Confirm grant', 'Premium granted'],
    revoke: ['Revoke Premium?', 'This removes all complimentary Premium access, including current email and domain grants. The account and purchased weeks stay intact.', 'Confirm revocation', 'Premium revoked'],
    add_email: ['Grant Premium to this email?', 'Every account verified with this exact address gets Premium until revoked. Existing subscriptions continue billing.', 'Confirm email', 'Email added'],
    remove_email: ['Remove this email grant?', 'This ends access through this address, including for future signups. Other grants and subscriptions continue.', 'Confirm removal', 'Email grant removed'],
    add: ['Grant Premium to this domain?', 'All current and future verified accounts on this exact domain get Premium until you remove it. Subdomains are excluded. Existing subscriptions continue billing.', 'Confirm domain', 'Domain added'],
    remove: ['Remove this domain?', 'Accounts relying on this domain will lose Premium. Separate grants and subscriptions continue.', 'Confirm removal', 'Domain removed'],
  };
  const [title, explanation, label, success] = details[action];
  confirmation(target, title, explanation, label, async through => {
    const change = { action, ...data };
    if (action === 'grant') change.through = through;
    await api('premium-change', change);
    if (action === 'add_email') $('#email-grant').reset();
    if (action === 'add') $('#domain').reset();
    return success + ' · ' + target + (change.through ? ' through ' + fullDate(through) + ' SGT' : action === 'grant' ? ' · No expiry' : '');
  }, action === 'grant');
  if (currentGrant?.source === 'perpetual') {
    $('#permanent input').click();
  } else if (currentGrant?.source === 'trial') {
    const date = $('#dated input');
    date.value = currentGrant.through;
    date.oninput();
  }
}

function premium({ rows, total, domains, emails = [] }) {
  const panel = group('panel results', node('h2', total ? number(total) + (total === 1 ? ' verified account' : ' verified accounts') : 'No matching accounts.'));
  if (search || $('#directory select').value !== 'all') {
    panel.append(button('Clear filters', () => {
      $('#directory').reset();
      $('#directory').requestSubmit();
    }));
  }
  if (!rows.length) {
    const email = search.toLowerCase();
    if ($('#directory select').value === 'all' && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
      if (emails.some(rule => rule.email === email)) {
        panel.append(node('p', 'Premium is already set up for this email. Access starts after verification.', 'empty'));
      } else {
        panel.append(node('p', 'You can grant Premium before signup. Access starts after email verification.', 'empty'),
          button('Grant Premium by email', () => {
            $('#email-grant input').value = email;
            $('#email-grant').requestSubmit();
          }));
      }
    } else {
      panel.append(node('p', 'Check the spelling or use Premium by email for a future account.', 'empty'));
    }
    if ($('#directory select').value !== 'all') {
      panel.append(button('Search all plans', () => {
        $('#directory select').value = 'all';
        $('#directory').requestSubmit();
      }));
    }
  }
  for (const item of rows) {
    const free = item.source === 'free';
    const source = { subscription: 'Subscription', manual: 'Manual grant', perpetual: 'Complimentary · No expiry', invitation: 'Invitation',
      email: 'Email grant', domain: 'Email domain', trial: item.through && 'Through ' + fullDate(item.through) + ' SGT' }[item.source];
    const profile = button(item.name || item.email, () => openProfile(item));
    profile.className = 'profile-link';
    const details = group('identity', profile);
    if (item.name) details.append(node('small', item.email));
    if (item.created_at) details.append(node('small', 'Joined ' + timestamp(item.created_at) + ' SGT'));
    const plan = group('access', node('span', free ? 'Free' : 'Premium', free ? 'plan free' : 'plan'));
    if (source) plan.append(node('small', source));
    const action = item.source === 'subscription' ? node('span', 'Managed in Stripe', 'managed')
      : button(free ? 'Grant Premium' : 'Revoke Premium', () => changePremium(item.email, free ? 'grant' : 'revoke',
        { account_id: item.account_id, revision: item.revision }), free);
    panel.append(group(free ? 'line account' : 'line account paid', details, plan, action));
  }
  $('#email-list').replaceChildren(...emails.map(rule => group('row line', node('strong', rule.email),
    button('Remove email', () => changePremium(rule.email, 'remove_email', rule)))));
  $('#rules-list').replaceChildren(...domains.map(rule => group('row line', node('strong', rule.domain),
    button('Remove domain', () => changePremium(rule.domain, 'remove', rule)))));
  return [panel, pagination(total, offset, 20, next => { offset = next; refresh(); })];
}

function requests({ rows, total }) {
  const panel = group('panel', node('h2', total ? number(total) + (total === 1 ? ' matched request' : ' matched requests') : 'No matching requests.'));
  if (search) panel.append(button('Show all requests', () => {
    $('#search').reset();
    $('#search').requestSubmit();
  }));
  if (!rows.length) panel.append(node('p', 'Check that the form was submitted with the full verified account email.', 'empty'));
  for (const item of rows) {
    const status = { premium: 'Premium', billing: 'Linked to Stripe', expired: 'Grant ended' }[item.status];
    const details = group('identity', node('strong', item.email), node('small', 'Form submitted · ' + timestamp(item.requested_at) + ' SGT'));
    const action = status ? node('span', status + (item.through === '9999-12-31' ? ' · No expiry' : item.through ? ' · ' + fullDate(item.through) : ''))
      : button('Grant Premium', () => confirmGrant(item.email, item.request_id), true);
    panel.append(group('row line', details, action));
  }
  return [panel, pagination(total, offset, 30, next => { offset = next; refresh(); })];
}

const sections = {
  account: 'Account & skills', profile: 'Profile history', skills: 'Skills Profile entries', cv: 'Saved CVs', career: 'Career goal',
  assessments: 'Evaluations', roadmaps: 'Roadmaps', jobs: 'Saved jobs',
};
const fieldNames = {
  'profile.availability_periods.start_date': 'Availability starts', 'profile.availability_periods.end_date': 'Availability ends',
  'profile.availability_periods.weekly_hours': 'Hours per period', 'profile.education.institution.country_code': 'Institution country',
  'profile.education.institution.name': 'Institution', 'profile.education.course': 'Course',
  'profile.education.study_year': 'Study year', 'profile.employment.role': 'Role',
  'profile.employment.industry': 'Industry', 'admin_grant.at': 'Last Premium grant',
  'billing.subscription_state': 'Subscription', 'capability_declarations.name': 'Declared skills',
  'week_tokens.balance': 'Week tokens', 'skills.name': 'Skills', 'operation.status': 'Processing',
  'job_skill_gaps.name': 'Skills evaluated', 'interview_prep_gaps.name': 'Interview topics',
  'editable_tasks.title': 'Tasks', 'assignments.title': 'Assignments', 'milestones.title': 'Milestones',
};
let selected;
let filters;
function openProfile(user) {
  selected = user;
  filters = { type: 'all', text: '', days: 0 };
  window.scrollTo(0, 0);
  refresh();
}

function pagination(total, start, size, move) {
  const controls = group('row');
  controls.hidden = !start && total <= size;
  if (start) controls.append(button('Previous', () => move(start - size)));
  if (total > start) controls.append(node('span', number(start + 1) + '–' + number(Math.min(start + size, total)) + ' of ' + number(total)));
  if (start + size < total) controls.append(button('Next', () => move(start + size)));
  return controls;
}

function userList({ rows, total, counts }) {
  const panel = group('panel', node('h2', total ? number(total) + (total === 1 ? ' match' : ' matches') : 'No matches'));
  const panels = [];
  if (counts) {
    panels.push(group('panel metrics',
      metric('Selected day', number(counts.day), shortDate($('#activity input').disabled ? today() : $('#activity input').value)),
      metric('Last 7 days', number(counts.week), 'Unique accounts'),
      metric('Last 30 days', number(counts.month), 'Unique accounts'),
      metric('Every day', number(counts.daily), '7 of the last 7 days')));
  }
  if (!rows.length) panel.append(node('p', counts ? 'No recorded activity for this window.' : 'No verified accounts found.', 'empty'));
  for (const user of rows) {
    const details = group('identity', node('strong', user.name || user.email), node('small', user.email));
    if (!counts) details.append(node('small', 'Joined ' + timestamp(user.created_at) + ' SGT'));
    if (counts) details.append(node('small', 'Last active ' + fullDate(user.last_active) + ' · ' + user.active_days + ' of the last 7 days'));
    panel.append(group(user.plan === 'premium' ? 'row line paid' : 'row line', details, group('row', node('span', user.plan, 'plan ' + user.plan),
      button('View records', () => openProfile(user)))));
  }
  return [...panels, panel, pagination(total, offset, 20, next => { offset = next; refresh(); })];
}

function recordHeader(access, activity) {
  const back = button('← Back to results', () => { selected = null; refresh(); });
  const details = group('identity', node('h2', selected.name || selected.email), node('p', selected.email),
    node('small', 'Account ID · ' + selected.account_id));
  if (selected.created_at) details.append(node('small', 'Joined ' + timestamp(selected.created_at) + ' SGT'));
  if (selected.plan) details.append(node('span', selected.plan, 'plan ' + selected.plan));
  const summary = group(selected.plan === 'premium' ? 'panel stack paid' : 'panel stack', group('row', details, access), activity);
  return group('stack', group('row', back), summary);
}

function recordCard(row, section) {
  const title = row.title || row['snapshot.title'] || row.display_name || row.file_name || row.role ||
    (section === 'profile' ? 'Version ' + row.version : sections[section]);
  const panel = node('details', undefined, 'panel record');
  panel.open = true;
  panel.append(node('summary', title === sections[section] ? title : sections[section] + ' · ' + title));
  for (const [key, value] of Object.entries(row)) {
    if (key === 'record_id' || (['title', 'snapshot.title', 'display_name', 'file_name', 'role'].includes(key) && value === title) || (section === 'profile' && key === 'version') || (Array.isArray(value) && !value.length)) continue;
    const label = fieldNames[key] || key.split('.').at(-1).replaceAll('_', ' ').replace(/^./, c => c.toUpperCase());
    const content = Array.isArray(value) ? group('tags', ...value.map(text => node('b', text)))
      : node('strong', value === '9999-12-31' ? 'No expiry' : key.endsWith('_at') ? timestamp(value) + ' SGT' : String(value));
    panel.append(group('line', node('span', label), content));
  }
  panel.append(node('small', 'Record ID · ' + row.record_id));
  return panel;
}

async function userRecords(id) {
  const query = { search, offset };
  for (const [key, value] of new FormData($('#lookup'))) {
    if (value && value !== 'newest') query[key] = key.startsWith('has_') ? value === 'yes' : value;
  }
  $('#content').replaceChildren(node('p', 'Loading accounts…'));
  const result = await api('users', query);
  if (id === revision) $('#content').replaceChildren(...userList(result));
}

function recordFilters(render) {
  const text = node('input');
  text.type = 'search';
  text.placeholder = 'Keyword or record ID';
  text.value = filters.text;
  const type = node('select');
  type.add(new Option('All types', 'all'));
  for (const [key, name] of Object.entries(sections)) type.add(new Option(name, key));
  type.value = filters.type;
  const days = node('select');
  days.add(new Option('Any time', '0'));
  days.add(new Option('Last 7 days', '7'));
  days.add(new Option('Last 30 days', '30'));
  days.value = String(filters.days);
  function field(title, control) {
    const label = node('label', title);
    label.append(control);
    return label;
  }
  text.oninput = type.onchange = days.onchange = () => {
    filters = { text: text.value, type: type.value, days: Number(days.value) };
    render();
  };
  const clear = button('Clear filters', () => {
    text.value = '';
    type.value = 'all';
    days.value = '0';
    text.oninput();
  });
  return group('panel filters', field('Search records', text), field('Record type', type), field('Updated', days), clear);
}

function profileAccess(item) {
  const panel = group('row');
  if (item.source !== 'free') panel.append(node('strong', {
    subscription: 'Managed in Stripe', email: 'Email grant', domain: 'Email domain', invitation: 'Invitation',
    manual: 'Manual grant', perpetual: 'No expiry', trial: item.through && 'Through ' + fullDate(item.through) + ' SGT',
  }[item.source]));
  const target = { account_id: item.account_id, revision: item.revision };
  if (['free', 'trial', 'perpetual'].includes(item.source)) {
    panel.append(button(item.source === 'free' ? 'Grant Premium' : 'Change grant',
      () => changePremium(item.email, 'grant', target, item), true));
  }
  if (!['free', 'subscription'].includes(item.source)) {
    panel.append(button('Revoke Premium', () => changePremium(item.email, 'revoke', target)));
  }
  return panel;
}

async function profileRecords(id) {
  const account_id = selected.account_id;
  const results = group('stack');
  const activity = group('row line');
  const access = group('row');
  const header = recordHeader(access, activity);
  const pages = new Map();
  const records = [];
  const controls = recordFilters(render);
  $('#content').replaceChildren(header, controls, results);

  function render() {
    const term = filters.text.trim().toLowerCase();
    const start = filters.days ? Date.parse(addDays(1 - filters.days) + 'T00:00:00+08:00') : 0;
    const matches = records.filter(record =>
      (filters.type === 'all' || filters.type === record.section) &&
      (!start || record.time >= start) && record.search.includes(term));
    const pending = [];
    for (const [key, page] of pages) {
      if (filters.type !== 'all' && filters.type !== key) continue;
      if (page.loading) pending.push(node('p', 'Loading ' + sections[key] + '…'));
      else if (page.error || page.offset < page.total) {
        const label = page.error ? ' unavailable · Retry' : ' · Load more';
        pending.push(button(sections[key] + label, () => load(key)));
      }
    }
    const summary = matches.length ? number(matches.length) + (matches.length === 1 ? ' matching record' : ' matching records')
      : pending.length ? 'No matches in loaded records' : term || start ? 'No matching records' : 'No records saved';
    matches.sort((a, b) => b.time - a.time);
    results.replaceChildren(node('p', summary), ...pending, ...matches.map(record => record.card));
  }

  async function load(section) {
    const page = pages.get(section) || { offset: 0 };
    page.loading = true;
    pages.set(section, page);
    render();
    try {
      const data = await api('records', { account_id, section, offset: page.offset });
      if (id !== revision) return;
      if (section === 'account') {
        selected = data.user;
        header.replaceChildren(...recordHeader(access, activity).children);
        const last = selected.last_active ? fullDate(selected.last_active) : 'None in the last 30 days';
        activity.replaceChildren(node('p', 'Last recorded activity · ' + last),
          node('p', (selected.active_days || 0) + ' of the last 7 days active'));
      }
      for (const row of data.rows) {
        const card = recordCard(row, section);
        const time = Date.parse(row.updated_at || row.created_at || row.saved_at) || 0;
        records.push({ section, card, time, search: [sections[section], card.textContent, ...Object.values(row)].join(' ').toLowerCase() });
      }
      page.error = false;
      page.offset += data.rows.length;
      page.total = data.total;
    } catch {
      page.error = true;
    } finally {
      page.loading = false;
      if (id === revision) render();
    }
  }

  async function loadAccess() {
    if ($('[data-tab=premium]').hidden) return;
    try {
      const result = await api('premium', { plan: 'all', search: account_id, offset: 0 });
      if (id !== revision) return;
      const item = result.rows.find(row => row.account_id === account_id);
      if (item) access.replaceChildren(profileAccess(item));
    } catch {
      if (id === revision) access.replaceChildren(node('p', 'Premium controls unavailable. Refresh to retry.'));
    }
  }

  await Promise.all([loadAccess(), ...Object.keys(sections).map(load)]);
}

function team(rows) {
  const roles = { owner: 'Owner', manager: 'Premium manager', viewer: 'Analytics viewer' };
  const panel = group('panel', node('h2', 'Team members'),
    node('p', 'Premium managers can approve waitlist requests. Only the owner can grant access directly to accounts, email addresses and domains.'));
  for (const item of rows) {
    const row = group('row line', group('identity', node('strong', item.email),
      node('small', roles[item.role] + (item.records && item.role !== 'owner' ? ' · Read user records' : '') + (item.pending ? ' · Invitation pending' : ''))));
    if (item.role !== 'owner') {
      const actions = group('row');
      if (!item.pending) {
        const label = item.records ? 'Remove record access' : 'Allow record access';
        actions.append(button(label, () => confirmation(item.email, label + '?',
          item.records ? 'This member will lose access to individual records.' : 'This member can search accounts and read saved user data.',
          label, async () => {
            await api('record-permission', { email: item.email, records: !item.records });
            return 'Record access updated.';
          })));
        const enabled = item.role === 'manager';
        actions.append(button(enabled ? 'Remove Premium permission' : 'Allow Premium grants',
          () => confirmRole(item.email, enabled ? 'viewer' : 'manager')));
      }
      actions.append(button('Revoke', () => confirmation(item.email, 'Revoke admin access?',
        'This ends the current session and cancels any pending invitation.', 'Revoke access', async () => {
          await api('revoke', { email: item.email });
          return 'Access revoked.';
        })));
      row.append(actions);
    }
    panel.append(row);
  }
  return [panel];
}

let period = { days: $('#range').value };

async function refresh() {
  const id = ++revision;
  const query = { overview: '?' + new URLSearchParams(period), requests: '?' + new URLSearchParams({ offset, search }), team: '' };
  $('#refresh').disabled = true;
  notify();
  try {
    if (selected || ['users', 'activity', 'premium'].includes(tab)) {
      $('#heading').textContent = selected ? 'Account profile' : titles[tab];
      $('#fresh').textContent = selected ? 'User records are read-only. Access is logged.' : guidance[tab];
    }
    $('#lookup').hidden = tab !== 'users' || Boolean(selected);
    $('#activity').hidden = tab !== 'activity' || Boolean(selected);
    $('#directory').hidden = tab !== 'premium' || Boolean(selected);
    if (selected) {
      $('#email-grants').hidden = $('#domains').hidden = true;
      await profileRecords(id);
      return;
    }
    if (tab === 'activity') {
      const cohort = $('#activity select').value;
      const day = cohort === 'day' ? $('#activity input').value : today();
      $('#content').replaceChildren(node('p', 'Loading activity…'));
      const result = await api('users', { day, cohort, offset });
      if (id === revision) $('#content').replaceChildren(...userList(result));
      return;
    }
    if (tab === 'users') {
      await userRecords(id);
      return;
    }
    if (tab === 'premium') {
      const plan = $('#directory select').value;
      $('#content').replaceChildren(node('p', 'Loading accounts…'));
      $('#email-grants').hidden = $('#domains').hidden = true;
      const result = await api('premium', { plan, search, offset, order: $('#directory [name=order]').value });
      if (id !== revision) return;
      if (!result.rows.length && offset) {
        offset = 0;
        return refresh();
      }
      $('#content').replaceChildren(...premium(result));
      $('#email-grants').hidden = $('#domains').hidden = false;
      return;
    }
    if (tab === 'requests') $('#content').replaceChildren(node('p', 'Checking Google Forms…'));
    const result = await api(tab + query[tab]);
    if (id === revision) $('#content').replaceChildren(...({ overview, requests, team }[tab](result)));
  } catch (error) {
    if (id === revision || $('#workspace').hidden) {
      if (tab !== 'overview' || $('.loading')) $('#content').replaceChildren();
      notify(error.message, true);
    }
  } finally { if (id === revision) $('#refresh').disabled = false; }
}

function show(next, day = today()) {
  notify();
  tab = next;
  for (const link of document.querySelectorAll('[data-tab]')) {
    link.setAttribute('aria-current', link.dataset.tab === next ? 'page' : 'false');
  }
  $('#heading').textContent = titles[tab];
  $('#fresh').textContent = guidance[tab] || '';
  $('#range').hidden = tab !== 'overview';
  $('#custom').hidden = tab !== 'overview' || $('#range').value !== 'custom';
  selected = null;
  offset = 0;
  search = '';
  $('#directory').reset();
  $('#email-grant').reset();
  $('#domain').reset();
  $('#search').reset();
  $('#lookup').reset();
  $('#lookup').hidden = tab !== 'users';
  $('#activity').hidden = tab !== 'activity';
  $('#activity select').value = 'day';
  const date = $('#activity input');
  date.disabled = false;
  date.min = addDays(-29);
  date.max = today();
  date.value = day;
  $('#search').hidden = tab !== 'requests';
  $('#directory').hidden = tab !== 'premium';
  $('#email-grants').hidden = $('#domains').hidden = true;
  $('#invite').hidden = tab !== 'team';
  $('#content').replaceChildren(node('p', 'Loading…', 'loading'));
  $('#email-list').replaceChildren();
  $('#rules-list').replaceChildren();
  window.scrollTo(0, 0);
  refresh();
}

function newPassword(title, action) {
  $('#login h1').textContent = title;
  $('#login .primary').textContent = action;
  $('#password-label').textContent = 'New admin password';
  $('#login input[name=password]').autocomplete = 'new-password';
  $('#rules').hidden = false;
  $('#login input[name=password]').setAttribute('aria-describedby', 'rules');
  $('#forgot').hidden = $('#replace').hidden = true;
}

function showSetup({ secret, qr }) {
  $('#setup').hidden = false;
  $('#setup code').textContent = secret;
  const canvas = $('#setup canvas');
  const scale = Math.max(2, Math.floor(250 / qr.length));
  canvas.width = canvas.height = qr.length * scale;
  const context = canvas.getContext('2d');
  qr.forEach((row, y) => row.forEach((dark, x) => {
    if (dark) context.fillRect(x * scale, y * scale, scale, scale);
  }));
}

async function start() {
  const member = await api('me');
  if (!member) {
    const info = await api('enroll', {});
    $('#login input[name=email]').value = info.email;
    if (info.secret) {
      newPassword('Set up admin access', 'Finish setup');
      showSetup(info);
    }
    signedOut();
    return;
  }
  const { role, records } = member;
  $('#login input[name=email]').value = member.email;
  $('#login').hidden = true;
  for (const selector of ['#workspace', 'nav', '#logout']) $(selector).hidden = false;
  $('[data-tab=requests]').hidden = !['owner', 'manager'].includes(role);
  $('[data-tab=activity]').hidden = $('[data-tab=users]').hidden = role !== 'owner' && !records;
  $('[data-tab=premium]').hidden = role !== 'owner';
  $('[data-tab=team]').hidden = role !== 'owner';
  show('overview');
}

handle('#login', async () => {
  const form = $('#login');
  const credentials = Object.fromEntries(new FormData(form));
  if (form.dataset.step === 'verify-email') {
    const info = await api('authenticator-setup', { password: credentials.password, email_code: credentials.reset_code });
    form.dataset.step = 'verify-app';
    $('#recovery').hidden = $('#recovery input').disabled = true;
    $('#recovery input').value = '';
    $('#app-code').hidden = $('#app-code input').disabled = false;
    $('#login .primary').textContent = 'Replace authenticator and sign in';
    $('#setup h2').textContent = 'Link your new app';
    $('#setup p').textContent = 'Scan this QR code and enter the new app’s code within 10 minutes. This will remove your old authenticator.';
    showSetup(info);
    $('#app-code input').focus();
    return;
  }
  if (form.dataset.step === 'verify-app') credentials.replace_authenticator = true;
  await api('login', credentials);
  location.replace(location.pathname);
});
handle('#invite', async () => {
  await api('invite', { email: $('#invite input').value, role: $('#invite select').value, records: $('#invite input[type=checkbox]').checked });
  $('#invite').reset();
  await refresh();
  notify('Invitation sent.');
});
handle('#activity', async () => {
  offset = 0;
  await refresh();
});
$('#activity select').onchange = () => {
  $('#activity input').disabled = $('#activity select').value !== 'day';
  $('#activity').requestSubmit();
};
$('#clear-users').onclick = () => {
  $('#lookup').reset();
  $('#lookup').requestSubmit();
};
$('#lookup').onchange = event => {
  if (event.target.type !== 'search') $('#lookup').requestSubmit();
};
$('#lookup input').oninput = event => {
  if (!event.target.value && search) $('#lookup').requestSubmit();
};
handle('#lookup', async () => {
  offset = 0;
  search = $('#lookup input').value.trim();
  await refresh();
});
async function recover(replace) {
  $('#forgot').disabled = $('#replace').disabled = true;
  notify();
  try {
    await api(replace ? 'authenticator-reset' : 'password-reset', {});
    $('#login input[name=password]').value = '';
    $('#login input[name=code]').value = '';
    if (replace) {
      $('#login').dataset.step = 'verify-email';
      $('#login h1').textContent = 'Replace authenticator';
      $('#recovery p').textContent = 'Enter your admin password and the code we emailed you within 10 minutes. You won’t need the old app.';
      $('#login .primary').textContent = 'Verify and continue';
      $('#app-code').hidden = $('#app-code input').disabled = true;
      $('#forgot').hidden = $('#replace').hidden = true;
    } else {
      newPassword('Reset password', 'Reset password and sign in');
    }
    $('#recovery').hidden = $('#back').hidden = false;
    $('#recovery input').disabled = false;
    $('#recovery input').focus();
  } catch (error) {
    notify(error.message, true);
  } finally {
    $('#forgot').disabled = $('#replace').disabled = false;
  }
}
$('#forgot').onclick = () => recover(false);
$('#replace').onclick = () => recover(true);
$('#back').onclick = () => location.replace(location.pathname);
handle('#directory', async () => {
  offset = 0;
  search = $('#directory input').value.trim();
  await refresh();
});
$('#directory select').onchange = () => $('#directory').requestSubmit();
handle('#email-grant', async () => {
  const email = $('#email-grant input').value.trim().toLowerCase();
  changePremium(email, 'add_email', { email });
});

handle('#domain', async () => {
  const domain = $('#domain input').value.trim().toLowerCase().replace(/^@/, '');
  if (!/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(domain)) {
    throw new Error('Enter an exact domain such as example.edu.sg.');
  }
  changePremium(domain, 'add', { domain });
});
handle('#search', async () => {
  offset = 0;
  search = $('#search input').value.trim();
  await refresh();
});
for (const link of document.querySelectorAll('[data-tab]')) link.onclick = () => show(link.dataset.tab);
$('#logout').onclick = async () => {
  try { await api('logout', {}); location.replace(location.pathname); }
  catch { signedOut(); notify('Could not confirm sign-out. Refresh and try again.', true); }
};
$('#refresh').onclick = refresh;
$('#range').onchange = () => {
  if ($('#range').value === 'custom') {
    $('#custom').hidden = false;
    $('#from').max = $('#through').max = today();
    $('#from').value = period.start || addDays(-6);
    $('#through').value = period.end || today();
    $('#from').oninput();
    $('#from').focus();
    return;
  }
  period = { days: $('#range').value };
  show('overview');
};
$('#from').oninput = () => { $('#through').min = $('#from').value; };
handle('#custom', async () => {
  period = { days: 'custom', start: $('#from').value, end: $('#through').value };
  await refresh();
});
$('#directory [name=order]').onchange = () => $('#directory').requestSubmit();
$('#cancel').onclick = () => $('dialog').close();
window.addEventListener('focus', () => {
  if ($('#workspace').hidden) return;
  if (selected || tab === 'users' || tab === 'activity') refresh();
  else api('me').catch(error => notify(error.message, true));
});
setInterval(() => { if (!$('#workspace').hidden && !$('dialog').open && !document.hidden) refresh(); }, 300000);
window.addEventListener('pageshow', event => { if (event.persisted) location.reload(); });
start().catch(error => {
  notify(error.message, true);
});
