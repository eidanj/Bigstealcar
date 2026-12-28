// Big Steal Car — street life: pigeons that scatter when you come through, dog walkers, people who stop to chat or
// look in a shop window, joggers, phone calls, steam from street vents, ambulances on a call (traffic pulls over),
// and the sounds that go with it all.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CITY } from './config.js';
import { R, clamp, rng } from './util.js';

const V3 = THREE.Vector3; const AY = new V3(0, 1, 0), AX = new V3(1, 0, 0), AZ = new V3(0, 0, 1);
const _m = new THREE.Matrix4(), _m2 = new THREE.Matrix4(), _m3 = new THREE.Matrix4(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _s = new V3(), _p = new V3(), _w = new V3();
const ZERO = new THREE.Matrix4().makeScale(0, 0, 0);
const { CURB } = CITY;
const inst = (geo, mat, n, scene) => { const m = new THREE.InstancedMesh(geo, mat, n); m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); m.castShadow = true; m.receiveShadow = true; m.frustumCulled = false; for (let i = 0; i < n; i++) { m.setMatrixAt(i, ZERO); m.setColorAt(i, new THREE.Color(1, 1, 1)); } scene.add(m); return m; };
const rbox = (w, h, d, r = 0.02) => new RoundedBoxGeometry(w, h, d, 2, r);

