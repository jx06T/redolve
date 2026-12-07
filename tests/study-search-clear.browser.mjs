// Run against Vite preview on :4181. No real account or backend data is used.
import { chromium } from '../.wrangler/qa/python/playwright/driver/package/index.mjs';
import assert from 'node:assert/strict';

const browser = await chromium.launch({ headless: true, channel: 'msedge' });
const filterKeys = ['q', 'topic_id', 'subject_id', 'status', 'tag', 'exclude_self', 'starred'];
try {
  for (const width of [390, 1280]) for (const source of ['owned', 'saved', 'contributing']) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: width === 390, isMobile: width === 390, serviceWorkers: 'block' });
    await context.addInitScript(() => {
      Object.defineProperty(navigator, 'standalone', { value: true });
      const matchMedia = window.matchMedia.bind(window);
      window.matchMedia = query => {
        const result = matchMedia(query);
        if (query === '(display-mode: standalone)') Object.defineProperty(result, 'matches', { value: true });
        return result;
      };
    });
    const calls = [], errors = [];
    const collection = { id: 'c1', title: '測試共用集', can_contribute: true, is_owner: true, visibility: 'public', lifecycle: 'active' };
    const problem = { id: 'q1', user_id: 'reader', source: '向量講義', image_url: 'fixture', status: 'unsolved', review_count: 0, starred: 1, keywords: '[]', draw_data: null, notes_seq: 0, vector_clock: '{"seq":0}', created_at: '2026-12-07' };
    await context.route(url => ['fonts.googleapis.com', 'fonts.gstatic.com'].includes(url.hostname), route => route.abort());
    await context.route('**/api/**', route => {
      const url = new URL(route.request().url()), path = url.pathname;
      if (path.endsWith('/image')) return route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="250"><rect width="800" height="250" fill="white"/></svg>' });
      let data = { items: [], keys: [], memberships: {}, collections: [], subscriptions: [] };
      if (path === '/api/auth/me') data = { user: { id: 'reader', name: '測試讀者' } };
      else if (path === '/api/taxonomy') data = { tree: [{ id: 'math', label: '數學', children: [{ id: 'vector', label: '向量', children: [] }] }], customNodes: [], counts: {} };
      else if (path === '/api/my/collections') data = { collections: [collection] };
      else if (path === '/api/me/public-profile') data = { profile: { display_name: '測試讀者' } };
      else if (path === '/api/search') {
        calls.push(Object.fromEntries(url.searchParams));
        data = { items: [{ id: 'q1', origin: source === 'contributing' ? 'shared' : source, title: problem.source, collection_id: source === 'contributing' ? 'c1' : null, topic_id: 'vector', is_starred: 1, ...(source === 'owned' ? { problem } : {}) }], next_offset: null, scope: source === 'contributing' ? 'shared' : 'mine', cache_version: '1' };
      } else if (path === '/api/saved/q1') data = { saved: { id: 'q1', entry_id: 'e1', status: 'unsolved', review_count: 0, row_version: 1, starred: 1, current_snapshot_id: 's1' }, snapshot: { source_title: problem.source, collection_title: collection.title, provider_public_name: '老師' }, workspace: { draw_asset_id: null, draw_seq: 0, notes_seq: 0, typed_notes: '' }, layers: [], source: { available: true } };
      else if (path === '/api/collections/c1/items/q1') data = { collection, entry: { id: 'q1', generation: 1 }, progress: { status: 'unsolved', review_count: 0, row_version: 0, starred: 1 }, source: { ...problem, contributor_id: 'teacher', provider_name: '老師' }, layers: [], capabilities: { can_contribute: true, can_save: true } };
      return route.fulfill({ json: data });
    });
    const page = await context.newPage();
    page.on('pageerror', error => errors.push(String(error)));
    const scope = new URLSearchParams({ source, subject_id: 'math', topic_id: 'vector', status: 'unsolved', tag: '講義', starred: 'yes', q: '向量的內積' });
    if (source === 'contributing') { scope.set('collection_id', 'c1'); scope.set('exclude_self', 'yes'); }
    if (source === 'owned' && width === 1280) scope.set('view', 'full');
    await page.goto('http://127.0.0.1:4181/search?' + scope);
    await page.waitForLoadState('networkidle');
    const target = page.getByRole('link', { name: '前往刷題', exact: true });
    const link = new URL(await target.getAttribute('href'), page.url());
    assert.equal(link.searchParams.get('from'), 'search');
    assert.equal(link.searchParams.get('q'), '向量的內積');
    assert.equal(link.searchParams.has('view'), false);
    await target.click();
    await page.waitForLoadState('networkidle');
    const clear = page.getByRole('button', { name: '清除搜尋篩選', exact: true });
    await clear.waitFor({ state: 'visible' });
    await page.reload(); await page.waitForLoadState('networkidle');
    await clear.waitFor({ state: 'visible' });
    assert(await page.getByText('搜尋篩選：向量的內積', { exact: true }).isVisible());
    if (source === 'owned') await page.screenshot({ path: `.wrangler/qa/study-search-clear-${width}.png` });
    await clear.click(); await page.waitForLoadState('networkidle');
    const cleared = new URL(page.url()).searchParams;
    assert.equal(cleared.get('source'), source);
    assert.equal(cleared.get('collection_id'), source === 'contributing' ? 'c1' : null);
    for (const key of [...filterKeys, 'from', 'view', 'focus']) assert.equal(cleared.has(key), false, key);
    assert.equal(await clear.count(), 0);
    const latest = calls.filter(call => !call.metadata_only).at(-1);
    for (const key of ['q', 'topic_id', 'status', 'tag', 'starred', 'exclude_self']) assert(!latest[key], `cleared ${key} must not reach the backend`);
    assert.equal(latest.exclude_archived, 'yes', 'standard study still excludes archived questions');
    await page.reload(); await page.waitForLoadState('networkidle');
    assert.equal(await clear.count(), 0, 'PWA reopen must not restore cleared search conditions');
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    // A search without text still carries filters; ordinary study topic links do not show this notice.
    if (source === 'owned') {
      await page.goto('http://127.0.0.1:4181/search?source=owned&topic_id=vector'); await page.waitForLoadState('networkidle');
      await page.getByRole('link', { name: '前往刷題', exact: true }).click(); await clear.waitFor({ state: 'visible' });
      await clear.click(); await page.waitForLoadState('networkidle');
      await page.goto('http://127.0.0.1:4181/study?source=owned&topic_id=vector'); await page.waitForLoadState('networkidle');
      assert.equal(await clear.count(), 0);
      await page.goto('http://127.0.0.1:4181/study?source=owned&q=older-link'); await clear.waitFor({ state: 'visible' });
      await clear.click(); await page.waitForLoadState('networkidle'); assert(!new URL(page.url()).searchParams.has('q'));
    }
    assert.deepEqual(errors, []);
    await context.close();
    console.log('PASS standalone search-to-study clear and reload', width, source);
  }
} finally { await browser.close(); }
