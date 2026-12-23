// Full journey in two phone browsers and one desktop, against the Firebase emulators.
import { chromium } from 'playwright-core';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';
import assert from 'node:assert/strict';

const shots = process.env.SHOTS;
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.svg': 'image/svg+xml' };
const server = createServer(async (q, r) => {
  const path = q.url.split('?')[0];
  const f = path === '/' ? '/index.html' : path;
  if (f === '/config.js') return r.end(`window.TRACKER={emulator:true,firebase:{apiKey:'demo',authDomain:'x',projectId:'demo-tracker',appId:'x'}}`);
  try { const b = await readFile('docs' + f); r.setHeader('content-type', types[extname(f)] || 'text/plain'); r.end(b); } catch { r.statusCode = 404; r.end(); }
}).listen(5055);
const browser = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const errors = [];
const open = async (size) => {
  const c = await browser.newContext({ viewport: size, acceptDownloads: true, bypassCSP: true });
  const p = await c.newPage();
  p.setDefaultTimeout(12000);
  p.on('pageerror', (e) => errors.push(e.message));
  await p.goto('http://127.0.0.1:5055/');
  return p;
};
const verify = async (email) => {
  const { oobCodes } = await (await fetch('http://127.0.0.1:9099/emulator/v1/projects/demo-tracker/oobCodes')).json();
  await fetch(oobCodes.filter((o) => o.email === email).pop().oobLink);
};
const join = async (p, email) => {
  await p.getByRole('button', { name: 'First time here' }).click();
  await p.fill('#email', email); await p.fill('#pw', 'correct-horse-9');
  await p.getByRole('button', { name: 'Create my access' }).click();
  await p.getByText('We sent a confirmation link').waitFor();
  await p.getByRole('button', { name: 'I have confirmed my email' }).click();
  await p.getByText('We sent a confirmation link').waitFor();
  await verify(email);
  await p.getByRole('button', { name: 'I have confirmed my email' }).click();
};
const phone = { width: 390, height: 844 };
const step = (s) => console.log('ok', s);
try {
  const ada = await open({ width: 1280, height: 850 });
  await join(ada, 'owner@test.com');
  await ada.setInputFiles('#seed', process.env.SEED || 'test/sample.json');
  await ada.getByRole('button', { name: 'Load master list' }).click();
  await ada.getByText('projects updated').waitFor(); step('owner sets up and loads the list');

  const ben = await open(phone);
  await join(ben, 'ben@test.com');
  await ben.getByText('is not on the team list').waitFor(); step('unlisted person is refused');

  const name = process.env.MEMBER || 'Ben';
  await ada.getByRole('button', { name: 'Team', exact: true }).click();
  await ada.locator('.team button', { hasText: name }).click();
  await ada.fill('#m-mail', 'Ben@Test.com');
  await ada.getByRole('button', { name: 'Save' }).click();
  await ada.getByText('ben@test.com').waitFor();
  await ben.getByRole('button', { name: 'Try again' }).click();
  await ben.getByRole('heading', { name: 'Assigned to me' }).waitFor(); step('admin grants access by email; member lands on own actions');
  await ben.getByRole('button', { name: 'Week', exact: true }).click();
  await ben.getByText('projects updated').waitFor();
  assert.equal(await ben.getByRole('button', { name: 'Team', exact: true }).count(), 0);

  await ada.getByRole('button', { name: 'Week', exact: true }).click();
  const row = (p) => p.locator('.row').first();
  await row(ada).locator('.progress').click();
  await ada.fill('#progress-text', 'Admin draft');
  await row(ben).locator('.progress').click();
  await ben.fill('#progress-text', 'Update from phone');
  await ben.getByRole('button', { name: 'Save' }).click();
  await row(ada).getByText('Update from phone').waitFor(); step('phone edit reaches desktop live');
  await ada.getByRole('button', { name: 'Save' }).click();
  await ada.getByText('updated this while you were writing').waitFor();
  await ada.getByRole('button', { name: 'Combine both' }).click();
  await ada.getByRole('button', { name: 'Save' }).click();
  await row(ben).getByText('Admin draft').waitFor();
  assert.match(await row(ben).locator('.progress').innerText(), /Update from phone[\s\S]*Admin draft/); step('simultaneous edits are not lost');

  await row(ada).getByRole('button', { name: 'Add next step' }).click();
  await ada.fill('#task-text', 'Call the partner <b>today</b>');
  await ada.locator('.person', { hasText: name }).click();
  await ada.fill('#task-due', '2020-01-01');
  await ada.getByRole('button', { name: 'Save' }).click();
  await ben.getByRole('button', { name: /My actions/ }).click();
  await ben.getByText('Call the partner <b>today</b>').waitFor();
  await ben.getByRole('heading', { name: /Overdue/ }).waitFor(); step('tagged step appears for the person in charge');
  if (shots) await ben.screenshot({ path: `${shots}/phone-actions.png` });
  await ben.getByRole('checkbox', { name: /Call the partner/ }).click();
  await ben.getByRole('heading', { name: /Done this week/ }).waitFor();
  await row(ada).locator('.step.done', { hasText: 'Call the partner' }).waitFor(); step('done state syncs');

  await ben.getByRole('checkbox', { name: /Call the partner/ }).click();
  await ben.getByRole('heading', { name: /Overdue/ }).waitFor();
  await ben.getByRole('checkbox', { name: /Call the partner/ }).click();
  await ben.locator('.toast', { hasText: 'Step marked done' }).waitFor();
  await ben.getByRole('button', { name: 'Undo' }).click();
  await ben.getByRole('heading', { name: /Overdue/ }).waitFor(); step('undo');
  await ben.getByRole('checkbox', { name: /Call the partner/ }).click();
  await row(ada).locator('.step.done', { hasText: 'Call the partner' }).waitFor();
  await row(ada).locator('.who', { hasText: 'Tag PIC' }).first().click();
  await ada.getByRole('menuitemcheckbox', { name }).click();
  await ada.getByRole('menuitem', { name: 'Done' }).click();
  await ben.locator('.cards .step').nth(1).waitFor(); step('PIC tagged in place');

  await ada.getByRole('button', { name: 'Next week' }).click();
  await ada.locator('.weekbar', { hasText: 'Upcoming' }).waitFor();
  await ada.locator('.step').first().waitFor();
  assert.equal(await ada.locator('.step.done').count(), 0); step('open steps carry forward, done ones stay behind');
  await row(ada).locator('.status', { hasText: 'Carried over' }).waitFor();
  await row(ada).locator('.progress', { hasText: 'Admin draft' }).waitFor(); step('unresolved progress moves to next week');
  await ada.getByRole('button', { name: 'Team', exact: true }).click();
  await ada.locator('#carry').click();
  await ada.getByRole('button', { name: 'Week', exact: true }).click();
  await row(ada).getByText('Add progress').waitFor(); step('automatic move can be switched off');
  await ada.getByRole('button', { name: 'Team', exact: true }).click();
  await ada.locator('#carry').click();
  await ada.getByRole('button', { name: 'Week', exact: true }).click();
  await row(ada).getByRole('button', { name: 'Mark resolved' }).click();
  await row(ada).locator('.status', { hasText: 'Resolved' }).waitFor();
  await ada.getByRole('button', { name: 'Next week' }).click();
  await row(ada).getByText('Add progress').waitFor(); step('resolved progress stops moving');
  await ada.getByRole('button', { name: 'Go to this week' }).click();
  await row(ada).locator('.progress', { hasText: 'Admin draft' }).waitFor();

  const dl = ada.waitForEvent('download');
  await ada.getByRole('button', { name: 'Export to Excel' }).click();
  await (await dl).saveAs(process.env.XLSX || '/tmp/tracker-export.xlsx'); step('Excel export');

  await ben.getByRole('button', { name: 'Week', exact: true }).click();
  await ben.locator('.proj').first().click();
  await ben.getByText('Weekly history').waitFor();
  assert.equal(await ben.getByRole('button', { name: 'Archive project' }).count(), 0);
  if (shots) await ben.screenshot({ path: `${shots}/phone-project.png` });
  for (const [who, tel] of [['Client One', '012-345 6789'], ['Client Two', '+60 3-1234 5678']]) {
    await ben.getByRole('button', { name: 'Add client PIC' }).click();
    await ben.fill('#c-name', who);
    if (who === 'Client One') { await ben.getByRole('button', { name: 'Save client PIC' }).click(); await ben.getByText('Enter a full phone number').waitFor(); }
    await ben.fill('#c-phone', tel);
    await ben.getByRole('button', { name: 'Save client PIC' }).click();
    await ben.locator('.contacts li', { hasText: who }).waitFor();
  }
  await row(ada).getByText('Client PIC: Client One +1').waitFor();
  assert.deepEqual(await ben.locator('.contacts a').evaluateAll((l) => l.map((a) => a.getAttribute('href'))), ['tel:0123456789', 'tel:+60312345678']);
  await ben.getByRole('button', { name: 'Remove Client Two' }).click();
  await row(ada).getByText('Client PIC: Client One', { exact: true }).waitFor();
  await ben.getByRole('button', { name: 'Undo' }).click();
  await row(ada).getByText('Client PIC: Client One +1').waitFor(); step('member adds several client PICs, removes one and undoes it');
  await ben.selectOption('#q-category', '+');
  await ben.fill('#q-category', 'Pilot scheme');
  await ben.getByRole('button', { name: 'Add', exact: true }).click();
  await row(ada).locator('.kind', { hasText: 'Pilot scheme' }).waitFor(); step('member adds a new category from a phone');
  await ben.getByRole('button', { name: 'Close', exact: true }).click();
  await ben.selectOption('#f-cat', 'Pilot scheme');
  assert.equal(await ben.locator('.row').count(), 1);
  await ben.selectOption('#f-cat', '');
  for (const p of [ada, ben]) assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no sideways scroll');

  await ada.getByRole('button', { name: 'Capacity', exact: true }).click();
  await ben.getByRole('button', { name: 'Capacity', exact: true }).click();
  const box = (p, unit) => p.locator('.cap-group input').nth(unit);
  await box(ben, 0).fill('1,250.5'); await box(ben, 0).press('Enter');
  await ada.locator('.totals .lead', { hasText: /,\d50\.5 MWac/ }).waitFor();
  await box(ada, 1).fill('abc'); await box(ada, 1).press('Enter');
  await ada.getByText('Enter a number only').waitFor();
  assert.equal(await box(ada, 1).inputValue(), '');
  await box(ada, 1).fill('1600'); await box(ada, 1).press('Enter');
  await ben.locator('.totals .lead', { hasText: '1,600 MWp' }).waitFor();
  await box(ada, 2).fill('77'); await box(ada, 2).press('Enter');
  await ben.locator('.totals .lead', { hasText: '77 MWh' }).waitFor(); assert.equal(await box(ada, 0).inputValue(), '1,250.5'); step('capacity syncs and totals update');
  assert.ok(await ben.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no sideways scroll');
  await ben.getByRole('button', { name: 'Week', exact: true }).click();
  await ada.getByRole('button', { name: 'Team', exact: true }).click();
  await ada.fill('#new-type', 'EPCC');
  await ada.locator('.list-editor').first().getByRole('button', { name: 'Add' }).click();
  await ada.locator('.list-editor li', { hasText: 'EPCC' }).waitFor();
  await ben.locator('.proj').first().click();
  await ben.selectOption('#q-type', 'EPCC');
  await ada.locator('.list-editor li', { hasText: /EPCC1 project/ }).waitFor(); step('admin adds a type and a member uses it');
  await ben.getByRole('button', { name: 'Close', exact: true }).click();
  await ada.locator('.team button', { hasText: name }).click();
  await ada.locator('dialog .check input').click();
  await ada.getByRole('button', { name: 'Save' }).click();
  await ada.getByText('Access removed').waitFor();
  await ben.reload();
  await ben.getByText('is not on the team list').waitFor(); step('removed member loses access');
  assert.deepEqual(errors, []);
  console.log('journey passed');
} catch (e) { console.error(e, errors); process.exitCode = 1; } finally { await browser.close(); server.close(); }
