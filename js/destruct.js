// Big Steal Car — breakable buildings. Drive into a wall hard (or blow something up beside one) and it gives:
// a jagged hole is punched in the facade, a slab of wall tips off and smashes on the street, chunks of masonry
// (or glass) fly and bounce, and a cloud of dust rolls out. Debris settles and is cleared after a while.
import * as THREE from 'three';
import * as TX from './textures.js';
import { clamp } from './util.js';

const V3 = THREE.Vector3;
const MAXH = 32, MAXS = 10, PER = 64; // holes, falling slabs, chunks per material
// the holes are cut out of the walls in the shader: every facade (and shop front) discards what's inside one
export const HOLE_U = { uHoleA: { value: [] }, uHoleB: { value: [] }, uHoleN: { value: 0 } };
for (let i = 0; i < MAXH; i++) { HOLE_U.uHoleA.value.push(new THREE.Vector4()); HOLE_U.uHoleB.value.push(new THREE.Vector4()); }
const HOLE_FN = `
uniform vec4 uHoleA[${MAXH}]; uniform vec4 uHoleB[${MAXH}]; uniform int uHoleN; varying vec3 vHoleWP;
float bscHoles( vec3 p ) {
  float edge = 0.0;
  for ( int i = 0; i < ${MAXH}; i++ ) { if ( i >= uHoleN ) break;
    vec4 A = uHoleA[ i ], B = uHoleB[ i ]; vec3 q = p - A.xyz; float along = q.x * B.x + q.z * B.y;
    if ( abs( along ) > 0.8 ) continue;
    float u = -q.x * B.y + q.z * B.x, v = q.y; float r = length( vec2( u, v * 1.12 ) ); float a = atan( v, u );
    float R = A.w * ( 0.8 + 0.16 * sin( a * 5.0 + B.z ) + 0.1 * sin( a * 11.0 + B.z * 2.3 ) + 0.06 * sin( a * 23.0 + B.z * 5.1 ) );
    if ( r < R ) discard;
    edge = max( edge, 1.0 - smoothstep( R, R + 0.3, r ) );
  }
  return edge;
}`;
// patch a wall material so holes punch through it (keeps whatever onBeforeCompile it already has)
export function holeCut(mat) {
  if (mat.userData.holeCut) return; mat.userData.holeCut = true;
  const prev = mat.onBeforeCompile, prevKey = mat.customProgramCacheKey;
  mat.onBeforeCompile = (sh, r) => {
    if (prev) prev.call(mat, sh, r); Object.assign(sh.uniforms, HOLE_U);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vHoleWP;').replace('#include <project_vertex>', '#include <project_vertex>\n vHoleWP = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\n' + HOLE_FN)
      .replace('#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>\n float holeEdge = bscHoles( vHoleWP );')
      .replace('#include <color_fragment>', '#include <color_fragment>\n diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.36, 0.34, 0.31 ), holeEdge * 0.75 ) * ( 1.0 - holeEdge * 0.35 ); // (broken concrete round the edge)');
  };
  mat.customProgramCacheKey = () => (prevKey ? prevKey.call(mat) : '') + '-holes';
  mat.needsUpdate = true;
}
// debris blocks wear the building's own textures: each instance shows its own patch of the wall
function uvPatch(mat) {
  mat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 aUv;')
      .replace('#include <uv_vertex>', `#include <uv_vertex>
        #ifdef USE_MAP
          vMapUv = vMapUv * aUv.zw + aUv.xy;
        #endif
        #ifdef USE_NORMALMAP
          vNormalMapUv = vNormalMapUv * aUv.zw + aUv.xy;
        #endif
        #ifdef USE_ROUGHNESSMAP
          vRoughnessMapUv = vRoughnessMapUv * aUv.zw + aUv.xy;
        #endif
        #ifdef USE_METALNESSMAP
          vMetalnessMapUv = vMetalnessMapUv * aUv.zw + aUv.xy;
        #endif`);
  };
  mat.customProgramCacheKey = () => 'bsc-chunk';
  return mat;
}

