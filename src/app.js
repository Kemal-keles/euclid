import { EN, getLang, locale, pickLang, say, setLang } from './i18n.js';
import { BACKGROUND, Renderer } from './renderer.js';

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };
const act = (name) => document.querySelector(`[data-act="${name}"]`);
const glc = $('gl'), over = $('over'), ctx = over.getContext('2d'), stage = $('stage');

const TYPES = {
  __proto__: null, LINE: 'Çizgi', LWPOLYLINE: 'Çoklu çizgi', POLYLINE2D: 'Çoklu çizgi', POLYLINE3D: '3B çoklu çizgi', CIRCLE: 'Daire', ARC: 'Yay', ELLIPSE: 'Elips', SPLINE: 'Eğri (spline)',
  TEXT: 'Yazı', MTEXT: 'Çok satırlı yazı', ATTDEF: 'Nitelik tanımı', INSERT: 'Blok', DIMENSION: 'Ölçü', HATCH: 'Tarama', SOLID: 'Dolu alan', TRACE: 'Dolu alan', '3DFACE': '3B yüz',
  POINT: 'Nokta', LEADER: 'Lider', MULTILEADER: 'Çoklu lider', MLINE: 'Çoklu paralel çizgi', VIEWPORT: 'Görünüm penceresi', ACAD_TABLE: 'Tablo', IMAGE: 'Resim', XLINE: 'Sonsuz çizgi', RAY: 'Işın', OLE2FRAME: 'OLE nesnesi', TOLERANCE: 'Tolerans',
};
const SKIPPED = { __proto__: null, '3DSOLID': '3B katı', REGION: 'bölge (region)', BODY: '3B gövde', ACAD_PROXY_ENTITY: 'özel uygulama nesnesi (proxy)', OLE2FRAME: 'OLE içeriği (yalnız çerçevesi çizildi)', SHAPE: 'şekil (shape)', MESH: '3B ağ', SURFACE: '3B yüzey' };
const UNITS = { __proto__: null, 0: ['br', 0], 1: ['inç', 0.0254], 2: ['ft', 0.3048], 4: ['mm', 0.001], 5: ['cm', 0.01], 6: ['m', 1], 7: ['km', 1000] };

let renderer, scene = null, active = -1, views = [], theme = 0, unit = 0;
let tool = null, pts = [], lock = null, done = false, result = '', hover = null, selected = null, flash = null;
let worker = null, warm = null, dirty = false, dpr = 1, original = [], fitAll = false, openId = 0, opened = null;

try { theme = Math.max(0, [0, 1, 2].indexOf(+localStorage.getItem('euclid.zemin'))); } catch { /* depolama kapalı olabilir */ }

// ---------- Worker ----------
const embedded = $('worker-src');
const download = async (name) => { const r = await fetch(name); if (!r.ok) throw new Error(`${name}: HTTP ${r.status}`); return r; };
async function loadWasm() {
  if (!embedded) return (await download('libredwg-web.wasm')).arrayBuffer();
  const bin = atob($('wasm-gz').textContent), bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
}
// Çözücü blob'dan başlatılır: böylece sayfanın güvenlik ilkesi (CSP) onun için de geçerli olur.
// Adresten başlatılan bir worker, GitHub Pages'te ilkesiz çalışır ve ağa çıkabilirdi.
let workerUrl;
const workerReady = (async () => {
  const js = embedded ? embedded.textContent : await (await download('worker.js')).text();
  workerUrl = URL.createObjectURL(new Blob([js], { type: 'text/javascript' }));
})();
function spawn() {
  const w = new Worker(workerUrl);
  loadWasm().then((wasm) => w.postMessage({ type: 'wasm', wasm }, [wasm]), () => w.postMessage({ type: 'wasm' }));
  w.addEventListener('error', () => { if (warm === w) warm = null; });
  return w;
}

async function openFile(file) {
  if (!file) return;
  if (!renderer) { $('toast').hidden = false; return; }
  if (renderer.gl.isContextLost()) { toast(say('Ekran kartıyla bağlantı koptu. Sayfayı yenileyip dosyayı yeniden açın.'), true); return; }
  const id = ++openId, t0 = performance.now();
  stopWorker();
  $('toast').hidden = true; $('empty').hidden = true; $('busy').hidden = false; $('busytext').textContent = say('Dosya okunuyor…');
  const fail = (message) => {
    if (id !== openId) return;
    stopWorker(); $('busy').hidden = true; $('empty').hidden = !!scene;
    toast(say('{0} açılamadı.\n{1}', file.name, message), true);
  };
  let buffer;
  try { buffer = await file.arrayBuffer(); } catch { fail(say('Dosya okunamadı. Taşınmış ya da başka bir program tarafından kilitlenmiş olabilir.')); return; }
  try { await workerReady; } catch { fail(say('Program dosyaları yüklenemedi. Bağlantınızı denetleyip sayfayı yenileyin.')); return; }
  if (id !== openId) return;
  const w = worker = warm || spawn(); warm = null;
  w.onerror = (e) => { e.preventDefault(); fail(e.message || say('Çözücü beklenmedik şekilde durdu.')); };
  w.onmessage = ({ data }) => {
    if (id !== openId) return;
    if (data.type === 'progress') $('busytext').textContent = String(data.text).slice(0, 120);
    else if (data.type === 'error') fail(String(data.message).slice(0, 400));
    else {
      try { show(data.scene, file, performance.now() - t0); } catch (err) {
      console.error(err);
      try { if (scene) renderer.load(scene); else { renderer.dispose(); renderer.scene = null; } } catch { /* eskisi de sığmadı */ }
      fail(err.message); return;
    }
      stopWorker(); $('busy').hidden = true;
    }
  };
  w.postMessage({ type: 'open', buffer, lang: getLang() }, [buffer]);
}
/** Her dosyadan sonra worker kapatılır: WASM belleği tümüyle geri verilir. */
function stopWorker() {
  if (!worker) return;
  worker.terminate(); worker = null;
  setTimeout(() => { if (!warm && !worker) warm = spawn(); }, 300);
}

