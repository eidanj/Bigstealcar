// Big Steal Car — every texture in the game is painted here on HTML5 canvases (no image files).
import * as THREE from 'three';
import { rng } from './util.js';

let ANISO = 8;
export function setAnisotropy(a) { ANISO = a; }
// texture resolution: Low paints at 1x, everything else at 2x (sharper bricks, cracks and grain up close)
let TS = 2;
export function setTexQuality(q) { TS = q === 'low' ? 1 : 2; }
export function texScale() { return TS; }

export function cv(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return [c, c.getContext('2d', { willReadFrequently: true })]; }
export function tex(c, { repeat = true, color = true } = {}) {
  const t = new THREE.CanvasTexture(c);
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = color ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = ANISO; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter;
  t.needsUpdate = true; return t;
}

// ---------- tileable value noise ----------
function makeNoise(n, seed) {
  const r = rng(seed); const g = new Float32Array(n * n); for (let i = 0; i < g.length; i++) g[i] = r();
  const at = (x, y) => g[((y % n + n) % n) * n + ((x % n + n) % n)];
  return (x, y) => { // x,y in lattice units, wraps every n
    const xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
    const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
    const a = at(xi, yi), b = at(xi + 1, yi), c = at(xi, yi + 1), d = at(xi + 1, yi + 1);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  };
}
function fbm(noise, x, y, oct, base) { let s = 0, a = 0.5, f = 1, t = 0; for (let o = 0; o < oct; o++) { s += a * noise(x * f, y * f); t += a; a *= 0.5; f *= 2; } return s / t; }

// height field -> tangent-space normal map
function normalFromHeight(h, w, hgt, strength) {
  const [c, x] = cv(w, hgt); const img = x.createImageData(w, hgt); const d = img.data;
  for (let j = 0; j < hgt; j++) for (let i = 0; i < w; i++) {
    const l = h[j * w + ((i - 1 + w) % w)], r = h[j * w + ((i + 1) % w)];
    const u = h[((j - 1 + hgt) % hgt) * w + i], dn = h[((j + 1) % hgt) * w + i];
    let nx = (l - r) * strength, ny = (u - dn) * strength, nz = 1; const len = Math.hypot(nx, ny, nz);
    const k = (j * w + i) * 4; d[k] = (nx / len * 0.5 + 0.5) * 255; d[k + 1] = (ny / len * 0.5 + 0.5) * 255; d[k + 2] = (nz / len * 0.5 + 0.5) * 255; d[k + 3] = 255;
  }
  x.putImageData(img, 0, 0); return tex(c, { color: false });
}

// ---------- ground ----------
export function asphalt() {
  const N0 = 512, N = N0 * TS, nz = makeNoise(64, 11), nz2 = makeNoise(16, 12), nz3 = makeNoise(128, 13);
  const [c, x] = cv(N, N); const img = x.createImageData(N, N); const d = img.data; const h = new Float32Array(N * N);
  const [rc, rx] = cv(N, N); const rimg = rx.createImageData(N, N); const rd = rimg.data;
  const r = rng(5);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const u = i / TS, v0 = j / TS;
    const fine = r(); const mid = fbm(nz, u / 8, v0 / 8, 3); const big = nz2(u / 32, v0 / 32); const grit = nz3(u / 2.2, v0 / 2.2);
    let v = 50 + mid * 22 + (fine - 0.5) * 24 - big * 10 + (grit - 0.5) * 14;
    if (fine > 0.982) v += 38 + grit * 20; // light aggregate showing through
    else if (fine < 0.012) v -= 22; // a stone has come out (ravelling)
    const k = (j * N + i) * 4; d[k] = v * 0.98; d[k + 1] = v; d[k + 2] = v * 1.04; d[k + 3] = 255;
    h[j * N + i] = fine * 0.5 + mid + grit * 0.35 - (fine < 0.012 ? 0.6 : 0);
    const rough = 200 + (fine - 0.5) * 40 - big * 50; rd[k] = 0; rd[k + 1] = rough; rd[k + 2] = 0; rd[k + 3] = 255;
  }
  x.putImageData(img, 0, 0); rx.putImageData(rimg, 0, 0); x.scale(TS, TS); rx.scale(TS, TS);
  // hairline cracks that branch, alligator cracking in a few tired patches, sealed "tar snakes" and old stains
  const crack = (px, py, ang, len, w, depth) => {
    for (let s2 = 0; s2 < len; s2++) {
      const nx = px + Math.cos(ang) * 6, ny = py + Math.sin(ang) * 6; x.strokeStyle = `rgba(8,8,10,${0.42 - depth * 0.1})`; x.lineWidth = w;
      x.beginPath(); x.moveTo(px, py); x.lineTo(nx, ny); x.stroke(); px = nx; py = ny; ang += (r() - 0.5) * 0.9;
      if (depth < 2 && r() < 0.12) crack(px, py, ang + (r() < 0.5 ? 1 : -1) * (0.6 + r() * 0.6), 3 + r() * 8, Math.max(0.5, w * 0.7), depth + 1);
    }
  };
  for (let k = 0; k < 12; k++) crack(r() * N0, r() * N0, r() * 6.3, 8 + r() * 22, 0.9, 0);
  for (let k = 0; k < 2; k++) { // alligator: a little net of short cracks
    const cx0 = r() * N0, cy0 = r() * N0; for (let q = 0; q < 22; q++) crack(cx0 + (r() - 0.5) * 50, cy0 + (r() - 0.5) * 36, r() * 6.3, 2 + r() * 3, 0.7, 1);
  }
  for (let k = 0; k < 3; k++) {
    let px = r() * N0, py = r() * N0, ang = r() * 6.3; x.beginPath(); rx.beginPath(); x.moveTo(px, py); rx.moveTo(px, py);
    for (let s2 = 0; s2 < 24; s2++) { px += Math.cos(ang) * 9; py += Math.sin(ang) * 9; ang += (r() - 0.5) * 0.7; x.lineTo(px, py); rx.lineTo(px, py); }
    x.strokeStyle = 'rgba(10,10,12,0.7)'; x.lineWidth = 3 + r() * 2.5; x.lineJoin = 'round'; x.stroke(); rx.strokeStyle = 'rgb(0,165,0)'; rx.lineWidth = 6; rx.lineJoin = 'round'; rx.stroke();
  }
  x.fillStyle = 'rgba(18,18,20,0.14)'; for (let k = 0; k < 7; k++) { x.beginPath(); x.ellipse(r() * N0, r() * N0, 14 + r() * 40, 9 + r() * 24, r() * 3, 0, 7); x.fill(); }
  for (let k = 0; k < 5; k++) { const ox = r() * N0, oy = r() * N0, rr = 5 + r() * 12; const g = x.createRadialGradient(ox, oy, 0, ox, oy, rr); g.addColorStop(0, 'rgba(10,9,8,0.5)'); g.addColorStop(0.7, 'rgba(14,12,10,0.25)'); g.addColorStop(1, 'rgba(14,12,10,0)'); x.fillStyle = g; x.beginPath(); x.ellipse(ox, oy, rr, rr * (0.6 + r() * 0.4), r() * 3, 0, 7); x.fill(); rx.fillStyle = 'rgba(0,120,0,0.5)'; rx.beginPath(); rx.ellipse(ox, oy, rr * 0.7, rr * 0.5, 0, 0, 7); rx.fill(); } // oil drips (a bit glossier)
  return { map: tex(c), normalMap: normalFromHeight(h, N, N, 1.6), roughnessMap: tex(rc, { color: false }) };
}

export function laneWear() {
  const W = 64, H = 1024; const [c, x] = cv(W, H); const img = x.createImageData(W, H); const d = img.data; const nz = makeNoise(64, 401), r = rng(402);
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const u = i / (W - 1), v = j / (H - 1), ends = Math.max(0, 1 - Math.min(v, 1 - v) / 0.09);
    const n = fbm(nz, i / 3, j / 40, 3), streak = fbm(nz, i / 1.2 + 9, j / 90, 2);
    const track = Math.max(0, 1 - Math.abs(Math.abs(u - 0.5) - 0.22) / 0.075); const tr = track * track * (3 - 2 * track);
    const oil = Math.max(0, 1 - Math.abs(u - 0.5) / 0.09) * (0.35 + 0.65 * Math.min(1, Math.max(0, (n - 0.45) * 3))) * (0.45 + ends * 1.2);
    const a = Math.min(1, tr * (0.26 + 0.16 * streak) + oil * 0.42 + ends * 0.08 * n);
    const k = (j * W + i) * 4; d[k] = d[k + 1] = 14; d[k + 2] = 16; d[k + 3] = a * 255;
  }
  x.putImageData(img, 0, 0); const t = tex(c, { repeat: false }); return t;
}

// tileable world-space noise for breaking up repeating textures in shaders:
// R: soft large blobs  G: medium blobs  B: fine  A: blotchy stains
export function noiseTex() {
  const N = 256; const [c, x] = cv(N, N); const img = x.createImageData(N, N); const d = img.data;
  const a = makeNoise(4, 301), b = makeNoise(8, 302), f = makeNoise(32, 303), g = makeNoise(16, 304);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const k = (j * N + i) * 4;
    d[k] = fbm(a, i / 64, j / 64, 4) * 255; d[k + 1] = fbm(b, i / 32, j / 32, 4) * 255; d[k + 2] = fbm(f, i / 8, j / 8, 3) * 255;
    d[k + 3] = Math.min(1, Math.max(0, (fbm(g, i / 16, j / 16, 4) - 0.52) * 4)) * 255;
  }
  x.putImageData(img, 0, 0); return tex(c, { color: false });
}

export function detailTex() {
  const N = 256; const r = rng(77), nz = makeNoise(32, 78), nz2 = makeNoise(64, 79); const hh = new Float32Array(N * N);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) hh[j * N + i] = fbm(nz, i / 4, j / 4, 3) * 0.55 + nz2(i / 1.5, j / 1.5) * 0.3 + r() * 0.15;
  for (let k = 0; k < 420; k++) { const cx = r() * N, cy = r() * N, rr = 1 + r() * 3.5, hgt = 0.25 + r() * 0.4; // little stones
    for (let j = Math.floor(cy - rr); j <= cy + rr; j++) for (let i = Math.floor(cx - rr); i <= cx + rr; i++) { const dd = Math.hypot(i - cx, j - cy) / rr; if (dd < 1) { const q = ((j + N) % N) * N + ((i + N) % N); hh[q] += hgt * Math.sqrt(1 - dd * dd); } } }
  const [c, x] = cv(N, N); const img = x.createImageData(N, N); const d = img.data;
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const l = hh[j * N + ((i - 1 + N) % N)], rr = hh[j * N + ((i + 1) % N)], u = hh[((j - 1 + N) % N) * N + i], dn = hh[((j + 1) % N) * N + i];
    const k = (j * N + i) * 4; d[k] = Math.max(0, Math.min(255, 128 + (l - rr) * 180)); d[k + 1] = Math.max(0, Math.min(255, 128 + (u - dn) * 180));
    d[k + 2] = Math.max(0, Math.min(255, 128 + (hh[j * N + i] - 0.65) * 160)); d[k + 3] = Math.max(0, Math.min(255, hh[j * N + i] * 160));
  }
  x.putImageData(img, 0, 0); return tex(c, { color: false });
}

