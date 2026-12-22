// npm test — örnekler burada üretilir, dışarıdan dosya gerekmez.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { noEval } from '../no-eval.mjs';
import { buildScene } from '../src/build.js';
import { parseDxf } from '../src/dxf.js';
import { fontFromFile, parseMText, parseText } from '../src/text.js';

// LibreDWG, yayınlanan sürümdeki gibi no-eval.mjs'den geçirilerek denenir.
const tmp = mkdtempSync(join(tmpdir(), 'dwg-test-'));
after(() => rmSync(tmp, { recursive: true, force: true }));
await build({ entryPoints: ['src/dwg.js'], outfile: join(tmp, 'dwg.mjs'), bundle: true, format: 'esm', platform: 'node', logLevel: 'error', plugins: [noEval] });
const { loadLibreDwg, parseDwg } = await import(pathToFileURL(join(tmp, 'dwg.mjs')).href);

// ---------- küçük DXF yazıcı ----------
const section = (name, ...tags) => [0, 'SECTION', 2, name, ...tags.flat(), 0, 'ENDSEC'];
const ent = (type, ...tags) => [0, type, 8, '0', ...tags];
const line = (x1, y1, x2, y2, ...more) => ent('LINE', 10, x1, 20, y1, 11, x2, 21, y2, ...more);
const block = (name, ...ents) => [0, 'BLOCK', 2, name, 10, 0, 20, 0, ...ents.flat(), 0, 'ENDBLK'];
const layer = (name, flags = 0) => [0, 'LAYER', 2, name, 70, flags, 62, 7, 6, 'CONTINUOUS'];
const on = (type, layerName, ...tags) => [0, type, 8, layerName, ...tags];
const doc = ({ version = 'AC1024', header, tables = [], blocks = [], entities = [] }) => [
  ...(header === null ? [] : section('HEADER', ...(header || [9, '$ACADVER', 1, version, 9, '$DWGCODEPAGE', 3, 'ANSI_1254']))),
  ...section('TABLES', tables), ...section('BLOCKS', blocks), ...section('ENTITIES', ...entities), 0, 'EOF',
];
const pairs = (tags) => tags.reduce((a, v, i) => a + v + (i % 2 ? '\r\n' : '\n'), '');
const bytes = (tags) => new TextEncoder().encode(pairs(tags));
const open = (spec) => buildScene(parseDxf(bytes(doc(spec))));
const close = (a, b, eps = 1e-3) => assert.ok(Math.abs(a - b) <= eps, `${a} ≠ ${b}`);

/** Sahnedeki parçalar, dünya koordinatlarında */
function segments(space) {
  const { data, n } = space.lines, [ox, oy] = space.origin, out = [];
  for (let i = 0; i < n; i += 2) out.push([data[i * 4] + ox, data[i * 4 + 1] + oy, data[i * 4 + 4] + ox, data[i * 4 + 5] + oy]);
  return out;
}
function filledArea(space) {
  const { data: d, n } = space.fills;
  let a = 0;
  for (let i = 0; i < n * 3; i += 9) a += Math.abs((d[i + 3] - d[i]) * (d[i + 7] - d[i + 1]) - (d[i + 6] - d[i]) * (d[i + 4] - d[i + 1])) / 2;
  return a;
}
const solid = (...rings) => ent('HATCH', 2, 'SOLID', 70, 1, 91, rings.length, ...rings.flatMap((r) => [92, 2, 72, 0, 73, 1, 93, r.length, ...r.flatMap(([x, y]) => [10, x, 20, y]), 97, 0]), 75, 0, 76, 1);
const square = (x, y, s) => [[x, y], [x + s, y], [x + s, y + s], [x, y + s]];

// ---------- DXF ----------
test('çizgi, uzunluk ve katman sayımı', () => {
  const s = open({ entities: [line(0, 0, 3, 4), line(5, 5, 5, 6)] });
  assert.equal(s.spaces[0].ents.n, 2);
  close(s.spaces[0].ents.len[0], 5);
  assert.equal(s.layers.find((l) => l.name === '0').count, 2);
});

