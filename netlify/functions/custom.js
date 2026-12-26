const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, x-api-key, x-provider',
};

function res(status, body) {
  return { statusCode: status, headers: CORS, body: JSON.stringify(body) };
}

// Turns whatever the user pasted into a base URL: trims spaces/quotes, drops a trailing slash
// and a trailing /chat/completions if the user included it.
function cleanBaseUrl(raw) {
  var u = String(raw || '').trim().replace(/\s+/g, '').replace(/^["']+|["']+$/g, '');
  u = u.replace(/\/+$/, '');
  u = u.replace(/\/chat\/completions$/i, '');
  return u;
}

exports.handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') return { statusCode: 204, headers: CORS, body: '' };
  try {
    const data = JSON.parse(event.body || '{}');
    const rawKey = String(event.headers['x-api-key'] || event.headers['X-Api-Key'] || '');
    const key = rawKey.replace(/\s+/g, '').replace(/^["']+|["']+$/g, '');

    const provider = String(data.provider || event.headers['x-provider'] || event.headers['X-Provider'] || '').toLowerCase();
    if (provider && provider !== 'custom') {
      return res(400, { error: 'Выбран провайдер «' + provider + '», но этот запрос попал в функцию «Другой API». Обнови страницу (Ctrl+F5) и проверь выбор провайдера в Настройках.' });
    }

    if (!key) return res(400, { error: 'Нет ключа API. Вставь его в Настройках.' });

    const baseUrl = cleanBaseUrl(data.baseUrl);
    const model = String(data.model || '').trim().replace(/^["']+|["']+$/g, '');

    if (!baseUrl) return res(400, { error: 'Не указан адрес API. Открой Настройки и заполни поле «Адрес API» — например https://api.deepseek.com или https://openrouter.ai/api/v1.' });
    if (!/^https?:\/\//i.test(baseUrl)) return res(400, { error: 'Адрес API должен начинаться с https:// — например https://api.deepseek.com. Проверь поле «Адрес API» в Настройках.' });
    if (!model) return res(400, { error: 'Не указано название модели. Открой Настройки и заполни поле «Название модели» — например deepseek-chat.' });
    if (!data.messages || !data.messages.length) return res(400, { error: 'Пустые сообщения' });

    let r;
    try {
      r = await fetch(baseUrl + '/chat/completions', {
        method: 'POST',
        headers: {
          'Authorization': 'Bearer ' + key,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ model, messages: data.messages, temperature: (data.temperature != null ? data.temperature : 1.0), max_tokens: (data.max_tokens != null ? data.max_tokens : 250), ...(data.frequency_penalty != null ? {frequency_penalty:data.frequency_penalty} : {}), ...(data.presence_penalty != null ? {presence_penalty:data.presence_penalty} : {}), ...(Array.isArray(data.tools) ? {tools:data.tools} : {}), ...(data.tool_choice != null ? {tool_choice:data.tool_choice} : {}) }),
      });
    } catch (e) {
      return res(502, { error: 'Не вышло соединиться с ' + baseUrl + '. Проверь адрес API в Настройках и свой интернет.' });
    }

    const out = await r.text();
    if (r.ok) return { statusCode: 200, headers: { ...CORS, 'x-upstream-status': String(r.status) }, body: out };

    let detail = '';
    try {
      const j = JSON.parse(out);
      detail = (j.error && (j.error.message || j.error.code)) || j.message || j.msg || '';
    } catch (_) { detail = out; }
    let msg = 'API ответил ошибкой (HTTP ' + r.status + ').';
    if (r.status === 401 || r.status === 403 || /unauthorized|authentication|invalid.*(key|token)|api key/i.test(detail)) {
      msg = 'API отклонил ключ (' + (detail ? '«' + String(detail).slice(0, 200) + '»' : 'ошибка авторизации') + '). Похоже, ключ неверный или скопирован не полностью. Проверь его в Настройках.';
    } else if (r.status === 404) {
      msg = 'API не нашёл такой адрес (HTTP 404). Проверь «Адрес API» и «Название модели» в Настройках — возможно, в адресе лишний или недостающий кусок.';
    } else if (r.status === 429) {
      msg = 'API: слишком много запросов. Подожди немного и попробуй ещё раз.';
    } else if (detail) {
      msg = 'Ошибка API: ' + String(detail).slice(0, 300);
    }
    return { statusCode: 502, headers: { ...CORS, 'x-upstream-status': String(r.status) }, body: JSON.stringify({ error: msg, api_status: r.status, detail: String(detail || out).slice(0, 500) }) };
  } catch (e) {
    return res(500, { error: 'Ошибка функции: ' + String(e) });
  }
};
