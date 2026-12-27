// Cloudflare Worker for Gertruda sync (minimal, free-tier friendly).
// Deploy with: npx wrangler deploy (after: npx wrangler d1 create gertruda, npx wrangler d1 migrations apply gertruda)
// Secrets: set with `npx wrangler secret put JWT_SECRET` (or any HMAC secret). Never commit.

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', ...CORS } });
}

async function hashPassword(password, salt) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: enc.encode(salt), iterations: 100000, hash: 'SHA-256' }, key, 256);
  return Array.from(new Uint8Array(bits)).map(b => b.toString(16).padStart(2, '0')).join('');
}

function randomToken() {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Array.from(bytes).map(b => b.toString(16).padStart(2, '0')).join('');
}

async function getUserBySession(env, token) {
  if (!token) return null;
  const row = await env.DB.prepare('SELECT user_id, expires_at FROM sessions WHERE token = ?').bind(token).first();
  if (!row) return null;
  if (row.expires_at < Date.now()) {
    await env.DB.prepare('DELETE FROM sessions WHERE token = ?').bind(token).run();
    return null;
  }
  return row.user_id;
}

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') return new Response(null, { headers: CORS });

    const url = new URL(request.url);
    const path = url.pathname;

    try {
      if (path === '/health') return json({ ok: true, ts: Date.now() });

      if (path === '/auth/register' && request.method === 'POST') {
        const body = await request.json().catch(() => ({}));
        const email = String(body.email || '').trim().toLowerCase();
        const password = String(body.password || '');
        if (!email || password.length < 8) return json({ error: 'email and password (>=8) required' }, 400);
        const id = randomToken();
        const salt = randomToken().slice(0, 16);
        const hash = await hashPassword(password, salt);
        try {
          await env.DB.prepare('INSERT INTO users (id, email, password_hash, created_at) VALUES (?,?,?,?)')
            .bind(id, email, salt + ':' + hash, Date.now()).run();
        } catch (e) {
          return json({ error: 'user already exists' }, 409);
        }
        return json({ ok: true, userId: id });
      }

      if (path === '/auth/login' && request.method === 'POST') {
        const body = await request.json().catch(() => ({}));
        const email = String(body.email || '').trim().toLowerCase();
        const password = String(body.password || '');
        const row = await env.DB.prepare('SELECT id, password_hash FROM users WHERE email = ?').bind(email).first();
        if (!row) return json({ error: 'invalid credentials' }, 401);
        const [salt, stored] = String(row.password_hash).split(':');
        const hash = await hashPassword(password, salt);
        if (hash !== stored) return json({ error: 'invalid credentials' }, 401);
        const token = randomToken();
        const expires = Date.now() + 30 * 24 * 3600 * 1000;
        await env.DB.prepare('INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?,?,?,?)')
          .bind(token, row.id, Date.now(), expires).run();
        return json({ token, expiresAt: expires });
      }

      if (path === '/auth/logout' && request.method === 'POST') {
        const auth = request.headers.get('Authorization') || '';
        const token = auth.replace(/^Bearer\s+/i, '');
        await env.DB.prepare('DELETE FROM sessions WHERE token = ?').bind(token).run();
        return json({ ok: true });
      }

      // Authenticated endpoints below
      const auth = request.headers.get('Authorization') || '';
      const token = auth.replace(/^Bearer\s+/i, '');
      const userId = await getUserBySession(env, token);
      if (!userId) return json({ error: 'unauthorized' }, 401);

      if (path === '/sync/pull' && request.method === 'GET') {
        const row = await env.DB.prepare('SELECT payload, version, updated_at FROM sync_state WHERE user_id = ?').bind(userId).first();
        if (!row) return json({ payload: null, version: 0, updatedAt: 0 });
        return json({ payload: JSON.parse(row.payload), version: row.version, updatedAt: row.updated_at });
      }

      if (path === '/sync/push' && request.method === 'POST') {
        const body = await request.json().catch(() => ({}));
        const payload = body.payload;
        if (!payload || typeof payload !== 'object') return json({ error: 'payload required' }, 400);
        const existing = await env.DB.prepare('SELECT version FROM sync_state WHERE user_id = ?').bind(userId).first();
        const newVersion = (existing ? existing.version : 0) + 1;
        const now = Date.now();
        if (existing) {
          await env.DB.prepare('UPDATE sync_state SET payload = ?, version = ?, updated_at = ? WHERE user_id = ?')
            .bind(JSON.stringify(payload), newVersion, now, userId).run();
        } else {
          await env.DB.prepare('INSERT INTO sync_state (user_id, payload, version, updated_at) VALUES (?,?,?,?)')
            .bind(userId, JSON.stringify(payload), newVersion, now).run();
        }
        return json({ ok: true, version: newVersion, updatedAt: now });
      }

      return json({ error: 'not found' }, 404);
    } catch (e) {
      return json({ error: String(e && e.message || e) }, 500);
    }
  }
};
EOF
echo done