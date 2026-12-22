// Hızlı DXF okuyucu (metin + ikili). Çıktısı dwg.js ile aynı "db" biçimidir:
// { header, layers[], ltypes: Map, styles: Map, dimstyles: Map, blocks: Map, layouts[] }
// Açılar her zaman radyandır; kapalı çoklu çizgilerde `closed: true` bulunur.

import { say } from './i18n.js';
import { key } from './key.js';

const RAD = Math.PI / 180;
const POW10 = Array.from({ length: 23 }, (_, i) => 10 ** i);
const BINARY_SENTINEL = 'AutoCAD Binary DXF';

// Grup kodu -> değer türü: 0 metin, 1 ondalık, 2 tamsayı
const KIND = new Uint8Array(1072);
const fill = (a, b, k) => KIND.fill(k, a, b + 1);
fill(10, 59, 1); fill(60, 99, 2); fill(110, 149, 1); fill(160, 179, 2);
fill(210, 239, 1); fill(270, 299, 2); fill(370, 389, 2); fill(400, 409, 2);
fill(420, 429, 2); fill(440, 459, 2); fill(460, 469, 1);
fill(1010, 1059, 1); fill(1060, 1071, 2);

const CODEPAGES = {
  ANSI_1250: 'windows-1250', ANSI_1251: 'windows-1251', ANSI_1252: 'windows-1252',
  ANSI_1253: 'windows-1253', ANSI_1254: 'windows-1254', ANSI_1255: 'windows-1255',
  ANSI_1256: 'windows-1256', ANSI_1257: 'windows-1257', ANSI_1258: 'windows-1258',
  ANSI_874: 'windows-874', ANSI_932: 'shift_jis', ANSI_936: 'gbk', ANSI_949: 'euc-kr', ANSI_950: 'big5',
};

class Reader {
  constructor(bytes) {
    this.b = bytes;
    this.p = 0;
    this.code = -1;
    this.val = '';
    this.back = false;
    this.decoder = new TextDecoder('utf-8');
    this.legacy = new TextDecoder('windows-1254');
    let head = '';
    for (let i = 0; i < 18 && i < bytes.length; i++) head += String.fromCharCode(bytes[i]);
    this.binary = head === BINARY_SENTINEL;
    if (this.binary) {
      this.p = 22;
      this.dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      this.wide = bytes[23] === 0; // R13+: iki baytlık grup kodları
    } else if (bytes[0] === 0xef && bytes[1] === 0xbb) this.p = 3;
  }

  setEncoding(name) {
    try { this.decoder = new TextDecoder(name); } catch { /* utf-8 kalsın */ }
  }

  unread() { this.back = true; }

  next() {
    if (this.back) { this.back = false; return true; }
    return this.binary ? this.nextBinary() : this.nextText();
  }

  nextText() {
    const b = this.b, n = b.length;
    let p = this.p;
    while (p < n && b[p] <= 32) p++;
    if (p >= n) return false;
    let code = 0, neg = false;
    if (b[p] === 45) { neg = true; p++; }
    for (; p < n && b[p] >= 48 && b[p] <= 57; p++) code = code * 10 + b[p] - 48;
    while (p < n && b[p] !== 10 && b[p] !== 13) p++;
    if (b[p] === 13 && b[p + 1] === 10) p++;
    p++;
    let s = p;
    while (p < n && b[p] !== 10 && b[p] !== 13) p++;
    let e = p;
    if (b[p] === 13 && b[p + 1] === 10) p++;
    this.p = p + 1;
    this.code = neg ? -code : code;
    const kind = code < 1072 ? KIND[code] : 0;
    if (kind === 0) this.val = this.str(s, e);
    else {
      while (s < e && b[s] <= 32) s++;
      while (e > s && b[e - 1] <= 32) e--;
      this.val = this.num(s, e);
      if (kind === 2) this.val = Math.trunc(this.val);
    }
    return true;
  }

  str(s, e) {
    const b = this.b;
    if (e - s < 48) {
      let out = '', i = s;
      for (; i < e && b[i] < 128; i++) out += String.fromCharCode(b[i]);
      if (i === e) return out;
    }
    const raw = b.subarray(s, e), t = this.decoder.decode(raw);
    return this.decoder.encoding === 'utf-8' && t.includes('\ufffd') ? this.legacy.decode(raw) : t;
  }

