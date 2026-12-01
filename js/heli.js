// Big Steal Car — helicopters: the Sparrow (buy it), the police Sparrow (Commissioner rank) and the air ambulance.
// Arcade flight: the rotor spins up before it'll lift, it holds its height on its own, W/S tilt it forward/back to fly,
// A/D yaw, Space climbs, Z descends. Armed ones carry a nose minigun that fires where the camera's looking.
import * as THREE from 'three';
import { Vehicle } from './vehicle.js';
import { clamp } from './util.js';
import { cv, tex } from './textures.js';

const V3 = THREE.Vector3; const G = 9.81;
const _a = new V3(), _b = new V3(), _c = new V3(), _q = new THREE.Quaternion(), _m = new THREE.Matrix4();

function liveryTex(text, bg, fg) {
  const [c, x] = cv(512, 128); x.fillStyle = bg; x.fillRect(0, 0, 512, 128); x.fillStyle = fg; x.font = 'bold 84px Arial Black, Arial, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(text, 256, 68);
  const t = tex(c, { repeat: false }); t.anisotropy = 4; return t;
}
function crossTex() {
  const [c, x] = cv(128, 128); x.fillStyle = '#f4f4f4'; x.fillRect(0, 0, 128, 128); x.fillStyle = '#d0141c'; x.fillRect(48, 14, 32, 100); x.fillRect(14, 48, 100, 32); return tex(c, { repeat: false });
}

