process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
const crypto = require('crypto');

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, x-api-key',
};

const GIGA_BASE = 'https://api.giga.chat/v1';

function res(status, body) {
  return { statusCode: status, headers: CORS, body: JSON.stringify(body) };
}

// Access token cache: { value, expiresAt } (expiresAt in ms, from the OAuth response)
let cachedToken = null;

// A GigaChat access token is a JWT ("eyJ..."); anything else is treated as an API key.
function isAccessToken(key) {
  return key.startsWith('ey');
}

async function fetchAccessToken(apiKey) {
  const tokRes = await fetch('https://ngw.devices.sberbank.ru:9443/api/v2/oauth', {
    method: 'POST',
    headers: {
      'Authorization': 'Basic ' + apiKey,
      'RqUID': crypto.randomUUID(),
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: 'scope=GIGACHAT_API_PERS',
  });
  if (!tokRes.ok) {
    const t = await tokRes.text();
    const err = new Error('ГигаЧат не дал токен: ' + t.slice(0, 300));
    err.status = tokRes.status;
    throw err;
  }
  const tok = await tokRes.json();
  const expiresAt = Number(tok.expires_at) || Date.now() + 25 * 60 * 1000;
  cachedToken = { value: tok.access_token, expiresAt };
  return tok.access_token;
}

// Returns a usable access token: either the caller's own token, or one exchanged for their API key (cached until expiry).
async function getAccessToken(auth) {
  if (isAccessToken(auth)) return auth;
  if (cachedToken && Date.now() < cachedToken.expiresAt - 60 * 1000) return cachedToken.value;
  return fetchAccessToken(auth);
}

function sberKeyProblem(auth) {
  if (isAccessToken(auth)) return '';
  if (/\./.test(auth) || /^(sk-|zai)/i.test(auth)) return 'Похоже, сохранён ключ Z.ai, а не ключ ГигаЧата. ГигаЧат не вызывался. Вставь ключ ГигаЧата в Настройках (у каждого провайдера теперь свой ключ).';
  if (!/^[A-Za-z0-9+/=_-]+$/.test(auth)) return 'Сохранённый ключ не похож на ключ ГигаЧата (или токен). ГигаЧат не вызывался. Проверь ключ в Настройках.';
  return '';
}

// Uploads a data-URL image ("data:image/jpeg;base64,...") to GigaChat and returns the file id used in chat messages.
async function uploadImage(accessToken, dataUrl) {
  const m = /^data:([^;]+);base64,(.*)$/.exec(dataUrl || '');
  if (!m) throw new Error('Картинка в неправильном формате');
  const buf = Buffer.from(m[2], 'base64');
  const fd = new FormData();
  fd.append('file', new Blob([buf], { type: m[1] }), 'photo.jpg');
  fd.append('purpose', 'general');
  const up = await fetch(GIGA_BASE + '/files', {
    method: 'POST',
    headers: { 'Authorization': 'Bearer ' + accessToken },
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

// Replaces data-URL images in message content with uploaded GigaChat file ids, ready for the chat/completions call.
async function prepareMessages(auth, messages) {
  let accessToken = await getAccessToken(auth);
  const upload = async (dataUrl) => {
    try {
      return await uploadImage(accessToken, dataUrl);
    } catch (e) {
      if (e.status === 401 && !isAccessToken(auth)) {
        accessToken = await fetchAccessToken(auth);
        return await uploadImage(accessToken, dataUrl);
      }
      throw e;
    }
  };
  const withImages = hasImages(messages);
  const out = [];
  for (const m of messages) {
    if (!Array.isArray(m.content)) { out.push(m); continue; }
    const parts = [];
    for (const p of m.content) {
      if (p.type === 'image_url' && p.image_url && /^data:/.test(p.image_url.url || '')) {
        parts.push({ type: 'image_url', image_url: { url: await upload(p.image_url.url) } });
      } else {
        parts.push(p);
      }
    }
    out.push({ role: m.role, content: parts });
  }
  return { messages: out, withImages, token: accessToken };
}

exports.handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') return { statusCode: 204, headers: CORS, body: '' };
  try {
    const auth = (event.headers['x-api-key'] || event.headers['X-Api-Key'] || '').trim();
    if (!auth) return res(400, { error: 'Нет ключа ГигаЧата. Вставь его в Настройках.' });

    const provider = String(event.headers['x-provider'] || event.headers['X-Provider'] || '').toLowerCase();
    if (provider && provider !== 'giga') {
      return res(400, { error: 'Выбран провайдер «' + provider + '», но этот запрос попал к ГигаЧату. ГигаЧат не вызывался. Обнови страницу (Ctrl+F5) и проверь выбор провайдера в Настройках.' });
    }

    const keyProblem = sberKeyProblem(auth);
    if (keyProblem) return res(400, { error: keyProblem });

    // GET /api/giga?file_id=<id> — proxy for images GigaChat returns in chat (they need the Bearer token to download).
    if (event.httpMethod === 'GET') {
      const fileId = ((event.queryStringParameters || {}).file_id || '').trim();
      if (!fileId) return res(400, { error: 'Нет file_id' });
      let token = await getAccessToken(auth);
      let fRes = await fetch(GIGA_BASE + '/files/' + encodeURIComponent(fileId), {
        headers: { 'Authorization': 'Bearer ' + token },
      });
      if (fRes.status === 401 && !isAccessToken(auth)) {
        token = await fetchAccessToken(auth);
        fRes = await fetch(GIGA_BASE + '/files/' + encodeURIComponent(fileId), {
          headers: { 'Authorization': 'Bearer ' + token },
        });
      }
      if (!fRes.ok) {
        const t = await fRes.text();
        return res(502, { error: 'Не вышло скачать файл: ' + t.slice(0, 200) });
      }
      const buf = Buffer.from(await fRes.arrayBuffer());
      return {
        statusCode: 200,
        headers: { ...CORS, 'Content-Type': fRes.headers.get('content-type') || 'application/octet-stream' },
        body: buf.toString('base64'),
        isBase64Encoded: true,
      };
    }

    const data = JSON.parse(event.body || '{}');
    if (!data.messages || !data.messages.length) return res(400, { error: 'Пустые сообщения' });
    if (data.provider && String(data.provider).toLowerCase() !== 'giga') {
      return res(400, { error: 'Выбран провайдер «' + data.provider + '», но этот запрос попал к ГигаЧату. ГигаЧат не вызывался. Обнови страницу (Ctrl+F5) и проверь выбор провайдера в Настройках.' });
    }

    const prep = await prepareMessages(auth, data.messages);
    // Vision-capable models when an image is attached, otherwise the plain default.
    const models = prep.withImages ? ['GigaChat-2', 'GigaChat-Max'] : ['GigaChat'];

    const callGiga = (accessToken, model) =>
      fetch(GIGA_BASE + '/chat/completions', {
        method: 'POST',
        headers: {
          'Authorization': 'Bearer ' + accessToken,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ model, messages: prep.messages, temperature: (data.temperature != null ? data.temperature : 1.0), max_tokens: (data.max_tokens != null ? data.max_tokens : 250) }),
      });

    let chatRes = await callGiga(prep.token, models[0]);

    // If the token was rejected and we used a cached one, refresh it once and retry.
    if (chatRes.status === 401 && !isAccessToken(auth)) {
      cachedToken = null;
      chatRes = await callGiga(await fetchAccessToken(auth), models[0]);
    }
    // If the vision model name is not available on this account, fall back to the other vision model.
    if (!chatRes.ok && models.length > 1 && [400, 404, 422].includes(chatRes.status)) {
      chatRes = await callGiga(prep.token, models[1]);
    }

    const out = await chatRes.text();
    // x-upstream-status lets the client tell a rate-limit (429) apart from other errors and apply its retry policy.
    return { statusCode: chatRes.ok ? 200 : 502, headers: { ...CORS, 'x-upstream-status': String(chatRes.status) }, body: out };
  } catch (e) {
    return res(e.status || 500, { error: 'Ошибка функции: ' + String(e.message || e) });
  }
};
