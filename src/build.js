// "db" -> GPU'ya hazır düz tamponlar. Bütün bloklar açılır, eğriler parçalanır.
import earcut, { deviation } from 'earcut';
import { say } from './i18n.js';
import { key } from './key.js';
import { GlyphAtlas, fontFromFile, layoutMText, parseMText, parseText } from './text.js';

const TAU = Math.PI * 2;
const MAX_SEGMENTS = 9_000_000, MAX_DEPTH = 24, CHUNK = 16384;
const MAX_WORK = 12_000_000, MAX_LAYERS = 8192, MAX_LAYOUTS = 500, MAX_VIEWPORTS = 2000, MAX_INFINITE = 50_000, MAX_COVER = 500, MAX_TEXT = 1_000_000; // bozuk ya da kötü niyetli dosyalar için
const FG = 1 << 24; // "ön plan" rengi (ACI 7): koyu zeminde beyaz, açık zeminde siyah

/** AutoCAD renk dizini -> 0xRRGGBB */
export const ACI = (() => {
  const p = new Uint32Array(256), base = [0, 0xff0000, 0xffff00, 0x00ff00, 0x00ffff, 0x0000ff, 0xff00ff, 0xffffff, 0x808080, 0xc0c0c0];
  base.forEach((c, i) => { p[i] = c; });
  const lev = [255, 165, 127, 76, 38];
  for (let i = 10; i < 250; i++) {
    const hue = Math.floor(i / 10 - 1) * 15 / 60, v = lev[(i % 10) >> 1], lo = i & 1 ? v / 2 : 0;
    const x = 1 - Math.abs((hue % 2) - 1), s = Math.floor(hue);
    const rgb = [[1, x, 0], [x, 1, 0], [0, 1, x], [0, x, 1], [x, 0, 1], [1, 0, x]][s].map((k) => Math.floor(lo + (v - lo) * k));
    p[i] = (rgb[0] << 16) | (rgb[1] << 8) | rgb[2];
  }
  [51, 91, 132, 173, 214, 255].forEach((g, i) => { p[250 + i] = g * 0x010101; });
  return p;
})();
const aci = (i) => (i === 7 || i < 1 || i > 255 ? FG | 0xffffff : ACI[i]);

const ID = [1, 0, 0, 1, 0, 0];
/** a∘b: önce b, sonra a */
export const mul = (a, b) => [
  a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1],
  a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3],
  a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5],
];

/** Nesne koordinat sisteminin (OCS) üstten görünüşteki 2B dönüşümü; gerekmiyorsa null. */
export function ocs(n, z = 0) {
  if (!n || (Math.abs(n.x) < 1e-9 && Math.abs(n.y) < 1e-9 && n.z >= 0)) return null;
  const len = Math.hypot(n.x, n.y, n.z) || 1, N = [n.x / len, n.y / len, n.z / len];
  let ax = Math.abs(N[0]) < 1 / 64 && Math.abs(N[1]) < 1 / 64 ? [N[2], 0, -N[0]] : [-N[1], N[0], 0];
  const l = Math.hypot(...ax) || 1;
  ax = ax.map((v) => v / l);
  return [ax[0], ax[1], N[1] * ax[2] - N[2] * ax[1], N[2] * ax[0] - N[0] * ax[2], N[0] * z, N[1] * z];
}

class Buf {
  constructor(words) { this.words = words; this.n = 0; this.alloc(4096); }
  alloc(cap) {
    const old = this.f32;
    const ab = new ArrayBuffer(cap * this.words * 4);
    this.cap = cap; this.f32 = new Float32Array(ab); this.u32 = new Uint32Array(ab); this.u16 = new Uint16Array(ab);
    if (old) this.f32.set(old);
  }
  need(k) { if (this.n + k > this.cap) this.alloc(Math.max(this.cap * 2, this.n + k)); }
}

/** Görünüm dışını hızlı elemek için ardışık parçaların sınır kutuları. */
class Chunks {
  constructor(size) { this.size = size; this.a = []; this.start = 0; this.reset(); }
  reset() { this.x0 = this.y0 = Infinity; this.x1 = this.y1 = -Infinity; }
  add(x, y) {
    if (x < this.x0) this.x0 = x; if (x > this.x1) this.x1 = x;
    if (y < this.y0) this.y0 = y; if (y > this.y1) this.y1 = y;
  }
  tick(n) { if (n - this.start >= this.size) this.flush(n); }
  /** n'den sonrasını at (flush'tan sonra çağrılır) */
  cut(n) {
    const a = this.a;
    while (a.length && a[a.length - 6] >= n) a.length -= 6;
    if (a.length) a[a.length - 5] = Math.min(a[a.length - 5], n - a[a.length - 6]);
  }
  flush(n) {
    if (n > this.start) this.a.push(this.start, n - this.start, this.x0, this.y0, this.x1, this.y1);
    this.start = n; this.reset();
  }
}

class Space {
  constructor(name, origin) {
    this.name = name; this.origin = origin;
    this.lines = new Buf(4); // x, y, u, stil|bayrak
    this.fills = new Buf(3); // x, y, stil
    this.glyphs = new Buf(9); // köşe(2) x-ekseni(2) y-ekseni(2) atlas(4×u16) stil
    this.cl = new Chunks(CHUNK * 2); this.cf = new Chunks(CHUNK * 3); this.cg = new Chunks(4096);
    this.ents = { type: [], layer: [], seg: [], box: [], len: [], area: [], label: [], text: [] };
    this.texts = { s: [], box: [], layer: [] };
    this.centers = [];
    this.viewports = [];
    this.eb = [Infinity, Infinity, -Infinity, -Infinity];
  }
  grow(x, y) {
    const b = this.eb;
    if (x < b[0]) b[0] = x; if (y < b[1]) b[1] = y; if (x > b[2]) b[2] = x; if (y > b[3]) b[3] = y;
  }
  /** Dünya koordinatlarında bir parça. snap: 1 = başı gerçek köşe, 2 = sonu gerçek köşe */
  seg(x1, y1, x2, y2, u1, u2, style, snap) {
    const L = this.lines; L.need(2);
    const [ox, oy] = this.origin, { f32, u32 } = L;
    x1 -= ox; y1 -= oy; x2 -= ox; y2 -= oy;
    if (!(x1 - x1 === 0 && y1 - y1 === 0 && x2 - x2 === 0 && y2 - y2 === 0)) return; // NaN / sonsuz
    let i = L.n * 4;
    f32[i] = x1; f32[i + 1] = y1; f32[i + 2] = u1; u32[i + 3] = style | (snap & 1 ? 0x80000000 : 0);
    i += 4;
    f32[i] = x2; f32[i + 1] = y2; f32[i + 2] = u2; u32[i + 3] = style | (snap & 2 ? 0x80000000 : 0);
    L.n += 2;
    this.cl.add(x1, y1); this.cl.add(x2, y2); this.grow(x1, y1); this.grow(x2, y2);
    this.cl.tick(L.n);
  }
  tri(ax, ay, bx, by, cx, cy, style) {
    const F = this.fills; F.need(3);
    const [ox, oy] = this.origin, p = [ax - ox, ay - oy, bx - ox, by - oy, cx - ox, cy - oy];
    if (!p.every(Number.isFinite)) return;
    for (let k = 0, i = F.n * 3; k < 6; k += 2, i += 3) {
      F.f32[i] = p[k]; F.f32[i + 1] = p[k + 1]; F.u32[i + 2] = style;
      this.cf.add(p[k], p[k + 1]); this.grow(p[k], p[k + 1]);
    }
    F.n += 3;
    this.cf.tick(F.n);
  }
  glyph(g, m, x, y, h, w, q, style) {
    const G = this.glyphs; G.need(1);
    const tq = Math.tan(q), lx = x + (g.l * w + g.b * tq) * h, ly = y + g.b * h;
    const px = m[0] * lx + m[2] * ly + m[4] - this.origin[0], py = m[1] * lx + m[3] * ly + m[5] - this.origin[1];
    const ux = g.w * h * w, vx = g.h * h * tq, vy = g.h * h, i = G.n * 9;
    if (!Number.isFinite(px + py + ux + vy)) return;
    const v = [px, py, m[0] * ux, m[1] * ux, m[0] * vx + m[2] * vy, m[1] * vx + m[3] * vy];
    G.f32.set(v, i);
    const k = (i + 6) * 2;
    G.u16[k] = g.x; G.u16[k + 1] = g.y; G.u16[k + 2] = g.pw; G.u16[k + 3] = g.ph;
    G.u32[i + 8] = style;
    G.n++;
    this.cg.add(px, py); this.cg.add(px + v[2] + v[4], py + v[3] + v[5]); this.cg.add(px + v[2], py + v[3]); this.cg.add(px + v[4], py + v[5]);
    this.cg.tick(G.n);
  }
}