// ---------------- pigeons ----------------
const PIG_COLS = [0x7f8794, 0x6f7784, 0x8a919c, 0x5d636d, 0x9aa0a8, 0xb8b2a8, 0x6b5e52, 0xd8d6d0];
class Pigeons {
  constructor(g) {
    this.g = g; this.max = 44; this.birds = []; this.flocks = []; this.spawnT = 1.5; this.cooT = 4;
    const body = mergeGeometries([new THREE.SphereGeometry(0.1, 10, 7).scale(0.85, 0.78, 1.38).translate(0, 0.14, 0), new THREE.SphereGeometry(0.052, 8, 6).translate(0, 0.25, 0.115),
      new THREE.ConeGeometry(0.013, 0.045, 5).rotateX(Math.PI / 2).translate(0, 0.243, 0.172), new THREE.BoxGeometry(0.1, 0.018, 0.13).translate(0, 0.15, -0.18),
      new THREE.CylinderGeometry(0.007, 0.007, 0.07, 4).translate(0.03, 0.035, 0.01), new THREE.CylinderGeometry(0.007, 0.007, 0.07, 4).translate(-0.03, 0.035, 0.01)]);
    const mat = new THREE.MeshStandardMaterial({ roughness: 0.85 });
    this.mBody = inst(body, mat, this.max, g.scene); this.mWL = inst(new THREE.BoxGeometry(0.2, 0.012, 0.13).translate(-0.1, 0, -0.01), mat, this.max, g.scene); this.mWR = inst(new THREE.BoxGeometry(0.2, 0.012, 0.13).translate(0.1, 0, -0.01), mat, this.max, g.scene);
    this.free = []; for (let i = this.max - 1; i >= 0; i--) this.free.push(i);
  }
  spawnFlock() {
    const g = this.g, W = g.world, f = g.focus; if (!W.rings.length) return;
    for (let t = 0; t < 12; t++) {
      const ring = W.rings[Math.floor(Math.random() * W.rings.length)]; const n = ring.pts.length; const i = Math.floor(Math.random() * n), j = (i + 1) % n; const u = Math.random();
      const [ax, az] = ring.pts[i], [bx, bz] = ring.pts[j]; const x = ax + (bx - ax) * u, z = az + (bz - az) * u; const d = Math.hypot(x - f.x, z - f.z);
      if (d < 26 || d > 110) continue; if (d < 70 && g.inView(x, z, 3)) continue; if (this.flocks.some((fl) => Math.hypot(fl.x - x, fl.z - z) < 30)) continue;
      const k = Math.min(this.free.length, 5 + Math.floor(Math.random() * 6)); if (k < 3) return;
      const fl = { x, z, birds: [], scared: false, t: 0 }; this.flocks.push(fl);
      for (let b = 0; b < k; b++) { const a = Math.random() * 6.28, r = Math.sqrt(Math.random()) * 2.2; const bx2 = x + Math.cos(a) * r, bz2 = z + Math.sin(a) * r;
        const bird = { i: this.free.pop(), fl, x: bx2, y: W.ground(bx2, bz2), z: bz2, yaw: Math.random() * 6.28, st: 'ground', vx: 0, vy: 0, vz: 0, walkT: 0, peck: Math.random() * 5, flap: 0, delay: 0, t: 0 };
        const wc = new THREE.Color(PIG_COLS[Math.floor(Math.random() * 4)]); this.mBody.setColorAt(bird.i, new THREE.Color(PIG_COLS[Math.floor(Math.random() * PIG_COLS.length)])); this.mWL.setColorAt(bird.i, wc); this.mWR.setColorAt(bird.i, wc);
        fl.birds.push(bird); this.birds.push(bird); }
      for (const m of [this.mBody, this.mWL, this.mWR]) if (m.instanceColor) m.instanceColor.needsUpdate = true;
      return;
    }
  }
  scare(fl, sx, sz) {
    if (fl.scared) return; fl.scared = true; const g = this.g; const a = g.audio.att({ x: fl.x, z: fl.z }, 10);
    if (a > 0.05) for (let k = 0; k < 4; k++) g.audio.burst(1600 + Math.random() * 1400, 1.2, 0.22, 0.16 * a, 'bandpass', k * 0.07 + Math.random() * 0.05);
    for (const b of fl.birds) { let dx = b.x - sx, dz = b.z - sz; const d = Math.hypot(dx, dz) || 1; dx /= d; dz /= d; const sp = 3 + Math.random() * 2.5; const sa = (Math.random() - 0.5) * 1.4;
      const c = Math.cos(sa), s = Math.sin(sa); b.vx = (dx * c - dz * s) * sp; b.vz = (dx * s + dz * c) * sp; b.vy = 2.2 + Math.random() * 2; b.delay = Math.random() * 0.35; b.st = 'fly'; b.t = 0; }
  }
  update(dt) {
    const g = this.g, W = g.world, f = g.focus; const pc = g.player && g.player.char; const car = g.playerCar;
    this.spawnT -= dt; if (this.spawnT <= 0) { this.spawnT = 2.5; if (this.flocks.length < 4 && g.state === 'play' && !g.indoor) this.spawnFlock(); }
    const shot = g.weapons && g.t - g.weapons.lastShot < 0.15;
    for (let q = this.flocks.length - 1; q >= 0; q--) {
      const fl = this.flocks[q]; fl.t += dt; const d = Math.hypot(fl.x - f.x, fl.z - f.z);
      if (!fl.scared) {
        // what sends them up: you on foot, a car coming through, a gunshot, a passer-by walking into them
        if (pc && !car && pc.state === 'walk') { const dp = Math.hypot(pc.pos.x - fl.x, pc.pos.z - fl.z); if (dp < (pc.speed > 3 ? 6.5 : 3.6)) this.scare(fl, pc.pos.x, pc.pos.z); }
        if (shot && d < 45) this.scare(fl, f.x, f.z);
        if (!fl.scared) for (const c of g.cars) { if (c.speed < 2.5) continue; const dc = Math.hypot(c.pos.x - fl.x, c.pos.z - fl.z); if (dc < 7 + c.speed * 0.25) { this.scare(fl, c.pos.x, c.pos.z); break; } }
        if (!fl.scared && (fl.chk = (fl.chk || 0) - dt) <= 0) { fl.chk = 0.4; for (const h of g.peds.list) { if (h.state !== 'walk') continue; if (Math.hypot(h.pos.x - fl.x, h.pos.z - fl.z) < 1.3) { this.scare(fl, h.pos.x, h.pos.z); break; } } }
        if (!fl.scared && d < 30 && (this.cooT -= dt) <= 0) { this.cooT = 3 + Math.random() * 5; const a = g.audio.att({ x: fl.x, z: fl.z }, 6) * 0.6; if (a > 0.05) { g.audio.tone(390, 'sine', 0.18, 0.03 * a, 0, g.audio.sfx, 300); g.audio.tone(360, 'sine', 0.3, 0.025 * a, 0.22, g.audio.sfx, 290); } }
      }
      const gone = fl.birds.every((b) => b.st === 'gone');
      if (gone || d > 160) { for (const b of fl.birds) this.kill(b); this.flocks.splice(q, 1); }
    }
    for (const b of this.birds) {
      if (b.st === 'gone') continue; b.t += dt;
      if (b.st === 'ground') {
        b.peck += dt; b.walkT -= dt;
        if (b.walkT < -1.2 - Math.random() * 3) { b.walkT = 0.3 + Math.random() * 0.6; b.yaw += (Math.random() - 0.5) * 2.4; } // a few steps somewhere new
        if (b.walkT > 0) { const nx = b.x + Math.sin(b.yaw) * 0.32 * dt, nz = b.z + Math.cos(b.yaw) * 0.32 * dt; if (Math.hypot(nx - b.fl.x, nz - b.fl.z) < 3) { b.x = nx; b.z = nz; } else b.yaw += Math.PI; }
        b.y = W.ground(b.x, b.z);
      } else if (b.st === 'fly') {
        if (b.delay > 0) { b.delay -= dt; continue; }
        b.vy = Math.min(b.vy + 2.2 * dt, 5); b.x += b.vx * dt; b.y += b.vy * dt; b.z += b.vz * dt; b.vx *= 1 + 0.25 * dt; b.vz *= 1 + 0.25 * dt; b.yaw = Math.atan2(b.vx, b.vz); b.flap += dt * 28;
        if (b.t > 7 || b.y > 40) b.st = 'gone';
      }
    }
  }
  kill(b) { if (b.i == null) return; this.mBody.setMatrixAt(b.i, ZERO); this.mWL.setMatrixAt(b.i, ZERO); this.mWR.setMatrixAt(b.i, ZERO); this.free.push(b.i); b.i = null; b.st = 'gone'; const k = this.birds.indexOf(b); if (k >= 0) this.birds.splice(k, 1); }
  draw() {
    for (const b of this.birds) {
      if (b.i == null) continue; if (b.st === 'gone') { this.mBody.setMatrixAt(b.i, ZERO); this.mWL.setMatrixAt(b.i, ZERO); this.mWR.setMatrixAt(b.i, ZERO); continue; }
      const fly = b.st === 'fly' && b.delay <= 0; const pitch = fly ? -0.35 : (b.walkT > 0 ? 0 : Math.max(0, Math.sin(b.peck * 3.1)) * 0.55); // (pecking at crumbs)
      _q.setFromAxisAngle(AY, b.yaw); _q2.setFromAxisAngle(AX, pitch); _q.multiply(_q2); _m.compose(_p.set(b.x, b.y + (b.walkT > 0 ? Math.abs(Math.sin(b.t * 18)) * 0.02 : 0), b.z), _q, _s.set(1, 1, 1));
      this.mBody.setMatrixAt(b.i, _m);
      if (fly) { const fa = Math.sin(b.flap) * 1.1;
        _m2.makeRotationZ(fa).premultiply(_m3.makeTranslation(-0.055, 0.17, 0)); _m2.premultiply(_m); this.mWL.setMatrixAt(b.i, _m2);
        _m2.makeRotationZ(-fa).premultiply(_m3.makeTranslation(0.055, 0.17, 0)); _m2.premultiply(_m); this.mWR.setMatrixAt(b.i, _m2);
      } else { // folded back along its sides
        _m2.makeRotationY(-1.38).multiply(_m3.makeRotationZ(-0.25)).premultiply(_m3.makeTranslation(-0.075, 0.175, 0.07)); _m2.scale(_s.set(1, 1, 0.7)); _m2.premultiply(_m); this.mWL.setMatrixAt(b.i, _m2);
        _m2.makeRotationY(1.38).multiply(_m3.makeRotationZ(0.25)).premultiply(_m3.makeTranslation(0.075, 0.175, 0.07)); _m2.scale(_s.set(1, 1, 0.7)); _m2.premultiply(_m); this.mWR.setMatrixAt(b.i, _m2); }
    }
    this.mBody.instanceMatrix.needsUpdate = true; this.mWL.instanceMatrix.needsUpdate = true; this.mWR.instanceMatrix.needsUpdate = true;
  }
}

