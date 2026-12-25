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
    const key = (event.headers['x-api-key'] || event.headers['X-Api-Key'] || '').trim();
    if (!key) return res(400, { error: 'Нет ключа Z.ai. Вставь его в Настройках.' });
    if (!data.messages || !data.messages.length) return res(400, { error: 'Пустые сообщения' });

    const withImages = data.messages.some(m => Array.isArray(m.content) && m.content.some(p => p.type === 'image_url'));
    const r = await fetch('https://api.z.ai/api/paas/v4/chat/completions', {
      method: 'POST',
      headers: {
        'Authorization': 'Bearer ' + key,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ model: data.model || (withImages ? 'glm-4.5v' : 'glm-4.5-flash'), messages: data.messages, temperature: 0.8 }),
    });
    const out = await r.text();
    return { statusCode: r.ok ? 200 : 502, headers: CORS, body: out };
  } catch (e) {
    return res(500, { error: 'Ошибка функции: ' + String(e) });
  }
};
