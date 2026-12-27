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
    tagName: (tag || 'DIV').toUpperCase(), children: [], parentNode: null, style: {}, dataset: {}, attributes: {}, value: '', textContent: '', hidden: false, checked: false, files: null, src: '', className: '', id: '', title: '',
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

let fetchMock = () => Promise.reject(new Error('network disabled'));
const sandbox = {
  console: { log(){}, warn(){}, error(){} }, document, localStorage: store,
  location: { search: '' }, navigator: { userAgent: 'node-test' },
  fetch: (...a) => fetchMock(...a), setTimeout, clearTimeout,
  setInterval() { return 0; }, clearInterval() {}, requestAnimationFrame(fn) { return 0; },
  matchMedia() { return { matches: false, addEventListener() {} }; }, alert() {},
  Blob: class { constructor(p){ this.parts=p } }, FileReader: class { readAsText(f){ this.result=f&&f.content; setTimeout(()=>{if(this.onload)this.onload()},0);} },
  URL: { createObjectURL(){return 'blob:fake'}, revokeObjectURL(){} }, AbortController, URLSearchParams, TextDecoder, addEventListener(){}
};
sandbox.window = sandbox; sandbox.self = sandbox;
vm.createContext(sandbox);
const code = '(function(){' + m[1] + '\n;window.__t={load:load,save:save,getS:function(){return S},setS:function(x){S=x},detectToolIntent:detectToolIntent,toolDateFromText:toolDateFromText,formatWeatherSummary:formatWeatherSummary,formatFxSummary:formatFxSummary,fetchTool:fetchTool,canUseTool:canUseTool,recordToolUsage:recordToolUsage,getUserCoords:getUserCoords,toolUsageFor:toolUsageFor};\n})();';
vm.runInContext(code, sandbox);
const T = sandbox.__t;

function baseState() {
  const s = T.load();
  s.astro = { lat: '55.75', lon: '37.62', city: 'Москва' };
  s.tz = 'Europe/Moscow';
  s.serverUrl = '';
  s.serverToken = '';
  s.toolUsage = {};
  return s;
}

function weatherPayload() {
  return {
    current: { temperature_2m: -3.2, relative_humidity_2m: 92, weather_code: 3, wind_speed_10m: 7.2 },
    daily: { time: ['2026-12-27','2026-12-28','2026-12-29'], weather_code: [3,71,61], temperature_2m_max: [-1,-2,1], temperature_2m_min: [-4,-5,-1], precipitation_sum: [0,2.4,1.1] }
  };
}
function fxPayload(date) {
  return { Date: date + 'T11:30:00+03:00', Valute: { USD: { Value: 81.9, Previous: 82.05 }, EUR: { Value: 87.6, Previous: 87.61 } } };
}

