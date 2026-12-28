// Big Steal Car — blocky people: instanced renderer, walking animation, ragdoll-style knockbacks (no gore, just tumbles).
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { clamp, lerp, damp, dampAngle } from './util.js';
import * as TX from './textures.js';

const V3 = THREE.Vector3;
const AX = new V3(1, 0, 0), AY = new V3(0, 1, 0), AZ = new V3(0, 0, 1);
const _m = new THREE.Matrix4(), _root = new THREE.Matrix4(), _tor = new THREE.Matrix4(), _p = new THREE.Matrix4(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _v = new V3(), _s = new V3();
const ZERO = new THREE.Matrix4().makeScale(0, 0, 0); const _tmpM = new THREE.Matrix4(), _tmpS = new THREE.Matrix4();

export const SKIN = [0xf1c27d, 0xe0ac69, 0xc68642, 0x8d5524, 0xffdbac, 0x6b4226, 0xd9a066, 0xa86b3c, 0x4a2c17, 0xf5d0b0, 0xbf8b5e];
export const HAIR = [0x2b1b12, 0x0f0f0f, 0x5a3825, 0xc9a35b, 0x8a3b12, 0x3b3b3b, 0xb0b0b0, 0xe3d3a1, 0x6e2a14, 0x1c1410, 0x7a4a2a];
export const SHIRT = [0xe63946, 0x457b9d, 0xf1faee, 0x2a9d8f, 0xe9c46a, 0xf4a261, 0x8338ec, 0x3a86ff, 0xff006e, 0x6a994e, 0x222222, 0xadb5bd, 0xffbe0b,
  0x8d0801, 0x264653, 0xb5838d, 0x6d6875, 0xccd5ae, 0x9c6644, 0x003049, 0xfefae0, 0x7f5539, 0x5e548e, 0xd4a373];
export const PANTS = [0x1d3557, 0x2b2d42, 0x495057, 0x6c584c, 0x14213d, 0x3d405b, 0x8d99ae, 0x283618, 0x31477a, 0x4a6fa5, 0x22223b, 0xc2b280, 0x5c4033, 0x0b0b0b];
export const COAT = [0x1b1b1e, 0x3d2b1f, 0x5a1a1a, 0x22333b, 0x6b705c, 0x8a7356, 0x2f3e46, 0x4a4e69, 0x9a8c98, 0x7f1d1d, 0x14213d, 0xb08968];
export const HAT = [0x111111, 0xb5121b, 0x1d3557, 0x2a9d8f, 0xe9c46a, 0xf1faee, 0x6a994e, 0x7b2cbf, 0x3a3a3a];

const PARTS = ['head', 'hair', 'torso', 'arm', 'hand', 'leg', 'shoe', 'beanie', 'cap', 'longhair', 'beard', 'glasses', 'pack', 'coat', 'hardhat', 'vest'];
const PER = { head: 1, hair: 1, torso: 1, arm: 2, hand: 2, leg: 2, shoe: 2, beanie: 1, cap: 1, longhair: 1, beard: 1, glasses: 1, pack: 1, coat: 1, hardhat: 1, vest: 1 };
const OPT = { beanie: (L) => L.hat === 'beanie', cap: (L) => L.hat === 'cap', longhair: (L) => L.hairStyle === 'long', beard: (L) => !!L.beard, glasses: (L) => !!L.glasses, pack: (L) => !!L.pack, coat: (L) => L.coat != null, hardhat: (L) => L.hat === 'hard', vest: (L) => !!L.vest };
// a few boxes merged into one geometry (positions + normals)
function merge(list) {
  const pos = [], nor = []; for (const g0 of list) { const g = g0.index ? g0.toNonIndexed() : g0; pos.push(...g.attributes.position.array); nor.push(...g.attributes.normal.array); }
  const out = new THREE.BufferGeometry(); out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); out.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); return out;
}

