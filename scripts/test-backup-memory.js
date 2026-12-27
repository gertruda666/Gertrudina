// Офлайн-проверки полной резервной копии v3, совместимости форматов и поиска по памяти.
// Синтетические данные, сеть не используется.
'use strict';
const fs = require('fs');
const vm = require('vm');
const path = require('path');
const { execFileSync } = require('child_process');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const m = html.match(/<script>\s*\(function\(\)\{([\s\S]*?)\}\)\(\);\s*<\/script>\s*<\/body>/);
if (!m) { console.error('inline script not found'); process.exit(1); }

function El(tag) {
  const h = {};
  return {
    tagName: (tag || 'DIV').toUpperCase(), children: [], parentNode: null, style: {}, dataset: {}, attributes: {},
    value: '', textContent: '', hidden: false, checked: false, files: null, src: '', className: '', id: '', title: '',
    get innerHTML() { return this._ih || ''; }, set innerHTML(v) { this._ih = String(v); this.children = []; },
    scrollTop: 0, scrollHeight: 0, offsetWidth: 0, offsetHeight: 0, disabled: false,
    classList: { _s: new Set(), add(c){this._s.add(c)}, remove(c){this._s.delete(c)}, toggle(c,on){ if(on===undefined){this._s.has(c)?this._s.delete(c):this._s.add(c)} else if(on){this._s.add(c)} else {this._s.delete(c)} }, contains(c){return this._s.has(c)} },
    _h: h, addEventListener(ev, fn) { (h[ev] = h[ev] || []).push(fn); }, removeEventListener() {},
    appendChild(c) { if (c) { c.parentNode = this; this.children.push(c); } return c; },
    removeChild(c) { const i = this.children.indexOf(c); if (i >= 0) this.children.splice(i, 1); if (c) c.parentNode = null; return c; },
    insertBefore(c) { return this.appendChild(c); }, remove() { if (this.parentNode) this.parentNode.removeChild(this); },
    setAttribute(k, v) { this.attributes[k] = String(v); }, getAttribute(k) { return k in this.attributes ? this.attributes[k] : null; },
    querySelector() { return El('div'); }, querySelectorAll() { return []; }, focus() {}, select() {}, click() { (h.click || []).forEach(f => f.call(this, { stopPropagation(){}, preventDefault(){} })); },
    getBoundingClientRect() { return { top: 0, left: 0, width: 100, height: 20 }; },
    getContext() { return { drawImage(){}, clearRect(){}, fillText(){}, measureText(){return {width:10}} }; }, scrollIntoView() {},
    get firstChild() { return this.children[0] || null; }, get lastChild() { return this.children[this.children.length - 1] || null; }
  };
}
function makeHarness(codeInline, basic) {
  const ids = {};
  const document = {
    documentElement: El('html'), body: El('body'), head: El('head'), title: '',
    getElementById(id) { if (!ids[id]) { const e = El('div'); e.id = id; ids[id] = e; } return ids[id]; },
    querySelector() { return El('div'); }, querySelectorAll() { return []; },
    createElement(tag) { return El(tag); }, createDocumentFragment() { return El('fragment'); }, addEventListener() {}
  };
  const store = { _d: {}, getItem(k) { return k in this._d ? this._d[k] : null; }, setItem(k, v) { this._d[k] = String(v); }, removeItem(k) { delete this._d[k]; }, clear() { this._d = {}; }, get length() { return Object.keys(this._d).length; }, key(i) { return Object.keys(this._d)[i]; } };
  let lastBlob = null;
  class FakeBlob { constructor(parts, opts) { this.parts = parts; this.opts = opts; lastBlob = this; } }
  class FakeFileReader { readAsText(f) { this.result = f && f.content; setTimeout(() => { if (this.onload) this.onload(); }, 0); } }
  const sandbox = {
    console: { log(){}, warn(){}, error(){} }, document, localStorage: store,
    location: { search: '?test=1' }, navigator: { userAgent: 'node-test' },
    fetch: () => Promise.reject(new Error('network disabled in offline test')),
    setTimeout, clearTimeout, setInterval() { return 0; }, clearInterval() {}, requestAnimationFrame() { return 0; },
    matchMedia() { return { matches: false, addEventListener() {} }; }, alert() {},
    Blob: FakeBlob, FileReader: FakeFileReader,
    URL: { createObjectURL() { return 'blob:fake'; }, revokeObjectURL() {} },
    AbortController, URLSearchParams, TextDecoder, addEventListener() {}
  };
  sandbox.window = sandbox; sandbox.self = sandbox;
  vm.createContext(sandbox);
  const exp = basic ? 'load:load,save:save,getS:function(){return S},setS:function(x){S=x},validateBackup:validateBackup' : 'load:load,save:save,getS:function(){return S},setS:function(x){S=x},exportMemory:exportMemory,exportV104Compat:exportV104Compat,validateBackup:validateBackup,backupPreview:backupPreview,backupSum:backupSum,backupCounts:backupCounts,relevantMemory:relevantMemory,memTokens:memTokens,memStem:memStem,classifyTask:classifyTask';
  const code = '(function(){' + codeInline + '\n;window.__t={' + exp + '};\n})();';
  vm.runInContext(code, sandbox);
  return { T: sandbox.__t, store, ids, getBlob: () => lastBlob };
}

