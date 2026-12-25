// Cloudflare Worker for the Freebuff Sites deployment.
// Serves static assets and proxies /api/chat (plus /api/giga, /api/zai, /api/custom)
// to the AI providers, so the browser never calls a provider directly.
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, x-api-key, x-provider',
};
const GIGA_BASE = 'https://api.giga.chat/v1';
const OAUTH_URL = 'https://ngw.devices.sberbank.ru:9443/api/v2/oauth';
let cachedToken = null;

function json(status, body, extra) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, 'Content-Type': 'application/json', ...(extra || {}) },
  });
}
function cleanKey(raw) {
  return String(raw || '').replace(/\s+/g, '').replace(/^["']+|["']+$/g, '');
}
function upstreamError(status, text) {
  let detail = '';
  try {
    const j = JSON.parse(text);
    detail = (j.error && (j.error.message || j.error.code)) || j.message || j.msg || '';
  } catch (_) { detail = text; }
  return String(detail || text || '').slice(0, 500);
}

// ---------- GigaChat ----------
function isAccessToken(key) { return key.startsWith('ey'); }
async function fetchAccessToken(apiKey) {
  const r = await fetch(OAUTH_URL, {
    method: 'POST',
    headers: {
      'Authorization': 'Basic ' + apiKey,
      'RqUID': crypto.randomUUID(),
      'Content-Type': 'application/x-www-form-urlencoded',
      'Accept': 'application/json',
    },
    body: 'scope=GIGACHAT_API_PERS',
  });
  if (!r.ok) {
    const t = await r.text();
    const err = new Error('ГигаЧат не дал токен: ' + t.slice(0, 300));
    err.status = r.status;
    throw err;
  }
  const tok = await r.json();
  const expiresAt = Number(tok.expires_at) || Date.now() + 25 * 60 * 1000;
  cachedToken = { value: tok.access_token, expiresAt };
  return tok.access_token;
}
async function getAccessToken(auth) {
  if (isAccessToken(auth)) return auth;
  if (cachedToken && Date.now() < cachedToken.expiresAt - 60 * 1000) return cachedToken.value;
  return fetchAccessToken(auth);
}
async function uploadGigaImage(token, dataUrl) {
  const m = /^data:([^;]+);base64,(.*)$/.exec(dataUrl || '');
  if (!m) throw new Error('Картинка в неправильном формате');
  const bin = atob(m[2]);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const fd = new FormData();
  fd.append('file', new Blob([bytes], { type: m[1] }), 'photo.jpg');
  fd.append('purpose', 'general');
  const up = await fetch(GIGA_BASE + '/files', {
    method: 'POST',
    headers: { 'Authorization': 'Bearer ' + token },
    body: fd,
  });
  if (!up.ok) {
    const t = await up.text();
    const err = new Error('Не вышло загрузить фото в ГигаЧат: ' + t.slice(0, 300));
    err.status = up.status;
    throw err;
  }
  const j = await up.json();
  return j.id;
}
function hasImages(messages) {
  return messages.some(m => Array.isArray(m.content) && m.content.some(p => p.type === 'image_url'));
}
async function prepareGigaMessages(auth, messages) {
  let token = await getAccessToken(auth);
  const upload = async (dataUrl) => {
    try { return await uploadGigaImage(token, dataUrl); }
    catch (e) {
      if (e.status === 401 && !isAccessToken(auth)) {
        cachedToken = null;
        token = await fetchAccessToken(auth);
        return await uploadGigaImage(token, dataUrl);
      }
      throw e;
    }
  };
  const out = [];
  for (const msg of messages) {
    if (!Array.isArray(msg.content)) { out.push(msg); continue; }
    const parts = [];
    for (const p of msg.content) {
      if (p.type === 'image_url' && p.image_url && /^data:/.test(p.image_url.url || '')) {
        parts.push({ type: 'image_url', image_url: { url: await upload(p.image_url.url) } });
      } else parts.push(p);
    }
    out.push({ role: msg.role, content: parts });
  }
  return { messages: out, withImages: hasImages(messages), token };
}
async function callGiga(auth, data, headers) {
  if (auth.includes('.') || /^(sk-|zai)/i.test(auth)) {
    return json(400, { error: 'Сохранённый ключ не похож на ключ ГигаЧата. Проверь ключ в Настройках.' });
  }
  const prep = await prepareGigaMessages(auth, data.messages);
  const models = prep.withImages ? ['GigaChat-2', 'GigaChat-Max'] : ['GigaChat'];
  const send = (token, model) => fetch(GIGA_BASE + '/chat/completions', {
    method: 'POST',
    headers: { 'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, messages: prep.messages, temperature: 0.55 }),
  });
  let r = await send(prep.token, models[0]);
  if (r.status === 401 && !isAccessToken(auth)) {
    cachedToken = null;
    r = await send(await fetchAccessToken(auth), models[0]);
  }
  if (!r.ok && models.length > 1 && [400, 404, 422].includes(r.status)) {
    r = await send(prep.token, models[1]);
  }
  const out = await r.text();
  if (r.ok) {
    return new Response(out, { status: 200, headers: { ...CORS, 'Content-Type': 'application/json', 'x-upstream-status': String(r.status) } });
  }
  const detail = upstreamError(r.status, out);
  let msg = 'ГигаЧат ответил ошибкой (HTTP ' + r.status + ').';
  if (r.status === 429) msg = 'ГигаЧат: слишком много запросов.';
  else if (detail) msg = 'Ошибка ГигаЧата: ' + detail;
  return json(502, { error: msg, api_status: r.status, detail }, { 'x-upstream-status': String(r.status) });
}
async function gigaFile(auth, fileId) {
  let token = await getAccessToken(auth);
  let r = await fetch(GIGA_BASE + '/files/' + encodeURIComponent(fileId), { headers: { 'Authorization': 'Bearer ' + token } });
  if (r.status === 401 && !isAccessToken(auth)) {
    cachedToken = null;
    token = await fetchAccessToken(auth);
    r = await fetch(GIGA_BASE + '/files/' + encodeURIComponent(fileId), { headers: { 'Authorization': 'Bearer ' + token } });
  }
  if (!r.ok) return json(502, { error: 'Не вышло скачать файл: HTTP ' + r.status });
  return new Response(await r.arrayBuffer(), {
    status: 200,
    headers: { ...CORS, 'Content-Type': r.headers.get('content-type') || 'application/octet-stream' },
  });
}

// ---------- Groq (OpenAI-compatible, free tier) ----------
const GROQ_URL = 'https://api.groq.com/openai/v1/chat/completions';
const GROQ_MODEL = 'openai/gpt-oss-20b';
function squashImages(messages) {
  return (messages || []).map(msg => {
    if (!Array.isArray(msg.content)) return msg;
    const text = msg.content.map(p => {
      if (p.type === 'text') return p.text || '';
      if (p.type === 'image_url') return '[к сообщению приложено фото]';
      return '';
    }).filter(Boolean).join(' ');
    return { role: msg.role, content: text };
  });
}
async function callGroq(key, data) {
  // Единственная модель для Groq — openai/gpt-oss-20b.
  const model = GROQ_MODEL;
  const wantsStream = !!data.stream;
  let r;
  try {
    r = await fetch(GROQ_URL, {
      method: 'POST',
      headers: { 'Authorization': 'Bearer ' + key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, messages: squashImages(data.messages), temperature: 0.55, max_tokens: 2048, stream: wantsStream }),
    });
  } catch (e) {
    return json(502, { error: 'Сервер не смог связаться с Groq.', detail: String(e && e.message || e), raw: String(e && e.message || e) });
  }
  if (r.ok) {
    // проксируем тело как есть, без буферизации: работает и для JSON, и для SSE-стрима
    const headers = { ...CORS, 'x-upstream-status': String(r.status) };
    const ct = r.headers.get('content-type');
    if (ct) headers['Content-Type'] = ct;
    return new Response(r.body, { status: 200, headers });
  }
  const out = await r.text();
  const detail = upstreamError(r.status, out);
  let msg = 'Groq ответил ошибкой (HTTP ' + r.status + ').';
  if (r.status === 401 || r.status === 403) msg = 'Groq отклонил ключ API. Проверь ключ в Настройках.';
  else if (r.status === 429) msg = 'Groq: слишком много запросов, лимит бесплатного тарифа. Подожди немного.';
  else if (detail) msg = 'Ошибка Groq: ' + detail;
  return json(502, { error: msg, api_status: r.status, detail, raw: String(out || '').slice(0, 500) }, { 'x-upstream-status': String(r.status) });
}

// ---------- Z.ai ----------
async function callZai(key, data) {
  const withImages = hasImages(data.messages);
  const model = data.model || (withImages ? 'glm-4.6v-flash' : 'glm-4.7-flash');
  const r = await fetch('https://api.z.ai/api/paas/v4/chat/completions', {
    method: 'POST',
    headers: { 'Authorization': 'Bearer ' + key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, messages: data.messages, temperature: 0.55, max_tokens: 2048, stream: false }),
  });
  const out = await r.text();
  if (r.ok) {
    return new Response(out, { status: 200, headers: { ...CORS, 'Content-Type': 'application/json', 'x-upstream-status': String(r.status) } });
  }
  const detail = upstreamError(r.status, out);
  let msg = 'Z.ai ответил ошибкой (HTTP ' + r.status + ').';
  if (r.status === 401 || r.status === 403) msg = 'Z.ai отклонил ключ API. Проверь ключ в Настройках.';
  else if (r.status === 429) msg = 'Z.ai: слишком много запросов.';
  else if (detail) msg = 'Ошибка Z.ai: ' + detail;
  return json(502, { error: msg, zai_status: r.status, detail }, { 'x-upstream-status': String(r.status) });
}

// ---------- Custom OpenAI-compatible API ----------
function cleanBaseUrl(raw) {
  let u = String(raw || '').trim().replace(/\s+/g, '').replace(/^["']+|["']+$/g, '');
  u = u.replace(/\/+$/, '').replace(/\/chat\/completions$/i, '');
  return u;
}
async function callCustom(key, data) {
  const baseUrl = cleanBaseUrl(data.baseUrl);
  const model = String(data.model || '').trim().replace(/^["']+|["']+$/g, '');
  if (!baseUrl) return json(400, { error: 'Не указан адрес API. Заполни поле «Адрес API» в Настройках.' });
  if (!/^https?:\/\//i.test(baseUrl)) return json(400, { error: 'Адрес API должен начинаться с https://.' });
  if (!model) return json(400, { error: 'Не указано название модели в Настройках.' });
  const r = await fetch(baseUrl + '/chat/completions', {
    method: 'POST',
    headers: { 'Authorization': 'Bearer ' + key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, messages: data.messages, temperature: 0.55 }),
  });
  const out = await r.text();
  if (r.ok) {
    return new Response(out, { status: 200, headers: { ...CORS, 'Content-Type': 'application/json', 'x-upstream-status': String(r.status) } });
  }
  const detail = upstreamError(r.status, out);
  let msg = 'API ответил ошибкой (HTTP ' + r.status + ').';
  if (r.status === 401 || r.status === 403) msg = 'API отклонил ключ. Проверь ключ в Настройках.';
  else if (r.status === 429) msg = 'API: слишком много запросов.';
  else if (detail) msg = 'Ошибка API: ' + detail;
  return json(502, { error: msg, api_status: r.status, detail }, { 'x-upstream-status': String(r.status) });
}

async function handleApi(request, url) {
  if (request.method === 'OPTIONS') return new Response('', { status: 204, headers: CORS });
  const path = url.pathname;
  const key = cleanKey(request.headers.get('x-api-key'));
  let data = {};
  try { data = await request.json(); } catch (_) { data = {}; }
  let provider = String(data.provider || request.headers.get('x-provider') || '').toLowerCase();
  if (path === '/api/groq') provider = 'groq';
  else if (path === '/api/giga') provider = 'giga';
  else if (path === '/api/zai') provider = 'zai';
  else if (path === '/api/custom') provider = 'custom';
  if (path === '/api/groq' && request.method !== 'POST') return json(405, { error: 'Метод не поддерживается: нужен POST.' });
  if (!provider) return json(400, { error: 'Не указан провайдер.' });
  if (!['groq', 'giga', 'zai', 'custom'].includes(provider)) return json(400, { error: 'Неизвестный провайдер: ' + provider });

  if (request.method === 'GET' && provider === 'giga') {
    if (!key) return json(400, { error: 'Нет ключа ГигаЧата.' });
    const fileId = (url.searchParams.get('file_id') || '').trim();
    if (!fileId) return json(400, { error: 'Нет file_id' });
    return gigaFile(key, fileId);
  }

  if (!key) return json(400, { error: 'Нет ключа API. Вставь его в Настройках.', detail: 'Нет ключа Groq в заголовке x-api-key.', raw: 'no key' });
  if (!Array.isArray(data.messages) || !data.messages.length) return json(400, { error: 'Пустые сообщения' });
  try {
    if (provider === 'groq') return await callGroq(key, data);
    if (provider === 'giga') return await callGiga(key, data);
    if (provider === 'zai') return await callZai(key, data);
    return await callCustom(key, data);
  } catch (e) {
    const m = String(e && e.message || e);
    return json(502, { error: 'Сервер не смог связаться с провайдером: ' + m, detail: m, raw: m });
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/')) return handleApi(request, url);
    return env.ASSETS.fetch(request);
  },
};