export function buildScene(db, progress = () => {}) {
  const atlas = new GlyphAtlas();
  const layerIdx = new Map(), layers = [];
  let truncated = db.layouts.length > MAX_LAYOUTS;
  const addLayer = (l) => { if (layers.length >= MAX_LAYERS) { truncated = true; return 0; } layerIdx.set(key(l.name), layers.length); layers.push(l); return layers.length - 1; };
  const zero = db.layers.find((l) => key(l.name) === '0'); // en başta: sınırı aşan katmanların nesneleri buraya düşer
  for (const l of zero ? [zero, ...db.layers] : db.layers) if (!layerIdx.has(key(l.name))) addLayer({ name: l.name, handle: l.handle, color: l.rgb ?? aci(l.colorIndex), lt: l.lineType, off: !!l.off, frozen: !!l.frozen, count: 0 });
  const layerOf = (name = '0') => layerIdx.get(key(name)) ?? addLayer({ name, handle: '', color: FG | 0xffffff, lt: '', off: false, frozen: false, count: 0 });
  layerOf('0');

  // Çizgi tipleri: 0 = düz. Her satır: [toplam, adet, uzunluklar…]
  const ltypes = [[0, 0]], ltIdx = new Map();
  for (const [name, pat] of db.ltypes) {
    const p = pat.slice(0, 14), total = p.reduce((a, d) => a + Math.abs(d), 0);
    if (total > 0 && p.some((d) => d < 0)) { ltIdx.set(name, ltypes.length); ltypes.push([total, p.length, ...p]); }
  }
  const ltscale = db.header.LTSCALE > 0 ? db.header.LTSCALE : 1;

  // Stil tablosu: köşe başına tek tamsayı, ayrıntılar dokuda.
  const styles = [], styleIdx = new Map();
  const styleOf = (color, alpha, layer, gate, lt) => {
    const key = `${color},${alpha},${layer},${gate},${lt}`;
    let i = styleIdx.get(key);
    if (i === undefined) {
      i = styles.length / 4; styleIdx.set(key, i);
      styles.push(((color & 0xffffff) | (alpha << 24)) >>> 0, layer, gate, lt | (color & FG ? 0x10000 : 0));
    }
    return i;
  };

  const typeNames = [], typeIdx = new Map();
  const typeOf = (t) => { let i = typeIdx.get(t); if (i === undefined) { typeIdx.set(t, i = typeNames.length); typeNames.push(t); } return i; };

  const skipped = Object.assign(Object.create(null), db.skipped), missingXrefs = new Set();
  let S, bigR = Infinity, totalSeg = 0, work = 0, viewports = 0, infinite = 0;
  /** Her nesne ve blok yerleşiminde sorulur: iç içe bloklar hiç çizgi üretmeden de sonsuza dek çoğalabilir.
   *  Uzun yazı ve çok köşeli nesneler work sayacını ayrıca artırır. */
  const full = () => ++work > MAX_WORK || totalSeg + S.lines.n / 2 + S.fills.n / 3 + S.glyphs.n > MAX_SEGMENTS;
  const skip = (t) => { skipped[t] = (skipped[t] || 0) + 1; };

  // ---------- temel çizim ----------
  /** pts: [x0,y0,x1,y1…]; corners: null = hepsi köşe, ya da köşe olan nokta sıralarının kümesi */
  function poly(pts, closed, M, st, corners) {
    const n = pts.length / 2, k = 1 / st.lts, [a, b, c, d, e, f] = M;
    if (n < 2) return;
    let u = 0, px = pts[0], py = pts[1], wx = a * px + c * py + e, wy = b * px + d * py + f;
    for (let i = 1; i < (closed ? n + 1 : n); i++) {
      const j = i % n, x = pts[j * 2], y = pts[j * 2 + 1], u2 = st.lt ? u + Math.hypot(x - px, y - py) * k : 0;
      const X = a * x + c * y + e, Y = b * x + d * y + f;
      S.seg(wx, wy, X, Y, u, u2, st.id, corners ? (corners.has(i - 1) ? 1 : 0) | (corners.has(j) ? 2 : 0) : 3);
      px = x; py = y; wx = X; wy = Y; u = u2;
    }
  }
  const NONE = new Set();

  function arcSteps(r, sweep, M) {
    const R = r * Math.sqrt(Math.abs(M[0] * M[3] - M[1] * M[2]));
    const full = R > bigR ? 256 : R > bigR / 20 ? 96 : R > bigR / 2000 ? 48 : 32;
    return Math.max(2, Math.ceil(full * Math.min(1, Math.abs(sweep) / TAU)));
  }
  /** Eksenleri (ux,uy) ve (vx,vy) olan elips yayı */
  function arcPts(out, cx, cy, ux, uy, vx, vy, a0, sweep, steps, skipFirst) {
    for (let i = skipFirst ? 1 : 0; i <= steps; i++) {
      const t = a0 + sweep * i / steps, c = Math.cos(t), s = Math.sin(t);
      out.push(cx + ux * c + vx * s, cy + uy * c + vy * s);
    }
  }
  /** p1→p2 arası şişkinlik (bulge) yayı; p1 zaten eklenmiştir. */
  function bulgePts(out, x1, y1, x2, y2, bulge, M) {
    const dx = x2 - x1, dy = y2 - y1, d = Math.hypot(dx, dy);
    if (!bulge || Math.abs(bulge) < 1e-6 || d === 0) { out.push(x2, y2); return; }
    const h = (1 - bulge * bulge) / (4 * bulge), cx = (x1 + x2) / 2 - dy * h, cy = (y1 + y2) / 2 + dx * h;
    const r = Math.hypot(x1 - cx, y1 - cy), sweep = 4 * Math.atan(bulge), n = out.length > 1e6 ? 2 : arcSteps(r, sweep, M); // tek nesnede yüz binlerce yay: kabalaştır
    arcPts(out, cx, cy, r, 0, 0, r, Math.atan2(y1 - cy, x1 - cx), sweep, n, true);
    out[out.length - 2] = x2; out[out.length - 1] = y2;
  }

  function wide(pts, hw, closed, M, st) { // hw: her parça için [baş, son] yarı genişlik
    const n = pts.length / 2, m = closed ? n : n - 1, nx = [], ny = [];
    for (let i = 0; i < m; i++) {
      const j = (i + 1) % n, dx = pts[j * 2] - pts[i * 2], dy = pts[j * 2 + 1] - pts[i * 2 + 1], l = Math.hypot(dx, dy) || 1;
      nx.push(-dy / l); ny.push(dx / l);
    }
    const off = (i, o, h) => { // i parçasının normali, o komşu parça
      if (o < 0 || o >= m) return [nx[i] * h, ny[i] * h];
      const k = 1 + nx[i] * nx[o] + ny[i] * ny[o];
      return k > 0.35 ? [(nx[i] + nx[o]) * h / k, (ny[i] + ny[o]) * h / k] : [nx[i] * h, ny[i] * h];
    };
    const T = (x, y) => [M[0] * x + M[2] * y + M[4], M[1] * x + M[3] * y + M[5]];
    for (let i = 0; i < m; i++) {
      const [h1, h2] = hw[i];
      if (!h1 && !h2) continue;
      const j = (i + 1) % n, x1 = pts[i * 2], y1 = pts[i * 2 + 1], x2 = pts[j * 2], y2 = pts[j * 2 + 1];
      const p = off(i, closed ? (i + m - 1) % m : i - 1, h1), q = off(i, closed ? (i + 1) % m : i + 1, h2);
      const A = T(x1 + p[0], y1 + p[1]), B = T(x1 - p[0], y1 - p[1]), C = T(x2 - q[0], y2 - q[1]), D = T(x2 + q[0], y2 + q[1]);
      S.tri(...A, ...B, ...C, st.id); S.tri(...A, ...C, ...D, st.id);
    }
  }

  function polyline(e, M, st, constantWidth) {
    const vs = e.vertices, n = vs.length;
    if (!n) return;
    const pts = [vs[0].x, vs[0].y], hw = [], corners = new Set([0]);
    let anyWide = false, len = 0, area = 0;
    const m = e.closed ? n : n - 1;
    for (let i = 0; i < m; i++) {
      const p = vs[i], q = vs[(i + 1) % n], k0 = pts.length / 2;
      bulgePts(pts, p.x, p.y, q.x, q.y, p.bulge, M);
      const cnt = pts.length / 2 - k0;
      const w1 = (p.startWidth ?? constantWidth ?? 0) || (p.endWidth ? 0 : constantWidth || 0), w2 = (p.endWidth ?? constantWidth ?? 0) || (p.startWidth ? 0 : constantWidth || 0);
      if (w1 || w2) anyWide = true;
      for (let j = 0; j < cnt; j++) hw.push([(w1 + (w2 - w1) * j / cnt) / 2, (w1 + (w2 - w1) * (j + 1) / cnt) / 2]);
      corners.add(pts.length / 2 - 1);
    }
    if (e.closed && n > 1) { corners.add(0); pts.length -= 2; }
    if (anyWide) wide(pts, hw, e.closed, M, st);
    poly(pts, e.closed, M, st, corners);
    for (let i = 0, c = pts.length / 2; i < c; i++) {
      const j = (i + 1) % c, x1 = pts[i * 2], y1 = pts[i * 2 + 1], x2 = pts[j * 2], y2 = pts[j * 2 + 1];
      if (i < c - 1 || e.closed) len += Math.hypot(x2 - x1, y2 - y1);
      area += x1 * y2 - x2 * y1;
    }
    return { len, area: e.closed ? Math.abs(area / 2) : NaN };
  }

  const pathLen = (p, closed) => {
    let len = closed ? Math.hypot(p[0] - p.at(-2), p[1] - p.at(-1)) : 0;
    for (let i = 2; i < p.length; i += 2) len += Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1]);
    return len;
  };

  function splinePts(e) {
    const P = e.controlPoints || [], out = [], closed = (e.flag & 1) === 1;
    const p = Math.max(1, e.degree || 3), U = e.knots || [];
    if (p <= 25 && P.length > p && U.length >= P.length + p + 1) { // 25: AutoCAD'in üst sınırı
      const W = e.weights?.length === P.length ? e.weights : null, n = P.length;
      const per = Math.max(4, Math.min(16, Math.ceil(400 / n)));
      const at = (u, k) => {
        const d = [];
        for (let j = 0; j <= p; j++) { const c = P[k - p + j], w = W ? W[k - p + j] : c.weight || c.w || 1; d.push([c.x * w, c.y * w, w]); }
        for (let r = 1; r <= p; r++) for (let j = p; j >= r; j--) {
          const i = k - p + j, den = U[i + p - r + 1] - U[i], a = den ? (u - U[i]) / den : 0;
          for (let q = 0; q < 3; q++) d[j][q] = d[j - 1][q] * (1 - a) + d[j][q] * a;
        }
        out.push(d[p][0] / d[p][2], d[p][1] / d[p][2]);
      };
      let last = p;
      for (let k = p; k < n; k++) {
        if (U[k + 1] - U[k] < 1e-12) continue;
        for (let i = 0; i < per; i++) at(U[k] + (U[k + 1] - U[k]) * i / per, k);
        last = k;
      }
      at(U[n], last);
      return out;
    }
    const F = e.fitPoints?.length ? e.fitPoints : e.fitDatum?.length ? e.fitDatum : P, n = F.length;
    if (n < 3) { for (const q of F) out.push(q.x, q.y); return out; }
    for (let i = 0; i < (closed ? n : n - 1); i++) { // Catmull–Rom
      const g = (j) => F[closed ? (j + n) % n : Math.max(0, Math.min(n - 1, j))];
      const a = g(i - 1), b = g(i), c = g(i + 1), d = g(i + 2);
      for (let k = 0; k < 12; k++) {
        const t = k / 12, f = (q) => 0.5 * (2 * b[q] + (c[q] - a[q]) * t + (2 * a[q] - 5 * b[q] + 4 * c[q] - d[q]) * t * t + (3 * b[q] - a[q] - 3 * c[q] + d[q]) * t ** 3);
        out.push(f('x'), f('y'));
      }
    }
    const z = F[closed ? 0 : n - 1];
    out.push(z.x, z.y);
    return out;
  }

  // ---------- tarama ----------
  function hatchLoops(e, M) {
    const loops = [];
    let total = 0;
    for (const path of e.boundaryPaths || []) {
      const pts = [], steps = (r, sw) => (total + pts.length > 1e6 ? 2 : arcSteps(r, sw, M));
      if (path.vertices) {
        const v = path.vertices;
        if (v.length < 2) continue;
        pts.push(v[0].x, v[0].y);
        for (let i = 0; i < v.length; i++) { const q = v[(i + 1) % v.length]; bulgePts(pts, v[i].x, v[i].y, q.x, q.y, v[i].bulge, M); }
      } else for (const g of path.edges || []) {
        const dir = g.isCCW === false || g.isCCW === 0 ? -1 : 1;
        let sw = (g.endAngle ?? 0) - (g.startAngle ?? 0);
        if (g.type === 2 || g.type === 3) { if (sw <= 1e-9) sw += TAU; if (sw > TAU + 1e-6) sw = TAU; }
        if (g.type === 1) pts.push(g.start.x, g.start.y, g.end.x, g.end.y);
        else if (g.type === 2) arcPts(pts, g.center.x, g.center.y, g.radius, 0, 0, g.radius, dir * g.startAngle, dir * sw, steps(g.radius, sw));
        else if (g.type === 3) {
          const r = g.lengthOfMinorAxis;
          arcPts(pts, g.center.x, g.center.y, g.end.x, g.end.y, -g.end.y * r, g.end.x * r, dir * g.startAngle, dir * sw, steps(Math.hypot(g.end.x, g.end.y), sw));
        } else if (g.type === 4) for (const q of splinePts(g)) pts.push(q);
      }
      const clean = [];
      for (let i = 0; i < pts.length; i += 2) {
        const l = clean.length;
        if (l && Math.abs(clean[l - 2] - pts[i]) < 1e-9 && Math.abs(clean[l - 1] - pts[i + 1]) < 1e-9) continue;
        clean.push(pts[i], pts[i + 1]);
      }
      if (clean.length >= 6) loops.push(clean);
      work += pts.length >> 4; total += pts.length;
    }
    return loops;
  }
  const loopArea = (p) => { let a = 0; for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) a += p[j] * p[i + 1] - p[i] * p[j + 1]; return a / 2; };
  const inside = (p, x, y) => {
    let r = false;
    for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) if (p[i + 1] > y !== p[j + 1] > y && x < (p[j] - p[i]) * (y - p[i + 1]) / (p[j + 1] - p[i + 1]) + p[i]) r = !r;
    return r;
  };

  function solidFill(loops, hatchStyle, M, id) {
    const items = loops.map((p) => ({ p, a: Math.abs(loopArea(p)), depth: 0, holes: [] })).sort((a, b) => b.a - a.a);
    items.forEach((it, i) => {
      let parent = null;
      const mx = (it.p[0] + it.p[2]) / 2, my = (it.p[1] + it.p[3]) / 2;
      for (let j = i - 1; j >= 0; j--) if (items[j].a > it.a * 1.0000001 && inside(items[j].p, mx, my)) { parent = items[j]; break; }
      it.depth = parent ? parent.depth + 1 : 0;
      if (it.depth % 2) parent.holes.push(it.p);
    });
    for (const it of items) {
      if (it.depth % 2 || (hatchStyle && it.depth)) continue;
      const flat = [], holes = [], [ox, oy] = it.p; // yerel başlangıç: büyük koordinatlarda hassasiyet
      const put = (p) => { for (let i = 0; i < p.length; i += 2) flat.push(p[i] - ox, p[i + 1] - oy); };
      put(it.p);
      if (hatchStyle !== 2) for (const h of it.holes) { holes.push(flat.length / 2); put(h); }
      const t = earcut(flat, holes.length ? holes : undefined, 2);
      const X = (i) => { const x = flat[i * 2] + ox, y = flat[i * 2 + 1] + oy; return [M[0] * x + M[2] * y + M[4], M[1] * x + M[3] * y + M[5]]; };
      if (flat.length < 3000 && deviation(flat, holes, 2, t) > 0.01) { // kendini kesen sınır: earcut yanlış doldurur
        const T = (x, y) => [M[0] * (x + ox) + M[2] * (y + oy) + M[4], M[1] * (x + ox) + M[3] * (y + oy) + M[5]];
        const z = evenOdd([0, ...holes].map((h, i) => flat.slice(h * 2, (holes[i] ?? flat.length / 2) * 2)));
        if (z) {
          for (const [a, b, c, d, y0, y1] of z) { S.tri(...T(a, y0), ...T(b, y0), ...T(d, y1), id); S.tri(...T(a, y0), ...T(d, y1), ...T(c, y1), id); }
          continue;
        }
      }
      for (let i = 0; i < t.length; i += 3) S.tri(...X(t[i]), ...X(t[i + 1]), ...X(t[i + 2]), id);
    }
  }

  /** Çift-tek kuralıyla yatay dilimlere bölme; put(altSol, altSağ, üstSol, üstSağ, altY, üstY) */
  function evenOdd(rings) {
    const out = [], E = [], at = (e, y) => e[0] + (e[2] - e[0]) * (y - e[1]) / (e[3] - e[1]);
    for (const p of rings) for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) {
      if (p[j + 1] < p[i + 1]) E.push([p[j], p[j + 1], p[i], p[i + 1]]);
      else if (p[j + 1] > p[i + 1]) E.push([p[i], p[i + 1], p[j], p[j + 1]]);
    }
    const ys = E.flatMap((e) => [e[1], e[3]]);
    work += E.length * E.length >> 7;
    for (let i = 0; i < E.length; i++) for (let j = i + 1; j < E.length; j++) {
      const lo = Math.max(E[i][1], E[j][1]), hi = Math.min(E[i][3], E[j][3]);
      if (lo >= hi) continue;
      const a = at(E[i], lo) - at(E[j], lo), b = at(E[i], hi) - at(E[j], hi);
      if (a * b < 0) ys.push(lo + (hi - lo) * a / (a - b));
    }
    ys.sort((a, b) => a - b);
    for (let i = 1; i < ys.length; i++) {
      const y0 = ys[i - 1], y1 = ys[i], mid = (y0 + y1) / 2;
      if (!(mid > y0 && mid < y1)) continue;
      const act = E.filter((e) => e[1] < mid && e[3] > mid).sort((a, b) => at(a, mid) - at(b, mid));
      for (let k = 0; k + 1 < act.length; k += 2) out.push([at(act[k], y0), at(act[k + 1], y0), at(act[k], y1), at(act[k + 1], y1), y0, y1]);
      if (out.length > 100000 || (work += E.length >> 6) > MAX_WORK) return null;
    }
    return out;
  }

  function patternFill(loops, defs, M, st) {
    let area = 0, sum = 0;
    for (const p of loops) { const a = Math.abs(loopArea(p)); area = Math.max(area, a); sum += a; }
    let est = 0;
    for (const d of defs) {
      const sp = Math.abs(-Math.sin(d.angle) * d.offset.x + Math.cos(d.angle) * d.offset.y), L = d.dashLengths.reduce((a, v) => a + Math.abs(v), 0);
      if (sp > 0) est += area / sp / (L || Math.sqrt(area)) * (L ? d.dashLengths.length : 1);
    }
    if (!Number.isFinite(est) || est > 60000) return false;
    const budget = Math.max(2e6, Math.min(2e7, 4 * est * sum / area || 0)); // ince uzun ya da çok uzaktaki sınırlarda alan küçük, adım sayısı sonsuz olabilir
    let steps = budget;
    for (const d of defs) {
      const c = Math.cos(d.angle), s = Math.sin(d.angle), sp = -s * d.offset.x + c * d.offset.y, sh = c * d.offset.x + s * d.offset.y;
      const a0 = c * d.base.x + s * d.base.y, b0 = -s * d.base.x + c * d.base.y, rows = new Map();
      for (const p of loops) for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) {
        const a1 = c * p[j] + s * p[j + 1], b1 = (-s * p[j] + c * p[j + 1] - b0) / (sp || 1), a2 = c * p[i] + s * p[i + 1], b2 = (-s * p[i] + c * p[i + 1] - b0) / (sp || 1);
        if (b1 === b2) continue;
        const lo = Math.min(b1, b2), hi = Math.max(b1, b2);
        for (let k = Math.ceil(lo); k < hi; k++) { // [lo, hi) yarı açık: köşeler iki kez sayılmaz
          if ((!sp && k) || steps-- <= 0) break;
          let r = rows.get(k);
          if (!r) rows.set(k, r = []);
          r.push(a1 + (a2 - a1) * (k - b1) / (b2 - b1));
        }
      }
      const dash = d.dashLengths, L = dash.reduce((q, v) => q + Math.abs(v), 0), dot = Math.abs(sp || L) * 0.03;
      for (const [k, xs] of rows) {
        xs.sort((p, q) => p - q);
        const b = b0 + k * sp, ph = a0 + k * sh;
        const line = (p, q) => {
          const x1 = c * p - s * b, y1 = s * p + c * b, x2 = c * q - s * b, y2 = s * q + c * b;
          S.seg(M[0] * x1 + M[2] * y1 + M[4], M[1] * x1 + M[3] * y1 + M[5], M[0] * x2 + M[2] * y2 + M[4], M[1] * x2 + M[3] * y2 + M[5], 0, 0, st.id, 0);
        };
        for (let i = 0; i + 1 < xs.length; i += 2) {
          const from = xs[i], to = xs[i + 1];
          if (!L) { line(from, to); continue; }
          let t = ph + Math.floor((from - ph) / L) * L;
          for (let j = 0; t < to && steps-- > 0; j = (j + 1) % dash.length) {
            const w = Math.abs(dash[j]), p = Math.max(from, t), q = Math.min(to, dash[j] === 0 ? t + dot : t + w);
            if (dash[j] >= 0 && q > p) line(p, q);
            t += w;
          }
        }
      }
    }
    if (steps <= 0) truncated = true;
    work += (budget - steps) >> 5;
    return true;
  }

  // ---------- yazı ----------
  const styleFont = (name) => {
    const s = db.styles.get(key(name || 'STANDARD')) || { font: '', widthFactor: 1, oblique: 0 };
    return { ...s, face: fontFromFile(s.font) };
  };
  function boxOf(M, x0, y0, x1, y1) {
    const b = [Infinity, Infinity, -Infinity, -Infinity];
    for (const [x, y] of [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]) {
      const X = M[0] * x + M[2] * y + M[4] - S.origin[0], Y = M[1] * x + M[3] * y + M[5] - S.origin[1];
      b[0] = Math.min(b[0], X); b[1] = Math.min(b[1], Y); b[2] = Math.max(b[2], X); b[3] = Math.max(b[3], Y);
    }
    return b;
  }
  function record(str, box, layer) {
    if (!box.every(Number.isFinite)) return;
    S.grow(box[0], box[1]); S.grow(box[2], box[3]);
    if (str.trim()) { S.texts.s.push(str.trim()); S.texts.box.push(...box); S.texts.layer.push(layer); }
  }

  const cutText = (s) => { s = String(s ?? ''); if (s.length <= MAX_TEXT) return s; truncated = true; return s.slice(0, MAX_TEXT); };
  function text(t, M0, st) {
    const chars = parseText(cutText(t.text));
    let h = t.textHeight;
    work += chars.length;
    if (!chars.length || !(h > 0)) return;
    const sf = styleFont(t.styleName), font = atlas.font(sf.face), o = ocs(t.extrusionDirection);
    let wf = t.xScale > 0 ? t.xScale : 1, rot = t.rotation || 0;
    const width = chars.reduce((a, c) => a + atlas.glyph(font, c.ch).adv, 0);
    const useEnd = (t.halign || t.valign) && t.endPoint && (t.endPoint.x || t.endPoint.y);
    let p = useEnd ? t.endPoint : t.startPoint, dx = 0, dy = 0;
    if (useEnd) {
      if (t.halign === 3 || t.halign === 5) {
        const ex = t.endPoint.x - t.startPoint.x, ey = t.endPoint.y - t.startPoint.y, d = Math.hypot(ex, ey);
        p = t.startPoint;
        if (d > 0 && width > 0) { rot = Math.atan2(ey, ex); if (t.halign === 3) h = d / (width * wf); else wf = d / (width * h); }
      } else dx = [0, -0.5, -1, 0, -0.5][t.halign] * width * h * wf;
      dy = t.halign === 4 ? -h / 2 : [0, 0.3 * h, -h / 2, -h][t.valign] || 0;
    }
    const c = Math.cos(rot), s = Math.sin(rot), mx = t.generationFlag & 2 ? -1 : 1, my = t.generationFlag & 4 ? -1 : 1;
    let M = mul(M0, o || ID);
    M = mul(M, [c * mx, s * mx, -s * my, c * my, p.x, p.y]);
    let x = dx, str = '';
    for (const { ch, under } of chars) {
      const g = atlas.glyph(font, ch), adv = g.adv * h * wf;
      if (!g.empty) S.glyph(g, M, x, dy, h, wf, t.obliqueAngle || 0, st.id);
      if (under) underline(M, x, dy - 0.2 * h, adv, st);
      x += adv; str += ch;
    }
    record(str, boxOf(M, dx, dy - 0.25 * h, x, dy + h), st.layer);
  }
  const underline = (M, x, y, w, st) => S.seg(M[0] * x + M[2] * y + M[4], M[1] * x + M[3] * y + M[5], M[0] * (x + w) + M[2] * y + M[4], M[1] * (x + w) + M[3] * y + M[5], 0, 0, st.solid, 0);

  /** 2018 biçimi: sütunlu MTEXT tek nesnedir; satırları sütunlara dağıtır, toplam genişliği döndürür. */
  function columns(e, box) {
    if (!e.columnType || !(e.columnWidth > 0)) return 0;
    const hs = !e.columnAutoHeight && e.columnHeights?.length ? e.columnHeights : [e.rectHeight || 0], gap = e.columnGutter || 0;
    const max = e.columnType === 1 && e.columnHeightCount > 0 ? e.columnHeightCount : Infinity;
    let c = 0, top = 0, low = 0;
    for (const l of box.lines) {
      const lim = hs[Math.min(c, hs.length - 1)];
      if (c + 1 < max && (l.brk || (lim > 0 && top - l.y > lim * 1.001 && l.y + l.h < top))) { c++; top = l.y + l.h; }
      l.cx = c * (e.columnWidth + gap); l.y -= top; low = Math.min(low, l.y);
    }
    box.height = -low;
    return (c + 1) * (e.columnWidth + gap) - gap;
  }

  function mtext(e, M0, st, ctx) {
    if (!(e.textHeight > 0) || !e.text) return;
    const src = cutText(e.text);
    work += src.length >> 2; // biçim kodları da içinde; harfler ayrıca sayılıyor
    const sf = styleFont(e.styleName);
    const paras = parseMText(src, { h: e.textHeight, w: sf.widthFactor, q: sf.oblique, font: sf.face });
    const box = layoutMText(paras, e.rectWidth || 0, e.lineSpacing, atlas, e.textHeight);
    const at = Math.min(9, Math.max(1, e.attachmentPoint || 1)) - 1, col = at % 3, row = Math.floor(at / 3);
    const cw = columns(e, box), w1 = cw ? e.columnWidth : e.rectWidth > 0 ? e.rectWidth : box.width, W = cw || w1, x0 = -W * col / 2, y0 = box.height * row / 2;
    const d = e.direction, rot = d && (d.x || d.y) ? Math.atan2(d.y, d.x) : e.rotation || 0;
    const c = Math.cos(rot), s = Math.sin(rot), flip = e.extrusionDirection && e.extrusionDirection.z < 0 ? -1 : 1;
    const M = mul(M0, [c, s, -s * flip, c * flip, e.insertionPoint.x, e.insertionPoint.y]);
    const cache = new Map();
    const styleFor = (it) => {
      if (it.color === undefined && it.rgb === undefined) return st.id;
      const k = it.rgb ?? -1 - it.color;
      let id = cache.get(k);
      if (id === undefined) {
        const colr = it.rgb ?? (it.color === 256 ? st.color : it.color === 0 ? ctx.color : aci(it.color));
        cache.set(k, id = styleOf(colr, st.alpha, st.layer, st.gate, 0));
      }
      return id;
    };
    const strs = [];
    for (const l of box.lines) {
      const al = l.align || 'lcr'[col], off = x0 + (l.cx || 0) + (al === 'c' ? (w1 - l.w) / 2 : al === 'r' ? w1 - l.w : 0);
      let str = '';
      for (const it of l.items) {
        const f = atlas.font(it.font), x = off + it.x, y = y0 + l.y + it.dy, id = styleFor(it);
        if (it.stack) {
          const sh = it.h * 0.7;
          const run = (chars, w, yy) => { let q = x + (it.adv - w) / 2; for (const ch of chars) { const g = atlas.glyph(f, ch); if (!g.empty) S.glyph(g, M, q, yy, sh, it.w, it.q, id); q += g.adv * sh * it.w; } };
          run(it.stack.top, it.topW, y + it.h * 0.65); run(it.stack.bot, it.botW, y - it.h * 0.35);
          if (it.stack.bar) underline(M, x, y + it.h * 0.5, it.adv, st);
          str += it.stack.top.join('') + (it.stack.bot.length && it.stack.top.length ? '/' : '') + it.stack.bot.join('');
          continue;
        }
        const g = atlas.glyph(f, it.ch);
        if (!g.empty) S.glyph(g, M, x, y, it.h, it.w, it.q, id);
        if (it.under) underline(M, x, y - 0.2 * it.h, it.adv, st);
        str += it.ch;
      }
      strs.push(str.trim());
    }
    record(strs.join(' '), boxOf(M, x0, y0 - box.height - 0.25 * e.textHeight, x0 + W, y0), st.layer);
  }

  function arrow(tip, from, size, M, st) {
    const dx = from.x - tip.x, dy = from.y - tip.y, d = Math.hypot(dx, dy);
    if (!d || !(size > 0) || size > d * 2) return;
    const ux = dx / d * size, uy = dy / d * size, T = (x, y) => [M[0] * x + M[2] * y + M[4], M[1] * x + M[3] * y + M[5]];
    S.tri(...T(tip.x, tip.y), ...T(tip.x + ux - uy / 6, tip.y + uy + ux / 6), ...T(tip.x + ux + uy / 6, tip.y + uy - ux / 6), st.id);
  }

  // ---------- nesneler ----------
  const blockByHandle = new Map();
  for (const b of db.blocks.values()) if (b.handle) blockByHandle.set(b.handle, b);

  function drawBlock(b, M, ctx, st) {
    if (ctx.depth >= MAX_DEPTH || ctx.stack.includes(b)) return;
    const sub = { M, color: st.color, layer: st.layer, lt: st.lt, gate: st.gate, depth: ctx.depth + 1, stack: [...ctx.stack, b] };
    // Dinamik bloklar kullanılmayan bütün durumlarını gizli nesne olarak taşır; onlar için iş sayılmaz.
    for (const e of (b.shown ??= b.entities.filter((e) => e.isVisible !== false))) {
      if (full()) { truncated = true; return; }
      entity(e, sub);
    }
  }

  function entity(e, ctx) {
    if (e.isVisible === false) return;
    const top = ctx.depth === 0, name = e.layer || '0';
    const layer = name === '0' && !top ? ctx.layer : layerOf(name), gate = top || (layers[layer].frozen && !layers[ctx.gate].frozen) ? layer : ctx.gate;
    const L = layers[layer], ci = e.colorIndex;
    const color = e.color !== undefined ? e.color : ci === 0 ? ctx.color : ci === undefined || ci >= 256 || ci < 0 ? L.color : aci(ci);
    const ln = key(e.lineType || 'BYLAYER');
    const lt = ln === 'BYBLOCK' ? ctx.lt : ltIdx.get(ln === 'BYLAYER' ? key(L.lt) : ln) || 0;
    const alpha = (e.transparencyType === 2 || e.transparencyType === 3) && e.transparency >= 0 ? Math.max(25, e.transparency) : 255;
    const st = { color, layer, gate, lt, alpha, lts: ltscale * (e.lineTypeScale > 0 ? e.lineTypeScale : 1), id: styleOf(color, alpha, layer, gate, lt) };
    st.solid = lt ? styleOf(color, alpha, layer, gate, 0) : st.id;

    let q; // seçili nesne bilgisi için { len, area, label }
    if (top) { S.eb = [Infinity, Infinity, -Infinity, -Infinity]; }
    const firstSeg = S.lines.n / 2, firstText = S.texts.s.length;
    try { q = shape(e, ctx, st); } catch (err) { skip(e.type); if (!shape.warned) { shape.warned = true; console.warn(e.type, err); } }
    if (top && S.eb[0] !== Infinity) {
      const E = S.ents;
      E.type.push(typeOf(e.type)); E.layer.push(layer); E.seg.push(firstSeg); E.box.push(...S.eb);
      E.len.push(q?.len ?? NaN); E.area.push(q?.area ?? NaN); E.label.push(q?.label ?? ''); E.text.push(S.texts.s.length > firstText ? firstText : -1);
      L.count++;
    }
  }

  function shape(e, ctx, st) {
    const O = (z = 0) => { const o = ocs(e.extrusionDirection, z); return o ? mul(ctx.M, o) : ctx.M; };
    const M = ctx.M;
    work += ((e.vertices || e.controlPoints || e.fitPoints)?.length || 0) >> 3;
    switch (e.type) {
      case 'LINE': {
        const a = e.startPoint, b = e.endPoint;
        poly([a.x, a.y, b.x, b.y], false, M, st);
        return { len: Math.hypot(b.x - a.x, b.y - a.y, (b.z || 0) - (a.z || 0)) };
      }
      case 'CIRCLE': case 'ARC': {
        const m = O(e.center.z), r = e.radius, full = e.type === 'CIRCLE';
        let sweep = full ? TAU : (e.endAngle - e.startAngle) % TAU;
        if (sweep <= 1e-9) sweep += TAU;
        const pts = [], n = arcSteps(r, sweep, m);
        arcPts(pts, e.center.x, e.center.y, r, 0, 0, r, full ? 0 : e.startAngle, sweep, n);
        if (full) pts.length -= 2;
        poly(pts, full, m, st, full ? NONE : new Set([0, n]));
        S.centers.push(m[0] * e.center.x + m[2] * e.center.y + m[4] - S.origin[0], m[1] * e.center.x + m[3] * e.center.y + m[5] - S.origin[1], st.layer, st.gate);
        return { len: r * sweep, area: full ? Math.PI * r * r : NaN };
      }
      case 'ELLIPSE': {
        const c = e.center, a = e.majorAxisEndPoint, k = e.axisRatio, z = e.extrusionDirection?.z < 0 ? -1 : 1;
        let sweep = e.endAngle - e.startAngle;
        if (sweep <= 1e-9) sweep += TAU;
        const full = sweep > TAU - 1e-6, pts = [], n = arcSteps(Math.hypot(a.x, a.y), sweep, M);
        arcPts(pts, c.x, c.y, a.x, a.y, -a.y * k * z, a.x * k * z, e.startAngle, sweep, n);
        if (full) pts.length -= 2;
        poly(pts, full, M, st, full ? NONE : new Set([0, n]));
        return { len: pathLen(pts, full), area: full ? Math.PI * k * (a.x * a.x + a.y * a.y) : NaN };
      }
      case 'LWPOLYLINE': return polyline(e, O(e.elevation), st, e.constantWidth);
      case 'POLYLINE2D': case 'POLYLINE3D': {
        const v = e.vertices;
        if (e.flag & 64) { // çok yüzlü ağ
          const P = v.filter((p) => p.flag & 64);
          for (const f of v) {
            if (f.flag & 64 || !(f.flag & 128)) continue;
            const ix = [f.polyfaceIndex0, f.polyfaceIndex1, f.polyfaceIndex2, f.polyfaceIndex3].filter((i) => i);
            ix.forEach((i, j) => {
              const a = P[Math.abs(i) - 1], b = P[Math.abs(ix[(j + 1) % ix.length]) - 1];
              if (i > 0 && a && b) poly([a.x, a.y, b.x, b.y], false, M, st);
            });
          }
          return {};
        }
        if (e.flag & 16) { // M×N ağ
          const n = Math.min(e.meshNVertexCount, v.length), m = Math.min(e.meshMVertexCount, v.length);
          for (let i = 0; i < m; i++) poly(v.slice(i * n, i * n + n).flatMap((p) => [p.x, p.y]), !!(e.flag & 32), M, st);
          for (let j = 0; j < n; j++) { const c = []; for (let k = j; k < v.length; k += n) c.push(v[k].x, v[k].y); poly(c, !!(e.flag & 1), M, st); }
          return {};
        }
        const vs = v.filter((p) => !(p.flag & 16));
        if (e.type === 'POLYLINE3D') { poly(vs.flatMap((p) => [p.x, p.y]), e.closed, M, st); return {}; }
        return polyline({ vertices: vs, closed: e.closed }, O(e.elevation), st, e.startWidth);
      }
      case 'SPLINE': { const p = splinePts(e); poly(p, false, M, st, new Set([0, p.length / 2 - 1])); return { len: pathLen(p) }; }
      case 'SOLID': case 'TRACE': {
        const m = O(e.corner1.z), T = (p) => [m[0] * p.x + m[2] * p.y + m[4], m[1] * p.x + m[3] * p.y + m[5]];
        const [a, b, c, d] = [e.corner1, e.corner2, e.corner3, e.corner4 || e.corner3].map(T);
        S.tri(...a, ...b, ...c, st.id); S.tri(...b, ...d, ...c, st.id);
        return {};
      }
      case '3DFACE': {
        const p = [e.corner1, e.corner2, e.corner3, e.corner4 || e.corner3];
        for (let i = 0; i < 4; i++) {
          const a = p[i], b = p[(i + 1) % 4];
          if (!((e.flag || 0) & (1 << i)) && (a.x !== b.x || a.y !== b.y)) poly([a.x, a.y, b.x, b.y], false, M, st);
        }
        return {};
      }
      case 'POINT': {
        if (ctx.depth && key(layers[st.layer].name) === 'DEFPOINTS') return;
        const p = e.position, r = bigR / 1500, x = M[0] * p.x + M[2] * p.y + M[4], y = M[1] * p.x + M[3] * p.y + M[5];
        const s = Number.isFinite(r) && r > 0 ? r : 0.5;
        S.seg(x - s, y, x + s, y, 0, 0, st.solid, 0); S.seg(x, y - s, x, y + s, 0, 0, st.solid, 0);
        S.centers.push(x - S.origin[0], y - S.origin[1], st.layer, st.gate);
        return {};
      }
      case 'TEXT': text(e, M, { ...st, id: st.solid }); return {};
      case 'ATTRIB': if (!(e.flags & 1)) text(e.text, M, { ...st, id: st.solid }); return {};
      case 'ATTDEF':
        if (ctx.depth === 0) text({ ...e.text, text: e.tag }, M, { ...st, id: st.solid });
        else if ((e.flags & 2) && !(e.flags & 1)) text(e.text, M, { ...st, id: st.solid });
        return {};
      case 'MTEXT': mtext(e, M, { ...st, id: st.solid }, ctx); return {};
      case 'TOLERANCE':
        mtext({ text: String(e.text).replace(/%%v/g, ' | ').replace(/\{\\Fgdt;(\w)\}/g, '$1'), insertionPoint: e.insertionPoint, textHeight: db.dimstyles.get(key(e.styleName))?.text || 2.5, attachmentPoint: 4, direction: e.xAxisDirection }, M, { ...st, id: st.solid }, ctx);
        return {};
      case 'INSERT': return insert(e, ctx, st, db.blocks.get(key(e.name)));
      case 'DIMENSION': {
        const b = db.blocks.get(key(e.name));
        const p = e.insertionPoint;
        if (b?.entities.length) drawBlock(b, p ? mul(M, [1, 0, 0, 1, p.x, p.y]) : M, ctx, st);
        else dimFallback(e, M, st, ctx);
        return { label: measure(e, 4) };
      }
      case 'ACAD_TABLE': {
        const b = db.blocks.get(key(e.name)) || blockByHandle.get(e.blockRecordHandle), d = e.directionVector || { x: 1, y: 0 };
        if (!b) { skip('ACAD_TABLE'); return; }
        const l = Math.hypot(d.x, d.y) || 1;
        drawBlock(b, mul(M, [d.x / l, d.y / l, -d.y / l, d.x / l, e.startPoint.x, e.startPoint.y]), ctx, st);
        return {};
      }
      case 'HATCH': {
        const m = O(), loops = hatchLoops(e, m);
        if (!loops.length) return;
        let area = 0;
        for (const p of loops) area = Math.max(area, Math.abs(loopArea(p)));
        if (e.solidFill || e.gradientFlag) {
          const g = e.gradientFlag && e.gradientColors?.[0]?.rgb;
          solidFill(loops, e.hatchStyle, m, g ? styleOf(g & 0xffffff, st.alpha, st.layer, st.gate, 0) : st.solid);
        } else if (!e.definitionLines?.length || !patternFill(e.hatchStyle === 2 ? loops.slice(0, 1) : loops, e.definitionLines, m, { id: st.solid })) {
          solidFill(loops, e.hatchStyle, m, styleOf(st.color, 60, st.layer, st.gate, 0)); // çok sık desen: yarı saydam dolgu
        }
        return { area, label: e.patternName || '' };
      }
      case 'LEADER': {
        const v = e.vertices;
        if (v.length < 2) return;
        const pts = e.isSpline ? splinePts({ fitPoints: v }) : v.flatMap((p) => [p.x, p.y]);
        poly(pts, false, M, st);
        if (e.isArrowheadEnabled) arrow(v[0], v[1], db.dimstyles.get(key(e.styleName))?.arrow ?? 2.5, M, st);
        return {};
      }
      case 'MULTILEADER': return multileader(e, M, st, ctx);
      case 'MLINE': {
        const v = e.vertices || [], real = Math.max(0, ...v.map((p) => p.lines?.length || 0)), k = Math.min(16, real || e.numberOfLines || 0); // en çok 16 çizgi olabilir
        for (let j = 0; j < k; j++) {
          const pts = [], even = (e.scale || 1) * (([0, 0.5, 1][e.justification] ?? 0) - (k > 1 ? j / (k - 1) : 0)); // çizgi verisi yoksa eşit aralık
          for (const p of v) {
            const d = p.miterDirection || { x: 0, y: 0 }, t = p.vertexDirection || { x: 1, y: 0 };
            const o = real ? p.lines?.[j]?.segmentParams?.[0] ?? 0 : even / (d.y * t.x - d.x * t.y || 1);
            pts.push(p.vertex.x + d.x * o, p.vertex.y + d.y * o);
          }
          poly(pts, e.closed, M, st);
        }
        return {};
      }
      case 'IMAGE': {
        const p = e.position, u = e.uPixel, v = e.vPixel, w = e.imageSize.x, h = e.imageSize.y;
        const q = [p.x, p.y, p.x + u.x * w, p.y + u.y * w, p.x + u.x * w + v.x * h, p.y + u.y * w + v.y * h, p.x + v.x * h, p.y + v.y * h];
        poly(q, true, M, st);
        const file = (db.images.get(e.imageDefHandle) || '').replace(/^.*[\\/]/, ''), H = Math.hypot(v.x, v.y) * h;
        mtext({ text: say('[Resim: {0}]', file || '?'), insertionPoint: { x: (q[0] + q[4]) / 2, y: (q[1] + q[5]) / 2 }, textHeight: H / 20, attachmentPoint: 5, direction: u }, M, { ...st, id: st.solid }, ctx);
        return { label: file };
      }
      case 'OLE2FRAME': {
        const a = e.leftUpPoint, b = e.rightDownPoint;
        poly([a.x, a.y, b.x, a.y, b.x, b.y, a.x, b.y], true, M, st);
        skip('OLE2FRAME');
        return {};
      }
      case 'RAY': case 'XLINE': if (infinite++ < MAX_INFINITE) S.infinite.push([e, st, M]); else truncated = true; return;
      case 'VIEWPORT': if (ctx.depth === 0) viewport(e, st); return;
      case 'WIPEOUT': return;
      default: skip(e.type);
    }
  }

  function insert(e, ctx, st, b) {
    if (!b) return;
    if (b.xref !== undefined && !b.entities.length) missingXrefs.add(b.xref || b.name);
    const o = ocs(e.extrusionDirection, e.insertionPoint.z), M = o ? mul(ctx.M, o) : ctx.M;
    const c = Math.cos(e.rotation || 0), s = Math.sin(e.rotation || 0), sx = e.xScale || 1, sy = e.yScale || 1;
    const cols = Math.max(1, e.columnCount || 1), rows = Math.max(1, e.rowCount || 1);
    if (cols * rows > 100000) { truncated = true; return; }
    const frame = mul(M, [c, s, -s, c, e.insertionPoint.x, e.insertionPoint.y]);
    for (let r = 0; r < rows; r++) for (let k = 0; k < cols; k++) {
      if (full()) { truncated = true; return; }
      const x = k * (e.columnSpacing || 0), y = r * (e.rowSpacing || 0);
      drawBlock(b, mul(frame, [sx, 0, 0, sy, x - (b.base?.x || 0) * sx, y - (b.base?.y || 0) * sy]), ctx, st);
    }
    for (const a of e.attribs || []) if (full()) { truncated = true; return; } else entity(a, { ...ctx, layer: st.layer, color: st.color, lt: st.lt, gate: st.gate, depth: ctx.depth + 1 });
    return { label: b.name };
  }

  const measure = (e, n) => (!e.measurement ? '' : e.angular ? +(e.measurement * 180 / Math.PI).toFixed(n) + '°' : String(+e.measurement.toFixed(n)));
  function dimFallback(e, M, st, ctx) {
    const a = e.subDefinitionPoint1, b = e.subDefinitionPoint2, d = e.definitionPoint;
    const size = db.dimstyles.get(key(e.styleName))?.text || 2.5, kind = e.dimensionType & 15;
    if ((kind === 0 || kind === 1) && a && b && d) {
      const r = kind === 0 ? e.rotationAngle || 0 : Math.atan2(b.y - a.y, b.x - a.x), ux = Math.cos(r), uy = Math.sin(r);
      const t = (a.x - d.x) * ux + (a.y - d.y) * uy, p = { x: d.x + ux * t, y: d.y + uy * t };
      poly([a.x, a.y, p.x, p.y, d.x, d.y, b.x, b.y], false, M, st);
    }
    const val = measure(e, 2);
    const str = !e.text || e.text === '<>' ? val : e.text.replace('<>', val);
    if (str && e.textPoint) mtext({ text: str, insertionPoint: e.textPoint, textHeight: size, attachmentPoint: 5 }, M, { ...st, id: st.solid }, ctx);
  }

  function multileader(e, M, st, ctx) {
    const scale = e.contentScale || 1;
    if (e.leaderLineType !== 0) for (const sec of e.leaderSections || []) {
      const end = sec.lastLeaderLinePoint, dog = sec.doglegVector, dl = e.landingEnabled === false ? 0 : sec.doglegLength || 0;
      for (const l of sec.leaderLines || []) {
        const v = l.vertices || [];
        if (!v.length) continue;
        const pts = v.flatMap((p) => [p.x, p.y]);
        if (end && sec.lastLeaderLinePointSet !== false) pts.push(end.x, end.y);
        const next = v[1] || end;
        poly(e.leaderLineType === 2 && pts.length > 4 ? splinePts({ fitPoints: pts.reduce((a, x, i) => { if (i % 2) a.at(-1).y = x; else a.push({ x }); return a; }, []) }) : pts, false, M, st);
        if (next) arrow(v[0], next, e.arrowheadSize, M, st);
      }
      if (end && dog && dl) poly([end.x, end.y, end.x + dog.x * dl, end.y + dog.y * dl], false, M, st);
    }
    if (e.textContent && e.hasMText !== false && e.textAnchor) {
      mtext({
        text: e.textContent, insertionPoint: e.textAnchor, textHeight: e.textHeight || 2.5 * scale, rectWidth: e.textWidth || 0,
        attachmentPoint: e.textAttachment === 2 || e.textAttachment === 3 ? e.textAttachment : 1, rotation: e.textRotation,
        direction: e.textDirection, lineSpacing: e.textLineSpacingFactor || 1,
      }, M, { ...st, id: st.solid }, ctx);
    }
    const bc = e.blockContent, b = bc && blockByHandle.get(bc.blockContentId);
    if (b && bc.position) insert({ insertionPoint: bc.position, xScale: bc.scale?.x, yScale: bc.scale?.y, rotation: bc.rotation, extrusionDirection: undefined }, ctx, st, b);
    return { label: '' };
  }

  function viewport(e, st) {
    if (e.viewportId === 1 || !(e.width > 0 && e.height > 0) || (e.statusBitFlags & 0x20000)) return;
    const c = e.viewportCenter, w = e.width / 2, h = e.height / 2, d = e.viewDirection || { x: 0, y: 0, z: 1 };
    poly([c.x - w, c.y - h, c.x + w, c.y - h, c.x + w, c.y + h, c.x - w, c.y + h], true, ID, { ...st, id: st.solid, lt: 0 });
    if (!(e.viewHeight > 0)) return;
    if (Math.hypot(d.x, d.y) > 1e-3 * Math.abs(d.z) || d.z < 0) { skip('3B görünüm penceresi'); return; }
    if (++viewports > MAX_VIEWPORTS) { truncated = true; return; }
    const k = e.height / e.viewHeight, t = e.viewTwistAngle || 0, co = Math.cos(t) * k, si = Math.sin(t) * k, tg = e.targetPoint || { x: 0, y: 0 };
    // kağıt = merkez + k·(R(t)·(p − hedef) − görünüm merkezi)
    const m = [co, si, -si, co, 0, 0];
    m[4] = c.x - k * e.displayCenter.x - (m[0] * tg.x + m[2] * tg.y);
    m[5] = c.y - k * e.displayCenter.y - (m[1] * tg.x + m[3] * tg.y);
    S.viewports.push({ box: [c.x - w, c.y - h, c.x + w, c.y + h], m, scale: k, layer: st.layer, frozen: e.frozenLayerIds || [] });
  }

  // ---------- uzaylar ----------
  function sample(entities) {
    const xs = [], ys = [], step = Math.max(1, Math.floor(entities.length / 20000));
    for (let i = 0; i < entities.length; i += step) {
      const e = entities[i], p = e.type === 'DIMENSION' ? e.definitionPoint : e.startPoint || e.center || e.insertionPoint || e.vertices?.[0]?.vertex || e.vertices?.[0] || e.position || e.definitionPoint || e.corner1 || e.controlPoints?.[0] || e.viewportCenter || e.text?.startPoint;
      if (!p || !Number.isFinite(p.x + p.y) || e.type === 'WIPEOUT') continue;
      const o = ['LINE', 'ELLIPSE', 'MTEXT', 'POINT', '3DFACE', 'LEADER'].includes(e.type) ? null : ocs(e.extrusionDirection);
      xs.push(o ? o[0] * p.x + o[2] * p.y : p.x); ys.push(o ? o[1] * p.x + o[3] * p.y : p.y);
    }
    if (!xs.length) return { origin: [0, 0], size: 0 };
    xs.sort((a, b) => a - b); ys.sort((a, b) => a - b);
    const q = (a, t) => a[Math.min(a.length - 1, Math.floor(a.length * t))];
    return { origin: [Math.round(q(xs, 0.5)), Math.round(q(ys, 0.5))], size: Math.max(q(xs, 0.95) - q(xs, 0.05), q(ys, 0.95) - q(ys, 0.05)) };
  }

  /** Uzaktaki tek tük nesneler (ör. 0,0'da unutulmuş bir nokta) ilk görünümü bozmasın. */
  function fitBox(box) {
    const n = box.length / 4, all = [Infinity, Infinity, -Infinity, -Infinity];
    if (!n) return { fit: null, all: null };
    const add = (b, i) => { b[0] = Math.min(b[0], box[i]); b[1] = Math.min(b[1], box[i + 1]); b[2] = Math.max(b[2], box[i + 2]); b[3] = Math.max(b[3], box[i + 3]); };
    const cx = [], cy = [];
    for (let i = 0; i < n * 4; i += 4) { add(all, i); cx.push((box[i] + box[i + 2]) / 2); cy.push((box[i + 1] + box[i + 3]) / 2); }
    cx.sort((a, b) => a - b); cy.sort((a, b) => a - b);
    const q = (a, t) => a[Math.min(n - 1, Math.floor(n * t))], x0 = q(cx, 0.05), x1 = q(cx, 0.95), y0 = q(cy, 0.05), y1 = q(cy, 0.95), L = Math.max(x1 - x0, y1 - y0) * 3;
    if (n < 20 || !L) return { fit: all, all };
    const fit = [Infinity, Infinity, -Infinity, -Infinity];
    for (let i = 0; i < n * 4; i += 4) if (box[i] > x0 - L && box[i + 2] < x1 + L && box[i + 1] > y0 - L && box[i + 3] < y1 + L) add(fit, i);
    return { fit: fit[0] === Infinity ? all : fit, all };
  }

  /** Aynı yere üst üste binen milyonlarca dolgu ya da harf ekran kartını kilitler: ilk görünümde ortalama MAX_COVER kat yeter. */
  function limitCover() {
    if (!S.fit) return;
    const [x0, y0, x1, y1] = S.fit;
    const most = MAX_COVER * (x1 - x0) * (y1 - y0);
    if (!(most > 0)) return;
    /** Üçgenin görünen dikdörtgen içindeki alanı (Sutherland–Hodgman) */
    const clipped = (p) => {
      for (const [ax, lim, sign] of [[0, x0, 1], [0, x1, -1], [1, y0, 1], [1, y1, -1]]) {
        const q = [];
        for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) {
          const u = (p[j + ax] - lim) * sign, v = (p[i + ax] - lim) * sign;
          if (u * v < 0) { const t = u / (u - v); q.push(p[j] + (p[i] - p[j]) * t, p[j + 1] + (p[i + 1] - p[j + 1]) * t); }
          if (v >= 0) q.push(p[i], p[i + 1]);
        }
        if (q.length < 6) return 0;
        p = q;
      }
      return Math.abs(loopArea(p));
    };
    const F = S.fills.f32, G = S.glyphs.f32;
    let left = most;
    for (let k = 0, i = 0; k < S.fills.n; k += 3, i += 9) {
      const a = F[i], b = F[i + 1], c = F[i + 3], d = F[i + 4], e = F[i + 6], f = F[i + 7];
      const xa = Math.min(a, c, e), ya = Math.min(b, d, f), xb = Math.max(a, c, e), yb = Math.max(b, d, f);
      if (xb <= x0 || xa >= x1 || yb <= y0 || ya >= y1) continue;
      left -= xa >= x0 && xb <= x1 && ya >= y0 && yb <= y1 ? Math.abs((c - a) * (f - b) - (e - a) * (d - b)) / 2 : clipped([a, b, c, d, e, f]);
      if (left < 0) { S.fills.n = k; S.cf.cut(k); truncated = true; break; }
    }
    left = most; // yazının payı ayrı: dolgu fazlası yazıları silmesin
    for (let k = 0, i = 0; k < S.glyphs.n; k++, i += 9) {
      const x = G[i], y = G[i + 1], a = G[i + 2], b = G[i + 3], c = G[i + 4], d = G[i + 5];
      const w = Math.min(x1, x + Math.max(0, a, c, a + c)) - Math.max(x0, x + Math.min(0, a, c, a + c)), h = Math.min(y1, y + Math.max(0, b, d, b + d)) - Math.max(y0, y + Math.min(0, b, d, b + d));
      if (w > 0 && h > 0) left -= Math.min(Math.abs(a * d - b * c), w * h);
      if (left < 0) { S.glyphs.n = k; S.cg.cut(k); truncated = true; break; }
    }
  }

  const spaces = [];
  const used = new Set(); // her sayfanın kendi bloğu vardır; aynı bloğu gösteren ikinci sayfa bozuk veridir
  const order = [...db.layouts].sort((a, b) => (b.block === '*MODEL_SPACE') - (a.block === '*MODEL_SPACE') || a.order - b.order).filter((l) => !used.has(l.block) && used.add(l.block)).slice(0, MAX_LAYOUTS);
  order.forEach((l, i) => {
    const b = db.blocks.get(l.block);
    const model = l.block === '*MODEL_SPACE';
    if (!b || (!model && !b.entities.length)) return;
    progress(say('{0} hazırlanıyor…', model ? 'Model' : l.name), i / order.length);
    const s = sample(b.entities);
    S = new Space(model ? 'Model' : l.name, s.origin);
    S.model = model; S.infinite = [];
    bigR = (s.size || 100) / 4;
    const ctx = { M: ID, color: FG | 0xffffff, layer: 0, lt: 0, gate: 0, depth: 0, stack: [b] };
    for (const e of b.entities) {
      if (full()) { truncated = true; break; }
      if (e.type !== 'ATTRIB') entity(e, ctx); // ATTRIB'ler INSERT ile çizilir
    }
    const { fit, all } = fitBox(S.ents.box);
    S.fit = fit; S.all = all;
    const R = fit ? Math.max(fit[2] - fit[0], fit[3] - fit[1]) * 20 || 1000 : 1000;
    for (const [e, st, M] of S.infinite) {
      const p = e.firstPoint, d = e.unitDirection, t = e.type === 'RAY' ? 0 : -R;
      S.ents.type.push(typeOf(e.type)); S.ents.layer.push(st.layer); S.ents.seg.push(S.lines.n / 2);
      S.eb = [Infinity, Infinity, -Infinity, -Infinity];
      poly([p.x + d.x * t, p.y + d.y * t, p.x + d.x * R, p.y + d.y * R], false, M, st, NONE);
      S.ents.box.push(...S.eb); S.ents.len.push(NaN); S.ents.area.push(NaN); S.ents.label.push(''); S.ents.text.push(-1);
    }
    S.cl.flush(S.lines.n); S.cf.flush(S.fills.n); S.cg.flush(S.glyphs.n);
    limitCover();
    spaces.push(S);
    totalSeg += S.lines.n / 2 + S.fills.n / 3 + S.glyphs.n;
  });

  // Her pencere, modelin gördüğü parçalarını yeniden çizer: bir sayfadaki pencerelerin toplam yükü de sınırlıdır.
  const model = spaces.find((s) => s.model), parts = [];
  if (model) for (const [c, per] of [[model.cl.a, 2], [model.cf.a, 3], [model.cg.a, 1]]) for (let i = 0; i < c.length; i += 6) parts.push([c[i + 1] / per, c[i + 2], c[i + 3], c[i + 4], c[i + 5]]);
  const load = ({ box, m }) => {
    const det = m[0] * m[3] - m[1] * m[2], r = [Infinity, Infinity, -Infinity, -Infinity];
    for (const [X, Y] of [[box[0], box[1]], [box[2], box[1]], [box[0], box[3]], [box[2], box[3]]]) {
      const x = (m[3] * (X - m[4]) - m[2] * (Y - m[5])) / det - model.origin[0], y = (m[0] * (Y - m[5]) - m[1] * (X - m[4])) / det - model.origin[1];
      r[0] = Math.min(r[0], x); r[1] = Math.min(r[1], y); r[2] = Math.max(r[2], x); r[3] = Math.max(r[3], y);
    }
    let n = 0;
    for (const [k, xa, ya, xb, yb] of parts) if (!(xa > r[2] || xb < r[0] || ya > r[3] || yb < r[1])) n += k;
    return n;
  };
  for (const s of spaces) {
    let sum = 0;
    const cut = s.viewports.findIndex((v, i) => (sum += model ? load(v) : 0) > 1e8 && i > 0);
    if (cut > 0) { s.viewports.length = cut; truncated = true; }
  }

  progress(say('Yazılar hazırlanıyor…'), 0.95);
  const lt = new Float32Array(16 * ltypes.length);
  ltypes.forEach((r, i) => lt.set(r, i * 16));
  const byHandle = new Map(layers.map((l, i) => [l.handle, i]));
  return {
    layers: layers.map(({ name, color, off, frozen, count }) => ({ name: name.slice(0, 255), color, off, frozen, count })),
    styles: new Uint32Array(styles), ltypes: lt, atlas: atlas.render(), typeNames,
    header: { units: +db.header.INSUNITS || 0, psltscale: db.header.PSLTSCALE !== 0 },
    skipped, missingXrefs: [...missingXrefs], truncated,
    spaces: spaces.map((s) => ({
      name: s.name.slice(0, 255), model: s.model, origin: s.origin, fit: s.fit, all: s.all,
      lines: { data: s.lines.f32, n: s.lines.n, chunks: new Float64Array(s.cl.a) },
      fills: { data: s.fills.f32, n: s.fills.n, chunks: new Float64Array(s.cf.a) },
      glyphs: { data: s.glyphs.f32, n: s.glyphs.n, chunks: new Float64Array(s.cg.a) },
      ents: {
        n: s.ents.type.length, type: new Uint8Array(s.ents.type), layer: new Uint16Array(s.ents.layer), seg: new Uint32Array(s.ents.seg),
        box: new Float32Array(s.ents.box), len: new Float64Array(s.ents.len), area: new Float64Array(s.ents.area), label: s.ents.label, text: new Int32Array(s.ents.text),
      },
      texts: { s: s.texts.s, box: new Float32Array(s.texts.box), layer: new Uint16Array(s.texts.layer) },
      centers: new Float32Array(s.centers),
      viewports: s.viewports.map((v) => ({ ...v, frozen: new Set(v.frozen.map((h) => byHandle.get(h)).filter((i) => i !== undefined)) })),
    })),
  };
}
