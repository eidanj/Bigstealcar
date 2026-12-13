// Big Steal Car — Lost Angels Customs: accessories bolted onto a car (pushbar, roof minigun, hood laser cannon,
// side missile pods, autopilot on the roadster) and the car weapons themselves: auto-aim (switchable) or manual
// aim, target filters, the laser's single shot / lock-on beam, homing missiles.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { MODS, CAR_WEAPONS } from './config.js';
import { clamp, fmtMoney } from './util.js';

const V3 = THREE.Vector3;
const _a = new V3(), _b = new V3(), _c = new V3(), _d = new V3(), _q = new THREE.Quaternion(), _e = new THREE.Euler();
const UP = new V3(0, 1, 0);
const roofY = (t) => t.prof.cabH ?? t.H;
const roofZ = (t) => (t.prof.rf + t.prof.rr) / 2;

// per weapon: range, how far round from the nose it can reach (yaw), pitch limits (+ is down)
const LASER_MOUNT = { front: { yaw: 0.8, rest: 0 }, roof: { yaw: Math.PI, rest: 0 }, back: { yaw: 0.8, rest: Math.PI } };
const mountOf = (car, w) => { const M0 = MOUNT[w]; if (w !== 'laser') return { ...M0, rest: 0 }; const L = LASER_MOUNT[(car.mods.laser && car.mods.laser.mount) || 'front']; return { ...M0, yaw: L.yaw, rest: L.rest }; };
const laserCool = (car) => (car.mods && car.mods.laser && car.mods.laser.fast ? MODS.laser.fastCool : MODS.laser.cool);
const MOUNT = {
  minigun: { range: 120, yaw: Math.PI, up: -0.55, down: 0.32 },
  laser: { range: 230, yaw: 0.8, up: -0.4, down: 0.35 },
  missiles: { range: 190, yaw: 1.0, up: -0.5, down: 0.3 },
};
export const WEAPON_INFO = {
  minigun: { short: 'MINIGUN', icon: '<svg viewBox="0 0 48 24"><rect x="4" y="8" width="14" height="9" rx="2"/><rect x="17" y="9" width="27" height="2"/><rect x="17" y="12" width="27" height="2"/><rect x="17" y="15" width="27" height="2"/><rect x="42" y="8" width="3" height="10"/><rect x="7" y="17" width="5" height="5"/></svg>' },
  laser: { short: 'LASER', icon: '<svg viewBox="0 0 48 24"><path d="M4 9h22l8-4v14l-8-4H4z"/><rect x="34" y="11" width="12" height="2" fill="#ff3b3b"/><circle cx="34" cy="12" r="3" fill="#ff3b3b"/></svg>' },
  missiles: { short: 'MISSILES', icon: '<svg viewBox="0 0 48 24"><path d="M6 10h28l8 2-8 2H6z"/><path d="M6 10l-4-4v12l4-4z"/><path d="M10 10l4-5h4l-3 5zM10 14l4 5h4l-3-5z"/></svg>' },
};

let M = null; // shared materials + geometries
function kit(g) {
  if (!M) {
    const std = (c, r, m, o = {}) => new THREE.MeshStandardMaterial({ color: c, roughness: r, metalness: m, ...o });
    M = {
      gun: std(0x2b2e33, 0.42, 0.8), dark: std(0x131417, 0.6, 0.45), bar: std(0x18191c, 0.48, 0.7), body: std(0xd6d9de, 0.22, 0.85),
      lens: std(0x3a0000, 0.2, 0.1, { emissive: 0xff1a1a, emissiveIntensity: 2.4 }), pod: std(0x3b4047, 0.5, 0.6), tip: std(0xe8e9ea, 0.35, 0.3), red: std(0xc8201e, 0.5, 0.2),
      beam: new THREE.MeshBasicMaterial({ color: 0xff1e1e, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false }),
      core: new THREE.MeshBasicMaterial({ color: 0xffd4d4, transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false }),
      geo: {},
    };
    const G = M.geo;
    G.barrel = new THREE.CylinderGeometry(0.021, 0.021, 0.78, 6).rotateX(Math.PI / 2).translate(0, 0, 0.39);
    G.missile = mergeGeometries([new THREE.CylinderGeometry(0.05, 0.05, 0.62, 8).rotateX(Math.PI / 2), new THREE.ConeGeometry(0.05, 0.16, 8).rotateX(Math.PI / 2).translate(0, 0, 0.39)]);
    G.fins = mergeGeometries([new THREE.BoxGeometry(0.2, 0.012, 0.12).translate(0, 0, -0.26), new THREE.BoxGeometry(0.012, 0.2, 0.12).translate(0, 0, -0.26)]);
    G.beam = new THREE.CylinderGeometry(1, 1, 1, 8, 1, true).translate(0, 0.5, 0);
  }
  const env = g && g.carFactory && g.carFactory.chrome && g.carFactory.chrome.envMap; // car reflections for the metal bits
  if (env) for (const k of ['gun', 'bar', 'body', 'pod']) if (M[k].envMap !== env) { M[k].envMap = env; M[k].needsUpdate = true; }
  return M;
}
const box = (w, h, d, x, y, z) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);

