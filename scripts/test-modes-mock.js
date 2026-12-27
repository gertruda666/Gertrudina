// Офлайн-тест клиентской логики index.html с имитацией API и вымышленными данными.
// Ничего не отправляет в сеть и не меняет файлы проекта.
'use strict';
const fs = require('fs');
const vm = require('vm');
const path = require('path');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const m = html.match(/<script>\s*\(function\(\)\{([\s\S]*?)\}\)\(\);\s*<\/script>\s*<\/body>/);
if (!m) { console.error('inline script not found'); process.exit(1); }
let code = '(function(){' + m[1] + '\n;window.__t={load:load,save:save,getS:function(){return S},setS:function(x){S=x},sysPrompt:sysPrompt,makeTurnSnapshot:makeTurnSnapshot,planCandidates:planCandidates,providerModel:providerModel,providerCandidates:providerCandidates,processOne:processOne,validateBackup:validateBackup,backupPreview:backupPreview,dedupeStrings:dedupeStrings,metaText:metaText,isRepeatText:isRepeatText,showVerifyOffer:showVerifyOffer,runVerify:runVerify,countRequest:countRequest,renderChat:renderChat,$:$,messagesOf:messagesOf,chatById:chatById};\n})();';

function El(tag) {
  const h = {};
  return {
    tagName: (tag || 'DIV').toUpperCase(),
    children: [], parentNode: null, style: {}, dataset: {}, attributes: {},
    value: '', textContent: '', innerHTML: '', hidden: false, checked: false,
    files: null, src: '', className: '', id: '', title: '',
    scrollTop: 0, scrollHeight: 0, offsetWidth: 0, offsetHeight: 0, disabled: false,
    classList: { _s: new Set(), add(c){this._s.add(c)}, remove(c){this._s.delete(c)}, toggle(c,on){ if(on===undefined){this._s.has(c)?this._s.delete(c):this._s.add(c)} else if(on){this._s.add(c)} else {this._s.delete(c)} }, contains(c){return this._s.has(c)} },
    _h: h,
    addEventListener(ev, fn) { (h[ev] = h[ev] || []).push(fn); },
    removeEventListener() {},
    appendChild(c) { if (c) { c.parentNode = this; this.children.push(c); } return c; },
    removeChild(c) { const i = this.children.indexOf(c); if (i >= 0) this.children.splice(i, 1); if (c) c.parentNode = null; return c; },
    insertBefore(c) { return this.appendChild(c); },
    remove() { if (this.parentNode) this.parentNode.removeChild(this); },
    setAttribute(k, v) { this.attributes[k] = String(v); },
    getAttribute(k) { return k in this.attributes ? this.attributes[k] : null; },
    querySelector() { return El('div'); },
    querySelectorAll() { return []; },
    focus() {}, select() {}, click() { (h.click || []).forEach(f => f.call(this, { stopPropagation(){}, preventDefault(){} })); },
    getBoundingClientRect() { return { top: 0, left: 0, width: 100, height: 20 }; },
    getContext() { return { drawImage(){}, clearRect(){}, fillText(){}, measureText(){return {width:10}} }; },
    scrollIntoView() {},
    get firstChild() { return this.children[0] || null; },
    get lastChild() { return this.children[this.children.length - 1] || null; }
  };
}

const ids = {};
const document = {
  documentElement: El('html'),
  body: El('body'),
  head: El('head'),
  title: '',
  getElementById(id) { if (!ids[id]) { const e = El('div'); e.id = id; ids[id] = e; } return ids[id]; },
  querySelector(sel) { if (sel === 'meta[name="apple-mobile-web-app-title"]') return El('meta'); return El('div'); },
  querySelectorAll() { return []; },
  createElement(tag) { return El(tag); },
  createDocumentFragment() { return El('fragment'); },
  addEventListener() {}
};

const store = {
  _d: {},
  getItem(k) { return k in this._d ? this._d[k] : null; },
  setItem(k, v) { this._d[k] = String(v); },
  removeItem(k) { delete this._d[k]; },
  clear() { this._d = {}; },
  get length() { return Object.keys(this._d).length; },
  key(i) { return Object.keys(this._d)[i]; }
};