  num(s, e) {
    const b = this.b;
    let i = s, neg = false, m = 0, digits = 0, frac = 0, dot = false;
    if (b[i] === 45) { neg = true; i++; } else if (b[i] === 43) i++;
    for (; i < e; i++) {
      const c = b[i];
      if (c >= 48 && c <= 57) {
        m = m * 10 + c - 48;
        if (m > 0) digits++;
        if (dot) frac++;
      } else if (c === 46 && !dot) dot = true;
      else break;
    }
    if (i === e && digits <= 15 && frac <= 22) {
      const v = frac ? m / POW10[frac] : m;
      return neg ? -v : v;
    }
    let t = '';
    for (i = s; i < e; i++) t += String.fromCharCode(b[i]);
    const v = parseFloat(t);
    return Number.isFinite(v) ? v : 0;
  }

  nextBinary() {
    const { b, dv } = this, n = b.length;
    if (this.p + 1 >= n) return false;
    let code;
    if (this.wide) { code = dv.getInt16(this.p, true); this.p += 2; }
    else {
      code = b[this.p++];
      if (code === 255) { code = dv.getInt16(this.p, true); this.p += 2; }
    }
    this.code = code;
    if ((code >= 310 && code <= 319) || code === 1004) { this.p += 1 + (b[this.p] || 0); this.val = ''; return true; }
    const kind = code >= 0 && code < 1072 ? KIND[code] : 0;
    if (kind === 0) {
      let e = this.p;
      while (e < n && b[e] !== 0) e++;
      this.val = this.str(this.p, e);
      this.p = e + 1;
      return true;
    }
    const size = kind === 1 || (code >= 160 && code <= 169) ? 8
      : code >= 290 && code <= 299 ? 1
        : (code >= 90 && code <= 99) || (code >= 420 && code <= 429) || (code >= 440 && code <= 459) || code === 1071 ? 4 : 2;
    if (this.p + size > n) return false;
    if (kind === 1) this.val = dv.getFloat64(this.p, true);
    else if (size === 8) this.val = Number(dv.getBigInt64(this.p, true));
    else if (size === 4) this.val = dv.getInt32(this.p, true);
    else if (size === 2) this.val = dv.getInt16(this.p, true);
    else this.val = b[this.p];
    this.p += size;
    return true;
  }
}

/** Bir nesnenin grup kodları; tekrarlı kodlar için sıralı erişim sağlar. */
class Tags {
  constructor() { this.c = []; this.v = []; }
  get(code, def) {
    const i = this.c.indexOf(code);
    return i < 0 ? def : this.v[i];
  }
  /** `subclass` işaretinden sonraki ilk değer. */
  after(subclass, code, def) {
    let on = false;
    for (let i = 0; i < this.c.length; i++) {
      if (this.c[i] === 100) on = this.v[i] === subclass;
      else if (on && this.c[i] === code) return this.v[i];
    }
    return def;
  }
  all(code) { return this.v.filter((_, i) => this.c[i] === code); }
  pt(code, def = 0) { return { x: this.get(code, def), y: this.get(code + 10, def), z: this.get(code + 20, 0) }; }
  has(code) { return this.c.includes(code); }
}

function readTags(r, stopAtEmbedded = true) {
  const t = new Tags();
  let skip = false, embedded = false;
  while (r.next()) {
    const c = r.code;
    if (c === 0) { r.unread(); break; }
    if (c === 102) { skip = typeof r.val === 'string' && r.val.startsWith('{'); continue; }
    if (c === 101) { embedded = stopAtEmbedded; continue; }
    if (skip || c >= 999 || c < 0) continue;
    if (embedded) { (t.emb ||= new Tags()).c.push(c); t.emb.v.push(r.val); continue; }
    t.c.push(c); t.v.push(r.val);
  }
  return t;
}

const extrusion = (t) => (t.has(210) || t.has(220) || t.has(230) ? { x: t.get(210, 0), y: t.get(220, 0), z: t.get(230, 1) } : undefined);

function common(type, t) {
  const e = { type, handle: t.get(5, ''), layer: t.get(8, '0') };
  const col = t.get(62), rgb = t.get(420), lt = t.get(6), sc = t.get(48), ext = extrusion(t);
  e.colorIndex = col === undefined ? 256 : col;
  if (rgb !== undefined) e.color = rgb & 0xffffff;
  if (lt) e.lineType = lt;
  if (sc) e.lineTypeScale = sc;
  const tr = t.get(440);
  if (tr !== undefined && (tr >>> 24) === 2) { e.transparency = tr & 255; e.transparencyType = 3; }
  if (t.get(60, 0) === 1) e.isVisible = false;
  if (t.get(67, 0) === 1) e.isInPaperSpace = true;
  if (ext) e.extrusionDirection = ext;
  return e;
}