test('eski dosyalarda Türkçe harfler (Windows-1254), sürüm bilgisi olmasa da', () => {
  const map = { Ş: 0xde, Ğ: 0xd0, İ: 0xdd, ı: 0xfd, ş: 0xfe, ğ: 0xf0 };
  for (const header of [[9, '$ACADVER', 1, 'AC1015'], [9, '$INSUNITS', 70, 6], null]) {
    const src = pairs(doc({ header, entities: [ent('TEXT', 10, 0, 20, 0, 40, 1, 1, 'ŞĞİışğ')] }));
    const s = buildScene(parseDxf(Uint8Array.from(src, (c) => map[c] ?? c.charCodeAt(0))));
    assert.deepEqual(s.spaces[0].texts.s, ['ŞĞİışğ']);
  }
});

test('ikili DXF metin DXF ile aynı sonucu verir', () => {
  const enc = new TextEncoder(), out = [...enc.encode('AutoCAD Binary DXF\r\n\x1a\0')];
  const tags = doc({ entities: [line(1.5, 2.25, -7, 1e6)] });
  for (let i = 0; i < tags.length; i += 2) {
    out.push(tags[i] & 255, tags[i] >> 8);
    if (typeof tags[i + 1] === 'number') out.push(...new Uint8Array(new Float64Array([tags[i + 1]]).buffer));
    else out.push(...enc.encode(tags[i + 1]), 0);
  }
  const db = parseDxf(Uint8Array.from(out));
  const e = db.blocks.get('*MODEL_SPACE').entities[0];
  assert.deepEqual([e.startPoint.x, e.startPoint.y, e.endPoint.x, e.endPoint.y], [1.5, 2.25, -7, 1e6]);
  assert.equal(db.partial, false);
});

test('yarım kalmış dosya açılır ama işaretlenir', () => {
  const b = bytes(doc({ entities: [line(0, 0, 1, 1), line(0, 0, 2, 2), line(0, 0, 3, 3)] }));
  const db = parseDxf(b.subarray(0, b.length - 60));
  assert.equal(db.partial, true);
  assert.ok(db.blocks.get('*MODEL_SPACE').entities.length >= 1);
});

test('DXF olmayan veri hata verir', () => {
  assert.throws(() => parseDxf(new TextEncoder().encode('merhaba dünya')), /DXF/);
});

// ---------- geometri ----------
test('büyük koordinatlarda (ITRF/UTM) hassasiyet korunur', () => {
  const want = [486123.125, 4412345.375, 486123.25, 4412345.5];
  segments(open({ entities: [line(...want)] }).spaces[0])[0].forEach((v, i) => close(v, want[i], 1e-4));
});

test('blok: ölçek, döndürme ve dizi', () => {
  const g = segments(open({
    blocks: block('KAPI', line(0, 0, 1, 0)),
    entities: [ent('INSERT', 2, 'KAPI', 10, 10, 20, 20, 41, 2, 42, 2, 50, 90), ent('INSERT', 2, 'KAPI', 10, 0, 20, 0, 70, 3, 71, 2, 44, 5, 45, 7)],
  }).spaces[0]);
  [10, 20, 10, 22].forEach((v, i) => close(g[0][i], v));
  assert.equal(g.length, 1 + 6);
  assert.ok(g.some(([x, y]) => Math.abs(x - 10) < 1e-6 && Math.abs(y - 7) < 1e-6));
});

test('"Kapı" ile "Kapi" ayrı bloktur; büyük/küçük harf farkı önemsizdir', () => {
  const g = segments(open({
    blocks: [...block('Kapı', line(0, 0, 1, 0)), ...block('Kapi', line(0, 0, 0, 5))],
    entities: [ent('INSERT', 2, 'Kapı', 10, 0, 20, 0), ent('INSERT', 2, 'KAPI', 10, 0, 20, 0)],
  }).spaces[0]);
  assert.deepEqual(g.map((s) => [s[2] - s[0], s[3] - s[1]]), [[1, 0], [0, 5]]);
});

