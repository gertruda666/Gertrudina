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

exports.handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') return { statusCode: 204, headers: CORS, body: '' };
  try {
    const data = JSON.parse(event.body || '{}');
    const auth = (event.headers['x-api-key'] || event.headers['X-Api-Key'] || '').trim();
    if (!auth) return res(400, { error: 'Нет ключа ГигаЧата. Вставь его в Настройках.' });
    if (!data.messages || !data.messages.length) return res(400, { error: 'Пустые сообщения' });

    const tokRes = await fetch('https://ngw.devices.sberbank.ru:9443/api/v2/oauth', {
      method: 'POST',
      headers: {
        'Authorization': auth,
        'RqUID': crypto.randomUUID(),
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: 'scope=GIGACHAT_API_PERS',
    });
    if (!tokRes.ok) {
      const t = await tokRes.text();
      return res(tokRes.status, { error: 'ГигаЧат не дал токен: ' + t.slice(0, 300) });
    }
    const tok = await tokRes.json();

    const chatRes = await fetch('https://gigachat.devices.sberbank.ru/api/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Authorization': 'Bearer ' + tok.access_token,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ model: 'GigaChat', messages: data.messages, temperature: 0.8 }),
    });
    const out = await chatRes.text();
    return { statusCode: chatRes.ok ? 200 : 502, headers: CORS, body: out };
  } catch (e) {
    return res(500, { error: 'Ошибка функции: ' + String(e) });
  }
};
