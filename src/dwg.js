// DWG okuma: LibreDWG (WebAssembly) -> dxf.js ile aynı "db" biçimi.
import { Dwg_Object_Type as K, LibreDwg, createModule } from '@mlightcad/libredwg-web';
import { say } from './i18n.js';
import { key } from './key.js';

let libPromise, readError = 0;

/** WASM modülünü bir kez yükler. `getWasm` ikili dosyayı ArrayBuffer olarak döndürür. */
export function loadLibreDwg(getWasm) {
  libPromise ||= (async () => {
    const wasmBinary = await getWasm();
    const mod = await createModule({ wasmBinary, locateFile: (f) => f, print() {}, printErr() {} });
    const read = mod.dwg_read_file; // kütüphane hata kodunu yalnızca konsola yazıyor; burada yakalanır
    mod.dwg_read_file = (name) => { const r = read(name); readError = r.error; return r; };
    return patchFields(LibreDwg.createByWasmInstance(mod));
  })();
  libPromise.catch(() => { libPromise = undefined; });
  return libPromise;
}

/** libredwg-web 0.9.16 düzeltmeleri: yanlış alan adı, bozuk çözülen Türkçe metinler ve tanınmayan ölçü türleri. */
function patchFields(lib) {
  const legacy = new TextDecoder('windows-1254');
  const fix = (v) => {
    if (typeof v.data === 'string' && v.bin && v.data.includes('\ufffd')) v.data = legacy.decode(v.bin);
    return v;
  };
  const entity = lib.dwg_dynapi_entity_value.bind(lib), sub = lib.dwg_dynapi_subclass_value.bind(lib);
  // Dönüştürücü 'twist_angle' istiyor, LibreDWG'de alanın adı VIEWTWIST: döndürülmüş görünüm pencereleri düz çıkıyordu.
  lib.dwg_dynapi_entity_value = (o, f) => fix(entity(o, f === 'twist_angle' ? 'VIEWTWIST' : f));
  lib.dwg_dynapi_subclass_value = (o, c, f) => fix(sub(o, c, f));
  // Yay uzunluğu ve kırık yarıçap ölçüleri de çizimini hazır blok olarak taşır; dönüştürücünün tanıdığı ölçüler gibi okunur.
  const type = lib.dwg_object_get_fixedtype.bind(lib), same = { [K.DWG_TYPE_ARC_DIMENSION]: K.DWG_TYPE_DIMENSION_RADIUS, [K.DWG_TYPE_LARGE_RADIAL_DIMENSION]: K.DWG_TYPE_DIMENSION_RADIUS };
  lib.dwg_object_get_fixedtype = (o) => { const t = type(o); return same[t] ?? t; };
  return lib;
}

/** Dönüştürücünün hiç haber vermeden atladığı nesne türleri */
const UNSUPPORTED = new Set(['POLYLINE_MESH', 'BODY', 'MPOLYGON', 'HELIX', 'RTEXT', 'PDFUNDERLAY', 'DWFUNDERLAY', 'DGNUNDERLAY', 'POINTCLOUDEX', 'NAVISWORKSMODEL', 'UNKNOWN_ENT']
  .map((n) => K['DWG_TYPE_' + n]));
function countUnsupported(lib, data) {
  const out = {};
  for (let i = 0, n = lib.dwg_get_num_objects(data); i < n; i++) {
    const o = lib.dwg_get_object(data, i), t = o && lib.dwg_object_get_fixedtype(o);
    if (!UNSUPPORTED.has(t)) continue;
    const name = lib.dwg_object_get_dxfname(o) || K[t]?.replace('DWG_TYPE_', '') || '?';
    out[name] = (out[name] || 0) + 1;
  }
  return out;
}

const DWG_VERSIONS = {
  AC1006: 'R10', AC1009: 'R12', AC1012: 'R13', AC1014: 'R14', AC1015: '2000', AC1018: '2004', AC1021: '2007', AC1024: '2010', AC1027: '2013', AC1032: '2018',
};
export const versionName = (magic) => DWG_VERSIONS[magic] || magic;