// ---------- Sahne ----------
function show(next, file, ms) {
  renderer.load(next);
  scene = next;
  pts = []; past = []; future = []; trail = []; ahead = [];
  original = scene.layers.map((l) => ({ off: l.off, frozen: l.frozen }));
  views = scene.spaces.map(() => null);
  unit = UNITS[scene.header.units] ? scene.header.units : 0;
  $('unit').value = String(unit); $('unitbox').hidden = false;
  opened = { name: file.name, size: file.size, ms }; fileInfo();
  for (const b of document.querySelectorAll('[data-act]')) b.disabled = false;
  setTool(null); select(null); flash = null; $('q').value = ''; runSearch(); buildLayers(); buildTabs();
  $('empty').hidden = true;
  const m = scene.spaces.findIndex((s) => s.model && s.fit);
  activate(m >= 0 ? m : Math.max(0, scene.spaces.findIndex((s) => s.fit)));
  if (notes()) toast(notes, scene.partial);
}
function fileInfo() {
  const { name, size: bytes, ms } = opened, segs = scene.spaces.reduce((a, s) => a + s.lines.n / 2, 0);
  $('fname').textContent = name; document.title = `${name} — Euclid`;
  $('fmeta').textContent = `${String(scene.version).slice(0, 40)} · ${size(bytes)} · ${nf(segs, 0)} ${say('çizgi parçası')} · ${ms < 1000 ? `${nf(ms, 0)} ms` : `${nf(ms / 1000, 1)} ${say('sn')}`}`;
  $('title').title = `${name}\n${$('fmeta').textContent}`;
}
/** Açılan çizimle ilgili uyarılar; dil değişince yeniden yazılır. */
function notes() {
  const list = [], sk = Object.entries(scene.skipped);
  const some = (names) => { const text = names.slice(0, 12).map((s) => (s.length > 80 ? s.slice(0, 80) + '…' : s)).join(', '); return names.length > 12 ? say('{0} ve {1} tane daha.', text, nf(names.length - 12, 0)) : text + '.'; };
  if (scene.partial) list.push(say('Dikkat: dosyanın bir bölümü okunamadı. Çizim eksik olabilir; dosyayı yeniden isteyin veya indirin.'));
  if (sk.length) list.push(say('Gösterilemeyen: {0}', some(sk.map(([k, n]) => say('{0} {1}', n, say(SKIPPED[k] || k))))));
  if (scene.missingXrefs.length) list.push(say('Ekli çizim (xref) bu dosyanın içinde değil: {0}', some(scene.missingXrefs.map((p) => p.replace(/^.*[\\/]/, '')))));
  if (scene.truncated) list.push(say('Çizim çok büyük olduğu için bir kısmı gösterilmedi.'));
  if (!scene.spaces.some((s) => s.fit)) list.push(say('Dosya açıldı ama görüntülenecek nesne yok.'));
  return list.join('\n');
}

function buildTabs() {
  $('tabs').replaceChildren(...scene.spaces.map((s, i) => el('button', { textContent: s.name, role: 'tab', onclick: () => activate(i) })));
}
function activate(i) {
  if (i !== active || !views[i]) { keepView(true); fitAll = false; pts = []; lock = null; done = false; select(null); }
  active = i;
  [...$('tabs').children].forEach((b, k) => b.setAttribute('aria-selected', String(k === i)));
  $('tabs').children[i].scrollIntoView({ block: 'nearest', inline: 'nearest' });
  if (!views[i]) fit(false);
  hint(); paint();
}

const view = () => views[active];
/** Önceki görünümler (Z). Arka arkaya gelen tekerlek ve sürükleme adımları tek görünüm sayılır. */
let trail = [], ahead = [], viewAt = -Infinity, stepping = false;
function keepView(force) {
  const now = performance.now(), v = view();
  if (v && !stepping && (force || now - viewAt > 600)) { trail.push({ active, ...v }); if (trail.length > 60) trail.shift(); ahead = []; }
  viewAt = force ? -Infinity : now;
}
function stepView(from, to) {
  const s = from.pop();
  if (!s) { toast(from === trail ? say('Önceki görünüm yok.') : say('Sonraki görünüm yok.')); return; }
  to.push({ active, ...view() });
  stepping = true;
  if (s.active !== active) activate(s.active);
  stepping = false;
  views[active] = { x: s.x, y: s.y, s: s.s }; viewAt = -Infinity; fitAll = false; paint();
}
function fit(all) {
  const s = scene?.spaces[active];
  if (!s) return;
  zoomBox((all ? s.all : s.fit) || [-50, -50, 50, 50], 0.94);
}
function zoomBox(b, k = 0.94) {
  keepView();
  const w = Math.max(b[2] - b[0], 1e-6), h = Math.max(b[3] - b[1], 1e-6), H = glc.clientHeight || 1;
  let W = glc.clientWidth || 1, side = $('panel').hidden ? 0 : $('panel').offsetWidth; // açık yan panelin altında kalmasın
  if (side > W * 0.5) side = 0;
  const s = Math.min((W - side) / w, H / h) * k;
  views[active] = { x: (b[0] + b[2]) / 2 + side / 2 / s, y: (b[1] + b[3]) / 2, s };
  fitAll = false; paint();
}
function zoomAt(px, py, f) {
  const v = view();
  if (!v) return;
  keepView();
  const s = Math.min(1e9, Math.max(1e-9, v.s * f)), W = glc.clientWidth, H = glc.clientHeight, dx = px - W / 2, dy = H / 2 - py;
  v.x += dx / v.s - dx / s; v.y += dy / v.s - dy / s; v.s = s;
  fitAll = false; paint();
}

// ---------- Koordinatlar ----------
// "Çerçeve": ekranla bir uzayın yerel koordinatları arasındaki 2B dönüşüm. Kâğıt sayfasında pencere içi model uzayına bakar.
function frameFor(vp) {
  const v = view(), W = glc.clientWidth, H = glc.clientHeight, sp = scene.spaces[active];
  const base = { a: v.s, b: 0, c: 0, d: -v.s, e: W / 2 - v.x * v.s, f: H / 2 + v.y * v.s };
  if (!vp) return finish(base, active, null);
  const mi = scene.spaces.findIndex((s) => s.model), O = scene.spaces[mi].origin, P = sp.origin, m = vp.m;
  const tx = m[0] * O[0] + m[2] * O[1] + m[4] - P[0], ty = m[1] * O[0] + m[3] * O[1] + m[5] - P[1];
  return finish({ a: base.a * m[0], b: base.d * m[1], c: base.a * m[2], d: base.d * m[3], e: base.a * tx + base.e, f: base.d * ty + base.f }, mi, vp);
}
function finish(t, index, vp) {
  const det = t.a * t.d - t.b * t.c;
  return {
    index, vp, scale: Math.sqrt(Math.abs(det)), t,
    out: (x, y) => [t.a * x + t.c * y + t.e, t.b * x + t.d * y + t.f],
    in: (x, y) => { x -= t.e; y -= t.f; return [(t.d * x - t.c * y) / det, (-t.b * x + t.a * y) / det]; },
  };
}
function viewportAt(px, py) {
  const s = scene.spaces[active], [x, y] = frameFor(null).in(px, py), X = x + s.origin[0], Y = y + s.origin[1];
  if (!scene.spaces.some((q) => q.model)) return null;
  return s.viewports.findLast((v) => X >= v.box[0] && X <= v.box[2] && Y >= v.box[1] && Y <= v.box[3]) || null;
}
const shown = (style, vp) => {
  const l = scene.styles[style * 4 + 1], g = scene.styles[style * 4 + 2], L = scene.layers;
  return !(L[l].off || L[l].frozen || L[g].frozen || (vp && (vp.frozen.has(l) || vp.frozen.has(g))));
};
const u32of = (d) => (d.u32 ||= new Uint32Array(d.data.buffer));
const segRange = (s, i) => [s.ents.seg[i], i + 1 < s.ents.n ? s.ents.seg[i + 1] : s.lines.n / 2];