// ---------- the parts ----------
function pushbarMesh(t) {
  const W = t.W, L = t.L, p = t.prof, z = L / 2 + 0.2, top = Math.max(t.clear + 0.5, p.noseH + 0.02);
  const parts = [box(W * 0.64, 0.08, 0.08, 0, top - 0.04, z), box(W * 0.64, 0.08, 0.08, 0, t.clear + 0.24, z), box(W * 0.5, 0.06, 0.06, 0, (top + t.clear + 0.24) / 2, z + 0.02)];
  for (const sx of [-0.3, 0.3]) { parts.push(box(0.08, top - t.clear - 0.14, 0.08, sx * W, (top + t.clear + 0.2) / 2, z)); parts.push(box(0.06, 0.06, 0.3, sx * W, t.clear + 0.32, z - 0.15)); }
  return new THREE.Mesh(mergeGeometries(parts), M.bar);
}
function minigunMount(t) {
  const root = new THREE.Group(); const y = roofY(t), z = roofZ(t);
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.28, 0.08, 14), M.dark); base.position.set(0, y + 0.03, z); root.add(base);
  const pivot = new THREE.Group(); pivot.position.set(0, y + 0.26, z); root.add(pivot);
  const yoke = new THREE.Mesh(mergeGeometries([box(0.3, 0.06, 0.26, 0, -0.17, 0), box(0.05, 0.22, 0.12, 0.14, -0.06, 0), box(0.05, 0.22, 0.12, -0.14, -0.06, 0)]), M.dark); root.add(yoke); yoke.position.copy(pivot.position);
  const body = new THREE.Mesh(mergeGeometries([box(0.2, 0.18, 0.42, 0, 0, -0.02), box(0.16, 0.14, 0.2, 0.17, -0.02, -0.05), box(0.04, 0.08, 0.22, 0, 0.12, -0.08)]), M.gun); pivot.add(body);
  const barrels = new THREE.Group(); barrels.position.set(0, 0, 0.18); pivot.add(barrels);
  for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI * 2; const b = new THREE.Mesh(M.geo.barrel, M.gun); b.position.set(Math.cos(a) * 0.055, Math.sin(a) * 0.055, 0); barrels.add(b); }
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.075, 0.016, 6, 14), M.dark); ring.position.z = 0.6; barrels.add(ring);
  const muzzle = new THREE.Object3D(); muzzle.position.set(0, 0, 0.98); pivot.add(muzzle);
  return { root, pivot, barrels, muzzle, yoke };
}
function laserMount(t, where = 'front', withGun = false) {
  const root = new THREE.Group(); const p = t.prof; let z = clamp((p.ws + t.L / 2) / 2, p.ws + 0.25, t.L / 2 - 0.35), y = p.hoodH + 0.02, rest = 0;
  if (where === 'roof') { z = roofZ(t) - (withGun ? 0.42 : 0); y = roofY(t) + 0.02; } // (behind the minigun when both are up there)
  else if (where === 'back') { rest = Math.PI; const deck = (p.rg ?? p.rr) - (-t.L / 2); if (deck > 0.7) { z = clamp(((p.rg ?? p.rr) - t.L / 2) / 2, -t.L / 2 + 0.35, (p.rg ?? p.rr) - 0.2); y = (p.deckH ?? p.beltH) + 0.02; } else { z = (p.rr ?? -t.L * 0.3) + 0.35; y = roofY(t) + 0.02; } }
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.15, 0.06, 12), M.dark); base.position.set(0, y + 0.02, z); root.add(base);
  const pivot = new THREE.Group(); pivot.position.set(0, y + 0.16, z); root.add(pivot);
  const neck = new THREE.Mesh(box(0.08, 0.12, 0.08, 0, -0.08, 0), M.dark); pivot.add(neck);
  const body = new THREE.Mesh(mergeGeometries([new THREE.CylinderGeometry(0.075, 0.09, 0.56, 12).rotateX(Math.PI / 2).translate(0, 0, 0.06), new THREE.CylinderGeometry(0.05, 0.075, 0.12, 12).rotateX(Math.PI / 2).translate(0, 0, 0.4), box(0.02, 0.1, 0.3, 0, 0.09, -0.02), box(0.24, 0.02, 0.18, 0, 0, -0.12)]), M.body); pivot.add(body);
  const lens = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.03, 12).rotateX(Math.PI / 2), M.lens); lens.position.z = 0.47; pivot.add(lens);
  const coils = new THREE.Mesh(mergeGeometries([0, 1, 2].map((i) => new THREE.TorusGeometry(0.088, 0.012, 6, 14).translate(0, 0, -0.1 + i * 0.1))), M.red); pivot.add(coils);
  const muzzle = new THREE.Object3D(); muzzle.position.set(0, 0, 0.5); pivot.add(muzzle);
  pivot.rotation.set(0, rest, 0, 'YXZ');
  return { root, pivot, muzzle, lens, rest };
}
function missilePods(t) {
  const root = new THREE.Group(); const p = t.prof; const y = Math.min(p.beltH - 0.02, roofY(t) - 0.25), z = clamp(roofZ(t) + 0.1, -t.L * 0.2, t.L * 0.2); const slots = [];
  for (const sx of [1, -1]) {
    const x = sx * (t.W / 2 + 0.14);
    const pod = new THREE.Mesh(mergeGeometries([box(0.22, 0.34, 0.86, 0, 0, 0), box(0.05, 0.16, 0.3, -sx * 0.13, -0.05, 0)]), M.pod); pod.position.set(x, y, z); root.add(pod);
    for (let k = 0; k < 3; k++) {
      const m = new THREE.Group(); m.position.set(x, y + 0.11 - k * 0.11, z + 0.12); root.add(m);
      const body = new THREE.Mesh(M.geo.missile, M.tip); m.add(body); const band = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.052, 0.05, 8).rotateX(Math.PI / 2).translate(0, 0, 0.18), M.red); m.add(band);
      slots.push(m);
    }
  }
  // fire order alternates sides, top to bottom
  return { root, slots: [slots[0], slots[3], slots[1], slots[4], slots[2], slots[5]] };
}