// the model: a "model" group with y = 0 at the bottom of the skids, nose toward +z
export function buildHeliModel(F, t, color) {
  const g = new THREE.Group(); const model = new THREE.Group(); g.add(model);
  const police = t.livery === 'police', medic = t.livery === 'medic';
  const col = t.fixedColor ?? color;
  const paint = F.paintMat(col), white = F.paintMat(0xf0f0f0), trim = F.trim, chrome = F.chrome, glass = F.glass;
  const add = (geo, mat, parent = model) => { const m = new THREE.Mesh(geo, mat); m.castShadow = true; m.receiveShadow = true; parent.add(m); return m; };
  // fuselage: a lathed teardrop, nose at +z
  const P = [[0.0, -2.15], [0.34, -2.0], [0.7, -1.62], [0.9, -0.85], [0.95, 0.15], [0.88, 0.95], [0.7, 1.55], [0.42, 2.0], [0.0, 2.2]].map(([r, z]) => new THREE.Vector2(r, z));
  const fus = new THREE.LatheGeometry(P, 22); fus.rotateX(Math.PI / 2); fus.scale(1.0, 1.22, 1.0); fus.translate(0, 1.18, 0);
  const body = add(fus, paint);
  // a lighter belly / door band so the shape reads
  const band = new THREE.LatheGeometry([[0.0, -1.6], [0.72, -1.55], [0.93, -0.8], [0.96, 0.2], [0.89, 0.9], [0.0, 0.95]].map(([r, z]) => new THREE.Vector2(r * 1.01, z)), 22, Math.PI * 0.62, Math.PI * 0.76);
  band.rotateX(Math.PI / 2); band.scale(1.0, 1.22, 1.0); band.translate(0, 1.18, 0); add(band, police || medic ? white : trim);
  // canopy
  const can = new THREE.SphereGeometry(1, 22, 14, 0, Math.PI * 2, 0, Math.PI * 0.5); can.rotateX(0.95); can.scale(0.82, 0.78, 1.0); can.translate(0, 1.42, 1.05);
  const cabin = add(can, glass); cabin.castShadow = false;
  // tail boom, fins, stabiliser
  const boom = new THREE.CylinderGeometry(0.13, 0.34, t.tail, 12); boom.rotateX(Math.PI / 2); boom.translate(0, 1.42, -2.0 - t.tail / 2); add(boom, paint);
  const tz = -2.0 - t.tail;
  const fin = new THREE.BoxGeometry(0.08, 1.15, 0.62); fin.translate(0, 1.95, tz + 0.15); const finM = add(fin, paint); finM.rotation.x = 0;
  add(new THREE.BoxGeometry(1.4, 0.06, 0.38).translate(0, 1.44, tz + 1.0), paint);
  // skids
  for (const sx of [-1, 1]) {
    add(new THREE.CylinderGeometry(0.05, 0.05, 3.3, 8).rotateX(Math.PI / 2).translate(sx * 0.86, 0.05, 0.1), chrome);
    add(new THREE.CylinderGeometry(0.05, 0.05, 0.25, 8).rotateX(-0.9).translate(sx * 0.86, 0.12, 1.78), chrome);
    for (const z of [-0.75, 0.85]) add(new THREE.CylinderGeometry(0.04, 0.04, 0.72, 8).rotateZ(sx * 0.42).translate(sx * 0.72, 0.38, z), chrome);
  }
  // rotor mast + main rotor (spins about y) + a faint motion-blur disc
  add(new THREE.CylinderGeometry(0.08, 0.12, 0.42, 10).translate(0, 2.42, 0.25), trim);
  const rotor = new THREE.Group(); rotor.position.set(0, 2.66, 0.25); rotor.userData.noSoft = true; model.add(rotor);
  add(new THREE.CylinderGeometry(0.2, 0.2, 0.12, 12), trim, rotor);
  for (let k = 0; k < 4; k++) { const bl = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.035, t.rotorR - 0.2), trim); bl.position.set(0, 0, (t.rotorR - 0.2) / 2 + 0.2); const arm = new THREE.Group(); arm.rotation.y = (k * Math.PI) / 2; arm.add(bl); bl.castShadow = true; rotor.add(arm); }
  const blur = new THREE.Mesh(new THREE.CircleGeometry(t.rotorR, 40).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x111111, transparent: true, opacity: 0, depthWrite: false })); blur.userData.noSoft = true; blur.position.set(0, 2.66, 0.25); model.add(blur);
  // tail rotor (spins about x)
  const tailRotor = new THREE.Group(); tailRotor.position.set(0.12, 1.98, tz + 0.12); tailRotor.userData.noSoft = true; model.add(tailRotor);
  for (let k = 0; k < 2; k++) { const bl = new THREE.Mesh(new THREE.BoxGeometry(0.03, 1.15, 0.13), trim); bl.rotation.x = (k * Math.PI) / 2; tailRotor.add(bl); }
  // minigun under the nose
  let gunPivot = null, barrels = null;
  if (t.gun) {
    gunPivot = new THREE.Group(); gunPivot.position.set(0, 0.5, 1.72); gunPivot.userData.noSoft = true; model.add(gunPivot);
    add(new THREE.SphereGeometry(0.16, 12, 8), trim, gunPivot);
    barrels = new THREE.Group(); barrels.position.set(0, -0.05, 0.08); gunPivot.add(barrels);
    add(new THREE.CylinderGeometry(0.085, 0.085, 0.34, 12).rotateX(Math.PI / 2).translate(0, 0, 0.2), trim, barrels);
    for (let k = 0; k < 6; k++) { const a = (k / 6) * Math.PI * 2; add(new THREE.CylinderGeometry(0.018, 0.018, 0.8, 6).rotateX(Math.PI / 2).translate(Math.cos(a) * 0.045, Math.sin(a) * 0.045, 0.55), chrome, barrels); }
  }
  // searchlight (police) under the right side of the nose
  if (t.searchlight) { add(new THREE.CylinderGeometry(0.12, 0.09, 0.2, 12).rotateX(Math.PI / 2 + 0.6).translate(0.45, 0.62, 1.45), chrome); }
  // livery decals
  if (police || medic) {
    const lt = police ? liveryTex('POLICE', '#14161a', '#ffffff') : liveryTex('AIR MEDIC', '#f2f2f2', '#d0141c');
    const dm = new THREE.MeshStandardMaterial({ map: lt, roughness: 0.45, metalness: 0.1 });
    for (const sx of [-1, 1]) { const pl = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 0.42), dm); pl.position.set(sx * 0.335, 1.42, -3.1); pl.rotation.y = sx * Math.PI / 2; pl.userData.noSoft = true; model.add(pl); }
    if (medic) { const cm = new THREE.MeshStandardMaterial({ map: crossTex(), roughness: 0.5 }); for (const sx of [-1, 1]) { const pl = new THREE.Mesh(new THREE.PlaneGeometry(0.62, 0.62), cm); pl.position.set(sx * 0.965, 1.25, -0.35); pl.rotation.y = sx * Math.PI / 2; pl.userData.noSoft = true; model.add(pl); } }
  }
  // nav lights: red to port (left, +x here is the model's left), green to starboard, white tail, red beacon on top
  const lamp = (c, x, y, z, r = 0.06) => { const m = new THREE.Mesh(new THREE.SphereGeometry(r, 8, 6), new THREE.MeshBasicMaterial({ color: c })); m.position.set(x, y, z); m.userData.noSoft = true; model.add(m); return m; };
  const nav = { L: lamp(new THREE.Color(3, 0.1, 0.1), 0.72, 1.44, tz + 1.0), R: lamp(new THREE.Color(0.1, 3, 0.4), -0.72, 1.44, tz + 1.0), T: lamp(new THREE.Color(3, 3, 3), 0, 2.55, tz + 0.4), B: lamp(new THREE.Color(4, 0.2, 0.15), 0, 0.42, -0.6, 0.07) };
  const U = Array.from({ length: 9 }, () => new THREE.Vector3());
  const repaint = (c) => { if (police || medic) return; body.material = F.paintMat(c); };
  return { group: g, model, body, cabin, lamps: U, lampMat: null, barR: null, barB: null, deform() {}, repair() {}, repaint, color: col, wear: 0, rotor, tailRotor, blur, gunPivot, barrels, nav };
}

