// Big Steal Car — explosives: rockets (RPG-7, bazooka), grenades (thrown or launched), C-4 charges, and the explosions they make:
// a fireball, a flash that lights up the street, a shock ring, smoke, sparks, flying debris, a scorch mark and a boom.
// Cars get thrown about and totaled, people get knocked flat (teen rating: dizzy stars, no gore), props go flying.
import * as THREE from 'three';
import { PointSystem } from './effects.js';
import * as TX from './textures.js';
import { clamp } from './util.js';

const V3 = THREE.Vector3; const _a = new V3(), _b = new V3(), _c = new V3(), _d = new V3(), _q = new THREE.Quaternion();
const GRAV = 14; // matches the rest of the game's falling things

// r: reach (m). power: damage to a car right at the blast. kill: inside this fraction of r any car is totaled outright. push: how hard things get thrown
export const BLASTS = {
  rpg: { r: 9, power: 1400, kill: 0.5, push: 13, fx: 1 },
  bazooka: { r: 8.5, power: 1300, kill: 0.5, push: 12, fx: 0.95 },
  grenade: { r: 7.5, power: 760, kill: 0, push: 10, fx: 0.75 },
  c4: { r: 14, power: 2400, kill: 0.55, push: 17, fx: 1.4 },
  car: { r: 6, power: 380, kill: 0, push: 8, fx: 0.7 }, // a wreck's fuel tank going up
  missile: { r: 4.5, power: 240, kill: 0, push: 8, fx: 0.62 }, // a car's side-pod missile (the car it hits takes half its health on top)
};

