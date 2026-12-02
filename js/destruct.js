// Big Steal Car — breakable buildings. Drive into a wall hard (or blow something up beside one) and it gives:
// a jagged hole is punched in the facade, a slab of wall tips off and smashes on the street, chunks of masonry
// (or glass) fly and bounce, and a cloud of dust rolls out. Debris settles and is cleared after a while.
import * as THREE from 'three';
import * as TX from './textures.js';
import { clamp } from './util.js';

const V3 = THREE.Vector3;
const MAXC = 320, MAXH = 48, MAXS = 10;
// chunk colours by facade style (the building's own tint is mixed in)
const PAL = {
  brick: [[0.62, 0.3, 0.22], [0.52, 0.25, 0.18], [0.72, 0.68, 0.62]], glass: [[0.55, 0.72, 0.82], [0.68, 0.7, 0.72], [0.4, 0.5, 0.58]], teal: [[0.4, 0.66, 0.68], [0.68, 0.7, 0.72], [0.3, 0.45, 0.48]],
  office: [[0.8, 0.74, 0.62], [0.7, 0.68, 0.64], [0.55, 0.52, 0.48]], dark: [[0.22, 0.23, 0.25], [0.4, 0.42, 0.45], [0.6, 0.6, 0.6]], stucco: [[0.9, 0.86, 0.8], [0.75, 0.73, 0.7], [0.6, 0.58, 0.55]],
  warehouse: [[0.62, 0.66, 0.7], [0.5, 0.52, 0.55], [0.7, 0.66, 0.6]], house: [[0.92, 0.9, 0.86], [0.6, 0.45, 0.32], [0.7, 0.7, 0.68]],
};
function holeTexture() {
  const N = 256; const [c, x] = TX.cv(N, N); x.clearRect(0, 0, N, N);
  const pts = []; for (let k = 0; k < 26; k++) { const a = (k / 26) * Math.PI * 2; const r = N * (0.36 + Math.random() * 0.12) * (1 - 0.18 * Math.max(0, Math.sin(a))); pts.push([N / 2 + Math.cos(a) * r, N / 2 + Math.sin(a) * r * 0.92 + 8]); }
  // broken rim: lighter shattered masonry
  x.fillStyle = '#8f8a83'; x.beginPath(); pts.forEach(([a, b], i) => { const ox = (a - N / 2) * 1.12 + N / 2, oy = (b - N / 2) * 1.12 + N / 2; i ? x.lineTo(ox, oy) : x.moveTo(ox, oy); }); x.closePath(); x.fill();
  for (let k = 0; k < 120; k++) { const [a, b] = pts[k % pts.length]; const ox = (a - N / 2) * (1.02 + Math.random() * 0.14) + N / 2, oy = (b - N / 2) * (1.02 + Math.random() * 0.14) + N / 2; x.fillStyle = `rgba(${90 + Math.random() * 80},${85 + Math.random() * 70},${80 + Math.random() * 60},0.9)`; x.fillRect(ox - 4, oy - 3, 4 + Math.random() * 8, 3 + Math.random() * 6); }
  // the dark inside
  const g = x.createRadialGradient(N / 2, N / 2 + 10, 10, N / 2, N / 2, N * 0.45); g.addColorStop(0, '#060606'); g.addColorStop(0.75, '#141312'); g.addColorStop(1, '#2a2826');
  x.fillStyle = g; x.beginPath(); pts.forEach(([a, b], i) => (i ? x.lineTo(a, b) : x.moveTo(a, b))); x.closePath(); x.fill();
  // bent rebar and a broken floor slab line inside
  x.strokeStyle = '#3d2a1e'; x.lineWidth = 3; for (let k = 0; k < 6; k++) { x.beginPath(); const sx = N * 0.25 + Math.random() * N * 0.5; x.moveTo(sx, N * 0.22); x.quadraticCurveTo(sx + (Math.random() - 0.5) * 50, N * 0.4, sx + (Math.random() - 0.5) * 70, N * 0.55); x.stroke(); }
  x.fillStyle = '#4a4744'; x.fillRect(N * 0.18, N * 0.62, N * 0.64, 10);
  const t = TX.tex(c, { repeat: false }); return t;
}