function textBase(t) {
  return {
    text: t.all(3).join('') + t.get(1, ''), startPoint: t.pt(10), endPoint: t.has(11) ? t.pt(11) : undefined,
    textHeight: t.get(40, 0), rotation: t.get(50, 0) * RAD, xScale: t.get(41, 0), obliqueAngle: t.get(51, 0) * RAD,
    styleName: t.get(7, 'STANDARD'), generationFlag: t.get(71, 0), halign: t.get(72, 0), valign: t.get(73, 0),
    extrusionDirection: extrusion(t),
  };
}

function hatch(e, t) {
  const { c, v } = t;
  e.patternName = t.get(2, ''); e.solidFill = t.get(70, 0); e.hatchStyle = t.get(75, 0);
  e.boundaryPaths = []; e.definitionLines = [];
  if (t.get(450, 0) === 1) {
    e.gradientFlag = 1;
    e.gradientColors = t.all(421).map((rgb) => ({ rgb }));
  }
  let i = c.indexOf(91);
  if (i < 0) return e;
  const paths = v[i++];
  const take = (code, def = 0) => (c[i] === code ? v[i++] : def);
  const pt = (code) => ({ x: take(code), y: take(code + 10) });
  for (let k = 0; k < paths && c[i] === 92; k++) {
    const flag = take(92), path = { boundaryPathTypeFlag: flag };
    if (flag & 2) {
      const bulge = take(72); path.isClosed = !!take(73, 1);
      const n = take(93); path.vertices = [];
      for (let j = 0; j < n && c[i] === 10; j++) {
        const p = pt(10);
        p.bulge = take(42);
        if (!bulge) p.bulge = 0;
        path.vertices.push(p);
      }
    } else {
      const n = take(93); path.edges = [];
      for (let j = 0; j < n && c[i] === 72; j++) {
        const type = take(72);
        if (type === 1) path.edges.push({ type, start: pt(10), end: pt(11) });
        else if (type === 2) path.edges.push({ type, center: pt(10), radius: take(40), startAngle: take(50) * RAD, endAngle: take(51) * RAD, isCCW: !!take(73, 1) });
        else if (type === 3) path.edges.push({ type, center: pt(10), end: pt(11), lengthOfMinorAxis: take(40), startAngle: take(50) * RAD, endAngle: take(51) * RAD, isCCW: !!take(73, 1) });
        else if (type === 4) {
          const s = { type, degree: take(94), isRational: take(73), isPeriodic: !!take(74), knots: [], controlPoints: [], fitDatum: [] };
          const nk = take(95), nc = take(96);
          for (let q = 0; q < nk && c[i] === 40; q++) s.knots.push(take(40));
          for (let q = 0; q < nc && c[i] === 10; q++) { const p = pt(10); p.weight = take(42, 1); s.controlPoints.push(p); }
          const nf = take(97, 0);
          // 97, düzenleme noktası sayısı ya da yolun kaynak nesne sayısı olabilir.
          if (c[i] === 11) for (let q = 0; q < nf && c[i] === 11; q++) s.fitDatum.push(pt(11));
          else if (nf) i--;
          if (c[i] === 12) pt(12);
          if (c[i] === 13) pt(13);
          path.edges.push(s);
        } else break;
      }
    }
    if (c[i] === 97) i++;
    while (c[i] === 330) i++;
    e.boundaryPaths.push(path);
  }
  i = c.indexOf(78, i);
  if (i >= 0) {
    const n = v[i++];
    for (let k = 0; k < n && c[i] === 53; k++) {
      const d = { angle: take(53) * RAD, base: { x: take(43), y: take(44) }, offset: { x: take(45), y: take(46) }, dashLengths: [] };
      const nd = take(79);
      for (let j = 0; j < nd && c[i] === 49; j++) d.dashLengths.push(take(49));
      e.definitionLines.push(d);
    }
  }
  return e;
}