test('kendini içeren blok sonsuz döngüye girmez', () => {
  const s = open({ blocks: block('A', line(0, 0, 1, 0), ent('INSERT', 2, 'A', 10, 1, 20, 0)), entities: [ent('INSERT', 2, 'A', 10, 0, 20, 0)] });
  assert.equal(segments(s.spaces[0]).length, 1);
});

test('kapalı çoklu çizgi: alan, çevre ve yay', () => {
  const pl = (...v) => ent('LWPOLYLINE', 90, v.length, 70, 1, ...v.flatMap(([x, y, b = 0]) => [10, x, 20, y, 42, b]));
  const e = open({ entities: [pl(...square(0, 0, 10)), pl([0, 0, 1], [2, 0, 1])] }).spaces[0].ents;
  close(e.area[0], 100); close(e.len[0], 40);
  close(e.area[1], Math.PI, 0.05); close(e.len[1], 2 * Math.PI, 0.05); // iki yarım daire = daire
});

test('dolu tarama: delik ve kendini kesen sınır', () => {
  close(filledArea(open({ entities: [solid(square(0, 0, 10), square(2, 2, 4))] }).spaces[0]), 100 - 16);
  close(filledArea(open({ entities: [solid([[0, 0], [10, 10], [10, 0], [0, 10]])] }).spaces[0]), 50); // papyon
});

test('görünüm penceresi: ölçek ve döndürme', () => {
  const vp = (id, ...t) => ent('VIEWPORT', 67, 1, 10, 100, 20, 50, 40, 80, 41, 40, 68, id, 69, id, ...t);
  const s = open({ entities: [line(0, 0, 10, 0), vp(1), vp(2, 12, 0, 22, 0, 17, 5, 27, 0, 45, 20, 51, 90)] });
  const v = s.spaces.find((q) => !q.model).viewports;
  assert.equal(v.length, 1);
  const [a, b, c, d, e, f] = v[0].m, at = (x, y) => [a * x + c * y + e, b * x + d * y + f];
  at(5, 0).forEach((q, i) => close(q, [100, 50][i])); // hedef nokta pencerenin ortasında
  at(10, 0).forEach((q, i) => close(q, [100, 60][i])); // 5 birim, 2 kat ölçek, 90° dönmüş
});

test('kendini çok kez kesen dolu tarama belleği şişirmez', () => {
  const star = Array.from({ length: 301 }, (_, i) => [100 * Math.cos(i * 300 * Math.PI / 301), 100 * Math.sin(i * 300 * Math.PI / 301)]);
  assert.ok(open({ entities: [solid(star)] }).spaces[0].fills.n < 1e6);
});

test('dondurulmuş katmandaki iç blok gizlenir', () => {
  const s = open({
    tables: [...layer('0'), ...layer('MOBILYA', 1), ...layer('AHSAP')],
    blocks: [...block('SANDALYE', on('LINE', 'AHSAP', 10, 0, 20, 0, 11, 1, 21, 0)), ...block('KAT', on('INSERT', 'MOBILYA', 2, 'SANDALYE', 10, 0, 20, 0))],
    entities: [ent('INSERT', 2, 'KAT', 10, 0, 20, 0)],
  });
  const style = new Uint32Array(s.spaces[0].lines.data.buffer)[3] & 0x7fffffff;
  assert.equal(s.layers[s.styles[style * 4 + 2]].name, 'MOBILYA'); // görünürlüğü belirleyen katman
});

test('elips ve eğri uzunluğu', () => {
  const e = open({ entities: [ent('ELLIPSE', 10, 0, 20, 0, 11, 5, 21, 0, 40, 1, 41, 0, 42, 2 * Math.PI), ent('SPLINE', 70, 8, 71, 3, 74, 3, 11, 0, 21, 0, 11, 5, 21, 0, 11, 9, 21, 0)] }).spaces[0].ents;
  close(e.len[0], 10 * Math.PI, 0.02); close(e.area[0], 25 * Math.PI); close(e.len[1], 9);
});

