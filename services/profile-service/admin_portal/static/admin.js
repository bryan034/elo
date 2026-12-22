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
const titles = { premium: 'Accounts & Premium', overview: 'Overview', requests: 'Premium requests', users: 'User records', team: 'Team access' };
const guidance = {
  premium: 'Find a verified account by name or email. Choose Grant Premium on a Free account, then set its last day of access.',
  requests: 'Review waitlist forms matched to a verified elo email. Only eligible requests can receive Premium here.',
  users: 'Choose a reason to view saved records. Searches and record views are logged.',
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
  $('#rules-list').replaceChildren();
  $('#directory').reset();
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
    $('[data-tab=users]').hidden = true;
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

function activity(m) {
  const panel = group('panel activity', group('row', node('h2', 'Daily activity'),
    node('span', 'Regular in the last 7 days · ' + number(m.regular))));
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
  let selectedDay;
  m.daily.forEach(({ day, active, regular }, index) => {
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
      column.setAttribute('aria-pressed', 'true');
      current.textContent = date;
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
    if (m.daily.length <= 7 && active) bar.append(node('b', number(active)));
    column.append(bar);
    const tick = Math.round(index * 6 / (m.daily.length - 1));
    if (index === Math.round(tick * (m.daily.length - 1) / 6)) {
      column.append(node('small', date, tick % 2 ? 'minor' : ''));
    }
    chart.append(column);
    if (index === m.daily.length - 1) selectDay();
  });
  panel.append(readout, chart,
    node('p', 'Regular accounts are part of the daily total. They visited on at least 3 of the past 7 days.'));
  return panel;
}

function pages(m) {
  const panel = group('panel', node('h2', 'Workspace usage'),
    node('p', 'Share of active accounts that visited each section and average visible time per visitor.'));
  if (!m.pages.length) {
    panel.append(node('p', 'No page activity recorded for this period.', 'empty'));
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
  const timing = traffic?.performance;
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

function overview({ metrics: m, traffic: u }) {
  const first = m.daily[0].day;
  $('#fresh').textContent = shortDate(first) + ' – ' + shortDate(m.daily.at(-1).day) + ' · Updated ' + timestamp(m.end) + ' SGT · Refreshes every 5 minutes';
  const seconds = m.pages.reduce((sum, row) => sum + row.seconds, 0);
  const stats = group('panel metrics',
    metric('New accounts', number(m.signups), m.previous_signups ? number(m.previous_signups) + ' in prior period' : 'None in prior period'),
    metric('Active accounts', number(m.active), m.daily.at(-1).active ? number(m.daily.at(-1).active) + ' active today' : 'None active today'),
    metric('Repeat visitors', percent(m.repeat_users, m.active), m.repeat_users ? number(m.repeat_users) + ' active on 2+ days' : 'Active on 2+ days'),
    metric('Avg. visible time', m.active ? duration(seconds / m.active) : '—', 'Per active account'));
  const coverage = node('p', 'Usage reflects accounts sharing analytics. ' + (m.first_day
    ? 'Recorded activity starts on ' + fullDate(m.first_day) + '.' : 'No activity recorded yet.'));
  const interest = group('panel', node('h2', 'Purchase interest'),
    node('p', 'Link clicks show interest. They don’t confirm a form submission or a payment.'),
    line('Accounts opening the Premium waitlist', m.waitlist_clickers),
    line('Accounts opening Buy a week', m.clickers),
    line('Buy a week clicks', m.clicks), line('Week purchase attempts', m.week_interest));
  const traffic = group('panel', node('h2', 'Website traffic'));
  if (u) traffic.append(node('p', 'Umami counts anonymous visitors separately from signed-in accounts.'),
    line('Anonymous visitors', u.visitors), line('Visits', u.visits), line('Page views', u.pageviews),
    line('Bounces', u.bounces), line('Bounce rate', percent(u.bounces, u.visits)));
  else traffic.append(node('p', 'Umami unavailable. Check reporting access and refresh.', 'empty'));
  return [stats, group('layout', activity(m), plans(m)),
    group('layout', group('stack', pages(m), performancePanel(u)), group('stack', interest, traffic)),
    group('notes', coverage, node('p', 'New accounts include verified accounts created during the period. The comparison uses the same number of days up to the same Singapore time.'))];
}

function confirmation(email, title, explanation, label, action, grant = false) {
  $('#recipient').textContent = email;
  $('#confirm-title').textContent = title;
  $('#explain').textContent = explanation;
  $('#length').hidden = $('dialog label').hidden = !grant;
  const date = $('dialog input');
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
    const message = await action(date.value);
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
      return 'Premium granted to ' + email + ' through ' + fullDate(through) + ' SGT.';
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

function changePremium(target, action, data) {
  const details = {
    grant: ['Grant complimentary Premium?', 'Access starts now. The account won’t be charged or renewed automatically.', 'Confirm grant', 'Premium granted'],
    revoke: ['Revoke Premium?', 'This removes all complimentary Premium access, including any current domain grant. The account and purchased weeks stay intact.', 'Confirm revocation', 'Premium revoked'],
    add: ['Grant Premium to this domain?', 'All current and future verified accounts on this exact domain get Premium until you remove it. Subdomains are excluded. Existing subscriptions continue billing.', 'Confirm domain', 'Domain added'],
    remove: ['Remove this domain?', 'Accounts relying on this domain will lose Premium. Separate grants and subscriptions continue.', 'Confirm removal', 'Domain removed'],
  };
  const [title, explanation, label, success] = details[action];
  confirmation(target, title, explanation, label, async through => {
    const change = { action, ...data };
    if (action === 'grant') change.through = through;
    await api('premium-change', change);
    if (action === 'add') $('#domain').reset();
    return success + ' · ' + target + (change.through ? ' through ' + fullDate(through) + ' SGT' : '');
  }, action === 'grant');
}

function premium({ rows, total, domains }) {
  const panel = group('panel results', node('h2', total ? number(total) + (total === 1 ? ' verified account' : ' verified accounts') : 'No matching accounts.'));
  if (search || $('#directory select').value !== 'all') {
    panel.append(button('Clear filters', () => {
      $('#directory').reset();
      $('#directory').requestSubmit();
    }));
  }
  if (!rows.length) {
    panel.append(node('p', 'Check the spelling and make sure the account email is verified.', 'empty'));
    if ($('#directory select').value !== 'all') {
      panel.append(button('Search all plans', () => {
        $('#directory select').value = 'all';
        $('#directory').requestSubmit();
      }));
    }
  }
  for (const item of rows) {
    const free = item.source === 'free';
    const source = { subscription: 'Subscription', manual: 'Manual grant', invitation: 'Invitation',
      domain: 'Email domain', trial: item.through && 'Through ' + fullDate(item.through) + ' SGT' }[item.source];
    const details = group('identity', node('strong', item.name || item.email));
    if (item.name) details.append(node('small', item.email));
    const plan = group('access', node('span', free ? 'Free' : 'Premium', free ? 'plan free' : 'plan'));
    if (source) plan.append(node('small', source));
    const action = item.source === 'subscription' ? node('span', 'Managed in Stripe', 'managed')
      : button(free ? 'Grant Premium' : 'Revoke Premium', () => changePremium(item.email, free ? 'grant' : 'revoke',
        { account_id: item.account_id, revision: item.revision }), free);
    panel.append(group('line account', details, plan, action));
  }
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
    const action = status ? node('span', status + (item.through && item.through !== '9999-12-31' ? ' · ' + fullDate(item.through) : ''))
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
let purpose;
let section = 'account';
let recordOffset = 0;

function pagination(total, start, size, move) {
  const controls = group('row');
  controls.hidden = !start && total <= size;
  if (start) controls.append(button('Previous', () => move(start - size)));
  if (total > start) controls.append(node('span', number(start + 1) + '–' + number(Math.min(start + size, total)) + ' of ' + number(total)));
  if (start + size < total) controls.append(button('Next', () => move(start + size)));
  return controls;
}

function userList({ rows, total }) {
  const panel = group('panel', node('h2', total ? number(total) + (total === 1 ? ' match' : ' matches') : 'No matches'));
  if (!rows.length) panel.append(node('p', 'No verified accounts found. Try a different name or email.', 'empty'));
  for (const user of rows) {
    const details = group('identity', node('strong', user.name || user.email), node('small', user.email));
    panel.append(group('row line', details, group('row', node('span', user.plan, 'plan'),
      button('View records', () => {
        selected = user;
        section = 'account';
        recordOffset = 0;
        refresh();
      }))));
  }
  return [panel, pagination(total, offset, 20, next => { offset = next; refresh(); })];
}

function recordHeader() {
  const menu = node('select');
  menu.setAttribute('aria-label', 'Record type');
  for (const [key, label] of Object.entries(sections)) menu.add(new Option(label, key));
  menu.value = section;
  menu.onchange = () => { section = menu.value; recordOffset = 0; refresh(); };
  return group('stack', group('row', button('← Back to results', () => { selected = null; refresh(); }), menu),
    group('panel row', group('identity', node('h2', selected.name || selected.email),
      node('p', selected.email + ' · Joined ' + timestamp(selected.created_at) + ' SGT'),
      node('small', 'Account ID · ' + selected.account_id)), node('span', selected.plan, 'plan')));
}

function recordCard(row) {
  const title = row.title || row['snapshot.title'] || row.display_name || row.file_name || row.role ||
    (section === 'profile' ? 'Version ' + row.version : sections[section]);
  const panel = group('panel record', node('h2', title));
  for (const [key, value] of Object.entries(row)) {
    if (key === 'record_id' || (['title', 'snapshot.title', 'display_name', 'file_name', 'role'].includes(key) && value === title) || (section === 'profile' && key === 'version') || (Array.isArray(value) && !value.length)) continue;
    const label = fieldNames[key] || key.split('.').at(-1).replaceAll('_', ' ').replace(/^./, c => c.toUpperCase());
    const content = Array.isArray(value) ? group('tags', ...value.map(text => node('b', text)))
      : node('strong', key.endsWith('_at') ? timestamp(value) + ' SGT' : String(value));
    panel.append(group('line', node('span', label), content));
  }
  panel.append(node('small', 'Record ID · ' + row.record_id));
  return panel;
}

async function userRecords(id) {
  $('#lookup').hidden = Boolean(selected);
  if (!search) {
    $('#content').replaceChildren();
    return;
  }
  const header = selected ? [recordHeader()] : [];
  $('#content').replaceChildren(...header, node('p', 'Loading…'));
  const result = selected
    ? await api('records', { account_id: selected.account_id, section, offset: recordOffset, purpose })
    : await api('users', { search, offset, purpose });
  if (id !== revision) return;
  if (!selected) {
    $('#content').replaceChildren(...userList(result));
    return;
  }
  selected = result.user;
  const { rows, total } = result;
  const count = total ? (recordOffset + 1) + '–' + (recordOffset + rows.length) + ' of ' + number(total) : 'No records saved';
  $('#content').replaceChildren(recordHeader(), node('p', sections[section] + ' · ' + count + ' · Read only'),
    ...rows.map(recordCard), pagination(total, recordOffset, 10, next => { recordOffset = next; refresh(); }));
}

function team(rows) {
  const roles = { owner: 'Owner', manager: 'Premium manager', viewer: 'Analytics viewer' };
  const panel = group('panel', node('h2', 'Team members'),
    node('p', 'Premium managers can approve waitlist requests. Only the owner can grant access directly to accounts and domains.'));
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

async function refresh() {
  const id = ++revision;
  const query = { overview: '?days=' + $('#range').value, requests: '?' + new URLSearchParams({ offset, search }), team: '' };
  $('#refresh').disabled = true;
  notify();
  try {
    if (tab === 'users') {
      if (!search) await api('me');
      if (id === revision) await userRecords(id);
      return;
    }
    if (tab === 'premium') {
      const plan = $('#directory select').value;
      $('#content').replaceChildren(node('p', 'Loading accounts…'));
      $('#domains').hidden = true;
      const result = await api('premium', { plan, search, offset });
      if (id !== revision) return;
      if (!result.rows.length && offset) {
        offset = 0;
        return refresh();
      }
      $('#content').replaceChildren(...premium(result));
      $('#domains').hidden = false;
      return;
    }
    if (tab === 'requests') $('#content').replaceChildren(node('p', 'Checking Google Forms…'));
    const result = await api(tab + query[tab]);
    if (id === revision) $('#content').replaceChildren(...({ overview, requests, team }[tab](result)));
  } catch (error) {
    if (id === revision || $('#workspace').hidden) {
      if (tab !== 'overview' || $('.loading')) $('#content').replaceChildren(...(tab === 'users' && selected ? [recordHeader()] : []));
      notify(error.message, true);
    }
  } finally { if (id === revision) $('#refresh').disabled = false; }
}

function show(next) {
  notify();
  tab = next;
  for (const link of document.querySelectorAll('[data-tab]')) {
    link.setAttribute('aria-current', link.dataset.tab === next ? 'page' : 'false');
  }
  $('#heading').textContent = titles[tab];
  $('#fresh').textContent = guidance[tab] || '';
  $('#range').hidden = tab !== 'overview';
  selected = null;
  offset = 0;
  search = '';
  $('#directory').reset();
  $('#domain').reset();
  $('#search').reset();
  $('#lookup').reset();
  $('#lookup').hidden = tab !== 'users';
  $('#search').hidden = tab !== 'requests';
  $('#directory').hidden = tab !== 'premium';
  $('#domains').hidden = true;
  $('#invite').hidden = tab !== 'team';
  $('#content').replaceChildren(node('p', 'Loading…', 'loading'));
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
  $('[data-tab=users]').hidden = role !== 'owner' && !records;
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
handle('#lookup', async () => {
  offset = 0;
  search = $('#lookup input').value.trim();
  purpose = $('#lookup select').value;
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
$('#range').onchange = () => show('overview');
$('#cancel').onclick = () => $('dialog').close();
window.addEventListener('focus', () => {
  if ($('#workspace').hidden) return;
  if (tab === 'users') refresh();
  else api('me').catch(error => notify(error.message, true));
});
setInterval(() => { if (!$('#workspace').hidden && !$('dialog').open && !document.hidden) refresh(); }, 300000);
window.addEventListener('pageshow', event => { if (event.persisted) location.reload(); });
start().catch(error => {
  notify(error.message, true);
});