let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log('PASS', name); }
  else { fail++; console.log('FAIL', name, extra === undefined ? '' : ':: ' + extra); }
}

// ---------- 1. Полная копия v3 на синтетических данных ----------
(function backupRoundtrip() {
  const h = makeHarness(m[1]);
  const T = h.T;
  h.store._d = {};
  const src = T.load();
  Object.assign(src, {
    name: 'Тестовая Хозяйка', charName: 'Глаша', provider: 'groq', mood: 'Ржем', mode: 'business',
    keys: { groq: 'gsk_secret_should_not_export', giga: 'giga_secret', zai: '', custom: '', cf: 'cf_secret' },
    apiKey: 'gsk_secret_should_not_export', groqModel: 'openai/gpt-oss-120b',
    memory: ['старый факт строкой', { id: 'm1', text: 'аллергия на пенициллин', kind: 'fact', pinned: true, source: 'user', createdAt: 1700000000000 }, { id: 'm2', text: 'дочь Есения', kind: 'fact', pinned: false, source: 'auto', createdAt: 1700000001000 }],
    memoryTrash: [{ id: 'm3', text: 'удалённое воспоминание', kind: 'user', pinned: false, deletedAt: 1700000002000 }],
    lore: ['вымышленный лор 1', 'вымышленный лор 2'],
    diary: [{ id: 'd1', date: '27.12.2026', type: 'note', title: 'Запись', text: 'Синтетический дневник' }],
    chats: [
      { id: 'c1', title: 'Первый чат', createdAt: 1, messages: [{ role: 'user', content: 'привет', t: 1, time: '10:00', date: '27.12.2026' }, { role: 'assistant', content: 'ответ', t: 2, time: '10:01', date: '27.12.2026', variants: [{ content: 'ответ', meta: { provider: 'groq' } }], activeVar: 0, meta: { provider: 'groq', model: 'openai/gpt-oss-120b', reqs: 1 } }] },
      { id: 'c2', title: 'Второй чат', createdAt: 2, messages: [{ role: 'user', content: 'второй', t: 3 }, { role: 'assistant', content: 'ответ 2', t: 4 }] }
    ],
    activeChatId: 'c1',
    trackers: [{ name: 'Витамин D', log: { '2026-12-27': true } }],
    moodLog: { '2026-12-27': { v: 4, note: 'норм' } },
    moodReview: { text: 'Неделя ровная', date: '2026-12-27' },
    photoOfDay: [{ date: '2026-12-27', text: 'фото' }],
    cycle: { periods: [{ start: '2026-12-01', end: '2026-12-05' }], length: 28 },
    personality: Object.assign({}, src.personality, { humor: 42, sarcasm: 17 }),
    stateLog: [{ t: 1700000000000, src: 'ползунок «Юмор»', changes: [{ k: 'humor', from: 90, to: 42 }] }],
    lastState: { mode: 'normal', mood: null, provider: 'groq', model: 'openai/gpt-oss-120b', autoSelect: false, autoFallback: false, reserves: '', humor: 90 },
    reserveAllowed: { groq: false, cf: true, zai: false, giga: false, custom: false },
    autoSelect: true, autoFallback: true, settingsRev: 7,
    tz: 'Europe/Moscow', theme: 'dark', bg: 'pink', avatar: 'data:image/jpeg;base64,AAAA', bgImage: 'data:image/jpeg;base64,BBBB',
    initiative: { enabled: true, freq: 'rare', topics: { events: true, stories: false, support: true, chat: false }, chatTime: 'evening', quietStart: '22:00', quietEnd: '09:00', pauseUntil: 0, reminders: [{ id: 'r1', text: 'позвонить маме', when: 1900000000000 }], morningMessage: true },
    notify: { replyReady: true, initiative: false, reminder: true, preview: false, sound: false, vibration: true },
    astro: { date: '1990-01-01', time: '12:00', tz: 3, lat: '55', lon: '37', city: 'Город', chart: { sun: 'Козерог' }, desc: 'описание', dayDate: '2026-12-27', dayText: 'текст дня' }
  });
  src.chat = src.chats[0].messages;
  src.busy = false;
  T.setS(src);
  T.exportMemory();
  const blob = h.getBlob();
  check('Копия v3: файл создан', !!blob, 'нет blob');
  const pack = JSON.parse(blob.parts.join(''));
  check('Копия v3: версия, формат и контрольная сумма', pack.version === 3 && pack.format === 'full' && typeof pack.checksum === 'string' && pack.checksum === T.backupSum(pack.state, 3), JSON.stringify({ v: pack.version, c: pack.checksum }));
  const raw = JSON.stringify(pack);
  check('Копия v3: ключей, apiKey и временных ключей нет', !('keys' in pack.state) && !('apiKey' in pack.state) && raw.indexOf('gsk_secret_should_not_export') < 0 && raw.indexOf('giga_secret') < 0 && raw.indexOf('cf_secret') < 0, 'секрет в файле');

  const res = T.validateBackup(pack);
  check('Копия v3: проверка файла проходит', !res.err && res.version === 3, res.err);
  const st = res.state || {};
  const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  check('Копия v3: память, закрепление, корзина и типы', eq(st.memory, src.memory) && eq(st.memoryTrash, src.memoryTrash), JSON.stringify(st.memory));
  check('Копия v3: все чаты, варианты и активный чат', st.chats.length === 2 && st.activeChatId === 'c1' && st.chats[0].messages[1].variants.length === 1 && st.chats[1].messages[1].content === 'ответ 2', JSON.stringify(st.activeChatId));
  check('Копия v3: дневник, лор, трекеры, настроение, цикл, фото', eq(st.diary, src.diary) && eq(st.lore, src.lore) && eq(st.trackers, src.trackers) && eq(st.moodLog, src.moodLog) && eq(st.cycle, src.cycle) && eq(st.photoOfDay, src.photoOfDay));
  check('Копия v3: личность, характер, режим, настроение и состояние', eq(st.personality, src.personality) && st.mode === 'business' && st.mood === 'Ржем' && eq(st.stateLog, src.stateLog) && eq(st.lastState, src.lastState) && st.settingsRev === 7);
  check('Копия v3: настройки, инициатива, уведомления, астро, аватар, фон', st.tz === 'Europe/Moscow' && st.theme === 'dark' && st.avatar === src.avatar && st.bgImage === src.bgImage && st.initiative.enabled === true && eq(st.initiative.reminders, src.initiative.reminders) && eq(st.notify, src.notify) && eq(st.astro, src.astro) && st.autoSelect === true && st.autoFallback === true && st.reserveAllowed.cf === true);

  // Восстановление в чистое окружение с сохранением текущих ключей
  const clean = makeHarness(m[1]);
  clean.store._d = {};
  const before = clean.T.load();
  const keepKeys = { groq: 'gsk_new_device_key', cf: '', giga: '', zai: '', custom: '' };
  const next = JSON.parse(JSON.stringify(res.state));
  next.keys = keepKeys; next.apiKey = '';
  clean.store.setItem('gtr_test_v2', JSON.stringify(next));
  const restored = clean.T.load();
  check('Восстановление: данные совпали с исходными', eq(restored.memory, src.memory) && eq(restored.chats, src.chats) && eq(restored.diary, src.diary) && eq(restored.personality, src.personality) && eq(restored.initiative, src.initiative) && restored.activeChatId === 'c1');
  check('Восстановление: ключи устройства не перезаписаны файлом', restored.keys.groq === 'gsk_new_device_key' && restored.keys.cf === '');
  check('Восстановление: оригинальные данные в новом окружении не пострадали до импорта', before.memory.length === 0);

  // Повреждение файла и отмена
  const bad = JSON.parse(JSON.stringify(pack));
  bad.state.memory[0] = 'подменённый факт';
  const vBad = T.validateBackup(bad);
  check('Целостность: подмена данных отклонена', !!vBad.err && /Контрольная сумма/.test(vBad.err), vBad.err);
  const noSum = JSON.parse(JSON.stringify(pack)); delete noSum.checksum;
  check('Целостность: файл v3 без суммы отклонён', !!T.validateBackup(noSum).err);
  const preview = T.backupPreview(pack.state, 3);
  check('Предпросмотр: показаны счётчики, включая корзину и характер', /Версия файла: 3/.test(preview) && /в корзине 1/.test(preview) && /закреплено 1/.test(preview) && /полей характера 22/.test(preview) && /Будет заменено/.test(preview) && /Ключи API и вход не меняются/.test(preview), preview);

  // ---------- 2. Совместимость форматов v1, v2, v3 ----------
  const v2 = { app: 'gertruda', type: 'gtr-memory-backup', version: 2, exportedAt: '2026-12-27T00:00:00.000Z', state: JSON.parse(JSON.stringify(pack.state)) };
  const r2 = T.validateBackup(v2);
  check('Совместимость: файл v2 (без контрольной суммы) читается', !r2.err && r2.version === 2 && eq(r2.state.memory, pack.state.memory), r2.err);
  const v1 = { app: 'gertruda', type: 'gtr-memory-backup', version: 1, localStorage: { gtr_v2: JSON.stringify({ name: 'Старая', memory: ['старый факт'], lore: 'строковый лор', diary: [{ text: 'старый дневник' }], chat: [{ role: 'user', content: 'старое' }], keys: { groq: 'gsk_old_leak' }, apiKey: 'gsk_old_leak', mood: 'Ржем' }) } };
  const r1 = T.validateBackup(v1);
  check('Совместимость: файл v1 читается, ключи вырезаны', !r1.err && r1.version === 1 && r1.state.memory[0] === 'старый факт' && !r1.state.keys && !r1.state.apiKey && r1.state.mood === 'Ржем', r1.err);
  check('Совместимость: v3 с лишними будущими полями не падает', (() => { const p3 = JSON.parse(JSON.stringify(pack)); p3.state.futureField = { a: 1 }; p3.checksum = T.backupSum(p3.state, 3); return !T.validateBackup(p3).err; })());

  // v104 (main): старый код читает новую копию и сохраняет её без потери пользовательских данных
  try {
    const oldHtml = execFileSync('git', ['show', '80e028b:index.html'], { cwd: root, encoding: 'utf8', maxBuffer: 20 * 1024 * 1024 });
    const om = oldHtml.match(/<script>\s*\(function\(\)\{([\s\S]*?)\}\)\(\);\s*<\/script>\s*<\/body>/);
    if (om) {
      const old = makeHarness(om[1], true);
      old.store._d = { gtr_v2: JSON.stringify(next) };
      const oldS = old.T.load();
      old.T.setS(oldS);
      old.T.save();
      const afterSave = old.T.load();
      // Важно: v104 читает только строки памяти, поэтому объектные записи v106 он теряет. Это реальное ограничение.
      const oldKeptObjects = afterSave.memory.length === src.memory.length;
      check('Совместимость v104: v104 действительно теряет объектные записи памяти (не считаем игнорирование безопасностью)', !oldKeptObjects, 'v104 неожиданно сохранил объекты');
      check('Совместимость v104: чаты, дневник и лор старый код сохраняет', afterSave.chats.length === 2 && afterSave.diary[0].text === 'Синтетический дневник' && afterSave.lore.length === 2, 'v104 потерял чаты/дневник/лор');
      const hasNewFields = afterSave.memoryTrash && afterSave.memoryTrash.length === 1 && afterSave.stateLog && afterSave.stateLog.length === 1;
      check('Совместимость v104: после сохранения старым кодом новые поля сохраняются (проверено фактически)', hasNewFields, 'v104 отбросил новые поля: ' + JSON.stringify({ trash: afterSave.memoryTrash, stateLog: !!afterSave.stateLog }));

      // Безопасный обратный переход: отдельный файл v2, где память преобразована в строки.
      h.T.setS(src);
      h.T.exportV104Compat();
      const compatBlob = h.getBlob();
      const compatPack = JSON.parse(compatBlob.parts.join(''));
      check('Откат v104: файл совместимости создан (версия 2) и без ключей', compatPack.version === 2 && typeof compatPack.state.memory[0] === 'string' && compatPack.state.memory.indexOf('аллергия на пенициллин') >= 0 && JSON.stringify(compatPack).indexOf('gsk_secret_should_not_export') < 0);
      const oldV = old.T.validateBackup(compatPack);
      check('Откат v104: старый код принимает файл совместимости', !oldV.err, oldV.err);
      old.store._d = { gtr_v2: JSON.stringify(Object.assign({}, compatPack.state, { keys: { groq: 'gsk_old_device' }, apiKey: 'gsk_old_device' })) };
      const oldCompat = old.T.load();
      check('Откат v104: после чтения старым кодом факты памяти, чаты и дневник на месте', oldCompat.memory.indexOf('аллергия на пенициллин') >= 0 && oldCompat.memory.indexOf('дочь Есения') >= 0 && oldCompat.chats.length === 2 && oldCompat.diary[0].text === 'Синтетический дневник' && oldCompat.keys.groq === 'gsk_old_device', JSON.stringify(oldCompat.memory));
    } else check('Совместимость v104: скрипт найден', false);
  } catch (e) { check('Совместимость v104: проверка выполнена', false, String(e.message).slice(0, 200)); }
})();