export function concrete(slabs = 2, tone = 150) {
  const N0 = 512, N = N0 * TS, nz = makeNoise(32, 21), nz2 = makeNoise(64, 23), nz3 = makeNoise(128, 24); const r = rng(22);
  const [c, x] = cv(N, N); const img = x.createImageData(N, N); const d = img.data; const h = new Float32Array(N * N);
  const step = N0 / slabs; const slabTone = []; for (let k = 0; k < slabs * slabs; k++) slabTone.push((r() - 0.5) * 14);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const u = i / TS, v0 = j / TS;
    const n = fbm(nz, u / 16, v0 / 16, 4), broom = (fbm(nz2, u / 1.5, v0 / 14, 2) - 0.5) * 10, pore = nz3(u / 1.4, v0 / 1.4);
    const jx = u % step, jy = v0 % step, e = Math.min(jx, jy, step - jx, step - jy); const joint = e < 2.5;
    let v = tone + (n - 0.5) * 30 + (r() - 0.5) * 10 + broom + slabTone[Math.floor(v0 / step) * slabs + Math.floor(u / step)] - (pore > 0.8 ? (pore - 0.8) * 60 : 0);
    if (joint) v -= 48; else if (e < 9) v -= (9 - e) * 1.6; // dirt collects along the joints
    const k = (j * N + i) * 4; d[k] = v; d[k + 1] = v * 0.99; d[k + 2] = v * 0.955; d[k + 3] = 255;
    h[j * N + i] = joint ? 0 : 0.5 + n * 0.25 + broom * 0.008 + (e < 4 ? -0.15 : 0) - (pore > 0.8 ? 0.2 : 0);
  }
  x.putImageData(img, 0, 0); x.scale(TS, TS);
  x.fillStyle = 'rgba(60,55,50,0.09)'; for (let k = 0; k < 12; k++) { x.beginPath(); x.ellipse(r() * N0, r() * N0, 8 + r() * 40, 6 + r() * 26, r() * 3, 0, 7); x.fill(); }
  x.fillStyle = 'rgba(70,60,40,0.07)'; for (let k = 0; k < 6; k++) { x.beginPath(); x.ellipse(r() * N0, r() * N0, 20 + r() * 50, 14 + r() * 30, r() * 3, 0, 7); x.fill(); } // old drink spills
  for (let k = 0; k < 30; k++) { x.fillStyle = `rgba(${40 + r() * 30},${40 + r() * 30},${40 + r() * 30},${0.35 + r() * 0.3})`; x.beginPath(); x.ellipse(r() * N0, r() * N0, 1.5 + r() * 2.5, 1.2 + r() * 2, 0, 0, 7); x.fill(); } // gum
  if (slabs > 1) for (let q = 0; q < 2; q++) { x.strokeStyle = 'rgba(28,28,28,0.55)'; x.lineWidth = 0.8; let px = step * (0.2 + q), py = step * (q + r() * 0.6); x.beginPath(); x.moveTo(px, py); for (let s2 = 0; s2 < 12; s2++) { px += 5 + r() * 6; py += (r() - 0.5) * 9; x.lineTo(px, py); } x.stroke(); }
  // a chipped corner on a slab
  if (slabs > 1) { x.fillStyle = 'rgba(40,38,36,0.4)'; x.beginPath(); x.moveTo(step - 1, step - 14); x.lineTo(step - 9, step - 6); x.lineTo(step - 12, step - 1); x.lineTo(step - 1, step - 1); x.fill(); }
  return { map: tex(c), normalMap: normalFromHeight(h, N, N, 2.2) };
}

export function grass() {
  const N0 = 512, N = N0 * TS, nz = makeNoise(32, 31), nz2 = makeNoise(8, 33); const r = rng(32);
  const [c, x] = cv(N, N); const img = x.createImageData(N, N); const d = img.data; const h = new Float32Array(N * N);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const u = i / TS, v0 = j / TS;
    const n = fbm(nz, u / 12, v0 / 12, 4); const f = r(); const dry = Math.max(0, nz2(u / 64, v0 / 64) - 0.55) * 2.2; // tired, yellowing patches
    const k = (j * N + i) * 4; d[k] = 52 + n * 40 + f * 22 + dry * 50; d[k + 1] = 96 + n * 58 + f * 30 + dry * 18; d[k + 2] = 34 + n * 20 + f * 10 + dry * 8; d[k + 3] = 255;
    h[j * N + i] = f * 0.7 + n;
  }
  x.putImageData(img, 0, 0); x.scale(TS, TS);
  for (let k = 0; k < 2600 * TS; k++) { x.strokeStyle = `rgba(${120 + r() * 60},${160 + r() * 60},${70 + r() * 30},0.35)`; x.lineWidth = 0.7; const px = r() * N0, py = r() * N0; x.beginPath(); x.moveTo(px, py); x.lineTo(px + (r() - 0.5) * 4, py - 4 - r() * 6); x.stroke(); }
  for (let k = 0; k < 40; k++) { x.fillStyle = `rgba(${70 + r() * 30},${55 + r() * 20},${35},${0.25 + r() * 0.2})`; x.beginPath(); x.ellipse(r() * N0, r() * N0, 1 + r() * 3, 1 + r() * 2, r() * 3, 0, 7); x.fill(); } // bare earth, leaves
  return { map: tex(c), normalMap: normalFromHeight(h, N, N, 1.2) };
}

export function gravel() {
  const N0 = 256, N = N0 * TS; const r = rng(41), nz = makeNoise(16, 44); const [c, x] = cv(N, N); const img = x.createImageData(N, N); const d = img.data;
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const k = (j * N + i); const n = fbm(nz, i / TS / 16, j / TS / 16, 3); const v = 88 + r() * 60 + (n - 0.5) * 30; d[k * 4] = v; d[k * 4 + 1] = v * 0.98; d[k * 4 + 2] = v * 0.94; d[k * 4 + 3] = 255; }
  x.putImageData(img, 0, 0); x.scale(TS, TS);
  for (let k = 0; k < 4; k++) { x.fillStyle = `rgba(20,20,22,${0.35 + r() * 0.3})`; x.beginPath(); const px = r() * N0, py = r() * N0; x.ellipse(px, py, 8 + r() * 22, 5 + r() * 14, r() * 3, 0, 7); x.fill(); } // tar patches
  for (let k = 0; k < 3; k++) { const px = r() * N0, py = r() * N0, rr = 18 + r() * 30; const g = x.createRadialGradient(px, py, rr * 0.6, px, py, rr); g.addColorStop(0, 'rgba(60,55,45,0.0)'); g.addColorStop(0.85, 'rgba(60,55,45,0.22)'); g.addColorStop(1, 'rgba(60,55,45,0)'); x.fillStyle = g; x.beginPath(); x.arc(px, py, rr, 0, 7); x.fill(); } // dried puddle rings
  return tex(c);
}

export function sand() {
  const N = 256; const r = rng(42); const nz = makeNoise(16, 43); const [c, x] = cv(N, N); const img = x.createImageData(N, N); const d = img.data;
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { const n = fbm(nz, i / 16, j / 16, 3); const v = 190 + n * 40 + r() * 20; const k = (j * N + i) * 4; d[k] = v; d[k + 1] = v * 0.9; d[k + 2] = v * 0.7; d[k + 3] = 255; }
  x.putImageData(img, 0, 0); return tex(c);
}

// ---------- building facades ----------
// Every style returns map / emissiveMap / rm (G = roughness, B = metalness) plus the world size of one tile.
const LIT = ['#ffd9a0', '#ffe8c2', '#fff1d6', '#cfe3ff', '#ffc98a', '#e8f0ff'];
function litWindow(e, r, x0, y0, w, h) {
  if (!r.chance(0.36)) return;
  const col = r.pick(LIT); const g = e.createLinearGradient(0, y0, 0, y0 + h);
  g.addColorStop(0, col); g.addColorStop(1, shade(col, 0.55)); e.fillStyle = g; e.fillRect(x0, y0, w, h);
  if (r.chance(0.35)) { e.fillStyle = 'rgba(0,0,0,0.35)'; for (let y = y0 + 2; y < y0 + h; y += 5) e.fillRect(x0, y, w, 2); } // blinds
  if (r.chance(0.3)) { e.fillStyle = 'rgba(0,0,0,0.5)'; e.fillRect(x0 + w * r(), y0 + h * 0.4, w * 0.2, h * 0.6); } // silhouette of furniture
}
function shade(hex, k) { if (hex.length === 4) hex = '#' + hex[1] + hex[1] + hex[2] + hex[2] + hex[3] + hex[3]; const n = parseInt(hex.slice(1), 16); const r = ((n >> 16) & 255) * k, g = ((n >> 8) & 255) * k, b = (n & 255) * k; return `rgb(${r | 0},${g | 0},${b | 0})`; }
function rmFill(x, rough, metal) { x.fillStyle = `rgb(0,${Math.round(rough * 255)},${Math.round(metal * 255)})`; }