export class Destruct {
  constructor(game) {
    this.g = game; const sc = game.scene;
    this.mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ roughness: 0.92, metalness: 0.05 }), MAXC);
    this.mesh.castShadow = true; this.mesh.receiveShadow = true; this.mesh.frustumCulled = false; this.mesh.count = 0; sc.add(this.mesh);
    const c = new THREE.Color(1, 1, 1); for (let i = 0; i < MAXC; i++) this.mesh.setColorAt(i, c);
    this.chunks = []; this.free = []; for (let i = 0; i < MAXC; i++) this.free.push(i); this.hide = new THREE.Matrix4().makeScale(0, 0, 0);
    for (let i = 0; i < MAXC; i++) this.mesh.setMatrixAt(i, this.hide);
    this.holeMat = new THREE.MeshStandardMaterial({ map: holeTexture(), transparent: true, alphaTest: 0.05, roughness: 1, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
    this.holes = []; this.slabs = []; this.cool = 0;
  }
  // a car hit a building collider: n points out of the wall
  wallHit(car, col, p, n, vn) {
    if (vn < 8.5) return; const pow = clamp((vn - 8.5) / 10, 0, 1.6);
    this.breach(col, p.x, Math.max(1.2, Math.min(p.y + 0.4, 2.2)), p.z, n.x, n.z, 1.0 + pow, 'car', car);
  }
  // an explosion: every building face within reach takes a hole facing the blast
  blast(p, r, B) {
    const W = this.g.world; const L = W.query(p.x - r, p.z - r, p.x + r, p.z + r, this._q || (this._q = [])); let n = 0;
    for (const col of L) {
      if (!col.bld || n >= 3) continue; let qx, qz;
      if (col.k === 0) { qx = clamp(p.x, col.x0, col.x1); qz = clamp(p.z, col.z0, col.z1); }
      else if (col.k === 2) [qx, qz] = W.polyClosest(col, p.x, p.z);
      else { const dx = p.x - col.x, dz = p.z - col.z, d = Math.hypot(dx, dz) || 1; qx = col.x + dx / d * col.r; qz = col.z + dz / d * col.r; }
      let nx = p.x - qx, nz = p.z - qz; const d = Math.hypot(nx, nz); if (d > r * 0.75 || p.y > col.y1 + 2) continue;
      if (d < 0.01) { nx = 1; nz = 0; } else { nx /= d; nz /= d; }
      const k = clamp(1 - d / (r * 0.75), 0, 1); const pw = clamp(B && B.power ? B.power / 900 : 1, 0.35, 2.2) * (0.6 + k * 0.6); // (B.power is in car-damage units: a car bomb is 380, an RPG 1400)
      this.breach(col, qx, clamp(p.y + 0.5, 1.2, col.y1 - 1), qz, nx, nz, 1.2 + pw * 0.9, 'blast'); n++;
    }
  }
  breach(col, x, y, z, nx, nz, pow, why, car) {
    const g = this.g; const style = col.bld.style; const pal = PAL[style] || PAL.stucco; const tint = col.bld.tint || [1, 1, 1];
    const pad = col.bld.pad ?? 0.3; const fx = x - nx * pad, fz = z - nz * pad; // the facade sits just inside the collider
    const near = this.holes.find((h) => h.col === col && Math.hypot(h.x - fx, h.z - fz) < 2.4 && Math.abs(h.y - y) < 2.5);
    const w = clamp(1.6 + pow * 0.9, 1.8, 4.6), h = w * 0.85;
    if (!near) { // the hole
      let m; if (this.holes.length >= MAXH) { const old = this.holes.shift(); m = old.m; } else { m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), this.holeMat); m.renderOrder = 1; g.scene.add(m); }
      m.scale.set(w, h, 1); m.position.set(fx + nx * 0.05, y, fz + nz * 0.05); m.rotation.set(0, Math.atan2(nx, nz), (Math.random() - 0.5) * 0.4); m.visible = true;
      this.holes.push({ m, col, x: fx, y, z: fz });
      // a slab of wall above the hole tips off and smashes on the ground
      if (this.slabs.length < MAXS) this.slab(col, fx, y + h * 0.3, fz, nx, nz, w * 0.75, h * 0.55, why === 'blast');
    }
    // chunks of masonry/glass
    const N = Math.round(clamp(10 + pow * 14, 10, 44)); const glassy = style === 'glass' || style === 'teal';
    for (let i = 0; i < N; i++) {
      const c = pal[(Math.random() * pal.length) | 0]; const mix = Math.random() < 0.5 ? 0.6 : 0; const col3 = [c[0] * (1 - mix) + c[0] * tint[0] * mix, c[1] * (1 - mix) + c[1] * tint[1] * mix, c[2] * (1 - mix) + c[2] * tint[2] * mix];
      const out = why === 'blast' ? 5 + Math.random() * 9 : 1.5 + Math.random() * 5; const side = (Math.random() - 0.5) * (why === 'blast' ? 10 : 6);
      const tx = -nz, tz = nx; const s = (glassy && Math.random() < 0.6 ? 0.12 : 0.2) + Math.random() * (0.5 + pow * 0.15);
      const vx = nx * out + tx * side + (car ? car.vel.x * 0.15 : 0), vz = nz * out + tz * side + (car ? car.vel.z * 0.15 : 0);
      this.chunk(fx + (Math.random() - 0.5) * w, y + (Math.random() - 0.5) * h, fz + (Math.random() - 0.5) * w * 0.3, vx, 2 + Math.random() * (why === 'blast' ? 9 : 5), vz, s, glassy && Math.random() < 0.5 ? [0.6, 0.78, 0.86] : col3);
    }
    // dust
    for (let i = 0; i < 22 + pow * 10; i++) g.effects.smokeAt(fx + nx * 0.8 + (Math.random() - 0.5) * w, y - h * 0.3 + Math.random() * h, fz + nz * 0.8 + (Math.random() - 0.5) * w, nx * (1 + Math.random() * 3) + (Math.random() - 0.5) * 2, 0.2 + Math.random() * 1.5, nz * (1 + Math.random() * 3) + (Math.random() - 0.5) * 2, 1.6 + Math.random() * 1.8, 0.82, 0.5, 2.6 + Math.random() * 2);
    const p = new V3(fx, y, fz); g.audio.crash(p, 1.3); if (glassy) g.audio.glass(p); g.rig.shake(0.25);
    if (car === g.playerCar && g.playerCar) { this.cool = 1; }
  }
  chunk(x, y, z, vx, vy, vz, s, col) {
    s = Math.min(s, 1.3); // (rubble, not boulders)
    if (!this.free.length) { const old = this.chunks.shift(); this.free.push(old.i); }
    const i = this.free.pop(); const k = { i, p: new V3(x, y, z), v: new V3(vx, vy, vz), q: new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.random() * 3, Math.random() * 3, Math.random() * 3)), w: new V3((Math.random() - 0.5) * 12, (Math.random() - 0.5) * 12, (Math.random() - 0.5) * 12), s: new V3(s * (0.7 + Math.random() * 0.6), s * (0.5 + Math.random() * 0.5), s * (0.7 + Math.random() * 0.6)), t: 0, rest: false };
    this.chunks.push(k); this.mesh.setColorAt(i, new THREE.Color(col[0], col[1], col[2])); this.mesh.instanceColor.needsUpdate = true;
  }
  // a facade slab (the building's own wall material) that falls away from the wall and breaks up when it lands
  slab(col, x, y, z, nx, nz, w, h, blown) {
    const W = this.g.world; const F = W.facade[col.bld.style] || W.facade.stucco; const geo = new THREE.BoxGeometry(w, h, 0.4);
    const uv = geo.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * w / F.tw + x * 0.05, uv.getY(i) * h / F.th + y / F.th);
    const m = new THREE.Mesh(geo, F.mat); m.castShadow = true; m.position.set(x + nx * 0.2, y, z + nz * 0.2); m.rotation.y = Math.atan2(nx, nz); this.g.scene.add(m);
    this.slabs.push({ m, col, v: new V3(nx * (blown ? 7 : 2.2), blown ? 3 : 0.5, nz * (blown ? 7 : 2.2)), tip: 0, wt: blown ? 2.5 : 1.4, nx, nz, w, h });
  }
  update(dt) {
    const g = this.g, W = g.world; const m4 = this._m || (this._m = new THREE.Matrix4()); const dq = this._dq || (this._dq = new THREE.Quaternion()); const ax = this._ax || (this._ax = new V3());
    let dirty = false; this.cool = Math.max(0, this.cool - dt);
    for (let n = this.chunks.length - 1; n >= 0; n--) {
      const k = this.chunks[n]; k.t += dt;
      if (!k.rest) {
        k.v.y -= 9.81 * dt; k.p.addScaledVector(k.v, dt); const wl = k.w.length(); if (wl > 1e-3) { dq.setFromAxisAngle(ax.copy(k.w).multiplyScalar(1 / wl), wl * dt); k.q.premultiply(dq); }
        const gy = W.ground(k.p.x, k.p.z) + k.s.y * 0.5;
        if (k.p.y < gy) { k.p.y = gy; if (k.v.y < 0) k.v.y = -k.v.y * 0.3; k.v.x *= 0.62; k.v.z *= 0.62; k.w.multiplyScalar(0.55); if (k.v.lengthSq() < 0.25) { k.rest = true; k.v.set(0, 0, 0); } }
        if (gy < -1.5 && k.p.y < -1) { k.t = 99; } // into the sea
        dirty = true;
      } else if (k.t > 28) { k.p.y -= dt * 0.3; dirty = true; }
      if (k.t > 31 || k.t > 98) { this.mesh.setMatrixAt(k.i, this.hide); this.free.push(k.i); this.chunks.splice(n, 1); dirty = true; continue; }
      m4.compose(k.p, k.q, k.s); this.mesh.setMatrixAt(k.i, m4);
    }
    this.mesh.count = MAXC; if (dirty) this.mesh.instanceMatrix.needsUpdate = true;
    for (let n = this.slabs.length - 1; n >= 0; n--) {
      const s = this.slabs[n]; s.v.y -= 9.81 * dt; s.m.position.addScaledVector(s.v, dt); s.tip += dt * s.wt; s.m.rotateX(dt * s.wt); s.m.rotateZ((Math.random() - 0.5) * dt);
      const gy = W.ground(s.m.position.x, s.m.position.z);
      if (s.m.position.y < gy + 0.4) { // smash
        const p = s.m.position; const pal = PAL[s.col.bld.style] || PAL.stucco;
        for (let i = 0; i < 14; i++) { const c = pal[(Math.random() * pal.length) | 0]; this.chunk(p.x + (Math.random() - 0.5) * s.w, gy + 0.3, p.z + (Math.random() - 0.5) * s.w, s.nx * 2 + (Math.random() - 0.5) * 5, 1 + Math.random() * 3, s.nz * 2 + (Math.random() - 0.5) * 5, 0.25 + Math.random() * 0.45, c); }
        for (let i = 0; i < 12; i++) g.effects.smokeAt(p.x + (Math.random() - 0.5) * s.w, gy + 0.4, p.z + (Math.random() - 0.5) * s.w, (Math.random() - 0.5) * 3, 0.4 + Math.random(), (Math.random() - 0.5) * 3, 2 + Math.random() * 1.5, 0.82, 0.45, 2.5);
        g.audio.thud(p, 1.2); g.scene.remove(s.m); s.m.geometry.dispose(); this.slabs.splice(n, 1);
      } else if (s.m.position.y < -30) { g.scene.remove(s.m); s.m.geometry.dispose(); this.slabs.splice(n, 1); }
    }
  }
}
