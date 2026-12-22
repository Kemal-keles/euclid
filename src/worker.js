// Dosya okuma ve geometri hazırlama arayüzü dondurmasın diye burada çalışır.
import { parseDxf } from './dxf.js';
import { loadLibreDwg, parseDwg, versionName } from './dwg.js';
import { buildScene } from './build.js';
import { say, setLang } from './i18n.js';

// Çizimler yabancı veridir. Çözücüde bir açık çıksa bile dışarı veri gönderememeli, sitenin önbelleğine de
// yazamamalı: gereken her şeyi ana sayfa gönderdiği için bu kapılar iş başlamadan kapatılır (ağı ayrıca CSP de kapatır).
for (const name of ['fetch', 'XMLHttpRequest', 'WebSocket', 'WebSocketStream', 'WebTransport', 'EventSource', 'importScripts', 'caches', 'indexedDB', 'BroadcastChannel', 'Worker', 'SharedWorker',
  'webkitRequestFileSystem', 'webkitRequestFileSystemSync', 'webkitResolveLocalFileSystemURL', 'webkitResolveLocalFileSystemSyncURL']) {
  for (let o = self; o; o = Object.getPrototypeOf(o)) Reflect.deleteProperty(o, name);
}

for (let o = navigator; o; o = Object.getPrototypeOf(o)) for (const name of ['storage', 'storageBuckets', 'serviceWorker']) Reflect.deleteProperty(o, name);

let gotWasm;
const wasm = new Promise((done) => { gotWasm = done; });
const getWasm = async () => {
  const bin = await wasm;
  if (!bin) throw new Error(say('DWG çözücü yüklenemedi. Sayfayı yenileyip yeniden deneyin.'));
  return bin;
};
const progress = (text, ratio) => postMessage({ type: 'progress', text, ratio });

self.onmessage = async ({ data }) => {
  if (data.type === 'wasm') {
    gotWasm(data.wasm);
    loadLibreDwg(getWasm).catch(() => { /* asıl hata dosya açılırken bildirilir */ });
    return;
  }
  try {
    const { buffer } = data;
    setLang(data.lang);
    if (buffer.byteLength < 6) throw new Error(say('Dosya boş ya da eksik.'));
    const magic = String.fromCharCode(...new Uint8Array(buffer, 0, 6));
    let db, version;
    if (/^(AC\d{4}|AC\d\.\d|MC0\.0)/.test(magic)) {
      version = `DWG ${versionName(magic)}`;
      progress(say('DWG çözülüyor…'), 0.1);
      const lib = await loadLibreDwg(getWasm);
      db = parseDwg(lib, buffer);
      if (![...db.blocks.values()].some((b) => b.entities.length)) throw new Error(say('Bu DWG dosyası ({0}) okunamadı: içinde çizim nesnesi bulunamadı. Dosya bozuk ya da sürümü desteklenmiyor olabilir.', versionName(magic)));
    } else if (magic.startsWith('%PDF')) throw new Error(say('Bu bir PDF dosyası; DWG veya DXF seçin.'));
    else {
      progress(say('DXF okunuyor…'), 0.1);
      db = parseDxf(buffer);
      version = `DXF ${versionName(db.header.ACADVER) || ''}`.trim();
    }
    progress(say('Çizim hazırlanıyor…'), 0.5);
    const scene = buildScene(db, progress);
    scene.version = version;
    scene.partial = db.partial;
    const transfer = [scene.styles.buffer, scene.ltypes.buffer, scene.atlas.data.buffer];
    for (const s of scene.spaces) for (const k of ['lines', 'fills', 'glyphs']) transfer.push(s[k].data.buffer);
    postMessage({ type: 'scene', scene }, transfer);
  } catch (err) {
    console.error(err);
    const msg = /memory|allocation|array (buffer )?length/i.test(String(err?.message)) ? say('Dosya bu cihazın belleğine sığmadı.') : err?.message || String(err);
    postMessage({ type: 'error', message: msg });
  }
};
