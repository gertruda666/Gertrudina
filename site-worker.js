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
    body: JSON.stringify({ model, messages: prep.messages, temperature: (data.temperature != null ? data.temperature : 1.0), max_tokens: (data.max_tokens != null ? data.max_tokens : 250), ...(Array.isArray(data.tools) ? {tools:data.tools} : {}), ...(data.tool_choice != null ? {tool_choice:data.tool_choice} : {}) }),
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
const GROQ_MODEL = 'openai/gpt-oss-120b';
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
  const hasImg = Array.isArray(data.messages) && data.messages.some(m => Array.isArray(m.content) && m.content.some(p => p && p.type === 'image_url'));
  const model = hasImg ? 'meta-llama/llama-4-scout-17b-16e-instruct' : ((data.model && String(data.model).trim()) || GROQ_MODEL);
  const wantsStream = !!data.stream;
  const msgs = hasImg ? (data.messages || []) : squashImages(data.messages);
  const groqBody = { model, messages: msgs, temperature: (data.temperature != null ? data.temperature : 1.0), max_tokens: (data.max_tokens != null ? data.max_tokens : 250), stream: wantsStream };
  if (Array.isArray(data.tools) && !hasImg) groqBody.tools = data.tools;
  if (data.tool_choice != null && !hasImg) groqBody.tool_choice = data.tool_choice;
  if (data.frequency_penalty != null) groqBody.frequency_penalty = data.frequency_penalty;
  if (data.presence_penalty != null) groqBody.presence_penalty = data.presence_penalty;
  let r;
  try {
    r = await fetch(GROQ_URL, {
      method: 'POST',
      headers: { 'Authorization': 'Bearer ' + key, 'Content-Type': 'application/json' },
      body: JSON.stringify(groqBody),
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
  const wantsStream = !!data.stream;
  const r = await fetch('https://api.z.ai/api/paas/v4/chat/completions', {
    method: 'POST',
    headers: { 'Authorization': 'Bearer ' + key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, messages: data.messages, temperature: (data.temperature != null ? data.temperature : 1.0), max_tokens: (data.max_tokens != null ? data.max_tokens : 250), stream: wantsStream, ...(data.frequency_penalty != null ? {frequency_penalty:data.frequency_penalty} : {}), ...(data.presence_penalty != null ? {presence_penalty:data.presence_penalty} : {}), ...(Array.isArray(data.tools) ? {tools:data.tools} : {}), ...(data.tool_choice != null ? {tool_choice:data.tool_choice} : {}) }),
  });
  if (r.ok && wantsStream) {
    return new Response(r.body, { status: 200, headers: { ...CORS, 'Content-Type': r.headers.get('content-type') || 'text/event-stream', 'x-upstream-status': String(r.status) } });
  }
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

// ---------- Cloudflare Workers AI (OpenAI-compatible, free tier) ----------
const CF_MODEL = '@cf/openai/gpt-oss-120b';
function cfAccount(raw) {
  return String(raw || '').trim().replace(/^["']+|["']+$/g, '');
}
async function callCf(key, data) {
  const acc = cfAccount(data.accountId);
  if (!acc) return json(400, { error: 'Не указан Cloudflare Account ID. Заполни его в Настройках.' });
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(acc)) return json(400, { error: 'Cloudflare Account ID выглядит неверно. Это 32 символа из панели Cloudflare.' });
  const hasImg = Array.isArray(data.messages) && data.messages.some(m => Array.isArray(m.content) && m.content.some(p => p && p.type === 'image_url'));
  const model = String(data.model || CF_MODEL).trim() || CF_MODEL;
  const body = {
    model,
    messages: hasImg ? (data.messages || []) : squashImages(data.messages),
    temperature: (data.temperature != null ? data.temperature : 1.0),
    max_tokens: (data.max_tokens != null ? data.max_tokens : 250),
    stream: !!data.stream,
  };
  if (data.frequency_penalty != null) body.frequency_penalty = data.frequency_penalty;
  if (data.presence_penalty != null) body.presence_penalty = data.presence_penalty;
  if (data.reasoning_effort && /gpt-oss|qwen|glm-5|kimi/i.test(model)) body.reasoning_effort = String(data.reasoning_effort);
  if (Array.isArray(data.tools)) body.tools = data.tools;
  if (data.tool_choice != null) body.tool_choice = data.tool_choice;
  if (data.chat_template_kwargs && typeof data.chat_template_kwargs === 'object') body.chat_template_kwargs = data.chat_template_kwargs;
  const cfUrl = 'https://api.cloudflare.com/client/v4/accounts/' + encodeURIComponent(acc) + '/ai/v1/chat/completions';
  let r;
  try {
    r = await fetch(cfUrl, {
      method: 'POST',
      headers: { 'Authorization': 'Bearer ' + key, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch (e) {
    return json(502, { error: 'Сервер не смог связаться с Cloudflare.', detail: String(e && e.message || e) });
  }
  if (r.ok && body.stream) {
    return new Response(r.body, { status: 200, headers: { ...CORS, 'Content-Type': r.headers.get('content-type') || 'text/event-stream', 'x-upstream-status': String(r.status) } });
  }
  let out = await r.text();
  if (r.ok) {
    // У моделей с размышлениями (например, glm-4.7-flash) весь лимит токенов может уйти на размышления,
    // и content придёт пустым. Тогда один раз повторяем с выключенным размышлением и большим лимитом.
    let parsed = null;
    try { parsed = JSON.parse(out); } catch (_) {}
    const ch = parsed && parsed.choices && parsed.choices[0];
    const msg = ch && ch.message;
    const content = msg && msg.content;
    const hasText = typeof content === 'string' ? content.trim().length > 0 : Array.isArray(content) && content.length > 0;
    if (!hasText && msg && (msg.reasoning || msg.reasoning_content)) {
      const retryBody = Object.assign({}, body, {
        max_tokens: (body.max_tokens || 250) + 500,
        chat_template_kwargs: Object.assign({}, body.chat_template_kwargs || {}, { enable_thinking: false }),
      });
      try {
        const r2 = await fetch(cfUrl, {
          method: 'POST',
          headers: { 'Authorization': 'Bearer ' + key, 'Content-Type': 'application/json' },
          body: JSON.stringify(retryBody),
        });
        const out2 = await r2.text();
        if (r2.ok) {
          return new Response(out2, { status: 200, headers: { ...CORS, 'Content-Type': 'application/json', 'x-upstream-status': String(r2.status) } });
        }
      } catch (_) {}
    }
    return new Response(out, { status: 200, headers: { ...CORS, 'Content-Type': 'application/json', 'x-upstream-status': String(r.status) } });
  }
  const detail = upstreamError(r.status, out);
  let msg = 'Cloudflare ответил ошибкой (HTTP ' + r.status + ').';
  if (r.status === 401 || r.status === 403) msg = 'Cloudflare отклонил ключ API или аккаунт. Проверь ключ и Account ID в Настройках.';
  else if (r.status === 429) msg = 'Cloudflare: лимит бесплатного тарифа. Подожди или выбери другую модель.';
  else if (r.status === 404) msg = 'Cloudflare: такая модель или аккаунт не найдены. Проверь Account ID и название модели.';
  else if (detail) msg = 'Ошибка Cloudflare: ' + detail;
  return json(502, { error: msg, api_status: r.status, detail }, { 'x-upstream-status': String(r.status) });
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
  const wantsStream = !!data.stream;
  const r = await fetch(baseUrl + '/chat/completions', {
    method: 'POST',
    headers: { 'Authorization': 'Bearer ' + key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, messages: data.messages, temperature: (data.temperature != null ? data.temperature : 1.0), max_tokens: (data.max_tokens != null ? data.max_tokens : 250), stream: wantsStream, ...(data.frequency_penalty != null ? {frequency_penalty:data.frequency_penalty} : {}), ...(data.presence_penalty != null ? {presence_penalty:data.presence_penalty} : {}), ...(Array.isArray(data.tools) ? {tools:data.tools} : {}), ...(data.tool_choice != null ? {tool_choice:data.tool_choice} : {}) }),
  });
  if (r.ok && wantsStream) {
    return new Response(r.body, { status: 200, headers: { ...CORS, 'Content-Type': r.headers.get('content-type') || 'text/event-stream', 'x-upstream-status': String(r.status) } });
  }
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

// ---------- Edge TTS (no API key, free public endpoint) ----------
// Порт протокола edge-tts (v2 token, хост speech.platform.bing.com).
const TTS_TOKEN = '6A5AA1D4EAFF4E9FB37E23D68491D6F4';
const TTS_VER = '143.0.3650.75';
const TTS_WIN_EPOCH = 11644473600;
// Октябрь 2026: Microsoft перенесла синтез на api.msedgeservices.com; старый хост оставлен запасным.
const TTS_URLS = [
  { url: 'https://api.msedgeservices.com/tts/cognitiveservices/websocket/v1', sub: true },
  { url: 'https://speech.platform.bing.com/consumer/speech/synthesize/readaloud/edge/v1', sub: false },
];
const TTS_VOICES = {
  'ru-RU-SvetlanaNeural': 'Microsoft Server Speech Text to Speech Voice (ru-RU, SvetlanaNeural)',
  'ru-RU-DmitryNeural': 'Microsoft Server Speech Text to Speech Voice (ru-RU, DmitryNeural)',
};
const TTS_SHA_INITIAL = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
const TTS_SHA_PREFIX_STATE = [0xfd9fbea2, 0x91243ce7, 0xbe499094, 0xcd2e1e0a, 0x6c006f49, 0x04bd35ab, 0xfeb0a7e4, 0x03effbd2];
const TTS_SHA_PREFIX_SCHEDULE = [0xeb24bf9e, 0x1558691f, 0xa0c09ee2, 0x0cfa32ba, 0xa622ee8c, 0xd1dd9491, 0xc0dd25a0, 0xf9e70ab6, 0xf0c31573, 0x7058ce4e, 0x7188e606, 0x00e5ab33, 0xd258b060, 0x72766564];
const TTS_SHA_K = [0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2];
const TTS_SHA_ADJ = 0xc9dc06a7;
const TTS_SHA_PREFIX_K = TTS_SHA_K.map((c, i) => i === 14 ? TTS_SHA_ADJ : c);
const TTS_S0_ADJ = 0x059c0b80, TTS_S1_ADJ = 0x000b92c0;
const TTS_CS_COEFF = [[0xe82e91b1, 0xb32700d0], [0x44de24c6, 0x88dff51d], [0x3beb65bc, 0x29514038], [0xc89c5933, 0xb328cbdf], [0x8d1ec211, 0xd405b4d5], [0x314ef5d5, 0x26e55f3c], [0xe92491b1, 0x607801c6], [0xf0a5b9d5, 0x82b2c1fb], [0x06064cf3, 0xfa51a3da], [0xda79fa60, 0x207cc464], [0xbed20560, 0x3c3c74f3], [0x89f9c9f8, 0xd2d14b61], [0x35fa38c6, 0xbb04a2c1], [0xcb49e3c6, 0xc5626167]];
const TTS_CS_FACTOR = 0x82893933, TTS_CS_A0 = 0xf2f90b1a, TTS_CS_A1 = 0x0b1a0000;
const ttsRotr = (v, b) => ((v >>> b) | (v << (32 - b))) >>> 0;
const ttsRol16 = v => ((v << 16) | (v >>> 16)) >>> 0;
const ttsSig0 = v => (ttsRotr(v, 7) ^ ttsRotr(v, 18) ^ (v >>> 3)) >>> 0;
const ttsSig1 = v => (ttsRotr(v, 17) ^ ttsRotr(v, 19) ^ (v >>> 10)) >>> 0;
function ttsExpand(w, from) {
  for (let i = from || 16; i < 64; i++) w[i] = (ttsSig1(w[i - 2]) + w[i - 7] + ttsSig0(w[i - 15]) + w[i - 16]) >>> 0;
}
function ttsCompress(state, words, firstRound) {
  const k = firstRound === 14 ? TTS_SHA_PREFIX_K : TTS_SHA_K;
  let [a, b, c, d, e, f, g, h] = state;
  for (let i = firstRound || 0; i < 64; i++) {
    const t1 = (h + (ttsRotr(e, 6) ^ ttsRotr(e, 11) ^ ttsRotr(e, 25)) + (g ^ (e & (f ^ g))) + k[i] + words[i]) >>> 0;
    const t2 = ((ttsRotr(a, 2) ^ ttsRotr(a, 13) ^ ttsRotr(a, 22)) + ((a & b) | (c & (a | b)))) >>> 0;
    h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
  }
  return [a, b, c, d, e, f, g, h];
}
function ttsPrefixState(payload) {
  const words = new Array(14).fill(0);
  words.push((payload[0] << 16) | (payload[1] << 8) | payload[2]);
  words.push(((payload[3] << 24) | (payload[4] << 16) | (payload[5] << 8) | payload[6]) >>> 0);
  for (let i = 16; i < 30; i++) {
    let value = TTS_SHA_PREFIX_SCHEDULE[i - 16] + (i === 16 ? (ttsSig1(words[14]) ^ TTS_S1_ADJ) >>> 0 : ttsSig1(words[i - 2]));
    if (i >= 21) value += words[i - 7];
    if (i === 29) value += (ttsSig0(words[14]) ^ TTS_S0_ADJ) >>> 0;
    words.push(value >>> 0);
  }
  words.push((ttsSig1(words[28]) + words[23] + ttsSig0(words[15]) + words[14] + TTS_SHA_ADJ - TTS_SHA_K[14]) >>> 0);
  ttsExpand(words, 31);
  const working = ttsCompress(TTS_SHA_PREFIX_STATE, words, 14);
  return TTS_SHA_INITIAL.map((v, i) => (v + working[i]) >>> 0);
}
function ttsShaDigest(payload) {
  const msgLen = 57 + payload.length;
  const pad = (((55 - msgLen) % 64) + 64) % 64;
  const tail = new Uint8Array(payload.length - 7 + 1 + pad + 8);
  tail.set(payload.subarray(7));
  tail[payload.length - 7] = 0x80;
  const tv = new DataView(tail.buffer);
  const bits = msgLen * 8;
  tv.setUint32(tail.length - 8, Math.floor(bits / 2 ** 32));
  tv.setUint32(tail.length - 4, bits >>> 0);
  let state = ttsPrefixState(payload);
  for (let off = 0; off < tail.length; off += 64) {
    const words = [];
    for (let i = 0; i < 16; i++) words.push(tv.getUint32(off + i * 4));
    ttsExpand(words);
    const working = ttsCompress(state, words, 0);
    state = state.map((v, i) => (v + working[i]) >>> 0);
  }
  const digest = new Uint8Array(32);
  const dv = new DataView(digest.buffer);
  state.forEach((v, i) => dv.setUint32(i * 4, v));
  return digest;
}
function ttsCs64(payload, digest) {
  const byteLength = Math.ceil((payload.length + 1) / 8) * 8;
  const bytes = new Uint8Array(byteLength);
  bytes.set(payload, 1);
  const bv = new DataView(bytes.buffer);
  const words = [];
  for (let off = 0; off < byteLength; off += 4) words.push(bv.getUint32(off, true));
  const dv = new DataView(digest.buffer, digest.byteOffset, digest.byteLength);
  const keyA = (dv.getUint32(0, true) | 1) >>> 0;
  const keyB = (dv.getUint32(4, true) | 1) >>> 0;
  const factors = [Math.imul(keyA, TTS_CS_FACTOR) >>> 0, Math.imul(keyB, TTS_CS_FACTOR) >>> 0];
  const terms = TTS_CS_COEFF.map(([c], i) => Math.imul(c, factors[i % 2]) >>> 0);
  const offsets = TTS_CS_COEFF.map(([, o]) => o);
  words.forEach((word, i) => {
    const even = i % 2 === 0;
    let term = Math.imul(word, even ? keyA : keyB);
    let offset = Math.imul(ttsRol16(word), even ? 0xef0569fb : 0xc31713db);
    if (i === 0) { term += Math.imul(TTS_CS_A0, factors[0]); offset += TTS_CS_A1; }
    terms.push(term >>> 0); offsets.push(offset >>> 0);
  });
  let swapAcc = 0, swapLast = 0, state = 0, acc = 0;
  for (let i = 0; i < terms.length; i += 2) {
    const x = terms[i], y = terms[i + 1];
    let q = Math.imul(ttsRol16((offsets[i] + x) >>> 0), 0x76f50f34) >>> 0;
    swapAcc = (swapAcc + Math.imul(ttsRol16(q), 0xc3efea97) + q) >>> 0;
    q = Math.imul(ttsRol16((offsets[i + 1] + y) >>> 0), 0x1881ce3c) >>> 0;
    swapLast = (Math.imul(ttsRol16(q), 0x35bd1ec9) + q) >>> 0;
    swapAcc = (swapAcc + swapLast) >>> 0;
    state = (Math.imul(state, keyA) + x) >>> 0;
    state = Math.imul(ttsRol16(state), 0xcf98b111) >>> 0;
    state = Math.imul(ttsRol16(state), 0x87085b9f) >>> 0;
    state = Math.imul(ttsRol16(state), 0x12ceb96d) >>> 0;
    state = Math.imul(ttsRol16(state), 0x257e1d83) >>> 0;
    acc = (acc + state) >>> 0;
    let t = (Math.imul(state, keyB) + y) >>> 0;
    t = Math.imul(ttsRol16(t), 0xa27416f5) >>> 0;
    t = Math.imul(ttsRol16(t), 0xd38396ff) >>> 0;
    t = Math.imul(ttsRol16(t), 0x7c932b89) >>> 0;
    state = Math.imul(ttsRol16(t), 0xbfa49f69) >>> 0;
    acc = (acc + state) >>> 0;
  }
  return [(swapLast ^ state) >>> 0, (swapAcc ^ acc) >>> 0];
}
function ttsHex(bytes) { return Array.from(bytes).map(b => b.toString(16).padStart(2, '0')).join('').toUpperCase(); }
function ttsSecMsGec() {
  let t = Math.floor(Date.now() / 1000) + TTS_WIN_EPOCH;
  t -= t % 300;
  const ticks = (BigInt(t) * 10000000n).toString();
  const payload = new TextEncoder().encode(ticks + TTS_TOKEN);
  const digest = ttsShaDigest(payload);
  const cs = new Uint8Array(8);
  const dv = new DataView(cs.buffer);
  ttsCs64(payload, digest).forEach((w, i) => dv.setUint32(i * 4, w, true));
  return ttsHex(cs) + '-' + ttsHex(digest);
}
function ttsStamp() {
  // формат как в edge-tts: "Fri Dec 25 2026 13:16:00 GMT+0000 (Coordinated Universal Time)"
  const d = new Date();
  const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const mons = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const p = n => String(n).padStart(2, '0');
  return days[d.getUTCDay()] + ' ' + mons[d.getUTCMonth()] + ' ' + p(d.getUTCDate()) + ' ' + d.getUTCFullYear() +
    ' ' + p(d.getUTCHours()) + ':' + p(d.getUTCMinutes()) + ':' + p(d.getUTCSeconds()) +
    ' GMT+0000 (Coordinated Universal Time)';
}
function ttsFrame(headers, body) {
  const h = Object.assign({ 'X-Timestamp': ttsStamp() }, headers);
  return Object.keys(h).map(k => k + ':' + h[k]).join('\r\n') + '\r\n\r\n' + body;
}
function escapeXmlTts(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));
}
function ttsMuId() {
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  return Array.from(b).map(x => x.toString(16).padStart(2, '0')).join('').toUpperCase();
}
async function edgeTts(text, voiceName, endpoint) {
  const connectionId = crypto.randomUUID().replace(/-/g, '');
  const ep = endpoint || TTS_URLS[0];
  const url = ep.url + '?TrustedClientToken=' + TTS_TOKEN +
    '&Sec-MS-GEC=' + encodeURIComponent(ttsSecMsGec()) +
    '&Sec-MS-GEC-Version=2-' + TTS_VER +
    '&ConnectionId=' + connectionId +
    (ep.sub ? '&Ocp-Apim-Subscription-Key=' + TTS_TOKEN : '');
  const up = await fetch(url, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0',
      'Accept-Encoding': 'gzip, deflate, br, zstd',
      'Accept-Language': 'en-US,en;q=0.9',
      'Cache-Control': 'no-cache',
      'Pragma': 'no-cache',
      'Origin': 'chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold',
      'Sec-WebSocket-Version': '13',
      'Upgrade': 'websocket',
      'Cookie': 'muid=' + ttsMuId() + ';',
    },
  });
  if (up.status !== 101 || !up.webSocket) {
    throw new Error('Edge TTS: рукопожатие не удалось, статус ' + up.status);
  }
  const ws = up.webSocket;
  ws.accept();
  const requestId = crypto.randomUUID().replace(/-/g, '');
  return await new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0, settled = false;
    const paths = [];
    let closeInfo = '';
    const finish = (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { ws.close(); } catch (_) {}
      const dbg = ' [пути: ' + (paths.join(',') || 'нет') + (closeInfo ? '; ' + closeInfo : '') + ']';
      if (err) reject(new Error(err.message + dbg));
      else if (!total) reject(new Error('Edge TTS: пришло пустое аудио' + dbg));
      else {
        const out = new Uint8Array(total);
        let off = 0;
        for (const c of chunks) { out.set(c, off); off += c.length; }
        resolve(out);
      }
    };
    const timer = setTimeout(() => finish(new Error('Edge TTS: таймаут')), 25000);
    const handleBinary = (bytes) => {
      if (bytes.length < 2) return;
      const hl = (bytes[0] << 8) | bytes[1];
      if (bytes.length < 2 + hl) return;
      const headerText = new TextDecoder().decode(bytes.slice(2, 2 + hl));
      if (headerText.indexOf('Path:audio') < 0) return;
      const body = bytes.slice(2 + hl);
      if (body.length) { chunks.push(body); total += body.length; }
    };
    ws.addEventListener('message', ev => {
      const d = ev.data;
      if (typeof d === 'string') {
        const m = /Path:([^\r\n]+)/.exec(d);
        if (m) paths.push(m[1].trim());
        if (d.indexOf('turn.end') >= 0) finish();
        return;
      }
      if (d instanceof ArrayBuffer) handleBinary(new Uint8Array(d));
      else if (ArrayBuffer.isView(d)) handleBinary(new Uint8Array(d.buffer, d.byteOffset, d.byteLength));
      else if (typeof Blob !== 'undefined' && d instanceof Blob) d.arrayBuffer().then(b => handleBinary(new Uint8Array(b))).catch(() => {});
    });
    ws.addEventListener('close', ev => {
      closeInfo = 'close ' + (ev && ev.code) + ' ' + (ev && ev.reason || '');
      finish(total ? null : new Error('Edge TTS: соединение закрыто без аудио'));
    });
    ws.addEventListener('error', ev => {
      closeInfo = 'error ' + (ev && ev.message || '');
      finish(new Error('Edge TTS: ошибка соединения'));
    });
    const cfg = JSON.stringify({ context: { synthesis: { audio: { metadataoptions: { sentenceBoundaryEnabled: 'true', wordBoundaryEnabled: 'false' }, outputFormat: 'audio-24khz-48kbitrate-mono-mp3' } } } });
    const ssml = "<speak version='1.0' xmlns='http://www.w3.org/2001/10/synthesis' xml:lang='en-US'><voice name='" + voiceName + "'><prosody pitch='+0Hz' rate='+0%' volume='+0%'>" + escapeXmlTts(text) + '</prosody></voice></speak>';
    ws.send('X-Timestamp:' + ttsStamp() + '\r\nContent-Type:application/json; charset=utf-8\r\nPath:speech.config\r\n\r\n' + cfg + '\r\n');
    ws.send('X-RequestId:' + requestId + '\r\nContent-Type:application/ssml+xml\r\nX-Timestamp:' + ttsStamp() + 'Z\r\nPath:ssml\r\n\r\n' + ssml);
  });
}
// Эмодзи (Unicode) убираем перед озвучкой: Edge TTS их не читает, а иногда сбивается.
const TTS_EMOJI_RE = /([0-9#*]\u{FE0F}?\u{20E3})|[\p{Extended_Pictographic}\p{Emoji_Modifier}\u{1F1E6}-\u{1F1FF}\u{1F3F4}\u{FE0E}\u{FE0F}\u{200D}\u{20E3}]/gu;
function stripEmojiTts(s) {
  return String(s).replace(TTS_EMOJI_RE, ' ');
}
async function handleTts(request) {
  if (request.method !== 'POST') return json(405, { error: 'Метод не поддерживается: нужен POST.' });
  let data = {};
  try { data = await request.json(); } catch (_) { data = {}; }
  const text = stripEmojiTts(data.text || '').replace(/\s+/g, ' ').trim();
  if (!text) return json(400, { error: 'Нет текста для озвучки.' });
  if (text.length > 3000) return json(400, { error: 'Текст длиннее 3000 символов.' });
  const voice = TTS_VOICES[data.voice] ? data.voice : 'ru-RU-SvetlanaNeural';
  // Edge иногда рвёт соединение без аудио — пробуем до 3 раз с короткой паузой
  let lastErr = null;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const mp3 = await edgeTts(text, TTS_VOICES[voice], TTS_URLS[attempt % 2]);
      return new Response(mp3, {
        status: 200,
        headers: {
          ...CORS,
          'Content-Type': 'audio/mpeg',
          'Cache-Control': 'no-store',
          'x-tts-voice': voice,
        },
      });
    } catch (e) {
      lastErr = e;
      if (attempt < 2) await new Promise(r => setTimeout(r, 400));
    }
  }
  const m = String(lastErr && lastErr.message || lastErr);
  return json(502, { error: 'Не вышло озвучить: ' + m, detail: m });
}

async function handleImage(request) {
  if (request.method !== 'POST') return json(405, { error: 'Метод не поддерживается: нужен POST.' });
  let data = {};
  try { data = await request.json(); } catch (_) { data = {}; }
  const key = cleanKey(request.headers.get('x-api-key'));
  const acc = cfAccount(data.accountId);
  const prompt = String(data.prompt || '').trim();
  if (!key) return json(400, { error: 'Нет ключа Cloudflare. Вставь его в Настройках.' });
  if (!acc) return json(400, { error: 'Не указан Cloudflare Account ID. Заполни его в Настройках.' });
  if (!prompt) return json(400, { error: 'Нет промпта для картинки.' });
  const url = 'https://api.cloudflare.com/client/v4/accounts/' + encodeURIComponent(acc) + '/ai/run/@cf/black-forest-labs/flux-1-schnell';
  let r;
  try {
    r = await fetch(url, {
      method: 'POST',
      headers: { 'Authorization': 'Bearer ' + key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt, steps: 4 }),
    });
  } catch (e) {
    return json(502, { error: 'Сервер не смог связаться с Cloudflare.', detail: String(e && e.message || e) });
  }
  const out = await r.text();
  if (!r.ok) {
    const detail = upstreamError(r.status, out);
    let msg = 'Cloudflare ответил ошибкой (HTTP ' + r.status + ').';
    if (r.status === 401 || r.status === 403) msg = 'Cloudflare отклонил ключ API или аккаунт. Проверь ключ и Account ID в Настройках.';
    else if (r.status === 429) msg = 'Cloudflare: лимит бесплатного тарифа. Подожди до следующего дня.';
    else if (detail) msg = 'Ошибка Cloudflare: ' + detail;
    return json(502, { error: msg, api_status: r.status, detail });
  }
  let parsed = null;
  try { parsed = JSON.parse(out); } catch (_) {}
  const b64 = parsed && parsed.result && parsed.result.image;
  if (!b64) return json(502, { error: 'Cloudflare не вернул картинку.', detail: out.slice(0, 300) });
  return json(200, { image: b64 });
}