/** İmlece yakın çizgi parçalarını dolaşır: cb(parça sırası, x1,y1,x2,y2, nesne) */
function nearSegments(fr, px, py, tol, cb) {
  const s = scene.spaces[fr.index], [x, y] = fr.in(px, py), r = tol / fr.scale, B = s.ents.box, d = s.lines.data, u = u32of(s.lines);
  for (let i = 0, k = 0; i < s.ents.n; i++, k += 4) {
    if (B[k] > x + r || B[k + 2] < x - r || B[k + 1] > y + r || B[k + 3] < y - r) continue;
    const [a, b] = segRange(s, i);
    for (let q = a, j = a * 8; q < b; q++, j += 8) {
      const x1 = d[j], y1 = d[j + 1], x2 = d[j + 4], y2 = d[j + 5];
      if ((x1 < x - r && x2 < x - r) || (x1 > x + r && x2 > x + r) || (y1 < y - r && y2 < y - r) || (y1 > y + r && y2 > y + r)) continue;
      if (shown(u[j + 3] & 0x7fffffff, fr.vp)) cb(q, x1, y1, x2, y2, i, u[j + 3] >>> 31, u[j + 7] >>> 31);
    }
  }
}
function closest(x, y, x1, y1, x2, y2) {
  const dx = x2 - x1, dy = y2 - y1, l = dx * dx + dy * dy, t = l ? Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / l)) : 0;
  return [x1 + dx * t, y1 + dy * t];
}

function snap(fr, px, py) {
  const [x, y] = fr.in(px, py), tol = 11, lim = tol / fr.scale;
  let best = null;
  // Belirgin noktalar (uç, orta, merkez) yakındaysa, çizgi üzerindeki rastgele noktaya her zaman tercih edilir.
  const cand = (X, Y, kind, extra) => {
    const d = Math.hypot(X - x, Y - y);
    if (d <= lim && (!best || d + extra * lim < best.d)) best = { x: X, y: Y, kind, d: d + extra * lim };
  };
  nearSegments(fr, px, py, tol, (q, x1, y1, x2, y2, i, s1, s2) => {
    if (s1) cand(x1, y1, 'uç', 0);
    if (s2) cand(x2, y2, 'uç', 0);
    if (s1 && s2) cand((x1 + x2) / 2, (y1 + y2) / 2, 'orta', 0.1);
    const [cx, cy] = closest(x, y, x1, y1, x2, y2);
    cand(cx, cy, 'üzerinde', 2);
  });
  const c = scene.spaces[fr.index].centers, L = scene.layers;
  for (let i = 0; i < c.length; i += 4) if (Math.abs(c[i] - x) < lim && Math.abs(c[i + 1] - y) < lim && !L[c[i + 2]].off && !L[c[i + 2]].frozen && !L[c[i + 3]].frozen) cand(c[i], c[i + 1], 'merkez', 0);
  return best || { x, y, kind: '' };
}

// ---------- Geri al / yinele ----------
/** Ölçü noktaları ve katman durumu. Her değişiklikten hemen önce mark() çağrılır. */
let past = [], future = [];
const stateNow = () => ({ active, tool, pts: pts.slice(), lock, done, layers: Uint8Array.from(scene.layers, (l) => (l.off ? 1 : 0) | (l.frozen ? 2 : 0)) });
function mark() { past.push(stateNow()); if (past.length > 100) past.shift(); future = []; }
function travel(from, to) {
  const s = from.pop();
  if (!s) { toast(from === past ? say('Geri alınacak bir şey yok.') : say('Yinelenecek bir şey yok.')); return; }
  to.push(stateNow());
  if (s.pts.length) { if (s.active !== active) activate(s.active); tool = s.tool; }
  pts = s.pts; lock = s.lock; done = s.done; hover = null;
  if (scene.layers.some((l, i) => s.layers[i] !== ((l.off ? 1 : 0) | (l.frozen ? 2 : 0)))) {
    scene.layers.forEach((l, i) => { l.off = !!(s.layers[i] & 1); l.frozen = !!(s.layers[i] & 2); });
    syncLayers();
  }
  showTool();
}

// ---------- Ölçme ----------
function setTool(t) {
  if (pts.length) mark();
  tool = tool === t ? null : t; pts = []; lock = null; done = false; hover = null;
  showTool();
}
function showTool() {
  act('dist').setAttribute('aria-pressed', String(tool === 'dist')); act('area').setAttribute('aria-pressed', String(tool === 'area'));
  glc.classList.toggle('tool', !!tool);
  if (tool) select(null);
  hint(); paint();
}
function hint() {
  const h = $('hint');
  h.hidden = !tool; result = '';
  if (!tool) return;
  const all = hover ? [...pts, hover] : pts, f = lock?.index ?? null;
  let text = tool === 'dist' ? say('Ölçülecek noktaları sırayla tıklayın.') : say('Alanın köşelerini sırayla tıklayın.');
  if (pts.length) {
    let len = 0;
    for (let i = 1; i < all.length; i++) len += Math.hypot(all[i].x - all[i - 1].x, all[i].y - all[i - 1].y);
    if (tool === 'dist') {
      const a = all.at(-2), b = all.at(-1);
      text = say('Toplam {0}', fmtLen(len, f)) + (a && b ? `  ·  ${say('son parça {0}', fmtLen(Math.hypot(b.x - a.x, b.y - a.y), f))}  (ΔX ${fmt(Math.abs(b.x - a.x))}, ΔY ${fmt(Math.abs(b.y - a.y))})` : '');
    } else text = say('Alan {0}  ·  çevre {1}', fmtArea(polyArea(all), f), fmtLen(len + (all.length > 2 ? Math.hypot(all[0].x - all.at(-1).x, all[0].y - all.at(-1).y) : 0), f));
    result = text;
    text += '\u2003' + (done ? say('Ctrl+C: kopyala · Esc: sil') : say('Enter: bitir · Ctrl+Z: geri al · Esc: sil'));
  }
  h.textContent = text;
}
const polyArea = (p) => Math.abs(p.reduce((a, q, i) => { const r = p[(i + 1) % p.length]; return a + (q.x - p[0].x) * (r.y - p[0].y) - (r.x - p[0].x) * (q.y - p[0].y); }, 0) / 2);
function measureMove(px, py, shift) {
  if (done) return;
  const fr = frameFor(lock ? lock.vp : viewportAt(px, py));
  hover = snap(fr, px, py);
  const p = pts.at(-1);
  if (shift && p) { if (Math.abs(hover.x - p.x) > Math.abs(hover.y - p.y)) hover.y = p.y; else hover.x = p.x; }
  hint(); paint();
}
function measureClick(px, py, shift) {
  const again = done;
  if (again) { mark(); pts = []; lock = null; done = false; } // biten ölçünün üstüne tıklamak yenisini başlatır
  measureMove(px, py, shift);
  const p = pts.at(-1);
  if (!p || p.x !== hover.x || p.y !== hover.y) {
    if (!again) mark();
    if (!pts.length) lock = frameFor(viewportAt(px, py));
    pts.push(hover);
  }
  hint(); paint();
}
/** Enter: imleç artık son nokta sayılmaz, sonuç ekranda kalır. */
function endMeasure() { if (tool && pts.length > 1 && !done) { mark(); done = true; hover = null; hint(); paint(); } }
function clearMeasure() { mark(); pts = []; lock = null; done = false; hint(); paint(); }
function dropPoint() { if (!pts.length) return; mark(); pts.pop(); done = false; if (!pts.length) lock = null; hint(); paint(); }