export function facade(style, seed = 1) {
  const N = 512; const r = rng(seed * 97 + style.length * 13);
  const [c, x] = cv(N * TS, N * TS), [ec, e] = cv(N, N), [mc, m] = cv(N, N); x.scale(TS, TS);
  e.fillStyle = '#000'; e.fillRect(0, 0, N, N);
  let tileW = 12, tileH = 14.4;
  const nz = makeNoise(32, seed + 3);
  const nzf = makeNoise(128, seed + 5);
  const grime = () => { // vertical streaks + noise, and fine pitting/grain in the material itself
    const NN = N * TS; const img = x.getImageData(0, 0, NN, NN); const d = img.data;
    for (let j = 0; j < NN; j++) for (let i = 0; i < NN; i++) { const k = (j * NN + i) * 4; const u = i / TS, v = j / TS; const n = (fbm(nz, u / 20, v / 40, 3) - 0.5) * 26 + (nzf(u / 1.6, v / 1.6) - 0.5) * 12; d[k] += n; d[k + 1] += n; d[k + 2] += n; }
    x.putImageData(img, 0, 0);
  };
  if (style === 'glass' || style === 'teal') {
    const cols = 4, rows = 4, bw = N / cols, fh = N / rows;
    const top = style === 'teal' ? '#3f7f86' : '#4b6c8c', bot = style === 'teal' ? '#1e4a50' : '#1c3047';
    for (let fy = 0; fy < rows; fy++) for (let bx = 0; bx < cols; bx++) {
      const x0 = bx * bw, y0 = fy * fh;
      const g = x.createLinearGradient(0, y0, 0, y0 + fh); g.addColorStop(0, top); g.addColorStop(1, bot); x.fillStyle = g; x.fillRect(x0, y0, bw, fh);
      x.fillStyle = `rgba(255,255,255,${0.03 + r() * 0.06})`; x.fillRect(x0, y0, bw, fh);
      rmFill(m, 0.06, 0.92); m.fillRect(x0, y0, bw, fh);
      litWindow(e, r, x0 + 4, y0 + 4, bw - 8, fh - 22);
    }
    x.fillStyle = style === 'teal' ? '#20343a' : '#222a35'; rmFill(m, 0.5, 0.3);
    for (let fy = 0; fy < rows; fy++) { x.fillRect(0, fy * fh + fh - 18, N, 18); m.fillRect(0, fy * fh + fh - 18, N, 18); }
    x.fillStyle = '#9aa4ae'; rmFill(m, 0.35, 0.9);
    for (let bx = 0; bx <= cols; bx++) { x.fillRect(bx * bw - 3, 0, 6, N); m.fillRect(bx * bw - 3, 0, 6, N); }
    for (let bx = 0; bx < cols; bx++) { x.fillStyle = 'rgba(160,170,180,0.6)'; x.fillRect(bx * bw + bw / 2 - 1, 0, 2, N); }
    tileW = 12; tileH = 14.4;
  } else if (style === 'office') {
    x.fillStyle = '#cdbfa6'; x.fillRect(0, 0, N, N); grime(); rmFill(m, 0.85, 0); m.fillRect(0, 0, N, N);
    const cols = 4, rows = 4, bw = N / cols, fh = N / rows;
    for (let fy = 0; fy < rows; fy++) for (let bx = 0; bx < cols; bx++) {
      const x0 = bx * bw + 22, y0 = fy * fh + 26, w = bw - 44, h = fh - 54;
      x.fillStyle = '#efe9dd'; x.fillRect(x0 - 5, y0 - 5, w + 10, h + 10);
      const g = x.createLinearGradient(0, y0, 0, y0 + h); g.addColorStop(0, '#41566a'); g.addColorStop(1, '#1d2731'); x.fillStyle = g; x.fillRect(x0, y0, w, h);
      x.fillStyle = '#efe9dd'; x.fillRect(x0 + w / 2 - 2, y0, 4, h); x.fillStyle = '#b5a68c'; x.fillRect(x0 - 8, y0 + h + 5, w + 16, 7);
      rmFill(m, 0.08, 0.7); m.fillRect(x0, y0, w, h);
      litWindow(e, r, x0, y0, w, h);
    }
    tileW = 12; tileH = 14;
  } else if (style === 'brick') {
    x.fillStyle = '#6f5a50'; x.fillRect(0, 0, N, N);
    for (let y = 0, row = 0; y < N; y += 12, row++) for (let bx = (row % 2) * -16; bx < N; bx += 32) {
      const v = r(); x.fillStyle = `rgb(${118 + v * 50},${50 + v * 22},${38 + v * 16})`; x.fillRect(bx + 1, y + 1, 30, 10);
    }
    grime(); rmFill(m, 0.92, 0); m.fillRect(0, 0, N, N);
    const cols = 4, rows = 4, bw = N / cols, fh = N / rows;
    for (let fy = 0; fy < rows; fy++) for (let bx = 0; bx < cols; bx++) {
      const x0 = bx * bw + 34, y0 = fy * fh + 24, w = bw - 68, h = fh - 50;
      x.fillStyle = '#8c7f76'; x.fillRect(x0 - 6, y0 - 12, w + 12, 8); // lintel
      x.fillStyle = '#ece6dc'; x.fillRect(x0 - 4, y0 - 4, w + 8, h + 8);
      x.fillStyle = '#1e2329'; x.fillRect(x0, y0, w, h); x.fillStyle = '#ece6dc'; x.fillRect(x0, y0 + h * 0.5 - 2, w, 4); x.fillRect(x0 + w / 2 - 2, y0, 4, h);
      x.fillStyle = '#9a8d82'; x.fillRect(x0 - 8, y0 + h + 4, w + 16, 6);
      rmFill(m, 0.1, 0.6); m.fillRect(x0, y0, w, h);
      litWindow(e, r, x0, y0, w, h);
    }
    tileW = 12; tileH = 12.8;
  } else if (style === 'dark') {
    x.fillStyle = '#2b2e34'; x.fillRect(0, 0, N, N); grime(); rmFill(m, 0.55, 0.4); m.fillRect(0, 0, N, N);
    const rows = 4, fh = N / rows;
    for (let fy = 0; fy < rows; fy++) {
      const y0 = fy * fh + 30, h = fh - 52;
      const g = x.createLinearGradient(0, y0, 0, y0 + h); g.addColorStop(0, '#3a4a5c'); g.addColorStop(1, '#141b24'); x.fillStyle = g; x.fillRect(0, y0, N, h);
      rmFill(m, 0.05, 0.9); m.fillRect(0, y0, N, h);
      x.fillStyle = '#4c525b'; for (let bx = 0; bx < N; bx += 64) x.fillRect(bx, y0, 3, h);
      for (let bx = 0; bx < N; bx += 64) litWindow(e, r, bx + 4, y0 + 2, 58, h - 4);
      x.fillStyle = '#3d4249'; x.fillRect(0, y0 - 8, N, 4);
    }
    tileW = 14; tileH = 14;
  } else if (style === 'stucco') {
    x.fillStyle = '#ebe6dc'; x.fillRect(0, 0, N, N); grime(); rmFill(m, 0.9, 0); m.fillRect(0, 0, N, N);
    const cols = 4, rows = 4, bw = N / cols, fh = N / rows;
    for (let fy = 0; fy < rows; fy++) for (let bx = 0; bx < cols; bx++) {
      const x0 = bx * bw + 30, y0 = fy * fh + 28, w = bw - 60, h = fh - 56;
      x.fillStyle = '#ffffff'; x.fillRect(x0 - 5, y0 - 5, w + 10, h + 10);
      x.fillStyle = '#26303a'; x.fillRect(x0, y0, w, h); x.fillStyle = '#fff'; x.fillRect(x0 + w / 2 - 2, y0, 4, h);
      if (r.chance(0.5)) { x.fillStyle = '#5c6b73'; x.fillRect(x0 - 16, y0 - 4, 10, h + 8); x.fillRect(x0 + w + 6, y0 - 4, 10, h + 8); } // shutters
      if (r.chance(0.25)) { x.fillStyle = '#9aa0a6'; x.fillRect(x0 + w - 18, y0 + h + 8, 26, 16); } // AC unit
      rmFill(m, 0.1, 0.5); m.fillRect(x0, y0, w, h);
      litWindow(e, r, x0, y0, w, h);
    }
    tileW = 12; tileH = 12;
  } else if (style === 'house') {
    x.fillStyle = '#f1eee8'; x.fillRect(0, 0, N, N);
    for (let y = 0; y < N; y += 11) { x.fillStyle = 'rgba(0,0,0,0.10)'; x.fillRect(0, y + 9, N, 2); x.fillStyle = 'rgba(255,255,255,0.35)'; x.fillRect(0, y, N, 1); } // lap boards
    grime(); rmFill(m, 0.88, 0); m.fillRect(0, 0, N, N);
    const cols = 2, rows = 2, bw = N / cols, fh = N / rows;
    for (let fy = 0; fy < rows; fy++) for (let bx = 0; bx < cols; bx++) {
      const w = 92, h = 120, x0 = bx * bw + (bw - w) / 2, y0 = fy * fh + 52;
      x.fillStyle = '#ffffff'; x.fillRect(x0 - 8, y0 - 8, w + 16, h + 16);
      const g = x.createLinearGradient(0, y0, 0, y0 + h); g.addColorStop(0, '#5b7186'); g.addColorStop(1, '#27323d'); x.fillStyle = g; x.fillRect(x0, y0, w, h);
      x.fillStyle = '#ffffff'; x.fillRect(x0 + w / 2 - 3, y0, 6, h); x.fillRect(x0, y0 + h / 2 - 3, w, 6);
      const sh = r.pick(['#2f4858', '#6b2737', '#33553c', '#3d3d3d', '#7a5c3a']); x.fillStyle = sh; x.fillRect(x0 - 40, y0 - 6, 28, h + 12); x.fillRect(x0 + w + 12, y0 - 6, 28, h + 12); // shutters
      x.fillStyle = '#e6e1d8'; x.fillRect(x0 - 12, y0 + h + 8, w + 24, 8); // sill
      rmFill(m, 0.1, 0.5); m.fillRect(x0, y0, w, h);
      litWindow(e, r, x0, y0, w, h);
    }
    tileW = 8; tileH = 6;
  } else if (style === 'warehouse') {
    for (let i = 0; i < N; i += 8) { x.fillStyle = (i / 8) % 2 ? '#8b939c' : '#a5adb5'; x.fillRect(i, 0, 8, N); }
    grime(); rmFill(m, 0.5, 0.65); m.fillRect(0, 0, N, N);
    x.fillStyle = 'rgba(120,70,30,0.18)'; for (let k = 0; k < 14; k++) x.fillRect(r() * N, r() * N * 0.5, 3 + r() * 6, 60 + r() * 160);
    for (let bx = 0; bx < N; bx += 128) { x.fillStyle = '#2a3036'; x.fillRect(bx + 20, 40, 88, 36); rmFill(m, 0.1, 0.5); m.fillRect(bx + 20, 40, 88, 36); if (r.chance(0.5)) { e.fillStyle = '#ffdca0'; e.fillRect(bx + 20, 40, 88, 36); } }
    x.fillStyle = '#5a6168'; x.fillRect(0, 0, N, 10);
    tileW = 16; tileH = 16;
  }
  streaks(x, m, r, N); wear(x, m, r, N, style);
  return { map: tex(c), emissiveMap: tex(ec), rm: tex(mc, { color: false }), normalMap: reliefFrom(x, m, N, N, 2.6), tileW, tileH };
}
// dirty rain streaks: water runs off sills and ledges (the lighter, rougher bits above glass) and stains the wall
function streaks(x, m, r, N) {
  const md = m.getImageData(0, 0, N, N).data; x.save();
  for (let k = 0; k < 70; k++) {
    const px = r() * N, py = r() * N; const i = Math.floor(px), j = Math.floor(py);
    if (md[(j * N + i) * 4 + 1] < 140) continue; // only from wall, not glass
    const len = 20 + r() * 90, w = 2 + r() * 7; const g = x.createLinearGradient(0, py, 0, py + len);
    g.addColorStop(0, `rgba(30,28,26,${0.05 + r() * 0.08})`); g.addColorStop(1, 'rgba(30,28,26,0)'); x.fillStyle = g; x.fillRect(px - w / 2, py, w, len);
  }
  x.restore();
}
// small imperfections: cracks in render, chipped paint, rust bleeding from fixings, a patched repair, bird mess on ledges
function wear(x, m, r, N, style) {
  const md = m.getImageData(0, 0, N, N).data; const wall = (px, py) => md[(Math.floor(py) * N + Math.floor(px)) * 4 + 1] > 140;
  x.save(); x.lineJoin = 'round';
  const cracks = style === 'stucco' || style === 'house' || style === 'office' ? 7 : style === 'brick' ? 3 : 2;
  for (let k = 0; k < cracks; k++) { let px = r() * N, py = r() * N; if (!wall(px, py)) continue; x.strokeStyle = `rgba(40,36,32,${0.35 + r() * 0.25})`; x.lineWidth = 0.6; x.beginPath(); x.moveTo(px, py);
    let a = Math.PI / 2 + (r() - 0.5) * 1.2; for (let q = 0; q < 6 + r() * 10; q++) { px += Math.cos(a) * 3.5; py += Math.sin(a) * 3.5; a += (r() - 0.5) * 1.1; x.lineTo(px, py); } x.stroke(); }
  for (let k = 0; k < 6; k++) { const px = r() * N, py = r() * N; if (!wall(px, py)) continue; x.fillStyle = `rgba(255,255,255,${0.05 + r() * 0.08})`; x.beginPath(); x.ellipse(px, py, 2 + r() * 6, 1.5 + r() * 4, r() * 3, 0, 7); x.fill(); } // chips / efflorescence
  for (let k = 0; k < 5; k++) { const px = r() * N, py = r() * N; if (!wall(px, py)) continue; const len = 14 + r() * 40; const g = x.createLinearGradient(0, py, 0, py + len); g.addColorStop(0, 'rgba(120,60,20,0.32)'); g.addColorStop(1, 'rgba(120,60,20,0)'); x.fillStyle = g; x.fillRect(px - 1, py, 2 + r() * 2, len); x.fillStyle = 'rgba(60,40,30,0.6)'; x.fillRect(px - 1, py - 1, 2, 2); } // rust from bolts
  if (r() < 0.6) { const px = r() * (N - 80), py = r() * (N - 60); if (wall(px + 20, py + 20)) { x.fillStyle = 'rgba(255,250,240,0.07)'; x.fillRect(px, py, 30 + r() * 50, 20 + r() * 40); } } // a patch of newer paint
  x.restore();
}
// height from the painted facade: glass sits back in its opening, frames/sills/lintels stand proud, mortar
// joints are a little lower than bricks, so the sun picks out real depth instead of a flat painted wall
function reliefFrom(x, m, W, H, strength) {
  const cw = x.canvas.width, ch = x.canvas.height, sx = W / cw, sy = H / ch;
  const cd = x.getImageData(0, 0, cw, ch).data, md = m.getImageData(0, 0, W, H).data, h = new Float32Array(cw * ch);
  for (let j = 0; j < ch; j++) for (let i = 0; i < cw; i++) { const k = j * cw + i, mk = Math.floor(j * sy) * W + Math.floor(i * sx); const glass = md[mk * 4 + 1] < 60; const lum = (cd[k * 4] * 0.3 + cd[k * 4 + 1] * 0.59 + cd[k * 4 + 2] * 0.11) / 255; h[k] = glass ? 0.05 : 0.55 + (lum - 0.5) * 0.35; }
  return normalFromHeight(h, cw, ch, strength);
}

