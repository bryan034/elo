'use strict';
const byId = id => document.getElementById(id);
const areaNames = { cv: 'CV review', sign_in: 'Sign-in' };
const label = value => areaNames[value] || value.replaceAll('_', ' ').replace(/^./, c => c.toUpperCase());
const actions = {
  link_issue: 'Link evidence to', create_issue: 'Create a local issue', clarify: 'Record a clarification',
  explain: 'Save a help explanation', escalate: 'Escalate for manual review'
};
const scopeNotes = {
  troubleshoot: 'Troubleshooting only · Local evidence and product facts',
  restricted: 'Request blocked · No model or tool calls. Only the clarification below can be recorded.',
  clarify: 'More detail needed · No model or tool calls',
  incident: 'Human review required · No model or tool calls'
};
let auth, current, presets, busy = false, retry;

function node(tag, text, className) {
  const item = document.createElement(tag);
  if (text !== undefined) item.textContent = text;
  if (className) item.className = className;
  return item;
}

function button(text, action, primary = false) {
  const item = node('button', text, primary ? 'primary' : '');
  item.type = 'button';
  item.onclick = () => work(action);
  return item;
}

async function api(path, data) {
  const headers = { 'Content-Type': 'application/json' };
  if (auth) {
    headers.Authorization = 'Feedback ' + auth.token;
    headers['X-Feedback-CSRF'] = auth.csrf;
  }
  const response = await fetch(path, { method: data ? 'POST' : 'GET', headers, credentials: 'omit',
    redirect: 'error', cache: 'no-store', body: data && JSON.stringify(data), signal: AbortSignal.timeout(50000) });
  if (response.status === 401 && auth) location.reload();
  if (!response.ok) {
    const problem = await response.json().catch(() => ({}));
    throw new Error(problem.detail || 'Review unavailable. Refresh to check the stored outcome.');
  }
  return response.json();
}

async function work(action, status = 'Loading…') {
  if (busy) return;
  const previous = document.activeElement;
  busy = true;
  byId('status').textContent = status;
  byId('error').hidden = byId('fixture-error').hidden = true;
  document.querySelectorAll('button,select,textarea').forEach(item => item.disabled = true);
  try {
    byId('status').textContent = await action() || '';
  } catch (error) {
    const alert = byId(byId('fixture').open ? 'fixture-error' : 'error');
    alert.textContent = error.name === 'Error' ? error.message : 'Connection interrupted. Refresh to check the outcome.';
    alert.hidden = false;
    byId('status').textContent = '';
  } finally {
    busy = false;
    document.querySelectorAll('button,select,textarea').forEach(item => item.disabled = false);
    count();
    if (document.activeElement === document.body && previous?.isConnected) previous.focus();
  }
}

function populate(id, values, prompt) {
  const select = byId(id);
  if (select.options.length) return;
  if (prompt) select.add(new Option(prompt, ''));
  for (const value of values) select.add(new Option(label(value), value));
}

async function refresh(selected = current?.receipt_id) {
  const query = new URLSearchParams();
  for (const id of ['area', 'state']) if (byId(id).value) query.set(id, byId(id).value);
  const data = await api('/review/inbox?' + query);
  presets = data.presets;
  byId('snapshot').textContent = 'Source ' + data.snapshot.slice(0, 8);
  byId('snapshot').title = data.snapshot;
  populate('area', data.areas, 'All areas');
  populate('state', data.states, 'All statuses');
  populate('surface', data.areas);
  if (!byId('preset').options.length) {
    byId('preset').add(new Option('Write a report', ''));
    presets.forEach(([area, text], i) => byId('preset').add(new Option(label(area) + ' · ' + text.slice(0, 52), i)));
  }
  const queue = byId('reports');
  queue.replaceChildren();
  for (const report of data.reports) {
    const item = button('', () => select(report.receipt_id, true));
    const meta = node('small');
    meta.append(node('b', label(report.area)), node('span', label(report.state)));
    item.append(meta, node('span', report.preview));
    if (report.source === 'settings') {
      const receipt = node('small', 'Settings · ' + report.receipt_id.slice(0, 8));
      receipt.title = report.receipt_id;
      item.append(receipt);
    }
    item.dataset.receipt = report.receipt_id;
    queue.append(item);
  }
  if (!data.reports.length) queue.append(node('p', 'No reports match these filters.'));
  const board = byId('issues');
  board.replaceChildren();
  for (const issue of data.issues) {
    const row = node('div', undefined, 'issue');
    row.append(node('strong', issue.id), node('span', issue.symptom),
      node('small', [label(issue.source), issue.state, 'v' + issue.revision, issue.links + ' linked'].join(' · ')));
    board.append(row);
  }
  const id = data.reports.some(r => r.receipt_id === selected) ? selected : data.reports[0]?.receipt_id;
  await select(id);
}