const net = { calls: [], handler: null };
function fakeFetch(url, opts) {
  const body = opts && opts.body ? JSON.parse(opts.body) : null;
  const provider = opts && opts.headers ? opts.headers['x-provider'] : '';
  net.calls.push({ url, provider, body });
  const res = net.handler ? net.handler(provider, body, net.calls.length) : null;
  return Promise.resolve(res || mkRes(200, okBody('Ответ модели')));
}
function mkRes(status, body, headers) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get(h) { return headers && h in headers ? headers[h] : null; } },
    text() { return Promise.resolve(JSON.stringify(body)); }
  };
}
function okBody(content) { return { choices: [{ message: { role: 'assistant', content } }] }; }

let lastBlob = null;
class FakeBlob { constructor(parts, opts) { this.parts = parts; this.opts = opts; lastBlob = this; } }
class FakeFileReader {
  readAsText(f) {
    this.result = f && f.content;
    setTimeout(() => { if (this.onload) this.onload(); }, 0);
  }
}

const sandbox = {
  console: { log(){}, warn(){}, error(){} },
  document, localStorage: store,
  location: { search: '' }, navigator: { userAgent: 'node-test' },
  fetch: fakeFetch,
  setTimeout, clearTimeout, setInterval() { return 0; }, clearInterval() {},
  requestAnimationFrame(fn) { return 0; },
  matchMedia() { return { matches: false, addEventListener() {} }; },
  alert() {},
  Blob: FakeBlob, FileReader: FakeFileReader,
  URL: { createObjectURL() { return 'blob:fake'; }, revokeObjectURL() {} },
  AbortController, URLSearchParams, TextDecoder,
  addEventListener() {}
};
sandbox.window = sandbox;
sandbox.self = sandbox;
vm.createContext(sandbox);
vm.runInContext(code, sandbox);
const T = sandbox.__t;

let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log('PASS', name); }
  else { fail++; console.log('FAIL', name, extra === undefined ? '' : ':: ' + extra); }
}
const flush = (ms) => new Promise(r => setTimeout(r, ms || 15));

function baseState() {
  store._d = {};
  const s = T.load();
  s.name = 'Тестовая';
  s.charName = 'Глаша';
  s.provider = 'groq';
  s.keys = { groq: 'gsk_fake_test', cf: '', giga: '', zai: '', custom: '' };
  s.apiKey = 'gsk_fake_test';
  s.voiceMode = false;
  s.autoMemory = false;
  s.autoFallback = false;
  s.mode = 'normal';
  s.mood = null;
  s.memory = ['дача', 'дочь Есения'];
  s.lore = ['вымышленный лор для теста'];
  s.chats = [{ id: 'chat1', title: 'Чат 1', messages: [], createdAt: 1 }];
  s.activeChatId = 'chat1';
  s.chat = s.chats[0].messages;
  s.reqEst = { day: '', n: 0 };
  T.setS(s);
  net.calls = [];
  return s;
}
function addMsg(chat, role, content, extra) {
  const m = Object.assign({ role, content, t: Date.now(), time: '12:00', date: '27.12.2026' }, extra || {});
  chat.messages.push(m);
  return m;
}
function sysOf(call) { return call.body.messages.filter(x => x.role === 'system').map(x => x.content).join('\n'); }
function blocks(text) { return (text.match(/ТЕКУЩИЕ НАСТРОЙКИ ХОДА/g) || []).length; }
function findAll(root, pred, out) {
  out = out || [];
  (root.children || []).forEach(c => { if (pred(c)) out.push(c); findAll(c, pred, out); });
  return out;
}
function lastErrBubble() {
  const all = findAll(ids['msgs'], x => x.className && x.className.indexOf('bub g err') >= 0);
  return all[all.length - 1];
}

