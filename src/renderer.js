// WebGL2 çizici. Yalnızca görünüm değişince çizer; görünmeyen parçaları GPU'ya hiç göndermez.

import { say } from './i18n.js';

const COMMON = `#version 300 es
precision highp float; precision highp int;
uniform highp usampler2D uStyles; uniform sampler2D uLayers;
uniform vec4 uM; uniform vec2 uT; uniform int uRow; uniform int uTheme;
uvec4 styleAt(uint i) { i &= 0x7fffffffu; return texelFetch(uStyles, ivec2(int(i & 1023u), int(i >> 10)), 0); }
bool hidden(uvec4 s) { return texelFetch(uLayers, ivec2(int(s.g), uRow), 0).r < .5 || texelFetch(uLayers, ivec2(int(s.b), uRow), 0).g < .5; }
// Koyu zeminde rengin tonunu koruyup parlaklığını, zeminle karşıtlığı en az 3,6:1 olacak kadar yükseltir.
vec3 readable(vec3 c) {
  c = pow(c, vec3(2.2));
  float y = dot(c, vec3(.2126, .7152, .0722));
  if (y < .2368) {
    float want = .18 + .24 * y; // koyu tonlar birbirinden yine ayrılır
    c *= clamp(.45 / max(max(c.r, max(c.g, c.b)), 1e-4), 1., max(1., want / max(y, 1e-4))); // önce kendi tonunda parlat
    y = dot(c, vec3(.2126, .7152, .0722));
    c = mix(c, vec3(1.), max(0., want - y) / (1. - y)); // yetmezse beyaz kat
  }
  return pow(c, vec3(1. / 2.2));
}
// thin: çizgi ya da yazı. Dolgular üstlerindeki yazıyı bastırmasın diye daha az açılır.
vec4 colorOf(uvec4 s, bool thin) {
  vec3 c = vec3(float((s.r >> 16) & 255u), float((s.r >> 8) & 255u), float(s.r & 255u)) / 255.;
  float a = float(s.r >> 24) / 255., l = dot(c, vec3(.3, .59, .11));
  bool fg = (s.a & 0x10000u) != 0u;
  if (uTheme == 2) c = vec3(0.);
  else if (uTheme == 1) { if (fg) c = vec3(0.); else if (l > .5) c *= .5 / l; }
  else if (fg) c = vec3(.93);
  else if (thin) c = readable(c);
  else if (l < .22) c = mix(c, vec3(1.), .28);
  return vec4(c, a);
}
vec4 place(vec2 p) { return vec4(uM.xy * p.x + uM.zw * p.y + uT, 0., 1.); }
const vec4 OUT = vec4(2., 2., 2., 1.);
`;
const LINE_VS = `${COMMON}
layout(location=0) in vec3 aP; layout(location=1) in uint aS;
out float vU; flat out int vLt; flat out vec4 vC;
void main() { uvec4 s = styleAt(aS); vU = aP.z; vLt = int(s.a & 0xffffu); vC = colorOf(s, true); gl_Position = hidden(s) ? OUT : place(aP.xy); }`;
const LINE_FS = `#version 300 es
precision highp float; precision highp int;
in float vU; flat in int vLt; flat in vec4 vC; out vec4 o;
uniform sampler2D uLt; uniform float uLtK;
void main() {
  float u = vU * uLtK, px = fwidth(u);
  if (vLt > 0) {
    float T = texelFetch(uLt, ivec2(0, vLt), 0).r;
    if (T > px * 5.) {
      float t = mod(u, T), acc = 0.; int n = int(texelFetch(uLt, ivec2(1, vLt), 0).r);
      for (int i = 0; i < n; i++) {
        float d = texelFetch(uLt, ivec2(2 + i, vLt), 0).r;
        acc += d == 0. ? px * 1.5 : abs(d);
        if (t < acc) { if (d < 0.) discard; break; }
      }
    }
  }
  o = vC;
}`;
const FILL_VS = `${COMMON}
layout(location=0) in vec2 aP; layout(location=1) in uint aS; flat out vec4 vC;
void main() { uvec4 s = styleAt(aS); vC = colorOf(s, false);
  if (uTheme == 2 && (s.a & 0x10000u) == 0u) vC.rgb = vec3(.62); // siyah-beyazda dolgular üstündeki yazıyı örtmesin
  gl_Position = hidden(s) ? OUT : place(aP); }`;