export class Destruct {
  constructor(game) {
    this.g = game; this.chunks = []; this.packs = {}; this.hide = new THREE.Matrix4().makeScale(0, 0, 0);
    this.holes = []; this.slabs = []; this.cool = 0;
    // the room you see through a hole: plaster walls, a floor and a ceiling (back faces of a box set into the wall)
    const W = game.world;
    const plaster = (() => { const c = TX.concrete(1, 175); return new THREE.MeshStandardMaterial({ map: c.map, normalMap: c.normalMap, color: 0xb8b2a8, roughness: 0.95, side: THREE.BackSide }); })();
    this.roomMats = [
      [plaster, plaster, new THREE.MeshStandardMaterial({ map: TX.ceilingPanels(), color: 0x9a9a9a, roughness: 0.9, side: THREE.BackSide }), new THREE.MeshStandardMaterial({ map: TX.tiles(), roughness: 0.5, side: THREE.BackSide }), plaster, plaster],
      [plaster, plaster, plaster, new THREE.MeshStandardMaterial({ map: TX.planks(), roughness: 0.7, side: THREE.BackSide }), plaster, plaster],
    ];
    this.furnMat = new THREE.MeshStandardMaterial({ color: 0x5b4a3c, roughness: 0.8 });
    if (W) for (const m of W.facadeMats || []) holeCut(m);
  }
  // one instanced mesh per wall material (and one of plain concrete), made the first time it's needed
  pack(key) {
    if (this.packs[key]) return this.packs[key];
    const W = this.g.world; let src, tw = 4, th = 4;
    if (key === 'concrete') { const c = TX.concrete(1, 140); src = { map: c.map, normalMap: c.normalMap }; tw = th = 2.5; }
    else { const F = W.facade[key] || W.facade.stucco; src = { map: F.mat.map, normalMap: F.mat.normalMap, roughnessMap: F.mat.roughnessMap, metalnessMap: F.mat.metalnessMap }; tw = F.tw; th = F.th; }
    const mat = uvPatch(new THREE.MeshStandardMaterial({ ...src, roughness: src.roughnessMap ? 1 : 0.92, metalness: src.metalnessMap ? 1 : 0.02 }));
    const geo = new THREE.BoxGeometry(1, 1, 1); const mesh = new THREE.InstancedMesh(geo, mat, PER);
    const aUv = new THREE.InstancedBufferAttribute(new Float32Array(PER * 4), 4); geo.setAttribute('aUv', aUv);
    for (let i = 0; i < PER; i++) mesh.setMatrixAt(i, this.hide);
    mesh.castShadow = true; mesh.receiveShadow = true; mesh.frustumCulled = false; mesh.visible = false; this.g.scene.add(mesh);
    const c = new THREE.Color(1, 1, 1); for (let i = 0; i < PER; i++) mesh.setColorAt(i, c);
    const P = { key, mesh, aUv, tw, th, free: [], live: 0 }; for (let i = PER - 1; i >= 0; i--) P.free.push(i);
    this.packs[key] = P; return P;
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
    const g = this.g; const style = col.bld.style; const tint = col.bld.tint || [1, 1, 1];
    const pad = col.bld.pad ?? 0.3; const fx = x - nx * pad, fz = z - nz * pad; // the facade sits just inside the collider
    const near = this.holes.find((h) => h.col === col && Math.hypot(h.x - fx, h.z - fz) < 2.6 && Math.abs(h.y - y) < 2.6);
    const r0 = clamp(0.8 + pow * 0.45, 0.9, 2.3); let hole = near;
    if (!near) { // cut the hole and set a room in behind it
      if (this.holes.length >= MAXH) { const old = this.holes.shift(); g.scene.remove(old.room); }
      hole = { col, x: fx, y, z: fz, nx, nz, r: r0, seed: Math.random() * 100, room: null }; this.holes.push(hole);
      // a slab of wall above the hole tips off and smashes on the ground
      if (this.slabs.length < MAXS) this.slab(col, fx, y + r0 * 0.55, fz, nx, nz, r0 * 1.4, r0 * 0.8, why === 'blast');
    } else hole.r = Math.min(3.4, Math.max(hole.r, r0) + 0.35 + pow * 0.2); // hit it again and it gets bigger
    this.room(hole); this.syncHoles();
    // blocks of the wall itself (in its own texture and tint), some bare concrete from inside, and glass
    const N = Math.round(clamp(10 + pow * 14, 10, 40)); const glassy = style === 'glass' || style === 'teal'; const w = hole.r * 2, h = hole.r * 1.8;
    for (let i = 0; i < N; i++) {
      const out = why === 'blast' ? 5 + Math.random() * 9 : 1.5 + Math.random() * 5; const side = (Math.random() - 0.5) * (why === 'blast' ? 10 : 6);
      const tx = -nz, tz = nx; const s = (glassy && Math.random() < 0.6 ? 0.1 : 0.16) + Math.random() * (0.36 + pow * 0.12);
      const vx = nx * out + tx * side + (car ? car.vel.x * 0.15 : 0), vz = nz * out + tz * side + (car ? car.vel.z * 0.15 : 0);
      const key = Math.random() < 0.3 ? 'concrete' : style;
      this.chunk(fx + (Math.random() - 0.5) * w, y + (Math.random() - 0.5) * h, fz + (Math.random() - 0.5) * w * 0.3, vx, 2 + Math.random() * (why === 'blast' ? 9 : 5), vz, s, key, key === 'concrete' ? [1, 1, 1] : tint);
    }
    // dust
    for (let i = 0; i < 22 + pow * 10; i++) g.effects.smokeAt(fx + nx * 0.8 + (Math.random() - 0.5) * w, y - h * 0.3 + Math.random() * h, fz + nz * 0.8 + (Math.random() - 0.5) * w, nx * (1 + Math.random() * 3) + (Math.random() - 0.5) * 2, 0.2 + Math.random() * 1.5, nz * (1 + Math.random() * 3) + (Math.random() - 0.5) * 2, 2.2 + Math.random() * 2, 0.78, 0.4, 3.5);
    const p = new V3(fx, y, fz); g.audio.crash(p, 1.3); if (glassy) g.audio.glass(p); g.rig.shake(0.25);
    if (car === g.playerCar && g.playerCar) { this.cool = 1; }
  }
  // the room behind a hole: a box with its back faces showing, set into the building, sized to the hole
  room(hole) {
    const g = this.g; const W = Math.max(3.2, hole.r * 2 + 1.4), D = 4.2, bottom = Math.max(0.12, hole.y - hole.r - 0.4), top = Math.max(bottom + 3.2, hole.y + hole.r + 0.4), H = top - bottom;
    if (!hole.room) {
      const mats = this.roomMats[Math.floor(Math.random() * this.roomMats.length)];
      const box = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), mats); box.receiveShadow = true; const grp = new THREE.Group(); grp.add(box); hole.box = box;
      // a desk and a cabinet knocked about
      for (let k = 0; k < 2; k++) { const f = new THREE.Mesh(new THREE.BoxGeometry(0.8 + Math.random() * 0.8, 0.75 + Math.random() * 0.9, 0.6), this.furnMat); f.position.set((Math.random() - 0.5) * (W - 1.6), 0, -D * (0.45 + Math.random() * 0.35)); f.rotation.y = (Math.random() - 0.5) * 0.8; f.userData.h = f.geometry.parameters.height; f.receiveShadow = true; grp.add(f); }
      hole.room = grp; g.scene.add(grp);
    }
    const grp = hole.room; grp.position.set(hole.x, 0, hole.z); grp.rotation.y = Math.atan2(hole.nx, hole.nz);
    hole.box.scale.set(W, H, D); hole.box.position.set(0, bottom + H / 2, -D / 2 + 0.02);
    for (const f of grp.children) if (f !== hole.box) f.position.y = bottom + f.userData.h / 2;
  }
  syncHoles() {
    const A = HOLE_U.uHoleA.value, B = HOLE_U.uHoleB.value; let n = 0;
    for (const h of this.holes) { if (n >= MAXH) break; A[n].set(h.x, h.y, h.z, h.r); B[n].set(h.nx, h.nz, h.seed, 0); n++; }
    HOLE_U.uHoleN.value = n;
  }
  chunk(x, y, z, vx, vy, vz, s, key = 'concrete', tint = [1, 1, 1]) {
    s = Math.min(s, 1.3); // (rubble, not boulders)
    const P = this.pack(key);
    if (!P.free.length) { const j = this.chunks.findIndex((k) => k.P === P); if (j >= 0) { const old = this.chunks.splice(j, 1)[0]; P.free.push(old.i); P.live--; } else return; }
    const i = P.free.pop(); P.live++; P.mesh.visible = true;
    const sc = new V3(s * (0.7 + Math.random() * 0.6), s * (0.5 + Math.random() * 0.5), s * (0.6 + Math.random() * 0.5));
    P.aUv.setXYZW(i, Math.random(), Math.random(), sc.x / P.tw, sc.y / P.th); P.aUv.needsUpdate = true;
    const k = { P, i, p: new V3(x, y, z), v: new V3(vx, vy, vz), q: new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.random() * 3, Math.random() * 3, Math.random() * 3)), w: new V3((Math.random() - 0.5) * 12, (Math.random() - 0.5) * 12, (Math.random() - 0.5) * 12), s: sc, t: 0, rest: false };
    this.chunks.push(k); const sh = 0.85 + Math.random() * 0.2; P.mesh.setColorAt(i, new THREE.Color(tint[0] * sh, tint[1] * sh, tint[2] * sh)); P.mesh.instanceColor.needsUpdate = true;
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
    this.cool = Math.max(0, this.cool - dt); const dirty = new Set();
    for (let n = this.chunks.length - 1; n >= 0; n--) {
      const k = this.chunks[n]; k.t += dt; const P = k.P;
      if (!k.rest) {
        k.v.y -= 9.81 * dt; k.p.addScaledVector(k.v, dt); const wl = k.w.length(); if (wl > 1e-3) { dq.setFromAxisAngle(ax.copy(k.w).multiplyScalar(1 / wl), wl * dt); k.q.premultiply(dq); }
        const gy = W.ground(k.p.x, k.p.z) + k.s.y * 0.5;
        if (k.p.y < gy) { k.p.y = gy; if (k.v.y < 0) k.v.y = -k.v.y * 0.3; k.v.x *= 0.62; k.v.z *= 0.62; k.w.multiplyScalar(0.55); if (k.v.lengthSq() < 0.25) { k.rest = true; k.v.set(0, 0, 0); } }
        if (gy < -1.5 && k.p.y < -1) { k.t = 99; } // into the sea
        dirty.add(P);
      } else if (k.t > 40) { k.p.y -= dt * 0.3; dirty.add(P); }
      if (k.t > 43 || k.t > 98) { P.mesh.setMatrixAt(k.i, this.hide); P.free.push(k.i); P.live--; this.chunks.splice(n, 1); dirty.add(P); if (!P.live) P.mesh.visible = false; continue; }
      m4.compose(k.p, k.q, k.s); P.mesh.setMatrixAt(k.i, m4);
    }
    for (const P of dirty) P.mesh.instanceMatrix.needsUpdate = true;
    for (let n = this.slabs.length - 1; n >= 0; n--) {
      const s = this.slabs[n]; s.v.y -= 9.81 * dt; s.m.position.addScaledVector(s.v, dt); s.tip += dt * s.wt; s.m.rotateX(dt * s.wt); s.m.rotateZ((Math.random() - 0.5) * dt);
      const gy = W.ground(s.m.position.x, s.m.position.z);
      if (s.m.position.y < gy + 0.4) { // smash
        const p = s.m.position; const st = s.col.bld.style, tn = s.col.bld.tint || [1, 1, 1];
        for (let i = 0; i < 14; i++) { const key = Math.random() < 0.3 ? 'concrete' : st; this.chunk(p.x + (Math.random() - 0.5) * s.w, gy + 0.3, p.z + (Math.random() - 0.5) * s.w, s.nx * 2 + (Math.random() - 0.5) * 5, 1 + Math.random() * 3, s.nz * 2 + (Math.random() - 0.5) * 5, 0.25 + Math.random() * 0.45, key, key === 'concrete' ? [1, 1, 1] : tn); }
        for (let i = 0; i < 12; i++) g.effects.smokeAt(p.x + (Math.random() - 0.5) * s.w, gy + 0.4, p.z + (Math.random() - 0.5) * s.w, (Math.random() - 0.5) * 3, 0.4 + Math.random(), (Math.random() - 0.5) * 3, 2 + Math.random() * 1.5, 0.82, 0.45, 2.5);
        g.audio.thud(p, 1.2); g.scene.remove(s.m); s.m.geometry.dispose(); this.slabs.splice(n, 1);
      } else if (s.m.position.y < -30) { g.scene.remove(s.m); s.m.geometry.dispose(); this.slabs.splice(n, 1); }
    }
  }
}