function multileader(e, t) {
  const { c, v } = t;
  e.leaderSections = []; e.leaderLineType = 1; e.landingEnabled = true;
  let mode = 0, sec, line; // 0 dış, 1 içerik, 2 lider, 3 lider çizgisi
  for (let i = 0; i < c.length; i++) {
    const k = c[i], x = v[i], p = () => ({ x, y: v[i + 1], z: v[i + 2] || 0 });
    if (k === 300 && x.startsWith('CONTEXT_DATA')) mode = 1;
    else if (k === 302 && x.startsWith('LEADER')) { mode = 2; sec = { leaderLines: [] }; e.leaderSections.push(sec); }
    else if (k === 304 && mode === 2) { mode = 3; line = { vertices: [] }; sec.leaderLines.push(line); }
    else if (k === 305 && mode === 3) mode = 2;
    else if (k === 303 && mode === 2) mode = 1;
    else if (k === 301 && mode === 1) mode = 0;
    else if (mode === 0) {
      if (k === 170) e.leaderLineType = x; else if (k === 290) e.landingEnabled = x !== 0; else if (k === 172) e.contentType = x; else if (k === 42) e.arrowheadSize ??= x;
    } else if (mode === 3) { if (k === 10) line.vertices.push(p()); }
    else if (mode === 2) {
      if (k === 10) { sec.lastLeaderLinePoint = p(); sec.lastLeaderLinePointSet = true; }
      else if (k === 11) { sec.doglegVector = p(); sec.doglegVectorSet = true; }
      else if (k === 40) sec.doglegLength = x;
    } else if (mode === 1) {
      if (k === 40) e.contentScale = x;
      else if (k === 41) e.textHeight = x;
      else if (k === 140) e.arrowheadSize = x;
      else if (k === 290) e.hasMText = !!x;
      else if (k === 304) e.textContent = x;
      else if (k === 12) e.textAnchor = p();
      else if (k === 13) e.textDirection = p();
      else if (k === 42) e.textRotation = x;
      else if (k === 43) e.textWidth = x;
      else if (k === 171) e.textAttachment = x;
      else if (k === 296) e.hasBlock = !!x;
      else if (k === 341) (e.blockContent ||= {}).blockContentId = x;
      else if (k === 15) (e.blockContent ||= {}).position = p();
      else if (k === 16) (e.blockContent ||= {}).scale = p();
      else if (k === 46) (e.blockContent ||= {}).rotation = x;
    }
  }
  return e;
}