// ground-floor shopfront band (one tile = 12 m x 4.5 m)
const SHOPS = [
  ['NOODLE KING', '#c1121f', '#fff'], ['FRESHMART', '#2a9d8f', '#fff'], ['CAFE BREW', '#5e3023', '#f3e9dc'], ['AUTO PARTS', '#1d3557', '#ffd166'],
  ['PIZZA SLICE', '#e76f51', '#fff'], ['PHONE HUT', '#3a0ca3', '#fff'], ['BOOKS', '#264653', '#e9c46a'], ['DONUT HOLE', '#ff70a6', '#fff'],
  ['TACO TIME', '#f4a261', '#3d1f0f'], ['GYM 24', '#111', '#ff4d6d'], ['LAUNDRY', '#48cae4', '#023047'], ['BANK', '#2b2d42', '#edf2f4'],
];
export function shopfront(seed) {
  const W = 512, H = 192; const r = rng(seed * 31 + 7); const shop = SHOPS[seed % SHOPS.length];
  const [c, x] = cv(W * TS, H * TS), [ec, e] = cv(W, H), [mc, m] = cv(W, H); x.scale(TS, TS);
  e.fillStyle = '#000'; e.fillRect(0, 0, W, H);
  x.fillStyle = '#d7d2c8'; x.fillRect(0, 0, W, H); rmFill(m, 0.8, 0); m.fillRect(0, 0, W, H);
  // sign band
  x.fillStyle = shop[1]; x.fillRect(0, 8, W, 40); e.fillStyle = shop[1]; e.fillRect(0, 8, W, 40);
  x.font = 'bold 30px Arial Black, Arial, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillStyle = shop[2]; x.fillText(shop[0], W / 2, 29);
  e.font = x.font; e.textAlign = 'center'; e.textBaseline = 'middle'; e.fillStyle = shop[2]; e.fillText(shop[0], W / 2, 29);
  // windows + door
  for (let i = 0; i < 2; i++) {
    const x0 = 14 + i * 300, w = i ? 186 : 230;
    x.fillStyle = '#20272e'; x.fillRect(x0, 60, w, 118); rmFill(m, 0.05, 0.6); m.fillRect(x0, 60, w, 118);
    for (let k = 0; k < 6; k++) { x.fillStyle = `hsl(${r() * 360},50%,${35 + r() * 25}%)`; x.fillRect(x0 + 10 + r() * (w - 40), 120 + r() * 40, 18 + r() * 20, 20 + r() * 20); }
    const g = e.createLinearGradient(0, 60, 0, 178); g.addColorStop(0, '#ffe2b0'); g.addColorStop(1, '#a06a30'); e.fillStyle = g; e.fillRect(x0, 60, w, 118);
    x.fillStyle = '#8d9399'; x.fillRect(x0 - 3, 57, w + 6, 4); x.fillRect(x0 - 3, 176, w + 6, 4);
  }
  x.fillStyle = '#3b2f2a'; x.fillRect(250, 64, 50, 128); x.fillStyle = '#c8a24a'; x.fillRect(288, 124, 4, 14);
  return { map: tex(c), emissiveMap: tex(ec), rm: tex(mc, { color: false }), normalMap: reliefFrom(x, m, W, H, 2.0), tileW: 12, tileH: 4.5 };
}

// ---------- signs / billboards ----------
export function label(text, { w = 512, h = 128, bg = '#1d3557', fg = '#fff', font = 'Anton, Impact, sans-serif', size = 80, border = null, icon = null } = {}) {
  const [c, x] = cv(w, h);
  x.fillStyle = bg; x.fillRect(0, 0, w, h);
  if (border) { x.strokeStyle = border; x.lineWidth = 10; x.strokeRect(5, 5, w - 10, h - 10); }
  x.fillStyle = fg; x.font = `${size}px ${font}`; x.textAlign = 'center'; x.textBaseline = 'middle';
  if (icon === 'cross') { x.fillStyle = '#e63946'; x.fillRect(30, h / 2 - 14, 70, 28); x.fillRect(51, h / 2 - 35, 28, 70); x.fillStyle = fg; x.fillText(text, w / 2 + 40, h / 2 + 4); }
  else x.fillText(text, w / 2, h / 2 + 4);
  return tex(c, { repeat: false });
}

const ADS = [
  { t: 'MEGA COLA', s: 'TASTE THE FIZZ', a: '#d00000', b: '#370617', f: '#fff' },
  { t: 'ALTEKZ', s: 'STUDIOS · GAMES THAT SLAP', a: '#0b0b0b', b: '#3a3a3a', f: '#fff' },
  { t: 'ZENTRA R', s: '0-60 IN "YES"', a: '#ffbe0b', b: '#fb5607', f: '#1b1b1b' },
  { t: 'SLURP JUICE', s: '100% FRUIT-ISH', a: '#38b000', b: '#004b23', f: '#fff' },
  { t: 'BIG STEAL CAR', s: 'NOW SHOWING', a: '#7209b7', b: '#240046', f: '#ffd60a' },
  { t: 'SKY BANK', s: 'YOUR MONEY. UP HIGH.', a: '#0077b6', b: '#03045e', f: '#fff' },
  { t: 'NOODLE KING', s: 'SLURP RESPONSIBLY', a: '#e85d04', b: '#6a040f', f: '#fff' },
  { t: 'ROBO TAXI', s: 'NO DRIVER. NO PROBLEM.', a: '#4cc9f0', b: '#3a0ca3', f: '#fff' },
];
export const AD_COUNT = ADS.length;
export function billboard(i) {
  const ad = ADS[i % ADS.length]; const [c, x] = cv(1024, 384);
  const g = x.createLinearGradient(0, 0, 1024, 384); g.addColorStop(0, ad.a); g.addColorStop(1, ad.b); x.fillStyle = g; x.fillRect(0, 0, 1024, 384);
  x.fillStyle = 'rgba(255,255,255,0.08)'; for (let k = 0; k < 8; k++) { x.beginPath(); x.arc(150 * k, 384, 120 + k * 20, 0, 7); x.fill(); }
  x.fillStyle = ad.f; x.textAlign = 'center'; x.textBaseline = 'middle';
  x.font = '150px Anton, Impact, sans-serif'; x.fillText(ad.t, 512, 160);
  x.font = '50px Anton, Impact, sans-serif'; x.globalAlpha = 0.85; x.fillText(ad.s, 512, 300); x.globalAlpha = 1;
  const t = tex(c, { repeat: false }); return t;
}

// ---------- vehicles ----------
// Side panel detail map for the extruded body caps. u runs rear->front along L, v bottom->top along H.
export function doorSpans(type) {
  const p = type.prof;
  if (type.cargo) return [[p.ws - 0.05, p.ws - 1.15]];
  if (type.doors === 2 || type.L < 4.2) return [[p.ws - 0.05, p.rr + 0.2]];
  if (type.doors === 'slide') { const m = (p.ws + p.rr) / 2; return [[p.ws - 0.05, m + 0.42], [m + 0.36, p.rr + 0.3]]; }
  return [[p.ws - 0.05, (p.ws + p.rr) / 2 + 0.05], [(p.ws + p.rr) / 2 + 0.05, p.rr - 0.05]];
}
export function carSide(type, livery) {
  const W = 1024, H = 320; const [c, x] = cv(W, H);
  const L = type.L, Ht = type.H, p = type.prof;
  const U = (z) => ((z + L / 2) / L) * W, Vp = (y) => H - (y / Ht) * H;
  const body = livery === 'police' ? '#16181c' : livery === 'taxi' ? '#f2b705' : '#ffffff';
  x.fillStyle = body; x.fillRect(0, 0, W, H);
  if (livery === 'police') { // white doors band
    x.fillStyle = '#f4f4f4'; x.fillRect(U(-1.25), Vp(p.beltH + 0.05), U(1.05) - U(-1.25), Vp(type.clear + 0.18) - Vp(p.beltH + 0.05));
    x.fillStyle = '#1d4ed8'; x.fillRect(U(-1.25), Vp(0.62), U(1.05) - U(-1.25), 10);
    x.fillStyle = '#16181c'; x.font = `bold ${Math.round(H * 0.15)}px Arial Black, Arial`; x.textAlign = 'center'; x.textBaseline = 'middle';
    x.fillText('POLICE', (U(-1.25) + U(1.05)) / 2, Vp(0.78));
  }
  if (livery === 'medic') { // ambulance: red and orange bands, AMBULANCE, a blue star of life
    x.fillStyle = '#c1121f'; x.fillRect(0, Vp(0.86), W, 18); x.fillStyle = '#f77f00'; x.fillRect(0, Vp(0.66), W, 9);
    x.fillStyle = '#c1121f'; x.font = `bold ${Math.round(H * 0.13)}px Arial Black, Arial`; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText('AMBULANCE', W * 0.42, Vp(1.25));
    const sx = W * 0.8, sy = Vp(1.3), r = H * 0.1; x.fillStyle = '#1d4ed8'; for (let k = 0; k < 3; k++) { x.save(); x.translate(sx, sy); x.rotate(k * Math.PI / 3); x.fillRect(-r * 0.32, -r, r * 0.64, r * 2); x.restore(); }
    x.fillStyle = '#fff'; x.fillRect(sx - 2, sy - r * 0.7, 4, r * 1.4);
  }
  if (livery === 'taxi') {
    const y0 = Vp(0.72); for (let i = 0; i < 40; i++) for (let j = 0; j < 2; j++) { x.fillStyle = (i + j) % 2 ? '#111' : '#f2b705'; x.fillRect(U(-1.6) + i * 16, y0 + j * 12, 16, 12); }
    x.fillStyle = '#111'; x.font = `bold ${Math.round(H * 0.11)}px Arial Black, Arial`; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText('TAXI', U(0.0), Vp(0.88));
  }
  // rocker / lower trim
  const lg = x.createLinearGradient(0, Vp(type.clear + 0.22), 0, H); lg.addColorStop(0, 'rgba(0,0,0,0.0)'); lg.addColorStop(0.35, 'rgba(0,0,0,0.55)'); lg.addColorStop(1, 'rgba(0,0,0,0.75)');
  x.fillStyle = lg; x.fillRect(0, Vp(type.clear + 0.22), W, H);
  // shoulder highlight line
  x.fillStyle = 'rgba(255,255,255,0.25)'; x.fillRect(0, Vp(p.beltH - 0.06), W, 3);
  x.fillStyle = 'rgba(0,0,0,0.18)'; x.fillRect(0, Vp(p.beltH - 0.09), W, 3);
  // door seams + handles
  x.strokeStyle = 'rgba(20,20,22,0.85)'; x.lineWidth = 3;
  const doors = doorSpans(type);
  for (const [zf, zr] of doors) {
    x.beginPath(); x.moveTo(U(zf), Vp(p.beltH)); x.lineTo(U(zf + 0.05), Vp(type.clear + 0.14)); x.lineTo(U(zr), Vp(type.clear + 0.14)); x.lineTo(U(zr), Vp(p.beltH)); x.stroke();
    x.fillStyle = 'rgba(25,25,28,0.9)'; x.fillRect(U(zr) + 14, Vp(p.beltH - 0.12), 36, 9);
    x.fillStyle = 'rgba(255,255,255,0.35)'; x.fillRect(U(zr) + 14, Vp(p.beltH - 0.12), 36, 2);
  }
  // fuel flap
  x.strokeStyle = 'rgba(20,20,22,0.6)'; x.lineWidth = 2; x.strokeRect(U(type.cabZ != null ? type.cabZ - 0.5 : p.rg + 0.15), Vp(Math.min(p.beltH, p.deckH + 0.25) - 0.1), 26, 22);
  // side marker lights
  x.fillStyle = '#ff7b00'; x.fillRect(U(L / 2 - 0.25), Vp(type.prof.noseH - 0.12), 18, 8);
  x.fillStyle = '#c1121f'; x.fillRect(U(-L / 2 + 0.12), Vp(type.prof.tailH - 0.1), 18, 8);
  const t = tex(c, { repeat: false }); return t;
}