export function parseDwg(lib, buffer) {
  const data = lib.dwg_read_data(buffer, 0);
  if (!data) throw new Error(say('DWG dosyası okunamadı.'));
  let raw, skipped;
  try {
    raw = lib.convert(data);
    skipped = countUnsupported(lib, data);
  } finally {
    try { lib.dwg_free(data); } catch { /* bozuk dosyada bellek zaten worker ile birlikte bırakılır */ }
  }
  const db = normalize(raw);
  db.skipped = skipped;
  db.partial = readError >= 128; // LibreDWG: 128 ve üstü kritik hata (eksik bölüm, geçersiz veri …)
  return db;
}

function normalize(raw) {
  const { tables: T, objects: O, header: H } = raw;
  const db = { header: H || {}, layers: [], ltypes: new Map(), styles: new Map(), dimstyles: new Map(), blocks: new Map(), layouts: [], images: new Map() };

  for (const l of T.LAYER.entries) {
    const trueColor = l.colorIndex === 256;
    db.layers.push({ name: l.name, handle: l.handle, colorIndex: trueColor ? 7 : l.colorIndex, rgb: trueColor ? l.color : undefined, lineType: l.lineType, off: l.off, frozen: l.frozen });
  }
  for (const l of T.LTYPE.entries) db.ltypes.set(key(l.name), (l.pattern || []).map((p) => p.elementLength));
  for (const s of T.STYLE.entries) {
    db.styles.set(key(s.name), { font: s.font || s.extendedFont || '', widthFactor: s.widthFactor || 1, oblique: s.obliqueAngle || 0, fixedHeight: s.fixedTextHeight || 0 });
  }
  for (const d of T.DIMSTYLE.entries) {
    const k = d.DIMSCALE || 1;
    db.dimstyles.set(key(d.name), { arrow: (d.DIMASZ ?? 2.5) * k, text: (d.DIMTXT ?? 2.5) * k });
  }
  for (const i of O.IMAGEDEF) db.images.set(i.handle, i.fileName);

  const byHandle = new Map();
  for (const b of T.BLOCK_RECORD.entries) {
    let k = key(b.name);
    if (db.blocks.has(k)) k += '#' + b.handle; // ad çakışırsa hiçbir bloğu kaybetme
    db.blocks.set(k, { name: b.name, handle: b.handle, base: b.basePoint || { x: 0, y: 0 }, entities: b.entities.map(fixEntity), xref: b.flags & 12 ? b.name : undefined });
    byHandle.set(b.handle, k);
  }
  for (const l of O.LAYOUT) {
    const block = byHandle.get(l.paperSpaceTableId);
    if (block) db.layouts.push({ name: l.layoutName, order: l.tabOrder, block });
  }
  if (!db.layouts.some((l) => l.block === '*MODEL_SPACE')) db.layouts.push({ name: 'Model', order: -1, block: '*MODEL_SPACE' });
  return db;
}

function fixEntity(e) {
  if (e.type === 'LWPOLYLINE') e.closed = (e.flag & 512) !== 0; // LibreDWG ham DWG bayraklarını verir
  else if (e.type === 'POLYLINE2D' || e.type === 'POLYLINE3D') e.closed = (e.flag & 1) !== 0;
  else if (e.type === 'MLINE') e.closed = (e.flags & 2) !== 0;
  else if (e.type === 'SPLINE') { delete e.extrusionDirection; e.flag = e.flag & 4 ? 1 : 0; }
  else if (e.type === 'MULTILEADER') { e.textAttachment = e.textAttachmentPoint; e.arrowheadSize *= e.contentScale || 1; }
  else if (e.type === 'DIMENSION') e.angular = /Angular/.test(e.subclassMarker);
  return e;
}
