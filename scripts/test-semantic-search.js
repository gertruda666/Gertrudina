'use strict';
const fs = require('fs');
const vm = require('vm');
const path = require('path');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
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
    getContext() { return { drawImage(){}, clearRect(){}, fillText(){}, measureText(){return {width:10}} }; },
    scrollIntoView() {}, get firstChild() { return this.children[0] || null; }, get lastChild() { return this.children[this.children.length - 1] || null; }
  };
}

const ids = {};
const document = {
  documentElement: El('html'), body: El('body'), head: El('head'), title: '',
  getElementById(id) { if (!ids[id]) { const e = El('div'); e.id = id; ids[id] = e; } return ids[id]; },
  querySelector(sel) { return El('div'); }, querySelectorAll() { return []; },
  createElement(tag) { return El(tag); }, createDocumentFragment() { return El('fragment'); }, addEventListener() {}
};
const store = { _d: {}, getItem(k) { return k in this._d ? this._d[k] : null; }, setItem(k, v) { this._d[k] = String(v); }, removeItem(k) { delete this._d[k]; }, clear() { this._d = {}; }, get length() { return Object.keys(this._d).length; }, key(i) { return Object.keys(this._d)[i]; } };

const sandbox = {
  console: { log(){}, warn(){}, error(){} }, document, localStorage: store,
  location: { search: '' }, navigator: { userAgent: 'node-test' },
  fetch: () => Promise.reject(new Error('network disabled')), setTimeout, clearTimeout,
  setInterval() { return 0; }, clearInterval() {}, requestAnimationFrame(fn) { return 0; },
  matchMedia() { return { matches: false, addEventListener() {} }; }, alert() {},
  Blob: class { constructor(p){ this.parts=p } }, FileReader: class { readAsText(f){ this.result=f&&f.content; setTimeout(()=>{if(this.onload)this.onload()},0);} },
  URL: { createObjectURL(){return 'blob:fake'}, revokeObjectURL(){} }, AbortController, URLSearchParams, TextDecoder, addEventListener(){}
};
sandbox.window = sandbox; sandbox.self = sandbox;
vm.createContext(sandbox);
const code = '(function(){' + m[1] + '\n;window.__t={load:load,save:save,getS:function(){return S},setS:function(x){S=x},relevantMemory:relevantMemory,memText:memText};\n})();';
vm.runInContext(code, sandbox);
const T = sandbox.__t;

// База воспоминаний
const facts = [
  'аллергия на пенициллин',
  'дочь Есения 7 лет',
  'работает бухгалтером',
  'живёт в Самаре',
  'машина Тигуан',
  'любит кофе без сахара',
  'собака Рекс',
  'муж Алексей',
  'мама в Москве',
  'дача в деревне',
  'сын Матвей',
  'аллергия на пыль',
  'работает удалённо',
  'любит читать книги',
  'кошка Муся',
  'сестра Ольга',
  'отпуск в Сочи',
  'здоровье: анемия',
  'машина сломалась',
  'дочь ходит в школу',
  'муж работает врачом',
  'любит красное вино',
  'собака заболела',
  'живёт в квартире',
  'работает учителем'
];

// 100 сценариев: 4 перефразировки на каждый факт
const scenarios = [];
facts.forEach((f, fi) => {
  const words = f.split(/\s+/);
  scenarios.push({ q: f, exp: f }); // точное совпадение
  scenarios.push({ q: words.slice().reverse().join(' '), exp: f }); // обратный порядок
  // синонимичная перефразировка: заменяем ключевые слова
  const syn = f.replace(/дочь/g,'ребёнок').replace(/собака/g,'пёс').replace(/машина/g,'авто').replace(/работает/g,'трудится').replace(/любит/g,'обожает');
  scenarios.push({ q: syn, exp: f });
  scenarios.push({ q: 'что там с ' + words[words.length-1] + '?', exp: f }); // вопрос с последним словом
});

// добьём до 100
while (scenarios.length < 100) {
  const f = facts[scenarios.length % facts.length];
  scenarios.push({ q: 'расскажи про ' + f, exp: f });
}
scenarios.splice(100);

const store2 = { _d: {} };
sandbox.localStorage = store2;
const s = T.load();
s.memory = facts.slice();
T.setS(s);

let pass = 0, fail = 0, totalMs = 0;
const t0 = Date.now();
scenarios.forEach((sc, i) => {
  const start = Date.now();
  const res = T.relevantMemory(sc.q, { maxItems: 5, maxChars: 2000 });
  const ms = Date.now() - start;
  totalMs += ms;
  const ok = Array.isArray(res) && res.length > 0 && res[0] === sc.exp;
  // допускаем нахождение в топ-3
  const ok3 = Array.isArray(res) && res.slice(0, 3).indexOf(sc.exp) >= 0;
  if (ok) pass++;
  else if (!ok3) fail++;
  if (i < 5) console.log((ok ? 'PASS' : (ok3 ? 'PARTIAL' : 'FAIL')) + ' #' + (i + 1) + ' q="' + sc.q + '" -> ' + JSON.stringify(res.slice(0, 2)));
});
const elapsed = Date.now() - t0;
console.log('\nИТОГО: exact_top1=' + pass + '/' + scenarios.length + ', not_in_top3=' + fail);
console.log('Среднее время запроса: ' + (totalMs / scenarios.length).toFixed(2) + ' мс, общий ' + elapsed + ' мс');
console.log('Точность top-1: ' + ((pass / scenarios.length) * 100).toFixed(1) + '%');
process.exit(fail > 20 ? 1 : 0);