// ---------- Seçim ----------
let copyInfo = ''; // Ctrl+C
function pick(px, py) {
  const vp = viewportAt(px, py);
  const frames = vp ? [frameFor(null), frameFor(vp)] : [frameFor(null)];
  for (const fr of frames) {
    const [x, y] = fr.in(px, py);
    let best = -1, bd = 7 / fr.scale;
    nearSegments(fr, px, py, 7, (q, x1, y1, x2, y2, i) => {
      const [cx, cy] = closest(x, y, x1, y1, x2, y2), d = Math.hypot(cx - x, cy - y);
      if (d <= bd) { bd = d; best = i; }
    });
    if (best >= 0) { select({ index: fr.index, ent: best, vp: fr.vp }); return; }
  }
  let hit = null, ha = Infinity; // çizgi yoksa imlecin altındaki, ekranda en küçük yazı / tarama / blok
  for (const fr of frames) {
    const s = scene.spaces[fr.index], [x, y] = fr.in(px, py);
    let best = -1, ba = Infinity;
    for (let i = 0, B = s.ents.box; i < s.ents.n; i++) {
      const t = scene.typeNames[s.ents.type[i]], k = i * 4;
      if (!/TEXT|HATCH|SOLID|TRACE|INSERT|ATTDEF/.test(t) || x < B[k] || x > B[k + 2] || y < B[k + 1] || y > B[k + 3]) continue;
      const L = scene.layers[s.ents.layer[i]], a = (B[k + 2] - B[k]) * (B[k + 3] - B[k + 1]);
      if (!L.off && !L.frozen && !fr.vp?.frozen.has(s.ents.layer[i]) && a < ba) { ba = a; best = i; }
    }
    let A = ba * fr.scale ** 2;
    if (fr.vp) A = Math.min(A, (vp.box[2] - vp.box[0]) * (vp.box[3] - vp.box[1]) * frames[0].scale ** 2);
    if (best >= 0 && A <= ha) { ha = A; hit = { index: fr.index, ent: best, vp: fr.vp }; }
  }
  select(hit);
}
function select(sel) {
  selected = sel; copyInfo = '';
  const box = $('info');
  box.hidden = !sel;
  if (sel) {
    const s = scene.spaces[sel.index], i = sel.ent, li = s.ents.layer[i], type = scene.typeNames[s.ents.type[i]];
    const rows = [[say('Tür'), say(TYPES[type] || type)], [say('Katman'), scene.layers[li].name]];
    const { len, area, label } = s.ents, B = s.ents.box, k = i * 4;
    if (label[i]) rows.push([type === 'INSERT' ? say('Blok adı') : type === 'HATCH' ? say('Desen') : type === 'DIMENSION' ? say('Ölçü değeri') : say('Ad'), label[i].slice(0, 255)]);
    if (len[i] > 0) rows.push([say('Uzunluk'), fmtLen(len[i], sel.index)]);
    if (area[i] > 0) rows.push([say('Alan'), fmtArea(area[i], sel.index)]);
    const j = /TEXT/.test(type) ? s.ents.text[i] : -1, text = j >= 0 ? s.texts.s[j].slice(0, 10000) : '';
    if (j >= 0) rows.push([say('Metin'), text]);
    copyInfo = text || rows.map((r) => r.join(': ')).join('\n');
    const dl = el('dl');
    for (const [a, b] of rows) dl.append(el('dt', { textContent: a }), el('dd', { textContent: b }));
    box.replaceChildren(dl, el('div', { className: 'row' },
      el('button', { textContent: say('Katmanı gizle'), title: 'H', onclick: hideSelected }),
      el('button', { textContent: say('Yalnız bu katman'), title: 'Y', onclick: () => isolate(li) })));
  }
  paint();
}

// ---------- Katmanlar ----------
const LAYER_ROWS = [];
const selectedLayer = () => scene.spaces[selected.index].ents.layer[selected.ent];
function hideSelected() {
  if (!selected) return;
  const s = scene.spaces[selected.index], l = scene.layers[selectedLayer()];
  mark();
  if (scene.typeNames[s.ents.type[selected.ent]] === 'INSERT') l.frozen = true; // bloğun başka katmanlardaki parçaları da gizlensin
  l.off = true; syncLayers(); select(null);
}
function buildLayers() {
  LAYER_ROWS.length = 0;
  const order = scene.layers.map((_, i) => i).sort((a, b) => scene.layers[a].name.localeCompare(scene.layers[b].name, getLang(), { numeric: true }));
  $('llist').replaceChildren(...order.map((i) => {
    const l = scene.layers[i], box = el('input', { type: 'checkbox', onchange: () => setLayer(i, box.checked) }), sw = el('i');
    sw.style.background = '#' + (l.color & 0xffffff).toString(16).padStart(6, '0');
    const li = el('li', { title: l.name }, el('label', {}, box, sw, el('span', { textContent: l.name })), el('small', { textContent: l.count ? nf(l.count, 0) : '' }), el('button', { textContent: say('yalnız'), title: say('Yalnız bu katmanı göster'), onclick: () => isolate(i) }));
    LAYER_ROWS.push({ i, box, li, key: fold(l.name) });
    return li;
  }));
  $('lfilter').value = '';
  syncLayers();
}
function syncLayers() {
  for (const r of LAYER_ROWS) { const l = scene.layers[r.i]; r.box.checked = !l.off && !l.frozen; }
  renderer.updateLayers(); paint();
}
function setLayer(i, on) { mark(); const l = scene.layers[i]; l.off = !on; if (on) l.frozen = false; syncLayers(); }
function isolate(i) { mark(); scene.layers.forEach((l, k) => { l.off = k !== i; if (k === i) l.frozen = false; }); syncLayers(); }
$('lfilter').oninput = () => { const q = fold($('lfilter').value); for (const r of LAYER_ROWS) r.li.hidden = !r.key.includes(q); };
for (const b of document.querySelectorAll('[data-all]')) {
  b.onclick = () => {
    const m = b.dataset.all;
    mark();
    for (const r of LAYER_ROWS) if (!r.li.hidden) Object.assign(scene.layers[r.i], m === 'r' ? original[r.i] : m === '0' ? { off: true } : { off: false, frozen: false });
    syncLayers();
  };
}

