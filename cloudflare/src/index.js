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

async function cacheGet(env, key) {
  if (!env || !env.TOOLS_CACHE) return null;
  try { return await env.TOOLS_CACHE.get(key, { type: 'json' }); } catch (e) { return null; }
}
async function cachePut(env, key, value, ttl) {
  if (!env || !env.TOOLS_CACHE) return;
  try { await env.TOOLS_CACHE.put(key, JSON.stringify(value), { expirationTtl: ttl }); } catch (e) {}
}
function todayIso() {
  const d = new Date();
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}
function weatherCodeText(code) {
  const map = { 0: 'ясно', 1: 'преимущественно ясно', 2: 'переменная облачность', 3: 'пасмурно', 45: 'туман', 48: 'изморозь', 51: 'слабая морось', 53: 'морось', 55: 'сильная морось', 61: 'небольшой дождь', 63: 'дождь', 65: 'сильный дождь', 71: 'небольшой снег', 73: 'снег', 75: 'сильный снег', 80: 'ливень', 95: 'гроза' };
  return map[code] || ('код ' + code);
}
function buildWeatherSummary(data, lat, lon, date) {
  try {
    const cur = data.current || {};
    const daily = data.daily || {};
    const target = date || todayIso();
    let idx = 0;
    if (Array.isArray(daily.time)) {
      const i = daily.time.indexOf(target);
      if (i >= 0) idx = i;
    }
    const parts = [];
    if (cur.temperature_2m != null) parts.push('сейчас ' + Math.round(cur.temperature_2m) + '°C, ' + weatherCodeText(cur.weather_code));
    if (cur.relative_humidity_2m != null) parts.push('влажность ' + cur.relative_humidity_2m + '%');
    if (cur.wind_speed_10m != null) parts.push('ветер ' + Math.round(cur.wind_speed_10m) + ' км/ч');
    const dpart = [];
    if (Array.isArray(daily.temperature_2m_min) && daily.temperature_2m_min[idx] != null) dpart.push('мин ' + Math.round(daily.temperature_2m_min[idx]) + '°C');
    if (Array.isArray(daily.temperature_2m_max) && daily.temperature_2m_max[idx] != null) dpart.push('макс ' + Math.round(daily.temperature_2m_max[idx]) + '°C');
    if (Array.isArray(daily.precipitation_sum) && daily.precipitation_sum[idx] != null) dpart.push('осадки ' + daily.precipitation_sum[idx] + ' мм');
    if (Array.isArray(daily.weather_code) && daily.weather_code[idx] != null) dpart.push(weatherCodeText(daily.weather_code[idx]));
    if (dpart.length) parts.push('на ' + target + ': ' + dpart.join(', '));
    return 'Погода (Open-Meteo, координаты ' + lat + ',' + lon + '): ' + parts.join('; ') + '. Источник: api.open-meteo.com.';
  } catch (e) {
    return 'Не удалось разобрать данные о погоде.';
  }
}
function buildFxSummary(data, date) {
  try {
    if (!data || !data.Valute) return 'Данные о курсах недоступны.';
    const v = data.Valute;
    const d = data.Date || date || '';
    const lines = [];
    if (v.USD) lines.push('USD ' + Number(v.USD.Value).toFixed(2) + (v.USD.Previous ? ' (пред. ' + Number(v.USD.Previous).toFixed(2) + ')' : ''));
    if (v.EUR) lines.push('EUR ' + Number(v.EUR.Value).toFixed(2) + (v.EUR.Previous ? ' (пред. ' + Number(v.EUR.Previous).toFixed(2) + ')' : ''));
    return 'Курсы ЦБ РФ на ' + (d || 'указанную дату') + ': ' + lines.join(', ') + '. Источник: cbr-xml-daily.ru.';
  } catch (e) {
    return 'Не удалось разобрать данные о курсах.';
  }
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

      // Внешние инструменты (погода, курсы) с кэшем в KV
      if (path === '/api/tools' && request.method === 'POST') {
        const body = await request.json().catch(() => ({}));
        const tool = String(body.tool || '').trim();
        const params = (body.params && typeof body.params === 'object') ? body.params : {};
        if (tool === 'weather') {
          const lat = Number(params.lat);
          const lon = Number(params.lon);
          const tz = String(params.tz || 'Europe/Moscow');
          const date = String(params.date || '');
          if (!Number.isFinite(lat) || !Number.isFinite(lon)) return json({ ok: false, error: 'lat/lon required' }, 400);
          const cacheKey = 'weather:' + lat.toFixed(2) + ':' + lon.toFixed(2) + ':' + tz + ':' + (date || 'current');
          const cached = await cacheGet(env, cacheKey);
          if (cached) return json({ ok: true, tool: 'weather', data: cached.data, summary: cached.summary, cached: true, source: 'worker' });
          try {
            const url = 'https://api.open-meteo.com/v1/forecast?latitude=' + encodeURIComponent(lat) + '&longitude=' + encodeURIComponent(lon) + '&current=temperature_2m,relative_humidity_2m,weather_code,wind_speed_10m&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum&timezone=' + encodeURIComponent(tz) + '&forecast_days=3';
            const r = await fetch(url);
            if (!r.ok) throw new Error('HTTP ' + r.status);
            const data = await r.json();
            const summary = buildWeatherSummary(data, lat, lon, date);
            await cachePut(env, cacheKey, { data, summary }, 1800);
            return json({ ok: true, tool: 'weather', data, summary, cached: false, source: 'worker' });
          } catch (e) {
            return json({ ok: false, error: String((e && e.message) || e) }, 502);
          }
        }
        if (tool === 'fx') {
          const date = String(params.date || '');
          const cacheKey = 'fx:' + (date || 'latest');
          const cached = await cacheGet(env, cacheKey);
          if (cached) return json({ ok: true, tool: 'fx', data: cached.data, summary: cached.summary, cached: true, source: 'worker' });
          try {
            let url = 'https://www.cbr-xml-daily.ru/daily_json.js';
            if (date && date !== todayIso()) {
              url = 'https://www.cbr-xml-daily.ru/archive/' + date.replace(/-/g, '/') + '/daily_json.js';
            }
            const r = await fetch(url);
            if (!r.ok) throw new Error('HTTP ' + r.status);
            const data = await r.json();
            const summary = buildFxSummary(data, date);
            await cachePut(env, cacheKey, { data, summary }, 21600);
            return json({ ok: true, tool: 'fx', data, summary, cached: false, source: 'worker' });
          } catch (e) {
            return json({ ok: false, error: String((e && e.message) || e) }, 502);
          }
        }
        return json({ error: 'unknown tool' }, 400);
      }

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