export function truckBox() {
  const W = 1024, H = 1024; const [c, x] = cv(W, H); const r = rng(808);
  // top half: side panel livery
  x.fillStyle = '#f1f0ea'; x.fillRect(0, 0, W, H / 2);
  for (let i = 0; i < 14; i++) { x.fillStyle = `rgba(0,0,0,${0.02 + r() * 0.03})`; x.fillRect(i * W / 14, 0, 3, H / 2); } // panel joints
  x.fillStyle = '#e85d04'; x.fillRect(0, H * 0.33, W, 26); x.fillStyle = '#0b3d91'; x.fillRect(0, H * 0.33 + 30, W, 12);
  x.fillStyle = '#0b3d91'; x.font = 'bold 150px Arial Black, Arial'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText('PACKRAT', W / 2, H * 0.15);
  x.fillStyle = '#e85d04'; x.font = 'bold 54px Arial'; x.fillText('MOVING · STORAGE · SAN ALTEKZ', W / 2, H * 0.265);
  x.fillStyle = '#333'; x.font = '36px Arial'; x.fillText('555-0199  ·  We move it, you love it', W / 2, H * 0.44);
  const dirt = x.createLinearGradient(0, H * 0.35, 0, H / 2); dirt.addColorStop(0, 'rgba(80,70,60,0)'); dirt.addColorStop(1, 'rgba(80,70,60,0.28)'); x.fillStyle = dirt; x.fillRect(0, H * 0.35, W, H * 0.15);
  // bottom-left: rear roll-up door
  const X = 0, Y = H / 2, w = W / 2, h = H / 2;
  x.fillStyle = '#d9d9d4'; x.fillRect(X, Y, w, h); for (let j = 0; j < 16; j++) { x.fillStyle = 'rgba(0,0,0,0.13)'; x.fillRect(X, Y + j * h / 16, w, 5); x.fillStyle = 'rgba(255,255,255,0.35)'; x.fillRect(X, Y + j * h / 16 + 5, w, 2); }
  x.fillStyle = '#3a3d42'; x.fillRect(X, Y, 22, h); x.fillRect(X + w - 22, Y, 22, h); x.fillRect(X, Y, w, 18); x.fillStyle = '#222'; x.fillRect(X + w / 2 - 40, Y + h - 70, 80, 14);
  x.fillStyle = '#e85d04'; x.fillRect(X + 22, Y + h - 30, w - 44, 10); x.fillStyle = '#fff'; for (let i = 0; i < 8; i++) x.fillRect(X + 30 + i * 60, Y + h - 30, 28, 10); // reflective tape
  // bottom-right: plain panels (front, top, underside)
  x.fillStyle = '#ecebe5'; x.fillRect(W / 2, H / 2, W / 2, H / 2); for (let i = 0; i < 6; i++) { x.fillStyle = 'rgba(0,0,0,0.05)'; x.fillRect(W / 2 + i * 86, H / 2, 3, H / 2); }
  return tex(c, { repeat: false });
}

export function plate() {
  const [c, x] = cv(256, 128); x.fillStyle = '#f5f5f0'; x.fillRect(0, 0, 256, 128); x.strokeStyle = '#1d3557'; x.lineWidth = 8; x.strokeRect(4, 4, 248, 120);
  x.fillStyle = '#c1121f'; x.font = 'bold 22px Arial'; x.textAlign = 'center'; x.fillText('Lost Angels', 128, 32);
  x.fillStyle = '#1d3557'; x.font = 'bold 60px Arial'; const r = Math.random; const s = 'ABCDEFGHJKLMNPRSTUVWXYZ';
  x.fillText(`${(r() * 9 + 1) | 0}${s[(r() * s.length) | 0]}${s[(r() * s.length) | 0]}${s[(r() * s.length) | 0]}${(r() * 900 + 100) | 0}`, 128, 96);
  return tex(c, { repeat: false });
}

export function taxiSign() { return label('TAXI', { w: 256, h: 96, bg: '#ffd60a', fg: '#111', size: 70 }); }

// ---------- car lamp atlas ----------
// One canvas holds every lens. `map` is what the lamp looks like switched off (clear/red/amber glass over a
// reflector), `glow` is a greyscale mask of which parts light up. Regions are [u0, v0, u1, v1].
// metallic flake: tiny random facets under the clearcoat so metallic paint sparkles instead of looking like plastic
export function carFlake() {
  const N = 256; const r = rng(77); const h = new Float32Array(N * N);
  for (let i = 0; i < N * N; i++) h[i] = r() * r();
  return normalFromHeight(h, N, N, 1.4);
}
// Wear map in the car-side UV space (u along the length, v up the side). R = rust, G = sun-faded paint and scratches,
// B = road grime. The shader scales it by how worn a particular car is (most are clean; older ones get a little).
export function carWear(type) {
  // R: rust propensity (the shader rusts only the peaks, more of them on a more worn car), so rust starts as
  //    tiny crisp-edged spots on the arch lips, the sills and the door bottoms and grows from there
  // G: sun-faded clear coat and scratches   B: road grime toward the sills
  const W = 512, H = 160; const [c, x] = cv(W, H); const r = rng(type.key.length * 31 + 5);
  const nz = makeNoise(128, 61 + type.key.length), nz2 = makeNoise(128, 97);
  const L = type.L, Ht = type.H, p = type.prof, ar = type.wheelR + 0.1;
  const seeds = []; for (let k = 0; k < 3; k++) seeds.push([-L / 2 + 0.7 + r() * (L - 1.4), type.clear + 0.12 + r() * 0.1, 0.05 + r() * 0.05]);
  const img = x.createImageData(W, H); const d = img.data;
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const z = (i / W) * L - L / 2, y = (1 - j / H) * Ht; let pr = 0;
    for (const za of [type.wb / 2, -type.wb / 2]) { const dz = z - za, dy = y - type.wheelR; if (dy > -0.06) pr = Math.max(pr, 1 - Math.abs(Math.hypot(dz, dy) - ar) / 0.075); }
    if (y >= type.clear - 0.02) pr = Math.max(pr, 1 - (y - type.clear) / 0.11);
    for (const [sz, sy, sr] of seeds) pr = Math.max(pr, 1 - Math.hypot(z - sz, (y - sy) * 1.6) / sr);
    pr = Math.min(1, Math.max(0, pr));
    const n = fbm(nz, i / 6, j / 6, 4), n2 = fbm(nz2, i / 2.2, j / 2.2, 2), patch = fbm(nz2, i / 22 + 17, j / 14, 3);
    // patchy, not a ring: only some stretches of a lip or sill are affected
    const rust = Math.min(1, Math.max(0, pr * (0.15 + 1.25 * patch * patch * 1.6) * (0.55 + 0.7 * n) + (n2 - 0.5) * 0.28));
    const up = Math.min(1, Math.max(0, (y - (p.beltH - 0.45)) / 0.4)), fade = up * (0.45 + 0.55 * fbm(nz2, i / 40, j / 25, 3));
    const grime = Math.min(1, Math.max(0, (p.beltH * 0.75 - y) / (p.beltH * 0.75 - type.clear))) ** 1.6 * (0.5 + n);
    const k = (j * W + i) * 4; d[k] = rust * 255; d[k + 1] = fade * 150; d[k + 2] = Math.min(1, grime) * 200; d[k + 3] = 255;
  }
  x.putImageData(img, 0, 0);
  // a few fine scratches (G)
  x.globalCompositeOperation = 'lighter'; x.lineWidth = 0.8;
  for (let k = 0; k < 7; k++) { const y0 = (1 - (type.clear + 0.25 + r() * (p.beltH - type.clear - 0.35)) / Ht) * H, x0 = r() * W, len = 25 + r() * 90;
    x.strokeStyle = `rgba(0,${120 + r() * 100},0,0.8)`; x.beginPath(); x.moveTo(x0, y0); x.quadraticCurveTo(x0 + len / 2, y0 + (r() - 0.5) * 5, x0 + len, y0 + (r() - 0.5) * 7); x.stroke(); }
  x.globalCompositeOperation = 'source-over';
  return tex(c, { repeat: false, color: false });
}
// tyres: tread blocks across the face, raised lettering on the sidewall (lathe UVs: u round, v across)
export function tire() {
  const W = 1024, H = 128; const [c, x] = cv(W, H); const h = new Float32Array(W * H);
  x.fillStyle = '#1b1b1c'; x.fillRect(0, 0, W, H);
  const tv0 = H * 0.42, tv1 = H * 0.58;
  x.fillStyle = '#232324'; x.fillRect(0, tv0, W, tv1 - tv0);
  x.font = 'bold 13px Arial'; x.textBaseline = 'middle';
  const [lc, lx] = cv(W, H); lx.fillStyle = '#000'; lx.fillRect(0, 0, W, H); lx.font = x.font; lx.textBaseline = 'middle'; lx.fillStyle = '#fff';
  for (const vy of [H * 0.08, H * 0.92]) for (let u = 0; u < W; u += W / 3) { x.fillStyle = '#2c2c2e'; x.fillText('ALTEKZ  RADIAL  225/45 R18', u + 30, vy); lx.fillText('ALTEKZ  RADIAL  225/45 R18', u + 30, vy); }
  const L = lx.getImageData(0, 0, W, H).data;
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    let v = L[(j * W + i) * 4] / 255 * 0.5;
    if (j > tv0 && j < tv1) { const bx = i % 24, by = (j - tv0) / (tv1 - tv0); const groove = bx < 4 || Math.abs(by - 0.5) < 0.06 || (Math.abs(by - 0.2) < 0.05 && (i % 48) < 24) || (Math.abs(by - 0.8) < 0.05 && (i % 48) >= 24); v = groove ? 0 : 1; }
    h[j * W + i] = v;
  }
  const img = x.getImageData(0, 0, W, H); const d = img.data; for (let k = 0; k < W * H; k++) if (h[k] === 0 && Math.floor(k / W) > tv0 && Math.floor(k / W) < tv1) { d[k * 4] = d[k * 4 + 1] = d[k * 4 + 2] = 12; }
  x.putImageData(img, 0, 0);
  const t = tex(c); const n = normalFromHeight(h, W, H, 2.5); return { map: t, normalMap: n };
}

