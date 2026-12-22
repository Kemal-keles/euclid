// node build.mjs [--serve]  ->  dist/ (PWA) + dist/euclid.html (tek dosya, internetsiz çalışır)
import { build, context } from 'esbuild';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { noEval } from './no-eval.mjs';

const { version, series } = JSON.parse(readFileSync('package.json', 'utf8'));
const WASM = 'node_modules/@mlightcad/libredwg-web/wasm/libredwg-web.wasm';
const serve = process.argv.includes('--serve');

rmSync('dist', { recursive: true, force: true });
mkdirSync('dist', { recursive: true });

const common = {
  bundle: true, minify: !serve, target: 'es2022', legalComments: 'none', logLevel: 'warning', charset: 'utf8',
  external: ['node:*'], define: { 'import.meta.url': 'self.location.href', __VERSION__: JSON.stringify(version), __SERIES__: JSON.stringify(series) },
};
const worker = { ...common, entryPoints: ['src/worker.js'], format: 'iife', outfile: 'dist/worker.js', plugins: [noEval] };
const app = { ...common, entryPoints: ['src/app.js'], format: 'iife', outfile: 'dist/app.js' };
await Promise.all([build(worker), build(app)]);

cpSync('public', 'dist', { recursive: true });
cpSync(WASM, 'dist/libredwg-web.wasm');
// Lisans metni ve kullanılan kitaplıkların bildirimleri yayınla birlikte dağıtılır.
const libre = JSON.parse(readFileSync('node_modules/@mlightcad/libredwg-web/package.json', 'utf8')).version;
const notice = `Euclid ${version} ${series} · GPL-3.0-or-later, garanti verilmez (no warranty) · kaynak kod ve lisans (source and licence): https://github.com/Kemal-keles/euclid
İçindekiler (includes): LibreDWG / libredwg-web ${libre} · GPL-3.0 · https://github.com/mlightcad/libredwg-web
earcut:
${readFileSync('node_modules/earcut/LICENSE', 'utf8').replace(/\r\n/g, '\n').trim()}`;
writeFileSync('dist/LICENSE.txt', `${notice}\n\n${'='.repeat(70)}\n\n${readFileSync('LICENSE', 'utf8')}`);
writeFileSync('dist/index.html', readFileSync('dist/index.html', 'utf8').replace('<head>', () => `<head>\n<!-- ${notice.replace(/--/g, '- -')} -->`));

const read = (f) => readFileSync(`dist/${f}`, 'utf8').replace(/\r\n/g, '\n'); // CSP özetleri satır sonuna duyarlıdır
const files = ['index.html', 'style.css', 'app.js', 'worker.js', 'libredwg-web.wasm', 'manifest.webmanifest', 'icon.svg'];
const sha256 = (data) => 'sha256-' + createHash('sha256').update(data).digest('base64');
// Her dosyanın özeti service worker'a yazılır: yayın sırasında eski ve yeni dosyalar birbirine karışamaz.
const sums = Object.fromEntries(files.map((f) => [f, sha256(readFileSync(`dist/${f}`))]));
const id = createHash('sha256').update(JSON.stringify(sums)).digest('hex').slice(0, 12);
writeFileSync('dist/sw.js', read('sw.js').replace('__CACHE__', `euclid-${id}`).replace('__FILES__', () => JSON.stringify({ './': sums['index.html'], ...sums })));

// Tek dosyalık sürüm: her şey HTML'in içinde, ağ erişimi CSP ile tümüyle kapalı.
const inline = (s) => s.replace(/<\/(script|style)/gi, '<\\/$1').replace(/<!--/g, '<\\!--');
const css = read('style.css'), js = inline(read('app.js'));
const html = read('index.html')
  .replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/, () => `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src '${sha256(js)}' 'wasm-unsafe-eval'; worker-src blob:; style-src '${sha256(css)}'; img-src data: blob:; base-uri 'none'; form-action 'none'">`)
  .replace(/<link rel="manifest"[^>]*>\s*/, '')
  .replace(/<link rel="icon"[^>]*>/, () => `<link rel="icon" href="data:image/svg+xml;base64,${Buffer.from(read('icon.svg')).toString('base64')}">`)
  .replace(/<link rel="stylesheet"[^>]*>/, () => `<style>${css}</style>`)
  .replace(/<script src="app.js"[^>]*><\/script>/, () => [
    `<script type="text/plain" id="worker-src">${inline(read('worker.js'))}</script>`,
    `<script type="text/plain" id="wasm-gz">${gzipSync(readFileSync(WASM), { level: 9 }).toString('base64')}</script>`,
    `<script>${js}</script>`,
  ].join('\n'));
writeFileSync('dist/euclid.html', html);
console.log(`dist/ hazır — Euclid ${version} ${series}, tek dosya: ${(html.length / 1048576).toFixed(1)} MB`);

if (serve) {
  const ctx = await context({ ...app, entryPoints: [], outfile: undefined, outdir: 'dist' });
  const { port } = await ctx.serve({ servedir: 'dist', port: 5173, host: '127.0.0.1' });
  console.log(`http://localhost:${port}`);
}
