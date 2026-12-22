// Yazı: MTEXT/TEXT kodlarının çözülmesi, satır düzeni ve SDF karakter atlası.
// Ölçüler "büyük harf yüksekliği = 1" birimindedir (CAD'de yazı yüksekliği budur).

const EM = 40, PAD = 6, ATLAS_W = 2048, ATLAS_MAX_H = 4096;

const FAMILIES = [
  [/arialn|arial narrow/, 'Arial Narrow'], [/arial|helvet|swiss/, 'Arial'], [/times|romant/, 'Times New Roman'],
  [/calibri/, 'Calibri'], [/tahoma/, 'Tahoma'], [/verdana/, 'Verdana'], [/cour/, 'Courier New'], [/segoe/, 'Segoe UI'],
  [/cambria/, 'Cambria'], [/isocpeur/, 'ISOCPEUR'], [/isocteur/, 'ISOCTEUR'], [/century|gothic/, 'Century Gothic'],
];

/** Stil dosya adı (arialbd.ttf, romans.shx …) -> { family, bold, italic } */
export function fontFromFile(file = '') {
  const f = file.toLowerCase().replace(/^.*[\\/]/, '');
  if (!f || f.endsWith('.shx') || !/\.(ttf|ttc|otf)$|^[a-z ]+$/.test(f)) return { family: 'Arial', bold: false, italic: false };
  const base = f.replace(/\.\w+$/, '');
  const hit = FAMILIES.find(([re]) => re.test(base));
  return { family: hit ? hit[1] : 'Arial', bold: /(bd|bold|bi|[a-z]b)$/.test(base), italic: /(\di|bi|italic|ari?ali)$/.test(base) };
}

export class GlyphAtlas {
  constructor() {
    this.fonts = new Map(); // css -> { css, cap, glyphs: Map }
    this.list = [];
    this.x = 0; this.y = 0; this.rowH = 0;
    this.ctx = typeof OffscreenCanvas === 'undefined' ? null : new OffscreenCanvas(8, 8).getContext('2d');
  }

  font({ family, bold, italic }) {
    const css = `${italic ? 'italic ' : ''}${bold ? 'bold ' : ''}${EM}px "${family.replace(/["\\]/g, '')}", Arial, "Liberation Sans", sans-serif`;
    let f = this.fonts.get(css);
    if (!f) {
      let cap = EM * 0.716;
      if (this.ctx) { this.ctx.font = css; cap = this.ctx.measureText('H').actualBoundingBoxAscent || cap; }
      this.fonts.set(css, f = { css, cap, glyphs: new Map() });
    }
    return f;
  }

  /** adv: ilerleme; l,b,w,h: dörtgen (büyük harf yüksekliği birimi); x,y,pw,ph: atlas pikselleri */
  glyph(font, ch) {
    let g = font.glyphs.get(ch);
    if (g) return g;
    let adv = EM * 0.6, left = 0, right = adv, asc = font.cap, desc = 0;
    if (this.ctx) {
      this.ctx.font = font.css;
      const m = this.ctx.measureText(ch);
      adv = m.width; left = Math.floor(-m.actualBoundingBoxLeft); right = Math.ceil(m.actualBoundingBoxRight);
      asc = Math.ceil(m.actualBoundingBoxAscent); desc = Math.ceil(m.actualBoundingBoxDescent);
    }
    const k = 1 / font.cap;
    g = { adv: adv * k, empty: !(right > left && asc + desc > 0), l: 0, b: 0, w: 0, h: 0, x: 0, y: 0, pw: 0, ph: 0 };
    if (!g.empty) {
      const pw = right - left + 2 * PAD, ph = asc + desc + 2 * PAD;
      if (this.x + pw > ATLAS_W) { this.x = 0; this.y += this.rowH; this.rowH = 0; }
      if (this.y + ph > ATLAS_MAX_H) g.empty = true;
      else {
        g.x = this.x; g.y = this.y; g.pw = pw; g.ph = ph;
        this.x += pw; this.rowH = Math.max(this.rowH, ph);
        g.l = (left - PAD) * k; g.b = (-desc - PAD) * k; g.w = pw * k; g.h = ph * k;
        this.list.push({ g, ch, css: font.css, left, asc });
      }
    }
    font.glyphs.set(ch, g);
    return g;
  }

  /** Tüm karakterleri çizer ve işaretli uzaklık alanına çevirir. */
  render() {
    const width = ATLAS_W, height = Math.max(1, this.y + this.rowH);
    const out = new Uint8Array(width * height);
    if (!this.ctx || !this.list.length) return { width, height, data: out };
    const size = EM * 4, cv = new OffscreenCanvas(size, size), ctx = cv.getContext('2d', { willReadFrequently: true });
    ctx.textBaseline = 'alphabetic';
    for (const { g, ch, css, left, asc } of this.list) {
      const w = Math.min(g.pw, size), h = Math.min(g.ph, size);
      ctx.clearRect(0, 0, w, h);
      ctx.font = css;
      ctx.fillText(ch, PAD - left, PAD + asc);
      const img = ctx.getImageData(0, 0, w, h).data;
      sdf(img, w, h, out, g.x, g.y, width);
    }
    return { width, height, data: out };
  }
}

