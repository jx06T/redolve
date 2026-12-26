// Run against the local production preview on port 4183.
import { chromium } from '../.wrangler/qa/python/playwright/driver/package/index.mjs';
import assert from 'node:assert/strict';
const browser = await chromium.launch({ headless: true, channel: 'msedge' });
try {
  const context = await browser.newContext({ viewport: { width: 1024, height: 960 }, serviceWorkers: 'block' });
  const requests = [], errors = []; let user = 'alice';
  await context.route(url => ['fonts.googleapis.com', 'fonts.gstatic.com'].includes(url.hostname), route => route.abort());
  await context.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname; let json = {};
    if (path.endsWith('/auth/me')) json = { user: { id: user, name: user } };
    else if (path.endsWith('/taxonomy')) json = { tree: [{ id: 'math', label: '數學', children: [] }], counts: {}, customNodes: [] };
    else if (path.endsWith('/practice/sessions')) {
      const body = route.request().postDataJSON(); requests.push(body);
      const id = `q${requests.length}`;
      json = { id: `session${requests.length}`, policy: 'mixed-v2', candidateCount: 100, questions: [{
        id, ref: { kind: 'owned', itemId: id }, revisionId: 'revision', sessionItemId: id,
        rowVersion: 1, sourceVersion: '1', confirmationStatus: 'confirmed', topicId: 'math', imageUrl: '/image',
        content: { ocrText: requests.length === 2 ? '請計算 $\\frac{2}{2}+1$' : '請計算 1+1', questionType: 'calculation', options: [], correctAnswer: { kind: 'text', text: '2' } },
        personal: { originalAnswer: null, errorReasons: [] },
      }] };
    }
    await route.fulfill({ json });
  });
  const page = await context.newPage(); page.on('pageerror', error => errors.push(error.message));
  await page.goto('http://127.0.0.1:4183/practice?subject=math', { waitUntil: 'networkidle' });
  const start = page.getByRole('button', { name: '開始練習', exact: true });
  await start.click();
  const sheet = page.locator('[data-practice-scratchpad]');
  const canvas = sheet.locator('canvas');
  const controls = page.getByRole('group', {name:'草稿操作'});
  await canvas.waitFor();
  const text = await sheet.getByText('請計算 1+1', {exact:true}).boundingBox();
  const box = await canvas.boundingBox();
  assert.ok(text.y >= box.y && text.y + text.height < box.y + box.height);
  await page.mouse.move(text.x, text.y + 8);
  await page.mouse.down();
  await page.mouse.move(text.x + 70, text.y + 10, {steps:8});
  await page.mouse.up();
  const clear = controls.getByTitle('清空筆跡，保留答案');
  assert.ok(await clear.isEnabled());
  await controls.getByText('延伸').click();
  assert.ok((await canvas.boundingBox()).height > box.height);
  await controls.getByText('復原').click();
  assert.ok(await clear.isDisabled());
  await controls.getByText('重做').click();
  assert.ok(await clear.isEnabled());
  await page.getByRole('button', { name: '離開練習', exact: true }).click();
  await start.click(); await page.getByRole('button', { name: '離開練習', exact: true }).waitFor();
  assert.deepEqual(requests[0].recentQuestionIds, []);
  assert.ok(await clear.isDisabled(), 'temporary ink stays with the original question');
  await sheet.locator('.katex .mfrac').first().waitFor();
  await page.getByLabel('本次答案').fill('2');
  await page.getByRole('button',{name:'查看答案',exact:true}).click();
  assert.equal(await page.getByLabel('本次答案').inputValue(),'2');
  assert.ok(await page.getByLabel('本次答案').evaluate(input=>input.readOnly));
  assert.deepEqual(requests[1].recentQuestionIds, ['q1']);
  await page.reload({ waitUntil: 'networkidle' });
  await start.click(); await page.getByRole('button', { name: '離開練習', exact: true }).waitFor();
  assert.deepEqual(requests[2].recentQuestionIds, ['q2', 'q1']);
  user = 'bob'; await page.reload({ waitUntil: 'networkidle' });
  await start.click(); await page.getByRole('button', { name: '離開練習', exact: true }).waitFor();
  assert.deepEqual(requests[3].recentQuestionIds, [], 'another account must have its own exposure history');
  assert.deepEqual(errors, []); console.log('Practice exposure history survives rounds and reload, with account isolation.');
  await context.close();
} finally { await browser.close(); }
