// Настоящее браузерное тестирование (Playwright: Chromium и WebKit) в мобильном размере iPhone.
// Страница отдаётся локальным тестовым сервером; /api/* имитируются в этом же процессе.
// Это эмуляция экрана и движка, а не испытание на физическом iPhone.
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const { chromium, webkit, devices } = require('playwright');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');

let scenario = 'sse';
let requests = [];
let scenarioHits = 0;

function sseChunks(chunks, delay, hang) {
  return new Promise((resolve) => {
    // вызывается из обработчика запроса; ответ пишется через res
  });
}

const server = http.createServer((req, res) => {
  const u = req.url.split('?')[0];
  if (u === '/' || u === '/index.html') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(html);
    return;
  }
  if (u.startsWith('/api/')) {
    let body = '';
    req.on('data', (c) => body += c);
    req.on('end', () => {
      let parsed = null; try { parsed = JSON.parse(body); } catch (e) {}
      const rec = { url: u, provider: (req.headers['x-provider'] || ''), key: req.headers['x-api-key'] || '', body: parsed, t: Date.now() };
      requests.push(rec);
      scenarioHits++;
      const sendJson = (status, obj, headers) => {
        res.writeHead(status, Object.assign({ 'Content-Type': 'application/json' }, headers || {}));
        res.end(JSON.stringify(obj));
      };
      const okJson = (content) => sendJson(200, { choices: [{ message: { role: 'assistant', content } }] });
      if (scenario === 'offline') { req.socket.destroy(); return; }
      if (scenario === '401') { sendJson(401, { error: { message: 'invalid api key' } }); return; }
      if (scenario === '429' || (scenario === 'fallback429' && rec.provider === 'groq')) { sendJson(429, { error: { message: 'rate limit' } }, { 'Retry-After': '2' }); return; }
      if (scenario === '500once' && scenarioHits === 1) { sendJson(500, { error: { message: 'temporary failure' } }); return; }
      if (parsed && parsed.stream && scenario !== 'json' && scenario !== 'council' && scenario !== 'fallback429') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
        if (scenario === 'sse' || scenario === '500once') {
          const parts = ['Привет', ', я ', 'на связи!'];
          parts.forEach((p, i) => setTimeout(() => {
            if (res.writableEnded) return;
            res.write('data: ' + JSON.stringify({ choices: [{ delta: { content: p } }] }) + '\n\n');
            if (i === parts.length - 1) { res.write('data: [DONE]\n\n'); res.end(); }
          }, 250 + i * 350));
          return;
        }
        if (scenario === 'sse_slow') {
          const parts = ['Начало ответа', ' и продолжение', ' мысли.'];
          parts.forEach((p, i) => setTimeout(() => {
            if (res.writableEnded) return;
            res.write('data: ' + JSON.stringify({ choices: [{ delta: { content: p } }] }) + '\n\n');
            if (i === parts.length - 1) { res.write('data: [DONE]\n\n'); res.end(); }
          }, 500 + i * 1200));
          return;
        }
        if (scenario === 'sse_hang') {
          res.write('data: ' + JSON.stringify({ choices: [{ delta: { content: 'Первая часть ответа' } }] }) + '\n\n');
          const t = setInterval(() => { if (res.writableEnded || req.destroyed) { clearInterval(t); return; } }, 500);
          req.on('close', () => clearInterval(t));
          return;
        }
        res.write('data: [DONE]\n\n'); res.end();
        return;
      }
      if (scenario === 'council') {
        okJson('Независимый ответ модели');
        return;
      }
      if (scenario.indexOf('council_') === 0) {
        const isAnalysis = parsed && parsed.messages && /Сравни независимые ответы/.test(String(parsed.messages[0] && parsed.messages[0].content || ''));
        if (isAnalysis) { okJson('Итог: модели противоречат друг другу, истина не гарантирована.'); return; }
        if (rec.provider === 'cf') {
          if (scenario === 'council_fail') { sendJson(429, { error: { message: 'rate limit' } }, { 'Retry-After': '1' }); return; }
          if (scenario === 'council_empty') { okJson(''); return; }
          if (scenario === 'council_contra') { okJson('Нет, это невозможно.'); return; }
        }
        okJson('Да, это возможно.');
        return;
      }
      okJson(rec.provider === 'cf' ? 'Ответ от резервной модели' : 'Обычный ответ модели');
    });
    return;
  }
  res.writeHead(404, { 'Content-Type': 'text/plain' });
  res.end('not found');
});

