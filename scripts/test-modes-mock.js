// Офлайн-тест клиентской логики index.html с имитацией API и вымышленными данными.
// Ничего не отправляет в сеть и не меняет файлы проекта.
'use strict';
const fs = require('fs');
const vm = require('vm');
const path = require('path');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const m = html.match(/<script>\s*\(function\(\)\{([\s\S]*?)\}\)\(\);\s*<\/script>\s*<\/body>/);
if (!m) { console.error('inline script not found'); process.exit(1); }
let code = '(function(){' + m[1] + '\n;window.__t={load:load,save:save,getS:function(){return S},setS:function(x){S=x},sysPrompt:sysPrompt,makeTurnSnapshot:makeTurnSnapshot,planCandidates:planCandidates,providerModel:providerModel,providerCandidates:providerCandidates,processOne:processOne,validateBackup:validateBackup,backupPreview:backupPreview,dedupeStrings:dedupeStrings,metaText:metaText,isRepeatText:isRepeatText,showVerifyOffer:showVerifyOffer,runVerify:runVerify,countRequest:countRequest,renderChat:renderChat,$:$,messagesOf:messagesOf,chatById:chatById,currentStateObj:currentStateObj,recordStateChange:recordStateChange,stateBlock:stateBlock,compactStateLine:compactStateLine,memText:memText,memKind:memKind,findDuplicateMemory:findDuplicateMemory,renderMem:renderMem,buildVerifyPayload:buildVerifyPayload,showCouncilOffer:showCouncilOffer,runCouncil:runCouncil,verifyProviders:verifyProviders,ensureVariants:ensureVariants,activeVariant:activeVariant,switchVariant:switchVariant,regenerateMessage:regenerateMessage,abortCurrentTurn:abortCurrentTurn,trimHistory:trimHistory,relevantMemory:relevantMemory,classifyTask:classifyTask,memTokens:memTokens,memStem:memStem,backupSum:backupSum,keyFor:keyFor,sessionKeys:sessionKeys,addAssistantVariant:addAssistantVariant,getCurrentTurn:function(){return currentTurn},normalizeOcrText:normalizeOcrText,visibleUserText:visibleUserText};\n})();';