const INF = 1e20;
/** Felzenszwalb–Huttenlocher uzaklık dönüşümü (iç ve dış). */
function sdf(img, w, h, out, ox, oy, stride) {
  const n = w * h, outer = new Float64Array(n), inner = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const a = img[i * 4 + 3] / 255;
    outer[i] = a >= 1 ? 0 : a <= 0 ? INF : Math.max(0, 0.5 - a) ** 2;
    inner[i] = a >= 1 ? INF : a <= 0 ? 0 : Math.max(0, a - 0.5) ** 2;
  }
  const m = Math.max(w, h), f = new Float64Array(m), z = new Float64Array(m + 1), v = new Uint16Array(m);
  for (const grid of [outer, inner]) {
    for (let x = 0; x < w; x++) edt(grid, x, w, h, f, v, z);
    for (let y = 0; y < h; y++) edt(grid, y * w, 1, w, f, v, z);
  }
  for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) {
    const d = Math.sqrt(outer[i]) - Math.sqrt(inner[i]);
    out[(oy + y) * stride + ox + x] = Math.max(0, Math.min(255, Math.round(128 - d * (127 / PAD))));
  }
}
function edt(grid, off, step, n, f, v, z) {
  v[0] = 0; z[0] = -INF; z[1] = INF; f[0] = grid[off];
  for (let q = 1, k = 0, s = 0; q < n; q++) {
    f[q] = grid[off + q * step];
    do {
      const r = v[k];
      s = (f[q] - f[r] + q * q - r * r) / (q - r) / 2;
    } while (s <= z[k] && --k > -1);
    k++; v[k] = q; z[k] = s; z[k + 1] = INF;
  }
  for (let q = 0, k = 0; q < n; q++) {
    while (z[k + 1] < q) k++;
    grid[off + q * step] = f[v[k]] + (q - v[k]) ** 2;
  }
}

const unicode = (s) => s.replace(/\\U\+([0-9A-Fa-f]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));

/** TEXT/ATTRIB içindeki %% kodları. Dönüş: [{ ch, under }] */
export function parseText(s) {
  const out = [];
  let under = false;
  s = unicode(String(s ?? ''));
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '%' && s[i + 1] === '%' && i + 2 < s.length) {
      const c = s[i + 2].toLowerCase(), num = /^\d{3}/.exec(s.slice(i + 2, i + 5));
      if (num) { out.push({ ch: String.fromCharCode(+num[0]), under }); i += 4; continue; }
      const sym = { c: 'Ø', d: '°', p: '±', '%': '%' }[c];
      if (sym || 'uok'.includes(c)) {
        if (sym) out.push({ ch: sym, under }); else if (c === 'u') under = !under;
        i += 2;
        continue;
      }
    }
    const cp = s.codePointAt(i), ch = String.fromCodePoint(cp);
    if (cp >= 32) out.push({ ch, under });
    if (ch.length > 1) i++;
  }
  return out;
}

/**
 * MTEXT biçim kodlarını çözer. Dönüş: satırlar (paragraf) listesi:
 * [{ align, items: [{ ch, h, w, q, color, rgb, font, under, dy }] }]
 */