export class CarMods {
  constructor(game) {
    this.g = game; this.missiles = []; this.lock = null; this.locks = {}; this.beam = null; this.fireHeld = false; this.msgT = 0; this.sndT = 0;
    this.el = document.getElementById('carArms'); this.lockEl = document.getElementById('lockBox'); this._hud = '';
  }
  // ===================== owning + buying =====================
  of(car) { return car && car.mods; }
  ensure(car) {
    if (!car.mods) car.mods = { ammo: 0, rockets: 0, targets: { police: true, traffic: true, parked: true, peds: false } };
    if (!car.mods.targets) car.mods.targets = { police: true, traffic: true, parked: true, peds: false };
    if (car.garage) car.garage.mods = car.mods; // (bought cars keep their mods)
    return car.mods;
  }
  weapons(car) { const m = car && car.mods; return m ? CAR_WEAPONS.filter((w) => m[w]) : []; }
  armed(car) { return this.weapons(car).length > 0; }
  sel(car) { const m = car.mods, W = this.weapons(car); if (!W.length) return null; if (!W.includes(m.sel)) m.sel = W[0]; return m.sel; }
  canMod(car) {
    if (!car) return 'Drive a car in to customize it.';
    const t = car.type; if (car.isHeli || t.heli) return 'Customs works on cars, not helicopters.';
    if (t.cls === 'Police' || t.livery === 'medic' || car.role === 'police') return 'City vehicles can\'t be modified.';
    return null;
  }
  // item: pushbar | minigun | laser | missiles | ammo | rocket | rockets (fill) | autopilot | paint ; opt: 'auto' | 'manual' | color
  buy(car, item, opt) {
    const g = this.g; const no = this.canMod(car); if (no) return no;
    const m = this.ensure(car); let cost = 0; const pay = (n) => { if (g.cash < n) return `You need ${fmtMoney(n - g.cash)} more.`; g.addCash(-n); cost = n; return null; };
    let err = null;
    if (item === 'pushbar') { if (m.pushbar) return 'Already fitted.'; err = pay(MODS.pushbar.price); if (!err) m.pushbar = true; }
    else if (CAR_WEAPONS.includes(item)) {
      const P = MODS[item]; const auto = opt === 'auto'; const cur = m[item];
      if (cur && (cur.auto || !auto)) return 'Already fitted.';
      err = pay(cur ? P.auto - P.manual : auto ? P.auto : P.manual);
      if (!err) { m[item] = { auto, aim: auto, ...(item === 'laser' ? { mode: (cur && cur.mode) || 'single', autoFire: true, mount: (cur && cur.mount) || 'front', fast: !!(cur && cur.fast) } : {}) }; if (!cur) m.sel = item; if (item === 'minigun' && !cur) m.ammo = Math.max(m.ammo || 0, 100); }
    } else if (item === 'lasermount') { if (!m.laser) return 'Fit a laser first.'; if (!LASER_MOUNT[opt]) return 'Nowhere to put it.'; if (m.laser.mount === opt) return 'It\'s already there.'; m.laser.mount = opt; }
    else if (item === 'laserfast') { if (!m.laser) return 'Fit a laser first.'; if (m.laser.fast) return 'Already fitted.'; err = pay(MODS.laser.fastPrice); if (!err) m.laser.fast = true; }
    else if (item === 'ammo') { if (!m.minigun) return 'Fit a minigun first.'; err = pay(MODS.ammo.price); if (!err) m.ammo = (m.ammo || 0) + MODS.ammo.n; }
    else if (item === 'rocket' || item === 'rockets') {
      if (!m.missiles) return 'Fit missile pods first.'; const room = MODS.missiles.max - (m.rockets || 0); if (room <= 0) return 'Pods are full (6 missiles).';
      const n = item === 'rocket' ? 1 : room; err = pay(n * MODS.missile.price); if (!err) m.rockets = (m.rockets || 0) + n;
    } else if (item === 'autopilot') { if (car.typeKey !== MODS.autopilot.car) return 'Autopilot only fits the Voltaic Roadster.'; if (m.autopilot) return 'Already fitted.'; err = pay(MODS.autopilot.price); if (!err) m.autopilot = true; }
    else if (item === 'paint') { const c = +opt; if (c === car.color) return 'It\'s already that colour.'; err = pay(MODS.paint.price); if (!err) { car.color = c; car.model.repaint(c); if (car.garage) car.garage.color = c; } }
    else return 'Not sold here.';
    if (err) return err;
    this.apply(car); g.saveGame(); return 'ok';
  }
  remove(car, item) { const m = car.mods; if (!m || !m[item]) return 'Not fitted.'; delete m[item]; if (item === 'minigun') m.ammo = 0; if (item === 'missiles') m.rockets = 0; this.apply(car); this.g.saveGame(); return 'ok'; }