/** Tek nesneyi okur; okuyucu nesnenin `0` satırını yeni geçmiştir. */
function readEntity(r, type) {
  const t = readTags(r, type !== 'ACAD_TABLE');
  const e = common(type, t);
  switch (type) {
    case 'LINE': e.startPoint = t.pt(10); e.endPoint = t.pt(11); break;
    case 'CIRCLE': e.center = t.pt(10); e.radius = t.get(40, 0); break;
    case 'ARC': e.center = t.pt(10); e.radius = t.get(40, 0); e.startAngle = t.get(50, 0) * RAD; e.endAngle = t.get(51, 0) * RAD; break;
    case 'ELLIPSE':
      e.center = t.pt(10); e.majorAxisEndPoint = t.pt(11); e.axisRatio = t.get(40, 1);
      e.startAngle = t.get(41, 0); e.endAngle = t.get(42, Math.PI * 2); break;
    case 'POINT': e.position = t.pt(10); break;
    case 'LWPOLYLINE': {
      e.closed = (t.get(70, 0) & 1) === 1; e.constantWidth = t.get(43, 0); e.elevation = t.get(38, 0);
      const vs = e.vertices = []; let q;
      for (let i = 0; i < t.c.length; i++) {
        const x = t.v[i];
        switch (t.c[i]) {
          case 10: vs.push(q = { x, y: 0, bulge: 0 }); break;
          case 20: if (q) q.y = x; break;
          case 40: if (q) q.startWidth = x; break;
          case 41: if (q) q.endWidth = x; break;
          case 42: if (q) q.bulge = x; break;
        }
      }
      break;
    }
    case 'POLYLINE': {
      const f = t.get(70, 0);
      e.type = f & 8 ? 'POLYLINE3D' : 'POLYLINE2D';
      e.flag = f; e.closed = (f & 1) === 1; e.elevation = t.get(30, 0);
      e.startWidth = t.get(40, 0); e.endWidth = t.get(41, 0);
      e.meshMVertexCount = t.get(71, 0); e.meshNVertexCount = t.get(72, 0);
      e.vertices = [];
      while (r.next()) {
        if (r.code !== 0) continue;
        if (r.val !== 'VERTEX') { if (r.val === 'SEQEND') readTags(r); else r.unread(); break; }
        const s = readTags(r), p = s.pt(10);
        p.bulge = s.get(42, 0); p.flag = s.get(70, 0);
        p.startWidth = s.get(40, e.startWidth); p.endWidth = s.get(41, e.endWidth);
        if (s.has(71)) { p.polyfaceIndex0 = s.get(71, 0); p.polyfaceIndex1 = s.get(72, 0); p.polyfaceIndex2 = s.get(73, 0); p.polyfaceIndex3 = s.get(74, 0); }
        e.vertices.push(p);
      }
      break;
    }
    case 'SPLINE': {
      e.flag = t.get(70, 0); e.degree = t.get(71, 3); e.knots = t.all(40);
      e.weights = t.all(41); e.controlPoints = []; e.fitPoints = [];
      for (let i = 0; i < t.c.length; i++) {
        if (t.c[i] === 10) e.controlPoints.push({ x: t.v[i], y: t.v[i + 1], z: 0 });
        else if (t.c[i] === 11) e.fitPoints.push({ x: t.v[i], y: t.v[i + 1], z: 0 });
      }
      delete e.extrusionDirection; // spline noktaları zaten WCS'dedir
      break;
    }
    case 'SOLID': case 'TRACE': case '3DFACE':
      e.corner1 = t.pt(10); e.corner2 = t.pt(11); e.corner3 = t.pt(12);
      e.corner4 = t.has(13) ? t.pt(13) : e.corner3; e.flag = t.get(70, 0); break;
    case 'TEXT': Object.assign(e, textBase(t)); break;
    case 'ATTRIB': case 'ATTDEF': {
      e.text = textBase(t); e.tag = t.get(2, ''); e.flags = t.get(70, 0);
      e.text.valign = t.get(74, 0);
      break;
    }
    case 'MTEXT':
      e.text = t.all(3).join('') + t.get(1, ''); e.insertionPoint = t.pt(10); e.textHeight = t.get(40, 0);
      e.rectWidth = t.get(41, 0); e.attachmentPoint = t.get(71, 1); e.styleName = t.get(7, 'STANDARD');
      e.lineSpacing = t.get(44, 1); e.rotation = t.get(50, 0) * RAD;
      if (t.has(11)) e.direction = t.pt(11);
      if (t.emb?.get(71, 0)) Object.assign(e, { columnType: t.emb.get(71), rectHeight: t.emb.get(41, 0), columnHeightCount: t.emb.get(72, 0), columnWidth: t.emb.get(44, 0), columnGutter: t.emb.get(45, 0), columnAutoHeight: t.emb.get(73, 0), columnHeights: t.emb.all(46) });
      break;
    case 'INSERT': {
      e.name = t.get(2, ''); e.insertionPoint = t.pt(10);
      e.xScale = t.get(41, 1); e.yScale = t.get(42, 1); e.rotation = t.get(50, 0) * RAD;
      e.columnCount = t.get(70, 1); e.rowCount = t.get(71, 1); e.columnSpacing = t.get(44, 0); e.rowSpacing = t.get(45, 0);
      e.attribs = [];
      if (t.get(66, 0) === 1) {
        while (r.next()) {
          if (r.code !== 0) continue;
          if (r.val === 'ATTRIB') e.attribs.push(readEntity(r, 'ATTRIB'));
          else { if (r.val === 'SEQEND') readTags(r); else r.unread(); break; }
        }
      }
      break;
    }
    case 'DIMENSION': case 'ARC_DIMENSION': case 'LARGE_RADIAL_DIMENSION':
      e.type = 'DIMENSION'; if (t.has(12)) e.insertionPoint = t.pt(12);
      e.name = t.get(2, ''); e.definitionPoint = t.pt(10); e.textPoint = t.pt(11); e.dimensionType = t.get(70, 0);
      e.text = t.get(1, ''); e.measurement = t.get(42); e.styleName = t.get(3, 'STANDARD');
      e.subDefinitionPoint1 = t.pt(13); e.subDefinitionPoint2 = t.pt(14); e.rotationAngle = t.get(50, 0) * RAD;
      e.angular = type === 'DIMENSION' && [2, 5].includes(e.dimensionType & 15); break;
    case 'LEADER':
      e.styleName = t.get(3, 'STANDARD'); e.isArrowheadEnabled = t.get(71, 1) !== 0; e.isSpline = t.get(72, 0) === 1; e.vertices = [];
      for (let i = 0; i < t.c.length; i++) if (t.c[i] === 10) e.vertices.push({ x: t.v[i], y: t.v[i + 1], z: 0 });
      delete e.extrusionDirection;
      break;
    case 'MULTILEADER': case 'MLEADER': e.type = 'MULTILEADER'; multileader(e, t); break;
    case 'HATCH': hatch(e, t); break;
    case 'MLINE': {
      e.vertices = []; let q, ln;
      e.closed = (t.get(71, 0) & 2) === 2;
      for (let i = 0; i < t.c.length; i++) {
        const k = t.c[i], x = t.v[i], p = () => ({ x, y: t.v[i + 1], z: 0 });
        if (k === 11) e.vertices.push(q = { vertex: p(), lines: [] });
        else if (q && k === 12) q.vertexDirection = p();
        else if (q && k === 13) q.miterDirection = p();
        else if (q && k === 74) q.lines.push(ln = { segmentParams: [] });
        else if (ln && k === 41) ln.segmentParams.push(x);
      }
      break;
    }
    case 'VIEWPORT':
      e.viewportCenter = t.pt(10); e.width = t.get(40, 0); e.height = t.get(41, 0); e.status = t.get(68, 1); e.viewportId = t.get(69, 0);
      e.displayCenter = t.pt(12); e.viewDirection = t.has(16) ? t.pt(16) : { x: 0, y: 0, z: 1 }; e.targetPoint = t.pt(17);
      e.viewHeight = t.get(45, 0); e.viewTwistAngle = t.get(51, 0) * RAD; e.statusBitFlags = t.get(90, 0);
      e.frozenLayerIds = [...t.all(331), ...t.all(341)]; break;
    case 'IMAGE': case 'WIPEOUT':
      e.position = t.pt(10); e.uPixel = t.pt(11); e.vPixel = t.pt(12); e.imageSize = { x: t.get(13, 0), y: t.get(23, 0) }; e.imageDefHandle = t.get(340, ''); break;
    case 'RAY': case 'XLINE': e.firstPoint = t.pt(10); e.unitDirection = t.pt(11); break;
    case 'OLE2FRAME': e.leftUpPoint = t.pt(10); e.rightDownPoint = t.pt(11); break;
    case 'ACAD_TABLE':
      e.name = t.get(2, ''); e.startPoint = t.pt(10); e.directionVector = t.has(11) ? t.pt(11) : { x: 1, y: 0, z: 0 };
      e.blockRecordHandle = t.get(343, ''); break;
    case 'TOLERANCE': e.text = t.get(1, ''); e.insertionPoint = t.pt(10); e.xAxisDirection = t.has(11) ? t.pt(11) : { x: 1, y: 0, z: 0 }; break;
  }
  return e;
}