// ---------- Yazı arama ----------
/** Türkçe'ye uygun, büyük/küçük harf ve aksan duyarsız karşılaştırma */
const fold = (s) => s.replace(/[İIı]/g, 'i').toLowerCase().replace(/\p{M}+/gu, '').normalize('NFD').replace(/\p{M}+/gu, '').replace(/\s+/g, ' ');
let hits = [], hitAt = -1, searchTimer;
function runSearch() {
  const q = fold($('q').value.trim());
  hits = []; hitAt = -1; flash = null;
  let total = 0;
  if (scene && q) scene.spaces.forEach((s, si) => {
    s.texts.key ||= s.texts.s.map(fold);
    s.texts.key.forEach((k, i) => { if (k.includes(q)) { total++; if (hits.length < 300) hits.push([si, i]); } });
  });
  $('qinfo').textContent = !q ? say('Büyük/küçük harf ve Türkçe karakter farkı gözetilmez. Enter: sonraki.') : total > hits.length ? say('{0} sonuç (ilk {1} gösteriliyor)', nf(total, 0), hits.length) : total ? say('{0} sonuç', nf(total, 0)) : say('Sonuç yok.');
  $('qlist').replaceChildren(...hits.map(([si, i], n) => {
    const s = scene.spaces[si], t = s.texts.s[i].slice(0, 500), b = el('button', { textContent: t, title: t, onclick: () => goHit(n) });
    b.append(el('small', { textContent: `${s.name} · ${scene.layers[s.texts.layer[i]].name}` }));
    return el('li', {}, b);
  }));
  paint();
}
function goHit(n) {
  const [si, i] = hits[hitAt = n], b = scene.spaces[si].texts.box.subarray(i * 4, i * 4 + 4), h = Math.max(b[3] - b[1], (b[2] - b[0]) / 12), L = scene.layers[scene.spaces[si].texts.layer[i]];
  if (active !== si) activate(si);
  zoomBox([b[0] - h * 8, b[1] - h * 8, b[2] + h * 8, b[3] + h * 8]);
  flash = { index: si, box: b };
  if (L.off || L.frozen) toast(say('Bu yazı kapalı bir katmanda: {0}', L.name));
  paint();
}
$('q').oninput = () => { clearTimeout(searchTimer); searchTimer = setTimeout(() => { searchTimer = 0; runSearch(); }, 120); };
$('q').onkeydown = (e) => {
  if (e.key === 'Enter' && searchTimer) { clearTimeout(searchTimer); searchTimer = 0; runSearch(); }
  if (e.key === 'Enter' && hits.length) { e.preventDefault(); nextHit(e.shiftKey); } };

function panel(name) {
  const same = !$('panel').hidden && !$(`p-${name}`).hidden;
  $('panel').hidden = same;
  for (const p of ['layers', 'search']) {
    $(`p-${p}`).hidden = p !== name;
    act(p).setAttribute('aria-pressed', String(!same && p === name));
  }
  if (!same && name === 'search') $('q').focus({ preventScroll: true }); else glc.focus({ preventScroll: true });
}

// ---------- Çizim döngüsü ----------
function paint() { if (!dirty) { dirty = true; requestAnimationFrame(frame); } }
function frame() {
  dirty = false;
  if (!renderer || renderer.gl.isContextLost()) return;
  const v = views[active];
  renderer.draw(v ? active : -1, v ? { x: v.x, y: v.y, s: v.s * dpr } : null);
  overlay();
}
function overlay() {
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, over.width, over.height);
  if (!scene || !view()) return;
  const accent = getComputedStyle(document.documentElement).getPropertyValue('--accent');
  ctx.strokeStyle = ctx.fillStyle = accent; ctx.lineJoin = 'round';
  if (selected && (selected.index === active || selected.vp)) {
    const fr = frameFor(selected.vp), s = scene.spaces[selected.index], [a, b] = segRange(s, selected.ent), d = s.lines.data;
    ctx.save();
    if (selected.vp) clip(selected.vp);
    ctx.lineWidth = 2.5; ctx.beginPath();
    for (let q = a, j = a * 8; q < Math.min(b, a + 20000); q++, j += 8) { ctx.moveTo(...fr.out(d[j], d[j + 1])); ctx.lineTo(...fr.out(d[j + 4], d[j + 5])); }
    if (a === b) boxPath(fr, s.ents.box.subarray(selected.ent * 4, selected.ent * 4 + 4));
    ctx.stroke(); ctx.restore();
  }
  if (flash && flash.index === active) { ctx.lineWidth = 2; ctx.beginPath(); boxPath(frameFor(null), flash.box, 5); ctx.stroke(); }
  if (tool) {
    const fr = frameFor(lock ? lock.vp : hover && lastPos ? viewportAt(...lastPos) : null), all = hover ? [...pts, hover] : pts, P = all.map((p) => fr.out(p.x, p.y));
    if (pts.length) {
      ctx.lineWidth = 2; ctx.beginPath();
      P.forEach((p, i) => (i ? ctx.lineTo(...p) : ctx.moveTo(...p)));
      if (tool === 'area' && P.length > 2) { ctx.closePath(); ctx.globalAlpha = 0.18; ctx.fill(); ctx.globalAlpha = 1; }
      ctx.stroke();
      P.slice(0, pts.length).forEach(([x, y]) => { ctx.beginPath(); ctx.arc(x, y, 3.5, 0, 7); ctx.fill(); });
      if (tool === 'dist') for (let i = 1; i < P.length; i++) if (Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]) > 20) label(fmtLen(Math.hypot(all[i].x - all[i - 1].x, all[i].y - all[i - 1].y), fr.index), (P[i][0] + P[i - 1][0]) / 2, (P[i][1] + P[i - 1][1]) / 2);
      else if (P.length > 2) label(fmtArea(polyArea(all), fr.index), P.reduce((a, p) => a + p[0], 0) / P.length, P.reduce((a, p) => a + p[1], 0) / P.length);
    }
    if (hover?.kind) {
      const [x, y] = P.at(-1);
      ctx.lineWidth = 2; ctx.beginPath();
      if (hover.kind === 'uç') ctx.rect(x - 6, y - 6, 12, 12);
      else if (hover.kind === 'orta') { ctx.moveTo(x, y - 7); ctx.lineTo(x + 7, y + 5); ctx.lineTo(x - 7, y + 5); ctx.closePath(); }
      else if (hover.kind === 'merkez') ctx.arc(x, y, 7, 0, 7);
      else { ctx.moveTo(x - 5, y - 5); ctx.lineTo(x + 5, y + 5); ctx.moveTo(x + 5, y - 5); ctx.lineTo(x - 5, y + 5); }
      ctx.stroke();
    }
  }
}
function clip(vp) { const f = frameFor(null), o = scene.spaces[active].origin, a = f.out(vp.box[0] - o[0], vp.box[1] - o[1]), b = f.out(vp.box[2] - o[0], vp.box[3] - o[1]); ctx.beginPath(); ctx.rect(a[0], b[1], b[0] - a[0], a[1] - b[1]); ctx.clip(); }
function boxPath(fr, b, pad = 2) {
  const c = [[b[0], b[1]], [b[2], b[1]], [b[2], b[3]], [b[0], b[3]]].map((p) => fr.out(...p)), xs = c.map((p) => p[0]), ys = c.map((p) => p[1]), x = Math.min(...xs) - pad, y = Math.min(...ys) - pad;
  ctx.rect(x, y, Math.max(...xs) + pad - x, Math.max(...ys) + pad - y);
}
function label(text, x, y) {
  ctx.font = '600 13px "Segoe UI", system-ui, sans-serif';
  const w = ctx.measureText(text).width + 12, css = getComputedStyle(document.documentElement);
  ctx.save(); ctx.fillStyle = css.getPropertyValue('--panel'); ctx.lineWidth = 1;
  ctx.beginPath(); ctx.roundRect(x - w / 2, y - 11, w, 22, 5); ctx.fill(); ctx.stroke();
  ctx.fillStyle = css.getPropertyValue('--text'); ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(text, x, y + 0.5);
  ctx.restore();
}

