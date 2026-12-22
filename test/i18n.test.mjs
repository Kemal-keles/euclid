// İki dilin eksiksiz olduğunu denetler: her metnin İngilizcesi var mı, fazladan çeviri kalmış mı?
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { transformSync } from 'esbuild';
import { EN, getLang, locale, pickLang, say, setLang } from '../src/i18n.js';

const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const code = Object.fromEntries(['app', 'build', 'dwg', 'dxf', 'renderer', 'worker'].map((f) => [f, read(`src/${f}.js`)]));
const all = Object.values(code).join('\n'), html = read('public/index.html').replace(/<(script|svg)[\s\S]*?<\/\1>/g, '');
const literal = (s) => s.replace(/\\n/g, '\n').replace(/\\'/g, "'");
const known = (s) => s in EN;

const said = [...all.matchAll(/\bsay\('((?:[^'\\]|\\.)*)'/g)].map((m) => literal(m[1]));
const table = (name) => [...new RegExp(`const ${name} = \\{([\\s\\S]*?)\\};`).exec(code.app)[1].matchAll(/: '([^']+)'/g)].map((m) => m[1]);
const units = [...code.app.matchAll(/\d: \['([^']+)'/g)].map((m) => m[1]);
const page = [
  ...[...html.slice(html.indexOf('<body>')).matchAll(/>([^<]+)</g)].map((m) => m[1].trim()),
  ...[...html.matchAll(/ (?:title|aria-label|placeholder)="([^"]+)"/g)].map((m) => m[1]),
].filter(Boolean);
/** Her iki dilde aynı yazılanlar: tuşlar, birimler, adlar */
const SAME = new Set(['Euclid', 'PNG', '×', 'mm', 'cm', 'm', 'km', 'ft', 'Ctrl', 'Shift', 'Enter', 'Esc', 'Home', 'PgUp', 'PgDn', 'F1', 'F3', '⌫', '+', '−', '?', '←', '↑', '↓', '→', 'English', 'Switch to English']);

test('koddaki ve sayfadaki her metnin İngilizcesi var', () => {
  assert.ok(said.length > 60 && page.length > 80 && table('TYPES').length > 25);
  assert.deepEqual([...said, ...table('TYPES'), ...table('SKIPPED')].filter((s) => !known(s)), []);
  assert.deepEqual(units.filter((s) => !known(s) && !SAME.has(s)), []);
  assert.deepEqual(page.filter((s) => !known(s) && !SAME.has(s) && !/^[A-Z]$/.test(s)), []);
});

test('say() dışında kalan Türkçe metin yok', () => {
  // esbuild açıklamaları atar; say() metinleri de çıkınca kalan her Türkçe harfli metin tabloda (tür adları) olmalı.
  const inner = ['uç', 'üzerinde', 'Türkçe', "Türkçe'ye geç"]; // yakalama türleri ve dil düğmesi
  for (const [name, src] of Object.entries(code)) {
    const out = transformSync(src, { charset: 'utf8', legalComments: 'none' }).code.replace(/\bsay\("(?:[^"\\]|\\.)*"/g, 'say(');
    // (gölgelendirici kodundaki açıklamalar metin sayılmaz)
    const loose = [...out.matchAll(/"((?:[^"\\\n]|\\.)*)"|`((?:[^`\\]|\\.)*)`/g)].map((m) => literal(m[1] ?? m[2]).replace(/\/\/ .*/g, '')).filter((s) => /[çğıöşüÇĞİÖŞÜ]/.test(s));
    assert.deepEqual(loose.filter((s) => !known(s) && !inner.includes(s)), [], name);
  }
});

test('tabloda kullanılmayan ya da bozuk çeviri yok', () => {
  const used = new Set([...said, ...table('TYPES'), ...table('SKIPPED'), ...units, ...page, '3B görünüm penceresi']); // sonuncusu build.js'teki skip()
  assert.deepEqual(Object.keys(EN).filter((s) => !used.has(s)), []);
  const slots = (s) => [...s.matchAll(/\{\d\}/g)].map((m) => m[0]).sort().join();
  for (const [tr, en] of Object.entries(EN)) {
    assert.ok(en.trim(), tr);
    assert.equal(slots(en), slots(tr), tr);
    assert.doesNotMatch(en, /[çğıöşüÇĞİÖŞÜ]/, tr);
  }
});

test('dil seçimi ve metin yerleştirme', () => {
  assert.equal(pickLang(null, ['tr-TR', 'en-US']), 'tr');
  assert.equal(pickLang(null, ['en-US', 'tr']), 'en');
  assert.equal(pickLang(null, ['de-DE', 'tr', 'en']), 'tr');
  assert.equal(pickLang(null, ['de-DE']), 'en');
  assert.equal(pickLang(null, undefined), 'en');
  assert.equal(pickLang('tr', ['en-US']), 'tr');
  assert.equal(pickLang('bozuk', ['tr']), 'tr');
  try {
    assert.equal(say('{0} açılamadı.\n{1}', '$& {1}.dwg', 'x'), '$& {1}.dwg açılamadı.\nx');
    setLang('en');
    assert.equal(getLang(), 'en');
    assert.equal(locale(), 'en-US');
    assert.equal(say('{0} açılamadı.\n{1}', 'a.dwg', 'x'), 'Could not open a.dwg.\nx');
    assert.equal(say('constructor'), 'constructor');
    assert.equal(say('ACAD_X'), 'ACAD_X');
    assert.equal(say('{0}'), '{0}'); // dosyadan gelen tuhaf bir tür adı
    assert.equal(say('{0} {1}', 12, say('3B katı')), '3D solid × 12');
  } finally { setLang('tr'); }
});
