process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
const crypto = require('crypto');

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, x-api-key',
};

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

exports.handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') return { statusCode: 204, headers: CORS, body: '' };
  try {
    const data = JSON.parse(event.body || '{}');
    const auth = (event.headers['x-api-key'] || event.headers['X-Api-Key'] || '').trim();
    if (!auth) return res(400, { error: 'Нет ключа ГигаЧата. Вставь его в Настройках.' });
    if (!data.messages || !data.messages.length) return res(400, { error: 'Пустые сообщения' });

    const token = await getAccessToken(auth);

    const callGiga = async (accessToken) =>
      fetch('https://gigachat.devices.sberbank.ru/api/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Authorization': 'Bearer ' + accessToken,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ model: 'GigaChat', messages: data.messages, temperature: 0.8 }),
      });

    let chatRes = await callGiga(token);

    // If the token was rejected and we used a cached one, refresh it once and retry.
    if (chatRes.status === 401 && !isAccessToken(auth)) {
      cachedToken = null;
      chatRes = await callGiga(await fetchAccessToken(auth));
    }

    const out = await chatRes.text();
    return { statusCode: chatRes.ok ? 200 : 502, headers: CORS, body: out };
  } catch (e) {
    return res(e.status || 500, { error: 'Ошибка функции: ' + String(e.message || e) });
  }
};
