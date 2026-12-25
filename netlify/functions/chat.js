// Single chat endpoint: /api/chat -> provider-specific Netlify function.
// Keeps one URL for the browser on both Netlify and the Freebuff Sites Worker.
const giga = require('./giga.js');
const zai = require('./zai.js');
const custom = require('./custom.js');

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, x-api-key, x-provider',
};

exports.handler = async (event) => {
  if (event.httpMethod === 'OPTIONS') return { statusCode: 204, headers: CORS, body: '' };
  let body = {};
  try { body = JSON.parse(event.body || '{}'); } catch (_) { body = {}; }
  // Обрезка истории на сервере: держим системные блоки и последние 12-15 реплик, лимит ~7500 токенов.
  if (Array.isArray(body.messages) && body.messages.length) {
    const sys = body.messages.filter(function(m){ return m && m.role === 'system'; });
    const conv = body.messages.filter(function(m){ return m && (m.role === 'user' || m.role === 'assistant'); });
    function tok(m){ return Math.ceil(String((m && m.content) || '').length / 4); }
    let keep = Math.min(15, conv.length);
    while (keep > 12) {
      const slice = conv.slice(-keep);
      const total = sys.reduce(function(a,m){return a+tok(m)},0) + slice.reduce(function(a,m){return a+tok(m)},0);
      if (total <= 7500) break;
      keep--;
    }
    body.messages = sys.concat(conv.slice(-keep));
  }
  try { console.log('[GERTUDA-CHAT] messages:', JSON.stringify(body.messages)); } catch(e) {}
  const headers = {};
  for (const k of Object.keys(event.headers || {})) headers[k.toLowerCase()] = event.headers[k];
  const provider = String(body.provider || headers['x-provider'] || '').toLowerCase();
  if (!['giga', 'zai', 'custom'].includes(provider)) {
    return { statusCode: 400, headers: { ...CORS, 'Content-Type': 'application/json' }, body: JSON.stringify({ error: 'Не указан или неизвестен провайдер.' }) };
  }
  headers['x-provider'] = provider;
  const subEvent = { ...event, headers, body: JSON.stringify(body) };
  if (provider === 'giga') return giga.handler(subEvent);
  if (provider === 'zai') return zai.handler(subEvent);
  return custom.handler(subEvent);
};
