import { Hono } from 'hono';
import bcrypt from 'bcryptjs';
import { Bindings, Variables, ApiKeyRow } from '../types';
import { authMiddleware, hashExternalApiKey } from '../middleware/auth';

export const keysRouter = new Hono<{ Bindings: Bindings; Variables: Variables }>();

keysRouter.use('*', authMiddleware);
keysRouter.use('*', async (c, next) => {
  if (/^Bearer\s+(?:rdv_|rda_)/i.test(c.req.header('Authorization') || ''))
    return c.json({ error: { code: 'SESSION_REQUIRED', message: '請以網站帳號管理金鑰' } }, 403);
  await next();
});

// Generate New API Key
keysRouter.post('/', async (c) => {
  const userId = c.get('userId');
  const body = await c.req.json().catch(() => ({}));
  if(!body||typeof body!=='object'||Array.isArray(body))return c.json({error:{code:'INVALID_KEY',message:'金鑰設定不正確'}},422);
  const access = body.access ?? 'shortcut';
  if (!['shortcut', 'read', 'write', 'delete'].includes(access) || (body.description !== undefined && (typeof body.description !== 'string' || body.description.length > 120)))
    return c.json({ error: { code: 'INVALID_KEY', message: '金鑰用途或權限無效' } }, 422);
  const description = body.description || (access === 'shortcut' ? 'iPad 捷徑 Key' : '外部 AI Key');

  const randomBytes = crypto.getRandomValues(new Uint8Array(18));
  const randomStr = Array.from(randomBytes, (b) => b.toString(16).padStart(2, '0')).join('');
  const rawKey = `${access === 'shortcut' ? 'rdv_' : 'rda_'}${randomStr}`;
  const keyPrefix = rawKey.substring(0, access === 'shortcut' ? 8 : 16);

  const keyHash = access==='shortcut'?await bcrypt.hash(rawKey, 10):await hashExternalApiKey(rawKey);

  const statements = [c.env.DB.prepare(
    'INSERT INTO api_keys (key_hash, key_prefix, user_id, description) VALUES (?, ?, ?, ?)'
  )
    .bind(keyHash, keyPrefix, userId, description)];
  if (access !== 'shortcut') statements.push(c.env.DB.prepare('INSERT INTO external_api_grants(key_hash,access) VALUES (?,?)').bind(keyHash, access === 'delete' ? 'write' : access));
  if (access === 'delete') statements.push(c.env.DB.prepare('INSERT INTO external_api_delete_grants(key_hash) VALUES (?)').bind(keyHash));
  await c.env.DB.batch(statements);

  return c.json({
    key: rawKey,
    key_prefix: keyPrefix,
    description,
    access,
    message: '金鑰已生成，請妥善保管。此明文僅顯示一次。',
  });
});

// List API Keys (Masked, key_hash hidden for security)
keysRouter.get('/', async (c) => {
  const userId = c.get('userId');

  const { results } = await c.env.DB.prepare(
    `SELECT k.key_prefix,k.description,k.created_at,CASE WHEN d.key_hash IS NOT NULL THEN 'delete' ELSE COALESCE(g.access,'shortcut') END access FROM api_keys k
     LEFT JOIN external_api_grants g ON g.key_hash=k.key_hash
     LEFT JOIN external_api_delete_grants d ON d.key_hash=g.key_hash WHERE k.user_id = ? ORDER BY k.created_at DESC`
  )
    .bind(userId)
    .all<Omit<ApiKeyRow, 'key_hash' | 'user_id'>>();

  return c.json({
    keys: results || [],
  });
});

// Delete / Revoke API Key (by key_prefix)
keysRouter.delete('/:prefix', async (c) => {
  const userId = c.get('userId');
  const prefixOrHash = c.req.param('prefix');

  // Support deletion by prefix or fallback hash
  await c.env.DB.prepare(
    'DELETE FROM api_keys WHERE (key_prefix = ? OR key_hash = ?) AND user_id = ?'
  )
    .bind(prefixOrHash, prefixOrHash, userId)
    .run();

  return c.json({ status: 'revoked' });
});