async function handleApi(request, url) {
  if (request.method === 'OPTIONS') return new Response('', { status: 204, headers: CORS });
  const path = url.pathname;
  if (path === '/api/tts') return handleTts(request);
  if (path === '/api/image') return handleImage(request);
  const key = cleanKey(request.headers.get('x-api-key'));
  let data = {};
  try { data = await request.json(); } catch (_) { data = {}; }
  let provider = String(data.provider || request.headers.get('x-provider') || '').toLowerCase();
  if (path === '/api/groq') provider = 'groq';
  else if (path === '/api/giga') provider = 'giga';
  else if (path === '/api/zai') provider = 'zai';
  else if (path === '/api/cf') provider = 'cf';
  else if (path === '/api/custom') provider = 'custom';
  if (path === '/api/groq' && request.method !== 'POST') return json(405, { error: 'Метод не поддерживается: нужен POST.' });
  if (!provider) return json(400, { error: 'Не указан провайдер.' });
  if (!['groq', 'giga', 'zai', 'cf', 'custom'].includes(provider)) return json(400, { error: 'Неизвестный провайдер: ' + provider });

  if (request.method === 'GET' && provider === 'giga') {
    if (!key) return json(400, { error: 'Нет ключа ГигаЧата.' });
    const fileId = (url.searchParams.get('file_id') || '').trim();
    if (!fileId) return json(400, { error: 'Нет file_id' });
    return gigaFile(key, fileId);
  }

  if (!key) return json(400, { error: 'Нет ключа API. Вставь его в Настройках.', detail: 'Нет ключа Groq в заголовке x-api-key.', raw: 'no key' });
  if (!Array.isArray(data.messages) || !data.messages.length) return json(400, { error: 'Пустые сообщения' });
  // Серверная обрезка истории: системные блоки + последние 12-15 реплик, лимит ~7500 токенов.
  // ВАЖНО: сохраняем tool/tool_calls сообщения агента, иначе ломается вызов инструментов.
  const _sys = data.messages.filter(function(m){ return m && m.role === 'system'; });
  const _conv = data.messages.filter(function(m){ return m && m.role !== 'system'; });
  function _tok(m){ return Math.ceil(String((m && m.content) || (m && m.tool_calls ? JSON.stringify(m.tool_calls) : '')).length / 4); }
  // Граница среза: начинаем с user-сообщения, чтобы не оставлять «осиротевшие» tool-результаты.
  function _safeSlice(arr, n) {
    const start = Math.max(0, arr.length - n);
    let i = start;
    while (i < arr.length && arr[i].role !== 'user') i++;
    if (i >= arr.length) i = start;
    return arr.slice(i);
  }
  let _keep = Math.min(15, _conv.length);
  while (_keep > 8) {
    const _slice = _safeSlice(_conv, _keep);
    const _total = _sys.reduce(function(a,m){return a+_tok(m)},0) + _slice.reduce(function(a,m){return a+_tok(m)},0);
    if (_total <= 7500) break;
    _keep--;
  }
  data.messages = _sys.concat(_safeSlice(_conv, _keep));
  try { console.log('[GERTUDA-WORKER] messages:', JSON.stringify(data.messages)); } catch(e) {}
  try {
    if (provider === 'groq') return await callGroq(key, data);
    if (provider === 'giga') return await callGiga(key, data);
    if (provider === 'zai') return await callZai(key, data);
    if (provider === 'cf') return await callCf(key, data);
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
