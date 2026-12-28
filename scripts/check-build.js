// Build check that Netlify runs. It does not touch data: it only verifies that
// every JS file parses, index.html has valid inline scripts, and redirects point
// to files that exist. Fails the build loudly if something is broken.
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.resolve(__dirname, '..');
let errors = 0;
function fail(msg) { errors++; console.error('FAIL: ' + msg); }

function checkJs(rel) {
  const p = path.join(root, rel);
  if (!fs.existsSync(p)) { fail('missing file: ' + rel); return; }
  const src = fs.readFileSync(p, 'utf8');
  try {
    new vm.Script(src, { filename: rel });
    console.log('ok js: ' + rel);
  } catch (e) {
    fail(rel + ': ' + e.message);
  }
}

function checkHtml(rel) {
  const p = path.join(root, rel);
  if (!fs.existsSync(p)) { fail('missing file: ' + rel); return; }
  const src = fs.readFileSync(p, 'utf8');
  const re = /<script\b[^>]*>([\s\S]*?)<\/script>/gi;
  let m, n = 0;
  while ((m = re.exec(src))) {
    n++;
    try {
      new vm.Script(m[1], { filename: rel + '#script' + n });
      console.log('ok inline script ' + n + ': ' + rel);
    } catch (e) {
      fail(rel + ' inline script ' + n + ': ' + e.message);
    }
  }
  if (!n) fail(rel + ': no inline script found');
  if (!/<\/html>\s*$/i.test(src)) fail(rel + ': missing closing </html>');
  if (!/<\/body>\s*<\/html>\s*$/i.test(src)) fail(rel + ': missing closing </body>');
}

function checkRedirects() {
  const p = path.join(root, '_redirects');
  if (!fs.existsSync(p)) { fail('missing _redirects'); return; }
  const lines = fs.readFileSync(p, 'utf8').split(/\r?\n/);
  lines.forEach((line, i) => {
    const s = line.trim();
    if (!s || s.startsWith('#')) return;
    const parts = s.split(/\s+/);
    if (parts.length < 2) { fail('_redirects line ' + (i + 1) + ': ' + s); return; }
    const dest = parts[1];
    if (dest.includes('/.netlify/functions/')) {
      const name = dest.replace('/.netlify/functions/', '');
      const f = path.join(root, 'netlify', 'functions', name + '.js');
      if (!fs.existsSync(f)) fail('_redirects line ' + (i + 1) + ' points to missing function: ' + name);
      else console.log('ok redirect: ' + parts[0] + ' -> ' + name + '.js');
    }
  });
}

function checkPublish() {
  const tomlPath = path.join(root, 'netlify.toml');
  if (!fs.existsSync(tomlPath)) { fail('missing netlify.toml'); return; }
  const toml = fs.readFileSync(tomlPath, 'utf8');
  const m = toml.match(/^\s*publish\s*=\s*"([^"]+)"/m);
  if (!m) { fail('netlify.toml: no publish directory'); return; }
  const publishDir = path.resolve(root, m[1]);
  console.log('publish dir: ' + publishDir);
  if (!fs.existsSync(path.join(publishDir, 'index.html'))) {
    fail('publish dir has no index.html: ' + publishDir);
  } else {
    console.log('ok publish: index.html in ' + publishDir);
  }
  // _redirects and netlify/functions must stay inside the publish folder.
  if (publishDir !== root) {
    if (!fs.existsSync(path.join(publishDir, '_redirects'))) fail('_redirects is outside publish dir');
    if (!fs.existsSync(path.join(publishDir, 'netlify', 'functions'))) fail('netlify/functions is outside publish dir');
  } else {
    console.log('ok publish: _redirects and netlify/functions are inside the root publish dir');
  }
}

checkPublish();
checkHtml('index.html');
['netlify/functions/giga.js', 'netlify/functions/zai.js', 'netlify/functions/cloudflare.js', 'netlify/functions/custom.js', 'netlify/functions/chat.js'].forEach(checkJs);
checkRedirects();
['_headers', 'netlify.toml', 'package.json'].forEach(f => {
  if (!fs.existsSync(path.join(root, f))) fail('missing ' + f);
});

if (errors) { console.error('Build check failed with ' + errors + ' error(s).'); process.exit(1); }
console.log('Build check passed.');