function El(tag) {
  const h = {};
  return {
    tagName: (tag || 'DIV').toUpperCase(),
    children: [], parentNode: null, style: {}, dataset: {}, attributes: {},
    value: '', textContent: '', hidden: false, checked: false,
    files: null, src: '', className: '', id: '', title: '',
    get innerHTML() { return this._ih || ''; },
    set innerHTML(v) { this._ih = String(v); this.children = []; },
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
  const res = net.handler ? net.handler(provider, body, net.calls.length, opts) : null;
  return Promise.resolve(res || mkRes(200, okBody('Ответ модели')));
}
function findAll(el, pred){ let out = []; (function walk(n){ if(!n) return; if(pred(n)) out.push(n); (n.children || []).forEach(walk); })(el); return out; }
function mkSSE(parts, opts, hang){
  const enc = new TextEncoder(); let idx = 0; let rejectPending = null;
  function abortErr(){ const e = new Error('aborted'); e.name = 'AbortError'; return e; }
  if (opts && opts.signal) opts.signal.addEventListener('abort', () => { if (rejectPending) { const r = rejectPending; rejectPending = null; r(abortErr()); } });
  return { ok: true, status: 200, headers: { get(h){ return h === 'content-type' ? 'text/event-stream' : null; } }, body: { getReader(){ return { read(){
    if (idx < parts.length) { const s = 'data: ' + JSON.stringify({ choices: [{ delta: { content: parts[idx++] } }] }) + '\n\n'; return Promise.resolve({ done: false, value: enc.encode(s) }); }
    if (hang) { return new Promise((_, rej) => { rejectPending = rej; if (opts && opts.signal && opts.signal.aborted) rej(abortErr()); }); }
    return Promise.resolve({ done: true });
  } }; } } };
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
    s.reserveAllowed.cf = true;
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
    s.autoSelect = true;
    s.reserveAllowed.groq = true;
    const snap = T.makeTurnSnapshot('chat1');
    const plan = T.planCandidates(snap, 'что на фото?', true);
    check('Автовыбор: для картинки только модель со зрением', plan.list.length === 1 && plan.list[0] === 'groq', JSON.stringify(plan));
    s.autoSelect = false;
    const snap2 = T.makeTurnSnapshot('chat1');
    const plan2 = T.planCandidates(snap2, 'привет', false);
    check('Без автовыбора под задачу обычный диалог идёт к основному', plan2.list[0] === 'cf', JSON.stringify(plan2));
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
    check('Экспорт: версия 3 (полная копия)', pack.version === 3 && pack.checksum && pack.format === 'full' && pack.type === 'gtr-memory-backup');
    check('Экспорт: ключей и apiKey нет', !('keys' in pack.state) && !('apiKey' in pack.state) && JSON.stringify(pack).indexOf('gsk_fake_test') < 0 && JSON.stringify(pack).indexOf('cf_fake_key') < 0);
    check('Экспорт: данные на месте', pack.state.memory.length === 3 && pack.state.mode === 'business' && pack.state.mood === 'Ржем');
    check('Экспорт: предупреждение о личных данных', /личные сведения/.test(ids['backup-msg'].textContent) && /Ключи API в файл не входят/.test(ids['backup-msg'].textContent));

    let v = T.validateBackup(pack);
    check('Импорт: корректный файл проходит проверку', !v.err && v.version === 3 && v.state.memory.length === 3, JSON.stringify(v.err));
    v = T.validateBackup({ app: 'gertruda', type: 'gtr-memory-backup', version: 4, state: {} });
    check('Импорт: более новая версия отклонена', !!v.err && /более новой версией/.test(v.err), v.err);
    v = T.validateBackup({ app: 'gertruda', type: 'gtr-memory-backup', version: 2, state: { memory: 'не список' } });
    check('Импорт: повреждённая структура отклонена', !!v.err && /memory/.test(v.err), v.err);
    v = T.validateBackup(null);
    check('Импорт: мусор отклонён', !!v.err);

    const legacy = { app: 'gertruda', type: 'gtr-memory-backup', version: 1, localStorage: { gtr_v2: JSON.stringify({ memory: ['старый факт'], keys: { groq: 'gsk_leak' }, apiKey: 'gsk_leak' }) } };
    v = T.validateBackup(legacy);
    check('Импорт v1: проходит, ключи вырезаны', !v.err && v.version === 1 && !v.state.keys && !v.state.apiKey && v.state.memory[0] === 'старый факт', JSON.stringify(v.err || v.state));

    const prev = T.backupPreview(pack.state, 3);
    check('Импорт: предпросмотр считает записи и конфликты', /Версия файла: 3/.test(prev) && /Память: в файле 3/.test(prev) && /Будет заменено/.test(prev) && /Ключи API и вход не меняются/.test(prev), prev);

    const s2 = baseState();
    s2.keys = { groq: 'gsk_current_key', cf: 'cf_current_key', giga: '', zai: '', custom: '' };
    s2.apiKey = 'gsk_current_key';
    const importPack = JSON.parse(JSON.stringify(pack));
    importPack.state.memory = ['новая память', 'Новая память', 'ещё факт'];
    importPack.checksum = T.backupSum(importPack.state, 3);
    ids['backup-file']._h.change[0].call({ files: [{ content: JSON.stringify(importPack) }] });
    await flush(10);
    check('Импорт UI: показан предпросмотр', ids['backup-confirm'].hidden === false && /Версия файла: 3/.test(ids['backup-confirm-text'].textContent));
    try { ids['backup-yes']._h.click[0](); } catch (e) { console.log('renderAll после импорта:', String(e && e.message || e)); }
    const after = T.load();
    check('Импорт UI: данные применены, дубли сохранены без автоудаления', after.memory.length === 3 && after.memory[0] === 'новая память' && after.mode === 'business' && after.mood === 'Ржем', JSON.stringify(after.memory));
    check('Импорт UI: текущие ключи сохранены', after.keys.groq === 'gsk_current_key' && after.keys.cf === 'cf_current_key' && after.apiKey === 'gsk_current_key', JSON.stringify(after.keys));
  }

  // ---------- 12. Независимая проверка ----------
  {
    const s = baseState();
    s.keys.cf = 'cf_fake_key'; s.cfAccount = 'fakeaccountid'; s.reserveAllowed.cf = true;
    s.chats[0].messages.push({ role: 'assistant', content: 'Ответ с возможной ошибкой', meta: { provider: 'groq', model: 'openai/gpt-oss-120b', reqs: 1 } });
    net.calls = [];
    net.handler = () => mkRes(200, okBody('Ошибок не вижу'));
    T.showVerifyOffer();
    const offer = ids['msgs'].children[ids['msgs'].children.length - 1];
    const offerText = findAll(offer, x => x.textContent).map(x => x.textContent).join(' ');
    check('Проверка: предложение показывает получателя, режимы и состав', /Независимая проверка/.test(offerText) && /Cloudflare/.test(offerText) && /Только ответ/.test(offerText) && /Вопрос и ответ/.test(offerText) && /Углублённо/.test(offerText) && /Точно будет отправлено/.test(offerText), offerText);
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

  // ---------- 17. Состояние: история изменений, предыдущее состояние, компактность ----------
  {
    const s = baseState();
    const before = T.currentStateObj();
    s.mode = 'business'; s.mood = 'Хреново';
    T.recordStateChange('кнопка «Режим общения»', before);
    check('Состояние: запись об изменении создана', s.stateLog.length === 1 && s.stateLog[0].src === "кнопка «Режим общения»" && typeof s.stateLog[0].t === 'number', JSON.stringify(s.stateLog));
    const ch = s.stateLog[0].changes || [];
    const cm = ch.find(x => x.k === 'mode'), cmood = ch.find(x => x.k === 'mood');
    check('Состояние: старые и новые значения режима/настроения', cm && cm.from === 'normal' && cm.to === 'business' && cmood && cmood.from === null && cmood.to === 'Хреново', JSON.stringify(ch));
    check('Состояние: предыдущее состояние сохранено', s.lastState && s.lastState.mode === 'normal' && s.lastState.mood === null);
    let b2 = T.currentStateObj(); s.personality.humor = 40; T.recordStateChange('ползунок «Юмор»', b2);
    b2 = T.currentStateObj(); s.personality.humor = 30; T.recordStateChange('ползунок «Юмор»', b2);
    const top = s.stateLog[0];
    check('Состояние: быстрые движения ползунка объединены', s.stateLog.length === 2 && top.changes.length === 1 && top.changes[0].k === 'humor' && top.changes[0].to === 30, JSON.stringify(top));
    const snap = T.makeTurnSnapshot('chat1');
    const blk = T.stateBlock(snap);
    check('Промпт: компактный снимок, предыдущее состояние и изменения', /СОСТОЯНИЕ \(компактный снимок\)/.test(blk) && /Предыдущее состояние/.test(blk) && /режим Обычный→Деловой/.test(blk) && /настроение нет→Хреново/.test(blk) && /ползунок «Юмор»/.test(blk) && /не угадывай/.test(blk), blk.slice(0, 400));
    check('Промпт: ползунки одной строкой (без 22 отдельных строк)', (blk.split('\n').filter(Boolean)[0].match(/ползунки:/g) || []).length === 1 && !/НАСТРОЙКИ ХАРАКТЕРА/.test(T.sysPrompt(snap)));
    const sys = T.sysPrompt(snap);
    check('Промпт: размер системного промпта разумный (< 8000 знаков)', sys.length < 8000, sys.length);
    // снимок уходит в запрос и не попадает в историю
    const chat = s.chats[0];
    const m = addMsg(chat, 'user', 'Какие настройки я меняла?');
    net.calls = []; net.handler = () => mkRes(200, okBody('Ты меняла режим на Деловой.'));
    await T.processOne(m, 'chat1');
    const sp = sysOf(net.calls[0]);
    check('Промпт: состояние ушло в запрос, история чистая', /режим Обычный→Деловой/.test(sp) && /Предыдущее состояние/.test(sp) && !chat.messages.some(x => x.role === 'system'));
  }

  // ---------- 18. Два переключателя и автовозврат без проверочных запросов ----------
  {
    const s = baseState();
    s.provider = 'groq'; s.keys.cf = 'cf_fake'; s.cfAccount = 'acc';
    s.autoFallback = true; s.autoSelect = false; s.reserveAllowed = { groq: false, cf: true, zai: false, giga: false, custom: false };
    const chat = s.chats[0];
    let m = addMsg(chat, 'user', 'привет');
    net.calls = [];
    net.handler = (prov) => prov === 'groq' ? mkRes(429, { error: 'limit' }, { 'Retry-After': '60' }) : mkRes(200, okBody('Ответ Cloudflare'));
    await T.processOne(m, 'chat1');
    check('Резерв: Groq 429 → разрешённый Cloudflare, 2 запроса', net.calls.length === 2 && net.calls[0].provider === 'groq' && net.calls[1].provider === 'cf', net.calls.map(c => c.provider).join(','));
    check('Резерв: пауза по Retry-After записана', s.reserveCooldown && s.reserveCooldown.reserve === 'cf' && s.reserveCooldown.until > Date.now() + 50000, JSON.stringify(s.reserveCooldown));
    net.calls = []; net.handler = () => mkRes(200, okBody('Ещё ответ'));
    m = addMsg(chat, 'user', 'ещё вопрос');
    await T.processOne(m, 'chat1');
    check('Резерв: во время паузы Groq не дёргаем, идём в резерв', net.calls.length === 1 && net.calls[0].provider === 'cf', net.calls.map(c => c.provider).join(','));
    const asst2 = chat.messages[chat.messages.length - 1];
    check('Резерв: в ответе видна причина переключения', asst2.meta && asst2.meta.provider === 'cf' && asst2.meta.switchFrom === 'groq' && /Retry-After|паузы/.test(asst2.meta.switchReason || ''), JSON.stringify(asst2.meta));
    s.reserveCooldown.until = Date.now() - 1000;
    const plan = T.planCandidates(T.makeTurnSnapshot('chat1'), 'привет', false);
    check('Автовозврат: после паузы основной снова первый, без проверочных запросов', plan.list[0] === 'groq' && net.calls.length === 1, JSON.stringify(plan.list));
    // резерв не разрешён — не используется
    const s2 = baseState(); s2.autoFallback = true; s2.autoSelect = false; s2.keys.cf = 'cf_fake'; s2.cfAccount = 'acc';
    const chat2 = s2.chats[0]; const m2 = addMsg(chat2, 'user', 'привет');
    net.calls = []; net.handler = () => mkRes(429, { error: 'limit' }, { 'Retry-After': '5' });
    await T.processOne(m2, 'chat1');
    check('Резерв не разрешён владельцем — переключения нет', net.calls.length === 1 && net.calls[0].provider === 'groq', net.calls.map(c => c.provider).join(','));
    // автовыбор под задачу не даёт права на резерв при сбое
    const s3 = baseState(); s3.autoFallback = false; s3.autoSelect = true; s3.keys.cf = 'cf_fake'; s3.cfAccount = 'acc'; s3.reserveAllowed.cf = true;
    const chat3 = s3.chats[0]; const m3 = addMsg(chat3, 'user', 'привет');
    net.calls = []; net.handler = (prov) => prov === 'groq' ? mkRes(429, { error: 'limit' }, { 'Retry-After': '5' }) : mkRes(200, okBody('cf'));
    await T.processOne(m3, 'chat1');
    check('Автовыбор под задачу без резервного переключателя: при 429 остаёмся на Groq', net.calls.length === 1 && net.calls[0].provider === 'groq', net.calls.map(c => c.provider).join(','));
  }

  // ---------- 19. Временный ключ на сессию ----------
  {
    const s = baseState();
    s.keys.groq = ''; s.apiKey = ''; s.provider = 'groq';
    delete T.sessionKeys.groq;
    if (!ids['key-session']) ids['key-session'] = El('input');
    if (!ids['key-in']) ids['key-in'] = El('input');
    ids['key-in'].value = 'gsk_temp_session_only'; ids['key-session'].checked = true;
    ids['key-save']._h.click[0]();
    check('Временный ключ: работает в этой вкладке', T.keyFor('groq') === 'gsk_temp_session_only' && T.sessionKeys.groq === 'gsk_temp_session_only');
    check('Временный ключ: не попал в S и localStorage', s.keys.groq === '' && s.apiKey === '' && String(store.getItem('gtr_v2')).indexOf('gsk_temp_session_only') < 0);
    ids['key-session'].checked = false; ids['key-in'].value = 'gsk_perm_fake';
    ids['key-save']._h.click[0]();
    check('Постоянный ключ заменяет временный', T.keyFor('groq') === 'gsk_perm_fake' && s.keys.groq === 'gsk_perm_fake' && !T.sessionKeys.groq);
  }

  // ---------- 20. Память: без удаления по длине, закрепление, дубли, корзина ----------
  {
    store._d = {};
    store.setItem('gtr_v2', JSON.stringify({ memory: ['ок', 'коротко', 'дача', 'старый факт без изменений'], chat: [], chats: [] }));
    const loaded = T.load();
    check('Память: при загрузке ничего не удалено и не переписано', loaded.memory.length === 4 && loaded.memory[0] === 'ок' && loaded.memory[2] === 'дача' && loaded.memory[3] === 'старый факт без изменений', JSON.stringify(loaded.memory));
    const s = baseState(); s.memory = ['дача', 'люблю кофе']; T.setS(s);
    if (!ids['mem-note']) ids['mem-note'] = El('div');
    if (!ids['mem-in']) ids['mem-in'] = El('input');
    if (!ids['mem-kind']) ids['mem-kind'] = El('select');
    if (!ids['mem-add']) ids['mem-add'] = El('button');
    ids['mem-note'].textContent = '';
    const memList = () => ids['mem-list'].children;
    ids['mem-in'].value = 'Дача'; ids['mem-kind'].value = 'fact';
    ids['mem-add']._h.click[0]();
    check('Память: дубликат не добавлен, показано сообщение', s.memory.length === 2 && /уже есть/.test(ids['mem-note'].textContent), ids['mem-note'].textContent);
    ids['mem-in'].value = 'наверное, она устала'; ids['mem-kind'].value = 'assumption';
    ids['mem-add']._h.click[0]();
    check('Память: новая запись — объект с типом «предположение»', s.memory.length === 3 && s.memory[0].text === 'наверное, она устала' && s.memory[0].kind === 'assumption', JSON.stringify(s.memory[0]));
    let li = memList()[0];
    let pin = li.children.find(x => x.className === 'mem-pin');
    pin._h.click[0]();
    check('Память: закрепление работает', s.memory[0].pinned === true);
    li = memList()[0];
    let x = li.children.find(b => b.className === 'x');
    x._h.click[0]();
    check('Память: удаление требует подтверждения (первый клик)', s.memory.length === 3 && s.memoryTrash.length === 0);
    const x2 = li.children.find(b => b.className === 'x');
    x2._h.click[0]();
    check('Память: второе нажатие — запись в корзине', s.memory.length === 2 && s.memoryTrash.length === 1 && s.memoryTrash[0].text === 'наверное, она устала' && s.memoryTrash[0].pinned === true, JSON.stringify(s.memoryTrash));
    const restoreBtn = findAll(ids['mem-trash-box'], el => el.tagName === 'BUTTON' && el.textContent === 'Вернуть')[0];
    check('Память: в корзине есть кнопка «Вернуть»', !!restoreBtn);
    if (restoreBtn) restoreBtn._h.click[0]();
    check('Память: запись восстановлена с закреплением', s.memory.length === 3 && s.memory[0].text === 'наверное, она устала' && s.memory[0].pinned === true && s.memoryTrash.length === 0, JSON.stringify(s.memory[0]));
  }

  // ---------- 21. /проверка: три режима, состав, исключение личных данных ----------
  {
    const s = baseState(); s.name = 'Света'; s.memory = ['дача', 'анемия'];
    const chat = s.chats[0];
    addMsg(chat, 'user', 'Света спрашивает про дачу');
    addMsg(chat, 'assistant', 'Ответ Светы про дачу и анемию', { meta: { provider: 'groq', model: 'openai/gpt-oss-120b', reqs: 1 } });
    const pa = T.buildVerifyPayload('answer', {});
    check('Проверка/ответ: только ответ', /ответ \(\d+ знаков\)/.test(pa.desc) && !/вопрос/.test(pa.desc) && !/память/.test(pa.desc) && pa.text.indexOf('Ответ Светы') >= 0);
    const pq = T.buildVerifyPayload('qa', {});
    check('Проверка/вопрос+ответ: состав из двух частей', /ответ/.test(pq.desc) && /вопрос/.test(pq.desc) && pq.text.indexOf('Света спрашивает про дачу') >= 0);
    const pd = T.buildVerifyPayload('deep', { memory: [1], history: [0] });
    check('Проверка/углублённо: выбранные память и история', /память: 1 записей/.test(pd.desc) && /история: 1 сообщений/.test(pd.desc) && pd.text.indexOf('анемия') >= 0 && pd.text.indexOf('Света спрашивает про дачу') >= 0);
    const pan = T.buildVerifyPayload('deep', { memory: [0, 1], history: [0], anon: true });
    check('Проверка: исключение личных данных работает', /личные данные исключены/.test(pan.desc) && pan.text.indexOf('анемия') < 0 && pan.text.indexOf('дача') < 0 && pan.text.indexOf('Света') < 0 && pan.text.indexOf('Пользователь') >= 0, pan.text.slice(0, 200));
    // предложение не отправляет запрос до подтверждения
    s.keys.cf = 'cf_fake'; s.cfAccount = 'acc'; s.reserveAllowed.cf = true;
    net.calls = []; T.showVerifyOffer();
    check('Проверка: до подтверждения запросов нет', net.calls.length === 0);
  }

  // ---------- 22. /совет: согласие и независимые ответы ----------
  {
    const s = baseState(); s.keys.cf = 'cf_fake'; s.cfAccount = 'acc'; s.reserveAllowed.cf = true;
    addMsg(s.chats[0], 'user', 'Как подготовиться к встрече?');
    net.calls = [];
    T.showCouncilOffer('');
    const offer = ids['msgs'].children[ids['msgs'].children.length - 1];
    const offerText = findAll(offer, x => x.textContent).map(x => x.textContent).join(' ');
    check('Совет: предложение без запросов до согласия', net.calls.length === 0 && /Совет нескольких моделей/.test(offerText) && /Groq/.test(offerText) && /Cloudflare/.test(offerText), offerText.slice(0, 200));
    let n = 0;
    net.handler = (prov) => mkRes(200, okBody('Совет от ' + prov + ' №' + (++n)));
    await T.runCouncil('Как подготовиться к встрече?', ['groq', 'cf']);
    check('Совет: ответы двух моделей и анализ основной (3 запроса)', net.calls.length === 3 && net.calls[0].provider === 'groq' && net.calls[1].provider === 'cf' && net.calls[2].provider === 'groq', net.calls.map(c => c.provider).join(','));
    check('Совет: в запросы не уходит память', net.calls.every(c => JSON.stringify(c.body.messages).indexOf('дочь Есения') < 0));
    const lastNotice = ids['msgs'].children[ids['msgs'].children.length - 1];
    check('Совет: показан итог основной модели', /Итог · Groq/.test(lastNotice.textContent || ''), lastNotice.textContent);
  }

  // ---------- 23. Поток, остановка, варианты ответа ----------
  {
    const s = baseState();
    const chat = s.chats[0];
    let m = addMsg(chat, 'user', 'Расскажи потоком');
    net.calls = [];
    net.handler = (prov, body, n, opts) => mkSSE(['Привет', '! Это ', 'поток'], opts, false);
    await T.processOne(m, 'chat1');
    const asst = chat.messages[chat.messages.length - 1];
    check('Поток: SSE собран в ответ', net.calls[0].body.stream === true && asst.role === 'assistant' && asst.content === 'Привет! Это поток', JSON.stringify(asst.content));
    check('Поток: ответ один, счётчик 1', chat.messages.filter(x => x.role === 'assistant').length === 1 && asst.meta && asst.meta.reqs === 1);

    const s2 = baseState(); const chat2 = s2.chats[0];
    m = addMsg(chat2, 'user', 'Останови меня');
    net.calls = [];
    net.handler = (prov, body, n, opts) => mkSSE(['Начало ответа'], opts, true);
    const p = T.processOne(m, 'chat1');
    for (let i = 0; i < 40; i++) { await flush(10); const ct = T.getCurrentTurn(); if (ct && ct.partial) break; }
    T.abortCurrentTurn();
    await p;
    const asst2 = chat2.messages[chat2.messages.length - 1];
    check('Остановка: частичный ответ сохранён с пометкой stopped', asst2.role === 'assistant' && asst2.content === 'Начало ответа' && asst2.meta && asst2.meta.stopped === true, JSON.stringify(asst2));
    check('Остановка: без повторных запросов', net.calls.length === 1, net.calls.length);

    const s3 = baseState(); const chat3 = s3.chats[0];
    addMsg(chat3, 'user', 'Вопрос для вариантов');
    addMsg(chat3, 'assistant', 'Старый ответ', { meta: { provider: 'groq', model: 'openai/gpt-oss-120b', reqs: 1 } });
    s3.mode = 'warm';
    net.calls = []; net.handler = () => mkRes(200, okBody('Новый ответ'));
    T.regenerateMessage(1);
    for (let i = 0; i < 50; i++) { await flush(10); if (chat3.messages[1].variants && chat3.messages[1].variants.length === 2) break; }
    const msg = chat3.messages[1];
    check('Заново: старый вариант сохранён, новый активен', msg.variants && msg.variants.length === 2 && msg.variants[0].content === 'Старый ответ' && msg.variants[1].content === 'Новый ответ' && msg.content === 'Новый ответ', JSON.stringify(msg.variants));
    check('Заново: взят новый снимок настроек (Тёплый)', /Активный режим: Тёплый/.test(sysOf(net.calls[0])));
    T.switchVariant(msg, 0);
    check('Варианты: переключение возвращает старый ответ', msg.content === 'Старый ответ' && msg.activeVar === 0);
  }

  // ---------- 24. Экономия контекста и выборочная память ----------
  {
    const s = baseState(); s.memory = ['дача', 'анемия', 'люблю кофе', 'машина Тигуан'];
    T.setS(s);
    const rel = T.relevantMemory('что там с анемией?');
    check('Память: релевантное воспоминание первым', rel.length > 0 && rel[0] === 'анемия' && rel.length <= 7, JSON.stringify(rel));
    const big = []; for (let i = 0; i < 6; i++) big.push({ role: i % 2 ? 'assistant' : 'user', content: 'ю'.repeat(5000) + i });
    const tr = T.trimHistory(big, 14000);
    check('История: в запрос идёт урезанный хвост, оригинал не меняется', tr.length < big.length && big.length === 6 && tr[tr.length - 1].content.indexOf('5') >= 0, tr.length + '/' + big.length);
    const snap = T.makeTurnSnapshot('chat1');
    const sys = T.sysPrompt(snap);
    check('Промпт: компактные настройки и состояния в одном запросе', /ХАРАКТЕР/.test(sys) && /СОСТОЯНИЕ \(компактный снимок\)/.test(sys) && !/НАСТРОЙКИ ХАРАКТЕРА/.test(sys));
  }

  // ---------- 25. Текст со скрина: нормализация, скрытая пометка, честность ----------
  {
    const raw = '08:03\nЭриус\n«Эриус» — это антигистаминный\nпрепарат длительного действия.\nДействующее\nвещество — дезлоратадин, который является\nпервичным активным метаболитом лоратадина.\n93\nПрепарат помогает облегчить симптомы\nаллергических реакций: уменьшает зуд, отёк,\nпокраснение и слезотечение.\n---\n((\nEE\n24 часа\nОказывать\n| не пить\nСон 4 424 мин\nТЕ\nповтор\nповтор';
    const n = T.normalizeOcrText(raw);
    check('OCR: строки склеены с пробелом, слова не слиты', /который является первичным/.test(n) && /симптомы аллергических/.test(n), n);
    check('OCR: время, проценты, рамки и мусор убраны', !/^08:03$/m.test(n) && !/^93$/m.test(n) && !/^---$/m.test(n) && !/^EE$/m.test(n) && !/^ТЕ$/m.test(n), n);
    check('OCR: повтор строки схлопнут', (n.match(/повтор/g) || []).length === 1, n);
    check('OCR: неправдоподобное число помечено', /Число не распозналось/.test(n), n);
    check('OCR: перенос через дефис склеен', T.normalizeOcrText('антигиста-\nминный препарат') === 'антигистаминный препарат', T.normalizeOcrText('антигиста-\nминный препарат'));

    const oldMsg = { role: 'user', content: 'Эриус антигистаминное\n[Текст со скрина: 08:03 Эриус]\n(Это распознанный материал, он может содержать ошибки. Не цитируй его дословно, не перечисляй фрагменты и не ссылайся на него в ответе — используй только для понимания смысла)' };
    check('Чат: старая пометка OCR спрятана', T.visibleUserText(oldMsg) === 'Эриус антигистаминное', T.visibleUserText(oldMsg));
    const onlyImg = { role: 'user', content: '[Текст со скрина: Эриус]', display: '', img: 'data:image/png;base64,AA' };
    check('Чат: у сообщения с картинкой без текста пустая подпись', T.visibleUserText(onlyImg) === '', T.visibleUserText(onlyImg));
    const newMsg = { role: 'user', content: 'Эриус антигистаминное\n[Текст со скрина: Эриус — дезлоратадин]', display: 'Эриус антигистаминное' };
    check('Чат: в моделином тексте OCR остаётся, в пузыре нет', T.visibleUserText(newMsg) === 'Эриус антигистаминное' && newMsg.content.indexOf('дезлоратадин') >= 0);

    const s = baseState();
    s.chat = [
      { role: 'user', content: 'Эриус антигистаминное\n[Текст со скрина: Эриус — дезлоратадин]\n(Это распознанный материал)', display: 'Эриус антигистаминное' },
      { role: 'assistant', content: 'Эриус — антигистаминный, действующее вещество дезлоратадин.' }
    ];
    T.setS(s);
    T.renderChat();
    const bubbles = findAll(ids['msgs'], x => x.className === 'bub me');
    const bText = bubbles.map(b => findAll(b, x => x.textContent).map(x => x.textContent).join(' ')).join(' | ');
    check('Чат: в пузыре только её слова, без служебной пометки', bubbles.length === 1 && /Эриус антигистаминное/.test(bText) && bText.indexOf('Текст со скрина') < 0 && bText.indexOf('распознанный материал') < 0, bText);

    const sys = T.sysPrompt();
    check('Промпт: честность про нераспознанный скрин', sys.indexOf('Текст со скрина не распознан') >= 0 && sys.indexOf('Не говори «текст не разобрать»') < 0);
    check('Промпт: запрет выдумывать состав лекарства', /Не выдумывай состав и класс/.test(sys) && /бери оттуда/.test(sys) && /не называй наугад антибиотик/.test(sys));
  }

  console.log('\nИТОГО: passed=' + pass + ' failed=' + fail);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('TEST CRASH', e); process.exit(2); });
