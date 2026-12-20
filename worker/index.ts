import { Hono } from 'hono';
import { IMAGE_CACHE_CONTROL } from './services/authorizedImage';
import { Bindings, Variables } from './types';
import { errorHandler } from './middleware/error';
import { corsMiddleware } from './middleware/cors';
import { adminRouter } from './routes/admin';
import { correctionBatchesRouter } from './routes/correctionBatches';
import { problemsRouter } from './routes/problems';
import { keysRouter } from './routes/keys';
import { sharesRouter } from './routes/shares';
import { searchRouter } from './routes/search';
import { dashboardRouter } from './routes/dashboard';
import { authRouter } from './routes/auth';
import { taxonomyRouter } from './routes/taxonomy';
import { collectionsRouter } from './routes/collections';
import { subscriptionsRouter } from './routes/subscriptions';
import { savedRouter } from './routes/saved';
import { studyProgressRouter } from './routes/studyProgress';
import { homeWidgetsRouter } from './routes/homeWidgets';
import { questionStarsRouter } from './routes/questionStars';
import { learningRouter } from './routes/learning';
import { practiceRouter } from './routes/practice';
import { analysisRouter } from './routes/analysis';
import { cleanupAnalysis } from './services/personalAnalysis';
import { externalAiTest, EXTERNAL_AI_TEST_PATH } from './routes/externalAiTest';
import { externalLearningRouter, practiceSetAppRouter } from './routes/externalLearning';

const app = new Hono<{ Bindings: Bindings; Variables: Variables }>();

// Global Middlewares
app.use('*', corsMiddleware);
app.use('*', async (c, next) => {
  await next();
  c.header('X-Content-Type-Options', 'nosniff');
  c.header('X-Frame-Options', 'SAMEORIGIN');
  c.header('Referrer-Policy', c.req.path.startsWith('/share/') ? 'no-referrer' : 'strict-origin-when-cross-origin');
  if (c.req.path.startsWith('/api/') || c.req.path.startsWith('/share/')) {
    const image = c.get('revalidatedImage') === true &&
      [200, 304].includes(c.res.status) &&
      c.res.headers.get('Cache-Control') === IMAGE_CACHE_CONTROL;
    if (!image) c.header('Cache-Control', 'no-store');
  }
});
app.onError(errorHandler);

// Health Check
app.get('/api/health', (c) => {
  return c.json({
    status: 'ok',
    service: 'Redolve API Engine',
    version: '1.3.0',
    timestamp: new Date().toISOString(),
  });
});

// Route Modules
app.route('/api/auth', authRouter);
app.route('/api/taxonomy', taxonomyRouter);
app.route('/api/admin', adminRouter);
app.route('/api/admin/correction-batches', correctionBatchesRouter);
app.route('/api/problems', problemsRouter);
app.route('/api/keys', keysRouter);
app.route('/api/search', searchRouter);
app.route('/api/dashboard', dashboardRouter);
app.route('/api/home-widgets', homeWidgetsRouter);
app.route('/api/question-stars', questionStarsRouter);
app.route('/api/learning', learningRouter);
app.route('/api/practice', practiceRouter);
app.route('/api/analysis', analysisRouter);
app.route('/api/v1', externalLearningRouter);
app.route('/api/study-sets', practiceSetAppRouter);
app.route('/api/progress-plans', studyProgressRouter);
app.route('/api', collectionsRouter);
app.route('/api/subscriptions', subscriptionsRouter);
app.route('/api', savedRouter);
app.route('/', sharesRouter);

// SPA fallback returns index.html with HTTP 200 even for a removed CSS/JS hash.
// Route hashed assets through the Worker so HTML can never masquerade as CSS.
app.get('/assets/*', async (c) => {
  if (!c.env.ASSETS) return c.text('Static assets unavailable', 404);
  const asset = await c.env.ASSETS.fetch(c.req.raw);
  const path = c.req.path;
  const type = asset.headers.get('Content-Type') || '';
  const validType = path.endsWith('.css')
    ? /^text\/css\b/i.test(type)
    : path.endsWith('.js')
      ? /(?:java|ecma)script/i.test(type)
      : !/^text\/html\b/i.test(type);
  if (!asset.ok || !validType) {
    return new Response('Static asset not found', {
      status: 404,
      headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
    });
  }
  const headers = new Headers(asset.headers);
  headers.set('Cache-Control', 'public, max-age=31536000, immutable');
  headers.set('X-Content-Type-Options', 'nosniff');
  return new Response(asset.body, { status: asset.status, headers });
});

// Static Assets Fallback for non-API routes
app.notFound(async (c) => {
  if (c.req.path.startsWith('/api/')) {
    return c.json({ error: { code: 'NOT_FOUND', message: 'API route not found' } }, 404);
  }
  if (c.env.ASSETS) {
    return c.env.ASSETS.fetch(c.req.raw);
  }
  return c.text('Not Found', 404);
});

export default {
  scheduled: async (_event, env) => {
    if (env.ANALYSIS_ENABLED === 'true') for (let batch = 0; batch < 10; batch++) if (await cleanupAnalysis(env.DB) < 100) break;
  },
  fetch: (request: Request, env: Bindings, ctx: ExecutionContext) => {
    const path = new URL(request.url).pathname;
    if (path === EXTERNAL_AI_TEST_PATH || path.startsWith(EXTERNAL_AI_TEST_PATH + '/')) return externalAiTest(request, env);
    return app.fetch(request, env, ctx);
  },
} satisfies ExportedHandler<Bindings>;