// ---------- Biçimleme ----------
const nf = (n, d) => n.toLocaleString(locale(), { minimumFractionDigits: d === 1 ? 1 : 0, maximumFractionDigits: d });
const fmt = (n) => nf(n, n >= 1000 ? 2 : n >= 1 ? 3 : 5);
const size = (b) => (b < 1048576 ? `${nf(b / 1024, 0)} KB` : `${nf(b / 1048576, 1)} MB`);
/** Kâğıt uzayındaki ölçüler her zaman mm kabul edilir; modeldekiler seçili birimdedir. */
const unitOf = (index) => UNITS[index !== null && scene && !scene.spaces[index].model ? 4 : unit];
function fmtLen(n, index) { const [u, k] = unitOf(index); return `${fmt(n)} ${say(u)}` + (k && k !== 1 ? ` (${fmt(n * k)} m)` : ''); }
function fmtArea(n, index) { const [u, k] = unitOf(index); return `${fmt(n)} ${say(u)}²` + (k && k !== 1 ? ` (${fmt(n * k * k)} m²)` : ''); }

let toastTimer, toastText = null;
/** text bir işlevse, dil değişince yeniden çağrılır. */
function toast(text, err = false) {
  const t = $('toast');
  toastText = typeof text === 'function' ? text : null;
  t.firstElementChild.textContent = toastText ? toastText() : text; t.classList.toggle('err', err); t.hidden = false;
  clearTimeout(toastTimer);
  if (!err) toastTimer = setTimeout(() => { t.hidden = true; }, 12000);
}
$('toast').lastElementChild.onclick = () => { $('toast').hidden = true; };

// ---------- Dışa aktarma ----------
/** Görünümü yüksek çözünürlükte çizer; ekran boyutu hemen geri alınır. */
function snapshot(forPrint, take) {
  const W = glc.width, H = glc.height, k = Math.min(4, renderer.gl.getParameter(renderer.gl.MAX_RENDERBUFFER_SIZE) / Math.max(W, H), 6000 / Math.max(W, H)), v = view(), old = renderer.theme;
  if (forPrint && old === 0) renderer.theme = 1;
  glc.width = Math.round(W * k); glc.height = Math.round(H * k);
  renderer.draw(active, { x: v.x, y: v.y, s: v.s * dpr * k }, Math.max(glc.width, glc.height) > 3000); // yüksek çözünürlükte 1 piksellik çizgi kâğıtta görünmez
  take(glc);
  renderer.theme = old; glc.width = W; glc.height = H; frame();
}
const pngBlob = (forPrint) => new Promise((done) => snapshot(forPrint, (c) => c.toBlob(done, 'image/png')));
// Tarayıcı menüsünden yazdırma: baskı düzeni beklemediği için çizim eşzamanlı kopyalanır.
window.addEventListener('beforeprint', () => {
  if (!scene || !view() || $('printbox').childElementCount) return;
  snapshot(true, (c) => {
    const n = el('canvas', { width: c.width, height: c.height });
    n.getContext('2d').drawImage(c, 0, 0);
    $('printbox').replaceChildren(n); $('printbox').className = c.width > c.height ? 'wide' : '';
  });
  window.addEventListener('afterprint', () => $('printbox').replaceChildren(), { once: true });
});
async function savePng() {
  const blob = await pngBlob(false);
  if (!blob) { toast(say('Görüntü oluşturulamadı.'), true); return; }
  const url = URL.createObjectURL(blob);
  el('a', { href: url, download: $('fname').textContent.replace(/\.\w+$/, '') + ` - ${scene.spaces[active].name}.png` }).click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
async function print() {
  const blob = await pngBlob(true);
  if (!blob) { toast(say('Görüntü oluşturulamadı.'), true); return; }
  const img = el('img', { src: URL.createObjectURL(blob), alt: '' });
  await img.decode();
  $('printbox').replaceChildren(img); $('printbox').className = img.naturalWidth > img.naturalHeight ? 'wide' : '';
  window.addEventListener('afterprint', () => { URL.revokeObjectURL(img.src); $('printbox').replaceChildren(); }, { once: true });
  window.print();
}

function setTheme(t) {
  theme = t; document.documentElement.dataset.theme = String(t);
  document.querySelector('meta[name="theme-color"]').content = t ? '#f3f4f6' : '#242a32';
  if (renderer) renderer.theme = t;
  try { localStorage.setItem('euclid.zemin', String(t)); } catch { /* önemsiz */ }
  paint();
}

// ---------- Dil ----------
/** Sayfadaki sabit metinler: [düğüm, nitelik, Türkçesi] */
const STATIC = [];
for (const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); walk.nextNode();) {
  const n = walk.currentNode;
  if (n.parentNode.tagName !== 'SCRIPT' && EN[n.data.trim()]) STATIC.push([n, '', n.data]);
}
for (const name of ['title', 'aria-label', 'placeholder']) for (const n of document.querySelectorAll(`[${name}]`)) if (EN[n.getAttribute(name)]) STATIC.push([n, name, n.getAttribute(name)]);

