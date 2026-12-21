'use strict';
const $ = selector => document.querySelector(selector);
const number = value => value.toLocaleString('en-SG');
const duration = seconds => Math.floor(seconds / 60) + 'm ' + String(seconds % 60).padStart(2, '0') + 's';
const singapore = { timeZone: 'Asia/Singapore' };
const timestamp = value => new Date(value).toLocaleString('en-SG', { ...singapore, dateStyle: 'medium', timeStyle: 'short' });
const today = () => new Date().toLocaleDateString('sv-SE', singapore);
const addDays = count => new Date(Date.parse(today()) + count * 86400000).toISOString().slice(0, 10);
const names = { cv: 'Skills Profile', 'career-goal': 'Career goal', 'chats-socials': 'Network' };
const titles = { premium: 'Premium access', overview: 'Overview', requests: 'Premium requests', users: 'User records', team: 'Team access' };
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
      return 'Premium granted to ' + email + ' through ' + through + ' SGT.';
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
    grant: ['Grant Premium?', 'Access starts immediately and ends after the selected Singapore date. There is no charge.', 'Confirm grant', 'Premium granted'],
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
    return success + ' · ' + target + (change.through ? ' through ' + through + ' SGT' : '');
  }, action === 'grant');
}

function premium({ rows, total, domains }) {
  const free = $('#directory select').value === 'free';
  const panel = group('panel', node('h2', number(total) + (free ? ' Free' : ' Premium') + (total === 1 ? ' account' : ' accounts')));
  if (!rows.length) panel.append(node('p', 'No matching accounts.', 'empty'));
  for (const item of rows) {
    const source = { subscription: 'Stripe subscription', manual: 'Manual grant', invitation: 'Invitation',
      domain: 'Email domain', trial: 'Through ' + item.through + ' SGT', free: 'Free' }[item.source];
    const details = group('identity', node('strong', item.name || item.email), node('small', item.email + ' · ' + source));
    const action = item.source === 'subscription' ? node('span', 'Managed in Stripe', 'plan')
      : button(free ? 'Grant Premium' : 'Revoke Premium', () => changePremium(item.email, free ? 'grant' : 'revoke',
        { account_id: item.account_id, revision: item.revision }), free);
    panel.append(group('row line', details, action));
  }
  const rules = group('panel', node('h2', 'Email domains'),
    node('p', 'Grant Premium to current and future verified accounts on an exact domain.'));
  for (const rule of domains) {
    rules.append(group('row line', node('strong', rule.domain), button('Remove domain', () => changePremium(rule.domain, 'remove', rule))));
  }
  return [panel, pagination(total, offset, 20, next => { offset = next; refresh(); }), rules];
}

function requests({ rows, total }) {
  const panel = group('panel', node('h2', number(total) + (total === 1 ? ' matched account' : ' matched accounts')),
    node('p', 'Submitted Google Forms responses matched to one verified elo email.'));
  if (!rows.length) panel.append(node('p', 'No matching requests.', 'empty'));
  for (const item of rows) {
    const status = { premium: 'Premium', billing: 'Stripe linked', expired: 'Grant ended' }[item.status];
    const details = group('', node('strong', item.email), node('small', 'Form submitted · ' + timestamp(item.requested_at) + ' SGT'));
    const action = status ? node('span', status + (item.through && item.through !== '9999-12-31' ? ' · ' + item.through : ''))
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
  if (start + size < total) controls.append(button('Next', () => move(start + size)));
  return controls;
}

function userList({ rows, total }) {
  const panel = group('panel', node('h2', number(total) + (total === 1 ? ' match' : ' matches')));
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
    $('#content').replaceChildren(node('p', 'Choose a reason and search for a verified account. Searches and record views are logged.'));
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
    node('p', 'Invitations expire in 30 minutes. Invite the verified email the member uses to sign in to elo.'));
  for (const item of rows) {
    const row = group('row line', group('', node('strong', item.email),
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
      $('#domain').hidden = true;
      const result = await api('premium', { plan, search, offset });
      if (id !== revision) return;
      if (!result.rows.length && offset) {
        offset = 0;
        return refresh();
      }
      $('#content').replaceChildren(...premium(result));
      $('#domain').hidden = false;
      return;
    }
    if (tab === 'requests') $('#content').replaceChildren(node('p', 'Checking Google Forms…'));
    const result = await api(tab + query[tab]);
    if (id === revision) $('#content').replaceChildren(...({ overview, requests, team }[tab](result)));
  } catch (error) {
    if (id === revision || $('#workspace').hidden) {
      if (tab !== 'overview') $('#content').replaceChildren(...(tab === 'users' && selected ? [recordHeader()] : []));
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
  $('#domain').hidden = true;
  $('#invite').hidden = tab !== 'team';
  $('#content').replaceChildren();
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