  // ===================== the parts on the car =====================
  apply(car) {
    kit(this.g); const m = car.mods; const G = car.model && car.model.group; if (!G || car.isHeli) return;
    if (car.acc) { G.remove(car.acc.root); car.acc = null; }
    if (!m || !(m.pushbar || this.armed(car))) return;
    const t = car.type; const root = new THREE.Group(); root.position.y = -car.comH; G.add(root); const A = car.acc = { root };
    if (m.pushbar) root.add(pushbarMesh(t));
    if (m.minigun) { A.gun = minigunMount(t); root.add(A.gun.root); }
    if (m.laser) { A.laser = laserMount(t, m.laser.mount || 'front', !!m.minigun); root.add(A.laser.root); }
    if (m.missiles) { A.pods = missilePods(t); root.add(A.pods.root); }
    root.traverse((o) => { if (o.isMesh) o.castShadow = true; });
    this.podsShow(car);
  }
  podsShow(car) { const A = car.acc; if (!A || !A.pods) return; const n = (car.mods && car.mods.rockets) || 0; A.pods.slots.forEach((s, i) => { s.visible = i >= 6 - n; }); }

  // ===================== targets =====================
  isTarget(car, o) {
    const T = car.mods.targets; if (!o) return false;
    if (o.wheels) { // a car
      if (o === car || o.dead || o.display || o.personal || !this.g.cars.includes(o)) return false;
      if (o.role === 'police') return T.police; if (o.driver === 'ai') return T.traffic; return !o.driver && T.parked;
    }
    if (o === this.g.player.char || o.state !== 'walk' || !o.visible) return false;
    return o.cop ? T.police : T.peds;
  }
  aimPoint(o) { return o.wheels ? _d.copy(o.pos) : _d.set(o.pos.x, o.pos.y + 1.15 * (o.scale || 1), o.pos.z); }
  // best thing to lock onto for this weapon: closest to where the nose (or for the roof gun, the camera) points
  findLock(car, w, prev) {
    const g = this.g, Mo = mountOf(car, w), A = car.acc; const from = this.muzzle(car, w); if (!from) return null;
    const cands = []; const back = Mo.rest ? -1 : 1; const fx = car.fwd.x * back, fz = car.fwd.z * back; // (a boot-mounted laser looks behind)
    const look = Mo.yaw >= Math.PI ? (() => { const d = _c; g.camera.getWorldDirection(d); d.y = 0; return d.normalize(); })() : _c.set(fx, 0, fz);
    const add = (o) => {
      const p = this.aimPoint(o); const dx = p.x - car.pos.x, dz = p.z - car.pos.z; const dist = Math.hypot(dx, dz); if (dist > Mo.range || dist < 2) return;
      const f = (dx * fx + dz * fz) / dist, ang = Math.acos(clamp(f, -1, 1)); if (ang > Mo.yaw) return;
      const la = Math.acos(clamp((dx * look.x + dz * look.z) / dist, -1, 1));
      cands.push({ o, score: dist * (1 + la * 1.4) - (o === prev ? 25 : 0) });
    };
    for (const o of g.cars) if (this.isTarget(car, o)) add(o);
    for (const h of g.walkers()) if (this.isTarget(car, h)) add(h);
    cands.sort((a, b) => a.score - b.score);
    for (const c of cands.slice(0, 4)) if (this.sight(car, from, c.o)) return { o: c.o };
    void A; return null;
  }
  sight(car, from, o) { // line of sight from the gun to it
    const p = this.aimPoint(o); const d = _b.subVectors(p, from); const dist = d.length(); d.multiplyScalar(1 / dist);
    const hit = this.g.weapons.raycast(from, d, 0.3, dist + 1.5, this.g.player.char, car);
    return !hit || hit.t > dist - 1.2 || hit.car === o || hit.ch === o;
  }
  // where the crosshair is (past our own car)
  crossAim(car) {
    const g = this.g, cam = g.camera; const o = cam.position.clone(); const d = new V3(); cam.getWorldDirection(d);
    const tMin = Math.max(0, _a.copy(car.pos).sub(o).dot(d)) + car.radius + 0.5;
    const hit = g.weapons.raycast(o, d, tMin, 400, g.player.char, car); return hit ? hit.point : o.addScaledVector(d, 400);
  }
  muzzle(car, w) {
    const A = car.acc; if (!A) return null; car.group.updateMatrixWorld(true);
    if (w === 'minigun' && A.gun) return A.gun.muzzle.getWorldPosition(new V3());
    if (w === 'laser' && A.laser) return A.laser.muzzle.getWorldPosition(new V3());
    if (w === 'missiles' && A.pods) { const n = car.mods.rockets || 0; const s = A.pods.slots[Math.min(5, 6 - Math.max(1, n))]; return s.getWorldPosition(new V3()).addScaledVector(car.fwd, 0.5); }
    return null;
  }
  // swing a turret toward a world point, within its limits; returns true when it's (nearly) on it
  point(car, part, w, at, dt) {
    if (!part) return true; const Mo = mountOf(car, w);
    const lp = part.root.worldToLocal(_a.copy(at)).sub(part.pivot.position);
    let rel = Math.atan2(lp.x, lp.z) - Mo.rest; rel = Math.atan2(Math.sin(rel), Math.cos(rel)); const yaw = Mo.rest + clamp(rel, -Mo.yaw, Mo.yaw), pit = clamp(-Math.atan2(lp.y, Math.hypot(lp.x, lp.z)), Mo.up, Mo.down);
    const r = part.pivot.rotation; const k = Math.min(1, dt * 12);
    const dy = Math.atan2(Math.sin(yaw - r.y), Math.cos(yaw - r.y)); r.set(r.x + (pit - r.x) * k, r.y + dy * k, 0, 'YXZ');
    return Math.abs(dy) < 0.12 && Math.abs(pit - r.x) < 0.12;
  }
  barrelDir(part) { part.pivot.getWorldQuaternion(_q); return new V3(0, 0, 1).applyQuaternion(_q); }

