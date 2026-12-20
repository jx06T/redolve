import { externalAiTestQuestions } from '../data/externalAiTestQuestions';
import { externalAiTestPngBase64 } from '../data/externalAiTestImage';
import type { Bindings } from '../types';

export const EXTERNAL_AI_TEST_PATH = '/api/v1/test';
type TestEnv = Pick<Bindings, 'EXTERNAL_AI_TEST_ENABLED' | 'EXTERNAL_AI_TEST_LIMITER'>;
type Format = 'json' | 'text' | 'markdown' | 'html';
type Metadata = { requestId: string; timestamp: string };
type Data = null | boolean | number | string | Data[] | { [key: string]: Data };

const formats = ['json', 'text', 'markdown', 'html'] as const;
const echoMethods = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'];
const authMethods = ['GET', 'HEAD', 'OPTIONS'];
const maxEchoBodyBytes = 64 * 1024;
// Public fictional credential used solely to verify Authorization header delivery.
const testToken = 'redolve-test-token';
const errorMessages: Record<number, [string, string]> = {
  400: ['TEST_BAD_REQUEST', '這是測試用的無效請求。'],
  401: ['TEST_UNAUTHORIZED', '這是測試用的未授權回應。'],
  404: ['TEST_NOT_FOUND', '這是測試用的找不到資源回應。'],
  429: ['TEST_TOO_MANY_REQUESTS', '這是測試用的速率限制回應。'],
  500: ['TEST_INTERNAL_ERROR', '這是刻意回傳的測試錯誤。'],
};

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]!));

function htmlPage(title: string, body: string) {
  return `<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>${escapeHtml(title)}</title><style>body{font-family:system-ui,sans-serif;max-width:1000px;margin:2rem auto;padding:0 1rem;line-height:1.6;color:#303947;background:#fafaf9}a{color:#5055a5;overflow-wrap:anywhere}table{border-collapse:collapse;width:100%}td,th{border:1px solid #dedee5;padding:.5rem;text-align:left;vertical-align:top}dt{font-weight:600}dd{margin:0 0 .6rem .8rem}pre{white-space:pre-wrap;overflow-wrap:anywhere;margin:.3rem 0;font:inherit}code{overflow-wrap:anywhere}section{border-bottom:1px solid #dedee5;padding-bottom:1rem}</style></head><body><h1>${escapeHtml(title)}</h1>${body}</body></html>`;
}

function htmlValue(data: Data): string {
  if (Array.isArray(data)) return data.length ? `<ol>${data.map(item => `<li>${htmlValue(item)}</li>`).join('')}</ol>` : '<code>[]</code>';
  if (data !== null && typeof data === 'object') return `<dl>${Object.entries(data).map(([key, value]) => `<dt>${escapeHtml(key)}</dt><dd>${htmlValue(value)}</dd>`).join('')}</dl>`;
  return `<pre>${escapeHtml(String(data))}</pre>`;
}

function textValue(data: Data, path = ''): string {
  if (Array.isArray(data) && data.length) return data.map((value, index) => textValue(value, `${path}[${index}]`)).join('\n');
  if (data !== null && typeof data === 'object' && Object.keys(data).length) {
    return Object.entries(data).map(([key, value]) => textValue(value, path ? `${path}.${key}` : key)).join('\n');
  }
  return `${path}: ${typeof data === 'string' ? data : JSON.stringify(data)}`;
}