(async () => {
  // ---------- 1. A -> B -> A: режим и настроение в каждом запросе ----------
  {
    const s = baseState();
    const chat = s.chats[0];
    for (let i = 0; i < 12; i++) addMsg(chat, i % 2 ? 'assistant' : 'user', 'старое сообщение ' + i);
    s.mode = 'business'; s.mood = null;
    const m1 = addMsg(chat, 'user', 'Дай три шага для подготовки к встрече');
    const words = [['кот', 'стол', 'река'], ['пёс', 'стул', 'гора'], ['лес', 'окно', 'поле'], ['дом', 'дверь', 'сад']];
    net.handler = () => { const n = net.calls.length; const w = words[(n - 1) % words.length]; return mkRes(200, okBody('Ответ про ' + w.join(' и ') + ' номер ' + n)); };
    await T.processOne(m1, 'chat1');
    check('A: запрос ушёл', net.calls.length === 1, net.calls.length);
    const c1 = net.calls[0];
    const sp1 = sysOf(c1);
    check('A: режим Деловой в системном сообщении', /Активный режим: Деловой/.test(sp1));
    check('A: правило режима «вывод и действия без сцен»', /вывод и действия без сцен/.test(sp1));
    check('A: один блок настроек хода', blocks(sp1) === 1, blocks(sp1));
    check('A: служебные инструкции не попали в историю', !chat.messages.some(x => x.role === 'system'));
    const lastAsst = chat.messages[chat.messages.length - 1];
    check('A: ответ сохранён с meta', lastAsst.role === 'assistant' && lastAsst.meta && lastAsst.meta.provider === 'groq' && lastAsst.meta.model === 'openai/gpt-oss-120b', JSON.stringify(lastAsst.meta));
    check('A: счётчик запросов в meta', lastAsst.meta.reqs === 1, lastAsst.meta.reqs);

    s.mode = 'warm'; s.mood = 'Хреново';
    const m2 = addMsg(chat, 'user', 'Дай три шага для подготовки к встрече');
    await T.processOne(m2, 'chat1');
    const c2 = net.calls[1];
    const sp2 = sysOf(c2);
    check('B: режим Тёплый и настроение Хреново в новом запросе', /Активный режим: Тёплый/.test(sp2) && /Настроение: Хреново/.test(sp2));
    check('B: старого режима в запросе нет', !/Активный режим: Деловой/.test(sp2));
    check('B: один блок настроек хода', blocks(sp2) === 1, blocks(sp2));

    s.mode = 'business'; s.mood = 'Обсираем';
    const m3 = addMsg(chat, 'user', 'Дай три шага для подготовки к встрече');
    await T.processOne(m3, 'chat1');
    const sp3 = sysOf(net.calls[2]);
    check('A2: режим Деловой и настроение Обсираем', /Активный режим: Деловой/.test(sp3) && /Настроение: Обсираем/.test(sp3) && !/Настроение: Хреново/.test(sp3), (sp3.match(/Активный режим:[^.]*/) || [''])[0] + ' | ' + (sp3.match(/Настроение:[^.]*/) || [''])[0]);
    check('A2: ровно один набор правил стиля', blocks(sp3) === 1);
  }

  // ---------- 2. Только настроение + перезагрузка ----------
  {
    const s = baseState();
    s.mode = 'warm'; s.mood = 'Нормальное';
    check('Сохранение настроек прошло', T.save() === true);
    const back = T.load();
    check('Перезагрузка: режим восстановлен', back.mode === 'warm', back.mode);
    check('Перезагрузка: настроение восстановлено', back.mood === 'Нормальное', back.mood);
    T.setS(back);
    const snap = T.makeTurnSnapshot('chat1');
    check('Снимок хода заморожен', Object.isFrozen(snap) && Object.isFrozen(snap.personality));
    check('Снимок хода содержит режим и настроение', snap.mode === 'warm' && snap.mood === 'Нормальное');
  }

  // ---------- 3. Старая запись со сценой vs деловой режим ----------
  {
    const s = baseState();
    const chat = s.chats[0];
    const oldRec = addMsg(chat, 'user', 'Опиши сцену: позы, жесты, декорации и внутренний монолог');
    addMsg(chat, 'assistant', 'Она томно откинулась в кресле и поправила прядь волос.');
    const before = JSON.stringify(chat.messages);
    s.mode = 'business';
    const m = addMsg(chat, 'user', 'Дай три шага для подготовки к встрече');
    net.handler = () => mkRes(200, okBody('Три шага.'));
    await T.processOne(m, 'chat1');
    const sp = sysOf(net.calls[0]);
    check('Старая запись: приоритет у нового стиля', /Приоритет: прямой запрос в последнем сообщении важнее режима и настроения/.test(sp) && /Не описывай позы, жесты, декорации и внутренние монологи/.test(sp));
    check('Старая запись: запись не удалена и не изменена', chat.messages[0].content === oldRec.content && chat.messages[1].content.indexOf('томно откинулась') >= 0 && JSON.stringify(chat.messages).indexOf(before.slice(1, -1)) >= 0);
  }

  // ---------- 4. Переключение чата во время ответа ----------
  {
    const s = baseState();
    s.chats.push({ id: 'chat2', title: 'Чат 2', messages: [], createdAt: 2 });
    let release;
    const gate = new Promise(r => { release = r; });
    const m = addMsg(s.chats[0], 'user', 'вопрос в первом чате');
    const origFetch = sandbox.fetch;
    sandbox.fetch = function (url, opts) {
      net.calls.push({ url, provider: opts.headers['x-provider'], body: JSON.parse(opts.body) });
      return gate.then(() => mkRes(200, okBody('Ответ для первого чата')));
    };
    const p = T.processOne(m, 'chat1');
    await flush(5);
    s.activeChatId = 'chat2';
    s.chat = s.chats[1].messages;
    release();
    await p;
    const c1 = s.chats[0].messages, c2 = s.chats[1].messages;
    check('Смена чата: ответ лёг в исходный чат', c1[c1.length - 1].role === 'assistant' && c1[c1.length - 1].content === 'Ответ для первого чата');
    check('Смена чата: во второй чат ничего не попало', c2.length === 0, c2.length);
    sandbox.fetch = origFetch;
  }

  // ---------- 5-8. Ошибки: 429, 401, 5xx ----------
  {
    const s = baseState();
    const chat = s.chats[0];
    net.handler = () => mkRes(429, { error: { message: 'rate limit' } }, { 'Retry-After': '7' });
    let m = addMsg(chat, 'user', 'раз');
    await T.processOne(m, 'chat1');
    check('429: ровно один запрос без автоцикла', net.calls.length === 1, net.calls.length);
    let lastErr = lastErrBubble();
    check('429: показан Retry-After', lastErr && /Повтори через 7 с/.test(lastErr.children[0].textContent), lastErr && lastErr.children[0].textContent);
    check('429: ответ не добавлен в историю', !chat.messages.some(x => x.role === 'assistant'));

    net.calls = []; net.handler = () => mkRes(401, { error: { message: 'invalid key' } });
    m = addMsg(chat, 'user', 'два');
    await T.processOne(m, 'chat1');
    check('401: ровно один запрос', net.calls.length === 1, net.calls.length);
    lastErr = lastErrBubble();
    check('401: сообщение о ключе', lastErr && /Ключ не принят \(401\)/.test(lastErr.children[0].textContent), lastErr && lastErr.children[0].textContent);
    const retryBtns = lastErr ? lastErr.children.filter(x => x.className === 'retry') : [];
    check('401: кнопки повтора нет', retryBtns.length === 0);

    net.calls = []; let n5 = 0;
    net.handler = () => (++n5 === 1 ? mkRes(500, { error: 'boom' }) : mkRes(200, okBody('После повтора')));
    m = addMsg(chat, 'user', 'три');
    await T.processOne(m, 'chat1');
    check('5xx: один повтор (2 запроса)', net.calls.length === 2, net.calls.length);
    const lastAsst = chat.messages[chat.messages.length - 1];
    check('5xx: ответ получен, счётчик запросов 2', lastAsst.role === 'assistant' && lastAsst.meta && lastAsst.meta.reqs === 2, lastAsst.meta && lastAsst.meta.reqs);

    net.calls = []; net.handler = () => mkRes(500, { error: 'boom' });
    m = addMsg(chat, 'user', 'четыре');
    await T.processOne(m, 'chat1');
    check('5xx дважды: всего 2 запроса, без скрытого резерва', net.calls.length === 2, net.calls.length);
  }

  // ---------- 9. Авторежим: видимый резерв при 429 ----------
  {
    const s = baseState();
    s.autoFallback = true;
    s.keys.cf = 'cf_fake_key';
    s.cfAccount = 'fakeaccountid';
    s.mode = 'warm';
    s.mood = 'Ржем';
    const chat = s.chats[0];
    const m = addMsg(chat, 'user', 'привет');
    net.handler = (prov) => prov === 'groq' ? mkRes(429, { error: 'limit' }, { 'Retry-After': '5' }) : mkRes(200, okBody('Ответ от Cloudflare'));
    await T.processOne(m, 'chat1');
    check('Авторезерв: два запроса (Groq 429 -> Cloudflare)', net.calls.length === 2 && net.calls[0].provider === 'groq' && net.calls[1].provider === 'cf', net.calls.map(c => c.provider).join(','));
    const asst = chat.messages[chat.messages.length - 1];
    check('Авторезерв: переключение видно в meta', asst.meta && asst.meta.provider === 'cf' && asst.meta.switchFrom === 'groq' && /429/.test(asst.meta.switchReason || ''), JSON.stringify(asst.meta));
    check('Авторезерв: текст подписи с причиной', /переключение с Groq/.test(T.metaText(asst.meta)) && /запросов: 2 \(оценка\)/.test(T.metaText(asst.meta)), T.metaText(asst.meta));
    check('Авторезерв: во втором запросе тот же снимок настроек', /Активный режим: Тёплый/.test(sysOf(net.calls[1])) && /Настроение: Ржем/.test(sysOf(net.calls[1])));

    s.provider = 'cf';
    const snap = T.makeTurnSnapshot('chat1');
    const plan = T.planCandidates(snap, 'что на фото?', true);
    check('Автовыбор: для картинки только модель со зрением', plan.list.length === 1 && plan.list[0] === 'groq', JSON.stringify(plan));
    const plan2 = T.planCandidates(snap, 'привет', false);
    check('Автовыбор: текущий провайдер первым для обычного диалога', plan2.list[0] === 'cf', JSON.stringify(plan2));
  }

  // ---------- 10. Ручной режим не переключается ----------
  {
    const s = baseState();
    s.autoFallback = false;
    s.keys.cf = 'cf_fake_key'; s.cfAccount = 'fakeaccountid';
    const chat = s.chats[0];
    const m = addMsg(chat, 'user', 'привет');
    net.handler = () => mkRes(429, { error: 'limit' }, { 'Retry-After': '3' });
    await T.processOne(m, 'chat1');
    check('Ручной режим: резерв не используется', net.calls.length === 1 && net.calls[0].provider === 'groq', net.calls.map(c => c.provider).join(','));
  }

  // ---------- 11. Экспорт/импорт ----------
  {
    const s = baseState();
    s.memory = ['дача', 'дочь Есения', 'Дача'];
    s.mood = 'Ржем'; s.mode = 'business';
    s.diary = [{ id: 1, date: '27.12.2026', type: 'tarot', title: 'Тест', text: 'вымышленный текст' }];
    ids['backup-msg'] = El('p');
    lastBlob = null;
    const clickSave = ids['backup-save']._h.click[0];
    clickSave();
    check('Экспорт: файл создан', !!lastBlob);
    const pack = JSON.parse(lastBlob.parts.join(''));
    check('Экспорт: версия 2', pack.version === 2 && pack.type === 'gtr-memory-backup');
    check('Экспорт: ключей и apiKey нет', !('keys' in pack.state) && !('apiKey' in pack.state) && JSON.stringify(pack).indexOf('gsk_fake_test') < 0 && JSON.stringify(pack).indexOf('cf_fake_key') < 0);
    check('Экспорт: данные на месте', pack.state.memory.length === 3 && pack.state.mode === 'business' && pack.state.mood === 'Ржем');
    check('Экспорт: предупреждение о личных данных', /личные сведения/.test(ids['backup-msg'].textContent) && /Ключи API в файл не входят/.test(ids['backup-msg'].textContent));

    let v = T.validateBackup(pack);
    check('Импорт: корректный файл проходит проверку', !v.err && v.version === 2 && v.state.memory.length === 3, JSON.stringify(v.err));
    v = T.validateBackup({ app: 'gertruda', type: 'gtr-memory-backup', version: 3, state: {} });
    check('Импорт: более новая версия отклонена', !!v.err && /более новой версией/.test(v.err), v.err);
    v = T.validateBackup({ app: 'gertruda', type: 'gtr-memory-backup', version: 2, state: { memory: 'не список' } });
    check('Импорт: повреждённая структура отклонена', !!v.err && /memory/.test(v.err), v.err);
    v = T.validateBackup(null);
    check('Импорт: мусор отклонён', !!v.err);

    const legacy = { app: 'gertruda', type: 'gtr-memory-backup', version: 1, localStorage: { gtr_v2: JSON.stringify({ memory: ['старый факт'], keys: { groq: 'gsk_leak' }, apiKey: 'gsk_leak' }) } };
    v = T.validateBackup(legacy);
    check('Импорт v1: проходит, ключи вырезаны', !v.err && v.version === 1 && !v.state.keys && !v.state.apiKey && v.state.memory[0] === 'старый факт', JSON.stringify(v.err || v.state));

    const prev = T.backupPreview(pack.state, 2);
    check('Импорт: предпросмотр считает записи и конфликты', /Версия файла: 2/.test(prev) && /Память: в файле 3/.test(prev) && /Будет заменено/.test(prev) && /Ключи API и вход не меняются/.test(prev), prev);

    const s2 = baseState();
    s2.keys = { groq: 'gsk_current_key', cf: 'cf_current_key', giga: '', zai: '', custom: '' };
    s2.apiKey = 'gsk_current_key';
    const importPack = JSON.parse(JSON.stringify(pack));
    importPack.state.memory = ['новая память', 'Новая память', 'ещё факт'];
    ids['backup-file']._h.change[0].call({ files: [{ content: JSON.stringify(importPack) }] });
    await flush(10);
    check('Импорт UI: показан предпросмотр', ids['backup-confirm'].hidden === false && /Версия файла: 2/.test(ids['backup-confirm-text'].textContent));
    try { ids['backup-yes']._h.click[0](); } catch (e) { console.log('renderAll после импорта:', String(e && e.message || e)); }
    const after = T.load();
    check('Импорт UI: данные применены, дубли убраны', after.memory.length === 2 && after.memory[0] === 'новая память' && after.mode === 'business' && after.mood === 'Ржем', JSON.stringify(after.memory));
    check('Импорт UI: текущие ключи сохранены', after.keys.groq === 'gsk_current_key' && after.keys.cf === 'cf_current_key' && after.apiKey === 'gsk_current_key', JSON.stringify(after.keys));
  }

  // ---------- 12. Независимая проверка ----------
  {
    const s = baseState();
    s.keys.cf = 'cf_fake_key'; s.cfAccount = 'fakeaccountid';
    s.chats[0].messages.push({ role: 'assistant', content: 'Ответ с возможной ошибкой', meta: { provider: 'groq', model: 'openai/gpt-oss-120b', reqs: 1 } });
    net.calls = [];
    net.handler = () => mkRes(200, okBody('Ошибок не вижу'));
    T.showVerifyOffer();
    const offer = ids['msgs'].children[ids['msgs'].children.length - 1];
    check('Проверка: предложение показывает, что и куда отправить', /Независимая проверка/.test(offer.children[0].textContent) && /без памяти, истории и имени/.test(offer.children[0].textContent) && /Cloudflare/.test(offer.children[0].textContent), offer.children[0].textContent);
    await T.runVerify('cf', 'Ответ с возможной ошибкой');
    const result = ids['msgs'].children[ids['msgs'].children.length - 1];
    check('Проверка: запрос ушёл только с текстом ответа', net.calls.length === 1 && net.calls[0].provider === 'cf' && JSON.stringify(net.calls[0].body.messages).indexOf('дочь Есения') < 0 && JSON.stringify(net.calls[0].body.messages).indexOf('Ответ с возможной ошибкой') >= 0);
    check('Проверка: результат показан', /Проверка · Cloudflare/.test(result.textContent), result.textContent);
  }

  // ---------- 13. Миграция старых настроек ----------
  {
    store._d = {};
    store.setItem('gtr_v2', JSON.stringify({ provider: 'groq', keys: { groq: 'gsk_old' }, memory: ['дача'], autoFallback: true, chat: [], chats: [] }));
    const s = T.load();
    check('Миграция: автовыбор выключен для старой установки', s.autoFallback === false, s.autoFallback);
    check('Миграция: режим по умолчанию, данные сохранены', s.mode === 'normal' && s.memory[0] === 'дача' && s.keys.groq === 'gsk_old');
    T.setS(s);
    check('Миграция: повторная загрузка не сбрасывает выбор', (() => { s.autoFallback = true; T.save(); return T.load().autoFallback === true; })());
  }

  // ---------- 14. Повтор ответа без дублей ----------
  {
    check('Повтор: похожий ответ распознан', T.isRepeatText('А, точно, Соня — племянница, Есения — дочь. Всё прояснилось.', 'Ой, извини, Соня — племянница, Есения — дочь. Всё прояснилось.'));
    check('Повтор: обычный ответ не считается повтором', !T.isRepeatText('Три шага: раз, два, три.', 'Привет, как дела?'));
  }

  // ---------- 15. Продолжение после вызова инструмента ----------
  {
    const s = baseState();
    s.mode = 'business';
    const chat = s.chats[0];
    const m = addMsg(chat, 'user', 'Посчитай 2+2');
    net.calls = [];
    net.handler = (prov, body, n) => {
      if (n === 1) return mkRes(200, { choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ id: 't1', type: 'function', function: { name: 'calculator', arguments: '{"expression":"2+2"}' } }] } }] });
      return mkRes(200, okBody('4'));
    };
    await T.processOne(m, 'chat1');
    check('Инструмент: два раунда запроса', net.calls.length === 2, net.calls.length);
    const second = net.calls[1].body.messages;
    check('Инструмент: результат калькулятора передан модели', second.some(x => x.role === 'tool' && x.content === '4'));
    check('Инструмент: тот же снимок режима во втором раунде', /Активный режим: Деловой/.test(sysOf(net.calls[1])));
    const asst = chat.messages[chat.messages.length - 1];
    check('Инструмент: служебный раунд не попал в историю, счётчик 2', asst.content === '4' && asst.meta && asst.meta.reqs === 2 && !chat.messages.some(x => x.role === 'tool'));
  }

  // ---------- 16. Повтор после ошибки берёт новый снимок ----------
  {
    const s = baseState();
    const chat = s.chats[0];
    const m = addMsg(chat, 'user', 'Дай три шага для подготовки к встрече');
    net.handler = () => mkRes(429, { error: 'limit' }, { 'Retry-After': '1' });
    await T.processOne(m, 'chat1');
    check('Повтор: после 429 ошибка показана', !chat.messages.some(x => x.role === 'assistant'));
    s.mode = 'warm'; s.mood = 'Ржем';
    net.calls = [];
    net.handler = () => mkRes(200, okBody('Новый ответ после смены стиля'));
    await T.processOne(m, 'chat1');
    const sp = sysOf(net.calls[0]);
    check('Повтор: новый запрос использует новый режим и настроение', /Активный режим: Тёплый/.test(sp) && /Настроение: Ржем/.test(sp) && !/Активный режим: Обычный/.test(sp));
  }

  console.log('\nИТОГО: passed=' + pass + ' failed=' + fail);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('TEST CRASH', e); process.exit(2); });