  // ===================== per frame =====================
  // driver controls (called from the game's controls while you drive)
  controls(dt, inp, car) {
    const g = this.g; const W = this.weapons(car);
    if (inp.hit('KeyT', 'TapArms')) { if (W.length) g.openShop(null, 'arms'); else g.hud.help('No car weapons fitted. Visit ~o~Lost Angels Customs~w~ (orange ~o~C~w~ on the map).', 3); return; }
    if (!W.length) { this.fireHeld = false; return; }
    const m = car.mods; const pick = (w) => { if (m[w] && m.sel !== w) { m.sel = w; g.audio.ui(); this.lock = null; } };
    if (inp.hit('Digit1')) pick('minigun'); if (inp.hit('Digit2')) pick('laser'); if (inp.hit('Digit3')) pick('missiles');
    if (inp.wheel) { const i = W.indexOf(this.sel(car)); pick(W[(i + Math.sign(inp.wheel) + W.length) % W.length]); inp.wheel = 0; }
    // touch: a fire button per weapon (pressing one picks that weapon); dragging it aims
    const TB = { minigun: 'FireGun', laser: 'FireLaser', missiles: 'FireMsl' };
    for (const w of W) if (inp.hit(TB[w])) pick(w);
    const firing = (inp.down('Mouse0') || inp.down(TB[this.sel(car)])) && g.lockControls <= 0; this.pressed = firing && !this.fireHeld; this.fireHeld = firing;
  }
  update(dt) {
    const g = this.g; this.msgT -= dt;
    this.updateMissiles(dt);
    const car = g.playerCar; const live = g.state === 'play' && car && !car.dead && car.acc;
    if (!live || !this.armed(car)) { this.lock = null; this.stopBeam(); this.hud(null); if (car && car.acc && car.acc.gun) this.spinDown(car, dt); return; }
    car.group.updateMatrixWorld(true);
    const m = car.mods, w = this.sel(car), spec = m[w]; const auto = spec.auto && spec.aim; const A = car.acc;
    // lock-on (auto aim) a few times a second, per weapon; the crosshair otherwise
    this.lock = auto ? this.track(car, w, dt) : null; if (this.lock) this.lock = { o: this.lock };
    const cross = this.crossAim(car); const aim = this.lock ? this.aimPoint(this.lock.o).clone() : cross;
    // the laser fires itself (auto aim + auto fire): it hunts its own target whatever weapon you're using
    const L = m.laser, lAuto = !!(L && L.auto && L.aim && L.autoFire !== false);
    const lTgt = this.beam && this.beam.o ? this.beam.o : lAuto ? (w === 'laser' && this.lock ? this.lock.o : this.track(car, 'laser', dt)) : null;
    const lAim = lTgt ? this.aimPoint(lTgt).clone() : w === 'laser' ? aim : _b.copy(car.pos).addScaledVector(car.fwd, L && L.mount === 'back' ? -30 : 30);
    // turrets: the one in use follows the aim, the laser its own target, the rest look ahead
    if (A.gun) this.point(car, A.gun, 'minigun', w === 'minigun' ? aim : _c.copy(car.pos).addScaledVector(car.fwd, 30), dt);
    if (A.laser) this.point(car, A.laser, 'laser', lAim, dt);
    const fire = this.fireHeld, press = this.pressed; this.pressed = false;
    if (w === 'minigun') this.minigun(dt, car, aim, fire); else this.spinDown(car, dt);
    if (L) this.laser(dt, car, lAim, w === 'laser' && fire, w === 'laser' && press, lAuto && lTgt && !this.beam ? lTgt : null);
    if (w === 'missiles' && press) this.launch(car, aim);
    car.laserCool = Math.max(0, (car.laserCool || 0) - dt);
    this.hud(car, w, auto);
  }
  track(car, w, dt) { // a weapon's current lock-on target (re-picked 5 times a second, sticky)
    const L = this.locks[w] || (this.locks[w] = { o: null, t: 0 }); L.t -= dt;
    if (L.o && !this.isTarget(car, L.o)) { L.o = null; L.t = 0; }
    if (L.t <= 0) { L.t = 0.2; const r = this.findLock(car, w, L.o); L.o = r ? r.o : null; }
    return L.o;
  }
  say(msg) { if (this.msgT > 0) return; this.msgT = 2.5; this.g.hud.help(msg, 2.5); }
  crime(hitCar, p) { const g = this.g; if (hitCar.driver === 'ai') g.wanted.crime(hitCar.role === 'police' ? 8 : 2, null, { direct: hitCar.role === 'police', type: 'shootcar', victim: hitCar, x: p.x, z: p.z }); }