// ---------------- dogs ----------------
const DOG = [
  { name: 'lab', size: 1.0, len: 1, leg: 1, c1: 0xd9b07a, c2: 0xc9a06a, flop: true }, { name: 'black', size: 1.05, len: 1, leg: 1, c1: 0x232325, c2: 0x2e2e30, flop: true },
  { name: 'terrier', size: 0.66, len: 0.95, leg: 0.85, c1: 0xf0ece4, c2: 0xb58a5a, flop: false }, { name: 'dachshund', size: 0.7, len: 1.5, leg: 0.55, c1: 0x7b4a24, c2: 0x5a341a, flop: true },
  { name: 'husky', size: 1.0, len: 1, leg: 1.05, c1: 0x9ba1a8, c2: 0xf2f2f2, flop: false }, { name: 'shepherd', size: 1.08, len: 1.05, leg: 1.05, c1: 0x8a5a2b, c2: 0x241a12, flop: false },
  { name: 'pug', size: 0.6, len: 0.85, leg: 0.8, c1: 0xd8bf96, c2: 0x2a2420, flop: true }, { name: 'poodle', size: 0.78, len: 0.9, leg: 1.2, c1: 0xf4f1ea, c2: 0xe6e0d4, flop: true },
];
class Dogs {
  constructor(g) {
    this.g = g; this.max = 10; this.list = []; this.free = []; for (let i = this.max - 1; i >= 0; i--) this.free.push(i);
    const mat = new THREE.MeshStandardMaterial({ roughness: 0.95 });
    this.m = { body: inst(rbox(0.26, 0.25, 0.56, 0.07), mat, this.max, g.scene), head: inst(rbox(0.2, 0.2, 0.22, 0.05), mat, this.max, g.scene), snout: inst(rbox(0.12, 0.1, 0.15, 0.03), mat, this.max, g.scene),
      ear: inst(rbox(0.05, 0.11, 0.08, 0.015).translate(0, -0.04, 0), mat, this.max * 2, g.scene), leg: inst(rbox(0.075, 0.32, 0.08, 0.02).translate(0, -0.16, 0), mat, this.max * 4, g.scene),
      tail: inst(rbox(0.05, 0.05, 0.26, 0.02).translate(0, 0, -0.13), mat, this.max, g.scene), nose: inst(new THREE.SphereGeometry(0.025, 6, 5), new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.4 }), this.max, g.scene) };
    const lg = new THREE.BufferGeometry(); lg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.max * 6), 3)); this.leash = new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ color: 0x1a1a1a })); this.leash.frustumCulled = false; g.scene.add(this.leash);
  }
  give(owner) {
    if (!this.free.length) return null; const k = DOG[Math.floor(Math.random() * DOG.length)]; const i = this.free.pop();
    const lf = new V3(Math.cos(owner.yaw), 0, -Math.sin(owner.yaw)); const d = { i, owner, kind: k, x: owner.pos.x + lf.x * 0.7, z: owner.pos.z + lf.z * 0.7, y: owner.pos.y, yaw: owner.yaw, sp: 0, ph: Math.random() * 6, wag: Math.random() * 6, sniff: 0, idle: [0, 0], idleT: 0, barkT: 4 + Math.random() * 10, bark: 0, lost: 0 };
    const c1 = new THREE.Color(k.c1), c2 = new THREE.Color(k.c2);
    this.m.body.setColorAt(i, c1); this.m.head.setColorAt(i, c1); this.m.snout.setColorAt(i, c2); this.m.tail.setColorAt(i, c1); this.m.ear.setColorAt(i * 2, c2); this.m.ear.setColorAt(i * 2 + 1, c2); for (let l = 0; l < 4; l++) this.m.leg.setColorAt(i * 4 + l, l < 2 ? c1 : c1.clone().lerp(c2, 0.3));
    for (const m of Object.values(this.m)) if (m.instanceColor) m.instanceColor.needsUpdate = true;
    owner.dog = d; this.list.push(d); return d;
  }
  drop(d) { const i = d.i; for (const k of ['body', 'head', 'snout', 'tail', 'nose']) this.m[k].setMatrixAt(i, ZERO); this.m.ear.setMatrixAt(i * 2, ZERO); this.m.ear.setMatrixAt(i * 2 + 1, ZERO); for (let l = 0; l < 4; l++) this.m.leg.setMatrixAt(i * 4 + l, ZERO);
    const P = this.leash.geometry.attributes.position; for (let k = 0; k < 6; k++) P.array[i * 6 + k] = 0; P.needsUpdate = true; this.free.push(i); this.list.splice(this.list.indexOf(d), 1); if (d.owner && d.owner.dog === d) d.owner.dog = null; }
  bark(d) { const g = this.g; const a = g.audio.att({ x: d.x, z: d.z }, 9) * (0.7 + d.kind.size * 0.4); d.bark = 0.25; if (a < 0.04) return; const f = 520 / d.kind.size;
    for (let k = 0; k < 2; k++) { g.audio.tone(f, 'sawtooth', 0.08, 0.045 * a, k * 0.17, g.audio.sfx, f * 0.55); g.audio.burst(f * 2, 1.4, 0.06, 0.08 * a, 'bandpass', k * 0.17); } }
  update(dt) {
    const g = this.g, W = g.world, pc = g.player && g.player.char, f = g.focus;
    for (const d of [...this.list]) {
      const o = d.owner; const owned = o && g.peds.list.includes(o) && !o.dead;
      let tx, tz, maxV = 5.5;
      if (owned && o.state === 'walk') {
        d.lost = 0; const fw = [Math.sin(o.yaw), Math.cos(o.yaw)], lf = [Math.cos(o.yaw), -Math.sin(o.yaw)];
        if (o.speed > 0.35) { tx = o.pos.x + lf[0] * 0.62 + fw[0] * 0.35; tz = o.pos.z + lf[1] * 0.62 + fw[1] * 0.35; d.idleT = 0; } // trotting alongside, a nose ahead
        else { d.idleT -= dt; if (d.idleT <= 0) { d.idleT = 1.5 + Math.random() * 3; const a = Math.random() * 6.28, r = 0.6 + Math.random() * 0.9; d.idle = [Math.cos(a) * r, Math.sin(a) * r]; } tx = o.pos.x + d.idle[0]; tz = o.pos.z + d.idle[1]; maxV = 1.2; } // owner stopped: sniffing about on the lead
      } else if (owned) { tx = d.x; tz = d.z; d.barkT = Math.min(d.barkT, 0.6); } // owner knocked down: stays put and barks
      else { d.lost += dt; if (!d.runDir) { const a = Math.random() * 6.28; d.runDir = [Math.cos(a), Math.sin(a)]; } tx = d.x + d.runDir[0] * 5; tz = d.z + d.runDir[1] * 5; maxV = 6; if (d.lost > 7 || (d.lost > 2 && !g.inView(d.x, d.z, 2))) { this.drop(d); continue; } }
      const dx = tx - d.x, dz = tz - d.z, dd = Math.hypot(dx, dz); const want = clamp(dd * 2.6, 0, maxV);
      d.sp = THREE.MathUtils.damp(d.sp, want, 6, dt); if (dd > 0.05) { const ty = Math.atan2(dx, dz); let dy = ty - d.yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy)); if (d.sp > 0.15 || dd > 0.3) d.yaw += dy * Math.min(1, dt * 7); }
      d.x += Math.sin(d.yaw) * d.sp * dt; d.z += Math.cos(d.yaw) * d.sp * dt;
      if (owned) { const lx = d.x - o.pos.x, lz = d.z - o.pos.z, ll = Math.hypot(lx, lz); if (ll > 1.9) { d.x = o.pos.x + lx / ll * 1.9; d.z = o.pos.z + lz / ll * 1.9; } } // (the lead)
      d.y = W.ground(d.x, d.z); d.ph += dt * (2 + d.sp * 9 / Math.max(0.6, d.kind.leg)); d.wag += dt * (d.sp < 0.4 ? 13 : 7); d.sniff = d.sp < 0.4 ? Math.min(1, d.sniff + dt * 2) : Math.max(0, d.sniff - dt * 3); if (d.bark > 0) d.bark -= dt;
      // barks: at you when you come close, at other dogs, now and then at nothing at all
      d.barkT -= dt; const near = pc && Math.hypot(pc.pos.x - d.x, pc.pos.z - d.z) < 7; const other = this.list.some((e) => e !== d && Math.hypot(e.x - d.x, e.z - d.z) < 7);
      if (d.barkT <= 0) { d.barkT = (near || other ? 1.4 : 9) + Math.random() * (near || other ? 2.5 : 14); if (near || other || Math.random() < 0.35) this.bark(d); }
      if (Math.hypot(d.x - f.x, d.z - f.z) > 200 && !owned) this.drop(d);
    }
  }
  draw() {
    const P = this.leash.geometry.attributes.position;
    for (const d of this.list) {
      const k = d.kind, i = d.i, S = k.size; _q.setFromAxisAngle(AY, d.yaw); _m.compose(_p.set(d.x, d.y, d.z), _q, _s.set(S, S, S));
      const legH = 0.32 * k.leg, bodyY = legH + 0.11; const bob = Math.abs(Math.sin(d.ph)) * 0.02 * Math.min(1, d.sp);
      _m2.makeTranslation(0, bodyY + bob, 0).multiply(_m3.makeScale(1, 1, k.len)); _m2.premultiply(_m); this.m.body.setMatrixAt(i, _m2);
      const hz = 0.27 * k.len + 0.08, hy = bodyY + 0.15 + bob - d.sniff * 0.17 - (d.bark > 0 ? 0 : 0); const hp = d.sniff * 0.55 - (d.bark > 0 ? 0.25 : 0);
      _m2.makeTranslation(0, hy, hz).multiply(_m3.makeRotationX(hp)); const head = _m2.clone().premultiply(_m); this.m.head.setMatrixAt(i, head);
      _m2.makeTranslation(0, -0.035, 0.16); _m2.premultiply(head); this.m.snout.setMatrixAt(i, _m2); _m2.makeTranslation(0, -0.02, 0.24); _m2.premultiply(head); this.m.nose.setMatrixAt(i, _m2);
      for (const sd of [-1, 1]) { _m2.makeTranslation(sd * 0.075, 0.11, -0.03).multiply(_m3.makeRotationZ(k.flop ? sd * 0.5 : sd * -0.15)); if (!k.flop) _m2.multiply(_m3.makeRotationX(Math.PI)); _m2.premultiply(head); this.m.ear.setMatrixAt(i * 2 + (sd > 0 ? 1 : 0), _m2); }
      const sw = Math.sin(d.ph) * 0.55 * Math.min(1, d.sp / 1.5);
      [[0.085, 0.2, sw], [-0.085, 0.2, -sw], [0.085, -0.2, -sw], [-0.085, -0.2, sw]].forEach(([lx, lz, a], l) => { _m2.makeTranslation(lx, legH + 0.02, lz * k.len).multiply(_m3.makeRotationX(a)).multiply(_m3.makeScale(1, k.leg, 1)); _m2.premultiply(_m); this.m.leg.setMatrixAt(i * 4 + l, _m2); });
      _m2.makeTranslation(0, bodyY + 0.08, -0.27 * k.len).multiply(_m3.makeRotationY(Math.sin(d.wag) * 0.55)).multiply(_m3.makeRotationX(-0.7)); _m2.premultiply(_m); this.m.tail.setMatrixAt(i, _m2);
      // the lead, from the owner's hand to the collar
      const o = d.owner; if (o && o.dog === d && o.state === 'walk') { const lf = [Math.cos(o.yaw), -Math.sin(o.yaw)]; const hh = 0.8 * (o.look.h || 1); _p.set(0, hy - 0.06, hz - 0.06).applyMatrix4(_m);
        P.array.set([o.pos.x + lf[0] * 0.3, o.pos.y + hh, o.pos.z + lf[1] * 0.3, _p.x, _p.y, _p.z], i * 6); } else for (let q = 0; q < 6; q++) P.array[i * 6 + q] = 0;
    }
    P.needsUpdate = true; for (const m of Object.values(this.m)) m.instanceMatrix.needsUpdate = true;
  }
}

