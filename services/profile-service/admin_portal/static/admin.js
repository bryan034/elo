'use strict';
const $ = selector => document.querySelector(selector);
const number = value => value.toLocaleString('en-SG');
const duration = seconds => Math.floor(seconds / 60) + 'm ' + String(seconds % 60).padStart(2, '0') + 's';
const singapore = { timeZone: 'Asia/Singapore' };
const timestamp = value => new Date(value).toLocaleString('en-SG', { ...singapore, dateStyle: 'medium', timeStyle: 'short' });
const today = () => new Date().toLocaleDateString('sv-SE', singapore);
const addDays = count => new Date(Date.parse(today()) + count * 86400000).toISOString().slice(0, 10);
const names = { cv: 'Skills Profile', 'career-goal': 'Career goal', 'chats-socials': 'Network' };
const titles = { overview: 'Overview', requests: 'Premium requests', team: 'Team access' };
let tab = 'overview';
let offset = 0;
let search = '';
let revision = 0;
const invitation = new URLSearchParams(location.hash.slice(1)).get('invite');
history.replaceState(null, '', '/');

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
  for (const selector of ['#workspace', 'nav', '#logout']) $(selector).hidden = true;
  $('#login').hidden = false;
}

async function api(path, data) {
  const response = await fetch('/api/' + path, data ? {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
  } : {});
  if (response.status === 401 && path !== 'login') {
    signedOut();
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
  return group('', node('span', title), node('b', number(value)), node('small', hint));
}

function line(title, value) {
  return group('row line', node('span', title), node('strong', number(value)));
}

function activity(metrics) {
  const chart = group('chart');
  const high = Math.max(1, ...metrics.daily.map(day => day.active));
  const dense = metrics.daily.length > 7;
  const readout = node('p');
  metrics.daily.forEach(({ day, active, regular }, index) => {
    const bar = group('bar');
    const segment = node('i');
    bar.style.height = active / high * 100 + '%';
    segment.style.height = regular / (active || 1) * 100 + '%';
    bar.append(segment);
    if (!dense) bar.append(node('b', number(active)));
    const column = group('column', bar);
    const date = new Date(day).toLocaleDateString('en-GB', { ...singapore, month: 'short', day: 'numeric' });
    const label = date + ' · ' + number(active) + ' active, ' + number(regular) + ' regular';
    column.tabIndex = 0;
    column.setAttribute('aria-label', label);
    column.onfocus = column.onpointerenter = column.onclick = () => { readout.textContent = label; };
    if (index % Math.ceil(metrics.daily.length / 7) === 0) column.append(node('small', date));
    chart.append(column);
    readout.textContent = label;
  });
  return group('panel', node('h2', 'Daily active users'),
    group('legend', node('span', 'All active'), node('span', 'Regular users active that day')), chart, readout,
    node('p', 'Regular users visited on at least 3 distinct days in the 7 days ending that day.'));
}

function pages(rows) {
  const panel = group('panel', node('h2', 'Time on each page'),
    node('p', 'Visible time across all visits, averaged over accounts that visited each section.'));
  if (!rows.length) {
    panel.append(node('p', 'No page activity recorded for this period.', 'empty'));
    return panel;
  }
  const table = node('table');
  table.createTHead().insertRow().append(...['Section', 'Users', 'Avg. per user'].map(title => node('th', title)));
  const body = table.createTBody();
  const average = row => Math.round(row.seconds / row.users);
  rows.sort((a, b) => average(b) - average(a));
  for (const entry of rows) {
    const row = body.insertRow();
    row.insertCell().textContent = names[entry.page] || entry.page[0].toUpperCase() + entry.page.slice(1);
    row.insertCell().textContent = number(entry.users);
    const progress = node('progress');
    progress.max = average(rows[0]) || 1;
    progress.value = average(entry);
    row.insertCell().append(progress, duration(average(entry)));
  }
  panel.append(table);
  return panel;
}

function overview({ metrics: m, traffic: u }) {
  $('#fresh').textContent = 'Updated ' + timestamp(m.end) + ' SGT · Includes today · Refreshes every 5 minutes';
  const stats = group('panel metrics',
    metric('Accounts', m.accounts, number(m.signups) + ' new in period'),
    metric('Premium now', m.premium, number(m.subscriptions) + ' active subscriptions'),
    metric('Daily active', m.daily.at(-1).active, 'Today so far'),
    metric('Regular users', m.regular, '3+ days in the last 7'));
  const coverage = node('p', 'Usage includes accounts sharing analytics. ' + (m.first_day
    ? 'Earliest retained activity · ' + m.first_day : 'No account activity has been recorded yet.'));
  const week = group('panel', node('h2', 'Buy a week'), node('b', number(m.clickers), 'stat'),
    node('p', 'Unique accounts opening the offer'), line('Total clicks', m.clicks),
    line('Waitlist buy attempts', m.week_interest), node('p', 'Attempts are recorded before payments are enabled.'));
  const traffic = group('panel', node('h2', 'Umami traffic'));
  if (u) traffic.append(line('Anonymous visitors', u.visitors), line('Visits', u.visits),
    line('Page views', u.pageviews), line('Bounces', u.bounces),
    node('p', 'Umami counts anonymous visitors separately from signed-in accounts.'));
  else traffic.append(node('p', 'Umami unavailable. Check reporting access and refresh.', 'empty'));
  return [stats, coverage, group('layout', group('stack', activity(m), pages(m.pages)),
    group('stack', week, traffic, group('panel', node('h2', 'Account activity'), line('Active in period', m.active),
      line('Free now', m.accounts - m.premium), line('Other Premium access', m.premium - m.subscriptions))))];
}

function confirmation(email, title, explanation, label, action, grant = false) {
  $('#recipient').textContent = email;
  $('#confirm-title').textContent = title;
  $('#explain').textContent = explanation;
  $('dialog label').hidden = !grant;
  const date = $('dialog input');
  date.disabled = !grant;
  date.min = today();
  date.max = addDays(364);
  date.value = addDays(29);
  $('dialog [role=alert]').textContent = '';
  $('dialog .primary').textContent = label;
  handle('#confirm', async () => {
    const message = await action(date.value);
    $('dialog').close();
    await refresh();
    if (!$('#workspace').hidden && !$('#notice').textContent) notify(message);
  });
  $('dialog').showModal();
}

function confirmGrant(email, requestId) {
  confirmation(email, 'Grant complimentary Premium?', 'Access starts immediately. There is no charge or automatic renewal.',
    'Confirm grant', async through => {
      await api('grant', requestId ? { request_id: requestId, through } : { email, through });
      if (!requestId) $('#direct').reset();
      return 'Premium granted to ' + email + ' through ' + through + ' SGT.';
    }, true);
}

function confirmRole(email, role) {
  const enable = role === 'manager';
  const label = enable ? 'Allow grants' : 'Remove permission';
  confirmation(email, enable ? 'Allow Premium grants?' : 'Remove Premium permission?',
    enable ? 'This admin can view requests and grant Premium by request or email.' :
      'This admin will keep analytics access. Existing Premium grants will continue.', label, async () => {
      await api('role', { email, role });
      return enable ? 'Premium grants enabled.' : 'Premium permission removed.';
    });
}

function requests({ rows, total }) {
  const panel = group('panel', node('h2', number(total) + ' accounts'),
    node('p', 'Direct requests come from elo. A waitlist click only opened Google Forms. Verify submissions separately.'));
  if (!rows.length) panel.append(node('p', 'No matching requests.', 'empty'));
  for (const item of rows) {
    const source = item.source === 'premium_request' ? 'Direct request' : 'Waitlist click';
    const status = { premium: 'Premium', billing: 'Stripe linked', expired: 'Grant ended' }[item.status];
    const details = group('', node('strong', item.email), node('small', source + ' · ' + timestamp(item.requested_at) + ' SGT'));
    const action = status ? node('span', status + (item.through && item.through !== '9999-12-31' ? ' · ' + item.through : ''))
      : button('Grant Premium', () => confirmGrant(item.email, item.request_id), true);
    panel.append(group('row line', details, action));
  }
  const controls = group('row');
  if (offset) controls.append(button('Previous', () => { offset -= 30; refresh(); }));
  if (offset + rows.length < total) controls.append(button('Next', () => { offset += 30; refresh(); }));
  return [panel, controls];
}

function team(rows) {
  const roles = { owner: 'Owner', manager: 'Premium manager', viewer: 'Analytics viewer' };
  const panel = group('panel', node('h2', 'Team members'),
    node('p', 'Invitations expire in 30 minutes. Members also need private network access.'));
  for (const item of rows) {
    const row = group('row line', group('', node('strong', item.email),
      node('small', roles[item.role] + (item.pending ? ' · Invitation pending' : ''))));
    if (item.role !== 'owner') {
      const actions = group('row');
      if (!item.pending) {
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
    const result = await api(tab + query[tab]);
    if (id === revision) $('#content').replaceChildren(...({ overview, requests, team }[tab](result)));
  } catch (error) {
    if (id === revision || $('#workspace').hidden) {
      if (tab !== 'overview') $('#content').replaceChildren();
      notify(error.message, true);
    }
  } finally { $('#refresh').disabled = false; }
}

function show(next) {
  notify();
  tab = next;
  for (const link of document.querySelectorAll('[data-tab]')) {
    link.setAttribute('aria-current', link.dataset.tab === next ? 'page' : 'false');
  }
  $('#heading').textContent = titles[tab];
  $('#fresh').textContent = '';
  $('#range').hidden = tab !== 'overview';
  $('#direct').hidden = tab !== 'requests';
  $('#search').hidden = tab !== 'requests';
  $('#invite').hidden = tab !== 'team';
  $('#content').replaceChildren();
  refresh();
}

async function start() {
  if (invitation) {
    signedOut();
    const setup = await api('enroll', { invitation });
    $('#setup').hidden = false;
    $('code').textContent = setup.secret;
    $('#login h1').textContent = 'Set up your account';
    $('#login button').textContent = 'Activate account';
    $('#login input[type=email]').value = setup.email;
    $('#login input[type=email]').readOnly = true;
    $('#login input[type=password]').autocomplete = 'new-password';
    $('#login input[type=password]').placeholder = 'At least 14 characters';
    return;
  }
  const { role } = await api('me');
  $('#login').hidden = true;
  for (const selector of ['#workspace', 'nav', '#logout']) $(selector).hidden = false;
  $('[data-tab=requests]').hidden = !['owner', 'manager'].includes(role);
  $('[data-tab=team]').hidden = role !== 'owner';
  show('overview');
}

handle('#login', async () => {
  await api('login', { ...Object.fromEntries(new FormData($('#login'))), invitation });
  location.replace('/');
});
handle('#invite', async () => {
  await api('invite', { email: $('#invite input').value, role: $('#invite select').value });
  $('#invite').reset();
  await refresh();
  notify('Invitation sent.');
});
handle('#direct', () => confirmGrant($('#direct input').value.trim()));
handle('#search', async () => {
  offset = 0;
  search = $('#search input').value.trim();
  await refresh();
});
for (const link of document.querySelectorAll('[data-tab]')) link.onclick = () => show(link.dataset.tab);
$('#logout').onclick = async () => {
  try { await api('logout', {}); location.replace('/'); }
  catch { signedOut(); notify('Could not confirm sign-out. Refresh and try again.', true); }
};
$('#refresh').onclick = refresh;
$('#range').onchange = () => show('overview');
$('#cancel').onclick = () => $('dialog').close();
setInterval(() => { if (!$('#workspace').hidden && !$('dialog').open && !document.hidden) refresh(); }, 300000);
window.addEventListener('pageshow', event => { if (event.persisted) location.reload(); });
start().catch(error => {
  signedOut();
  if (error.message !== 'Sign in to continue.') notify(error.message, true);
});