function readEntities(r, out, end) {
  while (r.next()) {
    if (r.code !== 0) continue;
    if (r.val === end || r.val === 'ENDSEC' || r.val === 'EOF') return;
    if (r.val) out.push(readEntity(r, r.val));
  }
}

export function parseDxf(buffer) {
  const r = new Reader(buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer));
  const db = { header: Object.create(null), layers: [], ltypes: new Map(), styles: new Map(), dimstyles: new Map(), blocks: new Map(), layouts: [], images: new Map() };
  const entities = [], recordNames = new Map(), rawLayouts = [];
  let sections = 0;

  while (r.next()) {
    if (r.code !== 0 || r.val !== 'SECTION') continue;
    if (!r.next()) break;
    sections++;
    const section = r.val;
    if (section === 'HEADER') readHeader(r, db);
    else if (section === 'TABLES') readTables(r, db, recordNames);
    else if (section === 'BLOCKS') readBlocks(r, db);
    else if (section === 'ENTITIES') readEntities(r, entities, 'ENDSEC');
    else if (section === 'OBJECTS') readObjects(r, db, rawLayouts);
  }
  if (!sections) throw new Error(say('Geçerli bir DXF dosyası değil.'));
  db.partial = !String.fromCharCode(...r.b.subarray(-64)).includes('EOF'); // sonu olmayan dosya yarım inmiş demektir

  const block = (name) => {
    const k = key(name);
    if (!db.blocks.has(k)) db.blocks.set(k, { name, handle: '', base: { x: 0, y: 0 }, entities: [] });
    return db.blocks.get(k);
  };
  const model = block('*Model_Space'), paper = block('*Paper_Space');
  for (const e of entities) (e.isInPaperSpace ? paper : model).entities.push(e);
  for (const l of rawLayouts) {
    const name = recordNames.get(l.record);
    if (name) db.layouts.push({ name: l.name, order: l.order, block: key(name) });
  }
  if (!db.layouts.length) {
    db.layouts.push({ name: 'Model', order: 0, block: '*MODEL_SPACE' });
    if (paper.entities.length) db.layouts.push({ name: 'Layout1', order: 1, block: '*PAPER_SPACE' });
  }
  return db;
}

