// Dosya okuma ve geometri hazırlama arayüzü dondurmasın diye burada çalışır.
import { parseDxf } from './dxf.js';
import { loadLibreDwg, parseDwg, versionName } from './dwg.js';
import { buildScene } from './build.js';

let embeddedWasm; // tek dosyalık sürümde ana sayfa gönderir

const getWasm = async () => {
  if (embeddedWasm) return embeddedWasm;
  const res = await fetch(new URL('libredwg-web.wasm', self.location.href));
  if (!res.ok) throw new Error(`DWG çözücü yüklenemedi (HTTP ${res.status}).`);
  return res.arrayBuffer();
};
const progress = (text, ratio) => postMessage({ type: 'progress', text, ratio });

self.onmessage = async ({ data }) => {
  if (data.type === 'warm') {
    embeddedWasm = data.wasm;
    loadLibreDwg(getWasm).catch(() => { /* asıl hata dosya açılırken bildirilir */ });
    return;
  }
  try {
    const { buffer } = data;
    if (buffer.byteLength < 6) throw new Error('Dosya boş ya da eksik.');
    const magic = String.fromCharCode(...new Uint8Array(buffer, 0, 6));
    let db, version;
    if (/^(AC\d{4}|AC\d\.\d|MC0\.0)/.test(magic)) {
      version = `DWG ${versionName(magic)}`;
      progress('DWG çözülüyor…', 0.1);
      const lib = await loadLibreDwg(getWasm);
      db = parseDwg(lib, buffer);
      if (![...db.blocks.values()].some((b) => b.entities.length)) throw new Error(`Bu DWG dosyası (${versionName(magic)}) okunamadı: içinde çizim nesnesi bulunamadı. Dosya bozuk ya da sürümü desteklenmiyor olabilir.`);
    } else if (magic.startsWith('%PDF')) throw new Error('Bu bir PDF dosyası; DWG veya DXF seçin.');
    else {
      progress('DXF okunuyor…', 0.1);
      db = parseDxf(buffer);
      version = `DXF ${versionName(db.header.ACADVER) || ''}`.trim();
    }
    progress('Çizim hazırlanıyor…', 0.5);
    const scene = buildScene(db, progress);
    scene.version = version;
    scene.partial = db.partial;
    const transfer = [scene.styles.buffer, scene.ltypes.buffer, scene.atlas.data.buffer];
    for (const s of scene.spaces) for (const k of ['lines', 'fills', 'glyphs']) transfer.push(s[k].data.buffer);
    postMessage({ type: 'scene', scene }, transfer);
  } catch (err) {
    console.error(err);
    const msg = /memory|allocation|array (buffer )?length/i.test(String(err?.message)) ? 'Dosya bu cihazın belleğine sığmadı.' : err?.message || String(err);
    postMessage({ type: 'error', message: msg });
  }
};