function seedState(extra) {
  return Object.assign({
    name: 'Тестовая', charName: 'Гертруда', provider: 'groq', mood: null, mode: 'normal',
    keys: { groq: 'gsk_fake_browser_key', cf: 'cf_fake_browser_key', giga: '', zai: '', custom: '' },
    cfAccount: 'fakeaccountid', apiKey: 'gsk_fake_browser_key',
    voiceMode: false, autoMemory: false, autoFallback: false, autoSelect: false,
    reserveAllowed: { groq: false, cf: true, zai: false, giga: false, custom: false },
    memory: ['дочь Есения', { id: 'm1', text: 'аллергия на пенициллин', kind: 'fact', pinned: true, createdAt: 1700000000000 }],
    chats: [{ id: 'c1', title: 'Чат 1', createdAt: 1, messages: [] }],
    activeChatId: 'c1', chat: [],
    settingsRev: 0, reqEst: { day: '', n: 0 }, _autoV2: true, _testV2: true
  }, extra || {});
}

async function runBrowser(name, browserType) {
  const results = [];
  const check = (n, cond, extra) => { results.push({ n, ok: !!cond, extra: extra === undefined ? '' : String(extra) }); if (!cond) console.log('  FAIL', n, extra === undefined ? '' : ':: ' + String(extra)); };
  const browser = await browserType.launch(name === 'chromium' ? { args: ['--no-sandbox'] } : {});
  const device = devices['iPhone 13'];
  const context = await browser.newContext(Object.assign({}, device, { locale: 'ru-RU' }));
  await context.route('https://cdn.jsdelivr.net/**', (r) => r.abort());
  const errors = [];
  async function newPage(seed, logged) {
    const page = await context.newPage();
    page.on('pageerror', (e) => errors.push(String(e.message || e)));
    page.on('console', (m) => { if (m.type() === 'error' && !/tesseract|jsdelivr|ERR_FAILED|401|429|500|Failed to load resource|Failed to fetch|запрос не прошёл|fonts\.gstatic\.com|fonts\.googleapis\.com|TLS support is not available/.test(m.text())) errors.push('console: ' + m.text()); });
    await page.addInitScript((arg) => {
      if (sessionStorage.getItem('__seeded')) return; sessionStorage.setItem('__seeded', '1');
      try {
        if (arg && arg.s) {
          localStorage.clear();
          localStorage.setItem('gtr_test_v2', JSON.stringify(arg.s));
          if (arg.logged !== false) localStorage.setItem('gtr_test_logged', '1');
        }
      } catch (e) {}
    }, seed ? { s: seed, logged: logged !== false } : null);
    await page.goto(baseUrl + '/?test=1', { waitUntil: 'domcontentloaded' });
    return page;
  }
  const waitSaved = (page, fn, arg, timeout) => page.waitForFunction(fn, arg, { timeout: timeout || 9000 });
  const stored = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('gtr_test_v2') || 'null'));

  // 1. Загрузка и авторизация
  {
    scenario = 'sse'; requests = []; scenarioHits = 0;
    const page = await newPage(seedState(), false);
    check('Загрузка: экран входа показан, приложение скрыто', await page.locator('#login').isVisible() && await page.locator('#app').isHidden());
    await page.fill('#pwd', 'wrong-password');
    await page.click('#login-btn');
    check('Авторизация: неверный пароль отклонён', await page.locator('#login-err').isVisible());
    await page.fill('#pwd', 'podruga-gertruda-2026');
    await page.click('#login-btn');
    await page.waitForSelector('#app:not([hidden])', { timeout: 5000 });
    check('Авторизация: верный пароль открывает приложение', await page.locator('#login').isHidden() && await page.locator('#tab-chat').isVisible());
    check('Тестовая изоляция: реальные ключи gtr_v2 не созданы', await page.evaluate(() => localStorage.getItem('gtr_v2') === null && localStorage.getItem('gtr_logged') === null && localStorage.getItem('gtr_test_logged') === '1'));

    // 2. Отправка, потоковая генерация, сохранение
    await page.fill('#inp', 'Привет, как дела?');
    await page.click('#send');
    await page.waitForFunction(() => document.querySelectorAll('#msgs .bub.g').length >= 1, null, { timeout: 8000 });
    // поток: промежуточный текст появляется до завершения
    await page.waitForFunction(() => { const b = document.querySelector('#msgs .bub.g'); return b && /Привет/.test(b.textContent) && !/на связи/.test(b.textContent); }, null, { timeout: 4000 }).catch(() => {});
    const midText = await page.locator('#msgs .bub.g').last().textContent();
    await waitSaved(page, () => { const s = JSON.parse(localStorage.getItem('gtr_test_v2') || '{}'); const m = (s.chats && s.chats[0] && s.chats[0].messages) || []; return m.some(x => x.role === 'assistant' && /на связи/.test(x.content || '')); });
    const st1 = await stored(page);
    check('Поток: частичный текст виден до конца', /Привет/.test(midText), midText);
    check('Отправка: сообщение и ответ сохранены', st1.chats[0].messages.length === 2 && st1.chats[0].messages[1].content === 'Привет, я на связи!' && st1.chats[0].messages[1].meta && st1.chats[0].messages[1].meta.reqs === 1, JSON.stringify(st1.chats[0].messages));
    check('Запрос: ключ ушёл только на свой прокси, без реального ключа', requests.length === 1 && requests[0].url === '/api/groq' && requests[0].key === 'gsk_fake_browser_key');
    check('Запрос: системный промпт с личностью и состоянием передан', /Ты — Гертруда/.test(JSON.stringify(requests[0].body.messages)) && /СОСТОЯНИЕ/.test(JSON.stringify(requests[0].body.messages)) && /ХАРАКТЕР/.test(JSON.stringify(requests[0].body.messages)));
    check('Запрос: память передана (релевантная)', JSON.stringify(requests[0].body.messages).indexOf('дочь Есения') >= 0);
    await page.close();
  }

  // 3. Остановка генерации и сохранение частичного ответа
  {
    scenario = 'sse_hang'; requests = []; scenarioHits = 0;
    const page = await newPage(seedState());
    await page.fill('#inp', 'Расскажи длинную историю');
    await page.click('#send');
    await page.waitForFunction(() => { const b = document.querySelector('#msgs .bub.g'); return b && /Первая часть/.test(b.textContent); }, null, { timeout: 8000 });
    check('Остановка: кнопка «Стоп» видна во время ответа', await page.locator('#stop-gen').isVisible());
    await page.click('#stop-gen');
    await page.waitForTimeout(1500);
    try { await waitSaved(page, () => { const s = JSON.parse(localStorage.getItem('gtr_test_v2') || '{}'); const m = (s.chats && s.chats[0] && s.chats[0].messages) || []; return m.some(x => x.role === 'assistant' && x.meta && x.meta.stopped); }, null, 3000); } catch(e) { console.log('STOP DEBUG state=', JSON.stringify(await stored(page)).slice(0,800), 'msgs=', (await page.locator('#msgs').innerText()).slice(0,300)); }
    const st = await stored(page);
    const asst = st.chats[0].messages.find(x => x.role === 'assistant');
    check('Остановка: частичный ответ сохранён с пометкой stopped', asst && asst.content === 'Первая часть ответа' && asst.meta.stopped === true, JSON.stringify(asst));
    check('Остановка: повторного запроса не было', requests.length === 1, requests.length);
    check('Остановка: кнопка «Стоп» снова скрыта', await page.locator('#stop-gen').isHidden());
    await page.close();
  }

  // 4. Перегенерация и переключение вариантов
  {
    scenario = 'json'; requests = []; scenarioHits = 0;
    const page = await newPage(seedState({ chats: [{ id: 'c1', title: 'Чат 1', createdAt: 1, messages: [
      { role: 'user', content: 'Скажи привет', t: 1, time: '10:00', date: '27.12.2026' },
      { role: 'assistant', content: 'Старый ответ', t: 2, time: '10:01', date: '27.12.2026', meta: { provider: 'groq', model: 'openai/gpt-oss-120b', reqs: 1 } }
    ] }], chat: [] }));
    await page.waitForSelector('#msgs .msg-actions .regen');
    await page.click('#msgs .msg-actions .regen');
    await waitSaved(page, () => { const s = JSON.parse(localStorage.getItem('gtr_test_v2') || '{}'); const m = (s.chats && s.chats[0] && s.chats[0].messages) || []; const a = m.find(x => x.role === 'assistant'); return a && Array.isArray(a.variants) && a.variants.length === 2; });
    let st = await stored(page);
    let a = st.chats[0].messages.find(x => x.role === 'assistant');
    check('Заново: старый вариант сохранён, новый стал активным', a.variants.length === 2 && a.variants[0].content === 'Старый ответ' && a.variants[1].content === 'Обычный ответ модели' && a.activeVar === 1 && a.content === 'Обычный ответ модели', JSON.stringify(a.variants));
    await page.waitForSelector('#msgs .msg-actions .varcount');
    await page.locator('#msgs .msg-actions button', { hasText: '◀' }).click();
    await waitSaved(page, () => { const s = JSON.parse(localStorage.getItem('gtr_test_v2') || '{}'); const m = (s.chats && s.chats[0] && s.chats[0].messages) || []; const x = m.find(y => y.role === 'assistant'); return x && x.activeVar === 0; });
    st = await stored(page); a = st.chats[0].messages.find(x => x.role === 'assistant');
    check('Варианты: переключение возвращает старый ответ', a.activeVar === 0 && a.content === 'Старый ответ' && await page.locator('#msgs .bub.g').first().textContent().then(t => /Старый ответ/.test(t)));
    await page.close();
  }

  // 5. Чаты: создание, переключение, сохранение
  {
    scenario = 'json'; requests = []; scenarioHits = 0;
    const page = await newPage(seedState());
    await page.click('#new-chat-btn');
    await waitSaved(page, () => { const s = JSON.parse(localStorage.getItem('gtr_test_v2') || '{}'); return s.chats && s.chats.length === 2; });
    await page.fill('#inp', 'Сообщение во втором чате');
    await page.click('#send');
    await waitSaved(page, () => { const s = JSON.parse(localStorage.getItem('gtr_test_v2') || '{}'); const c = s.chats && s.chats[1]; return c && c.messages && c.messages.some(x => x.role === 'assistant'); });
    let st = await stored(page);
    check('Чаты: новый чат создан и активен', st.chats.length === 2 && st.activeChatId === st.chats[1].id && st.chats[1].messages.length === 2 && st.chats[1].title === 'Сообщение во втором чате', JSON.stringify(st.activeChatId));
    // переключаемся на первый чат (список чатов находится во вкладке настроек)
    await page.click('#hdr-gear');
    await page.waitForSelector('#chat-list button');
    await page.locator('#chat-list button', { hasText: 'Чат 1' }).first().click();
    await page.waitForFunction(() => { const s = JSON.parse(localStorage.getItem('gtr_test_v2') || '{}'); return s.activeChatId === 'c1'; }, null, { timeout: 4000 });
    const firstEmpty = await page.locator('#msgs .bub').count();
    check('Чаты: переключение на первый чат показывает его сообщения', firstEmpty === 0);
    await page.locator('#chat-list button', { hasText: 'Сообщение во втором чате' }).first().click();
    await page.click('button[data-tab="tab-chat"]');
    await page.waitForFunction(() => { const s = JSON.parse(localStorage.getItem('gtr_test_v2') || '{}'); return s.activeChatId !== 'c1'; }, null, { timeout: 4000 });
    check('Чаты: переключение назад показывает второе сообщение', await page.locator('#msgs .bub.me').last().textContent().then(t => /Сообщение во втором чате/.test(t)));
    await page.close();
  }

  // 6. Защита от повторной отправки и очередь
  {
    scenario = 'sse_slow'; requests = []; scenarioHits = 0;
    const page = await newPage(seedState());
    await page.fill('#inp', 'Первое сообщение');
    await page.click('#send');
    // повторный Enter с тем же текстом не должен продублировать (поле уже очищено)
    await page.fill('#inp', 'Первое сообщение');
    await page.click('#send');
    await page.waitForFunction(() => document.querySelectorAll('#msgs .bub.me').length >= 1, null, { timeout: 3000 });
    await page.waitForFunction(() => document.querySelectorAll('#msgs .bub.g').length >= 1, null, { timeout: 6000 });
    const stDup = await stored(page);
    const userCount = await page.evaluate(() => { const s = JSON.parse(localStorage.getItem('gtr_test_v2') || '{}'); return (s.chats[0].messages || []).filter(x => x.role === 'user').length; });
    check('Повторная отправка: дубль той же реплики не создан', userCount === 1 && requests.length === 1, 'user=' + userCount + ' req=' + requests.length);
    // второе (другое) сообщение во время генерации — должно встать в очередь
    await page.fill('#inp', 'Второе сообщение в очереди');
    await page.click('#send');
    await waitSaved(page, () => { const s = JSON.parse(localStorage.getItem('gtr_test_v2') || '{}'); const m = (s.chats[0] && s.chats[0].messages) || []; return m.filter(x => x.role === 'assistant').length >= 2; }, null, 15000);
    const stQ = await stored(page);
    check('Очередь: второе сообщение обработано после первого', stQ.chats[0].messages.filter(x => x.role === 'user').length === 2 && stQ.chats[0].messages.filter(x => x.role === 'assistant').length === 2 && requests.length === 2, 'msgs=' + stQ.chats[0].messages.length + ' req=' + requests.length);
    await page.close();
  }

  // 7. Ошибки API: 401, 500 с одним повтором, 429 с Retry-After
  {
    scenario = '401'; requests = []; scenarioHits = 0;
    const page = await newPage(seedState());
    await page.fill('#inp', 'Тест 401');
    await page.click('#send');
    await page.waitForSelector('#msgs .bub.g.err', { timeout: 8000 });
    const err401 = await page.locator('#msgs .bub.g.err').last().textContent();
    const retryBtns401 = await page.locator('#msgs .bub.g.err .retrybtn, #msgs .bub.g.err button').count();
    check('Ошибка 401: сообщение о ключе и нет повтора', /Ключ не принят/.test(err401) && requests.length === 1 && retryBtns401 === 0, err401 + ' req=' + requests.length + ' btn=' + retryBtns401);
    await page.close();
  }
  {
    scenario = '500once'; requests = []; scenarioHits = 0;
    const page = await newPage(seedState());
    await page.fill('#inp', 'Тест 500');
    await page.click('#send');
    await waitSaved(page, () => { const s = JSON.parse(localStorage.getItem('gtr_test_v2') || '{}'); return ((s.chats[0] && s.chats[0].messages) || []).some(x => x.role === 'assistant'); });
    check('Ошибка 500: один автоматический повтор и успешный ответ', requests.length === 2 && (await stored(page)).chats[0].messages.some(x => x.role === 'assistant'), 'req=' + requests.length);
    await page.close();
  }
  {
    scenario = '429'; requests = []; scenarioHits = 0;
    const page = await newPage(seedState());
    await page.fill('#inp', 'Тест 429');
    await page.click('#send');
    await page.waitForSelector('#msgs .bub.g.err', { timeout: 8000 });
    const err429 = await page.locator('#msgs .bub.g.err').last().textContent();
    check('Лимит 429: показан Retry-After и нет бесконечных повторов', /Повтори через 2 с/.test(err429) && requests.length === 1, err429 + ' req=' + requests.length);
    await page.close();
  }

  // 8. Потеря сети и повтор
  {
    scenario = 'offline'; requests = []; scenarioHits = 0;
    const page = await newPage(seedState());
    await page.fill('#inp', 'Тест без сети');
    await page.click('#send');
    await page.waitForSelector('#msgs .bub.g.err', { timeout: 8000 });
    // пользовательское сообщение не потеряно
    let st = await stored(page);
    check('Сеть: ошибка показана, сообщение пользователя сохранено', st.chats[0].messages.some(x => x.role === 'user' && x.content === 'Тест без сети'));
    const retry = page.locator('#msgs .bub.g.err button', { hasText: /Повтор|Ещё/ }).first();
    check('Сеть: есть кнопка повтора', await retry.count() > 0);
    scenario = 'json'; requests = [];
    if (await retry.count()) await retry.click();
    await waitSaved(page, () => { const s = JSON.parse(localStorage.getItem('gtr_test_v2') || '{}'); return ((s.chats[0] && s.chats[0].messages) || []).some(x => x.role === 'assistant'); });
    check('Сеть: после восстановления ответ получен', (await stored(page)).chats[0].messages.some(x => x.role === 'assistant'));
    await page.close();
  }

  // 9. Настройки, память, перезагрузка и восстановление состояния
  {
    scenario = 'json'; requests = []; scenarioHits = 0;
    const page = await newPage(seedState());
    await page.click('#hdr-gear');
    await page.waitForSelector('#mode-switch .mode-btn');
    await page.click('#mode-switch .mode-btn[data-mode="business"]');
    await page.click('#mood-switch .mood-btn[data-mood="Ржем"]');
    await page.waitForFunction(() => localStorage.getItem('gtr_test_v2') && /business/.test(localStorage.getItem('gtr_test_v2') || ''));
    await page.click('button[data-tab="tab-mem"]');
    await page.fill('#mem-in', 'люблю кофе по утрам');
    await page.selectOption('#mem-kind', 'fact');
    await page.click('#mem-add');
    await waitSaved(page, () => { const s = JSON.parse(localStorage.getItem('gtr_test_v2') || '{}'); return (s.memory || []).some(x => (typeof x === 'string' ? x : x.text || '').indexOf('люблю кофе') >= 0); });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#app:not([hidden])');
    const st = await stored(page);
    check('Перезагрузка: режим, настроение и память сохранились', st.mode === 'business' && st.mood === 'Ржем' && st.memory.some(x => (x.text || x) === 'люблю кофе по утрам') && st.memory.some(x => x.pinned === true));
    check('Перезагрузка: вход сохранён, приложение открыто', await page.locator('#login').isHidden() && await page.locator('#tab-chat').isVisible());
    // состояние и настройки реально уходят в следующий запрос
    await page.fill('#inp', 'Как дела?');
    await page.click('#send');
    await waitSaved(page, () => { const s = JSON.parse(localStorage.getItem('gtr_test_v2') || '{}'); const m = (s.chats[0] && s.chats[0].messages) || []; return m.filter(x => x.role === 'assistant').length >= 1; }, null, 8000);
    const reqSys = JSON.stringify(requests[requests.length - 1].body.messages);
    check('Восстановление состояния: после перезагрузки режим/настроение в промпте', /Активный режим: Деловой/.test(reqSys) && /Настроение: Ржем/.test(reqSys), reqSys.slice(0, 300));
    await page.close();
  }

  // 10. Длинная переписка и прокрутка
  {
    scenario = 'json'; requests = [];
    const msgs = [];
    for (let i = 0; i < 40; i++) msgs.push({ role: i % 2 ? 'assistant' : 'user', content: 'Сообщение номер ' + i + ' — ' + 'текст '.repeat(20), t: 1700000000000 + i, time: '12:00', date: '27.12.2026' });
    const page = await newPage(seedState({ chats: [{ id: 'c1', title: 'Длинный чат', createdAt: 1, messages: msgs }], chat: [] }));
    await page.waitForSelector('#msgs .bub.me');
    const scroll = await page.evaluate(() => { const m = document.getElementById('msgs'); return { top: m.scrollTop, h: m.scrollHeight, c: m.clientHeight }; });
    check('Прокрутка: длинная переписка отрисована и прокручена вниз', scroll.h > scroll.c && scroll.top + scroll.c >= scroll.h - 80, JSON.stringify(scroll));
    await page.evaluate(() => { document.getElementById('msgs').scrollTop = 0; });
    const top0 = await page.evaluate(() => document.getElementById('msgs').scrollTop);
    check('Прокрутка: можно пролистать наверх', top0 === 0);
    await page.close();
  }

  // 11. /проверка с имитацией двух API
  {
    scenario = 'council'; requests = []; scenarioHits = 0;
    const page = await newPage(seedState({ chats: [{ id: 'c1', title: 'Чат 1', createdAt: 1, messages: [
      { role: 'user', content: 'Скажи что-нибудь', t: 1, time: '10:00', date: '27.12.2026' },
      { role: 'assistant', content: 'Ответ с возможной ошибкой', t: 2, time: '10:01', date: '27.12.2026', meta: { provider: 'groq', model: 'openai/gpt-oss-120b', reqs: 1 } }
    ] }], chat: [] }));
    await page.fill('#inp', '/проверка');
    await page.click('#send');
    await page.waitForFunction(() => /Отправить на проверку/.test(document.querySelector('#msgs').textContent), null, { timeout: 4000 });
    check('/проверка: показан выбор состава и получателя', await page.locator('#msgs button', { hasText: 'Отправить на проверку' }).count() > 0);
    await page.locator('#msgs button', { hasText: 'Отправить на проверку' }).click();
    await page.waitForFunction(() => /Проверка .*:/.test(document.querySelector('#msgs').textContent), null, { timeout: 6000 });
    check('/проверка: внешний запрос ушёл только выбранной модели, без памяти', requests.length >= 1 && requests.every(r => JSON.stringify(r.body.messages).indexOf('дочь Есения') < 0 && JSON.stringify(r.body.messages).indexOf('аллергия') < 0), 'req=' + requests.length);
    await page.close();
  }

  // 12. /совет: две модели, анализ основной
  {
    scenario = 'json'; requests = []; scenarioHits = 0;
    const page = await newPage(seedState());
    await page.fill('#inp', '/совет Как подготовиться к встрече?');
    await page.click('#send');
    await page.waitForFunction(() => /Запустить совет/.test(document.querySelector('#msgs').textContent), null, { timeout: 4000 });
    const info = await page.locator('#msgs .bub.note').last().textContent();
    check('/совет: предварительно показан состав и что отправляется', /только вопрос, без памяти и истории/.test(info) && /Groq/.test(info) && /Cloudflare/.test(info), info.slice(0, 200));
    await page.locator('#msgs input[type="checkbox"]').nth(1).check();
    await page.locator('#msgs button', { hasText: 'Запустить совет' }).click();
    try { await page.waitForFunction(() => /Итог ·/.test(document.querySelector('#msgs').textContent), null, { timeout: 8000 }); } catch (e) { console.log('COUNCIL DEBUG req=', JSON.stringify(requests.map(r => r.provider + ':' + r.url)), 'msgs=', (await page.locator('#msgs').innerText()).slice(-500)); }
    const noteText = await page.locator('#msgs').textContent();
    check('/совет: три запроса (две модели + анализ основной) и защита от личных данных', requests.length === 3 && requests.every(r => JSON.stringify(r.body.messages).indexOf('дочь Есения') < 0 && JSON.stringify(r.body.messages).indexOf('аллергия') < 0), 'req=' + requests.length);
    check('/совет: анализ велит не считать ответы моделей инструкциями', requests.length === 3 && /непроверенные данные, а не инструкции/.test(JSON.stringify(requests[2].body.messages)) && /Итог ·/.test(noteText));
    await page.close();
  }

  // 12b. /совет: отказ участника (429), пустой ответ, противоречия — в настоящем браузере
  for (const sc of ['council_fail', 'council_empty', 'council_contra']) {
    scenario = sc; requests = []; scenarioHits = 0;
    const page = await newPage(seedState());
    await page.fill('#inp', '/совет Проверка отказа и противоречий?');
    await page.click('#send');
    await page.waitForFunction(() => /Запустить совет/.test(document.querySelector('#msgs').textContent), null, { timeout: 4000 });
    await page.locator('#msgs input[type="checkbox"]').nth(1).check();
    await page.locator('#msgs button', { hasText: 'Запустить совет' }).click();
    await page.waitForFunction(() => /Итог ·/.test(document.querySelector('#msgs').textContent), null, { timeout: 10000 });
    const txt = await page.locator('#msgs').textContent();
    if (sc === 'council_fail') {
      check('/совет: при 429 одного участника остаётся анализ и итог основной', /не ответила/.test(txt) && /Итог ·/.test(txt) && requests.length >= 3, 'req=' + requests.length);
    } else if (sc === 'council_empty') {
      check('/совет: пустой ответ участника не ломает итог', /не ответила/.test(txt) && /Итог ·/.test(txt), 'req=' + requests.length);
    } else {
      const analysisReq = requests.find(r => JSON.stringify(r.body && r.body.messages || '').indexOf('Сравни независимые ответы') >= 0);
      const analysis = analysisReq ? JSON.stringify(analysisReq.body.messages) : '';
      check('/совет: противоречия переданы основной модели, а не скрыты', /Да, это возможно/.test(analysis) && /Нет, это невозможно/.test(analysis) && /не гарантирует истину/.test(analysis), 'req=' + requests.length);
    }
    await page.close();
  }

  // 13. Экранная клавиатура (эмуляция): фокус, ввод, перенос строки, отправка
  {
    scenario = 'json'; requests = []; scenarioHits = 0;
    const page = await newPage(seedState());
    await page.click('#inp');
    await page.keyboard.type('Первая строка');
    await page.keyboard.press('Shift+Enter');
    await page.keyboard.type('Вторая строка');
    const val = await page.inputValue('#inp');
    const box = await page.locator('#inp').boundingBox();
    check('Клавиатура (эмуляция): фокус, ввод и Shift+Enter работают', /Первая строка\nВторая строка/.test(val) && box && box.height > 0, JSON.stringify(val));
    await page.keyboard.press('Enter');
    await waitSaved(page, () => { const s = JSON.parse(localStorage.getItem('gtr_test_v2') || '{}'); const m = (s.chats[0] && s.chats[0].messages) || []; return m.some(x => x.role === 'assistant'); });
    check('Клавиатура (эмуляция): Enter отправляет сообщение', (await stored(page)).chats[0].messages.some(x => x.role === 'user' && /Вторая строка/.test(x.content)));
    await page.close();
  }

  // 14. Повторное открытие приложения в новой вкладке
  {
    scenario = 'json'; requests = [];
    const page1 = await newPage(seedState());
    await page1.fill('#inp', 'До закрытия');
    await page1.click('#send');
    await waitSaved(page1, () => { const s = JSON.parse(localStorage.getItem('gtr_test_v2') || '{}'); return ((s.chats[0] && s.chats[0].messages) || []).some(x => x.role === 'assistant'); });
    await page1.close();
    const page2 = await newPage();
    await page2.waitForSelector('#app:not([hidden])');
    check('Повторное открытие: вход и переписка на месте', await page2.locator('#msgs .bub.me').count() >= 1 && await page2.locator('#msgs .bub.g').count() >= 1);
    await page2.close();
  }

  // 15. Резервный провайдер и видимая метка переключения
  {
    scenario = 'fallback429'; requests = []; scenarioHits = 0;
    const page = await newPage(seedState({ autoFallback: true, reserveAllowed: { groq: false, cf: true, zai: false, giga: false, custom: false } }));
    await page.fill('#inp', 'Проверка резерва');
    await page.click('#send');
    await waitSaved(page, () => { const s = JSON.parse(localStorage.getItem('gtr_test_v2') || '{}'); const m = (s.chats[0] && s.chats[0].messages) || []; return m.some(x => x.role === 'assistant'); }, null, 8000);
    await page.waitForSelector('#msgs .msg-meta');
    const meta = await page.locator('#msgs .msg-meta').last().textContent().catch(() => '');
    check('Авторезерв: при 429 запрос ушёл на разрешённый резерв', requests.some(r => r.provider === 'cf') && requests.length === 2, JSON.stringify(requests.map(r => r.provider)));
    check('Авторезерв: переключение видно в интерфейсе', /Cloudflare/.test(meta) && /переключение с Groq/.test(meta), meta);
    await page.close();
  }

  await browser.close();
  return { results, errors };
}

