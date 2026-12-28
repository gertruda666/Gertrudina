// Multik worker: serves static assets and proxies the free HuggingFace Space (Wan 2.2 image-to-video).
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, x-hf-token',
};
const HF_SPACE = 'https://prithivmlmods-wan2-2-fast.hf.space';

function json(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, 'Content-Type': 'application/json' },
  });
}

function parseSse(text) {
  const events = [];
  let ev = 'message';
  let data = [];
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith('event:')) ev = line.slice(6).trim();
    else if (line.startsWith('data:')) data.push(line.slice(5).trim());
    else if (line === '') {
      if (data.length) events.push({ event: ev, data: data.join('\n') });
      ev = 'message';
      data = [];
    }
  }
  if (data.length) events.push({ event: ev, data: data.join('\n') });
  return events;
}

function errorText(errEvent) {
  if (!errEvent) return '';
  const raw = errEvent.data || '';
  if (!raw || raw === 'null') return 'HF Space вернул ошибку без описания.';
  try {
    const j = JSON.parse(raw);
    if (typeof j === 'string') return j;
    return (j && (j.error || j.message)) || raw;
  } catch (_) {
    return raw;
  }
}

async function handleHfVideo(request) {
  if (request.method === 'OPTIONS') return new Response('', { status: 204, headers: CORS });
  if (request.method !== 'POST') return json(405, { error: 'Нужен POST.' });
  let data = {};
  try { data = await request.json(); } catch (_) { data = {}; }
  let image = String(data.image || '');
  const prompt = String(data.prompt || '').trim();
  const duration = Math.max(1, Math.min(5, Number(data.duration) || 3));
  const token = String(request.headers.get('x-hf-token') || data.token || '').trim();
  if (!prompt) return json(400, { error: 'Нет описания сцены.' });
  if (!image) return json(400, { error: 'Нет картинки для анимации.' });
  if (!/^data:/.test(image)) image = 'data:image/jpeg;base64,' + image;

  const headers = { 'Content-Type': 'application/json' };
  if (token) headers['X-HF-Authorization'] = 'Bearer ' + token;

  let r;
  try {
    r = await fetch(HF_SPACE + '/gradio_api/call/generate_video', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        data: [image, prompt, 4, 'worst quality, blurry, jittery, distorted, static', duration, 1.0, 1.0, 42, true],
      }),
    });
  } catch (e) {
    return json(502, { error: 'Сервер не смог связаться с HuggingFace: ' + String(e && e.message || e) });
  }
  const raw = await r.text();
  if (!r.ok) return json(502, { error: 'HuggingFace Space: HTTP ' + r.status + ' — ' + raw.slice(0, 300) });
  let eventId = '';
  try { eventId = JSON.parse(raw).event_id || ''; } catch (_) {}
  if (!eventId) return json(502, { error: 'HuggingFace Space не вернул id задачи: ' + raw.slice(0, 200) });

  let sse;
  try {
    const r2 = await fetch(HF_SPACE + '/gradio_api/call/generate_video/' + eventId, { headers });
    sse = await r2.text();
  } catch (e) {
    return json(502, { error: 'HuggingFace Space: соединение прервано — ' + String(e && e.message || e) });
  }
  const events = parseSse(sse);
  const err = events.find((e) => e.event === 'error');
  const done = events.find((e) => e.event === 'complete');
  if (err) return json(502, { error: errorText(err) });
  if (!done) return json(502, { error: 'HuggingFace Space не вернул результат.' });

  let result = null;
  try { result = JSON.parse(done.data); } catch (_) {}
  const item = Array.isArray(result) ? result[0] : result;
  const video = item && item.video;
  if (!video) return json(502, { error: 'HuggingFace Space не вернул видео.' });

  if (typeof video === 'string' && video.startsWith('data:')) {
    const comma = video.indexOf(',');
    const meta = video.slice(0, comma);
    const b64 = video.slice(comma + 1);
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const type = /video\/\w+/.exec(meta)?.[0] || 'video/mp4';
    return new Response(bytes, { status: 200, headers: { ...CORS, 'Content-Type': type } });
  }
  if (typeof video === 'string' && /^https?:\/\//.test(video)) {
    const rv = await fetch(video);
    if (!rv.ok) return json(502, { error: 'Не вышло скачать видео: HTTP ' + rv.status });
    return new Response(await rv.arrayBuffer(), {
      status: 200,
      headers: { ...CORS, 'Content-Type': rv.headers.get('content-type') || 'video/mp4' },
    });
  }
  if (video && video.url) {
    const url = /^https?:\/\//.test(video.url) ? video.url : HF_SPACE + video.url;
    const rv = await fetch(url);
    if (!rv.ok) return json(502, { error: 'Не вышло скачать видео: HTTP ' + rv.status });
    return new Response(await rv.arrayBuffer(), {
      status: 200,
      headers: { ...CORS, 'Content-Type': rv.headers.get('content-type') || 'video/mp4' },
    });
  }
  return json(502, { error: 'Неизвестный формат ответа HuggingFace Space.' });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/api/hf-video') {
      try { return await handleHfVideo(request); }
      catch (e) { return json(502, { error: 'Ошибка прокси: ' + String(e && e.message || e) }); }
    }
    return env.ASSETS.fetch(request);
  },
};