async function select(id, focus = false) {
  const panel = byId('report');
  panel.replaceChildren();
  current = id ? await api('/review/' + id) : null;
  document.querySelectorAll('[data-receipt]').forEach(item =>
    item.setAttribute('aria-current', String(item.dataset.receipt === id)));
  if (!current) {
    panel.append(node('h3', 'No report selected'), node('p', 'Change the filters or add a synthetic fixture.'));
    return;
  }
  const row = current;
  const meta = node('div', undefined, 'meta');
  meta.append(node('b', label(row.area)), node('span', label(row.source)));
  if (row.kind) meta.append(node('span', label(row.kind)));
  meta.append(node('span', label(row.state)), node('time', new Date(row.created_at).toLocaleString()));
  panel.append(meta, node('blockquote', row.text), node('small', 'Receipt ' + row.receipt_id));
  const guard = row.review?.guard;
  if (guard) {
    const note = node('div', undefined, 'scope');
    note.append(node('strong', scopeNotes[guard.scope]));
    if (guard.decisions) {
      const { model, usage } = guard.decisions;
      const counts = usage.input_tokens == null || usage.output_tokens == null ? '' :
        ' · ' + usage.input_tokens + ' input tokens, ' + usage.output_tokens + ' output tokens';
      note.append(node('small', 'OpenAI Decisions · ' + model + ' cleared this bundled example' + counts),
        node('small', 'Investigation runs offline. Run again reuses this check.'));
    }
    panel.append(note);
  }
  if (row.review?.error) {
    const problem = node('p', row.review.error);
    problem.setAttribute('role', 'alert');
    panel.append(problem);
  }
  if (row.state === 'invalidated') panel.append(node('p', 'A source was erased. Investigate again.'));
  if (row.state === 'running') panel.append(node('p', 'Investigation started. Refresh to check it or retry after 45 seconds.'));
  if (row.review?.proposal && !guard && row.state === 'proposed') {
    panel.append(node('p', 'An older policy produced this proposal. Run again to review it under the current rules.'));
  } else if (row.review?.proposal) proposal(panel, row);
  if (!row.decision && !row.command) {
    const controls = node('div', undefined, 'row actions');
    controls.append(button(row.state === 'new' ? 'Investigate' : 'Run again',
      () => change('investigate', { revision: row.revision }), true));
    controls.append(node('small', 'Troubleshooting only. No access to other Elo services.'));
    panel.append(controls);
  }
  if (row.review?.trace) evidence(panel, row.review);
  if (focus) panel.focus();
}

function proposal(panel, row) {
  const p = row.review.proposal, result = row.decision;
  const box = node('section', undefined, 'proposal');
  if (result?.outcome === 'rejected') box.classList.add('rejected');
  const action = [actions[p.action], p.target].filter(Boolean).join(' ');
  const summary = result ? label(result.outcome) + ' locally' : 'Proposed action';
  box.append(node('strong', summary), node('h3', action), node('p', p.draft),
    node('small', [label(p.severity) + ' severity', label(p.uncertainty),
      p.target_revision && 'Target v' + p.target_revision].filter(Boolean).join(' · ')));
  if (result) {
    box.append(node('strong', result.issue || (result.outcome === 'rejected' ? 'No issue change' : 'Recorded for review')));
  } else {
    const controls = node('div', undefined, 'row');
    controls.append(button('Approve locally', () => change('approve', row.command), true),
      button('Reject', () => change('reject', row.command)),
      button('Run again', () => change('investigate', { revision: row.revision })));
    box.append(controls);
  }
  box.append(node('small', 'No message or external issue will be sent.'));
  panel.append(box);
}