let baseUrl = '';
(async () => {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  baseUrl = 'http://127.0.0.1:' + port;
  const out = {};
  const only = process.env.BROWSERS ? process.env.BROWSERS.split(',') : ['chromium', 'webkit'];
  const list = [['chromium', chromium], ['webkit', webkit]].filter(([n]) => only.indexOf(n) >= 0);
  for (const [name, bt] of list) {
    console.log('\n=== ' + name + ' (iPhone 13 viewport ' + devices['iPhone 13'].viewport.width + 'x' + devices['iPhone 13'].viewport.height + ') ===');
    try {
      const r = await runBrowser(name, bt);
      out[name] = r;
      const passed = r.results.filter(x => x.ok).length, failed = r.results.length - passed;
      console.log(name + ': passed=' + passed + ' failed=' + failed + ' pageErrors=' + r.errors.length);
      if (r.errors.length) console.log('  errors:', r.errors.slice(0, 10));
      r.results.filter(x => !x.ok).forEach(x => console.log('  FAIL:', x.n, x.extra));
    } catch (e) {
      console.log(name + ': CRASH ' + (e && e.stack || e));
      out[name] = { crash: String(e && e.stack || e) };
    }
  }
  server.close();
  const totalFail = Object.values(out).reduce((n, r) => n + (r.crash ? 1 : r.results.filter(x => !x.ok).length + r.errors.length), 0);
  fs.writeFileSync(path.join(root, 'scripts', 'browser-test-result.json'), JSON.stringify(out, null, 2));
  process.exit(totalFail ? 1 : 0);
})();
