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

exports.handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') return { statusCode: 204, headers: CORS, body: '' };
  try {
    const data = JSON.parse(event.body || '{}');
    const key = clean(event.headers['x-api-key'] || event.headers['X-Api-Key']);
    const provider = String(data.provider || event.headers['x-provider'] || event.headers['X-Provider'] || '').toLowerCase();
    if (provider && provider !== 'cf') {
      return res(400, { error: 'Выбран провайдер «' + provider + '», но этот запрос попал в функцию Cloudflare. Обнови страницу (Ctrl+F5) и проверь выбор провайдера в Настройках.' });
    }
    if (!key) return res(400, { error: 'Нет ключа Cloudflare. Вставь его в Настройках.' });
    const acc = clean(data.accountId);
    if (!acc) return res(400, { error: 'Не указан Cloudflare Account ID. Заполни его в Настройках.' });
    if (!/^[A-Za-z0-9_-]{16,64}$/.test(acc)) return res(400, { error: 'Cloudflare Account ID выглядит неверно. Это 32 символа из панели Cloudflare.' });
    if (!data.messages || !data.messages.length) return res(400, { error: 'Пустые сообщения' });

    const model = String(data.model || '@cf/openai/gpt-oss-120b').trim() || '@cf/openai/gpt-oss-120b';
    const body = {
      model,
      messages: squashImages(data.messages),
      temperature: (data.temperature != null ? data.temperature : 1.0),
      max_tokens: (data.max_tokens != null ? data.max_tokens : 250),
      stream: false,
    };
    if (data.frequency_penalty != null) body.frequency_penalty = data.frequency_penalty;
    if (data.presence_penalty != null) body.presence_penalty = data.presence_penalty;
    if (data.reasoning_effort && /gpt-oss|qwen|glm-5|kimi/i.test(model)) body.reasoning_effort = String(data.reasoning_effort);
    if (data.chat_template_kwargs && typeof data.chat_template_kwargs === 'object') body.chat_template_kwargs = data.chat_template_kwargs;
    if (Array.isArray(data.tools)) body.tools = data.tools;
    if (data.tool_choice != null) body.tool_choice = data.tool_choice;

    const r = await fetch('https://api.cloudflare.com/client/v4/accounts/' + encodeURIComponent(acc) + '/ai/v1/chat/completions', {
      method: 'POST',
      headers: { 'Authorization': 'Bearer ' + key, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const out = await r.text();
    if (r.ok) return { statusCode: 200, headers: { ...CORS, 'Content-Type': 'application/json', 'x-upstream-status': String(r.status) }, body: out };

    const detail = upstreamError(out);
    let msg = 'Cloudflare ответил ошибкой (HTTP ' + r.status + ').';
    if (r.status === 401 || r.status === 403) msg = 'Cloudflare отклонил ключ API или аккаунт. Проверь ключ и Account ID в Настройках.';
    else if (r.status === 429) msg = 'Cloudflare: лимит бесплатного тарифа. Подожди или выбери другую модель.';
    else if (r.status === 404) msg = 'Cloudflare: такая модель или аккаунт не найдены. Проверь Account ID и название модели.';
    else if (detail) msg = 'Ошибка Cloudflare: ' + detail;
    return { statusCode: 502, headers: { ...CORS, 'x-upstream-status': String(r.status) }, body: JSON.stringify({ error: msg, api_status: r.status, detail }) };
  } catch (e) {
    return res(500, { error: 'Ошибка функции: ' + String(e) });
  }
};