// ---------- ölçüler ----------
const dim = (kind, value, ...more) => ent('DIMENSION', 2, '*D1', 10, 0, 20, 5, 11, 5, 21, 6, 70, kind, 42, value, 3, 'STANDARD', ...more);

test('kopyalanmış ölçü kendi yerinde çizilir', () => {
  const g = segments(open({ blocks: block('*D1', line(0, 5, 10, 5)), entities: [dim(32, 10), dim(32, 10, 12, 0, 22, 50)] }).spaces[0]);
  assert.deepEqual(g, [[0, 5, 10, 5], [0, 55, 10, 55]]);
});

test('açı ölçüsü derece, yay uzunluğu ölçüsü uzunluk gösterir', () => {
  const [a, ...arc] = [dim(34, Math.PI / 2), dim(37, 4.25)];
  arc[0][1] = 'ARC_DIMENSION';
  assert.deepEqual(open({ blocks: block('*D1', line(0, 0, 1, 0)), entities: [a, ...arc] }).spaces[0].ents.label, ['90°', '4.25']);
});

test('uzakta unutulmuş nesne ilk görünümü bozmaz', () => {
  const many = Array.from({ length: 50 }, (_, i) => line(1000 + i, 1000, 1000 + i, 1010));
  const s = open({ entities: [...many, line(-9e6, -9e6, -9e6 + 1, -9e6)] }).spaces[0];
  assert.ok(s.fit[2] - s.fit[0] < 100);
  assert.ok(s.all[2] - s.all[0] > 8e6);
});

// ---------- yazı ----------
test('TEXT ve MTEXT kodları', () => {
  assert.equal(parseText('%%c20 %%p0.5 45%%d \\U+015E').map((c) => c.ch).join(''), 'Ø20 ±0.5 45° Ş');
  const p = parseMText('{\\fArial|b1;Kalın}\\PAlan \\C1;kırmızı \\S1/2;', { h: 2, w: 1, q: 0, font: { family: 'Arial' } });
  assert.equal(p.length, 2);
  assert.equal(p[0].items.map((i) => i.ch).join(''), 'Kalın');
  assert.equal(p[0].items[0].font.bold, true);
  assert.equal(p[1].items.find((i) => i.ch === 'k').color, 1);
  assert.deepEqual(p[1].items.at(-1).stack.top, ['1']);
  assert.equal(fontFromFile('arialbd.ttf').bold, true);
});

test('sütunlu MTEXT (2018) yan yana sütunlara dağılır', () => {
  const text = Array.from({ length: 40 }, (_, i) => 'Not ' + (i + 1)).join('\\P');
  const s = open({ version: 'AC1032', entities: [ent('MTEXT', 10, 0, 20, 0, 40, 2.5, 41, 60, 71, 1, 1, text, 44, 1,
    101, 'Embedded Object', 70, 1, 10, 1, 20, 0, 40, 60, 41, 60, 42, 190, 43, 60, 71, 1, 72, 3, 44, 60, 45, 5, 73, 1, 74, 0)] });
  const [x0, y0, x1, y1] = s.spaces[0].ents.box;
  close(x1 - x0, 190, 1); assert.ok(y1 - y0 < 61);
});

test('nesne kendi metnini bilir', () => {
  const s = open({ entities: [line(0, 0, 1, 0), ent('TEXT', 10, 0, 20, 0, 40, 9, 1, 'GENEL NOTLAR'), ent('TEXT', 10, 5, 20, 1, 40, 1, 1, 'Z-07')] }).spaces[0];
  assert.deepEqual([...s.ents.text].map((i) => s.texts.s[i]), [undefined, 'GENEL NOTLAR', 'Z-07']);
});