let pass = 0, fail = 0;
(async function main(){
function check(name, cond, detail) {
  if (cond) { pass++; console.log('PASS', name); }
  else { fail++; console.log('FAIL', name, detail || ''); }
}

// 1 intent weather
check('intent weather', T.detectToolIntent('какая погода завтра?').indexOf('weather') >= 0);
// 2 intent fx
check('intent fx', T.detectToolIntent('какой курс доллара?').indexOf('fx') >= 0);
// 3 both
check('intent both', T.detectToolIntent('погода и курс доллара').indexOf('weather') >= 0 && T.detectToolIntent('погода и курс доллара').indexOf('fx') >= 0);
// 4 none
check('intent none', T.detectToolIntent('привет как дела').length === 0);
// 5 date tomorrow
const d1 = T.toolDateFromText('погода завтра', 'weather');
const now = new Date(); now.setDate(now.getDate()+1);
const expTomorrow = now.getFullYear()+'-'+String(now.getMonth()+1).padStart(2,'0')+'-'+String(now.getDate()).padStart(2,'0');
check('date tomorrow', d1 === expTomorrow, d1);
// 6 date yesterday
const d2 = T.toolDateFromText('курс вчера', 'fx');
const y = new Date(); y.setDate(y.getDate()-1);
const expYesterday = y.getFullYear()+'-'+String(y.getMonth()+1).padStart(2,'0')+'-'+String(y.getDate()).padStart(2,'0');
check('date yesterday', d2 === expYesterday, d2);

// 7 format weather
const ws = T.formatWeatherSummary(weatherPayload(), { lat: 55.75, lon: 37.62, date: '2026-12-27' });
check('format weather contains temp', /-3°C/.test(ws) && /пасмурно/.test(ws), ws);
// 8 format fx
const fsx = T.formatFxSummary(fxPayload('2026-12-26'), { date: '2026-12-26' });
check('format fx contains USD', /USD 81\.90/.test(fsx), fsx);

// 9 no coords
const s0 = baseState(); s0.astro = {}; T.setS(s0);
fetchMock = () => Promise.resolve({ ok: true, json: () => Promise.resolve(weatherPayload()) });
// ensure direct
T.getS().serverUrl = '';
check('no coords error', (await (async()=>{ const r = await T.fetchTool('weather', { text: 'погода' }); return !r.ok && /координат/.test(r.error); })()));

// 10 direct weather success
const s1 = baseState(); T.setS(s1);
fetchMock = (url) => {
  if (String(url).includes('open-meteo')) return Promise.resolve({ ok: true, json: () => Promise.resolve(weatherPayload()) });
  return Promise.reject(new Error('unexpected'));
};
const r1 = await T.fetchTool('weather', { text: 'погода сегодня' });
check('direct weather ok', r1.ok && r1.source === 'direct' && /-3°C/.test(r1.summary), r1.error || r1.summary);

// 11 direct fx success
fetchMock = (url) => {
  if (String(url).includes('cbr-xml-daily')) return Promise.resolve({ ok: true, json: () => Promise.resolve(fxPayload('2026-12-26')) });
  return Promise.reject(new Error('unexpected'));
};
const r2 = await T.fetchTool('fx', { date: '2026-12-26', text: 'курс вчера' });
check('direct fx ok', r2.ok && /USD 81\.90/.test(r2.summary), r2.error || r2.summary);

// 12 API unavailable
fetchMock = () => Promise.reject(new Error('network down'));
const s2 = baseState(); T.setS(s2);
const r3 = await T.fetchTool('weather', { text: 'погода' });
check('weather unavailable honest', !r3.ok && /network down|недоступ|Нет координат/.test(r3.error), r3.error);

// 13 bad response
fetchMock = () => Promise.resolve({ ok: true, json: () => Promise.reject(new Error('bad json')) });
const s3 = baseState(); T.setS(s3);
const r4 = await T.fetchTool('fx', { date: '2026-12-26', text: 'курс' });
check('bad response error', !r4.ok, r4.error);

// 14 server fallback on 401
const s4 = baseState(); s4.serverUrl = 'http://fake-server'; s4.serverToken = 'bad'; T.setS(s4);
fetchMock = (url) => {
  if (String(url).includes('/api/tools')) return Promise.resolve({ ok: false, status: 401, json: () => Promise.resolve({ error: 'unauthorized' }) });
  if (String(url).includes('open-meteo')) return Promise.resolve({ ok: true, json: () => Promise.resolve(weatherPayload()) });
  return Promise.reject(new Error('unexpected'));
};
const r5 = await T.fetchTool('weather', { text: 'погода' });
check('server 401 fallback direct', r5.ok && r5.source === 'direct', r5.error || r5.source);

// 15 server network error fallback
const s5 = baseState(); s5.serverUrl = 'http://fake-server'; T.setS(s5);
fetchMock = (url) => {
  if (String(url).includes('/api/tools')) return Promise.reject(new Error('net down'));
  if (String(url).includes('open-meteo')) return Promise.resolve({ ok: true, json: () => Promise.resolve(weatherPayload()) });
  return Promise.reject(new Error('unexpected'));
};
const r6 = await T.fetchTool('weather', { text: 'погода' });
check('server net fallback direct', r6.ok && r6.source === 'direct', r6.error || r6.source);

// 16 daily cap
const s6 = baseState(); T.setS(s6);
// exhaust
const tu = T.toolUsageFor('weather'); tu.n = 30;
const r7 = await T.fetchTool('weather', { text: 'погода' });
check('daily cap blocks', !r7.ok && /лимит/.test(r7.error), r7.error);

// 17 server success uses server
const s7 = baseState(); s7.serverUrl = 'http://fake-server'; s7.serverToken = 'tok'; T.setS(s7);
fetchMock = (url) => {
  if (String(url).includes('/api/tools')) return Promise.resolve({ ok: true, json: () => Promise.resolve({ ok: true, tool: 'weather', summary: 'SERVER SUMMARY', source: 'worker' }) });
  return Promise.reject(new Error('should not direct'));
};
const r8 = await T.fetchTool('weather', { text: 'погода' });
check('server success', r8.ok && r8.summary === 'SERVER SUMMARY', r8.error || r8.summary);

console.log('\nИТОГО: passed=' + pass + ' failed=' + fail);
process.exit(fail > 0 ? 1 : 0);
})();
