// node build.mjs [--serve]  ->  dist/ (PWA) + dist/hizli-dwg.html (tek dosya, internetsiz çalışır)
import { build, context } from 'esbuild';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';

const { version } = JSON.parse(readFileSync('package.json', 'utf8'));
const WASM = 'node_modules/@mlightcad/libredwg-web/wasm/libredwg-web.wasm';
const serve = process.argv.includes('--serve');

rmSync('dist', { recursive: true, force: true });
mkdirSync('dist', { recursive: true });

const common = {
  bundle: true, minify: !serve, target: 'es2022', legalComments: 'none', logLevel: 'warning', charset: 'utf8',
  external: ['node:*'], define: { 'import.meta.url': 'self.location.href', __VERSION__: JSON.stringify(version) },
};
const worker = { ...common, entryPoints: ['src/worker.js'], format: 'iife', outfile: 'dist/worker.js' };
const app = { ...common, entryPoints: ['src/app.js'], format: 'iife', outfile: 'dist/app.js' };
await Promise.all([build(worker), build(app)]);

cpSync('public', 'dist', { recursive: true });
cpSync(WASM, 'dist/libredwg-web.wasm');
cpSync('LICENSE', 'dist/LICENSE.txt'); // GPL: lisans metni yayınla birlikte dağıtılır

const read = (f) => readFileSync(`dist/${f}`, 'utf8');
const files = ['index.html', 'style.css', 'app.js', 'worker.js', 'libredwg-web.wasm', 'manifest.webmanifest', 'icon.svg'];
const hash = createHash('sha256');
for (const f of files) hash.update(readFileSync(`dist/${f}`));
writeFileSync('dist/sw.js', read('sw.js').replace('__CACHE__', `hizli-dwg-${hash.digest('hex').slice(0, 12)}`).replace('__FILES__', JSON.stringify(['./', ...files])));

// Tek dosyalık sürüm: her şey HTML'in içinde, ağ erişimi CSP ile tümüyle kapalı.
const inline = (s) => s.replace(/<\/(script|style)/gi, '<\\/$1').replace(/<!--/g, '<\\!--');
const html = read('index.html')
  .replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/, () => `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' blob:; worker-src blob:; style-src 'unsafe-inline'; img-src data: blob:; connect-src 'none'">`)
  .replace(/<link rel="manifest"[^>]*>\s*/, '')
  .replace(/<link rel="icon"[^>]*>/, () => `<link rel="icon" href="data:image/svg+xml;base64,${Buffer.from(read('icon.svg')).toString('base64')}">`)
  .replace(/<link rel="stylesheet"[^>]*>/, () => `<style>${read('style.css')}</style>`)
  .replace(/<script src="app.js"[^>]*><\/script>/, () => [
    `<script type="text/plain" id="worker-src">${inline(read('worker.js'))}</script>`,
    `<script type="text/plain" id="wasm-gz">${gzipSync(readFileSync(WASM), { level: 9 }).toString('base64')}</script>`,
    `<script>${inline(read('app.js'))}</script>`,
  ].join('\n'));
writeFileSync('dist/hizli-dwg.html', html);
console.log(`dist/ hazır — v${version}, tek dosya: ${(html.length / 1048576).toFixed(1)} MB`);

if (serve) {
  const ctx = await context({ ...app, entryPoints: [], outfile: undefined, outdir: 'dist' });
  const { port } = await ctx.serve({ servedir: 'dist', port: 5173, host: '127.0.0.1' });
  console.log(`http://localhost:${port}`);
}
