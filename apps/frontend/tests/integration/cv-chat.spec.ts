import {test, expect} from '@playwright/test';
import {chatWorkflow, setupChatScenario, sendChat, readChat, chatAnswer} from './chat-workflow';

test('saved chat interprets context, separates questions and corrections, resumes and retains sources', async ({page}, testInfo) => {
  test.setTimeout(180_000);
  const scenario = await setupChatScenario(page);
  await chatWorkflow(page, scenario, async (title) => {
    if (title.startsWith('3.')) await page.screenshot({path: testInfo.outputPath('cv-chat-desktop.png'), fullPage: true});
    if (title.startsWith('12.')) await page.screenshot({path: testInfo.outputPath('cv-chat-mobile.png'), fullPage: true});
  });
});

test('ambiguous messages require a source, duplicate sends retain one turn, and clear corrections save', async ({page}) => {
  test.setTimeout(120_000);
  const {account, cvId} = await setupChatScenario(page);
  const cv = async () => (await account.get(`/api/v1/cv/${cvId}`)).json();
  await page.goto('/cv');
  await page.getByRole('button', {name: /^(Continue review|Start review|Refine)$/}).first().click();
  await expect(page.getByRole('list',{name:'Saved conversation messages'})).toContainText('Team dashboard');
  expect((await readChat(account,cvId)).active_question?.title).toBe('Team dashboard');
  const before = await cv();
  await sendChat(page, 'I helped with that project.');
  const choose = page.getByRole('article', {name: 'Save your explanation', exact: true}).filter({has: page.getByRole('button', {name: 'Use this source', exact: true})});
  await expect(choose.getByRole('button', {name: 'Use this source', exact: true})).toBeDisabled();
  await expect(choose.getByRole('radio')).toHaveCount(2);
  expect(await cv()).toEqual(before);
  await choose.getByRole('button', {name: 'Cancel change', exact: true}).click();
  expect(await cv()).toEqual(before);

  const conversation = await readChat(account, cvId);
  const body = {mutation_id: crypto.randomUUID(), expected_revision: conversation.revision, text: 'Why are you asking?'};
  const endpoint = `/api/v1/cv/conversations/${conversation.id}/messages`;
  const first = await page.request.post(endpoint, {headers: account.headers, data: body});
  expect(first.ok()).toBeTruthy();
  const repeated = await page.request.post(endpoint, {headers: account.headers, data: body});
  expect(repeated.ok()).toBeTruthy();
  await expect.poll(async () => (await readChat(account, cvId)).messages.flatMap(message => message.actions).some(action => action.status === 'pending')).toBe(false);
  expect((await readChat(account, cvId)).messages.filter(message => message.role === 'user' && message.text === body.text)).toHaveLength(1);
  expect(await cv()).toEqual(before);
  await page.reload(); await expect(page.getByRole('textbox', {name: 'Message Pip', exact: true})).toBeEnabled();

  await sendChat(page, 'SYNTHETIC_CHAT_INVALID_SOURCE');
  expect(await cv()).toEqual(before);
  const rejected = await readChat(account, cvId);
  expect(rejected.active_question?.title).toBe('Team dashboard');
  expect(rejected.messages.at(-1)?.text).toContain('I could not connect that answer to the current question.');

  await sendChat(page, 'The Team dashboard project started in February 2023 and ended in 2024.');
  await expect(page.locator('.cv-chat-receipt').filter({hasText: 'Saved the correction.'})).toBeVisible();
  await expect(page.getByRole('button', {name: 'Save change', exact: true})).toHaveCount(0);
  expect((await cv()).items).toEqual(expect.arrayContaining([
    expect.objectContaining({title: 'Team dashboard', start_date: '2023-02', end_date: '2024'}),
  ]));
});

test('a legacy multi-source message reports partial failure and retries only the unfinished action', async ({page}) => {
  test.setTimeout(120_000);
  const {account, cvId} = await setupChatScenario(page);
  const opened=await page.request.post('/api/v1/cv/conversations',{headers:account.headers,
    data:{cv_id:cvId,mutation_id:crypto.randomUUID()}});
  expect(opened.ok()).toBeTruthy();
  const id=(await opened.json()).id;
  async function post(text:string,command?:string) {
    const current=await readChat(account,cvId);
    const response=await page.request.post(`/api/v1/cv/conversations/${id}/messages`,{headers:account.headers,
      data:{text,command,expected_revision:current.revision,mutation_id:crypto.randomUUID()}});
    expect(response.ok()).toBeTruthy();
    await expect.poll(async()=>(await readChat(account,cvId)).messages.flatMap(m=>m.actions).some(a=>a.status==='pending'),{timeout:35_000}).toBe(false);
  }
  await post('Review my CV.','review');
  expect((await readChat(account,cvId)).active_question?.title).toBe('Team dashboard');
  const text = chatAnswer + ' I cannot clarify my internship yet. SYNTHETIC_SECOND_ACTION_FAILURE';
  await post(text);
  await page.goto(`/cv?review=${cvId}`);
  await expect(page.getByRole('button',{name:'Try again',exact:true})).toBeVisible();
  const conversation = await readChat(account, cvId);
  const actions = conversation.messages.flatMap(message => message.actions).filter(action => action.kind === 'clarify');
  expect(actions.filter(action => action.status === 'saved')).toHaveLength(1);
  expect(actions.filter(action => action.status === 'failed')).toHaveLength(1);
  const failed = actions.find(action => action.status === 'failed')!;
  const before = await (await account.get(`/api/v1/cv/${cvId}`)).json();
  const projectAnswer = before.clarifications.find((question: {item_id: string}) => question.item_id === actions.find(action => action.status === 'saved')!.item_id);
  expect(before.skills.find((skill: {skill_id: string}) => skill.skill_id === 'skill:python')?.experience_months).toBe(6);
  const [retry] = await Promise.all([
    page.waitForResponse(response => response.request().method() === 'POST' && response.url().endsWith(`/actions/${failed.id}`)),
    page.getByRole('button', {name: 'Try again', exact: true}).click(),
  ]);
  expect(retry.ok()).toBeTruthy();
  expect(retry.request().postDataJSON()).toMatchObject({decision:'retry', expected_revision:conversation.revision});
  const accepted = await retry.json();
  expect(accepted.id).toBe(conversation.id);
  expect(accepted.revision).toBeGreaterThan(conversation.revision);
  await expect.poll(async () => (await readChat(account, cvId)).messages.flatMap(message => message.actions).find(action => action.id === failed.id)?.status, {timeout: 35_000}).toBe('failed');
  const after = await (await account.get(`/api/v1/cv/${cvId}`)).json();
  expect(after.clarifications.find((question: {id: string}) => question.id === projectAnswer.id)).toEqual(projectAnswer);
  const retried = await readChat(account, cvId);
  expect(retried.revision).toBeGreaterThanOrEqual(accepted.revision);
  expect(retried.messages.filter(message => message.role === 'user' && message.text === text)).toHaveLength(1);
  expect(retried.messages.flatMap(message => message.actions).find(action => action.id === failed.id)?.status).toBe('failed');
});