// ---------- kötü niyetli dosyalar ----------
test('dosyadaki adlar JavaScript nesnelerini kirletemez', () => {
  const s = open({ header: [9, '$__proto__', 20, 7, 9, '$constructor', 20, 7], entities: [line(0, 0, 1, 0), ent('__proto__'), ent('constructor')] });
  assert.equal({}.y, undefined);
  assert.equal(Object.y, undefined);
  assert.deepEqual(Object.entries(s.skipped), [['__proto__', 1], ['constructor', 1]]);
});

test('küçük dosyayla sonsuz iş çıkarılamaz', { timeout: 60000 }, () => {
  // Her düzey bir sonrakini 50 kez içerir: 50^20 boş yerleşim, tek bir çizgi bile yok.
  const nest = Array.from({ length: 20 }, (_, i) => block('B' + i, ...Array.from({ length: 50 }, () => ent('INSERT', 2, 'B' + (i + 1), 10, 0, 20, 0)))).flat();
  assert.equal(open({ blocks: nest, entities: [ent('INSERT', 2, 'B0', 10, 0, 20, 0)] }).truncated, true);
  // Desen adımı, bu uzaklıkta sayının duyarlılığından küçük: ilerlemeyen döngü.
  const far = 1e17, hatch = ent('HATCH', 2, 'X', 70, 0, 91, 1, 92, 2, 72, 0, 73, 1, 93, 4, ...square(far, 0, 64).flatMap(([x, y]) => [10, x, 20, y]), 97, 0, 75, 0, 76, 1, 78, 1, 53, 0, 43, 0, 44, 0, 45, 0, 46, 8, 79, 2, 49, 1, 49, -1);
  open({ entities: [line(far, 0, far + 64, 64), hatch] });
  // Köşesi olmayan ama milyarlarca satır bildiren ağ, aşırı yüksek dereceli eğri
  open({ entities: [ent('POLYLINE', 66, 1, 70, 16, 71, 2e9, 72, 2e9), [0, 'SEQEND']].map((e) => e) });
  const n = 3000;
  open({ entities: [ent('SPLINE', 70, 8, 71, n - 1, ...Array.from({ length: 2 * n }, (_, i) => [40, i]).flat(), ...Array.from({ length: n }, (_, i) => [10, i, 20, i % 2]).flat())] });
});

// ---------- LibreDWG ----------
test('yarım ikili DXF ve bozuk kesir yazısı okuyucuyu kilitlemez', { timeout: 10000 }, () => {
  const w = (code, text) => Buffer.concat([Buffer.from([code & 255, code >> 8]), Buffer.from(text + '\0')]);
  const bin = Buffer.concat([Buffer.from('AutoCAD Binary DXF\r\n\x1a\0'), w(0, 'SECTION'), w(2, 'ENTITIES'), w(0, 'LINE'), w(8, '0'), Buffer.from([54, 1])]); // 310, uzunluğu yok
  assert.equal(parseDxf(new Uint8Array(bin)).partial, true);
  const [p] = parseMText(`\\S${'/'.repeat(50000)}\\U+000A;`, { h: 1, w: 1, q: 0, font: fontFromFile('arial.ttf') });
  assert.equal(p.items.length, 1);
});

test('sonsuz çizgi ve yay yığını belleği şişirmez', { timeout: 60000 }, () => {
  const blocks = [block('B0', ent('XLINE', 10, 0, 20, 0, 11, 1, 21, 0))];
  for (let i = 1; i < 7; i++) blocks.push(block(`B${i}`, ...Array.from({ length: 8 }, () => ent('INSERT', 2, `B${i - 1}`, 10, 0, 20, 0))));
  const s = open({ blocks: blocks.flat(), entities: [line(0, 0, 1, 0), ent('INSERT', 2, 'B6', 10, 0, 20, 0)] }); // 8^6 = 262.144 sonsuz çizgi
  assert.equal(s.truncated, true);
  assert.equal(segments(s.spaces[0]).length, 50_001);
  const arcs = open({ entities: [[...ent('LWPOLYLINE', 90, 60000, 70, 0)].concat(...Array.from({ length: 60000 }, (_, i) => [10, i, 20, 0, 42, 1]))] });
  assert.ok(arcs.spaces[0].lines.n / 2 < 1_100_000);
});