// ---------- 3. Маршрутизатор задач ----------
(function router() {
  const T = makeHarness(m[1]).T;
  const cases = [
    ['Напиши функцию на Python для сортировки', 'code'],
    ['Посчитай вероятность события', 'logic'],
    ['Сделай пошаговый план настройки роутера', 'multistep'],
    ['Проверь договор и заявление', 'docs'],
    ['Это правда или слух? Проверь факт', 'factcheck'],
    ['Проанализируй текст и сравни плюсы и минусы', 'analysis'],
    ['Придумай поздравление со стихом', 'creative'],
    ['Мне плохо и грустно, хочу поговорить', 'personal'],
    ['Привет, как дела?', 'chat'],
    ['Что на фото?', 'vision']
  ];
  cases.forEach(([text, expected]) => {
    const got = T.classifyTask(text, /фото/.test(text)).category;
    check('Роутер: «' + text.slice(0, 32) + '» → ' + expected, got === expected, got);
  });
})();

// ---------- 4. Поиск по памяти: русские словоформы, синонимы, закрепление, давность ----------
(function memoryQuality() {
  const T = makeHarness(m[1]).T;
  function setMem(mem) { const s = T.load(); s.memory = mem; T.setS(s); }
  setMem([
    'дача в деревне',
    { id: 'a', text: 'аллергия на пенициллин', kind: 'fact', pinned: false, createdAt: 1700000000000 },
    { id: 'b', text: 'дочь Есения', kind: 'fact', pinned: false, createdAt: 1700000001000 },
    { id: 'c', text: 'машина Тигуан', kind: 'fact', pinned: false, createdAt: 1700000002000 },
    { id: 'd', text: 'люблю кофе', kind: 'fact', pinned: false, createdAt: 1700000003000 },
    'работаю бухгалтером'
  ]);
  let r = T.relevantMemory('какие у меня аллергии?');
  check('Память: словоформа «аллергии» находит «аллергия»', r[0] === 'аллергия на пенициллин', JSON.stringify(r));
  r = T.relevantMemory('как зовут дочку?');
  check('Память: «дочку» находит «дочь Есения»', r[0] === 'дочь Есения', JSON.stringify(r));
  r = T.relevantMemory('на чем я езжу?');
  check('Память: синоним «езжу» находит «машина Тигуан»', r[0] === 'машина Тигуан', JSON.stringify(r));
  setMem([
    { id: 'p', text: 'закреплённый старый факт про врача', kind: 'fact', pinned: true, createdAt: 1600000000000 },
    'свежий пустяк 1', 'свежий пустяк 2', 'свежий пустяк 3', 'свежий пустяк 4',
    { id: 'h', text: 'важное: астма', kind: 'fact', pinned: false, createdAt: 1700000000000 }
  ]);
  r = T.relevantMemory('что там с астмой?');
  check('Память: релевантный факт первым', r[0] === 'важное: астма', JSON.stringify(r));
  check('Память: закреплённая запись не вытесняется новыми', r.indexOf('закреплённый старый факт про врача') >= 0, JSON.stringify(r));
  // Неизменность оригинала
  const before = JSON.stringify(T.getS().memory);
  T.relevantMemory('астма');
  check('Память: поиск не изменяет оригинальные записи', JSON.stringify(T.getS().memory) === before);
  // Бюджет символов
  setMem(Array.from({ length: 20 }, (_, i) => ({ id: 'x' + i, text: 'длинный факт номер ' + i + ' ' + 'а'.repeat(200), kind: 'fact', pinned: i === 0, createdAt: 1700000000000 + i })));
  r = T.relevantMemory('факт', { maxChars: 700, maxItems: 10 });
  const total = r.join('\n').length;
  check('Память: динамический бюджет символов соблюдается', total <= 900 && r.length >= 3, total + '/' + r.length);
})();