function readHeader(r, db) {
  let name = '';
  while (r.next()) {
    if (r.code === 0) return;
    if (r.code === 9) { name = r.val.slice(1); continue; }
    if (r.code === 10) db.header[name] = { x: r.val, y: 0 };
    else if (r.code === 20 && db.header[name]) db.header[name].y = r.val;
    else if (r.code !== 30) db.header[name] = r.val;
    // R2007'den eski dosyalar yerel kod sayfası kullanır (Türkçe: ANSI_1254).
    if (name === 'DWGCODEPAGE') { const cp = CODEPAGES[String(r.val).toUpperCase()]; if (cp) r.legacy = new TextDecoder(cp); }
    if ((name === 'DWGCODEPAGE' || name === 'ACADVER') && db.header.ACADVER) {
      const cp = CODEPAGES[String(db.header.DWGCODEPAGE || '').toUpperCase()];
      r.setEncoding(db.header.ACADVER < 'AC1021' ? cp || 'windows-1254' : 'utf-8');
    }
  }
}

function readTables(r, db, recordNames) {
  while (r.next()) {
    if (r.code !== 0) continue;
    const type = r.val;
    if (type === 'ENDSEC' || type === 'EOF') return;
    if (type === 'TABLE' || type === 'ENDTAB') continue;
    const t = readTags(r), name = t.get(2, '');
    if (type === 'LAYER') {
      const c = t.get(62, 7), f = t.get(70, 0), rgb = t.get(420);
      db.layers.push({ name, handle: t.get(5, ''), colorIndex: Math.abs(c) || 7, rgb: rgb === undefined ? undefined : rgb & 0xffffff, lineType: t.get(6, 'Continuous'), off: c < 0, frozen: (f & 1) === 1 });
    } else if (type === 'LTYPE') db.ltypes.set(key(name), t.all(49));
    else if (type === 'STYLE') db.styles.set(key(name), { font: t.get(3, ''), widthFactor: t.get(41, 1) || 1, oblique: t.get(50, 0) * RAD, fixedHeight: t.get(40, 0) });
    else if (type === 'DIMSTYLE') db.dimstyles.set(key(name), { arrow: t.get(41, 2.5) * (t.get(40, 1) || 1), text: t.get(140, 2.5) * (t.get(40, 1) || 1) });
    else if (type === 'BLOCK_RECORD') recordNames.set(t.get(5, ''), name);
  }
}

function readBlocks(r, db) {
  while (r.next()) {
    if (r.code !== 0) continue;
    if (r.val === 'ENDSEC' || r.val === 'EOF') return;
    if (r.val !== 'BLOCK') continue;
    const t = readTags(r), name = t.get(2, '');
    const b = { name, handle: t.get(330, ''), base: t.pt(10), entities: [], xref: t.get(70, 0) & 4 ? t.get(1, '') || name : undefined };
    readEntities(r, b.entities, 'ENDBLK');
    db.blocks.set(key(name), b);
  }
}

function readObjects(r, db, layouts) {
  while (r.next()) {
    if (r.code !== 0) continue;
    if (r.val === 'ENDSEC' || r.val === 'EOF') return;
    if (r.val === 'LAYOUT') {
      const t = readTags(r);
      layouts.push({ name: t.after('AcDbLayout', 1, 'Layout'), order: t.after('AcDbLayout', 71, 0), record: t.after('AcDbLayout', 330, '') });
    } else if (r.val === 'IMAGEDEF') {
      const t = readTags(r);
      db.images.set(t.get(5, ''), t.get(1, ''));
    }
  }
}