/** Preserve literal Markdown and LaTeX in the values while keeping field names readable. */
function markdownBlock(value: string) {
  const length = Math.max(3, ...Array.from(value.matchAll(/`+/g), match => match[0].length + 1));
  const fence = '`'.repeat(length);
  return `${fence}text\n${value}\n${fence}`;
}

function markdownValue(data: Data, path = ''): string {
  if (Array.isArray(data) && data.length) {
    if (path === 'table') {
      const rows = data as { subject: string; correct: number; total: number }[];
      return ['### table', '| subject | correct | total |', '| --- | ---: | ---: |', ...rows.map(row => `| ${row.subject} | ${row.correct} | ${row.total} |`)].join('\n');
    }
    return data.map((value, index) => markdownValue(value, `${path}[${index}]`)).join('\n\n');
  }
  if (data !== null && typeof data === 'object' && Object.keys(data).length) {
    return Object.entries(data).map(([key, value]) => markdownValue(value, path ? `${path}.${key}` : key)).join('\n\n');
  }
  const value = typeof data === 'string' ? data : JSON.stringify(data);
  return `**${path}**\n\n${markdownBlock(value)}`;
}

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json; charset=utf-8' } });
}

function failure(meta: Metadata, status: number, code: string, message: string) {
  return json({ ok: false, error: { code, message }, ...meta }, status);
}

async function echo(request: Request, query: URLSearchParams, meta: Metadata): Promise<Response> {
  const params = new Map<string, string | string[]>();
  for (const [key, value] of query) {
    const prior = params.get(key);
    params.set(key, prior === undefined ? value : Array.isArray(prior) ? [...prior, value] : [prior, value]);
  }

  let body: unknown = null;
  if (request.body) {
    const tooLarge = () => failure(meta, 413, 'BODY_TOO_LARGE', 'JSON Request Body 最多 64 KiB。');
    if (Number(request.headers.get('Content-Length')) > maxEchoBodyBytes) return tooLarge();

    // Enforce the same bound even for requests without a Content-Length header.
    const reader = request.body.getReader();
    const decoder = new TextDecoder('utf-8', { fatal: true });
    let length = 0;
    let raw = '';
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        length += value.byteLength;
        if (length > maxEchoBodyBytes) {
          await reader.cancel();
          return tooLarge();
        }
        raw += decoder.decode(value, { stream: true });
      }
      raw += decoder.decode();
      if (length > 0) {
        const contentType = request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase();
        if (contentType !== 'application/json') return failure(meta, 415, 'UNSUPPORTED_MEDIA_TYPE', 'Request Body 須使用 application/json。');
        body = JSON.parse(raw);
      }
    } catch {
      return failure(meta, 400, 'INVALID_JSON', 'Request Body 必須是有效的 UTF-8 JSON。');
    } finally {
      reader.releaseLock();
    }
  }
  return json({ ok: true, method: request.method, params: Object.fromEntries(params), body, ...meta });
}

function auth(request: Request, meta: Metadata) {
  const token = /^Bearer +([^\s]+)$/i.exec(request.headers.get('Authorization') ?? '')?.[1];
  if (token === testToken) return json({ ok: true, authenticated: true, ...meta });
  const response = failure(meta, 401, 'TEST_UNAUTHORIZED', '缺少或無效的測試 Bearer 憑證。');
  response.headers.set('WWW-Authenticate', 'Bearer realm="redolve-test"');
  return response;
}