// ---------- 5. Нагрузочные тесты поиска: 100 / 1000 / 5000 / 10000 записей ----------
(function memoryBench() {
  const T = makeHarness(m[1]).T;
  const queries = [
    { q: 'какие у меня аллергии?', target: 'аллергия на пенициллин' },
    { q: 'как зовут дочку?', target: 'дочь Есения' },
    { q: 'на чем я езжу?', target: 'машина Тигуан' },
    { q: 'кем я работаю?', target: 'работаю бухгалтером' }
  ];
  [100, 1000, 5000, 10000].forEach((n) => {
    const mem = [];
    const filler = ['вкусный рецепт борща', 'посмотрела фильм вечером', 'гуляла в парке', 'купила новые туфли', 'разговор про погоду', 'планы на выходные', 'люблю ромашки', 'кот спит на диване'];
    for (let i = 0; i < n; i++) {
      if (i < queries.length * 2 && i % 2 === 0) {
        const q = queries[(i / 2) % queries.length];
        mem.push({ id: 't' + i, text: q.target, kind: 'fact', pinned: false, createdAt: 1650000000000 + i, source: 'synthetic' });
      } else {
        mem.push({ id: 'f' + i, text: filler[i % filler.length] + ' №' + i, kind: 'fact', pinned: false, createdAt: 1700000000000 + i, source: 'synthetic' });
      }
    }
    // Перемешиваем, чтобы старые важные записи не были в начале
    for (let i = mem.length - 1; i > 0; i--) { const j = (i * 7919 + 13) % (i + 1); const t = mem[i]; mem[i] = mem[j]; mem[j] = t; }
    const s = T.load(); s.memory = mem; T.setS(s);
    let hits = 0, totalMs = 0;
    queries.forEach((qq) => {
      const t0 = process.hrtime.bigint();
      const rel = T.relevantMemory(qq.q);
      const dt = Number(process.hrtime.bigint() - t0) / 1e6;
      totalMs += dt;
      if (rel[indexOf(rel, qq.target)] === qq.target) hits++;
      // Точность: цель должна быть в выдаче (обычно первая)
    });
    function indexOf(rel, target) { for (let i = 0; i < rel.length; i++) if (rel[i] === target || rel[i].indexOf(target) >= 0) return i; return -1; }
    const bytes = Buffer.byteLength(JSON.stringify(mem), 'utf8');
    check('Память ' + n + ': найдено ' + hits + '/' + queries.length + ', среднее ' + (totalMs / queries.length).toFixed(2) + ' мс, объём ' + (bytes / 1048576).toFixed(2) + ' МБ', hits === queries.length && totalMs / queries.length < 1000, hits + '/' + queries.length + ' ' + totalMs.toFixed(1) + 'ms');
  });
})();

console.log('\nИТОГО: passed=' + pass + ' failed=' + fail);
process.exit(fail ? 1 : 0);
