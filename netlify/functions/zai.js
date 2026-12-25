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
    const rawKey = String(event.headers['x-api-key'] || event.headers['X-Api-Key'] || '');
    const key = rawKey.replace(/\s+/g, '').replace(/^["']+|["']+$/g, '');
    if (!key) return res(400, { error: 'Нет ключа Z.ai. Вставь его в Настройках.' });
    if (!data.messages || !data.messages.length) return res(400, { error: 'Пустые сообщения' });

    const withImages = data.messages.some(m => Array.isArray(m.content) && m.content.some(p => p.type === 'image_url'));
    const model = data.model || (withImages ? 'glm-4.5v' : 'glm-4.6');
    const r = await fetch('https://api.z.ai/api/paas/v4/chat/completions', {
      method: 'POST',
      headers: {
        'Authorization': 'Bearer ' + key,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ model, messages: data.messages, temperature: 0.8 }),
    });
    const out = await r.text();
    if (r.ok) return { statusCode: 200, headers: CORS, body: out };

    let msg = 'Z.ai ответил ошибкой (HTTP ' + r.status + ').';
    let detail = '';
    try {
      const j = JSON.parse(out);
      detail = (j.error && (j.error.message || j.error.code)) || j.message || j.msg || '';
    } catch (_) { detail = out; }
    if (r.status === 401 || r.status === 403 || /token expired|incorrect|invalid.*(key|token)|unauthorized|authentication/i.test(detail)) {
      msg = 'Z.ai отклонил ключ API (' + (detail ? '«' + detail + '»' : 'ошибка авторизации') + '). Похоже, ключ неверный, устарел или скопирован не полностью. Проверь его в личном кабинете Z.ai и вставь заново в Настройках.';
    } else if (r.status === 429) {
      msg = 'Z.ai: слишком много запросов. Подожди немного и попробуй ещё раз.';
    } else if (detail) {
      msg = 'Ошибка Z.ai: ' + detail;
    }
    return { statusCode: 502, headers: CORS, body: JSON.stringify({ error: msg, zai_status: r.status, detail: String(detail || out).slice(0, 500) }) };
  } catch (e) {
    return res(500, { error: 'Ошибка функции: ' + String(e) });
  }
};