// ---------------- steam vents ----------------
function grateTex() {
  const c = document.createElement('canvas'); c.width = c.height = 128; const x = c.getContext('2d');
  x.fillStyle = '#1b1b1c'; x.beginPath(); x.arc(64, 64, 62, 0, 6.29); x.fill(); x.strokeStyle = '#3c3a38'; x.lineWidth = 6; x.stroke();
  x.fillStyle = '#060606'; for (let k = -4; k <= 4; k++) x.fillRect(30, 60 + k * 11 - 3, 68, 5); x.fillStyle = 'rgba(120,80,50,0.35)'; for (let k = 0; k < 30; k++) x.fillRect(Math.random() * 128, Math.random() * 128, 3, 3);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
}
class Vents {
  constructor(g) {
    this.g = g; const W = g.world; this.list = []; const Rn = rng(7311);
    const segs = []; for (let l = 1; l < 16; l++) for (let k = 1; k < 16; k++) { if (!W.nodeOK(k, l)) continue; for (const nb of W.neighbors(k, l)) if (nb[0] === k || nb[1] === l) segs.push([[k, l], nb]); }
    for (let t = 0; t < 400 && this.list.length < 34 && segs.length; t++) {
      const [a, b] = segs[Math.floor(Rn() * segs.length)]; const [s, e] = W.lanePath(a[0], a[1], b[0], b[1], Rn() < 0.5 ? 0 : 1); const u = 0.25 + Rn() * 0.5;
      const x = s[0] + (e[0] - s[0]) * u, z = s[1] + (e[1] - s[1]) * u; if (Math.abs(W.ground(x, z)) > 0.02 || (W.inClosure && W.inClosure(x, z))) continue; if (this.list.some((v) => Math.hypot(v.x - x, v.z - z) < 60)) continue;
      this.list.push({ x, z, t: Rn() * 3, puff: 0, strong: 0.6 + Rn() * 0.6 });
    }
    const m = new THREE.InstancedMesh(new THREE.CircleGeometry(0.45, 20).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ map: grateTex(), roughness: 0.55, metalness: 0.5, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 }), Math.max(1, this.list.length));
    this.list.forEach((v, i) => m.setMatrixAt(i, _m.makeTranslation(v.x, 0.014, v.z))); m.receiveShadow = true; m.frustumCulled = false; g.scene.add(m); this.mesh = m;
  }
  update(dt) {
    const g = this.g, f = g.focus; if (g.settings.quality === 'low' || g.indoor) return; const wind = g.env && g.env.wind ? g.env.wind : null;
    const near = this.list.filter((v) => Math.hypot(v.x - f.x, v.z - f.z) < 75).slice(0, 4);
    for (const v of near) { v.t += dt; v.puff -= dt; if (v.puff > 0) continue; v.puff = 0.11 / v.strong; const gust = 0.6 + 0.4 * Math.sin(v.t * 0.7);
      g.effects.smokeAt(v.x + (Math.random() - 0.5) * 0.3, 0.06, v.z + (Math.random() - 0.5) * 0.3, (wind ? wind.x : 0.35) * 0.4, 1.6 + gust * 0.9, (wind ? wind.z : 0.2) * 0.4, 0.55 + gust * 0.3, 1.0, 0.3 + 0.12 * gust * v.strong, 2.1); }
  }
}