export function parseMText(src, base) {
  const s = unicode(String(src ?? ''));
  const paras = [{ align: '', items: [] }], stack = [];
  let st = { h: base.h, w: base.w, q: base.q, color: undefined, rgb: undefined, font: base.font, under: false, align: '' };
  const put = (ch, extra) => paras.at(-1).items.push({ ch, ...st, dy: 0, ...extra });
  const arg = (i) => { let j = s.indexOf(';', i); if (j < 0) j = s.length; return [s.slice(i, j), j]; };
  const newline = () => paras.push({ align: st.align, items: [] });

  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '{') { stack.push(st); st = { ...st }; continue; }
    if (c === '}') { if (stack.length) st = { ...stack.pop(), align: st.align }; continue; }
    if (c === '\n') { newline(); continue; }
    if (c === '^' && i + 1 < s.length) {
      const k = s[++i];
      if (k === 'J') newline(); else if (k === 'I') put(' ', { tab: true }); else if (k === ' ') put('^');
      continue;
    }
    if (c === '%' && s[i + 1] === '%') {
      const sym = { c: 'Ø', d: '°', p: '±' }[(s[i + 2] || '').toLowerCase()];
      if (sym) { put(sym); i += 2; continue; }
    }
    if (c !== '\\') {
      const cp = s.codePointAt(i);
      if (cp >= 32) put(String.fromCodePoint(cp)); else if (cp === 9) put(' ', { tab: true });
      if (cp > 0xffff) i++;
      continue;
    }
    const k = s[++i];
    switch (k) {
      case undefined: break;
      case 'P': case 'X': newline(); break;
      case 'N': newline(); paras.at(-1).brk = true; break;
      case '~': put('\u00a0'); break;
      case 'L': st.under = true; break;
      case 'l': st.under = false; break;
      case 'O': case 'o': case 'K': case 'k': break;
      case 'H': case 'W': case 'Q': case 'T': case 'A': case 'C': case 'c': case 'f': case 'F': case 'p': case 'S': {
        const [a, j] = arg(i + 1);
        i = j;
        const v = parseFloat(a);
        if (k === 'H') { if (v > 0) st.h = /x$/i.test(a) ? st.h * v : v; }
        else if (k === 'W') { if (v > 0) st.w = /x$/i.test(a) ? st.w * v : v; }
        else if (k === 'Q') st.q = (v || 0) * Math.PI / 180;
        else if (k === 'C') { st.color = Number.isFinite(v) ? v : 256; st.rgb = undefined; }
        else if (k === 'c') { if (Number.isFinite(v)) st.rgb = ((v & 255) << 16) | (v & 0xff00) | ((v >> 16) & 255); }
        else if (k === 'f' || k === 'F') {
          const [name, ...opts] = a.split('|');
          st.font = name ? { ...fontFromFile(/\.\w+$/.test(name) ? name : name + '.ttf'), ...(/\.shx$/i.test(name) ? {} : { family: name.replace(/\.\w+$/, '') }) } : base.font;
          for (const o of opts) { if (o[0] === 'b') st.font.bold = o[1] === '1'; if (o[0] === 'i') st.font.italic = o[1] === '1'; }
        } else if (k === 'p') {
          const m = /q([lcrjd])/.exec(a);
          if (m) { st.align = m[1]; paras.at(-1).align = m[1]; }
        } else if (k === 'S') {
          const m = /^(.*?)([\^/#])(.*)$/s.exec(a);
          if (!m) { for (const ch of a) put(ch); break; }
          const top = m[1].trim(), bot = m[3].trim();
          if (m[2] === '#') { for (const ch of top) put(ch, { h: st.h * 0.7, dy: st.h * 0.35 }); put('/'); for (const ch of bot) put(ch, { h: st.h * 0.7 }); break; }
          // Üst ve alt dizge aynı yerden başlar: "stack" kimliğiyle yerleştirilir.
          put('', { stack: { top: [...top], bot: [...bot], bar: m[2] === '/' }, h: st.h });
        }
        break;
      }
      default: put(k);
    }
  }
  return paras;
}

/** Satır kaydırma ve konumlama. Sonuç, sol-üst köşesi (0,0) olan bir kutudur. */
export function layoutMText(paras, width, lineSpacing, atlas, baseH) {
  const lines = [];
  const advance = (it) => {
    const f = atlas.font(it.font);
    if (it.stack) {
      const run = (chars) => chars.reduce((a, ch) => a + atlas.glyph(f, ch).adv, 0) * it.h * 0.7 * it.w;
      it.topW = run(it.stack.top); it.botW = run(it.stack.bot);
      return Math.max(it.topW, it.botW);
    }
    return atlas.glyph(f, it.ch).adv * it.h * it.w * (it.tab ? 4 : 1);
  };
  for (const p of paras) {
    let line = [], x = 0, lastSpace = -1;
    const first = lines.length;
    const flush = (items) => {
      let end = items.length;
      while (end > 0 && items[end - 1].ch === ' ') end--;
      const w = end ? items[end - 1].x + items[end - 1].adv : 0;
      const h = items.reduce((m, it) => Math.max(m, it.h), 0) || baseH;
      lines.push({ items, w, h, align: p.align });
    };
    for (const it of p.items) {
      it.adv = advance(it); it.x = x;
      if (it.ch === ' ') lastSpace = line.length;
      line.push(it); x += it.adv;
      if (width > 0 && x > width * 1.001 && it.ch !== ' ' && lastSpace >= 0) {
        const rest = line.splice(lastSpace + 1);
        flush(line);
        const x0 = rest.length ? rest[0].x : 0;
        for (const r of rest) r.x -= x0;
        x -= x0; line = rest; lastSpace = -1;
      }
    }
    flush(line);
    lines[first].brk = p.brk;
  }
  let y = 0, maxW = 0;
  lines.forEach((l, i) => {
    y -= i ? l.h * (5 / 3) * (lineSpacing || 1) : l.h;
    l.y = y;
    maxW = Math.max(maxW, l.w);
  });
  return { lines, width: maxW, height: -y };
}