export class HumanRenderer {
  constructor(scene, max = 90) {
    this.max = max; this.slots = []; for (let i = max - 1; i >= 0; i--) this.slots.push(i);
    const box = (w, h, d, r = 0.04) => new RoundedBoxGeometry(w, h, d, 2, r);
    const hang = (w, h, d) => box(w, h, d, 0.035).translate(0, -h / 2, 0);
    const geo = {
      head: box(0.27, 0.29, 0.26, 0.05), hair: new THREE.BoxGeometry(0.29, 0.09, 0.28).translate(0, 0.13, -0.01),
      torso: box(0.46, 0.6, 0.26, 0.06), arm: hang(0.13, 0.58, 0.14), hand: box(0.11, 0.12, 0.12, 0.03), leg: hang(0.17, 0.82, 0.2), shoe: box(0.17, 0.1, 0.29, 0.03),
      beanie: merge([box(0.305, 0.15, 0.295, 0.05).translate(0, 0.165, -0.005), box(0.31, 0.045, 0.3, 0.02).translate(0, 0.1, -0.005)]),
      cap: merge([box(0.295, 0.09, 0.285, 0.04).translate(0, 0.16, -0.005), new THREE.BoxGeometry(0.25, 0.025, 0.13).translate(0, 0.125, 0.18)]),
      longhair: box(0.3, 0.4, 0.08, 0.03).translate(0, -0.07, -0.135), beard: box(0.25, 0.12, 0.07, 0.03).translate(0, -0.11, 0.115),
      glasses: merge([new THREE.BoxGeometry(0.26, 0.05, 0.02).translate(0, 0.035, 0.137), new THREE.BoxGeometry(0.02, 0.02, 0.2).translate(0.13, 0.04, 0.04), new THREE.BoxGeometry(0.02, 0.02, 0.2).translate(-0.13, 0.04, 0.04)]),
      pack: box(0.34, 0.42, 0.16, 0.05).translate(0, 0.36, -0.2), coat: box(0.5, 0.86, 0.3, 0.06).translate(0, 0.19, 0),
      hardhat: merge([new THREE.SphereGeometry(0.175, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 0.8, 1.08).translate(0, 0.12, -0.005), new THREE.CylinderGeometry(0.2, 0.205, 0.02, 16).scale(1, 1, 1.12).translate(0, 0.125, 0.012), new THREE.BoxGeometry(0.03, 0.035, 0.33).translate(0, 0.25, -0.005)]),
      vest: merge([box(0.485, 0.44, 0.275, 0.05).translate(0, 0.07, 0), new THREE.BoxGeometry(0.49, 0.045, 0.28).translate(0, 0.02, 0), new THREE.BoxGeometry(0.49, 0.045, 0.28).translate(0, 0.16, 0)]),
    };
    // hair gets a back plate too
    const back = new THREE.BoxGeometry(0.29, 0.2, 0.06).translate(0, 0.04, -0.12);
    const hg = new THREE.BufferGeometry(); { const a = geo.hair.toNonIndexed(), b = back.toNonIndexed(); const pos = new Float32Array([...a.attributes.position.array, ...b.attributes.position.array]); const nor = new Float32Array([...a.attributes.normal.array, ...b.attributes.normal.array]); hg.setAttribute('position', new THREE.BufferAttribute(pos, 3)); hg.setAttribute('normal', new THREE.BufferAttribute(nor, 3)); } geo.hair = hg;
    const std = (o = {}) => new THREE.MeshStandardMaterial({ roughness: 0.75, metalness: 0, ...o });
    const faceMat = std({ map: TX.face() }); const skin = std();
    const mats = { head: [skin, skin, skin, skin, faceMat, skin], hair: std({ roughness: 0.9 }), torso: std({ roughness: 0.85 }), arm: std({ roughness: 0.85 }), hand: std(), leg: std({ roughness: 0.9 }), shoe: std({ roughness: 0.6 }),
      beanie: std({ roughness: 0.95 }), cap: std({ roughness: 0.8 }), longhair: std({ roughness: 0.9 }), beard: std({ roughness: 0.95 }), glasses: std({ roughness: 0.3, metalness: 0.3 }), pack: std({ roughness: 0.8 }), coat: std({ roughness: 0.9 }), hardhat: std({ roughness: 0.35 }), vest: std({ roughness: 0.6, emissive: 0x262600 }) };
    this.mesh = {};
    for (const k of PARTS) {
      const im = new THREE.InstancedMesh(geo[k], mats[k], max * PER[k]); im.castShadow = true; im.receiveShadow = true; im.frustumCulled = false;
      for (let i = 0; i < max * PER[k]; i++) { im.setMatrixAt(i, ZERO); im.setColorAt(i, new THREE.Color(1, 1, 1)); }
      this.mesh[k] = im; scene.add(im);
    }
    // dizzy stars
    const sg = new THREE.OctahedronGeometry(0.07, 0); this.stars = new THREE.InstancedMesh(sg, new THREE.MeshBasicMaterial({ color: new THREE.Color(3, 2.6, 0.4) }), max * 3); this.stars.frustumCulled = false;
    for (let i = 0; i < max * 3; i++) this.stars.setMatrixAt(i, ZERO); scene.add(this.stars);
    this.t = 0; this.setCount(0);
  }
  setCount(n) { this.count = n; for (const k of PARTS) this.mesh[k].count = n * PER[k]; this.stars.count = n * 3; }
  add(ch) {
    const s = this.slots.pop(); if (s === undefined) return false; ch.slot = s; if (s + 1 > this.count) this.setCount(s + 1);
    this.paint(ch); return true;
  }
  paint(ch) { // (also used to re-dress someone already out on the street)
    const s = ch.slot; if (s == null) return;
    const set = (k, j, hex) => this.mesh[k].setColorAt(s * PER[k] + j, new THREE.Color(hex));
    set('head', 0, ch.look.skin); set('hair', 0, ch.look.hair); set('torso', 0, ch.look.shirt); set('arm', 0, ch.look.sleeve ?? ch.look.shirt); set('arm', 1, ch.look.sleeve ?? ch.look.shirt);
    set('hand', 0, ch.look.skin); set('hand', 1, ch.look.skin); set('leg', 0, ch.look.pants); set('leg', 1, ch.look.pants); set('shoe', 0, ch.look.shoes); set('shoe', 1, ch.look.shoes);
    const L = ch.look; set('beanie', 0, L.hatCol ?? 0x222222); set('cap', 0, L.hatCol ?? 0x222222); set('longhair', 0, L.hair); set('beard', 0, L.beardCol ?? L.hair); set('glasses', 0, 0x151515); set('pack', 0, L.packCol ?? 0x333333); set('hardhat', 0, L.hatCol ?? 0xf2c200); set('vest', 0, L.vest || 0xd8ff1a);
    if (L.coat != null) { set('coat', 0, L.coat); set('arm', 0, L.coat); set('arm', 1, L.coat); }
    for (const k of PARTS) this.mesh[k].instanceColor.needsUpdate = true;
  }
  remove(ch) { if (ch.slot == null) return; this.hide(ch.slot); this.slots.push(ch.slot); this.slots.sort((a, b) => b - a); ch.slot = null; let top = this.count; while (top > 0 && this.slots.includes(top - 1)) top--; if (top !== this.count) this.setCount(top); }
  hide(s) { for (const k of PARTS) for (let j = 0; j < PER[k]; j++) this.mesh[k].setMatrixAt(s * PER[k] + j, ZERO); for (let j = 0; j < 3; j++) this.stars.setMatrixAt(s * 3 + j, ZERO); }
  // pose -> matrices
  draw(ch) {
    const s = ch.slot; if (s == null) return; const P = ch.pose;
    if (!ch.visible) { this.hide(s); return; }
    const M = this.mesh; const L = ch.look; const sc = (ch.scale || 1) * (L.h || 1), bw = L.w || 1;
    _root.compose(ch.drawPos, ch.drawQuat, _s.set(sc, sc, sc));
    // torso (a little wider or narrower per person, older people stoop)
    _q.setFromAxisAngle(AX, P.torso + (L.stoop || 0)); _p.makeRotationFromQuaternion(_q); _p.setPosition(0, 0.88 - P.crouch, 0); _tor.multiplyMatrices(_root, _p);
    _m.copy(_tor).multiply(_p.makeTranslation(0, 0.31, 0)).multiply(_p.makeScale(bw, 1, bw * (L.belly || 1))); M.torso.setMatrixAt(s, L.coat != null ? ZERO : _m);
    if (L.coat != null) { _m.copy(_tor).multiply(_p.makeScale(bw, 1, bw * (L.belly || 1))); M.coat.setMatrixAt(s, _m); } else M.coat.setMatrixAt(s, ZERO);
    if (L.vest) { _m.copy(_tor).multiply(_p.makeTranslation(0, 0.31, 0)).multiply(_p.makeScale(bw * 1.02, 1, bw * (L.belly || 1) * 1.04)); M.vest.setMatrixAt(s, _m); } else M.vest.setMatrixAt(s, ZERO);
    if (L.pack) { _m.copy(_tor).multiply(_p.makeScale(bw, 1, 1)).multiply(_p.makeTranslation(0, 0, -(bw * (L.belly || 1) - 1) * 0.13)); M.pack.setMatrixAt(s, _m); } else M.pack.setMatrixAt(s, ZERO);
    // head
    _q.setFromAxisAngle(AY, P.head); _p.makeRotationFromQuaternion(_q); _p.setPosition(0, 0.78, 0.0); _m.multiplyMatrices(_tor, _p); M.head.setMatrixAt(s, _m);
    if (L.hairStyle === 'bald' || L.hat === 'beanie' || L.hat === 'hard') M.hair.setMatrixAt(s, ZERO);
    else if (L.hairStyle === 'mohawk') { _tmpM.copy(_m).multiply(_p.makeScale(0.28, 1.5, 1.02)).multiply(_p.makeTranslation(0, -0.03, 0)); M.hair.setMatrixAt(s, _tmpM); }
    else M.hair.setMatrixAt(s, _m);
    for (const k in OPT) if (k !== 'pack' && k !== 'coat' && k !== 'vest') M[k].setMatrixAt(s, OPT[k](L) ? _m : ZERO);
    // arms + hands
    for (let j = 0; j < 2; j++) {
      const side = j ? -1 : 1; const pitch = j ? P.armR : P.armL; const roll = (j ? P.armRs : P.armLs) * side;
      _q.setFromAxisAngle(AX, -pitch); _q2.setFromAxisAngle(AZ, roll); _q.multiply(_q2);
      _p.makeRotationFromQuaternion(_q); _p.setPosition(side * (0.3 * bw + (L.coat != null ? 0.02 : 0)), 0.57, 0); _m.multiplyMatrices(_tor, _p); M.arm.setMatrixAt(s * 2 + j, _m);
      _m.multiply(_p.makeTranslation(0, -0.62, 0)); M.hand.setMatrixAt(s * 2 + j, _m);
      if (j === 1 && ch.handM) ch.handM.copy(_m);
    }
    // legs + shoes
    for (let j = 0; j < 2; j++) {
      const side = j ? -1 : 1; const pitch = j ? P.legR : P.legL; const knee = j ? P.kneeR : P.kneeL;
      _q.setFromAxisAngle(AX, -pitch); _q2.setFromAxisAngle(AZ, side * P.legSpread); _q.multiply(_q2);
      _p.makeRotationFromQuaternion(_q); _p.setPosition(side * 0.11 * Math.min(1.2, bw), 0.88 - P.crouch, 0); _m.multiplyMatrices(_root, _p); if (bw > 1.08) _m.multiply(_tmpS.makeScale(1 + (bw - 1) * 0.6, 1, 1 + (bw - 1) * 0.6)); M.leg.setMatrixAt(s * 2 + j, _m);
      _q.setFromAxisAngle(AX, knee); _p.makeRotationFromQuaternion(_q); _p.setPosition(0, -0.84, 0.05); _m.multiply(_p); M.shoe.setMatrixAt(s * 2 + j, _m);
    }
    // dizzy stars
    if (ch.dizzy > 0) {
      for (let j = 0; j < 3; j++) {
        const a = this.t * 4 + (j / 3) * Math.PI * 2; _v.set(ch.drawPos.x + Math.cos(a) * 0.3, ch.drawPos.y + 2.05 * sc, ch.drawPos.z + Math.sin(a) * 0.3);
        _m.compose(_v, _q.setFromAxisAngle(AY, a * 2), _s.set(1, 1, 1)); this.stars.setMatrixAt(s * 3 + j, _m);
      }
    } else for (let j = 0; j < 3; j++) this.stars.setMatrixAt(s * 3 + j, ZERO);
  }
  commit(dt) { this.t += dt; for (const k of PARTS) this.mesh[k].instanceMatrix.needsUpdate = true; this.stars.instanceMatrix.needsUpdate = true; }
}