const FILL_FS = `#version 300 es
precision mediump float; flat in vec4 vC; out vec4 o; void main() { o = vC; }`;
const TEXT_VS = `${COMMON}
layout(location=0) in vec2 aP; layout(location=1) in vec4 aXY; layout(location=2) in uvec4 aUV; layout(location=3) in uint aS;
uniform vec2 uAtlas; uniform vec2 uHalf; out vec2 vT; flat out vec4 vC;
void main() {
  uvec4 s = styleAt(aS); vec2 q = vec2(gl_VertexID & 1, gl_VertexID >> 1);
  vC = colorOf(s, true); vT = (vec2(aUV.xy) + vec2(q.x, 1. - q.y) * vec2(aUV.zw)) / uAtlas;
  vec2 h = (uM.xy * aXY.z + uM.zw * aXY.w) * uHalf;
  gl_Position = hidden(s) || dot(h, h) < 4. ? OUT : place(aP + aXY.xy * q.x + aXY.zw * q.y);
}`;
const TEXT_FS = `#version 300 es
precision highp float; in vec2 vT; flat in vec4 vC; out vec4 o; uniform sampler2D uTex;
void main() {
  // d: 12 atlas pikseli genişliğinde uzaklık alanı (2 x PAD). Küçük yazıda ince çizgiler kaybolmasın diye 4 örnek alınır.
  vec2 dx = dFdx(vT), dy = dFdy(vT), sz = vec2(textureSize(uTex, 0));
  float t = max(sqrt(abs(dx.x * dy.y - dx.y * dy.x) * sz.x * sz.y), .02), lod = max(0., log2(t * .5)), a = 0.;
  for (int i = 0; i < 4; i++) {
    vec2 q = vec2(float(i & 1), float(i >> 1)) * .5 - .25;
    a += clamp((textureLod(uTex, vT + dx * q.x + dy * q.y, lod).r - .502) * 12. / t + .5, 0., 1.);
  }
  a = min(1., a * .25 * (t > 2. ? 1.25 : 1.));
  if (a < .02) discard;
  o = vec4(vC.rgb, vC.a * a);
}`;