  // ---------- roof minigun (the helicopter's gun) ----------
  spinDown(car, dt) { const A = car.acc; if (!A || !A.gun) return; car.gunWind = Math.max(0, (car.gunWind || 0) - 1.4 * dt); car.gunSpin = (car.gunSpin || 0) + car.gunWind * 60 * dt; A.gun.barrels.rotation.z = car.gunSpin; }
  minigun(dt, car, aim, firing) {
    const g = this.g, A = car.acc, m = car.mods; if (!A.gun) return;
    car.gunWind = clamp((car.gunWind || 0) + (firing ? 2.6 : -1.4) * dt, 0, 1); car.gunSpin = (car.gunSpin || 0) + car.gunWind * 60 * dt; A.gun.barrels.rotation.z = car.gunSpin;
    car.gunCool = Math.max(0, (car.gunCool || 0) - dt);
    if (!firing || car.gunWind < 0.55) return;
    if ((m.ammo || 0) <= 0) { if (firing) { this.say('Minigun empty. Belts of 100 rounds are ~g~$150~w~ at ~o~Lost Angels Customs~w~.'); g.audio.empty && this.msgT > 2.4 && g.audio.empty(); } return; }
    const W = g.weapons; const muzzle = A.gun.muzzle.getWorldPosition(new V3()); const bd = this.barrelDir(A.gun);
    for (let n = 0; car.gunCool <= 0 && n < 4; n++) {
      car.gunCool += 1 / 16; m.ammo = Math.max(0, m.ammo - 1);
      const d = aim.clone().sub(muzzle).normalize(); if (d.dot(bd) < 0.94) d.copy(bd); // (out of the turret's reach: straight down the barrels)
      const sp = 0.012; d.x += (Math.random() - 0.5) * sp; d.y += (Math.random() - 0.5) * sp; d.z += (Math.random() - 0.5) * sp; d.normalize();
      const hit = W.raycast(muzzle, d, 0.2, 260, g.player.char, car); const end = hit ? hit.point : muzzle.clone().addScaledVector(d, 260);
      if (hit) W.applyHit(hit, d, 30, true, 55);
      if (Math.random() < 0.55) W.tracer(muzzle.clone(), end, true); W.flash(muzzle, 1.1);
      if ((this.sndT = (this.sndT || 0) + 1) % 2 === 0) g.audio.gun('rifle', muzzle, 0.75);
      if (m.ammo <= 0) break;
    }
    if (!this._toldShots || g.t - this._toldShots > 3) { this._toldShots = g.t; g.wanted.crime(6, g.wanted.stars === 0 ? '~r~Shots fired from a car!~w~' : null, { type: 'shots', x: car.pos.x, z: car.pos.z }); }
    g.rig.shake(0.015);
  }

  // ---------- hood laser: one shot (two to destroy a car) or a 2.5 s lock-on beam; 10 s to recharge ----------
  zap(car, o, amount, p, d) { // damage from the laser; a car it finishes off blows up there and then
    const g = this.g;
    if (o.wheels) {
      if (o.dead) return; o.dent(p, d, amount, 1.0, true); o.wake(); if (o.ai && o.ai.cruise) o.ai.panicT = 10; this.crime(o, p);
      if (o.dead && !o.burnt) g.explosives.blowEngine(o, 'player');
    } else g.weapons.damageChar(o, amount, d, true, false);
  }
  laser(dt, car, aim, fire, press, autoTgt) {
    const g = this.g, A = car.acc, m = car.mods; if (!A.laser) return; const spec = m.laser;
    const tip = A.laser.muzzle.getWorldPosition(new V3());
    A.laser.lens.material.emissiveIntensity = car.laserCool > 0 ? 0.6 : 2.4 + Math.sin(g.t * 6) * 0.4;
    if (this.beam) { // the beam is on
      const b = this.beam; b.t += dt;
      const to = b.o ? this.aimPoint(b.o).clone() : aim; const d = to.clone().sub(tip).normalize();
      const hit = g.weapons.raycast(tip, d, 0.2, 260, g.player.char, car); const end = hit ? hit.point : tip.clone().addScaledVector(d, 260);
      this.drawBeam(tip, end, 0.07 + Math.random() * 0.02);
      const victim = hit && (hit.kind === 'car' ? hit.car : hit.kind === 'char' ? hit.ch : null);
      if (victim) { if (victim.wheels) this.zap(car, victim, 400 * dt, hit.point, d); else { b.ped = (b.ped || 0) + dt; if (b.ped > 0.35) { this.zap(car, victim, 999, hit.point, d); b.ped = 0; } } g.effects.sparksAt(hit.point, 2, null, 3, 1); }
      else if (hit) g.effects.sparksAt(hit.point, 1, null, 2, 0.8);
      g.effects.glow.emit(end.x, end.y, end.z, 0, 0.2, 0, 0.12, 1.2, 1.6, 3, 0.4, 0.3, 0.9);
      if ((b.snd -= dt) <= 0) { b.snd = 0.12; g.audio.burst && g.audio.burst(1800, 0.25, 0.12, 0.12); }
      const done = (!fire && !b.auto) || b.t >= 2.5 || (b.o && (b.o.dead || (b.o.state && b.o.state !== 'walk')));
      if (done) { this.stopBeam(); car.laserCool = laserCool(car); }
      return;
    }
    if (this.flashT > 0) { this.flashT -= dt; this.drawBeam(this.flashA, this.flashB, 0.05 + this.flashT * 0.25); if (this.flashT <= 0) this.hideBeam(); }
    if (!press && autoTgt && car.laserCool <= 0) { // auto fire: shoot the locked target as soon as we're charged and pointing at it
      const tip2 = A.laser.muzzle.getWorldPosition(new V3()); const want = this.aimPoint(autoTgt).clone().sub(tip2).normalize();
      if (want.dot(this.barrelDir(A.laser)) > 0.985 && this.sight(car, tip2, autoTgt)) {
        if (spec.mode === 'beam') { this.beam = { o: autoTgt, t: 0, snd: 0, auto: true }; g.audio.burst && g.audio.burst(900, 0.5, 0.4, 0.25); return; }
        press = true; aim = this.aimPoint(autoTgt).clone();
      }
    }
    if (!press) return;
    if (car.laserCool > 0) { this.msgT = 0; this.say(`Laser recharging: ~y~${car.laserCool.toFixed(1)} s`); g.audio.empty && g.audio.empty(); return; }
    const d = aim.clone().sub(tip).normalize(); const bd = this.barrelDir(A.laser); if (d.dot(bd) < 0.9) d.copy(bd);
    if (spec.mode === 'beam') { // lock on: the auto-aim target, or whatever is under the crosshair
      let o = autoTgt || (this.lock && this.lock.o); if (!o) { const h = g.weapons.raycast(tip, d, 0.2, 260, g.player.char, car); o = h && (h.kind === 'car' ? h.car : h.kind === 'char' ? h.ch : null); }
      this.beam = { o: o || null, t: 0, snd: 0 }; g.audio.burst && g.audio.burst(900, 0.5, 0.4, 0.25); return;
    }
    const hit = g.weapons.raycast(tip, d, 0.2, 260, g.player.char, car); const end = hit ? hit.point : tip.clone().addScaledVector(d, 260);
    if (hit) { const v = hit.kind === 'car' ? hit.car : hit.kind === 'char' ? hit.ch : null; if (v) this.zap(car, v, v.wheels ? 501 : 999, hit.point, d); g.effects.sparksAt(hit.point, 14, null, 6, 1); g.effects.smokeAt(hit.point.x, hit.point.y, hit.point.z, 0, 0.6, 0, 0.5, 0.25, 0.6, 1.6); }
    this.flashA = tip; this.flashB = end; this.flashT = 0.22; this.drawBeam(tip, end, 0.12);
    g.audio.burst && g.audio.burst(2400, 0.7, 0.35, 0.3); g.rig.shake(0.05); car.laserCool = laserCool(car);
    if (!this._toldZap || g.t - this._toldZap > 3) { this._toldZap = g.t; g.wanted.crime(6, g.wanted.stars === 0 ? '~r~Laser fire!~w~' : null, { type: 'shots', x: car.pos.x, z: car.pos.z }); }
  }
  drawBeam(a, b, r) {
    const g = this.g; kit(g);
    if (!this.beamMesh) { this.beamMesh = new THREE.Group(); const o = new THREE.Mesh(M.geo.beam, M.beam), c = new THREE.Mesh(M.geo.beam, M.core); c.scale.set(0.35, 1, 0.35); this.beamMesh.add(o, c); o.frustumCulled = c.frustumCulled = false; g.scene.add(this.beamMesh); }
    const d = _c.subVectors(b, a); const len = d.length(); this.beamMesh.position.copy(a); this.beamMesh.quaternion.setFromUnitVectors(UP, d.multiplyScalar(1 / len)); this.beamMesh.scale.set(r, len, r); this.beamMesh.visible = true;
  }
  hideBeam() { if (this.beamMesh) this.beamMesh.visible = false; }
  stopBeam() { if (this.beam) this.beam = null; if (!(this.flashT > 0)) this.hideBeam(); }