const _tmp = []; const GI = { h: 0, nx: 0, ny: 1, nz: 0 };
// ---------------- character body (shared by peds, cops and the player) ----------------
export class Character {
  constructor(game, look, x, z, yaw) {
    this.game = game; this.look = look; this.slot = null;
    this.pos = new V3(x, game.world.ground(x, z), z); this.vel = new V3(); this.yaw = yaw; this.onGround = true;
    this.state = 'walk'; this.visible = true; this.phase = Math.random() * 6; this.speed = 0; this.moveDir = new V3();
    this.pose = { torso: 0, head: 0, armL: 0, armR: 0, armLs: 0.06, armRs: 0.06, legL: 0, legR: 0, kneeL: 0, kneeR: 0, crouch: 0, legSpread: 0 };
    this.drawPos = new V3().copy(this.pos); this.drawQuat = new THREE.Quaternion().setFromAxisAngle(AY, yaw);
    this.rq = new THREE.Quaternion(); this.rAng = new V3(); this.downT = 0; this.dizzy = 0; this.panic = 0; this.radius = 0.3; this.health = 100; this.scale = 1;
    this.anim = 'walk'; this.wave = 0; this.carT = null; this.punchT = 0; this.punchDur = 0.34; this.aimPose = false; this.koT = 0;
    game.humans.add(this);
  }
  get standing() { return this.state === 'walk'; }
  // velocity-driven locomotion with collisions. wish = desired horizontal velocity
  move(dt, wish, jump = false, accel = 12) {
    const world = this.game.world;
    if (this.state !== 'walk') return;
    const sea = this.game.season; const ice = this.onGround && sea && sea.on && sea.iceAt(this.pos.x, this.pos.z); // (on ice your feet barely bite)
    const a = this.onGround ? (ice ? accel * 0.1 : accel) : accel * 0.25;
    this.vel.x = damp(this.vel.x, wish.x, a, dt); this.vel.z = damp(this.vel.z, wish.z, a, dt);
    if (jump && this.onGround) {
      this.vel.y = 5.4; this.onGround = false; this.game.audio && this.game.audio.jump && this.game.audio.jump(this.pos);
      const ws = Math.hypot(wish.x, wish.z), sp = Math.hypot(this.vel.x, this.vel.z); const fx = ws > 0.1 ? wish.x / ws : sp > 0.5 ? this.vel.x / sp : Math.sin(this.yaw), fz = ws > 0.1 ? wish.z / ws : sp > 0.5 ? this.vel.z / sp : Math.cos(this.yaw);
      const top = world.roofAt(this.pos.x + fx * 0.75, this.pos.z + fz * 0.75, this.pos.y + 1.0); const up = top - this.pos.y;
      if (up > 0.55 && up < 1.6) { this.vel.y = Math.sqrt(2 * 18 * (up + 0.05)); if (sp < 2) { this.vel.x += fx * 2; this.vel.z += fz * 2; } } // climb up
    }
    this.vel.y -= 18 * dt;
    this.pos.addScaledVector(this.vel, dt);
    this.collide(world);
    const gy = this.groundAt(world);
    if (this.pos.y <= gy + 0.001) { if (!this.onGround && this.vel.y < -14) this.onHardLanding && this.onHardLanding(-this.vel.y); this.pos.y = gy; this.vel.y = Math.max(0, this.vel.y); this.onGround = true; }
    else if (this.pos.y > gy + 0.25) this.onGround = false;
    else if (this.vel.y <= 0) { this.pos.y = damp(this.pos.y, gy, 25, dt); this.onGround = true; } // step down curbs smoothly
    this.speed = Math.hypot(this.vel.x, this.vel.z);
  }
  groundAt(world) {
    let gy = world.surface(this.pos.x, this.pos.z, this.pos.y, GI, 0.3); // (rooftops, platforms and the viaduct hold you up)
    // stand on cars
    for (const car of this.game.cars) {
      const dx = this.pos.x - car.pos.x, dz = this.pos.z - car.pos.z; if (dx * dx + dz * dz > 9) continue;
      const lx = dx * car.left.x + dz * car.left.z, lz = dx * car.fwd.x + dz * car.fwd.z;
      if (Math.abs(lx) < car.ex - 0.1 && Math.abs(lz) < car.ez - 0.2) { const top = car.pos.y - car.comH + (Math.abs(lz) < car.ez * 0.4 ? car.type.H : car.type.prof.beltH + 0.05); if (this.pos.y > top - 0.5) gy = Math.max(gy, top); }
    }
    return gy;
  }
  collide(world) {
    const r = this.radius; const p = this.pos;
    world.query(p.x - r - 0.2, p.z - r - 0.2, p.x + r + 0.2, p.z + r + 0.2, _tmp);
    for (const c of _tmp) {
      if (c.y1 < p.y + 0.3 || c.y0 > p.y + 1.7) continue;
      if (c.k === 0) {
        const qx = clamp(p.x, c.x0, c.x1), qz = clamp(p.z, c.z0, c.z1); let dx = p.x - qx, dz = p.z - qz; const d = Math.hypot(dx, dz);
        if (d < r) {
          if (d > 1e-5) { p.x += dx / d * (r - d); p.z += dz / d * (r - d); const vn = this.vel.x * dx / d + this.vel.z * dz / d; if (vn < 0) { this.vel.x -= vn * dx / d; this.vel.z -= vn * dz / d; } }
          else { const o = [p.x - c.x0, c.x1 - p.x, p.z - c.z0, c.z1 - p.z]; const m = Math.min(...o); const i = o.indexOf(m); if (i === 0) p.x = c.x0 - r; else if (i === 1) p.x = c.x1 + r; else if (i === 2) p.z = c.z0 - r; else p.z = c.z1 + r; }
        }
      } else if (c.k === 2) { // convex building footprint
        const pd = world.polyDepth(c, p.x, p.z);
        if (pd.depth > 0) { p.x += pd.nx * (pd.depth + r); p.z += pd.nz * (pd.depth + r); const vn = this.vel.x * pd.nx + this.vel.z * pd.nz; if (vn < 0) { this.vel.x -= vn * pd.nx; this.vel.z -= vn * pd.nz; } }
        else if (pd.depth > -r) {
          const [qx, qz] = world.polyClosest(c, p.x, p.z); let dx = p.x - qx, dz = p.z - qz; const d = Math.hypot(dx, dz);
          if (d < r && d > 1e-5) { dx /= d; dz /= d; p.x += dx * (r - d); p.z += dz * (r - d); const vn = this.vel.x * dx + this.vel.z * dz; if (vn < 0) { this.vel.x -= vn * dx; this.vel.z -= vn * dz; } }
        }
      } else {
        const dx = p.x - c.x, dz = p.z - c.z; const d = Math.hypot(dx, dz); const R = r + c.r;
        if (d < R && d > 1e-5) { p.x += dx / d * (R - d); p.z += dz / d * (R - d); }
      }
    }
  }
  // tumbling knockback
  knock(v, spin = 1) {
    if (this.state === 'ragdoll') { this.vel.add(v.multiplyScalar(0.3)); return; }
    this.state = 'ragdoll'; this.vel.copy(v); this.onGround = false; this.downT = 0; this.dizzy = 0;
    this.rq.setFromAxisAngle(AY, this.yaw);
    const h = Math.hypot(v.x, v.z) || 1; this.rAng.set(v.z / h, 0, -v.x / h).multiplyScalar((4 + h * 0.6) * spin); this.rAng.y = (Math.random() - 0.5) * 6;
    this.pos.y += 0.95; // pos tracks the body centre while tumbling
  }
  physicsRagdoll(dt) {
    const world = this.game.world;
    if (this.state === 'ragdoll') {
      this.vel.y -= 16 * dt; this.pos.addScaledVector(this.vel, dt);
      const w = this.rAng.length(); if (w > 1e-4) { _q.setFromAxisAngle(_v.copy(this.rAng).multiplyScalar(1 / w), w * dt); this.rq.premultiply(_q).normalize(); }
      this.collide(world); _v.copy(AY).applyQuaternion(this.rq); const gy = world.surface(this.pos.x, this.pos.z, this.pos.y - 0.2, null, 0.3) + 0.14 + 0.72 * Math.abs(_v.y);
      if (this.pos.y < gy) {
        this.pos.y = gy; if (this.vel.y < -1.5) { this.vel.y = -this.vel.y * 0.32; this.rAng.multiplyScalar(0.6); this.game.audio && this.game.audio.thud(this.pos, 0.25); } else this.vel.y = 0;
        const f = Math.min(1, 5 * dt); this.vel.x *= 1 - f; this.vel.z *= 1 - f; this.rAng.multiplyScalar(1 - Math.min(1, 3 * dt));
        if (this.vel.lengthSq() < 0.5) { this.state = 'down'; this.downT = 0; }
      }
    } else if (this.state === 'down') {
      this.downT += dt;
      // settle flat on the back, feet toward where we came from
      const yawNow = Math.atan2(2 * (this.rq.w * this.rq.y + this.rq.x * this.rq.z), 1 - 2 * (this.rq.y * this.rq.y + this.rq.x * this.rq.x));
      _q.setFromAxisAngle(AY, yawNow); _q2.setFromAxisAngle(AX, -Math.PI / 2); _q.multiply(_q2);
      this.rq.slerp(_q, Math.min(1, dt * 6)); this.pos.y = damp(this.pos.y, world.surface(this.pos.x, this.pos.z, this.pos.y - 0.2, null, 0.3) + 0.14, 10, dt);
      if (this.downT > (this.koT || 2.6)) { this.state = 'getup'; this.downT = 0; this.yaw = yawNow; }
    } else if (this.state === 'getup') {
      this.downT += dt; _q.setFromAxisAngle(AY, this.yaw); this.rq.slerp(_q, Math.min(1, dt * 5));
      const fy = world.surface(this.pos.x, this.pos.z, this.pos.y - 0.2, null, 0.3); this.pos.y = damp(this.pos.y, fy + 0.9, 8, dt);
      if (this.downT > 0.7) { this.state = 'walk'; this.dizzy = this.koT ? 4 : 2.4; this.koT = 0; this.health = this.cop ? 90 : 60; this.vel.set(0, 0, 0); this.onGround = true; this.pos.y = fy; }
    }
  }
  // ---- animation ----
  animate(dt) {
    const P = this.pose; const sp = this.speed;
    if (this.dizzy > 0) this.dizzy -= dt;
    if (this.state === 'walk') {
      const run = clamp((sp - 2.2) / 3.5, 0, 1); const air = !this.onGround;
      this.phase += dt * (sp < 0.2 ? 0 : 3.2 + sp * 1.25);
      const sw = Math.sin(this.phase) * clamp(sp / 1.5, 0, 1) * lerp(0.55, 1.0, run);
      const tgt = {
        legL: air ? 0.6 : sw, legR: air ? -0.25 : -sw, kneeL: air ? 0.3 : Math.max(0, -sw) * 0.4, kneeR: air ? 0.1 : Math.max(0, sw) * 0.4,
        armL: this.panic > 0 ? 2.6 + Math.sin(this.phase * 2) * 0.4 : -sw * lerp(0.8, 1.2, run), armR: this.panic > 0 ? 2.6 + Math.cos(this.phase * 2) * 0.4 : sw * lerp(0.8, 1.2, run),
        armLs: this.panic > 0 ? 0.35 : 0.07 + run * 0.08, armRs: this.panic > 0 ? 0.35 : 0.07 + run * 0.08,
        torso: run * 0.22 + (this.dizzy > 0 ? Math.sin(this.phase * 0.7 + this.dizzy * 3) * 0.12 : 0), head: this.dizzy > 0 ? Math.sin(this.dizzy * 5) * 0.4 : 0, crouch: 0, legSpread: 0,
      };
      if (this.wave > 0) { this.wave -= dt; tgt.armR = 2.9; tgt.armRs = 0.3 + Math.sin(this.wave * 14) * 0.25; }
      if (this.phone) { tgt.armR = 2.75; tgt.armRs = 0.62; tgt.head = 0.2; tgt.armL = 0.15; } // phone to the ear
      if (this.talk > 0 && sp < 0.5) { const k = this.talkPh = (this.talkPh || 0) + dt; tgt.armR = 0.42 + 0.42 * Math.max(0, Math.sin(k * 4.6)); tgt.armRs = 0.24; tgt.armL = 0.22 + 0.34 * Math.max(0, Math.sin(k * 3.7 + 1.3)); tgt.armLs = 0.16; tgt.head = 0.07 * Math.sin(k * 2.2); } // talking with their hands
      else if (this.nod && sp < 0.5) { const k = this.talkPh = (this.talkPh || 0) + dt; tgt.head = 0.1 * Math.max(0, Math.sin(k * 2.6)); }
      if (this.shovel != null) { const k = this.shovel; tgt.armR = tgt.armL = 0.55 + k * 0.85; tgt.armRs = -0.45; tgt.armLs = -0.55; tgt.torso = 0.32 + k * 0.28; tgt.crouch = 0.06 + k * 0.08; tgt.head = 0.25; } // working a shovel
      if (this.surrender) { tgt.armR = tgt.armL = 3.0; tgt.armRs = tgt.armLs = 0.42; tgt.head = -0.1; } // hands up
      let rate = 14;
      if (this.aimPose) { // gun raised toward the crosshair
        tgt.armR = Math.PI / 2 + (this.aimPitch || 0); tgt.armRs = -0.06; tgt.torso = 0.04;
        if (this.twoHand) { tgt.armL = Math.PI / 2 - 0.12 + (this.aimPitch || 0); tgt.armLs = -0.62; } else { tgt.armL = 0.25; tgt.armLs = 0.1; }
        rate = 22;
      }
      if (this.punchT > 0) { // quick jab (alternating arms) or a two-handed bat swing
        const k = 1 - this.punchT / this.punchDur; const sw = Math.sin(Math.min(1, k * 1.6) * Math.PI);
        if (this.punchDur > 0.45) { tgt.armR = 1.0 + sw * 0.9; tgt.armL = 1.0 + sw * 0.9; tgt.armRs = -0.5 + sw * 0.9; tgt.armLs = -0.7 + sw * 0.6; }
        else if (this.punchArm) { tgt.armR = 0.3 + sw * 1.35; tgt.armRs = 0.05; tgt.armL = 0.9; tgt.armLs = -0.2; }
        else { tgt.armL = 0.3 + sw * 1.35; tgt.armLs = 0.05; tgt.armR = 0.9; tgt.armRs = -0.2; }
        tgt.torso = 0.08 + sw * 0.12; rate = 34;
      }
      for (const k in tgt) P[k] = damp(P[k], tgt[k], rate, dt);
      // gentle body bob
      this.drawPos.copy(this.pos); this.drawPos.y += Math.abs(Math.cos(this.phase)) * 0.04 * clamp(sp / 2, 0, 1);
      this.drawQuat.setFromAxisAngle(AY, this.yaw);
    } else if (this.state === 'seat') {
      const tgt = { legL: 1.5, legR: 1.5, kneeL: -1.3, kneeR: -1.3, armL: 1.2, armR: 1.2, armLs: 0.12, armRs: 0.12, torso: -0.28, head: 0.0, crouch: 0.42, legSpread: 0.08 };
      for (const k in tgt) P[k] = damp(P[k], tgt[k], 20, dt);
    } else {
      const fl = this.state === 'ragdoll'; const t = (this.phase += dt * 9);
      const tgt = fl ? { legL: Math.sin(t) * 0.9, legR: Math.cos(t * 1.1) * 0.9, kneeL: 0.4, kneeR: 0.3, armL: 2.2 + Math.sin(t * 1.3) * 0.9, armR: 2.0 + Math.cos(t) * 0.9, armLs: 0.9, armRs: 0.9, torso: 0.2, head: 0, crouch: 0, legSpread: 0.3 }
        : { legL: 0.05, legR: -0.05, kneeL: 0, kneeR: 0, armL: this.state === 'down' ? 0.3 : 0.6, armR: this.state === 'down' ? 0.3 : 0.6, armLs: this.state === 'down' ? 1.1 : 0.5, armRs: this.state === 'down' ? 1.1 : 0.5, torso: 0, head: this.state === 'down' ? 0.5 : 0, crouch: 0, legSpread: this.state === 'down' ? 0.25 : 0.1 };
      for (const k in tgt) P[k] = damp(P[k], tgt[k], fl ? 10 : 6, dt);
      this.drawQuat.copy(this.rq); this.drawPos.copy(_v.set(0, 0.9, 0).applyQuaternion(this.rq)).negate().add(this.pos);
    }
  }
  faceToward(dx, dz, dt, rate = 10) { if (Math.abs(dx) + Math.abs(dz) > 1e-3) this.yaw = dampAngle(this.yaw, Math.atan2(dx, dz), rate, dt); }
  // seated inside a car (visible through the glass)
  seatIn(car, side = 1) {
    this.state = 'seat'; this.visible = true; this.carT = car; this.seatSide = side;
  }
  updateSeat(car) {
    const t = car.type; const rootY = t.prof.seatY ?? t.clear; const sc = clamp(((t.prof.cabH ?? t.H) - 0.1 - rootY) / 1.28, 0.7, 0.92);
    const local = _v.set(0.36 * this.seatSide * (t.W / 1.86), -car.comH + rootY, (t.prof.ws + t.prof.rr) / 2 - 0.05);
    if (t.seat) { local.set(t.seat[0], -car.comH + t.seat[1], t.seat[2]); } // (machinery: up in its own cab)
    this.drawPos.copy(local).applyQuaternion(car.quat).add(car.pos); this.drawQuat.copy(car.quat); this.pos.copy(this.drawPos);
    this.scale = t.seat ? t.seat[3] : sc;
  }
  dispose() { this.game.humans.remove(this); }
}