export const BACKGROUND = [[0.105, 0.122, 0.145], [1, 1, 1], [1, 1, 1]];

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    const gl = this.gl = canvas.getContext('webgl2', { antialias: true, alpha: false, depth: false, powerPreference: 'high-performance' });
    if (!gl) throw new Error(say('Bu tarayıcıda WebGL2 kapalı ya da desteklenmiyor. Güncel Chrome, Edge veya Firefox kullanın.'));
    this.theme = 0;
    this.gpu = [];
    this.init();
  }

  init() {
    const gl = this.gl;
    this.prog = { lines: this.program(LINE_VS, LINE_FS), fills: this.program(FILL_VS, FILL_FS), glyphs: this.program(TEXT_VS, TEXT_FS) };
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
  }

  program(vs, fs) {
    const gl = this.gl, p = gl.createProgram();
    for (const [t, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
      const s = gl.createShader(t);
      gl.shaderSource(s, src); gl.compileShader(s); gl.attachShader(p, s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(say('Gölgelendirici hatası: {0}', gl.getShaderInfoLog(s)));
    }
    gl.linkProgram(p);
    const u = {};
    for (let i = 0, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS) || 0; i < n; i++) { const { name } = gl.getActiveUniform(p, i); u[name] = gl.getUniformLocation(p, name); }
    return { p, u };
  }

  texture(unit, internal, w, h, format, type, data, linear) {
    const gl = this.gl, t = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, internal, w, h, 0, format, type, data);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    if (linear) { gl.generateMipmap(gl.TEXTURE_2D); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAX_LOD, 3); }
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, linear ? gl.LINEAR_MIPMAP_LINEAR : gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, linear ? gl.LINEAR : gl.NEAREST);
    this.textures.push(t);
    return t;
  }

  dispose() {
    const gl = this.gl;
    for (const s of this.gpu) for (const k in s) { gl.deleteBuffer(s[k].buffer); gl.deleteVertexArray(s[k].vao); }
    for (const t of this.textures || []) gl.deleteTexture(t);
    this.gpu = []; this.textures = [];
  }

  /** Sahneyi GPU'ya yükler. */
  load(scene) {
    const gl = this.gl;
    this.dispose();
    this.scene = scene;
    const rows = Math.max(1, Math.ceil(scene.styles.length / 4096)), st = new Uint32Array(rows * 4096);
    st.set(scene.styles);
    this.texture(0, gl.RGBA32UI, 1024, rows, gl.RGBA_INTEGER, gl.UNSIGNED_INT, st);
    this.vpRows = [];
    let row = 1;
    for (const s of scene.spaces) for (const v of s.viewports) { v.row = row++; this.vpRows.push(v); }
    this.layerRows = row;
    this.layerTex = this.texture(1, gl.RGBA8, scene.layers.length, row, gl.RGBA, gl.UNSIGNED_BYTE, null);
    this.updateLayers();
    this.texture(2, gl.R32F, 16, scene.ltypes.length / 16, gl.RED, gl.FLOAT, scene.ltypes);
    this.texture(3, gl.R8, scene.atlas.width, scene.atlas.height, gl.RED, gl.UNSIGNED_BYTE, scene.atlas.data, true);

    this.gpu = scene.spaces.map((s) => {
      const make = (d, words, attrs) => {
        const vao = gl.createVertexArray(), buffer = gl.createBuffer();
        gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        gl.bufferData(gl.ARRAY_BUFFER, d.data.subarray(0, d.n * words), gl.STATIC_DRAW);
        const o = { vao, buffer, attrs, stride: words * 4 };
        this.bindAttrs(o, 0);
        return o;
      };
      return {
        fills: make(s.fills, 3, [[2, 'f', 0], [1, 'u', 8]]),
        lines: make(s.lines, 4, [[3, 'f', 0], [1, 'u', 12]]),
        glyphs: make(s.glyphs, 9, [[2, 'f', 0], [4, 'f', 8], [4, 's', 24], [1, 'u', 32]]),
      };
    });
    gl.bindVertexArray(null);
    if (gl.getError() === gl.OUT_OF_MEMORY) throw new Error(say('Ekran kartı belleği bu çizim için yetmedi.'));
  }

  bindAttrs(o, first) {
    const gl = this.gl, inst = o.attrs.length === 4;
    o.attrs.forEach(([n, t, off], i) => {
      gl.enableVertexAttribArray(i);
      const at = first * o.stride + off;
      if (t === 'f') gl.vertexAttribPointer(i, n, gl.FLOAT, false, o.stride, at);
      else gl.vertexAttribIPointer(i, n, t === 'u' ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT, o.stride, at);
      if (inst) gl.vertexAttribDivisor(i, 1);
    });
  }

  /** R = katman görünür, G = katman dondurulmamış. Her görünüm penceresinin kendi satırı vardır. */
  updateLayers() {
    const gl = this.gl, L = this.scene.layers, n = L.length, d = new Uint8Array(n * this.layerRows * 4);
    for (let r = 0; r < this.layerRows; r++) { const frozen = r ? this.vpRows[r - 1].frozen : new Set(); L.forEach((l, i) => {
      const k = (r * n + i) * 4, vpFrozen = frozen.has(i);
      d[k] = l.off || l.frozen || vpFrozen ? 0 : 255; d[k + 1] = l.frozen || vpFrozen ? 0 : 255;
    }); }
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.layerTex);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, n, this.layerRows, gl.RGBA, gl.UNSIGNED_BYTE, d);
  }

  /** view: { x, y, s } — uzayın başlangıcına göre merkez ve birim başına aygıt pikseli. bold: çizgiler 3 piksel (çıktı için). */
  draw(index, view, bold = false) {
    this.offsets = bold ? [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]] : [[0, 0]];
    const gl = this.gl, W = this.canvas.width, H = this.canvas.height;
    gl.viewport(0, 0, W, H);
    gl.disable(gl.SCISSOR_TEST);
    gl.clearColor(...BACKGROUND[this.theme], 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    if (!this.scene || index < 0) return;
    const sx = 2 * view.s / W, sy = 2 * view.s / H, space = this.scene.spaces[index];
    this.pass(index, [sx, 0, 0, sy, -view.x * sx, -view.y * sy], 0, 1, [view.x - W / 2 / view.s, view.y - H / 2 / view.s, view.x + W / 2 / view.s, view.y + H / 2 / view.s]);

    const mi = this.scene.spaces.findIndex((s) => s.model);
    if (mi < 0) return;
    const O = this.scene.spaces[mi].origin, P = space.origin;
    for (const v of space.viewports) {
      const layer = this.scene.layers[v.layer];
      if (layer.frozen) continue;
      const px = (x) => (x - P[0] - view.x) * view.s + W / 2, py = (y) => (y - P[1] - view.y) * view.s + H / 2;
      const x0 = Math.max(0, Math.round(px(v.box[0]))), y0 = Math.max(0, Math.round(py(v.box[1]))), x1 = Math.min(W, Math.round(px(v.box[2]))), y1 = Math.min(H, Math.round(py(v.box[3])));
      if (x1 - x0 < 2 || y1 - y0 < 2) continue;
      const m = v.m, tx = m[0] * O[0] + m[2] * O[1] + m[4] - P[0], ty = m[1] * O[0] + m[3] * O[1] + m[5] - P[1];
      gl.enable(gl.SCISSOR_TEST); gl.scissor(x0, y0, x1 - x0, y1 - y0);
      // görünür model alanı: pencere köşelerinin ters dönüşümü
      const det = m[0] * m[3] - m[1] * m[2], r = [Infinity, Infinity, -Infinity, -Infinity];
      for (const [a, b] of [[x0, y0], [x1, y0], [x0, y1], [x1, y1]]) {
        const X = (a - W / 2) / view.s + view.x - tx, Y = (b - H / 2) / view.s + view.y - ty;
        const x = (m[3] * X - m[2] * Y) / det, y = (-m[1] * X + m[0] * Y) / det;
        r[0] = Math.min(r[0], x); r[1] = Math.min(r[1], y); r[2] = Math.max(r[2], x); r[3] = Math.max(r[3], y);
      }
      this.pass(mi, [m[0] * sx, m[1] * sy, m[2] * sx, m[3] * sy, (tx - view.x) * sx, (ty - view.y) * sy], v.row, this.scene.header.psltscale ? v.scale : 1, r);
    }
    gl.disable(gl.SCISSOR_TEST);
  }

  pass(index, M, row, ltK, rect) {
    const gl = this.gl, s = this.scene.spaces[index], g = this.gpu[index], W = this.canvas.width, H = this.canvas.height;
    for (const kind of ['fills', 'lines', 'glyphs']) {
      const d = s[kind];
      if (!d.n) continue;
      const { p, u } = this.prog[kind], o = g[kind];
      gl.useProgram(p);
      gl.uniform1i(u.uStyles, 0); gl.uniform1i(u.uLayers, 1);
      gl.uniform4f(u.uM, M[0], M[1], M[2], M[3]); gl.uniform2f(u.uT, M[4], M[5]);
      gl.uniform1i(u.uRow, row); gl.uniform1i(u.uTheme, this.theme);
      if (kind === 'lines') { gl.uniform1i(u.uLt, 2); gl.uniform1f(u.uLtK, ltK); }
      if (kind === 'glyphs') { gl.uniform1i(u.uTex, 3); gl.uniform2f(u.uAtlas, this.scene.atlas.width, this.scene.atlas.height); gl.uniform2f(u.uHalf, W / 2, H / 2); }
      gl.bindVertexArray(o.vao);
      const run = (first, n) => {
        if (kind === 'fills') { gl.drawArrays(gl.TRIANGLES, first, n); return; }
        if (kind === 'lines') {
          for (const [dx, dy] of this.offsets) { gl.uniform2f(u.uT, M[4] + dx * 2 / W, M[5] + dy * 2 / H); gl.drawArrays(gl.LINES, first, n); }
          return;
        }
        gl.bindBuffer(gl.ARRAY_BUFFER, o.buffer);
        this.bindAttrs(o, first);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, n);
      };
      let first = -1, count = 0;
      for (let c = d.chunks, i = 0; i < c.length; i += 6) {
        const vis = c[i + 2] <= rect[2] && c[i + 4] >= rect[0] && c[i + 3] <= rect[3] && c[i + 5] >= rect[1];
        if (vis) { if (first < 0) first = c[i]; count += c[i + 1]; }
        if (first >= 0 && (!vis || i + 6 >= c.length)) { run(first, count); first = -1; count = 0; }
      }
    }
    gl.bindVertexArray(null);
  }
}