// smooth body-panel normal map: door gaps, swage line and a little orange-peel so paint isn't a perfect mirror
export function carPanels(type) {
  const W = 512, H = 160; const h = new Float32Array(W * H); const nz = makeNoise(64, 9);
  const L = type.L, Ht = type.H, p = type.prof;
  const U = (z) => ((z + L / 2) / L) * W, V = (y) => H - (y / Ht) * H;
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) h[j * W + i] = nz(i * 0.5, j * 0.5) * 0.06;
  const line = (u0, v0, u1, v1, depth, wdt = 1.2) => {
    const n = Math.ceil(Math.hypot(u1 - u0, v1 - v0)) + 1;
    for (let k = 0; k <= n; k++) { const u = u0 + (u1 - u0) * k / n, v = v0 + (v1 - v0) * k / n;
      for (let dj = -2; dj <= 2; dj++) for (let di = -2; di <= 2; di++) { const ii = Math.round(u) + di, jj = Math.round(v) + dj; if (ii < 0 || jj < 0 || ii >= W || jj >= H) continue; const d = Math.hypot(di, dj); if (d <= wdt) h[jj * W + ii] -= depth * (1 - d / (wdt + 0.5)); } }
  };
  // swage line along the flank
  for (let i = 0; i < W; i++) { const v = V(p.beltH - 0.12); for (let dj = -3; dj <= 3; dj++) { const jj = Math.round(v) + dj; if (jj >= 0 && jj < H) h[jj * W + i] += 0.6 * Math.exp(-dj * dj / 3); } }
  const doors = doorSpans(type);
  for (const [zf, zr] of doors) {
    line(U(zf), V(p.beltH), U(zf + 0.05), V(type.clear + 0.14), 2.2); line(U(zf + 0.05), V(type.clear + 0.14), U(zr), V(type.clear + 0.14), 2.2); line(U(zr), V(type.clear + 0.14), U(zr), V(p.beltH), 2.2);
    for (let k = 0; k < 18; k++) line(U(zr) + 7, V(p.beltH - 0.12) + 1, U(zr) + 7 + k, V(p.beltH - 0.12) + 1, 0.5, 1.6); // handle recess
  }
  return normalFromHeight(h, W, H, 1.6);
}

// ---------- characters ----------
export function face() {
  const [c, x] = cv(128, 128); x.fillStyle = '#fff'; x.fillRect(0, 0, 128, 128);
  x.fillStyle = '#1a1a1a'; x.fillRect(30, 50, 18, 18); x.fillRect(80, 50, 18, 18);
  x.fillStyle = '#fff'; x.fillRect(34, 53, 6, 6); x.fillRect(84, 53, 6, 6);
  x.fillStyle = 'rgba(40,25,20,0.8)'; x.fillRect(26, 38, 26, 6); x.fillRect(76, 38, 26, 6);
  x.fillStyle = 'rgba(120,60,50,0.8)'; x.fillRect(46, 92, 36, 7);
  x.fillStyle = 'rgba(0,0,0,0.08)'; x.fillRect(58, 62, 12, 20);
  return tex(c, { repeat: false });
}

// ---------- fx ----------
export function softDot() {
  const [c, x] = cv(64, 64); const g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.35, 'rgba(255,255,255,0.6)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = g; x.fillRect(0, 0, 64, 64); return tex(c, { repeat: false });
}
export function smokePuff() {
  const N = 128; const nz = makeNoise(8, 77); const [c, x] = cv(N, N); const img = x.createImageData(N, N); const d = img.data;
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const dx = (i - N / 2) / (N / 2), dy = (j - N / 2) / (N / 2); const r = Math.hypot(dx, dy);
    const n = fbm(nz, i / 16, j / 16, 4); const a = Math.max(0, 1 - r) ** 1.5 * (0.55 + n * 0.9);
    const k = (j * N + i) * 4; d[k] = d[k + 1] = d[k + 2] = 255; d[k + 3] = Math.min(255, a * 255);
  }
  x.putImageData(img, 0, 0); return tex(c, { repeat: false });
}
export function lightPool() {
  const [c, x] = cv(128, 128); const g = x.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, 'rgba(255,214,150,0.9)'); g.addColorStop(0.4, 'rgba(255,190,120,0.35)'); g.addColorStop(1, 'rgba(255,180,100,0)');
  x.fillStyle = g; x.fillRect(0, 0, 128, 128); return tex(c, { repeat: false });
}
export function chevrons() {
  const [c, x] = cv(256, 256); x.fillStyle = '#ffcc00'; x.fillRect(0, 0, 256, 256);
  x.fillStyle = '#151515'; for (let k = -2; k < 6; k++) { x.beginPath(); const y = k * 64; x.moveTo(0, y + 64); x.lineTo(128, y); x.lineTo(256, y + 64); x.lineTo(256, y + 96); x.lineTo(128, y + 32); x.lineTo(0, y + 96); x.closePath(); x.fill(); }
  return tex(c);
}
export function helipad() {
  const [c, x] = cv(256, 256); x.fillStyle = '#3a3d42'; x.fillRect(0, 0, 256, 256);
  x.strokeStyle = '#ffd166'; x.lineWidth = 10; x.beginPath(); x.arc(128, 128, 104, 0, 7); x.stroke();
  x.fillStyle = '#fff'; x.font = 'bold 140px Arial'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText('H', 128, 136);
  return tex(c, { repeat: false });
}
export function cashNote() {
  const [c, x] = cv(256, 128); x.fillStyle = '#5fa35a'; x.fillRect(0, 0, 256, 128); x.strokeStyle = '#2d5a27'; x.lineWidth = 8; x.strokeRect(6, 6, 244, 116);
  x.fillStyle = '#e8f5e1'; x.beginPath(); x.ellipse(128, 64, 40, 44, 0, 0, 7); x.fill(); x.fillStyle = '#2d5a27'; x.font = 'bold 70px Arial'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText('$', 128, 68);
  return tex(c, { repeat: false });
}
export function waterNormal() {
  const N = 256; const h = new Float32Array(N * N); const r = rng(91);
  const waves = Array.from({ length: 14 }, () => ({ kx: r.int(-6, 6), ky: r.int(-6, 6), a: 0.3 + r(), p: r() * 6.28 }));
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { let s = 0; for (const w of waves) s += w.a * Math.sin(((w.kx * i + w.ky * j) / N) * 6.2832 + w.p); h[j * N + i] = s; }
  return normalFromHeight(h, N, N, 0.6);
}
export function clouds() {
  const N = 512; const nz = makeNoise(16, 55); const [c, x] = cv(N, N); const img = x.createImageData(N, N); const d = img.data;
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const n = fbm(nz, (i / N) * 16, (j / N) * 16, 5); const a = Math.max(0, (n - 0.5) * 3.2);
    const k = (j * N + i) * 4; d[k] = d[k + 1] = d[k + 2] = 255 - Math.min(60, a * 40); d[k + 3] = Math.min(255, a * 255);
  }
  x.putImageData(img, 0, 0); return tex(c);
}
export function corrugated(color) {
  const [c, x] = cv(128, 128); for (let i = 0; i < 128; i += 8) { x.fillStyle = (i / 8) % 2 ? color : shade(color, 0.78); x.fillRect(i, 0, 8, 128); }
  x.fillStyle = 'rgba(0,0,0,0.15)'; x.fillRect(0, 0, 128, 4); x.fillRect(0, 124, 128, 4); return tex(c);
}

// ---------- gun store interior ----------
function gunShape(x, k, cx, cy, s) { // simple silhouettes for the pegboard
  x.save(); x.translate(cx, cy); x.scale(s, s); x.fillStyle = '#1b1b1d';
  if (k === 0) { x.fillRect(-40, -8, 80, 14); x.fillRect(-40, -8, 18, 34); x.fillRect(20, -4, 24, 6); } // pistol
  else if (k === 1) { x.fillRect(-70, -8, 120, 14); x.fillRect(-20, 6, 12, 26); x.fillRect(-70, -4, -30, 18); x.fillRect(50, -4, 30, 5); } // smg
  else if (k === 2) { x.fillRect(-100, -6, 200, 10); x.fillRect(-100, -6, -40, 22); x.fillStyle = '#6b4226'; x.fillRect(-140, -2, 50, 18); x.fillRect(10, 4, 40, 10); } // shotgun
  else { x.fillRect(-90, -8, 170, 14); x.fillRect(-10, 6, 14, 30); x.fillRect(-90, -4, -40, 20); x.fillRect(80, -3, 40, 5); x.fillRect(-20, -18, 40, 8); } // rifle
  x.restore();
}
export function pegboard() {
  const N = 512; const r = rng(808); const [c, x] = cv(N, N);
  x.fillStyle = '#c8a26a'; x.fillRect(0, 0, N, N);
  x.fillStyle = 'rgba(80,50,20,0.35)'; for (let j = 8; j < N; j += 16) for (let i = 8; i < N; i += 16) { x.beginPath(); x.arc(i, j, 2.2, 0, 7); x.fill(); }
  x.fillStyle = 'rgba(255,255,255,0.06)'; for (let k = 0; k < 30; k++) x.fillRect(r() * N, 0, 2, N);
  for (let row = 0; row < 3; row++) for (let col = 0; col < 2; col++) gunShape(x, (row * 2 + col) % 4, 130 + col * 256, 90 + row * 165, 0.9 + r() * 0.2);
  return tex(c);
}
export function tiles() {
  const [c, x] = cv(256, 256); for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) { x.fillStyle = (i + j) % 2 ? '#d9d9d6' : '#2b2b2e'; x.fillRect(i * 64, j * 64, 64, 64); }
  x.strokeStyle = 'rgba(0,0,0,0.25)'; x.lineWidth = 2; for (let k = 0; k <= 256; k += 64) { x.beginPath(); x.moveTo(k, 0); x.lineTo(k, 256); x.stroke(); x.beginPath(); x.moveTo(0, k); x.lineTo(256, k); x.stroke(); }
  return tex(c);
}
export function ceilingPanels() {
  const [c, x] = cv(256, 256); x.fillStyle = '#5a5a5e'; x.fillRect(0, 0, 256, 256);
  x.fillStyle = '#fff8e6'; x.fillRect(24, 24, 208, 70); x.fillRect(24, 162, 208, 70);
  return tex(c);
}