  // ---------- side missiles: half a car's health each, homing when auto-aim has a lock ----------
  launch(car, aim) {
    const g = this.g, m = car.mods, A = car.acc; if (!A.pods) return;
    if ((m.rockets || 0) <= 0) { this.msgT = 0; this.say('Out of missiles. ~g~$350~w~ each at ~o~Lost Angels Customs~w~ (6 max).'); g.audio.empty && g.audio.empty(); return; }
    if (g.t - (car.lastLaunch || -9) < 0.45) return; car.lastLaunch = g.t;
    const slot = A.pods.slots[6 - m.rockets]; const from = slot.getWorldPosition(new V3()).addScaledVector(car.fwd, 0.45);
    m.rockets--; this.podsShow(car);
    let d = aim.clone().sub(from).normalize(); const f = d.dot(car.fwd); if (f < Math.cos(MOUNT.missiles.yaw)) d = car.fwd.clone().addScaledVector(UP, 0.02).normalize();
    const mesh = new THREE.Group(); mesh.add(new THREE.Mesh(M.geo.missile, M.tip), new THREE.Mesh(M.geo.fins, M.red)); mesh.position.copy(from); g.scene.add(mesh);
    const auto = m.missiles.auto && m.missiles.aim;
    this.missiles.push({ pos: from, vel: car.vel.clone().addScaledVector(d, 28), dir: d, sp: 28, t: 0, mesh, car, target: auto && this.lock ? this.lock.o : null });
    g.audio.burst && g.audio.burst(500, 0.9, 0.5, 0.35); g.effects.smokeAt(from.x, from.y, from.z, -car.fwd.x, 0.4, -car.fwd.z, 0.8, 0.85, 0.7, 1.4);
    if (!this._toldMsl || g.t - this._toldMsl > 3) { this._toldMsl = g.t; g.wanted.crime(10, g.wanted.stars === 0 ? '~r~Missile launched from a car!~w~' : null, { type: 'shots', x: car.pos.x, z: car.pos.z }); }
  }
  updateMissiles(dt) {
    const g = this.g, X = g.explosives;
    for (let i = this.missiles.length - 1; i >= 0; i--) {
      const s = this.missiles[i]; s.t += dt; s.sp = Math.min(80, s.sp + 70 * dt);
      if (s.target && s.t > 0.12 && this.isTargetAlive(s.target)) { // home in
        const p = this.aimPoint(s.target); const want = _a.subVectors(p, s.pos).normalize(); const ang = Math.acos(clamp(want.dot(s.dir), -1, 1)); const k = ang > 1e-4 ? Math.min(1, (3.2 * dt) / ang) : 1;
        s.dir.lerp(want, k).normalize();
      }
      const step = s.sp * dt; const hit = g.weapons.raycast(s.pos, s.dir, 0, step + 0.3, g.player.char, s.t < 0.25 ? s.car : null);
      let boom = null, direct = null;
      if (hit) { boom = hit.point; direct = hit.kind === 'car' ? hit.car : null; }
      else if (s.target && this.isTargetAlive(s.target) && this.aimPoint(s.target).distanceTo(s.pos) < 1.4) { boom = this.aimPoint(s.target).clone(); direct = s.target.wheels ? s.target : null; }
      else if (s.t > 5) boom = s.pos.clone();
      if (boom) { this.detonate(s, boom, direct); this.missiles.splice(i, 1); continue; }
      s.pos.addScaledVector(s.dir, step); s.mesh.position.copy(s.pos); s.mesh.quaternion.setFromUnitVectors(_b.set(0, 0, 1), s.dir);
      const tail = _c.copy(s.pos).addScaledVector(s.dir, -0.4);
      if (Math.random() < dt * 60) X.fire.emit(tail.x, tail.y, tail.z, -s.dir.x * 3, -s.dir.y * 3, -s.dir.z * 3, 0.12, 0.35, 0.6, 3, 1.3, 0.35, 0.8, 1.1);
      if (Math.random() < dt * 40) g.effects.smoke.emit(tail.x, tail.y, tail.z, (Math.random() - 0.5) * 0.4, 0.3, (Math.random() - 0.5) * 0.4, 1.4 + Math.random(), 0.35, 1.5, 0.78, 0.78, 0.78, 0.45, 0.6);
    }
  }
  isTargetAlive(o) { return o.wheels ? this.g.cars.includes(o) && !o.burnt : o.state === 'walk'; }
  detonate(s, p, direct) {
    const g = this.g; g.scene.remove(s.mesh);
    if (direct && !direct.dead) { direct.dent(p, s.dir, 500, 1.2, true); direct.wake(); this.crime(direct, p); } // half a car's health
    g.explosives.explode(p, 'missile', { by: 'player', src: direct || undefined });
    if (direct && direct.dead && !direct.burnt) g.explosives.blowEngine(direct, 'player');
  }

