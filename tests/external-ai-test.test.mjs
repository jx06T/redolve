import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { Miniflare, Log, LogLevel } from 'miniflare';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';

const { outputFiles: workerFiles } = await build({ entryPoints: ['worker/index.ts'], bundle: true, format: 'esm', platform: 'browser', target: 'es2022', write: false, logLevel: 'silent' });
const base = '/api/v1/test';
const config = { modules: true, script: workerFiles[0].text, compatibilityDate: '2025-04-01', compatibilityFlags: ['nodejs_compat'],
  log: new Log(LogLevel.NONE), host: '127.0.0.1', port: 0, ratelimits: { EXTERNAL_AI_TEST_LIMITER: { namespace_id: '94272503', simple: { limit: 60, period: 60 } } } };
const runCurl = promisify(execFile);

test('anonymous isolated test endpoints through the Worker HTTP server', async t => {
  // No D1, R2, KV, API key, or network AI bindings exist in this test runtime.
  const worker = new Miniflare({ ...config, bindings: { EXTERNAL_AI_TEST_ENABLED: 'true' } });
  try {
    const url = await worker.ready;
    const call = (path, init) => fetch(new URL(base + path, url), init);
    const checkHeaders = response => {
      assert.equal(response.headers.get('cache-control'), 'no-store');
      assert.equal(response.headers.get('x-robots-tag'), 'noindex, nofollow');
      assert.ok(response.headers.get('x-request-id'));
    };
    await t.test('index and fresh health with matching identifiers, even after conditional requests', async () => {
      const index = await call(''); checkHeaders(index); assert.equal(index.status, 200);
      assert.match(await index.text(), /questions\/test-030\?format=html/);
      const first = await call('/health'), second = await call('/health', { headers: { 'If-None-Match': '"test"' } });
      const a = await first.json(), b = await second.json();
      assert.equal(a.version, 'test-v1'); assert.equal(a.service, 'Redolve'); assert.equal(a.ok, true);
      assert.equal(a.requestId, first.headers.get('x-request-id')); assert.notEqual(a.requestId, b.requestId);
      assert.equal(second.status, 200); assert.ok(Number.isFinite(Date.parse(b.timestamp))); checkHeaders(second);
      const head = await call('/health', { method: 'HEAD' }); assert.equal(head.status, 200); assert.equal(await head.text(), ''); checkHeaders(head);
    });
    await t.test('echo safely handles Unicode, escapes, empty keys, duplicates and request limits', async () => {
      const params = new URLSearchParams([['message', '繁體中文 θ + &=<>'], ['tag', 'A'], ['tag', ''], ['empty', ''], ['__proto__', 'literal'], ['', 'empty-name']]);
      const response = await call('/echo?' + params), result = await response.json();
      assert.equal(result.method, 'GET'); assert.equal(result.body, null);
      assert.equal(result.params.message, '繁體中文 θ + &=<>'); assert.deepEqual(result.params.tag, ['A', '']);
      assert.equal(result.params.empty, ''); assert.equal(result.params.__proto__, 'literal'); assert.equal(result.params[''], 'empty-name');
      checkHeaders(response); assert.equal((await call('/echo?message=' + 'x'.repeat(8200))).status, 400);
      assert.equal((await call('/echo?' + Array.from({ length: 101 }, (_, i) => `a${i}=1`).join('&'))).status, 400);
    });
    await t.test('formats are distinct, complete, static, and use UTF-8', async () => {
      for (const [format, mime] of Object.entries({ json: 'application/json', text: 'text/plain', markdown: 'text/markdown', html: 'text/html' })) {
        const response = await call('/format?format=' + format); assert.equal(response.status, 200); checkHeaders(response);
        assert.equal(response.headers.get('content-type'), mime + '; charset=utf-8');
        const body = await response.text();
        for (const value of ['繁體中文', 'Physics', '123.45', 'false', 'sin', 'Second line', 'completed', 'table', 'requestId']) assert.ok(body.includes(value), `${format}: ${value}`);
        if (format === 'html') assert.ok(!body.includes('<script'));
      }
      assert.equal((await call('/format?format=xml')).status, 400);
    });
    await t.test('filter, cursor, ID traversal, long notes and HTML links', async () => {
      const seen = []; let cursor = '0';
      do {
        const response = await call(`/questions?subject=math&limit=5&cursor=${cursor}`), page = await response.json();
        assert.equal(page.total, 12); assert.ok(page.items.every(item => item.subject === 'math'));
        seen.push(...page.items.map(item => item.id)); cursor = page.nextCursor;
        assert.equal(page.hasMore, cursor !== null);
      } while (cursor !== null);
      assert.equal(seen.length, 12); assert.equal(new Set(seen).size, 12);
      const found = await (await call('/questions?subject=math&status=resolved&q=' + encodeURIComponent('三角恆等式'))).json();
      assert.deepEqual(found.items.map(item => item.id), ['test-001']);
      assert.equal((await (await call('/questions?limit=30')).json()).items.length, 30);
      assert.equal((await (await call('/questions/test-001')).json()).item.content.correctAnswer, '±4/5');
      const detail = await (await call('/questions/test-030')).json(); assert.ok(detail.item.personal.correctionNotes.length >= 3000);
      for (const format of ['text', 'markdown', 'html']) {
        const body = await (await call(`/questions/test-030?format=${format}`)).text();
        for (const marker of ['LONG-NOTE-BEGIN', 'LONG-NOTE-MIDDLE', 'SECTION-24', 'LONG-NOTE-END']) assert.ok(body.includes(marker));
      }
      const html = await (await call('/questions?limit=1&format=html')).text();
      assert.match(html, /href="\/api\/v1\/test\/questions\/test-001\?format=html"/);
      assert.match(html, /limit=1&amp;format=html&amp;cursor=1/);
      for (const invalid of ['limit=31', 'limit=-1', 'cursor=abc', 'cursor=-1']) assert.equal((await call('/questions?' + invalid)).status, 400);
      assert.equal((await call('/questions/test-999')).status, 404);
    });
    await t.test('PNG is fixed and real; explicit error statuses, method and route failures', async () => {
      const image = await call('/image'), bytes = Buffer.from(await image.arrayBuffer());
      assert.equal(image.headers.get('content-type'), 'image/png'); checkHeaders(image);
      assert.deepEqual(bytes.subarray(0, 8), Buffer.from([137,80,78,71,13,10,26,10]));
      assert.equal(bytes.readUInt32BE(16), 900); assert.equal(bytes.readUInt32BE(20), 520);
      assert.deepEqual(Buffer.from(await (await call('/image')).arrayBuffer()), bytes);
      for (const status of [400, 401, 404, 429, 500]) {
        const response = await call('/error?status=' + status); assert.equal(response.status, status); checkHeaders(response);
        const data = await response.json(); assert.equal(data.ok, false); assert.ok(data.error.code && data.error.message); assert.ok(!data.error.stack);
      }
      const blocked = await call('/questions', { method: 'POST' }); assert.equal(blocked.status, 405); checkHeaders(blocked);
      assert.equal((await call('/nonexistent')).status, 404);
    });
    await t.test('curl exercises all public HTTP endpoints', async () => {
      const endpoints = ['', '/health', '/echo?message=hello&number=123', '/format?format=json', '/format?format=text', '/format?format=markdown', '/format?format=html', '/questions?subject=math&limit=5&cursor=0', '/questions/test-001', '/questions/test-030?format=html', '/image', ...[400,401,404,429,500].map(status => `/error?status=${status}`)];
      for (const endpoint of endpoints) {
        const { stdout } = await runCurl(process.platform === 'win32' ? 'curl.exe' : 'curl', ['-sS', '--max-time', '10', '-o', process.platform === 'win32' ? 'NUL' : '/dev/null', '-w', '%{http_code} %{content_type} %{size_download}', '-H', 'CF-Connecting-IP: 192.0.2.11', new URL(base + endpoint, url).href]);
        const expected = endpoint.startsWith('/error?status=') ? endpoint.split('=')[1] : '200';
        assert.ok(stdout.startsWith(expected + ' '), `${endpoint}: ${stdout}`);
        t.diagnostic(`curl ${endpoint || '/'} -> ${stdout}`);
      }
    });
  } finally { await worker.dispose(); }
});