// ---------------- the lot ----------------
export class CityLife {
  constructor(g) { this.g = g; this.pigeons = new Pigeons(g); this.dogs = new Dogs(g); this.vents = new Vents(g); this.emsT = 45 + Math.random() * 60; this.sirenT = 30 + Math.random() * 40; this.clankT = 2; }
  update(dt) {
    const g = this.g; if (g.state !== 'play' && g.state !== 'paused') return; if (g.state === 'paused') return;
    this.pigeons.update(dt); this.dogs.update(dt); this.vents.update(dt);
    // an ambulance on a call: lights, siren, through the reds, everyone pulls over
    this.emsT -= dt; if (this.emsT <= 0) { this.emsT = 70 + Math.random() * 90; if (!g.indoor && !g.cars.some((c) => c.ems && !c.unit)) this.ambulance(); }
    // the city's background noise: a siren somewhere far off, the clank of the roadworks
    this.sirenT -= dt; if (this.sirenT <= 0) { this.sirenT = 45 + Math.random() * 80; if (!g.cars.some((c) => c.siren && Math.hypot(c.pos.x - g.focus.x, c.pos.z - g.focus.z) < 200)) this.distantSiren(); }
    this.clankT -= dt; if (this.clankT <= 0) { this.clankT = 1.2 + Math.random() * 3.5; for (const z of g.world.workZones || []) { const d = Math.hypot(z.mx - g.focus.x, z.mz - g.focus.z); if (d < 70) { const a = g.audio.att({ x: z.mx, z: z.mz }, 14); g.audio.tone(1500 + Math.random() * 900, 'square', 0.04, 0.03 * a); g.audio.burst(2600, 2, 0.07, 0.09 * a, 'bandpass'); if (Math.random() < 0.3) for (let k = 0; k < 6; k++) g.audio.burst(900, 1.5, 0.04, 0.07 * a, 'bandpass', k * 0.06); } } } // (jackhammer)
  }
  draw() { this.pigeons.draw(); this.dogs.draw(); }
  ambulance() {
    const g = this.g; const sp = g.population.spawnPoint(110, 240, true); if (!sp) return null;
    const car = g.spawnTraffic(sp, 'ambulance'); car.ems = true; car.siren = true; car.ai.setMood('aggressive'); car.ai.M = { ...car.ai.M, runRed: 1, runYellow: true, honk: 0, rage: 0, fight: 0, overtake: true }; car.ai.cruise = 22 + Math.random() * 4; // (on a call: well over the limit)
    car.vel.copy(car.fwd).multiplyScalar(14); if (car.driverChar) { const L = car.driverChar.look; L.shirt = 0xf2f4f7; L.sleeve = 0xf2f4f7; L.pants = 0x1d3557; L.hat = null; L.coat = null; g.humans.paint(car.driverChar); }
    return car;
  }
  distantSiren() { const A = this.g.audio; if (!A.ready) return; for (let k = 0; k < 6; k++) { const up = k % 2 === 0; A.tone(up ? 640 : 980, 'triangle', 0.55, 0.018, k * 0.6, A.sfx, up ? 980 : 640); } }
  // ---- people: who gets a dog, who jogs, who's on the phone ----
  dress(ch, B) {
    const r = Math.random();
    if (r < 0.06) { B.jog = true; B.speed = R.range(3.1, 3.8); const L = ch.look; L.shirt = R.pick([0xff4d6d, 0x38d39f, 0x4cc9f0, 0xffd60a, 0xf72585, 0xf2f2f2]); L.sleeve = L.skin; L.pants = R.pick([0x1b1b1e, 0x2b2d42, 0x343a40]); L.coat = null; L.pack = false; L.hat = Math.random() < 0.4 ? 'cap' : null; L.hatCol = L.shirt; L.old = false; L.stoop = 0; L.glasses = false; this.g.humans.paint(ch); return; }
    if (r < 0.14 && this.dogs.give(ch)) { B.speed = R.range(0.9, 1.2); return; }
    if (r < 0.32) B.talkT = R.range(6, 22);
  }
  // decide now and then to stop: two people who know each other, a shop window, a phone call (returns true if they've stopped)
  maybeSocial(ch, B, dt) {
    if (B.talkT > 0) B.talkT -= dt;
    B.socT = (B.socT ?? R.range(1, 5)) - dt; if (B.socT > 0 || B.jog || ch.naughty || ch.criminal) return false; B.socT = R.range(2.5, 5.5);
    const g = this.g;
    if (!(B.talkT > 0) && Math.random() < 0.06) B.talkT = R.range(8, 25);
    if (Math.random() < 0.35) for (const o of g.peds.list) { if (o === ch || o.state !== 'walk' || !o.brain || o.brain.mode !== 'walk' || o.naughty || o.brain.jog || o.brain.work) continue; const d = Math.hypot(o.pos.x - ch.pos.x, o.pos.z - ch.pos.z); if (d > 3 || d < 0.4) continue;
      const T = R.range(6, 15); B.mode = 'chat'; B.with = o; B.chatT = T; B.spkT = 0; B.spk = true; B.talkT = 0; const OB = o.brain; OB.mode = 'chat'; OB.with = ch; OB.chatT = T; OB.spkT = 0; OB.spk = false; OB.talkT = 0; return true; }
    if (Math.random() < 0.07 && !ch.dog) { const r = B.ring; if (!r.cx) { let sx = 0, sz = 0; for (const p of r.pts) { sx += p[0]; sz += p[1]; } r.cx = sx / r.pts.length; r.cz = sz / r.pts.length; }
      B.mode = 'browse'; B.browseT = R.range(3, 8); B.look = [r.cx - ch.pos.x, r.cz - ch.pos.z]; return true; }
    return false;
  }
  social(ch, dt) {
    const g = this.g, B = ch.brain; const wish = _w.set(0, 0, 0);
    if (B.mode === 'chat') {
      const o = B.with; const ok = o && o.state === 'walk' && o.brain && o.brain.mode === 'chat' && o.brain.with === ch && g.peds.list.includes(o);
      B.chatT -= dt; if (!ok || B.chatT <= 0) { B.mode = 'walk'; B.with = null; ch.talk = 0; B.socT = R.range(6, 12); }
      else { const dx = o.pos.x - ch.pos.x, dz = o.pos.z - ch.pos.z, d = Math.hypot(dx, dz) || 1; ch.faceToward(dx, dz, dt, 5);
        if (d > 1.5) wish.set(dx / d * 0.8, 0, dz / d * 0.8); else if (d < 0.85) wish.set(-dx / d * 0.5, 0, -dz / d * 0.5);
        B.spkT -= dt; if (B.spkT <= 0) { B.spkT = R.range(1.6, 3.6); B.spk = !B.spk; if (o.brain) o.brain.spk = !B.spk; }
        ch.talk = B.spk ? 1 : 0; ch.nod = !B.spk; }
    } else if (B.mode === 'browse') {
      B.browseT -= dt; ch.faceToward(B.look[0], B.look[1], dt, 4); ch.talk = 0; if (B.browseT <= 0) { B.mode = 'walk'; B.socT = R.range(5, 10); }
    }
    ch.move(dt, wish); ch.animate(dt);
  }
}
