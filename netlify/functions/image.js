const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, x-api-key, x-provider',
};

function res(status, body) {
  return { statusCode: status, headers: CORS, body: JSON.stringify(body) };
}

function clean(raw) {
  return String(raw || '').trim().replace(/^["']+|["']+$/g, '');
}

function upstreamError(text) {
  let detail = '';
  try {
    const j = JSON.parse(text);
    detail = (j.errors && j.errors[0] && j.errors[0].message) || (j.error && (j.error.message || j.error.code)) || j.message || '';
  } catch (_) { detail = text; }
  return String(detail || text || '').slice(0, 500);
}

exports.handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') return { statusCode: 204, headers: CORS, body: '' };
  try {
    const data = JSON.parse(event.body || '{}');
    const key = clean(event.headers['x-api-key'] || event.headers['X-Api-Key']);
    const acc = clean(data.accountId);
    const prompt = String(data.prompt || '').trim();
    if (!key) return res(400, { error: 'Нет ключа Cloudflare. Вставь его в Настройках.' });
    if (!acc) return res(400, { error: 'Не указан Cloudflare Account ID. Заполни его в Настройках.' });
    if (!prompt) return res(400, { error: 'Нет промпта для картинки.' });

    const r = await fetch('https://api.cloudflare.com/client/v4/accounts/' + encodeURIComponent(acc) + '/ai/run/@cf/black-forest-labs/flux-1-schnell', {
      method: 'POST',
      headers: { 'Authorization': 'Bearer ' + key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt, steps: 4 }),
    });
    const out = await r.text();
    if (!r.ok) {
      const detail = upstreamError(out);
      let msg = 'Cloudflare ответил ошибкой (HTTP ' + r.status + ').';
      if (r.status === 401 || r.status === 403) msg = 'Cloudflare отклонил ключ API или аккаунт. Проверь ключ и Account ID в Настройках.';
      else if (r.status === 429) msg = 'Cloudflare: лимит бесплатного тарифа. Подожди до следующего дня.';
      else if (detail) msg = 'Ошибка Cloudflare: ' + detail;
      return { statusCode: 502, headers: CORS, body: JSON.stringify({ error: msg, api_status: r.status, detail }) };
    }
    let parsed = null;
    try { parsed = JSON.parse(out); } catch (_) {}
    const b64 = parsed && parsed.result && parsed.result.image;
    if (!b64) return res(502, { error: 'Cloudflare не вернул картинку.', detail: out.slice(0, 300) });
    return { statusCode: 200, headers: { ...CORS, 'Content-Type': 'application/json' }, body: JSON.stringify({ image: b64 }) };
  } catch (e) {
    return res(500, { error: 'Ошибка функции: ' + String(e) });
  }
};