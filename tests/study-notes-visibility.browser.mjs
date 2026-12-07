// Synthetic account/data only. Run against the production preview on :4181.
import { chromium } from '../.wrangler/qa/python/playwright/driver/package/index.mjs';
import assert from 'node:assert/strict';
const browser = await chromium.launch({ headless: true, channel: 'msedge' });
const ink = { strokes: [{ id: 'line', color: '#6366f1', width: 4, points: [[40, 40, 0.5], [100, 60, 0.5], [180, 50, 0.5]] }], eraserMasks: [], baseWidth: 800, calcSpaceHeight: 100 };
try {
  for (const width of [390, 1280]) {
    const context = await browser.newContext({ viewport: { width, height: 1000 }, serviceWorkers: 'block' });
    const writes = [], reads = [], errors = [], notes = new Map();
    await context.route(url => ['fonts.googleapis.com', 'fonts.gstatic.com'].includes(url.hostname), route => route.abort());
    await context.route('**/api/**', async route => {
      const request = route.request(), url = new URL(request.url()), path = url.pathname;
      if (request.method() !== 'GET') {
        const body = request.postDataJSON(); writes.push({ path, body });
        if (body?.typed_notes !== undefined) notes.set(path.includes('/saved/') ? 'saved' : path.includes('/collections/') ? 'contributing' : 'owned', body.typed_notes);
        return route.fulfill({ json: { status: 'ok', seq: 1, notes_seq: 1 } });
      }
      reads.push(path);
      if (path.endsWith('/image')) return route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="200"><rect width="800" height="200" fill="white"/></svg>' });
      if (path.endsWith('/draw')) return route.fulfill({ json: ink });
      const collection = { id: 'c1', title: '顯示測試集', can_contribute: true, visibility: 'public', lifecycle: 'active' };
      let data = { items: [], collections: [], subscriptions: [], keys: [], memberships: {} };
      const item = id => ({ id, user_id: 'reader', source: '筆記測試 ' + id, image_url: 'fixture', status: 'unsolved', review_count: 0, keywords: '[]', draw_data: JSON.stringify(ink), typed_notes: notes.get('owned') || '原本的文字筆記', draw_seq: 0, notes_seq: 0, vector_clock: '{"seq":0}' });
      if (path === '/api/auth/me') data = { user: { id: 'reader', name: '測試讀者' } };
      else if (path === '/api/taxonomy') data = { tree: [], customNodes: [], counts: {} };
      else if (path === '/api/me/public-profile') data = { profile: { display_name: '測試讀者' } };
      else if (path === '/api/my/collections') data = { collections: [collection] };
      else if (path === '/api/search') {
        const origin = url.searchParams.get('contributing') ? 'shared' : url.searchParams.get('origin'), id = url.searchParams.has('offset') ? 'q2' : 'q1';
        data = { items: [{ id, origin, title: '筆記測試 ' + id, collection_id: origin === 'shared' ? 'c1' : null, ...(origin === 'owned' ? { problem: item(id) } : {}) }], next_offset: id === 'q1' ? 1 : null, scope: origin === 'shared' ? 'shared' : 'mine', cache_version: '1' };
      } else if (path.startsWith('/api/problems/')) data = { item: item(path.split('/').at(-1)) };
      else if (/^\/api\/saved\/q[12]$/.test(path)) data = {
        saved: { id: path.split('/').at(-1), entry_id: 'e1', status: 'unsolved', review_count: 0, row_version: 1 },
        snapshot: { source_title: '筆記測試', collection_title: collection.title, provider_public_name: '老師' },
        workspace: { draw_asset_id: 'ink', draw_seq: 0, notes_seq: 0, typed_notes: notes.get('saved') || '原本的文字筆記' },
        layers: [{ layer_origin_key: 'ref', author_display: '老師', typed_notes: '參考解法', draw_asset_id: 'ink' }], source: { available: false },
      };
      else if (/^\/api\/collections\/c1\/items\/q[12]$/.test(path)) data = {
        collection, entry: { id: path.split('/').at(-1), generation: 1 }, source: { id: 'original', source: '筆記測試', contributor_id: 'teacher', provider_name: '老師' },
        layers: [{ id: 'mine', user_id: 'reader', author_display: '我', typed_notes: notes.get('contributing') || '原本的文字筆記', has_draw: true, draw_seq: 0, notes_seq: 0 }, { id: 'ref', user_id: 'teacher', author_display: '老師', typed_notes: '參考解法', has_draw: true }],
        capabilities: { can_contribute: true, can_save: true },
      };
      return route.fulfill({ json: data });
    });
    const page = await context.newPage(); page.on('pageerror', error => errors.push(String(error)));
    const first = () => page.locator('[data-problem-id="q1"]');
    const textarea = card => card.locator('textarea');
    async function setGlobal(visible) {
      if (width < 1024) await page.getByRole('button', { name: '開啟刷題側邊欄', exact: true }).click();
      const control = page.getByRole('switch', { name: '顯示筆記', exact: true });
      if ((await control.getAttribute('aria-checked') === 'true') !== visible) await control.click();
      assert.equal(await control.getAttribute('aria-checked'), String(visible));
      if (width < 1024) await page.getByRole('button', { name: '關閉章節導航與篩選', exact: true }).click();
    }
    async function waitInk(visible) {
      await page.waitForFunction(visible => {
        const canvases = document.querySelectorAll('[data-problem-id="q1"] canvas'), canvas = canvases[canvases.length - 1];
        if (!canvas || !canvas.width || !canvas.height) return false;
        return canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data.some((value, i) => i % 4 === 3 && value > 0) === visible;
      }, visible);
    }
    for (const source of ['owned', 'saved', 'contributing']) {
      const url = 'http://127.0.0.1:4181/study?source=' + source + (source === 'contributing' ? '&collection_id=c1' : '');
      await page.goto(url); await page.waitForLoadState('networkidle');
      // The previous source ended hidden: newly loaded source cards follow it.
      if (source !== 'owned') await textarea(first()).waitFor({ state: 'hidden' });
      await setGlobal(true); await textarea(first()).waitFor({ state: 'visible' });
      await waitInk(true);
      const beforeWrites = writes.length, beforeReads = reads.length;
      await setGlobal(false); await textarea(first()).waitFor({ state: 'hidden' });
      await waitInk(false);
      if (source !== 'owned') assert.equal(await first().locator('summary').filter({ hasText: '參考解法' }).isVisible(), false);
      if (source === 'saved') await first().getByText('來源目前無法存取；你的已存版本與訂正仍保留。', { exact: true }).waitFor({ state: 'visible' });
      await page.waitForLoadState('networkidle');
      assert.equal(reads.length, beforeReads, 'visibility does not refetch the list or work');
      assert.equal(writes.length, beforeWrites, 'visibility never writes question content');
      if (source === 'owned') {
        if (width < 1024) await page.getByRole('button', { name: '開啟刷題側邊欄', exact: true }).click();
        await page.screenshot({ path: `.wrangler/qa/study-notes-visibility-${width}.png` });
        if (width < 1024) await page.getByRole('button', { name: '關閉章節導航與篩選', exact: true }).click();
      }
      await page.getByRole('button', { name: '載入更多題目', exact: true }).click(); await page.waitForLoadState('networkidle');
      const second = page.locator('[data-problem-id="q2"]');
      await textarea(second).waitFor({ state: 'hidden' });
      await first().getByRole('button', { name: '顯示筆記', exact: true }).click();
      await textarea(first()).waitFor({ state: 'visible' }); await textarea(second).waitFor({ state: 'hidden' });
      await waitInk(true);
      await setGlobal(true); await textarea(second).waitFor({ state: 'visible' });
      await first().getByRole('button', { name: '隱藏筆記', exact: true }).click(); await textarea(first()).waitFor({ state: 'hidden' });
      await setGlobal(false); await setGlobal(true); await textarea(first()).waitFor({ state: 'visible' });
      assert.equal(await textarea(first()).inputValue(), '原本的文字筆記');
      // Hide with an autosave pending: content and sync UI must survive.
      const saved = page.waitForRequest(request => request.method() !== 'GET' && request.postData()?.includes('尚未送出的文字'));
      await textarea(first()).fill('尚未送出的文字');
      await first().getByRole('button', { name: '隱藏筆記', exact: true }).click();
      await textarea(first()).waitFor({ state: 'hidden' }); await saved;
      await first().locator('[data-work-sync-status]').waitFor({ state: 'visible' });
      await first().getByRole('button', { name: '顯示筆記', exact: true }).click();
      assert.equal(await textarea(first()).inputValue(), '尚未送出的文字');
      await setGlobal(false); await page.reload(); await page.waitForLoadState('networkidle');
      await textarea(first()).waitFor({ state: 'hidden' });
      assert.equal(JSON.parse(await page.evaluate(() => localStorage.getItem('redolve-preferences'))).state.notesVisible, false);
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      console.log('PASS unified notes visibility, per-card override, new rows, draft and device persistence', width, source);
    }
    assert.deepEqual(errors, []); await context.close();
  }
} finally { await browser.close(); }