const offline = !!embedded && !/^https?:$/.test(location.protocol); // file: veya Android'de content:
function applyLang(l) {
  setLang(l); document.documentElement.lang = l;
  for (const [n, name, raw] of STATIC) {
    const text = raw.replace(raw.trim(), (s) => say(s));
    if (name) n.setAttribute(name, text); else n.data = text;
  }
  Object.assign($('lang'), l === 'tr' ? { lang: 'en', textContent: 'English', title: 'Switch to English' } : { lang: 'tr', textContent: 'Türkçe', title: "Türkçe'ye geç" });
  if (offline) $('offinfo').textContent = say('İnternetsiz sürüm: Euclid {0}. Bu dosyayı istediğiniz bilgisayara veya USB belleğe kopyalayabilirsiniz.', `${__VERSION__} ${__SERIES__}`);
  if (!$('busy').hidden) $('busytext').textContent = say('Açılıyor…');
  if (!scene) return;
  fileInfo(); hint();
  if (selected) select(selected);
  const filter = $('lfilter').value, at = hitAt, box = flash;
  buildLayers(); $('lfilter').value = filter; $('lfilter').oninput();
  runSearch(); if (at < hits.length) { hitAt = at; flash = box; }
  if (lastPos) coords(lastPos);
  if (toastText) $('toast').firstElementChild.textContent = toastText();
}
$('lang').onclick = () => {
  const l = getLang() === 'tr' ? 'en' : 'tr';
  try { localStorage.setItem('euclid.dil', l); } catch { /* önemsiz */ }
  applyLang(l);
  if (scene) glc.focus({ preventScroll: true }); // Enter düğmeye değil, süren ölçüye gitsin
};

// ---------- Girdiler ----------
const ACTIONS = {
  fit: () => { const all = fitAll; fit(all); fitAll = !all; }, dist: () => setTool('dist'), area: () => setTool('area'), search: () => panel('search'), layers: () => panel('layers'),
  theme: () => setTheme((theme + 1) % BACKGROUND.length), png: savePng, print,
};
for (const b of document.querySelectorAll('[data-act]')) b.onclick = () => ACTIONS[b.dataset.act]();
if (matchMedia('(pointer: coarse)').matches) $('file').removeAttribute('accept'); // telefonlar .dwg türünü tanımayıp dosyayı seçtirmeyebilir
$('open').onclick = $('open2').onclick = () => $('file').click();
$('file').onchange = (e) => { openFile(e.target.files[0]); e.target.value = ''; };
$('cancel').onclick = () => { openId++; stopWorker(); $('busy').hidden = true; $('empty').hidden = !!scene; };
$('unit').onchange = (e) => { unit = +e.target.value; if (selected) select(selected); hint(); paint(); };

