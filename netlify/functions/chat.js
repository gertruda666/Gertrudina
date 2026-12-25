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