  // ---------- HUD: the weapon icon (click / [T] to customize) and the lock-on box ----------
  hud(car, w, auto) {
    const g = this.g, el = this.el; if (!el) return;
    const fit = car && w ? `${this.weapons(car).join(' ')}|${w}` : '';
    if (fit !== this._fit) { this._fit = fit; const B = document.body.classList; const ws = car && w ? this.weapons(car) : []; B.toggle('cw', ws.length > 0); for (const x of CAR_WEAPONS) { B.toggle('cw-' + x, ws.includes(x)); B.toggle('cwsel-' + x, x === w); } }
    if (!car || !w) { if (this._hud !== '') { this._hud = ''; el.classList.add('hidden'); } this.lockEl.classList.add('hidden'); return; }
    const m = car.mods; const cool = car.laserCool || 0;
    const ammo = w === 'minigun' ? `${m.ammo || 0}` : w === 'laser' ? (this.beam ? 'FIRING' : cool > 0 ? `${cool.toFixed(1)}s` : 'READY') : `${m.rockets || 0}/6`;
    const mode = w === 'laser' ? (m.laser.mode === 'beam' ? 'BEAM' : 'SINGLE') + (auto && m.laser.autoFire !== false ? ' · AUTO FIRE' : '') : '';
    const key = `${w}|${ammo}|${auto}|${mode}|${this.lock ? 1 : 0}|${g.touch}`;
    if (key !== this._hud) {
      this._hud = key; el.classList.remove('hidden');
      el.innerHTML = `<span class="ai">${WEAPON_INFO[w].icon}</span><span class="an"><b>${WEAPON_INFO[w].short}</b><i>${auto ? '<em class="on">AUTO AIM</em>' : '<em>MANUAL</em>'}${mode ? ` · ${mode}` : ''}</i></span><span class="am ${w === 'laser' && cool > 0 ? 'cool' : ''}">${ammo}</span>${g.touch ? '' : '<kbd>T</kbd>'}`;
      el.style.setProperty('--cool', w === 'laser' ? `${Math.round((1 - cool / laserCool(car)) * 100)}%` : '100%');
    }
    const L = this.lockEl; const o = (this.beam && this.beam.o) || (this.lock && this.lock.o);
    if (o) {
      const p = this.aimPoint(o).clone().project(g.camera);
      if (p.z < 1 && Math.abs(p.x) < 1.2 && Math.abs(p.y) < 1.2) {
        L.classList.remove('hidden'); L.style.left = `${(p.x * 0.5 + 0.5) * innerWidth}px`; L.style.top = `${(-p.y * 0.5 + 0.5) * innerHeight}px`;
        L.classList.toggle('beam', !!this.beam); L.style.setProperty('--p', this.beam ? `${Math.round(Math.min(1, this.beam.t / 2.5) * 100)}%` : '0%');
      } else L.classList.add('hidden');
    } else L.classList.add('hidden');
  }
  clear() { for (const s of this.missiles) this.g.scene.remove(s.mesh); this.missiles.length = 0; this.lock = null; this.stopBeam(); this.hideBeam(); }
}