function scorchTex() {
  const [c, x] = TX.cv(256, 256); const g = x.createRadialGradient(128, 128, 8, 128, 128, 126);
  g.addColorStop(0, 'rgba(8,7,6,0.95)'); g.addColorStop(0.45, 'rgba(14,12,10,0.8)'); g.addColorStop(0.8, 'rgba(20,18,16,0.3)'); g.addColorStop(1, 'rgba(0,0,0,0)');
  x.fillStyle = g; x.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 90; i++) { const a = Math.random() * 6.28, r = 30 + Math.random() * 90; x.fillStyle = `rgba(0,0,0,${0.15 + Math.random() * 0.25})`; x.beginPath(); x.ellipse(128 + Math.cos(a) * r, 128 + Math.sin(a) * r, 3 + Math.random() * 10, 1.5 + Math.random() * 4, a, 0, 6.28); x.fill(); }
  return TX.tex(c, { repeat: false });
}
function ringTex() {
  const [c, x] = TX.cv(256, 256); const g = x.createRadialGradient(128, 128, 60, 128, 128, 127);
  g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(0.7, 'rgba(255,240,220,0.15)'); g.addColorStop(0.9, 'rgba(255,230,200,0.9)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = g; x.fillRect(0, 0, 256, 256); return TX.tex(c, { repeat: false });
}

export class Explosives {
  constructor(game) {
    this.g = game; const sc = game.scene; this.shots = []; this.booms = []; this.burning = []; this.engineFires = []; this.timers = []; this.t = 0;
    // fire: puffs drawn additively so they glow
    this.fire = new PointSystem(sc, 700, TX.smokePuff(), THREE.AdditiveBlending);
    // the fireball body: solid puffs (normal blending) so it reads as a real ball of flame even against a bright sky
    this.ball = new PointSystem(sc, 400, TX.smokePuff(), THREE.NormalBlending);
    // models
    const olive = new THREE.MeshStandardMaterial({ color: 0x4b5320, roughness: 0.6, metalness: 0.2 }), dark = new THREE.MeshStandardMaterial({ color: 0x1d1f22, roughness: 0.5, metalness: 0.6 });
    const tan = new THREE.MeshStandardMaterial({ color: 0xc8b07a, roughness: 0.85 }), steel = new THREE.MeshStandardMaterial({ color: 0x8a8f96, roughness: 0.35, metalness: 0.8 });
    const rocket = new THREE.Group();
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.42, 10).rotateX(Math.PI / 2), dark); body.position.z = -0.1; rocket.add(body);
    const head = new THREE.Mesh(new THREE.CylinderGeometry(0.0, 0.07, 0.3, 12).rotateX(Math.PI / 2), olive); head.position.z = 0.24; rocket.add(head);
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.07, 12, 8), olive); bulb.position.z = 0.08; rocket.add(bulb);
    for (let i = 0; i < 4; i++) { const f = new THREE.Mesh(new THREE.BoxGeometry(0.004, 0.09, 0.12), dark); f.position.z = -0.28; f.rotation.z = i * Math.PI / 2; f.position.x = Math.sin(i * Math.PI / 2) * 0.05; f.position.y = Math.cos(i * Math.PI / 2) * 0.05; rocket.add(f); }
    this.rocketModel = rocket;
    const gren = new THREE.Group(); const gb = new THREE.Mesh(new THREE.SphereGeometry(0.055, 10, 8), olive); gb.scale.y = 1.25; gren.add(gb);
    const sp = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.08, 0.02), steel); sp.position.set(0.04, 0.03, 0); gren.add(sp); this.grenadeModel = gren;
    const c4 = new THREE.Group(); const blk = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.06, 0.12), tan); c4.add(blk);
    const box = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.03, 0.05), dark); box.position.y = 0.045; c4.add(box);
    const led = new THREE.Mesh(new THREE.SphereGeometry(0.012, 6, 4), new THREE.MeshBasicMaterial({ color: new THREE.Color(6, 0.2, 0.1) })); led.position.set(0.02, 0.065, 0); led.name = 'led'; c4.add(led);
    this.c4Model = c4;
    for (const m of [rocket, gren, c4]) m.traverse((o) => { if (o.isMesh) o.castShadow = true; });
    // flash lights: a fixed pool, always in the scene so the shaders never recompile
    this.lights = [0, 1].map(() => { const l = new THREE.PointLight(0xffa040, 0, 60, 1.6); sc.add(l); return { l, t: 9 }; }); this.li = 0;
    // shock rings + scorch marks
    const ringMat = new THREE.MeshBasicMaterial({ map: ringTex(), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, color: new THREE.Color(1.4, 1.1, 0.8) });
    this.rings = Array.from({ length: 4 }, () => { const m = new THREE.Mesh(new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2), ringMat.clone()); m.visible = false; m.frustumCulled = false; sc.add(m); return { m, t: 9 }; }); this.ri = 0;
    const sMat = new THREE.MeshBasicMaterial({ map: scorchTex(), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
    this.scorches = Array.from({ length: 16 }, () => { const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), sMat.clone()); m.visible = false; m.renderOrder = 1; sc.add(m); return { m, t: 999 }; }); this.si = 0;
    // a big bright core sprite per explosion
    const dot = TX.softDot(); this.cores = Array.from({ length: 4 }, () => { const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: dot, color: new THREE.Color(6, 4.2, 2.2), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false })); s.visible = false; sc.add(s); return { s, t: 9 }; }); this.ci = 0;
    // throw-arc preview
    const ag = new THREE.BufferGeometry(); this.arcPos = new Float32Array(48 * 3); ag.setAttribute('position', new THREE.BufferAttribute(this.arcPos, 3));
    this.arc = new THREE.Points(ag, new THREE.PointsMaterial({ map: dot, color: new THREE.Color(2.2, 1.9, 1.0), size: 0.22, sizeAttenuation: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false })); this.arc.frustumCulled = false; this.arc.visible = false; sc.add(this.arc);
  }
  get charges() { return this.shots.filter((s) => s.kind === 'c4' && s.byPlayer); }
  clear() { for (const s of this.shots) this.g.scene.remove(s.mesh); this.shots.length = 0; for (const b of this.burning) b.car.fireT = 0; this.burning.length = 0; this.timers.length = 0; }
  later(t, fn) { this.timers.push({ t, fn }); }

  // ---------- launching ----------
  fireRocket(from, dir, spec, blast, byPlayer, ignore) {
    const mesh = this.rocketModel.clone(); this.g.scene.add(mesh);
    const s = { kind: 'rocket', p: from.clone(), v: dir.clone().multiplyScalar(spec.speed), spec, blast, byPlayer, ignore, mesh, t: 0, dist: 0, trail: 0, whoosh: 0 };
    this.shots.push(s); this.orient(s); return s;
  }
  // grenades and C-4: a lobbed object with real bounces (or, for C-4, sticking to whatever it touches)
  lob(kind, from, vel, byPlayer, fuse = 2.5) {
    const mesh = (kind === 'c4' ? this.c4Model : this.grenadeModel).clone(); this.g.scene.add(mesh);
    const s = { kind, p: from.clone(), v: vel.clone(), byPlayer, mesh, t: 0, fuse, spin: new V3(Math.random() * 12 - 6, Math.random() * 12 - 6, Math.random() * 12 - 6), rest: false, stuck: null, beep: 0 };
    this.shots.push(s); return s;
  }
  detonate() {
    const list = this.charges; if (!list.length) return false; this.g.audio.detonator();
    list.forEach((s, i) => this.later(0.08 + i * 0.07, () => { if (this.shots.includes(s)) this.boomShot(s); }));
    return true;
  }
  orient(s) { const v = s.v; const l = v.length(); if (l < 1e-4) return; s.mesh.position.copy(s.p); s.mesh.quaternion.setFromUnitVectors(_a.set(0, 0, 1), _b.copy(v).divideScalar(l)); }

  // predicted path of a throw, for the aiming arc
  showArc(from, vel, on) {
    this.arc.visible = on; if (!on) return; const W = this.g.world; const p = _a.copy(from), v = _b.copy(vel); let n = 0;
    for (; n < 48; n++) {
      this.arcPos[n * 3] = p.x; this.arcPos[n * 3 + 1] = p.y; this.arcPos[n * 3 + 2] = p.z;
      const h = 0.045; const nx = p.x + v.x * h, ny = p.y + v.y * h, nz = p.z + v.z * h; v.y -= GRAV * h;
      if (ny < W.ground(nx, nz) || W.raycast(p.x, p.y, p.z, nx, ny, nz) < 1) { n++; break; }
      p.set(nx, ny, nz);
    }
    for (let i = n; i < 48; i++) { this.arcPos[i * 3] = p.x; this.arcPos[i * 3 + 1] = p.y; this.arcPos[i * 3 + 2] = p.z; }
    this.arc.geometry.attributes.position.needsUpdate = true; this.arc.geometry.setDrawRange(0, n);
  }

  // ---------- per frame ----------
  update(dt) {
    const g = this.g; this.t += dt;
    for (let i = this.timers.length - 1; i >= 0; i--) { const t = this.timers[i]; t.t -= dt; if (t.t <= 0) { this.timers.splice(i, 1); t.fn(); } }
    for (const s of [...this.shots]) { s.t += dt; if (s.kind === 'rocket') this.stepRocket(s, dt); else this.stepLob(s, dt); }
    this.updateFx(dt);
  }
  stepRocket(s, dt) {
    const g = this.g, sp = s.spec, fx = g.effects; let speed = s.v.length();
    if (speed < sp.vmax) { const ns = Math.min(sp.vmax, speed + sp.acc * dt); s.v.multiplyScalar(ns / speed); speed = ns; }
    s.v.y -= sp.grav * dt;
    const step = speed * dt; const dir = _c.copy(s.v).divideScalar(speed);
    const hit = g.weapons.raycast(s.p, dir, 0, step + 0.15, s.ignore);
    if (hit) { s.p.copy(hit.point).addScaledVector(dir, -0.2); this.boomShot(s, hit); return; }
    const prev = _d.copy(s.p); s.p.addScaledVector(s.v, dt); s.dist += step;
    // smoke trail: a few puffs spaced along the step
    for (let k = 0; k < 3; k++) { const f = k / 3; const x = prev.x + (s.p.x - prev.x) * f, y = prev.y + (s.p.y - prev.y) * f, z = prev.z + (s.p.z - prev.z) * f; fx.smoke.emit(x, y, z, (Math.random() - 0.5) * 0.4, 0.25, (Math.random() - 0.5) * 0.4, 1.4 + Math.random() * 0.8, 0.28, 1.6, 0.86, 0.85, 0.83, 0.42, 1.6); }
    this.fire.emit(s.p.x - dir.x * 0.35, s.p.y - dir.y * 0.35, s.p.z - dir.z * 0.35, -dir.x * 3, -dir.y * 3, -dir.z * 3, 0.07, 0.5, 0.2, 4, 2.4, 0.9, 0.9, 2);
    if ((s.whoosh -= dt) <= 0) { s.whoosh = 0.18; g.audio.rocketWhoosh(s.p); }
    this.orient(s);
    if (s.dist > sp.range) this.boomShot(s); // self-destructs at the end of its run
  }
  stepLob(s, dt) {
    const g = this.g, W = g.world;
    if (s.kind === 'c4') { if ((s.beep -= dt) <= 0) { s.beep = 1.1; const led = s.mesh.getObjectByName('led'); if (led) { led.visible = true; this.later(0.12, () => { led.visible = false; }); } if (s.stuck) g.audio.c4Beep(s.p); } }
    if (s.kind === 'grenade' && s.t >= s.fuse) { this.boomShot(s); return; }
    if (s.stuck) { // riding on a car, or stuck to the street / a wall
      const st = s.stuck; if (st.car) { if (!g.cars.includes(st.car)) { s.stuck = null; s.rest = false; s.v.set(0, 0, 0); } else { s.p.copy(st.local).applyQuaternion(st.car.quat).add(st.car.pos); s.mesh.quaternion.copy(st.car.quat).multiply(st.q); } }
      s.mesh.position.copy(s.p); return;
    }
    if (s.rest) { s.mesh.position.copy(s.p); return; }
    const n = Math.max(1, Math.ceil(s.v.length() * dt / 0.2)), h = dt / n;
    for (let i = 0; i < n && !s.stuck; i++) {
      s.v.y -= GRAV * h; const nx = s.p.x + s.v.x * h, ny = s.p.y + s.v.y * h, nz = s.p.z + s.v.z * h;
      // cars: bounce off (or stick to) the body
      let hitCar = null;
      for (const car of g.cars) {
        const dx = nx - car.pos.x, dz = nz - car.pos.z; if (dx * dx + dz * dz > (car.radius + 0.5) ** 2) continue;
        _q.copy(car.quat).invert(); const l = _a.set(nx - car.pos.x, ny - car.pos.y, nz - car.pos.z).applyQuaternion(_q);
        const ox = car.ex + 0.05 - Math.abs(l.x), oy = car.ey + 0.05 - Math.abs(l.y - car.cy), oz = car.ez + 0.05 - Math.abs(l.z); if (ox < 0 || oy < 0 || oz < 0) continue;
        hitCar = car;
        if (s.kind === 'c4') { // clamp onto the surface, ride along
          if (ox <= oy && ox <= oz) l.x = Math.sign(l.x) * (car.ex + 0.03); else if (oy <= oz) l.y = car.cy + Math.sign(l.y - car.cy) * (car.ey + 0.03); else l.z = Math.sign(l.z) * (car.ez + 0.03);
          s.stuck = { car, local: l.clone(), q: new THREE.Quaternion() }; s.p.copy(l).applyQuaternion(car.quat).add(car.pos); g.audio.stick(); break;
        }
        // reflect in the car's frame, relative to its motion
        const rv = _b.copy(s.v).sub(car.vel).applyQuaternion(_q);
        if (ox <= oy && ox <= oz) { rv.x = Math.abs(rv.x) * Math.sign(l.x) * 0.4; l.x = Math.sign(l.x) * (car.ex + 0.06); } else if (oy <= oz) { rv.y = Math.abs(rv.y) * Math.sign(l.y - car.cy) * 0.4; l.y = car.cy + Math.sign(l.y - car.cy) * (car.ey + 0.06); } else { rv.z = Math.abs(rv.z) * Math.sign(l.z) * 0.4; l.z = Math.sign(l.z) * (car.ez + 0.06); }
        rv.multiplyScalar(0.75); s.v.copy(rv.applyQuaternion(car.quat)).add(car.vel); s.p.copy(l.applyQuaternion(car.quat)).add(car.pos); g.audio.clink(s.p); break;
      }
      if (hitCar) continue;
      // walls
      const f = W.raycast(s.p.x, s.p.y, s.p.z, nx, ny, nz);
      if (f < 1) {
        if (s.kind === 'c4') { s.p.set(s.p.x + (nx - s.p.x) * f * 0.92, s.p.y + (ny - s.p.y) * f * 0.92, s.p.z + (nz - s.p.z) * f * 0.92); s.stuck = { wall: true }; g.audio.stick(); break; }
        const bx = W.raycast(s.p.x, s.p.y, s.p.z, nx, s.p.y, s.p.z) < 1, bz = W.raycast(s.p.x, s.p.y, s.p.z, s.p.x, s.p.y, nz) < 1;
        if (bx || !bz) s.v.x *= -0.45; if (bz) s.v.z *= -0.45; s.v.y *= 0.7; if (s.v.length() > 1.5) g.audio.clink(s.p); continue;
      }
      // the ground
      const gy = W.ground(nx, nz) + (s.kind === 'c4' ? 0.03 : 0.065);
      if (ny < gy) {
        if (s.kind === 'c4') { s.p.set(nx, gy, nz); s.stuck = { ground: true }; s.mesh.rotation.set(0, Math.random() * 6, 0); g.audio.stick(); break; }
        s.p.set(nx, gy, nz); if (Math.abs(s.v.y) > 2) g.audio.clink(s.p);
        s.v.y = Math.abs(s.v.y) * 0.36; s.v.x *= 0.62; s.v.z *= 0.62; s.spin.multiplyScalar(0.6);
        if (s.v.y < 0.7 && Math.hypot(s.v.x, s.v.z) < 0.4) { s.rest = true; s.v.set(0, 0, 0); }
        continue;
      }
      s.p.set(nx, ny, nz);
    }
    s.mesh.position.copy(s.p);
    if (!s.stuck && !s.rest) { s.mesh.rotation.x += s.spin.x * dt; s.mesh.rotation.y += s.spin.y * dt; s.mesh.rotation.z += s.spin.z * dt; }
  }
  boomShot(s, hit) {
    const i = this.shots.indexOf(s); if (i >= 0) this.shots.splice(i, 1); this.g.scene.remove(s.mesh);
    const kind = s.kind === 'rocket' ? s.blast : s.kind;
    this.explode(s.p.clone(), kind, { by: s.byPlayer ? 'player' : null, car: (hit && hit.car) || (s.stuck && s.stuck.car) || null });
  }

  // ---------- the explosion ----------
  explode(p, kind, o = {}) {
    const g = this.g, B = BLASTS[kind] || BLASTS.grenade, r = B.r, byPlayer = o.by === 'player';
    this.boomFx(p, B.fx, r); g.audio.explosion(p, B.fx);
    const dc = g.camera.position.distanceTo(p); g.rig.shake(clamp(r * 1.4 / (dc + 3), 0, 1.15));
    let civHit = 0, copHit = 0, civ = null;
    // cars: dented, thrown, totaled
    for (const car of [...g.cars]) {
      if (car === o.src) continue;
      _q.copy(car.quat).invert(); const l = _a.subVectors(p, car.pos).applyQuaternion(_q);
      const cx = clamp(l.x, -car.ex, car.ex), cy = clamp(l.y, car.cy - car.ey, car.cy + car.ey), cz = clamp(l.z, -car.ez, car.ez);
      const d = Math.hypot(l.x - cx, l.y - cy, l.z - cz); if (d > r) continue;
      const f = 1 - d / r, wasDead = car.dead, total = o.car === car || (B.kill > 0 && d < r * B.kill);
      const dir = _b.subVectors(car.pos, p); dir.y = 0; const dl = dir.length(); if (dl > 0.01) dir.multiplyScalar(1 / dl); else dir.set(Math.random() - 0.5, 0, Math.random() - 0.5).normalize();
      const near = _c.set(cx, cy, cz).applyQuaternion(car.quat).add(car.pos);
      car.dent(near, dir, total ? car.health + 80 : B.power * f * f, 1.7, total);
      // a few more creases around the side that took it
      const ldir = _d.copy(dir).applyQuaternion(_q);
      for (let k = 0; k < (total ? 4 : 2); k++) car.soft.dent(cx + (Math.random() - 0.5) * car.ex, cy + car.comH + (Math.random() - 0.3) * car.ey, cz + (Math.random() - 0.5) * car.ez * 1.2, ldir.x, -0.3 - Math.random() * 0.4, ldir.z, 0.04 + f * 0.04);
      const push = B.push * (0.25 + f * 0.75) * Math.min(1.25, 1500 * car.invMass);
      car.vel.addScaledVector(dir, push * 0.75); car.vel.y += push * 0.7;
      car.angVel.x += (Math.random() - 0.5) * push * 0.4; car.angVel.z += (Math.random() - 0.5) * push * 0.4; car.angVel.y += (Math.random() - 0.5) * push * 0.25; car.wake();
      if (car.ai && car.ai.cruise) car.ai.panicT = 12;
      if (car.dead && !wasDead) {
        this.burn(car);
        if (car.driverChar && car !== g.playerCar) { const ch = this.eject(car); if (ch && byPlayer) civHit++; }
        if (kind !== 'car' && !car.blown) { car.blown = true; const at = car; this.later(0.3 + Math.random() * 0.5, () => { if (g.cars.includes(at)) this.explode(at.pos.clone().add(new V3(0, 0.4, 0)), 'car', { by: o.by, src: at }); }); }
      }
      if (car === g.playerCar) g.player.hurt(f * (car.dead ? 40 : 18), 'explosion');
      else if (byPlayer) {
        if (car.role === 'police') g.wanted.crime(total ? 50 : 22, 'You blew up a ~b~police car~w~!', { direct: true, type: 'copcar', victim: car, x: car.pos.x, z: car.pos.z });
        else if (car.driver === 'ai' || car.driverChar) civHit++;
      }
    }
    // people: knocked flat, out cold if close
    const R2 = r * 1.25; const fxv = new V3();
    for (const ch of [...g.peds.list, ...g.peds.cops]) {
      if (ch.slot == null || !ch.visible) continue; const dx = ch.pos.x - p.x, dz = ch.pos.z - p.z, dy = ch.pos.y + 1 - p.y; const d = Math.hypot(dx, dy, dz); if (d > R2) continue;
      if (d > 2.5 && g.world.raycast(p.x, p.y + 0.3, p.z, ch.pos.x, ch.pos.y + 1.2, ch.pos.z) < 1) continue; // behind a wall
      const f = 1 - d / R2, dl = Math.hypot(dx, dz) || 1;
      ch.health = (ch.health ?? (ch.cop ? 90 : 60)) - 170 * f;
      if (ch.health <= 0) ch.koT = 7.5;
      if (f > 0.12 || ch.health <= 0) ch.knock(fxv.set(dx / dl * (2.5 + 9 * f), 2.5 + 6.5 * f, dz / dl * (2.5 + 9 * f)), 1.3);
      else if (ch.brain && !ch.naughty && ch.brain.mode !== 'surrender') { ch.panic = 6; ch.brain.flee = [dx, dz]; }
      if (byPlayer) { if (ch.cop) copHit++; else if (ch.naughty) g.peds.provoked && g.peds.provoked(ch, false); else { civHit++; civ = ch; } }
      if (byPlayer && (ch.cop || !ch.naughty)) g.stats.knocked += ch.health <= 0 ? 1 : 0;
      if (!ch.cop && !ch.naughty && f > 0.12 && g.medic && g.medic.onDuty) g.medic.report(ch, 'Caught in an explosion'); // (an EMS shift's next call)
    }
    // the player, if they're standing too close to their own handiwork
    if (!g.playerCar && g.state === 'play') {
      const ch = g.player.char; const dx = ch.pos.x - p.x, dz = ch.pos.z - p.z, dy = ch.pos.y + 1 - p.y; const d = Math.hypot(dx, dy, dz);
      if (d < R2 && (d < 2.5 || g.world.raycast(p.x, p.y + 0.3, p.z, ch.pos.x, ch.pos.y + 1.2, ch.pos.z) >= 1)) {
        const f = 1 - d / R2, dl = Math.hypot(dx, dz) || 1; g.player.hurt(f * 90, 'explosion');
        if (f > 0.2 && ch.state === 'walk') ch.knock(fxv.set(dx / dl * (2 + 7 * f), 2.5 + 5 * f, dz / dl * (2 + 7 * f)), 1);
      }
    }
    // props: lamp posts, hydrants, bins…
    const list = this._pl || (this._pl = []); g.world.query(p.x - r, p.z - r, p.x + r, p.z + r, list);
    for (const c of list) { if (c.k !== 1 || !c.prop || c.dead) continue; const dx = c.x - p.x, dz = c.z - p.z; const d = Math.hypot(dx, dz); if (d > r) continue; const f = 1 - d / r, dl = d || 1; g.props.hit(c.prop, dx / dl * (8 + 16 * f), dz / dl * (8 + 16 * f), 10 + 20 * f, 400); }
    // everyone nearby panics; traffic floors it
    for (const h of g.peds.list) if (h.state === 'walk' && !h.naughty && h.brain && h.brain.mode !== 'surrender' && h.brain.mode !== 'call' && Math.hypot(h.pos.x - p.x, h.pos.z - p.z) < 75) { h.panic = 6 + Math.random() * 3; h.brain.flee = [h.pos.x - p.x, h.pos.z - p.z]; }
    for (const c of g.cars) if (c.ai && c.ai.cruise && Math.hypot(c.pos.x - p.x, c.pos.z - p.z) < 60) c.ai.panicT = 10;
    if (g.world.onBlast) g.world.onBlast(p, r, B); // (buildings can take damage too)
    // the law: blowing up a civilian gets the cops called (unless you're on duty as police or a medic)
    if (byPlayer) {
      if (copHit) g.wanted.crime(45, 'You blew up a ~b~cop~w~! Expect company.', { direct: true, type: 'assault', victim: g.peds.cops.find((c) => c.health <= 0) || null, x: p.x, z: p.z });
      if (civHit) g.wanted.crime(Math.min(60, 25 + civHit * 8), '~r~You blew up civilians!~w~ They\'re calling the cops.', { type: 'explosive', x: p.x, z: p.z, victim: civ });
      else g.wanted.crime(10, null, { type: 'explosion', x: p.x, z: p.z });
    }
  }
  // a wreck's driver gets thrown out, dazed, then runs off
  eject(car) {
    const g = this.g; const ch = car.driverChar; if (!ch) return null; car.driverChar = null; car.driver = null;
    ch.state = 'walk'; ch.scale = 1; ch.pos.copy(car.pos).addScaledVector(car.left, car.ex + 0.9); ch.pos.y = g.world.ground(ch.pos.x, ch.pos.z) + 0.3;
    if (car.role === 'police') { ch.cop = true; ch.car = null; ch.brain = { mode: 'chase', speed: 4.9 }; g.peds.cops.push(ch); } else g.peds.adopt(ch, 6);
    ch.koT = 6; ch.knock(new V3(car.left.x * 4, 4, car.left.z * 4), 1.2); return ch;
  }
  // a crash-wrecked (or beaten-up) engine catches fire: smoke, then flames out of the hood, then it blows
  ignite(car, fuse) {
    const g = this.g; if (car.isHeli || car.burnt || car.engineFire > 0 || !g.cars.includes(car)) return;
    car.engineFire = fuse; car.fireAge = 0; this.engineFires.push(car);
    if (car.ai && car.driver === 'ai' && car !== g.playerCar && !car.ai.busted) { car.ai.pullOver = true; car.ai.pullT = 0; } // pull over and get out
  }
  // whoever is driving a burning car gets out and runs for it
  bail(car) {
    const g = this.g; const ch = car.driverChar; if (!ch) { if (car.driver === 'ai') car.driver = null; return; }
    car.driverChar = null; car.driver = null;
    ch.pos.copy(car.pos).addScaledVector(car.left, car.ex + 0.8);
    if (car.role === 'police') { ch.state = 'walk'; ch.visible = true; ch.scale = 1; ch.pos.y = g.world.ground(ch.pos.x, ch.pos.z); ch.cop = true; ch.car = null; ch.brain = { mode: 'chase', speed: 4.9 }; g.peds.cops.push(ch); }
    else { g.peds.adopt(ch, 8); ch.brain.flee = [ch.pos.x - car.pos.x, ch.pos.z - car.pos.z]; }
  }
  blowEngine(car, by) {
    const g = this.g; const at = car.pos.clone(); at.y += 0.4;
    if (car.driverChar && car !== g.playerCar) this.eject(car);
    car.blown = true; this.burn(car);
    if (!car.dead) { car.health = 0; car.dead = true; g.onWrecked(car); }
    // the blast comes out of the engine bay: crumple the front, throw the car
    const t = car.type; const hood = _b.set(0, t.prof.hoodH - car.comH, t.L * 0.32).applyQuaternion(car.quat).add(car.pos);
    car.dent(hood, _c.set(0, 1, 0).applyQuaternion(car.quat), 260, 1.6); // (the hood buckles upward)
    car.vel.y += 4.5; car.angVel.x += (Math.random() - 0.5) * 2.5; car.angVel.z += (Math.random() - 0.5) * 2.5; car.wake();
    if (car === g.playerCar) g.player.hurt(70, 'explosion');
    this.explode(at, 'car', { src: car, by });
  }
  // totaled by a blast: scorched paint and a fire that burns for a while
  burn(car) {
    if (!car.burnt) { car.burnt = true; car.model.repaint(0x17140f); }
    car.fireT = 14 + Math.random() * 6; if (!this.burning.some((b) => b.car === car)) this.burning.push({ car, t: 0 });
  }

  // ---------- visuals ----------
  boomFx(p, k, r) {
    const g = this.g, fx = g.effects, W = g.world, gy = W.ground(p.x, p.z); const onGround = p.y - gy < 3.5;
    // hot white core, then a rolling orange ball of flame (solid), with glowing licks on top
    for (let i = 0; i < 14 * k; i++) { const a = Math.random() * 6.28, u = Math.random(); this.fire.emit(p.x, p.y + 0.5, p.z, Math.cos(a) * u * 7 * k, (Math.random() * 4 + 1) * k, Math.sin(a) * u * 7 * k, 0.2 + Math.random() * 0.15, 2.6 * k, 3.5 * k, 5, 4, 2.6, 1, 4); }
    for (let i = 0; i < 34 * k; i++) {
      const a = Math.random() * 6.28, e = Math.random() * 1.25, sp = (2.5 + Math.random() * 6) * k; const hot = Math.random();
      this.ball.emit(p.x, p.y + 0.5, p.z, Math.cos(a) * Math.cos(e) * sp, Math.sin(e) * sp + 2.5, Math.sin(a) * Math.cos(e) * sp, 0.5 + Math.random() * 0.45, 2.4 * k, 3.6 * k, 2.3 + hot * 0.9, 0.62 + hot * 0.75, 0.1 + hot * 0.15, 0.95, 2.4);
    }
    for (let i = 0; i < 26 * k; i++) {
      const a = Math.random() * 6.28, e = Math.random() * 1.2, sp = (4 + Math.random() * 8) * k;
      this.fire.emit(p.x, p.y + 0.4, p.z, Math.cos(a) * Math.cos(e) * sp, Math.sin(e) * sp * 0.9 + 2, Math.sin(a) * Math.cos(e) * sp, 0.45 + Math.random() * 0.5, 1.6 * k, 3.4 * k, 3.2, 1.25 + Math.random() * 0.4, 0.3, 0.8, 2.6);
    }
    // smoke: a thick black cloud that swallows the fireball, then a column that keeps rising for a while
    for (let i = 0; i < 34 * k; i++) { const a = Math.random() * 6.28, u = Math.random(); const sh = 0.06 + Math.random() * 0.1; fx.smoke.emit(p.x + Math.cos(a) * u * r * 0.22, p.y + 0.8 + Math.random() * 1.5, p.z + Math.sin(a) * u * r * 0.22, Math.cos(a) * u * 3.5 * k, 2 + Math.random() * 3.5, Math.sin(a) * u * 3.5 * k, 4 + Math.random() * 4, 2.8 * k, 7.5 * k, sh, sh * 0.96, sh * 0.92, 0.95, 0.75); }
    // dust kicked out along the ground
    if (onGround) for (let i = 0; i < 18 * k; i++) { const a = (i / (18 * k)) * 6.28 + Math.random() * 0.3; fx.smoke.emit(p.x, gy + 0.3, p.z, Math.cos(a) * (8 + Math.random() * 5) * k, 0.4, Math.sin(a) * (8 + Math.random() * 5) * k, 1.4 + Math.random(), 1.2 * k, 3.5 * k, 0.55, 0.5, 0.44, 0.4, 2.2); }
    fx.sparksAt(p, Math.round(40 * k), null, 15 * k, 1.5); fx.debris(p, Math.round(14 * k), 0x2b2b2b, null, 10 * k);
    this.booms.push({ p: p.clone(), t: 0, k, r, smoke: 1.6 * k, onGround, gy });
    // flash light
    const L = this.lights[this.li]; this.li = (this.li + 1) % this.lights.length; L.l.position.set(p.x, p.y + 1.5, p.z); L.t = 0; L.k = k;
    const C = this.cores[this.ci]; this.ci = (this.ci + 1) % this.cores.length; C.s.position.set(p.x, p.y + 0.6, p.z); C.t = 0; C.k = k; C.s.visible = true;
    if (onGround) {
      const R = this.rings[this.ri]; this.ri = (this.ri + 1) % this.rings.length; R.m.position.set(p.x, gy + 0.2, p.z); R.t = 0; R.r = r; R.m.visible = true;
      const S = this.scorches[this.si]; this.si = (this.si + 1) % this.scorches.length; S.m.position.set(p.x, gy + 0.03, p.z); S.m.rotation.y = Math.random() * 6.28; S.m.scale.setScalar(r * (0.75 + Math.random() * 0.2)); S.m.material.opacity = 0.9; S.t = 0; S.m.visible = true;
    }
  }
  updateFx(dt) {
    const g = this.g, fx = g.effects; this.fire.update(dt); this.ball.update(dt);
    for (const L of this.lights) { if (L.t > 2) { L.l.intensity = 0; continue; } L.t += dt; L.l.intensity = 900 * L.k * Math.exp(-L.t * 5) * (0.85 + Math.random() * 0.3); }
    for (const C of this.cores) { if (!C.s.visible) continue; C.t += dt; const u = C.t / 0.32; if (u >= 1) { C.s.visible = false; continue; } C.s.scale.setScalar((3 + u * 6) * C.k); C.s.material.opacity = 1 - u; }
    for (const R of this.rings) { if (!R.m.visible) continue; R.t += dt; const u = R.t / 0.5; if (u >= 1) { R.m.visible = false; continue; } R.m.scale.setScalar(0.5 + u * R.r * 1.4); R.m.material.opacity = (1 - u) * 0.85; }
    for (const S of this.scorches) { if (!S.m.visible) continue; S.t += dt; if (S.t > 70) { S.m.material.opacity = Math.max(0, 0.9 - (S.t - 70) / 20); if (S.m.material.opacity <= 0) S.m.visible = false; } }
    // a smoke column keeps climbing for a few seconds after each blast
    for (let i = this.booms.length - 1; i >= 0; i--) {
      const b = this.booms[i]; b.t += dt; if (b.t > b.smoke) { this.booms.splice(i, 1); continue; }
      if (Math.random() < dt * 26) { const sh = 0.07 + Math.random() * 0.09; fx.smoke.emit(b.p.x + (Math.random() - 0.5) * 2, b.p.y + 1.5 + b.t * 2, b.p.z + (Math.random() - 0.5) * 2, (Math.random() - 0.5), 3 + Math.random() * 2, (Math.random() - 0.5), 5 + Math.random() * 4, 2.4 * b.k, 7 * b.k, sh, sh, sh, 0.85, 0.55); }
      if (b.t < 0.6 && Math.random() < dt * 30) this.fire.emit(b.p.x + (Math.random() - 0.5) * 2, b.p.y + 1 + b.t * 4, b.p.z + (Math.random() - 0.5) * 2, 0, 3, 0, 0.5, 2 * b.k, 3 * b.k, 3, 1.1, 0.25, 0.7, 1.5);
    }
    // engine fires: grow from smoke to flames, then the car goes up
    for (let i = this.engineFires.length - 1; i >= 0; i--) {
      const car = this.engineFires[i];
      const sunk = car.pos.y < -0.6 && g.world.ground(car.pos.x, car.pos.z) < -1;
      if (!g.cars.includes(car) || !(car.engineFire > 0) || car.burnt || sunk) { car.engineFire = 0; this.engineFires.splice(i, 1); continue; }
      car.fireAge += dt; const f = Math.min(1, car.fireAge / car.engineFire), k = 0.3 + f * 0.9, t = car.type;
      const at = _a.set((Math.random() - 0.5) * t.W * 0.55, t.prof.hoodH - car.comH + 0.08, t.L * (0.26 + Math.random() * 0.16)).applyQuaternion(car.quat).add(car.pos);
      const vx = car.vel.x * 0.6, vz = car.vel.z * 0.6;
      if (Math.random() < dt * 40 * (0.3 + f)) this.fire.emit(at.x, at.y + 0.1, at.z, vx + (Math.random() - 0.5) * 0.6, 1.6 + Math.random() * 1.6 * k, vz + (Math.random() - 0.5) * 0.6, 0.3 + Math.random() * 0.35, 0.6 + f * 0.6, 1.1 + f * 0.9, 3, 1.15, 0.25, 0.75, 1.2);
      if (f > 0.2 && Math.random() < dt * 22 * f) { const hot = Math.random(); this.ball.emit(at.x, at.y, at.z, vx + (Math.random() - 0.5) * 0.6, 1.4 + Math.random() * 1.2, vz + (Math.random() - 0.5) * 0.6, 0.35 + Math.random() * 0.25, 0.6, 1.0, 2.4 + hot, 0.8 + hot * 0.8, 0.15, 0.8, 1.2); }
      if (Math.random() < dt * (14 + 16 * f)) { const sh = 0.2 - f * 0.14 + Math.random() * 0.05; fx.smoke.emit(at.x, at.y + 0.6, at.z, vx * 0.5 + (Math.random() - 0.5) * 0.6, 2.4, vz * 0.5 + (Math.random() - 0.5) * 0.6, 3 + Math.random() * 2.5, 0.9, 3.8 + f * 2, sh, sh, sh, 0.62 + f * 0.3, 0.7); }
      if (Math.random() < dt * 4) g.audio.fire(at, k);
      if (car.driverChar && car !== g.playerCar && car.speed < 5) this.bail(car);
      else if (car.driver === 'ai' && !car.driverChar && car.speed < 5) car.driver = null;
      if (car === g.playerCar) g.hud.help(car.personal && car.dead ? `~r~Your engine is on fire!~w~ Repair it ${g.touch ? '(tap ~y~REPAIR~w~' : '(~y~[R]~w~'}, ~g~$200~w~) or get out before it blows!` : `~r~Your engine is on fire!~w~ Get out ${g.touch ? '(tap ~y~EXIT~w~)' : '(~y~[F]~w~)'} before it blows!`, 0.3);
      if (car.fireAge >= car.engineFire) { car.engineFire = 0; this.engineFires.splice(i, 1); this.blowEngine(car); }
    }
    // burning wrecks
    for (let i = this.burning.length - 1; i >= 0; i--) {
      const b = this.burning[i], car = b.car; b.t += dt;
      if (!g.cars.includes(car) || !(car.fireT > 0)) { this.burning.splice(i, 1); continue; }
      car.fireT -= dt; const k = Math.min(1, car.fireT / 4);
      const t = car.type, at = _a.set((Math.random() - 0.5) * t.W * 0.6, t.prof.hoodH - car.comH + 0.15, t.L * (Math.random() < 0.65 ? 0.3 : -0.1)).applyQuaternion(car.quat).add(car.pos);
      if (Math.random() < dt * 30 * k) { const hot = Math.random(); this.ball.emit(at.x, at.y, at.z, (Math.random() - 0.5) * 0.8, 1.8 + Math.random() * 1.5, (Math.random() - 0.5) * 0.8, 0.4 + Math.random() * 0.3, 0.9, 1.3, 2.4 + hot, 0.8 + hot * 0.8, 0.15, 0.85, 1.2); }
      if (Math.random() < dt * 30 * k) this.fire.emit(at.x, at.y + 0.2, at.z, (Math.random() - 0.5) * 0.8, 2.2 + Math.random() * 1.5, (Math.random() - 0.5) * 0.8, 0.35 + Math.random() * 0.3, 0.8, 1.2, 3, 1.15, 0.25, 0.7, 1.2);
      if (Math.random() < dt * 12) { const sh = 0.06 + Math.random() * 0.07; fx.smoke.emit(at.x, at.y + 1, at.z, (Math.random() - 0.5) * 0.6, 2.6, (Math.random() - 0.5) * 0.6, 4 + Math.random() * 2.5, 1.1, 5, sh, sh, sh, 0.7 * k + 0.2, 0.7); }
      if (Math.random() < dt * 3) g.audio.fire(at, k);
    }
  }
}