test('HTTP methods, JSON bodies, Authorization header and CORS through the Worker', async t => {
  const worker = new Miniflare({ ...config, bindings: { EXTERNAL_AI_TEST_ENABLED: 'true' } });
  try {
    const url = await worker.ready;
    const call = (path, init) => fetch(new URL(base + path, url), init);
    const body = { message: '繁體中文 + &=<>', number: 123, nested: { active: true }, array: [1, null] };
    const headers = { 'Content-Type': 'application/json; charset=utf-8' };
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      const response = await call('/echo?tag=A&tag=B&empty=', { method, headers, body: JSON.stringify(body) });
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      const result = await response.json();
      assert.equal(result.ok, true); assert.equal(result.method, method);
      assert.deepEqual(result.params, { tag: ['A', 'B'], empty: '' }); assert.deepEqual(result.body, body);
      assert.equal(result.requestId, response.headers.get('x-request-id')); assert.ok(Number.isFinite(Date.parse(result.timestamp)));
    }
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      const response = await call('/echo', { method }); assert.equal(response.status, 200);
      assert.equal((await response.json()).body, null);
    }
    const arrayResponse = await call('/echo', { method: 'POST', headers, body: '[1, false, null]' });
    assert.deepEqual((await arrayResponse.json()).body, [1, false, null]);
    const invalid = await call('/echo', { method: 'POST', headers, body: '{invalid' });
    assert.equal(invalid.status, 400); assert.equal((await invalid.json()).error.code, 'INVALID_JSON');
    const unsupported = await call('/echo', { method: 'PUT', body: 'plain text' }); assert.equal(unsupported.status, 415);
    const oversized = await call('/echo', { method: 'PATCH', headers, body: JSON.stringify('x'.repeat(65536)) }); assert.equal(oversized.status, 413);
    const chunked = new ReadableStream({ start(controller) {
      controller.enqueue(new TextEncoder().encode('"' + 'x'.repeat(32768)));
      controller.enqueue(new TextEncoder().encode('x'.repeat(32768) + '"'));
      controller.close();
    } });
    const chunkedResponse = await call('/echo', { method: 'POST', headers, body: chunked, duplex: 'half' });
    assert.equal(chunkedResponse.status, 413);
    const blocked = await call('/questions', { method: 'DELETE' }); assert.equal(blocked.status, 405);
    for (const authorization of [undefined, 'Bearer wrong-token', 'Basic redolve-test-token', 'Bearer redolve-test-token other']) {
      const response = await call('/auth', authorization ? { headers: { Authorization: authorization } } : undefined);
      assert.equal(response.status, 401); assert.match(response.headers.get('www-authenticate'), /^Bearer/);
      const raw = await response.text(); assert.equal(JSON.parse(raw).ok, false); assert.ok(!raw.includes('redolve-test-token') && !raw.includes('wrong-token'));
    }
    const authorized = await call('/auth', { headers: { Authorization: 'Bearer redolve-test-token' } });
    assert.equal(authorized.status, 200); assert.equal(authorized.headers.get('cache-control'), 'no-store');
    const raw = await authorized.text(); assert.equal(JSON.parse(raw).authenticated, true); assert.ok(!raw.includes('redolve-test-token'));
    assert.equal((await call('/auth', { method: 'POST', headers: { Authorization: 'Bearer redolve-test-token' } })).status, 405);
    for (const [path, method, header] of [['/echo', 'PATCH', 'content-type'], ['/auth', 'GET', 'authorization']]) {
      const response = await call(path, { method: 'OPTIONS', headers: { Origin: 'https://test.invalid', 'Access-Control-Request-Method': method, 'Access-Control-Request-Headers': header } });
      assert.equal(response.status, 204); assert.equal(response.headers.get('access-control-allow-origin'), '*');
      assert.match(response.headers.get('access-control-allow-methods'), new RegExp(method));
      assert.ok(response.headers.get('access-control-allow-headers').toLowerCase().includes(header));
    }
    const curl = process.platform === 'win32' ? 'curl.exe' : 'curl';
    for (const method of ['GET', 'POST', 'PUT', 'PATCH', 'DELETE']) {
      const args = ['-sS', '--max-time', '10', '-X', method];
      if (method !== 'GET') args.push('-H', 'Content-Type: application/json', '--data-binary', '{"message":"hello","number":123}');
      const { stdout } = await runCurl(curl, [...args, new URL(base + '/echo?message=hello', url).href]);
      const result = JSON.parse(stdout); assert.equal(result.ok, true); assert.equal(result.method, method);
      assert.deepEqual(result.body, method === 'GET' ? null : { message: 'hello', number: 123 });
      t.diagnostic(`curl ${method} /echo -> OK`);
    }
    const authUrl = new URL(base + '/auth', url).href;
    for (const [header, status] of [[[], '401'], [['-H', 'Authorization: Bearer wrong-token'], '401'], [['-H', 'Authorization: Bearer redolve-test-token'], '200']]) {
      const { stdout } = await runCurl(curl, ['-sS', '--max-time', '10', '-o', process.platform === 'win32' ? 'NUL' : '/dev/null', '-w', '%{http_code}', ...header, authUrl]);
      assert.equal(stdout, status);
      t.diagnostic(`curl GET /auth -> ${stdout}`);
    }
  } finally { await worker.dispose(); }
});