// ---------- Lost Angels: shop atlas, planks, grocery shelves ----------
// 30 different shopfronts on one texture (6 x 5 cells): every shop has its own name, colours, sign style and
// window design, so no two neighbouring shops look alike. Each cell remembers where its door is (doorU 0..1).
export const SHOP_NAMES = [
  ['TACO TOWN', '#f4a261', '#3d1f0f'], ['NOODLE KING', '#c1121f', '#fff'], ['BEAN THERE', '#5e3023', '#f3e9dc'], ['DONUT WORRY', '#ff70a6', '#fff'],
  ['ZIP PHONES', '#3a0ca3', '#fff'], ['FRESH THREADS', '#111', '#f1f1f1'], ['GLAM NAILS', '#e5989b', '#fff'], ['SHARP CUTS', '#1d3557', '#e63946'],
  ['BOOKWORM', '#264653', '#e9c46a'], ['PAWN DEALS', '#2b2d42', '#ffd166'], ['VINYL VAULT', '#0b0b0b', '#ff006e'], ['PET PALACE', '#2a9d8f', '#fff'],
  ['FLOWER POWER', '#80b918', '#fff'], ['SURF SHACK', '#00b4d8', '#fff'], ['INK & IRON', '#212121', '#bdbdbd'], ['GYM RATS', '#111', '#ff4d6d'],
  ['ICE DREAM', '#a2d2ff', '#023047'], ['SUSHI GO-GO', '#d62828', '#fff'], ['BAKE MY DAY', '#dda15e', '#283618'], ['JUICE BOX', '#ff9f1c', '#fff'],
  ['CLOUD 9 GAMES', '#7209b7', '#4cc9f0'], ['SMOKEHOUSE BBQ', '#6a040f', '#ffba08'], ['DEALZ 99¢', '#ffbe0b', '#d00000'], ['CORNER PHARMACY', '#fff', '#2a9d8f'],
  ['TOYS 4 ALL', '#3a86ff', '#ffbe0b'], ['OPTICS & CO', '#e9ecef', '#212529'], ['COMIC KINGDOM', '#ffd60a', '#1d3557'], ['K-BBQ HOUSE', '#9d0208', '#fff'],
  ['LAUNDROMAT', '#48cae4', '#023047'], ['THRIFT LIFE', '#606c38', '#fefae0'],
];
export function shopAtlas() {
  const CW = 320, CH = 120, COLS = 6, ROWS = 5, W = CW * COLS, H = CH * ROWS; const r = rng(4242);
  const [c, x] = cv(W, H), [ec, e] = cv(W, H), [mc, m] = cv(W, H);
  e.fillStyle = '#000'; e.fillRect(0, 0, W, H); const cells = [];
  const glass = (gx, gy, w, h, tint = '#1f2730') => { const g = x.createLinearGradient(0, gy, 0, gy + h); g.addColorStop(0, shade(tint, 1.35)); g.addColorStop(1, tint); x.fillStyle = g; x.fillRect(gx, gy, w, h); x.fillStyle = 'rgba(255,255,255,0.10)'; x.beginPath(); x.moveTo(gx, gy + h); x.lineTo(gx + w * 0.35, gy); x.lineTo(gx + w * 0.5, gy); x.lineTo(gx + w * 0.15, gy + h); x.fill(); rmFill(m, 0.05, 0.6); m.fillRect(gx, gy, w, h); };
  const glow = (gx, gy, w, h, col = '#ffe2b0') => { const g = e.createLinearGradient(0, gy, 0, gy + h); g.addColorStop(0, col); g.addColorStop(1, shade(col, 0.5)); e.fillStyle = g; e.fillRect(gx, gy, w, h); };
  const goods = (gx, gy, w, h, n) => { for (let k = 0; k < n; k++) { x.fillStyle = `hsl(${r() * 360},${40 + r() * 40}%,${35 + r() * 30}%)`; const bw = 6 + r() * 14, bh = 6 + r() * 16; x.fillRect(gx + 3 + r() * (w - bw - 6), gy + h - bh - 2 - r() * h * 0.4, bw, bh); } };
  for (let k = 0; k < COLS * ROWS; k++) {
    const ox = (k % COLS) * CW, oy = Math.floor(k / COLS) * CH; const [name, bg, fg] = SHOP_NAMES[k % SHOP_NAMES.length]; const style = k % 10;
    const wall = r.pick(['#d7d2c8', '#cfc6b8', '#e6e2da', '#b9b2a8', '#8f8a84', '#a3593b', '#e9dfcf']);
    x.fillStyle = wall; x.fillRect(ox, oy, CW, CH); rmFill(m, 0.85, 0); m.fillRect(ox, oy, CW, CH);
    if (wall === '#a3593b') for (let y = oy; y < oy + CH; y += 6) for (let bx = ox + ((y / 6) % 2) * 6; bx < ox + CW; bx += 12) { x.fillStyle = `rgb(${150 + r() * 30},${70 + r() * 20},${50 + r() * 15})`; x.fillRect(bx, y, 11, 5); }
    // sign: band, boxed, or neon letters on the wall
    const signStyle = r.int ? r.int(0, 2) : Math.floor(r() * 3); const fs = name.length > 11 ? 17 : 21;
    x.font = `bold ${fs}px Arial Black, Arial, sans-serif`; x.textAlign = 'center'; x.textBaseline = 'middle'; e.font = x.font; e.textAlign = 'center'; e.textBaseline = 'middle';
    if (signStyle === 0) { x.fillStyle = bg; x.fillRect(ox, oy + 4, CW, 24); e.fillStyle = shade(bg, 0.6); e.fillRect(ox, oy + 4, CW, 24); x.fillStyle = fg; x.fillText(name, ox + CW / 2, oy + 17); e.fillStyle = fg; e.fillText(name, ox + CW / 2, oy + 17); }
    else if (signStyle === 1) { const tw = Math.min(CW - 20, x.measureText(name).width + 24); x.fillStyle = bg; x.fillRect(ox + (CW - tw) / 2, oy + 3, tw, 26); x.strokeStyle = fg; x.lineWidth = 2; x.strokeRect(ox + (CW - tw) / 2 + 3, oy + 6, tw - 6, 20); x.fillStyle = fg; x.fillText(name, ox + CW / 2, oy + 16); e.fillStyle = shade(bg, 0.8); e.fillRect(ox + (CW - tw) / 2, oy + 3, tw, 26); e.fillStyle = fg; e.fillText(name, ox + CW / 2, oy + 16); }
    else { x.fillStyle = shade(wall, 0.5); x.fillText(name, ox + CW / 2 + 1, oy + 18); const nc = r.pick(['#ff4fd8', '#4cc9f0', '#ffd60a', '#80ffdb', '#ff5d5d']); x.fillStyle = nc; x.fillText(name, ox + CW / 2, oy + 17); e.fillStyle = nc; e.fillText(name, ox + CW / 2, oy + 17); }
    // awning (striped, plain or none)
    const aw = r(); if (aw < 0.6) { const a1 = r.pick(['#c1121f', '#2a9d8f', '#1d3557', '#ffb703', '#6a994e', '#3a0ca3', bg]); for (let sx = ox; sx < ox + CW; sx += 16) { x.fillStyle = aw < 0.3 && ((sx - ox) / 16) % 2 ? '#f5f5f0' : a1; x.fillRect(sx, oy + 30, 16, 9); } for (let sx = ox; sx < ox + CW; sx += 16) { x.fillStyle = 'rgba(0,0,0,0.25)'; x.beginPath(); x.arc(sx + 8, oy + 39, 8, 0, Math.PI); x.fill(); } }
    // door position and window layout differ per style
    const doorAt = [0.5, 0.15, 0.85, 0.5, 0.2, 0.8, 0.5, 0.12, 0.88, 0.5][style]; const dw = 34, dx0 = ox + CW * doorAt - dw / 2, dy0 = oy + 50;
    const wy = oy + 48, wh = CH - 48 - 8;
    const spans = [[ox + 8, dx0 - 6], [dx0 + dw + 6, ox + CW - 8]].filter(([a, b]) => b - a > 20);
    for (const [a, b] of spans) {
      const w = b - a;
      if (style === 0) { glass(a, wy, w, wh); goods(a, wy, w, wh, 8); glow(a, wy, w, wh); x.fillStyle = '#8d9399'; x.fillRect(a - 2, wy - 2, w + 4, 3); x.fillRect(a - 2, wy + wh - 1, w + 4, 3); }
      else if (style === 1) { glass(a, wy, w, wh, '#2a2f26'); glow(a, wy, w, wh, '#fff3c4'); x.fillStyle = '#e9e4d8'; for (let gx = a; gx <= b; gx += 18) x.fillRect(gx - 1, wy, 3, wh); for (let gy = wy; gy <= wy + wh; gy += 16) x.fillRect(a, gy - 1, w, 3); }
      else if (style === 2) { const n = Math.max(1, Math.floor(w / 46)); const ww = (w - (n - 1) * 8) / n; for (let q = 0; q < n; q++) { const gx = a + q * (ww + 8); x.fillStyle = '#efe9dc'; x.fillRect(gx - 3, wy - 3, ww + 6, wh + 6); x.save(); x.beginPath(); x.rect(gx, wy + ww * 0.45, ww, wh - ww * 0.45); x.arc(gx + ww / 2, wy + ww * 0.45 + 1, ww / 2, Math.PI, 0); x.clip(); glass(gx, wy, ww, wh, '#3b2a20'); goods(gx, wy, ww, wh, 3); x.restore(); e.save(); e.beginPath(); e.rect(gx, wy + ww * 0.45, ww, wh - ww * 0.45); e.arc(gx + ww / 2, wy + ww * 0.45 + 1, ww / 2, Math.PI, 0); e.clip(); glow(gx, wy, ww, wh, '#ffd8a0'); e.restore(); } }
      else if (style === 3) { glass(a, wy, w, wh, '#d9e4ea'); glow(a, wy, w, wh, '#ffffff'); for (let q = 0; q < Math.floor(w / 30); q++) { const mx = a + 14 + q * 30; x.fillStyle = r.pick(['#222', '#8a1538', '#1d3a6e', '#e9c46a']); x.fillRect(mx - 6, wy + 20, 12, wh - 26); x.beginPath(); x.arc(mx, wy + 14, 6, 0, 7); x.fillStyle = '#c9b8a6'; x.fill(); } }
      else if (style === 4) { x.fillStyle = '#9aa1a8'; x.fillRect(a, wy, w, wh); for (let gy = wy; gy < wy + wh; gy += 5) { x.fillStyle = 'rgba(0,0,0,0.18)'; x.fillRect(a, gy, w, 1); } glass(a + w * 0.3, wy + 8, w * 0.4, wh * 0.45); glow(a + w * 0.3, wy + 8, w * 0.4, wh * 0.45, '#ffcf70'); x.fillStyle = '#c1121f'; x.font = 'bold 11px Arial'; x.fillText('OPEN', a + w / 2, wy + wh * 0.68); }
      else if (style === 5) { x.fillStyle = shade(wall, 0.8); x.fillRect(a, wy - 4, w, wh + 4); glass(a + 6, wy + 4, w - 12, wh - 12, '#2c3e50'); goods(a + 6, wy + 4, w - 12, wh - 12, 6); glow(a + 6, wy + 4, w - 12, wh - 12); x.fillStyle = shade(wall, 0.6); x.fillRect(a, wy + wh - 8, w, 8); }
      else if (style === 6) { glass(a, wy, w, wh, '#120d1a'); const nc = r.pick(['#ff4fd8', '#4cc9f0', '#80ffdb']); e.strokeStyle = nc; x.strokeStyle = nc; e.lineWidth = x.lineWidth = 3; x.strokeRect(a + 6, wy + 6, w - 12, wh - 12); e.strokeRect(a + 6, wy + 6, w - 12, wh - 12); e.fillStyle = shade(nc, 0.25); e.fillRect(a, wy, w, wh); }
      else if (style === 7) { glass(a, wy, w, wh); glow(a, wy, w, wh, '#e8f4ff'); for (let q = 0; q < 6; q++) { x.fillStyle = r.pick(['#ffd60a', '#ef476f', '#06d6a0', '#118ab2', '#fff']); x.fillRect(a + r() * (w - 22), wy + r() * (wh - 26), 18 + r() * 10, 20 + r() * 8); } }
      else if (style === 8) { for (let gx = a; gx + 24 <= b; gx += 32) { x.fillStyle = '#efe9dc'; x.fillRect(gx - 2, wy + 6, 28, 28); glass(gx, wy + 8, 24, 24); glow(gx, wy + 8, 24, 24); } x.fillStyle = '#d00000'; x.fillRect(a, wy + wh - 18, 6, 18); x.fillStyle = '#fff'; x.fillRect(a + 2, wy + wh - 18, 2, 18); }
      else { glass(a, wy, w, wh, '#0b0f14'); x.fillStyle = 'rgba(120,200,255,0.25)'; x.fillRect(a, wy + wh * 0.4, w, 2); e.fillStyle = '#0a2236'; e.fillRect(a, wy, w, wh); x.fillStyle = fg === '#fff' ? bg : fg; x.font = 'bold 14px Arial'; x.fillText(name.split(' ')[0], a + w / 2, wy + wh / 2); }
    }
    // the door
    x.fillStyle = '#2f2622'; x.fillRect(dx0 - 3, dy0 - 3, dw + 6, CH - (dy0 - oy) + 3); glass(dx0 + 3, dy0 + 3, dw - 6, CH - (dy0 - oy) - 12, '#28323c'); glow(dx0 + 3, dy0 + 3, dw - 6, CH - (dy0 - oy) - 12);
    x.fillStyle = '#c8a24a'; x.fillRect(dx0 + dw - 9, oy + 82, 3, 10);
    cells.push({ u0: ox / W, u1: (ox + CW) / W, v0: 1 - (oy + CH) / H, v1: 1 - oy / H, doorU: doorAt, name });
  }
  const t = { map: tex(c, { repeat: false }), emissiveMap: tex(ec, { repeat: false }), rm: tex(mc, { color: false, repeat: false }), normalMap: reliefFrom(x, m, W, H, 1.6), cells };
  t.normalMap.wrapS = t.normalMap.wrapT = THREE.ClampToEdgeWrapping; return t;
}
export function planks() {
  const W = 256, H = 256; const r = rng(77); const [c, x] = cv(W, H);
  for (let y = 0; y < H; y += 32) { const v = r(); x.fillStyle = `rgb(${128 + v * 30},${92 + v * 20},${62 + v * 12})`; x.fillRect(0, y, W, 32); for (let k = 0; k < 40; k++) { x.fillStyle = `rgba(60,40,20,${0.05 + r() * 0.1})`; x.fillRect(r() * W, y + r() * 32, 20 + r() * 60, 1); } x.fillStyle = 'rgba(30,20,10,0.6)'; x.fillRect(0, y, W, 2); const j = r() * W; x.fillRect(j, y, 2, 32); }
  return tex(c);
}
// rows of colourful packets, cans and bottles on a supermarket shelf (one shelf face, 4 shelves)
export function groceries(seed = 1) {
  const W = 512, H = 256; const r = rng(seed * 13 + 5); const [c, x] = cv(W, H);
  x.fillStyle = '#e8e8e4'; x.fillRect(0, 0, W, H);
  for (let s = 0; s < 4; s++) {
    const y1 = (s + 1) * 64 - 8; x.fillStyle = '#b8bcc2'; x.fillRect(0, y1, W, 8); x.fillStyle = '#ffd60a'; x.fillRect(0, y1 + 2, W, 3);
    let px = 2; while (px < W - 4) { const kind = r(); const w = kind < 0.4 ? 14 + r() * 10 : kind < 0.7 ? 10 : 18 + r() * 12; const h = kind < 0.4 ? 30 + r() * 20 : kind < 0.7 ? 22 : 40 + r() * 12; const hue = r() * 360; const n = 2 + Math.floor(r() * 4);
      for (let q = 0; q < n && px < W - 4; q++) { x.fillStyle = `hsl(${hue},${55 + r() * 30}%,${40 + r() * 25}%)`; if (kind >= 0.4 && kind < 0.7) { x.fillRect(px, y1 - h, w, h); x.fillStyle = 'rgba(255,255,255,0.5)'; x.fillRect(px, y1 - h + 6, w, 4); } else { x.fillRect(px, y1 - h, w, h); x.fillStyle = 'rgba(255,255,255,0.75)'; x.fillRect(px + 2, y1 - h * 0.65, w - 4, h * 0.3); } px += w + 1; } px += 3; }
  }
  return tex(c);
}