function evidence(panel, review) {
  const group = node('section', undefined, 'evidence');
  const result = review.evidence || {};
  group.append(node('h3', 'Evidence'));
  if (review.proposal) group.append(node('p', review.proposal.summary));
  if (!Object.keys(result).length) group.append(node('p', 'Report only. No supporting lookups.'));
  for (const [key, item] of Object.entries(result)) {
    if (key === 'similar') {
      group.append(node('strong', item.count + ' earlier matches · ' + item.including_subject + ' including this report'));
      const refs = node('details');
      refs.append(node('summary', 'How counted · ' + item.days + ' days'), node('p', item.rule),
        node('small', item.scanned + ' scanned'));
      item.receipts.forEach(id => refs.append(node('small', id)));
      group.append(refs);
    } else if (key === 'issues') {
      group.append(node('small', item.items.length ? 'Candidates · ' + item.items.map(i => i.issue_id).join(', ') :
        'No local issue matched the search.'));
    } else if (item.paths) {
      group.append(node('strong', 'Product behavior at ' + item.snapshot.slice(0, 8)), node('p', item.text));
      item.paths.forEach(path => group.append(node('small', path)));
    } else {
      group.append(node('strong', [item.id, item.state, 'v' + item.revision].join(' · ')),
        node('p', item.symptom), node('small', 'Excludes ' + item.exclusions));
    }
  }
  const timeline = node('details');
  const list = node('ol', undefined, 'timeline');
  for (const step of review.trace) {
    const line = node('li', step.name + ' · ' + step.status + ' · ' + step.elapsed_ms + ' ms');
    const args = Object.values(step.args || {}).flat();
    if (step.evidence) args.push('Evidence ' + step.evidence);
    if (step.count !== undefined) args.push('Matches ' + step.count);
    if (step.retry) args.push('Retry ' + step.retry);
    if (args.length) line.append(node('small', args.join(' · ')));
    list.append(line);
  }
  timeline.append(node('summary', 'Tool timeline'), list);
  panel.append(group, timeline);
}

async function change(command, payload) {
  const id = current.receipt_id;
  const run = command === 'investigate';
  byId('status').textContent = run ? 'Investigating…' : 'Checking the stored decision…';
  try {
    const result = await api('/review/' + id + '/' + command, payload);
    byId('state').value = '';
    await refresh(id);
    byId('report').focus({preventScroll: true});
    return result.review?.error || (run ? 'Investigation ready for review.' : label(result.state) + ' locally.');
  } catch (error) {
    byId('report').replaceChildren(node('p', 'Outcome unconfirmed. Refresh the inbox before retrying.'));
    byId('state').value = '';
    await refresh(id);
    if (!run && current?.receipt_id === id && current.review?.id === payload.proposal_id &&
        current.state === (command === 'approve' ? 'approved' : 'rejected')) {
      byId('report').focus({preventScroll: true});
      return label(current.state) + ' locally. Confirmed by reading the saved decision.';
    }
    throw error;
  }
}

function count() {
  const size = [...byId('text').value.trim()].length;
  byId('counter').textContent = size + ' / 2,000 characters';
  byId('save').disabled = !size || size > 2000;
}

byId('lock').onclick = async () => {
  await api('/review/lock', {}).catch(() => {});
  auth = null;
  location.reload();
};
byId('unlock').onsubmit = async event => {
  event.preventDefault();
  const code = byId('code').value.trim();
  byId('code').value = '';
  await work(async () => {
    auth = await api('/unlock', { code });
    byId('unlock').hidden = true;
    byId('workspace').hidden = byId('lock').hidden = false;
    await refresh();
    return 'Inbox unlocked for 30 minutes.';
  });
  byId(auth ? 'refresh' : 'code').focus();
};
byId('refresh').onclick = () => work(() => refresh());
byId('area').onchange = byId('state').onchange = () => work(() => refresh());
byId('add').onclick = () => { count(); byId('fixture').showModal(); };
byId('cancel').onclick = () => byId('fixture').close();
byId('preset').onchange = event => {
  const preset = presets[event.target.value];
  byId('surface').value = preset?.[0] || 'other';
  byId('text').value = preset?.[1] || '';
  count();
};
byId('text').oninput = count;
byId('compose').onsubmit = event => {
  event.preventDefault();
  work(async () => {
    const text = byId('text').value.trim(), area = byId('surface').value;
    if (retry?.text !== text || retry?.area !== area) retry = { text, area, mutation_id: crypto.randomUUID() };
    const result = await api('/review/fixtures', retry);
    retry = null;
    byId('fixture').close();
    byId('compose').reset();
    byId('area').value = byId('state').value = '';
    await refresh(result.receipt_id);
    byId('report').focus();
    return 'Fixture added.';
  });
};