export class Heli extends Vehicle {
  constructor(game, typeKey, color, x, z, yaw) {
    super(game, typeKey, color, x, z, yaw, 0);
    this.rotorRate = 0; this.rotorAng = 0; this.tailAng = 0; this.gunSpin = 0; this.gunWind = 0; this.gunCool = 0; this.beatT = 0; this.isHeli = true;
  }
  // ---------- flight ----------
  forces(h) {
    if (this.sleeping) return;
    this.axes(); const c = this.ctrl, m = this.mass, up = this.up, fwd = this.fwd;
    const F = this.F.set(0, -G * m, 0);
    this.speed = this.vel.length(); this.vFwd = this.vel.dot(fwd);
    const on = !!this.driver && !this.dead;
    this.rotorRate = clamp(this.rotorRate + (on ? 0.5 : -0.16) * h, 0, 1);
    const r2 = this.rotorRate * this.rotorRate;
    // collective: hold the height by default, climb / descend on demand; without power it just slows the fall a little
    const lift = c.lift || 0; const vyT = lift > 0 ? 10 * lift : lift < 0 ? 7.5 * lift : 0;
    let T = on ? clamp(m * G + m * (vyT - this.vel.y) * 2.4, 0, m * G * 2.3) : m * G * 0.55;
    T *= r2; F.addScaledVector(up, T / Math.max(0.6, up.y)); // a tilted rotor still holds the height it's at
    // air drag: tops out around 45 m/s (160 km/h) at full tilt
    const vh = Math.hypot(this.vel.x, this.vel.z); const kd = m * (0.045 + vh * 0.0016);
    F.x -= this.vel.x * kd; F.z -= this.vel.z * kd; if (!on) F.y -= this.vel.y * m * 0.15;
    // attitude: point the rotor where the stick says (tilt forward to fly forward, bank into turns), yaw on A/D
    const hd = Math.atan2(fwd.x, fwd.z), fx = Math.sin(hd), fz = Math.cos(hd), lx = Math.cos(hd), lz = -Math.sin(hd);
    const pitch = on ? (c.throttle - c.brake) * 0.56 : 0, roll = on ? c.steer * 0.22 * clamp(vh / 15, 0.25, 1) : 0;
    const upT = _a.set(fx * Math.sin(pitch) - lx * Math.sin(roll), 1, fz * Math.sin(pitch) - lz * Math.sin(roll)).normalize();
    const airborne = this.grounded < 2 || T > m * G * 0.85;
    if (r2 > 0.05 && airborne) {
      const want = _b.crossVectors(up, upT).multiplyScalar(7); want.y += on ? -c.steer * 1.25 : 0;
      if (this.dead) want.y += 2.8; // tail rotor's gone: it spins on the way down
      this.angVel.lerp(want, 1 - Math.exp(-10 * h));
    } else this.angVel.multiplyScalar(Math.exp(-3 * h));
    this.vel.addScaledVector(F, this.invMass * h);
    this.rpm = 900 + this.rotorRate * 3800; this.gear = 2; this.wheelspin = 0;
  }
  // skids sit on the ground, or on a rooftop (helipads up there work too)
  groundContacts(h, world) {
    super.groundContacts(h, world);
    const bottom = this.pos.y - this.comH; let gy = world.ground(this.pos.x, this.pos.z);
    const roof = world.roofAt(this.pos.x, this.pos.z, bottom); this.onRoof = roof > gy + 0.5;
    if (this.onRoof) { // a simple landing response on the roof: no sinking in, soak up the drop, a bit of friction
      gy = roof; if (bottom < roof) { this.pos.y += roof - bottom; if (this.vel.y < 0) { const vn = -this.vel.y; this.vel.y *= -0.15; if (vn > 7) this.game.onImpact(this, null, vn * this.mass, this.pos.clone().setY(roof), new V3(0, 1, 0), 'ground', vn, 0); } this.vel.x *= 0.9; this.vel.z *= 0.9; this.angVel.multiplyScalar(0.85); }
    }
    this.grounded = bottom < gy + 0.2 ? 4 : 0;
    if (this.grounded && this.rotorRate < 0.4) { this.vel.x *= 0.9; this.vel.z *= 0.9; }
  }
  // ---------- the minigun ----------
  // firing: trigger held. Returns false when there's nothing to shoot with
  gun(dt, firing) {
    const g = this.game, M = this.model; if (!this.type.gun || !M.gunPivot) return false;
    this.gunWind = clamp(this.gunWind + (firing ? 2.6 : -1.4) * dt, 0, 1); this.gunSpin += this.gunWind * 60 * dt;
    // the turret swings to where the camera looks
    const aim = this.aimAt(); _q.copy(this.quat).invert(); const lp = _b.copy(aim).sub(this.pos).applyQuaternion(_q);
    const yaw = clamp(Math.atan2(lp.x, lp.z), -1.2, 1.2), pit = clamp(-Math.atan2(lp.y - (0.5 - this.comH), Math.hypot(lp.x, lp.z)), -0.3, 1.1);
    M.gunPivot.rotation.set(pit, yaw, 0, 'YXZ'); M.barrels.rotation.z = this.gunSpin;
    this.gunCool = Math.max(0, this.gunCool - dt); // (no banking up shots while the trigger's off)
    if (!firing || this.gunWind < 0.55) { this.gunCool = Math.max(this.gunCool, 0); return true; }
    const ammo = g.save.heliAmmo || 0;
    if (ammo <= 0) { if (!this._dryT || g.t - this._dryT > 2.5) { this._dryT = g.t; g.audio.empty(); g.hud.help('Minigun empty. Buy rounds (120 bullets, $300) at a ~y~Blast Barn~w~.', 3); } return false; }
    for (let n = 0; this.gunCool <= 0 && n < 4; n++) {
      this.gunCool += 1 / 16; g.save.heliAmmo = Math.max(0, (g.save.heliAmmo || 0) - 1);
      const muzzle = _c.set(0, -0.05, 0.95).applyEuler(M.gunPivot.rotation).add(M.gunPivot.position); muzzle.y -= this.comH; muzzle.applyQuaternion(this.quat).add(this.pos);
      const W = g.weapons; const d = aim.clone().sub(muzzle).normalize(); const sp = 0.012; d.x += (Math.random() - 0.5) * sp; d.y += (Math.random() - 0.5) * sp; d.z += (Math.random() - 0.5) * sp; d.normalize();
      const hit = W.raycast(muzzle, d, 0.3, 320, g.player.char, this); const end = hit ? hit.point : muzzle.clone().addScaledVector(d, 320);
      if (hit) W.applyHit(hit, d, 30, true, 55);
      if (Math.random() < 0.55) W.tracer(muzzle.clone(), end, true); W.flash(muzzle, 1.2);
      if ((this._snd = (this._snd || 0) + 1) % 2 === 0) g.audio.gun('rifle', muzzle, 0.75);
      if ((g.save.heliAmmo || 0) <= 0) break;
    }
    if (!this._toldShots || g.t - this._toldShots > 3) { this._toldShots = g.t; g.wanted.crime(6, g.wanted.stars === 0 ? '~r~Shots fired from a helicopter!~w~' : null, { type: 'shots', x: this.pos.x, z: this.pos.z }); }
    g.rig.shake(0.02); return true;
  }
  // the point under the crosshair (ignoring ourselves)
  aimAt() {
    const g = this.game, cam = g.camera; const o = cam.position.clone(); const d = new V3(); cam.getWorldDirection(d);
    const tMin = g.rig.turret ? 0.5 : Math.max(0, _a.copy(this.pos).sub(o).dot(d)) + this.radius + 0.5;
    const hit = g.weapons.raycast(o, d, tMin, 400, g.player.char, this); return hit ? hit.point : o.addScaledVector(d, 400);
  }
  // ---------- visuals ----------
  syncVisual(dt) {
    this.group.position.copy(this.pos); this.group.quaternion.copy(this.quat);
    const M = this.model; if (!M || !M.rotor) return;
    const r = this.rotorRate || 0; this.rotorAng = (this.rotorAng || 0) + r * 38 * dt; this.tailAng = (this.tailAng || 0) + r * 60 * dt;
    M.rotor.rotation.y = this.rotorAng; M.tailRotor.rotation.x = this.tailAng; M.blur.material.opacity = Math.max(0, r - 0.4) * 0.35;
    for (const b of M.rotor.children) if (b.isGroup) b.visible = r < 0.85 || Math.random() < 0.5;
    this.updateLamps(dt);
    // rotor beat + downwash dust
    const g = this.game;
    if (r > 0.2) { this.beatT = (this.beatT || 0) - dt; if (this.beatT <= 0) { this.beatT = 1 / (2 + r * 4.5); g.audio.rotor && g.audio.rotor(this.pos, r); } }
    const gy = g.world.ground(this.pos.x, this.pos.z); const alt = this.pos.y - gy;
    if (r > 0.5 && alt < 14 && Math.random() < dt * 30 * (1 - alt / 14)) { const a = Math.random() * 6.28, rr = 2 + Math.random() * 5; g.effects.smoke.emit(this.pos.x + Math.cos(a) * rr, gy + 0.3, this.pos.z + Math.sin(a) * rr, Math.cos(a) * 7, 0.4, Math.sin(a) * 7, 1.2, 1.4, 3.5, 0.62, 0.58, 0.5, 0.25 * (1 - alt / 14), 1.8); }
  }
  updateLamps() {
    const M = this.model, g = this.game; if (!M || !M.nav) return; const on = !!this.driver || this.rotorRate > 0.05;
    const blink = (g.t * 1.2) % 1 < 0.12; M.nav.L.visible = M.nav.R.visible = on; M.nav.T.visible = on && blink; M.nav.B.visible = on && (g.t * 1.2 + 0.5) % 1 < 0.12;
  }
}