function formatted(data: Data, format: Format, title: string, links: { label: string; href: string }[] = []) {
  if (format === 'json') return json(data);
  const plainLinks = links.map(link => `${link.label}: ${link.href}`).join('\n');
  if (format === 'text') return new Response(`${title}\n\n${textValue(data)}${plainLinks ? `\n\n${plainLinks}` : ''}`, { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
  if (format === 'markdown') {
    const body = `# ${title}\n\n${markdownValue(data)}\n\n${links.map(link => `- [${link.label}](${link.href})`).join('\n')}`;
    return new Response(body, { headers: { 'Content-Type': 'text/markdown; charset=utf-8' } });
  }
  const nav = links.length ? `<nav><ul>${links.map(link => `<li><a href="${escapeHtml(link.href)}">${escapeHtml(link.label)}</a></li>`).join('')}</ul></nav>` : '';
  return new Response(htmlPage(title, nav + htmlValue(data)), { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
}

function formatExample(meta: Metadata) {
  return { ok: true, title: '繁體中文測試：錯題與訂正', english: 'Redolve external AI connectivity test',
    number: 123.45, boolean: true, inactive: false, formula: '$\\sin^2\\theta + \\cos^2\\theta = 1$',
    nested: { subject: 'math', progress: { completed: 3, total: 5 } }, array: ['數學', 'Physics', 42, false],
    multiline: '第一行：讀取題目。\nSecond line: inspect the evidence.\n第三行：確認答案。',
    table: [{ subject: 'math', correct: 3, total: 5 }, { subject: 'physics', correct: 2, total: 4 }], ...meta };
}

function indexPage() {
  const examples = [
    ['/health', '即時時間與每次不同的 requestId', 'JSON'],
    ['/echo?message=hello&number=123', '回傳 HTTP Method、Query Parameters 與 Body；支援 GET、POST、PUT、PATCH、DELETE', 'JSON'],
    ['/echo?message=%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87&tag=A&tag=B&empty=&symbol=%2B%26%3D%3C%3E', 'Unicode、重複參數、空值、特殊符號', 'JSON'],
    ['/auth', '測試 Authorization Header，Bearer 測試 token 為 redolve-test-token（需透過 HTTP 客戶端傳入 Header）', 'JSON'],
    ...formats.map(format => [`/format?format=${format}`, '相同範例資料以指定格式呈現', format.toUpperCase()]),
    ...formats.map(format => [`/questions?subject=math&limit=5&cursor=0&format=${format}`, '數學題目第一頁（共 12 題）', format.toUpperCase()]),
    ['/questions?subject=math&limit=5&cursor=5', '依前次 nextCursor 讀取下一頁', 'JSON'],
    ['/questions?status=resolved&q=%E4%B8%8D%E7%AD%89%E5%BC%8F&limit=5', '同時依狀態與關鍵字篩選', 'JSON'],
    ['/questions?limit=30', '一次取得全部 30 筆虛構題目', 'JSON'],
    ['/questions/test-001', '依清單回傳的 ID 查詢單題', 'JSON'],
    ...formats.map(format => [`/questions/test-030?format=${format}`, '數千字筆記，包含 LONG-NOTE-BEGIN／MIDDLE／END 測試標記', format.toUpperCase()]),
    ['/image', '固定虛構幾何題、繁體中文與訂正標註', 'PNG'],
    ...Object.keys(errorMessages).map(status => [`/error?status=${status}`, `刻意回傳 HTTP ${status}`, 'JSON']),
  ];
  const rows = examples.map(([path, purpose, format]) => { const href = escapeHtml(EXTERNAL_AI_TEST_PATH + path);
    return `<tr><td><a href="${href}">${escapeHtml(path)}</a></td><td>${escapeHtml(purpose)}</td><td>${escapeHtml(format)}</td></tr>`; }).join('');
  return htmlPage('Redolve 外部 AI 連線測試', `<p>只使用虛構資料，Echo 的寫入類 HTTP 方法只回傳收到的資料。Auth 使用公開的測試 token，其餘接口可匿名存取。每次回應都有新的 X-Request-Id；JSON、純文字、Markdown 與 HTML 資料回應也包含 requestId。</p><p>連續呼叫範例：先取得題目清單，讀取 nextCursor 或題目 id，再開啟下一頁或單題接口。subject 支援 math、physics、chemistry、english、biology、earth_science。status 支援 unsolved、resolved、archived。limit 預設 5，可設定 1 至 30；cursor 為從零開始的頁面位置。列表的 total 為套用篩選後的題數。</p><table><thead><tr><th>GET 路徑</th><th>用途</th><th>回應格式</th></tr></thead><tbody>${rows}</tbody></table><h2>HTTP Method 與 Header 測試</h2><p>對 Echo 發出 POST、PUT、PATCH 或 DELETE，可使用 Content-Type: application/json，最多 64 KiB。未提供 Body 時回傳 null。Auth 需使用 Authorization Header，正確憑證回傳 200，其餘回傳 401。</p>`);
}

function dispatch(path: string, url: URL, meta: Metadata): Response {
  const query = url.searchParams;
  if (path === '') return new Response(indexPage(), { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
  if (path === '/health') return json({ ok: true, service: 'Redolve', version: 'test-v1', ...meta });
  if (path === '/image') return new Response(Uint8Array.from(atob(externalAiTestPngBase64), char => char.charCodeAt(0)), { headers: { 'Content-Type': 'image/png' } });
  if (path === '/error') {
    const status = Number(query.get('status') ?? '400');
    const pair = errorMessages[status];
    if (!pair) return failure(meta, 400, 'INVALID_STATUS', 'status 必須為 400、401、404、429 或 500。');
    const response = failure(meta, status, ...pair);
    if (status === 429) response.headers.set('Retry-After', '60');
    return response;
  }
  const rawFormat = query.get('format') ?? 'json';
  if (!formats.some(format => format === rawFormat)) return failure(meta, 400, 'INVALID_FORMAT', 'format 必須為 json、text、markdown 或 html。');
  const format = rawFormat as Format;
  if (path === '/format') return formatted(formatExample(meta), format, 'Redolve 格式測試');
  if (path === '/questions') {
    const rawLimit = query.get('limit') ?? '5', rawCursor = query.get('cursor') ?? '0';
    const limit = Number(rawLimit), cursor = Number(rawCursor);
    if (!/^\d+$/.test(rawLimit) || !Number.isSafeInteger(limit) || limit < 1 || limit > 30 ||
      !/^\d+$/.test(rawCursor) || !Number.isSafeInteger(cursor)) return failure(meta, 400, 'INVALID_PAGINATION', 'limit 必須為 1–30 的整數，cursor 必須為非負整數。');
    const subject = query.get('subject'), status = query.get('status');
    const keyword = (query.get('q') ?? '').trim().normalize('NFKC').toLowerCase();
    const filtered = externalAiTestQuestions.filter(question => (!subject || question.subject === subject) && (!status || question.status === status) &&
      (!keyword || JSON.stringify(question).normalize('NFKC').toLowerCase().includes(keyword)));
    const items = filtered.slice(cursor, cursor + limit), hasMore = cursor + items.length < filtered.length;
    const nextCursor = hasMore ? String(cursor + items.length) : null;
    const links = items.map(question => ({ label: `讀取 ${question.id}`, href: `${EXTERNAL_AI_TEST_PATH}/questions/${question.id}?format=${format}` }));
    if (nextCursor) { const next = new URLSearchParams(query); next.set('cursor', nextCursor); links.push({ label: '下一頁', href: `${EXTERNAL_AI_TEST_PATH}/questions?${next}` }); }
    return formatted({ items, total: filtered.length, nextCursor, hasMore, ...meta } as Data, format, 'Redolve 虛構題目清單', links);
  }
  const detail = /^\/questions\/(test-\d{3})$/.exec(path);
  if (detail) {
    const question = externalAiTestQuestions.find(item => item.id === detail[1]);
    if (question) return formatted({ item: question, ...meta } as Data, format, `Redolve 虛構題目 ${question.id}`);
  }
  return failure(meta, 404, 'NOT_FOUND', '找不到指定測試接口或題目。');
}

/** Separate anonymous handler. Only the flag and dedicated limiter are needed. */
export async function externalAiTest(request: Request, env: TestEnv): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname.slice(EXTERNAL_AI_TEST_PATH.length).replace(/\/$/, '');
  const methods = path === '/echo' ? echoMethods : path === '/auth' ? authMethods : ['GET', 'HEAD'];
  const meta = { requestId: crypto.randomUUID(), timestamp: new Date().toISOString() };
  let response: Response;
  try {
    if (env.EXTERNAL_AI_TEST_ENABLED !== 'true') response = failure(meta, 404, 'TEST_DISABLED', '測試接口未開放。');
    else if (!env.EXTERNAL_AI_TEST_LIMITER) response = failure(meta, 503, 'LIMITER_UNAVAILABLE', '測試接口暫時無法使用。');
    else if (!(await env.EXTERNAL_AI_TEST_LIMITER.limit({ key: request.headers.get('CF-Connecting-IP') || 'unknown' })).success) {
      response = failure(meta, 429, 'RATE_LIMITED', '請稍候再試。');
      response.headers.set('Retry-After', '60');
    } else if (!methods.includes(request.method)) {
      response = failure(meta, 405, 'METHOD_NOT_ALLOWED', '此測試接口不支援指定的 HTTP Method。');
      response.headers.set('Allow', methods.join(', '));
    } else if (new TextEncoder().encode(url.search).length > 8192 || url.searchParams.size > 100) {
      response = failure(meta, 400, 'PARAMETERS_TOO_LARGE', '查詢參數最多 8192 bytes 或 100 組。');
    } else if (request.method === 'OPTIONS') {
      response = new Response(null, { status: 204, headers: {
        'Allow': methods.join(', '),
        'Access-Control-Allow-Methods': methods.join(', '),
        'Access-Control-Allow-Headers': 'Content-Type, Authorization',
      } });
    } else if (path === '/echo') response = await echo(request, url.searchParams, meta);
    else if (path === '/auth') response = auth(request, meta);
    else response = dispatch(path, url, meta);
  } catch {
    response = failure(meta, 500, 'TEST_UNAVAILABLE', '測試接口暫時無法使用。');
  }
  response.headers.set('Cache-Control', 'no-store');
  response.headers.set('X-Robots-Tag', 'noindex, nofollow');
  response.headers.set('X-Content-Type-Options', 'nosniff');
  response.headers.set('Referrer-Policy', 'no-referrer');
  response.headers.set('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'");
  response.headers.set('Access-Control-Allow-Origin', '*');
  response.headers.set('Access-Control-Expose-Headers', 'X-Request-Id, Retry-After, WWW-Authenticate, Allow');
  response.headers.set('X-Request-Id', meta.requestId);
  console.info('[ExternalAiTest]', { path: url.pathname.slice(0, 200), timestamp: meta.timestamp, status: response.status, requestId: meta.requestId, userAgent: (request.headers.get('User-Agent') || '').slice(0, 256) });
  return request.method === 'HEAD' ? new Response(null, { status: response.status, headers: response.headers }) : response;
}