const pointers = new Map();
let down = null, lastPos = null;
const pos = (e) => { const r = glc.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
glc.onpointerdown = (e) => {
  glc.focus({ preventScroll: true });
  if (!view() || e.button === 2) return;
  if (e.button === 1) e.preventDefault();
  glc.setPointerCapture(e.pointerId);
  pointers.set(e.pointerId, pos(e));
  down = pointers.size === 1 ? { at: pos(e), moved: false, button: e.button } : null;
};
glc.onpointermove = (e) => {
  if (!view()) return;
  const p = lastPos = pos(e), old = pointers.get(e.pointerId);
  if (old) {
    if (pointers.size === 2) {
      const other = [...pointers].find(([id]) => id !== e.pointerId)[1], d0 = Math.hypot(old[0] - other[0], old[1] - other[1]), d1 = Math.hypot(p[0] - other[0], p[1] - other[1]);
      if (d0 > 5 && d1 > 5) zoomAt((p[0] + other[0]) / 2, (p[1] + other[1]) / 2, d1 / d0);
      pan((p[0] - old[0]) / 2, (p[1] - old[1]) / 2);
    } else if (down) {
      if (!down.moved && Math.hypot(p[0] - down.at[0], p[1] - down.at[1]) > (e.pointerType === 'mouse' ? 4 : 9)) { down.moved = true; glc.classList.add('drag'); pan(p[0] - down.at[0], p[1] - down.at[1]); }
      else if (down.moved) pan(p[0] - old[0], p[1] - old[1]);
    }
    pointers.set(e.pointerId, p);
  }
  if (tool && e.pointerType !== 'touch' && !(down && down.moved)) measureMove(...p, e.shiftKey);
  coords(p);
};
glc.onpointerup = glc.onpointercancel = (e) => {
  pointers.delete(e.pointerId); glc.classList.remove('drag');
  if (e.type === 'pointerup' && down && !down.moved && down.button === 0) {
      if (!tool) pick(...pos(e));
      else { measureClick(...pos(e), e.shiftKey); if (e.pointerType === 'touch') { hover = null; hint(); paint(); } }
    }
  down = null;
};
function pan(dx, dy) { keepView(); const v = view(); v.x -= dx / v.s; v.y += dy / v.s; fitAll = false; paint(); }
function coords(p) {
  const fr = frameFor(tool && lock ? lock.vp : viewportAt(...p)), s = scene.spaces[fr.index], [x, y] = tool && hover ? [hover.x, hover.y] : fr.in(...p), f = (n) => n.toLocaleString(locale(), { minimumFractionDigits: 3, maximumFractionDigits: 3 });
  $('coord').textContent = `X ${f(x + s.origin[0])}   Y ${f(y + s.origin[1])}`;
}
glc.addEventListener('wheel', (e) => {
  e.preventDefault();
  const d = e.deltaY * (e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 400 : 1);
  zoomAt(...pos(e), Math.exp(-Math.max(-300, Math.min(300, d)) * (e.ctrlKey ? 0.01 : 0.0018)));
}, { passive: false });
glc.ondblclick = () => { if (!tool && view()) fit(false); };
glc.oncontextmenu = (e) => e.preventDefault();

const nextHit = (back) => goHit((hitAt + (back ? hits.length - 1 : 1) + (hitAt < 0 && back ? 1 : 0)) % hits.length);
const turnTab = (d) => { const n = scene.spaces.length; if (n > 1) activate((active + d + n) % n); };
const showKeys = () => $('keys').showModal();
$('keysbtn').onclick = showKeys;
$('keys').onclick = (e) => { if (e.target === $('keys')) $('keys').close(); }; // pencerenin dışına tıklayınca
// Ctrl+C: seçili yazı yoksa ölçü sonucu ya da seçili nesnenin bilgisi kopyalanır.
document.addEventListener('copy', (e) => {
  const text = tool && pts.length > 1 ? result : copyInfo;
  if (!text || /INPUT|SELECT/.test(e.target.tagName) || String(getSelection())) return;
  e.preventDefault(); e.clipboardData.setData('text/plain', text);
  toast(say('Panoya kopyalandı.'));
});
window.addEventListener('keydown', (e) => {
  const k = e.key.toLowerCase(), ctrl = e.ctrlKey || e.metaKey, typing = /INPUT|SELECT/.test(e.target.tagName) && e.target.type !== 'checkbox';
  if ($('keys').open) return;
  if (k === 'f1' || (k === '?' && !typing && !ctrl)) { e.preventDefault(); showKeys(); return; }
  if (ctrl) {
    if (e.altKey || (e.shiftKey && k !== 'z')) return;
    const map = {
      o: () => $('file').click(),
      ...(scene && {
        f: () => { if ($('panel').hidden || $('p-search').hidden) panel('search'); else $('q').focus(); $('q').select(); },
        p: print, s: savePng,
        ...(!typing && { z: () => (e.shiftKey ? travel(future, past) : travel(past, future)), y: () => travel(future, past) }),
      }),
    };
    if (Object.hasOwn(map, k)) { e.preventDefault(); map[k](); }
    return;
  }
  if (k === 'f3' && hits.length) { e.preventDefault(); nextHit(e.shiftKey); return; }
  if (e.key === 'Escape') {
    if (tool && pts.length) clearMeasure(); else if (tool) setTool(null); else if (selected) select(null); else if (!$('panel').hidden) panel($('p-layers').hidden ? 'search' : 'layers');
    return;
  }
  if (typing || e.altKey || !scene) return;
  if (tool && e.key === 'Backspace') { e.preventDefault(); dropPoint(); return; }
  const c = [glc.clientWidth / 2, glc.clientHeight / 2], step = e.shiftKey ? 320 : 80, onCanvas = e.target === glc || e.target === document.body;
  const map = {
    f: ACTIONS.fit, z: () => (e.shiftKey ? stepView(ahead, trail) : stepView(trail, ahead)),
    ...(selected && { h: hideSelected, y: () => isolate(selectedLayer()) }), t: () => document.querySelector('[data-all="1"]').click(),
    ...(onCanvas && { enter: endMeasure, home: () => fit(false), pageup: () => turnTab(-1), pagedown: () => turnTab(1) }),
    m: ACTIONS.dist, a: ACTIONS.area, l: ACTIONS.layers, b: ACTIONS.theme, '+': () => zoomAt(...c, 1.4), '=': () => zoomAt(...c, 1.4), '-': () => zoomAt(...c, 1 / 1.4),
    arrowleft: () => pan(step, 0), arrowright: () => pan(-step, 0), arrowup: () => pan(0, step), arrowdown: () => pan(0, -step),
  };
  if (Object.hasOwn(map, k) && !(k.startsWith('arrow') && !onCanvas)) { e.preventDefault(); map[k](); }
});

let drags = 0;
const hasFile = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
window.addEventListener('dragenter', (e) => { if (hasFile(e)) { e.preventDefault(); drags++; $('drop').hidden = false; } });
window.addEventListener('dragleave', (e) => { if (hasFile(e) && --drags <= 0) { drags = 0; $('drop').hidden = true; } });
window.addEventListener('dragover', (e) => { if (hasFile(e)) e.preventDefault(); });
window.addEventListener('drop', (e) => { if (hasFile(e)) { e.preventDefault(); drags = 0; $('drop').hidden = true; openFile(e.dataTransfer.files[0]); } });

// ---------- Başlangıç ----------
function resize() {
  const W = stage.clientWidth, H = stage.clientHeight;
  dpr = Math.min(3, window.devicePixelRatio || 1);
  for (const c of [glc, over]) { c.width = Math.max(1, Math.round(W * dpr)); c.height = Math.max(1, Math.round(H * dpr)); }
  dirty = false; frame();
}
{
  let saved = null;
  try { saved = localStorage.getItem('euclid.dil'); } catch { /* depolama kapalı olabilir */ }
  applyLang(pickLang(saved, navigator.languages));
}
setTheme(theme);
try {
  renderer = new Renderer(glc);
  renderer.theme = theme;
  let lost = -Infinity;
  glc.addEventListener('webglcontextlost', (e) => { // bir dakika içinde ikinci kez: aynı çizimi yükleyip kartı yeniden düşürme
    if (performance.now() - lost > 60000) e.preventDefault();
    else toast(say('Ekran kartı bu çizimi kaldıramadı. Sayfayı yenileyip başka bir dosya deneyin.'), true);
    lost = performance.now();
  });
  glc.addEventListener('webglcontextrestored', () => { renderer.gpu = []; renderer.textures = []; renderer.init(); if (scene) renderer.load(scene); paint(); });
  resize(); new ResizeObserver(resize).observe(stage);
  (function watchDpr() { matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`).addEventListener('change', () => { resize(); watchDpr(); }, { once: true }); })();
  workerReady.then(() => { if (!worker && !warm) warm = spawn(); }, () => { /* dosya açılırken bildirilir */ });
} catch (err) { console.error(err); renderer = null; toast(err.message, true); $('open').disabled = $('open2').disabled = true; }

// Kurulu uygulamada .dwg/.dxf dosyasına çift tıklanınca
window.launchQueue?.setConsumer(async ({ files }) => { if (files?.length) openFile(await files[0].getFile()); });

// ---------- İnternetsiz kullanım ----------
$('dl').hidden = offline;
if (!embedded && 'serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('sw.js').catch(() => { /* çevrimdışı kullanım olmaz, uygulama çalışır */ });
  // Eski adresler (ozalit, hizli-dwg) kapandı: tarayıcıda kalan eski sürüm orada açılmayı sürdürmesin.
  navigator.serviceWorker.getRegistrations().then((all) => { for (const r of all) if (/\/(ozalit|hizli-dwg)\/$/.test(r.scope)) r.unregister(); }, () => {});
}
let installer = null; // yalnız Chrome ve Edge bu olayı gönderir; diğerlerinde düğme görünmez
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installer = e; $('install').hidden = false; });
window.addEventListener('appinstalled', () => { installer = null; $('install').hidden = true; });
$('install').onclick = () => { installer?.prompt(); installer = null; $('install').hidden = true; }; // olay bir kez kullanılabilir

window.euclid = { openFile, version: __VERSION__, get state() { return { renderer, scene, view: view(), active }; } }; // geliştirici konsolu ve testler için