// ---------- Lost Angels Metro ----------
// ballast with sleepers and the two running rails' shadows (u across the track, v along it: one sleeper per tile)
export function trackbed() {
  const W = 256, H = 64; const r = rng(31); const [c, x] = cv(W, H);
  x.fillStyle = '#6e6a64'; x.fillRect(0, 0, W, H);
  for (let k = 0; k < 900; k++) { const v = 70 + r() * 70; x.fillStyle = `rgb(${v},${v - 4},${v - 10})`; x.fillRect(r() * W, r() * H, 2 + r() * 3, 2 + r() * 3); }
  x.fillStyle = '#4a3a2c'; x.fillRect(W * 0.12, H * 0.3, W * 0.76, H * 0.4); x.fillStyle = 'rgba(0,0,0,0.25)'; x.fillRect(W * 0.12, H * 0.66, W * 0.76, H * 0.04);
  for (const u of [0.31, 0.69]) { x.fillStyle = '#3a3a3c'; x.fillRect(W * u - 5, 0, 10, H); x.fillStyle = '#8f9196'; x.fillRect(W * u - 2, 0, 4, H); }
  x.fillStyle = '#d9b526'; x.fillRect(W * 0.9, 0, 9, H); // third rail cover
  return tex(c);
}
// a metro car side: stainless body, window band, two double doors, red/orange stripe, logo and car number
export function trainSide(seed = 1) {
  const W = 1024, H = 256; const [c, x] = cv(W, H), [ec, e] = cv(W, H);
  const g = x.createLinearGradient(0, 0, 0, H); g.addColorStop(0, '#e9ecef'); g.addColorStop(0.5, '#c7ccd2'); g.addColorStop(1, '#9aa1a9'); x.fillStyle = g; x.fillRect(0, 0, W, H);
  for (let y = 150; y < H; y += 6) { x.fillStyle = 'rgba(0,0,0,0.06)'; x.fillRect(0, y, W, 2); } // fluting
  e.fillStyle = '#000'; e.fillRect(0, 0, W, H);
  x.fillStyle = '#d62828'; x.fillRect(0, 168, W, 14); x.fillStyle = '#f77f00'; x.fillRect(0, 184, W, 7);
  const doors = [0.27, 0.73]; const dw = 92;
  // window band
  for (let wx = 20; wx < W - 20; wx += 74) { if (doors.some((d) => Math.abs(wx + 30 - d * W) < dw / 2 + 34)) continue; x.fillStyle = '#1b222b'; x.fillRect(wx, 46, 60, 84); x.fillStyle = 'rgba(160,190,220,0.25)'; x.fillRect(wx + 4, 50, 22, 76); e.fillStyle = '#fff1c9'; e.fillRect(wx + 2, 48, 56, 80); }
  for (const d of doors) { const dx = d * W - dw / 2; x.fillStyle = '#5c636b'; x.fillRect(dx - 4, 20, dw + 8, 218); x.fillStyle = '#b8bec5'; x.fillRect(dx, 24, dw, 210); x.fillStyle = '#1b222b'; x.fillRect(dx + 8, 46, dw / 2 - 12, 96); x.fillRect(dx + dw / 2 + 4, 46, dw / 2 - 12, 96); x.fillStyle = '#3a3f45'; x.fillRect(dx + dw / 2 - 1, 24, 2, 210); e.fillStyle = '#fff1c9'; e.fillRect(dx + 8, 46, dw / 2 - 12, 96); e.fillRect(dx + dw / 2 + 4, 46, dw / 2 - 12, 96); }
  x.font = 'bold 30px Arial Black, Arial'; x.fillStyle = '#d62828'; x.fillText('LA METRO', W * 0.42, 152); x.font = 'bold 16px Arial'; x.fillStyle = '#333'; x.fillText(String(1200 + seed * 7), W * 0.9, 152);
  return { map: tex(c, { repeat: false }), emissiveMap: tex(ec, { repeat: false }) };
}
// the end of a car: the cab windscreen with headlights (cab) or a plain gangway end
export function trainEnd(cab) {
  const W = 256, H = 256; const [c, x] = cv(W, H), [ec, e] = cv(W, H); e.fillStyle = '#000'; e.fillRect(0, 0, W, H);
  x.fillStyle = '#c7ccd2'; x.fillRect(0, 0, W, H);
  if (cab) {
    x.fillStyle = '#d62828'; x.fillRect(0, 150, W, 26); x.fillStyle = '#121820'; x.beginPath(); x.moveTo(20, 30); x.lineTo(236, 30); x.lineTo(226, 130); x.lineTo(30, 130); x.closePath(); x.fill();
    x.fillStyle = 'rgba(160,190,220,0.3)'; x.fillRect(40, 38, 60, 84);
    for (const hx of [44, 212]) { x.fillStyle = '#f5f5f0'; x.beginPath(); x.arc(hx, 200, 13, 0, 7); x.fill(); e.fillStyle = '#ffffff'; e.beginPath(); e.arc(hx, 200, 13, 0, 7); e.fill(); }
    x.fillStyle = '#111'; x.fillRect(88, 6, 80, 20); x.fillStyle = '#ffb703'; x.font = 'bold 14px Arial'; x.textAlign = 'center'; x.fillText('LOOP', 128, 21); e.fillStyle = '#ffb703'; e.font = x.font; e.textAlign = 'center'; e.fillText('LOOP', 128, 21);
  } else { x.fillStyle = '#4a4f55'; x.fillRect(70, 20, 116, 236); x.fillStyle = '#2b2f33'; x.fillRect(80, 30, 96, 226); }
  return { map: tex(c, { repeat: false }), emissiveMap: tex(ec, { repeat: false }) };
}