test('flag disables every route; limiter rejects safely', async () => {
  const { outputFiles } = await build({ entryPoints: ['worker/routes/externalAiTest.ts'], bundle: true, format: 'esm', platform: 'node', write: false, logLevel: 'silent' });
  const { externalAiTest } = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].text).toString('base64'));
  let calls = 0;
  const limiter = { limit: async () => { calls++; return { success: false }; } };
  for (const endpoint of ['', '/health', '/image', '/questions/test-001', '/error?status=500']) {
    const response = await externalAiTest(new Request('https://test.invalid' + base + endpoint), { EXTERNAL_AI_TEST_ENABLED: 'false', EXTERNAL_AI_TEST_LIMITER: limiter });
    assert.equal(response.status, 404); assert.equal((await response.json()).error.code, 'TEST_DISABLED');
    assert.equal(response.headers.get('x-robots-tag'), 'noindex, nofollow');
  }
  assert.equal(calls, 0);
  for (const [endpoint, init] of [['/echo', { method: 'POST', body: '{}' }], ['/auth', { headers: { Authorization: 'Bearer redolve-test-token' } }]]) {
    const response = await externalAiTest(new Request('https://test.invalid' + base + endpoint, init), { EXTERNAL_AI_TEST_ENABLED: 'false', EXTERNAL_AI_TEST_LIMITER: limiter });
    assert.equal(response.status, 404);
  }
  assert.equal(calls, 0);
  const response = await externalAiTest(new Request('https://test.invalid' + base + '/health'), { EXTERNAL_AI_TEST_ENABLED: 'true', EXTERNAL_AI_TEST_LIMITER: limiter });
  assert.equal(response.status, 429); assert.equal(response.headers.get('retry-after'), '60'); assert.equal(calls, 1);
  for (const [endpoint, init] of [['/echo', { method: 'PATCH', body: '{}' }], ['/auth', { headers: { Authorization: 'Bearer redolve-test-token' } }]]) {
    const limited = await externalAiTest(new Request('https://test.invalid' + base + endpoint, init), { EXTERNAL_AI_TEST_ENABLED: 'true', EXTERNAL_AI_TEST_LIMITER: limiter });
    assert.equal(limited.status, 429);
  }
  assert.equal(calls, 3);
});