test('üst üste binen dolgu ve yazı yığını sınırlanır, sıradan çizim kesilmez', () => {
  const pile = (n, e) => open({ entities: Array.from({ length: n }, () => e) });
  const f = pile(2000, solid(square(0, 0, 10))), [s] = f.spaces;
  assert.equal(f.truncated, true);
  close(filledArea(s), 500 * 100, 100);
  assert.equal(s.fills.chunks.at(-6) + s.fills.chunks.at(-5), s.fills.n); // çizici parçalara göre çizer
  const t = pile(5000, ent('TEXT', 10, 0, 20, 0, 40, 1, 1, 'M'));
  assert.equal(t.truncated, true);
  assert.equal(t.spaces[0].glyphs.chunks.at(-6) + t.spaces[0].glyphs.chunks.at(-5), t.spaces[0].glyphs.n);
  assert.equal(pile(400, solid(square(0, 0, 10))).truncated, false);
});

test('sınırlar sıradan büyük çizimleri kesmez', () => {
  // Küçük bir yapı, altında çok büyük ve ince üçgenlere bölünen arazi dolguları: yazılar kaybolmamalı.
  const ring = (n, r) => Array.from({ length: n }, (_, i) => [r * Math.cos(i * 2 * Math.PI / n), r * Math.sin(i * 2 * Math.PI / n)]);
  const site = open({ entities: [...Array.from({ length: 8 }, () => solid(ring(2000, 1000))), ...Array.from({ length: 300 }, (_, i) => line(i % 40 - 20, -15, i % 40 - 20, 15)), ...Array.from({ length: 100 }, (_, i) => ent('TEXT', 10, i % 10 * 3 - 15, 20, Math.floor(i / 10) * 2 - 10, 40, 0.3, 1, 'ODA'))] });
  assert.equal(site.truncated, false);
  assert.equal(site.spaces[0].glyphs.n, 300);
  // Dinamik blok: 30 durumdan yalnız biri görünür.
  const tree = block('AGAC', ...Array.from({ length: 9000 }, (_, i) => line(0, 0, 1, i, ...(i < 300 ? [] : [60, 1]))));
  const plan = open({ blocks: tree, entities: Array.from({ length: 1500 }, (_, i) => ent('INSERT', 2, 'AGAC', 10, i, 20, 0)) });
  assert.equal(plan.truncated, false);
  assert.equal(plan.spaces[0].lines.n / 2, 450_000);
});

test('aynı bloğu gösteren sayfalar bir kez kurulur, çoklu çizgi en çok 16 çizgidir', () => {
  const db = parseDxf(bytes(doc({ entities: [line(0, 0, 1, 0), ent('XLINE', 10, 0, 20, 0, 11, 1, 21, 0)] })));
  db.layouts = Array.from({ length: 300 }, (_, i) => ({ ...db.layouts[0], order: i }));
  assert.equal(buildScene(db).spaces.length, 1);
  const v = (x) => ({ vertex: { x, y: 0 }, miterDirection: { x: 0, y: 1 }, vertexDirection: { x: 1, y: 0 }, lines: Array.from({ length: 900 }, (_, i) => ({ segmentParams: [i] })) });
  const m = parseDxf(bytes(doc({ entities: [line(0, 0, 1, 0)] })));
  m.blocks.get('*MODEL_SPACE').entities.push({ type: 'MLINE', layer: '0', vertices: [v(0), v(1)] });
  assert.equal(segments(buildScene(m).spaces[0]).length, 17);
});

test('yayınlanan çözücü metinden kod çalıştırmaz', () => {
  assert.doesNotMatch(readFileSync(join(tmp, 'dwg.mjs'), 'utf8'), /new Function|\beval\(/);
});

const wasm = new URL('../node_modules/@mlightcad/libredwg-web/wasm/libredwg-web.wasm', import.meta.url);
const getWasm = async () => readFileSync(wasm);

test('bozuk DWG çökmez; boş ya da eksik olarak döner', async () => {
  const lib = await loadLibreDwg(getWasm);
  const junk = new Uint8Array(4096).fill(7);
  junk.set(new TextEncoder().encode('AC1032'));
  let db;
  try { db = parseDwg(lib, junk.buffer); } catch (e) { assert.match(e.message, /DWG/); return; }
  assert.ok(db.partial || ![...db.blocks.values()].some((b) => b.entities.length));
});

// Kütüphane DWG yazamadığı için aynı DXF iki okuyucudan geçirilir; DWG yolundaki dönüştürme kodu böylece çalışır.
const viaLibre = async (spec) => {
  const lib = await loadLibreDwg(getWasm);
  return parseDwg(Object.create(lib, { dwg_read_data: { value: (b) => lib.dwg_read_data(b, 1) } }), bytes(doc(spec)));
};

test('LibreDWG yolu aynı geometriyi üretir', async () => {
  const spec = {
    entities: [line(0, 0, 3, 4), ent('CIRCLE', 10, 5, 20, 5, 40, 2), ent('LWPOLYLINE', 90, 4, 70, 1, ...square(0, 0, 10).flatMap(([x, y]) => [10, x, 20, y]))],
  };
  const a = open(spec).spaces[0], b = buildScene(await viaLibre(spec)).spaces[0];
  assert.equal(b.ents.n, a.ents.n);
  assert.equal(b.lines.n, a.lines.n);
  close(b.ents.area[2], 100);
});

test('LibreDWG yolu: ölçüler büyük koordinatlı çizimin başlangıcını bozmaz', async () => {
  const X = 485000, Y = 4205000;
  const d = (i) => [0, 'DIMENSION', 5, (0x900 + i).toString(16), 8, '0', 100, 'AcDbEntity', 100, 'AcDbDimension', 2, '*D1', 10, X + i, 20, Y + 5, 30, 0, 11, X + i, 21, Y + 6, 31, 0,
    70, 32, 42, 5, 3, 'STANDARD', 100, 'AcDbAlignedDimension', 13, X + i, 23, Y, 33, 0, 14, X + i + 2, 24, Y, 34, 0, 50, 0, 100, 'AcDbRotatedDimension'];
  const db = await viaLibre({ entities: [...Array.from({ length: 10 }, (_, i) => line(X + i, Y, X + i, Y + 9)), ...Array.from({ length: 20 }, (_, i) => d(i))] });
  assert.equal(db.blocks.get('*MODEL_SPACE').entities.filter((e) => e.type === 'DIMENSION').length, 20);
  const [ox, oy] = buildScene(db).spaces[0].origin;
  close(ox, X, 100); close(oy, Y, 100);
});

test('LibreDWG yolu: "Fit" yöntemiyle çizilmiş açık eğri kapanmaz', async () => {
  const lib = await loadLibreDwg(getWasm), read = lib.dwg_dynapi_entity_value;
  const spline = [0, 'SPLINE', 5, '300', 100, 'AcDbEntity', 8, '0', 100, 'AcDbSpline', 70, 1024, 71, 3, 72, 0, 73, 0, 74, 4, 44, 1e-7, ...[0, 10, 20, 30].flatMap((x) => [11, x, 21, 0, 31, 0])];
  for (const [flags, length] of [[0, 30], [1, 30], [9, 30]]) { // DWG'deki splineflags: 1 = fit noktaları, 4 = kapalı
    lib.dwg_dynapi_entity_value = (e, f) => (f === 'splineflags' ? { ...read(e, f), data: flags } : read(e, f));
    try { close(buildScene(await viaLibre({ entities: [spline] })).spaces[0].ents.len[0], length, 0.01); } finally { lib.dwg_dynapi_entity_value = read; }
  }
});
