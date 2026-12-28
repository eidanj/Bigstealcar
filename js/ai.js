// Big Steal Car — AI drivers: lane-following traffic with traffic lights + queueing, and pursuit police.
import * as THREE from 'three';
import { CITY } from './config.js';
import { clamp, R, wrapAngle } from './util.js';

const { NB, P, HALF } = CITY;

// ---------- polyline follower ----------
class Path {
  constructor() { this.pts = []; this.seg = 0; this.flags = []; }
  set(pts, flags) { this.pts = pts; this.flags = flags || pts.map(() => 0); this.seg = 0; }
  push(pts, flag = 0) { for (const p of pts) { this.pts.push(p); this.flags.push(flag); } }
  // advance the active segment and return [lookahead point, distance-to-end-of-flagged-run]
  track(x, z, ld) {
    const P2 = this.pts; if (P2.length < 2) return P2[0] || [x, z];
    while (this.seg < P2.length - 2) {
      const [ax, az] = P2[this.seg], [bx, bz] = P2[this.seg + 1]; const vx = bx - ax, vz = bz - az; const L2 = vx * vx + vz * vz || 1;
      const t = ((x - ax) * vx + (z - az) * vz) / L2; if (t > 1) this.seg++; else break;
    }
    // project on current segment then walk ld forward
    let [ax, az] = P2[this.seg], [bx, bz] = P2[this.seg + 1]; let vx = bx - ax, vz = bz - az; let L = Math.hypot(vx, vz) || 1;
    let t = clamp(((x - ax) * vx + (z - az) * vz) / (L * L), 0, 1); let px = ax + vx * t, pz = az + vz * t;
    this.lat = Math.abs((x - ax) * vz - (z - az) * vx) / L;
    let rem = ld; let i = this.seg; let left = L * (1 - t);
    while (rem > left && i < P2.length - 2) { rem -= left; i++; [ax, az] = P2[i]; [bx, bz] = P2[i + 1]; vx = bx - ax; vz = bz - az; L = Math.hypot(vx, vz) || 1; px = ax; pz = az; left = L; }
    const k = Math.min(rem, left) / L; return [px + vx * k, pz + vz * k];
  }
  remainingTo(idx, x, z) { // distance along the path from the car to point idx
    let d = 0; const P2 = this.pts; if (idx <= this.seg) return Math.hypot(P2[idx][0] - x, P2[idx][1] - z) * (idx === this.seg ? -1 : 1);
    d += Math.hypot(P2[this.seg + 1][0] - x, P2[this.seg + 1][1] - z);
    for (let i = this.seg + 1; i < idx; i++) d += Math.hypot(P2[i + 1][0] - P2[i][0], P2[i + 1][1] - P2[i][1]);
    return d;
  }
  trim() { if (this.seg > 6) { this.pts.splice(0, this.seg); this.flags.splice(0, this.seg); this.stopIdx -= this.seg; this.seg = 0; } }
}

// steering helper: pure pursuit toward (tx,tz)
function pursue(car, tx, tz) {
  const dx = tx - car.pos.x, dz = tz - car.pos.z;
  const lx = dx * car.left.x + dz * car.left.z, lz = dx * car.fwd.x + dz * car.fwd.z; const ld2 = Math.max(4, lx * lx + lz * lz);
  const kappa = (2 * lx) / ld2; let delta = Math.atan(kappa * car.type.wb);
  if (lz < 0) delta = Math.sign(lx || 1) * 1.0; // target behind: full lock
  return clamp(-delta / Math.max(0.12, car.maxSteer()), -1, 1);
}
// nearest point on a street to (x, z) (only grid lines that really are roads: the coast is ragged)
let _W = null;
function roadSnap(x, z) { return _W ? _W.roadSnap(x, z) : [x, z]; }
function speedCtl(car, target) {
  const v = car.vFwd; const err = target - v; const c = car.ctrl; c.noReverse = true;
  c.throttle = clamp(err * 0.4, 0, 1); c.brake = clamp(-err * 0.35, 0, 1);
  if (target < 0.3) { c.throttle = 0; c.brake = 1; }
}

// ---------------- traffic ----------------
// every driver has a temperament: how fast, how close, what they do at a yellow, whether they lean on the horn
export const MOODS = {
  calm: { w: 44, cruise: 1, gap: 0, turnV: 7.5, brakeA: 5.5, honk: 1, rage: 0.04, fight: 0.1 },
  careful: { w: 18, cruise: 0.8, gap: 4, turnV: 6, brakeA: 4.5, honk: 0.15, rage: 0, fight: 0.02, stopYellow: true },
  anxious: { w: 15, cruise: 0.9, gap: 2.5, turnV: 6.5, brakeA: 6, honk: 0.4, rage: 0.01, fight: 0, greenDelay: 1.3, jumpy: true },
  aggressive: { w: 16, cruise: 1.3, gap: -1.6, turnV: 9, brakeA: 7.5, honk: 3, rage: 0.3, fight: 0.45, runYellow: true, runRed: 0.18, overtake: true },
  drunk: { w: 7, cruise: 1.05, gap: -1, turnV: 8.5, brakeA: 3.6, honk: 1.6, rage: 0.2, fight: 0.3, runRed: 0.4, weave: true },
};
export function pickMood() { let t = 0; for (const k in MOODS) t += MOODS[k].w; let r = Math.random() * t; for (const k in MOODS) { r -= MOODS[k].w; if (r <= 0) return k; } return 'calm'; }

// a wreck or an abandoned car sitting in the road (not a parked car at the curb, not someone waiting at a light)
const wreck = (o) => o.dead || o.burnt || (!o.driver && o.role !== 'parked' && o.role !== 'player');
export class TrafficDriver {
  constructor(game, car, a, b, li) {
    this.game = game; this.car = car; this.path = new Path(); this.cruise = R.range(10.5, 15.5) * (car.type.cls === 'Sports' ? 1.15 : 1);
    this.stuckT = 0; this.reverseT = 0; this.blockedT = 0; this.honkT = 0; this.lostT = 0; this.angry = 0;
    this.mood = 'calm'; this.M = MOODS.calm; this.t = Math.random() * 100;
    this.begin(a, b, li);
  }
  setMood(m) {
    this.mood = m; this.M = MOODS[m] || MOODS.calm; this.cruise *= this.M.cruise; if (this.M.cruise > 1) this.cruise = Math.min(this.cruise, 21);
    this.brakeA = this.M.brakeA; this.phase = Math.random() * 10;
    return this;
  }
  // the player just smashed into us: most shrug it off, the odd hothead loses it
  onHitByPlayer(vn) {
    if (this.rage || this.fleeing || this.busted || this.car.dead) return;
    const p = (this.M.rage || 0) * (vn > 6 ? 1 : 0.55); if (Math.random() >= p) return;
    this.rage = { t: 26 + Math.random() * 16, honkT: 0 }; const g = this.game;
    if (Math.hypot(this.car.pos.x - g.focus.x, this.car.pos.z - g.focus.z) < 90) g.hud.help(this.mood === 'drunk' ? 'That driver is ~r~drunk~w~ and now very, very ~r~angry~w~.' : 'You picked the wrong driver. ~r~Road rage!', 3);
  }
  // road rage: chase the player down and ram them; if they're on foot, pull over and get out swinging
  rageUpdate(dt) {
    const car = this.car, g = this.game, c = car.ctrl, R0 = this.rage; R0.t -= dt; R0.honkT -= dt;
    const tgt = g.playerCar || g.player.char; const tp = tgt.pos, tv = tgt.vel || new THREE.Vector3();
    const dx = tp.x - car.pos.x, dz = tp.z - car.pos.z, d = Math.hypot(dx, dz);
    if (R0.t <= 0 || car.health < 260 || d > 170 || g.state !== 'play') { this.rage = null; this.reroute(); if (car.health < 400) this.flee(); return; }
    if (R0.honkT <= 0) { R0.honkT = 0.6 + Math.random() * 1.2; g.audio.honk(car.pos, 0.9); }
    car.hazard = (R0.t * 3 | 0) % 2 === 0; car.signal = null;
    if (!g.playerCar && d < 11 && car.driverChar && Math.abs(car.vFwd) < 2.5) { this.rage = null; g.fightOutOf && g.fightOutOf(car); return; }
    const lead = Math.min(1.2, d / 25); const px = tp.x + tv.x * lead, pz = tp.z + tv.z * lead;
    c.steer = pursue(car, px, pz);
    if (this.reverseT > 0) { this.reverseT -= dt; c.throttle = 0; c.brake = 1; c.noReverse = false; c.steer = -this.revSteer; return; }
    if (Math.abs(car.vFwd) < 0.6) { this.stuckT += dt; if (this.stuckT > 1.6) { this.stuckT = 0; this.reverseT = 1.1; this.revSteer = c.steer; } } else this.stuckT = 0;
    speedCtl(car, g.playerCar ? Math.min(24, 8 + d * 0.9) : Math.min(14, d * 0.9));
  }
  begin(a, b, li) {
    this.a = a; this.b = b; this.li = li;
    const pts = this.game.world.laneRoute(a, b, li);
    this.path.set(pts, pts.map(() => 0)); this.path.stopIdx = pts.length - 1; this.axis = this.game.world.axisOf(a, b);
  }
  extend(next) { // choose the next road at node b (or take the one we were told to)
    const W = this.game.world; let opts = W.neighbors(...this.b).filter(([k, l]) => !(k === this.a[0] && l === this.a[1]));
    const [ax, az] = W.nodePos(...this.a), [bx, bz] = W.nodePos(...this.b); const d1 = [bx - ax, bz - az]; const l1 = Math.hypot(...d1);
    const gentle = opts.filter((n) => { const [cx, cz] = W.nodePos(...n); const d2 = [cx - bx, cz - bz]; return (d1[0] * d2[0] + d1[1] * d2[1]) / (l1 * Math.hypot(...d2)) > -0.5; });
    if (gentle.length) opts = gentle;
    const c = next || (opts.length ? opts[Math.floor(Math.random() * opts.length)] : this.a);
    const turn = W.turnPath(this.a[0], this.a[1], this.b[0], this.b[1], c[0], c[1], this.li);
    const straight = (c[0] - this.b[0]) === (this.b[0] - this.a[0]) && (c[1] - this.b[1]) === (this.b[1] - this.a[1]);
    this.path.push(turn, straight ? 0 : 1);
    const lr = W.laneRoute(this.b, c, this.li); this.path.push(lr.slice(1), 0); // (round any roadworks)
    this.a = this.b; this.b = c; this.path.stopIdx = this.path.pts.length - 1; this.axis = W.axisOf(this.a, this.b);
    this.path.trim();
  }
  reroute() {
    const W = this.game.world; const car = this.car; const n = W.nearestNode(car.pos.x, car.pos.z);
    let best = null, bd = -2; for (const nb of W.neighbors(...n)) { const [x0, z0] = W.nodePos(...n), [x1, z1] = W.nodePos(...nb); const d = ((x1 - x0) * car.fwd.x + (z1 - z0) * car.fwd.z) / Math.hypot(x1 - x0, z1 - z0); if (d > bd) { bd = d; best = nb; } }
    this.begin(n, best, this.li); this.path.pts.unshift([car.pos.x, car.pos.z]); this.path.flags.unshift(0); this.path.stopIdx = 2;
  }
  flee() { this.fleeing = true; this.panicT = 1e9; this.cruise = Math.max(this.cruise, 15) * 1.15; }
  update(dt) {
    const car = this.car, g = this.game, W = g.world; const c = car.ctrl; c.handbrake = false;
    if (car.dead) { c.throttle = 0; c.brake = 1; return; }
    if (this.busted) { c.throttle = 0; c.brake = 1; c.steer = 0; car.hazard = true; car.signal = null; this.stuckLong = (this.stuckLong || 0) + dt; return; }
    if (this.pullOver) { // lit up by an officer: indicate, ease over to the curb and stop
      this.pullT = (this.pullT || 0) + dt; const [px, pz] = this.path.track(car.pos.x, car.pos.z, 7); c.steer = clamp(pursue(car, px - car.left.x * 2.4, pz - car.left.z * 2.4), -0.6, 0.6);
      speedCtl(car, Math.max(0, 9 - this.pullT * 4)); car.signal = 'R'; car.hazard = false;
      if ((car.speed < 0.4 && this.pullT > 1) || this.pullT > 8) { this.pullOver = false; this.busted = true; }
      return;
    }
    if (this.rage) return this.rageUpdate(dt);
    const v = car.vFwd; const x = car.pos.x, z = car.pos.z; const M = this.M; this.t += dt;
    // keep a couple of roads queued
    if (this.path.pts.length - this.path.seg < 4) this.extend();
    const [tx, tz] = this.path.track(x, z, 5 + Math.abs(v) * 0.55);
    if (this.path.lat > 14) { this.lostT += dt; if (this.lostT > 1.5) { this.reroute(); this.lostT = 0; } } else this.lostT = 0;
    let target = this.cruise * (car.type.cls === 'Van' ? 0.85 : car.type.cls === 'Truck' ? 0.72 : 1);
    if (this.path.flags[this.path.seg + 1] || this.path.flags[this.path.seg + 2]) target = Math.min(target, M.turnV);
    if (M.weave) target *= 0.82 + 0.3 * (0.5 + 0.5 * Math.sin(this.t * 0.17 + this.phase)); // (drunk: can't hold a speed)
    if (M.jumpy) { this.tapT = (this.tapT ?? 8 + Math.random() * 14) - dt; if (this.tapT < 0) { target = Math.min(target, Math.max(0, v) * 0.45); if (this.tapT < -0.55) this.tapT = 9 + Math.random() * 16; } } // (anxious: dabs the brakes at nothing)
    if (this.goT > 0) { this.goT -= dt; target = 0; }
    // spooked by gunfire: floor it and ignore the lights for a while
    if (this.panicT > 0) { this.panicT -= dt; target = this.cruise * (this.fleeing ? 2.1 : 1.75); if (Math.random() < dt * 0.6) g.audio.honk(car.pos, 0.6);
      // running from the cops: flat out on the straights, but brake for corners rather than barrel-rolling through them
      if (this.fleeing) { target = Math.min(target, this.top || 28); const cs = this.cornerV || 13, br = this.brakeA || 7; for (let i = this.path.seg + 1; i < this.path.pts.length - 1 && i <= this.path.seg + (this.top ? 8 : 3); i++) if (this.path.flags[i]) { target = Math.min(target, Math.sqrt(cs * cs + 2 * br * Math.max(0, this.path.remainingTo(i, x, z) - 4))); break; } } }
    // a siren coming up behind: slow down and move over
    if (!this.fleeing) { this.yieldT = Math.max(0, (this.yieldT || 0) - dt); for (const o of g.cars) { if (!o.siren || o === car || !(o.role === 'police' || o === g.playerCar || o.ems) || o.speed < 4) continue; const dx = o.pos.x - x, dz = o.pos.z - z; const f = dx * car.fwd.x + dz * car.fwd.z; if (f < -2 && f > -38 && Math.abs(dx * car.left.x + dz * car.left.z) < 5 && o.vel.dot(car.fwd) > 2) this.yieldT = 2.2; }
      if (this.yieldT > 0) target = Math.min(target, 3.5); }
    // traffic light at the stop line of the current road
    const dStop = this.path.remainingTo(this.path.stopIdx, x, z);
    if (dStop > -1 && dStop < 45 && !(this.panicT > 0)) {
      const st = W.lightState(this.b[0], this.b[1], this.axis);
      // what this driver does with this particular light: decided once per junction
      const jk = this.b[0] * 100 + this.b[1]; if (this.lightKey !== jk) { this.lightKey = jk; this.runIt = Math.random() < (M.runRed || 0); }
      const stop = st === 'r' ? !this.runIt : st === 'y' ? (M.stopYellow ? dStop > 4 : M.runYellow ? false : dStop > 10) : false;
      if (stop) { target = Math.min(target, Math.sqrt(Math.max(0, dStop - 1.5) * 2 * 4.2)); this.redT = 0.5; this.waitedRed = Math.abs(v) < 0.5 && dStop < 12; }
      else if (this.waitedRed) { this.waitedRed = false; if (M.greenDelay && st === 'g') this.goT = M.greenDelay * (0.6 + Math.random() * 0.8); } // (anxious: a beat before going on green)
    }
    // black ice on the road ahead: ease off (anyone not running for their life)
    { const sea = g.season; if (sea && sea.on && !(this.panicT > 0) && !this.fleeing) { const L = 8 + Math.max(0, v) * 1.6; let ice = false;
      for (const f of [0, 0.5, 1]) if (sea.iceAt(x + car.fwd.x * L * f, z + car.fwd.z * L * f)) { ice = true; break; }
      if (ice) target = Math.min(target, 9); } }
    if (this.capV != null) target = Math.min(target, this.capV); // (autopilot: junction traffic, the destination coming up)
    // anything in our way?
    let ahead = 1e9, blocker = null; const look = Math.max(30, Math.abs(v) * 2.8);
    for (const o of g.cars) {
      if (o === car) continue; const dx = o.pos.x - x, dz = o.pos.z - z; const d2 = dx * dx + dz * dz; if (d2 > look * look) continue;
      const f = dx * car.fwd.x + dz * car.fwd.z, l = dx * car.left.x + dz * car.left.z;
      if (this.ram && wreck(o)) { if (f > 0 && f < 28 && Math.abs(l) < 2.2) target = Math.min(target, 13); continue; } // (straight through it)
      const lat = this.blockedT > 6 ? 1.1 : 2.1 + Math.max(0, f) * 0.03;
      if (f > 0 && Math.abs(l) < lat) { const gap = f - car.ez - o.ez; if (gap < ahead) { ahead = gap; blocker = o; } }
    }
    for (const h of g.walkers()) {
      const dx = h.pos.x - x, dz = h.pos.z - z; const f = dx * car.fwd.x + dz * car.fwd.z, l = dx * car.left.x + dz * car.left.z;
      if (f > 0 && f < Math.max(16, Math.abs(v) * 1.8) && Math.abs(l) < 1.7) { const gap = f - car.ez - 1; if (gap < ahead) { ahead = gap; blocker = h; } }
    }
    if (this.wallAhead != null && this.wallAhead < ahead) { ahead = this.wallAhead; blocker = null; } // (autopilot: a pillar / wall on our line)
    if (this.carAhead && this.carAhead.gap < ahead) { ahead = this.carAhead.gap; blocker = this.carAhead.o; } // (autopilot: a car on our planned line)
    if (ahead < Math.max(40, look)) {
      const bv = blocker && blocker.vel ? Math.max(0, blocker.vel.x * car.fwd.x + blocker.vel.z * car.fwd.z) : 0;
      const gap = M.gap || 0;
      target = Math.min(target, Math.max(0, (ahead - 2.5 - gap) * 0.85), bv + Math.sqrt(2 * (this.brakeA || 5.5) * Math.max(0, ahead - 3.5 - gap))); // (and never faster than we can stop in)
      if (target < 1 && Math.abs(v) < 1) this.blockedT += dt; else this.blockedT = Math.max(0, this.blockedT - dt);
      if (blocker && (blocker === g.player.char || blocker === g.playerCar) && ahead < 6 && this.honkT <= 0 && Math.random() < Math.min(1, M.honk)) { this.honkT = 2.5 + Math.random() * 2; g.audio.honk(car.pos, 0.7); }
      else if (M.honk > 1 && blocker && blocker.vel && this.blockedT > 0.8 && this.honkT <= 0 && !(this.redT > 0)) { this.honkT = 1.6 + Math.random() * 2; g.audio.honk(car.pos, 0.75); } // (impatient: honks at whoever's in front)
      // aggressive: swap lanes round a slow car
      if (M.overtake && blocker && blocker.vel && ahead < 16 && bv < target - 2 && !(this.laneCD > 0)) this.tryLaneChange();
    } else this.blockedT = 0;
    this.honkT -= dt; this.laneCD = (this.laneCD || 0) - dt; if (this.redT > 0) this.redT -= dt;
    if (M.honk > 1.5 && Math.random() < dt * 0.02) g.audio.honk(car.pos, 0.6); // (drunk: honks at nothing)
    if (M.weave) this.weave = Math.sin(this.t * 0.55 + this.phase) * 1.05 + Math.sin(this.t * 1.7 + this.phase * 2) * 0.3; // (wanders across the lane)
    // stuck (pushed into a wall etc.) -> back up
    if (Math.abs(v) < 0.5) this.stuckLong = (this.stuckLong || 0) + dt; else this.stuckLong = 0;
    if (this.reverseT > 0) { this.reverseT -= dt; c.throttle = 0; c.brake = 1; c.noReverse = false; c.steer = -this.revSteer; return; }
    if (target > 3 && Math.abs(v) < 0.6) { this.stuckT += dt; if (this.stuckT > 2.5) { this.stuckT = 0; this.reverseT = 1.4; this.revSteer = pursue(car, tx, tz); } } else this.stuckT = 0;
    const lo = (this.yieldT > 0 ? -1.6 : 0) + (this.weave || 0); // move over for a siren / swing out to pass
    let ox = car.left.x, oz = car.left.z; // (sideways relative to the road, not to wherever the nose happens to point mid-swerve)
    if (lo) { const P = this.path, i = Math.min(P.seg, P.pts.length - 2); if (i >= 0) { const a = P.pts[i], b = P.pts[i + 1]; const ex = b[0] - a[0], ez = b[1] - a[1], el = Math.hypot(ex, ez); if (el > 0.5) { ox = ez / el; oz = -ex / el; } } }
    c.steer = pursue(car, tx + ox * lo, tz + oz * lo);
    speedCtl(car, target);
    car.signal = this.sigT > 0 ? car.signal : this.upcomingTurn(x, z); if (this.sigT > 0) this.sigT -= dt;
    car.hazard = this.stuckLong > 8 || car.health < 250; if (this.fleeing) car.signal = null;
  }
  // move to the other lane going the same way, if nobody's in it beside us
  tryLaneChange() {
    this.laneCD = 3 + Math.random() * 3; const g = this.game, W = g.world, car = this.car; const nl = this.li ? 0 : 1;
    if (nl === 1 && W.closureFor(this.a, this.b, 1)) return; // (roadworks in that lane)
    const P = this.path, i = Math.min(P.seg, P.pts.length - 2); if (i < 0 || P.flags[i]) { this.laneCD = 0.8; return; }
    const [x0, z0] = W.nodePos(...this.a), [x1, z1] = W.nodePos(...this.b); const rl = Math.hypot(x1 - x0, z1 - z0) || 1, dOff = CITY.LANES[nl] - CITY.LANES[this.li];
    const side = (-(z1 - z0) / rl * dOff) * car.left.x + ((x1 - x0) / rl * dOff) * car.left.z; // (where the other lane is, in our own left/right)
    for (const o of g.cars) { if (o === car) continue; const dx = o.pos.x - car.pos.x, dz = o.pos.z - car.pos.z; const f = dx * car.fwd.x + dz * car.fwd.z, l = dx * car.left.x + dz * car.left.z;
      if (f > -10 && f < 14 && Math.abs(l - side) < 2.2) return; }
    const along = ((car.pos.x - x0) * (x1 - x0) + (car.pos.z - z0) * (z1 - z0)) / ((x1 - x0) ** 2 + (z1 - z0) ** 2);
    if (along < 0.06 || along > 0.78) { this.laneCD = 0.8; return; } // (not on top of a junction)
    this.li = nl; const a = this.a, b = this.b; this.begin(a, b, nl); this.path.pts.unshift([car.pos.x + car.fwd.x * 6, car.pos.z + car.fwd.z * 6]); this.path.flags.unshift(0); this.path.stopIdx = 2;
    car.signal = side > 0 ? 'L' : 'R'; this.sigT = 1.5;
  }
  // indicate ~40 m before a flagged turn run and keep it on through the corner
  upcomingTurn(x, z) {
    const P2 = this.path.pts, F = this.path.flags;
    for (let i = Math.max(1, this.path.seg); i < P2.length - 1 && i < this.path.seg + 14; i++) {
      if (!F[i]) continue;
      if (i > this.path.seg + 1 && this.path.remainingTo(i, x, z) > 42) return null;
      let j = i; while (j + 1 < P2.length - 1 && F[j + 1]) j++;
      let s0 = i; while (s0 > 0 && F[s0 - 1]) s0--;
      const ax = P2[s0][0] - P2[Math.max(0, s0 - 1)][0], az = P2[s0][1] - P2[Math.max(0, s0 - 1)][1], bx = P2[j + 1][0] - P2[j][0], bz = P2[j + 1][1] - P2[j][1];
      const cr = (ax * bz - az * bx) / ((Math.hypot(ax, az) * Math.hypot(bx, bz)) || 1);
      return cr < -0.3 ? 'L' : cr > 0.3 ? 'R' : null;
    }
    return null;
  }
}

// ---------------- autopilot (the roadster's) ----------------
// Drives the player's car to a point like traffic does (lanes, lights, queues), along the shortest road route.
// chill: easy pace; normal: city traffic; taxi: New York cabbie — flat out, through reds, swings out to pass, leans on the horn.
// the road the car is on right now, as (node behind, node ahead) in the direction it's facing
function startNodes(W, car) {
  const x = car.pos.x, z = car.pos.z; let best = null, bs = 1e9;
  const n0 = W.nearestNode(x, z); const seen = new Set();
  for (const n of [n0, ...W.neighbors(...n0)]) for (const nb of W.neighbors(...n)) {
    const key = [n, nb].map((q) => q.join(',')).sort().join('|'); if (seen.has(key)) continue; seen.add(key);
    const [x0, z0] = W.nodePos(...n), [x1, z1] = W.nodePos(...nb); const vx = x1 - x0, vz = z1 - z0, L2 = vx * vx + vz * vz || 1;
    const t = ((x - x0) * vx + (z - z0) * vz) / L2; if (t < -0.15 || t > 1.15) continue;
    const lat = Math.abs((x - x0) * vz - (z - z0) * vx) / Math.sqrt(L2), align = Math.abs(vx * car.fwd.x + vz * car.fwd.z) / Math.sqrt(L2);
    const score = lat + (1 - align) * 25; // (near a junction the cross street can be closer: prefer the road we're pointing along)
    if (score < bs) { bs = score; best = vx * car.fwd.x + vz * car.fwd.z >= 0 ? [n, nb] : [nb, n]; }
  }
  if (best) return best;
  let b = null, bd = -2; for (const nb of W.neighbors(...n0)) { const [x0, z0] = W.nodePos(...n0), [x1, z1] = W.nodePos(...nb); const d = ((x1 - x0) * car.fwd.x + (z1 - z0) * car.fwd.z) / Math.hypot(x1 - x0, z1 - z0); if (d > bd) { bd = d; b = nb; } }
  return [n0, b || n0];
}
export const AUTOPILOT_MODES = { chill: { name: 'Chill', cruise: 8 }, normal: { name: 'Normal', cruise: 13.5 }, taxi: { name: 'NY Taxi', cruise: 23 } };
// shortest road route that doesn't start with a U-turn back to `ban` (unless that's the only way)
function routeNoBack(W, from, to, ban) {
  const N = NB + 1, key = (k, l) => l * N + k; const prev = new Map(); const q = [from]; prev.set(key(...from), null); let found = false;
  while (q.length) {
    const cur = q.shift(); if (cur[0] === to[0] && cur[1] === to[1]) { found = true; break; }
    for (const nb of W.neighbors(...cur)) { if (cur === from && ban && nb[0] === ban[0] && nb[1] === ban[1]) continue; const kk = key(...nb); if (!prev.has(kk)) { prev.set(kk, cur); q.push(nb); } }
  }
  if (!found) return W.route(from, to);
  const path = []; let c = to; while (c) { path.unshift(c); c = prev.get(key(...c)); } return path;
}
// the road (pair of nodes) a point sits on
function edgeAt(W, x, z) {
  const n0 = W.nearestNode(x, z); let best = null, bs = 1e9;
  for (const n of [n0, ...W.neighbors(...n0)]) for (const nb of W.neighbors(...n)) {
    const [x0, z0] = W.nodePos(...n), [x1, z1] = W.nodePos(...nb); const vx = x1 - x0, vz = z1 - z0, L2 = vx * vx + vz * vz || 1;
    const t = clamp(((x - x0) * vx + (z - z0) * vz) / L2, 0, 1); const d = Math.hypot(x0 + vx * t - x, z0 + vz * t - z); if (d < bs) { bs = d; best = [n, nb]; }
  }
  return best || [n0, n0];
}
export class AutopilotDriver extends TrafficDriver {
  constructor(game, car, dest, mode) {
    _W = game.world; const [a, b] = startNodes(game.world, car);
    super(game, car, a, b, 1); // (the outer lane: well clear of the metro pillars down the middle)
    this.dest = dest; this.mode = mode; this.arrived = false; this.weave = 0; this.weaveT = 0;
    if (mode === 'taxi') { this.top = 47; this.cornerV = 13; this.brakeA = 7.5; this.ram = true; } // (105 mph flat out, drifts the corners, shoves wrecks aside)
    this.goal = game.world.roadSnap(dest[0], dest[1]); this.goalEdge = edgeAt(game.world, this.goal[0], this.goal[1]);
    this.plan(a, b);
  }
  // route to whichever end of the destination's road is nearer, then turn onto that road towards the other end
  plan(a, b) {
    const W = this.game.world, car = this.car; this.cruise = AUTOPILOT_MODES[this.mode].cruise; this.fleeing = this.mode === 'taxi'; this.panicT = this.fleeing ? 1e9 : 0;
    const [s0, s1] = this.path.pts; const lx = s1[0] - s0[0], lz = s1[1] - s0[1], L = Math.hypot(lx, lz) || 1;
    const t = ((car.pos.x - s0[0]) * lx + (car.pos.z - s0[1]) * lz) / (L * L), off = Math.abs((car.pos.x - s0[0]) * lz - (car.pos.z - s0[1]) * lx) / L;
    if (off > 3.5 && t < 1 - 14 / L) { // well off the lane (a parking strip, the sidewalk, across the road): ease onto it, not diagonally down the block
      const u = clamp(t + 12 / L, 0, 1); this.path.set([[car.pos.x, car.pos.z], [s0[0] + lx * u, s0[1] + lz * u], s1], [0, 0, 0]); this.path.stopIdx = 2;
    } else { this.path.set([[car.pos.x, car.pos.z], s1], [0, 0]); this.path.stopIdx = 1; } // from here to the end of this block, not back to its start
    const [e0, e1] = this.goalEdge; const same = (p, q) => p[0] === q[0] && p[1] === q[1];
    let q;
    if ((same(a, e0) && same(b, e1)) || (same(a, e1) && same(b, e0))) { // already on that road
      const [bx, bz] = W.nodePos(...b), [ax, az] = W.nodePos(...a); const ahead = (this.goal[0] - car.pos.x) * (bx - ax) + (this.goal[1] - car.pos.z) * (bz - az) > 0;
      q = ahead ? [] : [...routeNoBack(W, b, a, a).slice(1), b];
    } else {
      const r0 = routeNoBack(W, b, e0, a), r1 = routeNoBack(W, b, e1, a);
      q = r0.length <= r1.length ? [...r0.slice(1), e1] : [...r1.slice(1), e0];
    }
    this.queue = q; this.final = false; this.prune();
  }
  // starting inside a junction / past the stop line: drop path points that are already behind us (else it tries to U-turn back to them)
  prune() {
    const P = this.path, car = this.car;
    for (let guard = 0; guard < 14; guard++) {
      if (P.pts.length - P.seg < 4 && (this.queue.length || !this.final)) this.extend();
      if (P.pts.length < 3) break; const [ex, ez] = P.pts[1]; if ((ex - car.pos.x) * car.fwd.x + (ez - car.pos.z) * car.fwd.z > 1.5) break;
      P.pts.splice(1, 1); P.flags.splice(1, 1); if (P.stopIdx > 1) P.stopIdx--;
    }
  }
  reroute() { const [a, b] = startNodes(this.game.world, this.car); this.begin(a, b, this.li); this.plan(a, b); }
  extend() {
    if (this.queue.length) return super.extend(this.queue.shift());
    if (!this.final) { this.final = true; this.path.push([this.goal], 0); this.path.stopIdx = this.path.pts.length - 1; }
  }
  // distance to the first solid thing (pillar, wall, pole) straight ahead on our line, offset sideways by lo
  probe(lo, pad = 0.15, wk = 0.8, Lmin = 0) { // walks along the planned path (so a corner building isn't "ahead" when we're turning)
    const car = this.car, W = this.game.world, P = this.path; const v = Math.max(0, car.vFwd); const L = Math.max(Lmin, Math.min(70, 8 + v * 2.2)); const w = car.ex * wk;
    let px = car.pos.x, pz = car.pos.z, d = 0;
    for (let i = P.seg + 1; i < P.pts.length && d < L; i++) {
      const [qx, qz] = P.pts[i]; const sx = qx - px, sz = qz - pz, sl = Math.hypot(sx, sz); if (sl < 0.05) continue; const ux = sx / sl, uz = sz / sl, nx = uz, nz = -ux;
      for (let t = d === 0 ? car.ez + 0.4 : 0.6; t < sl && d + t < L; t += 1.2) for (const s2 of [-w, 0, w]) { const x = px + ux * t + nx * (lo + s2), z = pz + uz * t + nz * (lo + s2); if (W.blocked(x, z, pad)) return Math.max(0, d + t - car.ez); }
      d += sl; px = qx; pz = qz; this._ux = ux; this._uz = uz;
    }
    if (d < L && this._ux != null) { const ux = this._ux, uz = this._uz, nx = uz, nz = -ux; // past the end of the planned path: carry straight on
      for (let t = 0.6; d + t < L; t += 1.2) for (const s2 of [-w, 0, w]) { const x = px + ux * t + nx * (lo + s2), z = pz + uz * t + nz * (lo + s2); if (W.blocked(x, z, pad)) return Math.max(0, d + t - car.ez); } }
    return null;
  }
  // the nearest car whose body is on our planned line (lane + any passing offset) ahead: measured against the path, not
  // straight off the bonnet, so a car drifting into the lane is seen in good time even when we're mid-curve or settling
  onLine() {
    const car = this.car, P = this.path, g = this.game; const v = Math.max(0, car.vFwd); const range = Math.max(30, v * 3);
    const pts = [[car.pos.x, car.pos.z]]; let acc = 0;
    for (let i = P.seg + 1; i < P.pts.length && acc < range; i++) { const q = P.pts[i], l = pts[pts.length - 1]; const d = Math.hypot(q[0] - l[0], q[1] - l[1]); if (d < 0.05) continue; acc += d; pts.push(q); }
    if (acc < range && pts.length >= 2) { const a = pts[pts.length - 2], b = pts[pts.length - 1]; const d = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; pts.push([b[0] + (b[0] - a[0]) / d * (range - acc), b[1] + (b[1] - a[1]) / d * (range - acc)]); }
    let best = null; const v0 = Math.max(0, car.vFwd); this.sideCap = null;
    for (const o of g.cars) {
      if (o === car || (this.ram && wreck(o))) continue; const ox = o.pos.x, oz = o.pos.z; if (Math.hypot(ox - car.pos.x, oz - car.pos.z) > range + 12) continue;
      let along = 0;
      for (let i = 0; i + 1 < pts.length; i++) {
        const [ax, az] = pts[i], [bx, bz] = pts[i + 1]; const vx = bx - ax, vz = bz - az, L = Math.hypot(vx, vz) || 1;
        const t = ((ox - ax) * vx + (oz - az) * vz) / (L * L);
        if (t >= 0 && t <= 1) {
          const ux = vx / L, uz = vz / L, nx = uz, nz = -ux; // (n: left of the line, same sense as `side`)
          const side = ((ox - ax) * vz - (oz - az) * vx) / L; // + = left of the line
          const halfW = Math.abs(o.ex * (o.left.x * nx + o.left.z * nz)) + Math.abs(o.ez * (o.fwd.x * nx + o.fwd.z * nz)); // (its real footprint across our line: a car at an angle sticks out)
          const gap = along + t * L - car.ez - o.ez; const vAlong = o.vel.x * ux + o.vel.z * uz, vSide = o.vel.x * nx + o.vel.z * nz;
          const tt = clamp(gap / Math.max(1, v0 - vAlong), 0, 2.5); const side2 = side + vSide * tt; // (where it'll be by the time we get there: pulling out, cutting in)
          const reach = car.ex + halfW + 0.45, w = this.weave || 0;
          if ((Math.abs(side - w) < reach || (Math.abs(side2 - w) < reach && Math.abs(vSide) > 0.6)) && gap > -1 && (!best || gap < best.gap)) best = { gap: Math.max(0, gap), o };
          else if (this.top && gap > 0 && gap < 70 && Math.abs(side - w) < 6) this.sideCap = Math.min(this.sideCap ?? 99, Math.max(0, vAlong) + 20); // (blasting past a crawling car one lane over: it could pull out)
          break;
        }
        along += L;
      }
    }
    return best;
  }
  probeStraight() {
    const car = this.car, W = this.game.world; const L = this.top ? Math.min(60, 4 + Math.max(0, car.vFwd) * 1.3) : Math.min(14, 4 + Math.max(0, car.vFwd) * 0.9), w = car.ex * 0.8;
    for (let d = car.ez + 0.4; d < car.ez + L; d += 1) for (const s2 of [-w, 0, w]) if (W.blocked(car.pos.x + car.fwd.x * d + car.left.x * s2, car.pos.z + car.fwd.z * d + car.left.z * s2, 0.15)) return Math.max(0, d - car.ez);
    return null;
  }
  // nothing in the lane at sideways offset lo (from about level with us to 34 m ahead), and no pillar in it
  laneClear(lo) {
    if (!this.carsClear(lo, -8, 34)) return false;
    return this.probe(lo, 1.2, 1.0, Math.max(45, Math.max(0, this.car.vFwd) * 3.2)) == null; // (the whole pass, with a good 1 m to spare: the metro pillars and station supports sit just off the inner lane)
  }
  // the road's frame where we are: along the current path segment, and sideways (+ left) off our lane's line
  laneFrame() {
    const P = this.path, i = Math.min(P.seg, P.pts.length - 2), car = this.car; let ux = car.fwd.x, uz = car.fwd.z, ax = car.pos.x, az = car.pos.z;
    if (i >= 0) { const a = P.pts[i], b = P.pts[i + 1]; const ex = b[0] - a[0], ez = b[1] - a[1], el = Math.hypot(ex, ez); if (el > 0.5) { ux = ex / el; uz = ez / el; ax = a[0]; az = a[1]; } }
    return { ux, uz, side: (x, z) => (x - ax) * uz - (z - az) * ux };
  }
  carsClear(lo, f0, f1, k = 2.4) { // no car in the lane at offset lo off our lane's line, from f0 to f1 metres ahead of us (plus k seconds of closing speed)
    const car = this.car, v = Math.max(0, car.vFwd); const F = this.laneFrame();
    for (const o of this.game.cars) {
      if (o === car) continue; const f = (o.pos.x - car.pos.x) * F.ux + (o.pos.z - car.pos.z) * F.uz, l = F.side(o.pos.x, o.pos.z); if (Math.abs(l - lo) >= 1.9) continue;
      const close = f > 0 ? Math.max(0, v - (o.vel.x * F.ux + o.vel.z * F.uz)) : 0; // (closing on them at 40 m/s, 34 m is nothing)
      if (f > f0 && f < f1 + close * k) return false;
    }
    return true;
  }
  get remaining() { // metres along the planned roads
    const W = this.game.world, car = this.car; let d = 0, px = car.pos.x, pz = car.pos.z;
    for (const n of [this.b, ...this.queue.slice(0, -1)]) { const [x, z] = W.nodePos(...n); d += Math.hypot(x - px, z - pz); px = x; pz = z; }
    return d + Math.hypot(this.goal[0] - px, this.goal[1] - pz);
  }
  update(dt) {
    const car = this.car, g = this.game, c = car.ctrl;
    const dg = Math.hypot(this.goal[0] - car.pos.x, this.goal[1] - car.pos.z);
    if (this.arrived || (this.queue.length <= 1 && dg < 10) || (dg < 6 && car.speed < 3)) { this.arrived = true; c.throttle = 0; c.brake = 1; c.steer = 0; car.signal = null; return; }
    this.capV = null;
    if (this.queue.length <= 1 && this.mode !== 'chill') this.capV = Math.sqrt(2 * 6 * Math.max(0, dg - 8)) + 3; // (pull up at the destination, don't sail past it)
    if (this.mode === 'taxi') { // New York cabbie: flat out, round anything slow (even a queue at a red), the oncoming lane if it has to
      const P = this.path, v = Math.max(0, car.vFwd), x = car.pos.x, z = car.pos.z;
      const turnSoon = P.flags[P.seg] || P.flags[P.seg + 1] || P.flags[P.seg + 2] || (P.flags[P.seg + 3] && P.remainingTo(P.seg + 3, x, z) < 45);
      const dJ = P.remainingTo(P.stopIdx, x, z); // (the junction ahead: thread cross traffic at a speed it can actually dodge)
      if (dJ > -3 && dJ < Math.max(28, v * 1.9) && this.crossTraffic()) this.capV = Math.min(this.capV ?? 99, 19);
      if ((P.flags[P.seg] || P.flags[P.seg + 1]) && (P.lat || 0) > 3.5 && !(this.driftT > 0)) this.capV = Math.min(this.capV ?? 99, 9); // (running wide out of a corner: gather it up)
      if (v > 24 && (P.lat || 0) > 1.3 && Math.abs((this.weaveTo || 0) - (this.weave || 0)) < 0.3) this.capV = Math.min(this.capV ?? 99, 24); // (off the line at 100 mph: lift until it's tidy again)
      if (this.weaveTo) { // passing: back in once our own lane is clear beside us; out of the oncoming lane NOW if someone's coming
        this.weaveT -= dt; const home = this.carsClear(0, -7, 12, 3.6); // (back in only with room for everything we're closing on in there)
        const solid = this.probe(this.weaveTo, 1.2, 1.0, v * 1.6 + 12) != null; // a pillar / support coming up in the passing lane
        if (this.weaveTo > 5 && !this.oncomingClear(this.weaveTo, 2.0)) { this.weaveTo = this.carsClear(3.6, -6, 10) ? 3.6 : home ? 0 : 3.6; if (!home) this.capV = Math.min(this.capV ?? 99, 8); }
        else if (home && (solid || turnSoon || this.weaveT <= 0)) this.weaveTo = 0;
        this.passStall = v < 1 ? (this.passStall || 0) + dt : 0;
        if (this.passStall > 2.5) { this.passStall = 0; this.weaveTo = this.oncomingClear(7.6, 3) && this.probe(7.6, 1.2, 1.0, 30) == null ? 7.6 : this.laneClear(3.6) ? 3.6 : 0; }
      } else {
        const range = Math.max(30, v * 2.2);
        for (const o of g.cars) {
          if (o === car || wreck(o)) continue; const dx = o.pos.x - x, dz = o.pos.z - z; const f = dx * car.fwd.x + dz * car.fwd.z, l = dx * car.left.x + dz * car.left.z;
          if (f > 3 && f < range && Math.abs(l) < 1.9 && o.speed < car.speed + 3 && (!turnSoon || o.speed < 2)) { // (a queue at the lights: round it and straight through)
            const lo = this.passLane(); if (lo) { this.weaveTo = lo; this.weaveT = lo > 5 ? 2.6 : 1.8; }
            if (this.honkT <= 0) { this.honkT = 1.2; g.audio.honk(car.pos, 0.8); } break;
          }
        }
      }
    }
    // ease across lanes (snapping across at speed overshoots onto the sidewalk)
    let meSide = 0; { const P = this.path, i = Math.min(P.seg, P.pts.length - 2); if (i >= 0) { const a = P.pts[i], b = P.pts[i + 1]; const ex = b[0] - a[0], ez = b[1] - a[1], el = Math.hypot(ex, ez) || 1; meSide = ((car.pos.x - a[0]) * ez - (car.pos.z - a[1]) * ex) / el; } }
    if (this.mode === 'taxi' && (Math.abs((this.weaveTo || 0) - (this.weave || 0)) > 0.3 || Math.abs((this.weaveTo || 0) - meSide) > 0.9)) { // mid swerve (until the car itself is over, not just the target): not at a speed where it runs into the car it's going round
      const P = this.path, i = Math.min(P.seg, P.pts.length - 2); let skew = 0; if (i >= 0) { const a = P.pts[i], b = P.pts[i + 1]; const ex = b[0] - a[0], ez = b[1] - a[1], el = Math.hypot(ex, ez) || 1; skew = Math.acos(clamp((ex * car.fwd.x + ez * car.fwd.z) / el, -1, 1)); }
      this.capV = Math.min(this.capV ?? 99, Math.abs(this.weaveTo || 0) > 5 ? 14 : 24, skew > 0.22 ? 11 : 99);
      // and slow enough to be clear of anyone in the lanes we're crossing before we reach them
      if (i >= 0) { // (everything measured off our lane's line: where we actually are, where we're headed, where they are)
        const a = P.pts[i], b = P.pts[i + 1]; const ex = b[0] - a[0], ez = b[1] - a[1], el = Math.hypot(ex, ez) || 1, ux = ex / el, uz = ez / el;
        const sideOf = (x, z) => (x - a[0]) * uz - (z - a[1]) * ux; const me = sideOf(car.pos.x, car.pos.z), wt = this.weaveTo || 0;
        const w0 = Math.min(me, wt) - 1.8, w1 = Math.max(me, wt) + 1.8; let near = 99;
        for (const o of g.cars) { if (o === car) continue; const f = (o.pos.x - car.pos.x) * ux + (o.pos.z - car.pos.z) * uz, l = sideOf(o.pos.x, o.pos.z); if (f > -1 && f < 45 && l > w0 && l < w1) near = Math.min(near, f - car.ez - o.ez); }
        if (near < 99) this.capV = Math.min(this.capV, Math.max(2.5, near * 0.65));
      }
    }
    const rate = this.mode === 'taxi' ? 4.2 : 2.6;
    this.weave = (this.weave || 0) + clamp((this.weaveTo || 0) - (this.weave || 0), -rate * dt, rate * dt);
    this.carAhead = this.onLine(); if (this.sideCap != null) this.capV = Math.min(this.capV ?? 99, this.sideCap);
    this.wallAhead = Math.abs(this.weave) > 0.4 ? this.probe(this.weave, 0.3, 1.0) : this.probe(this.weave); // (mid lane-change: the whole width, with room)
    if ((this.path.lat || 0) > 1.5) { const w2 = this.probeStraight(); if (w2 != null && (this.wallAhead == null || w2 < this.wallAhead)) this.wallAhead = w2; } // off our line: watch straight ahead too
    // never just sit there: off the route -> plan again; nosed into something that isn't going anywhere -> back out
    if ((this.path.lat || 0) > 7) { this.offT = (this.offT || 0) + dt; if (this.offT > 2.5) { this.offT = 0; this.reroute(); } } else this.offT = 0;
    const queued = this.blockedT > 3.5 && g.cars.some((o) => { if (o === car || o.dead || !o.driver) return false; const dx = o.pos.x - car.pos.x, dz = o.pos.z - car.pos.z; const f = dx * car.fwd.x + dz * car.fwd.z, l = dx * car.left.x + dz * car.left.z; return f > 0 && f < car.ez + o.ez + 6 && Math.abs(l) < 2.4; }); // (waiting in line at a light isn't stuck)
    if (this.blockedT > (queued ? 20 : 3.5) && !(this.reverseT > 0)) { this.blockedT = 0; this.reverseT = 1.6; this.revSteer = c.steer || 0.6; this.unstuck = (this.unstuck || 0) + 1; if (this.unstuck % 3 === 0) this.reroute(); }
    super.update(dt);
    if (this.mode === 'chill' && !(this.reverseT > 0)) c.throttle *= 0.6;
    if (this.mode === 'taxi' && !(this.reverseT > 0)) this.drift(dt);
  }
  // pick a lane to pass in: the inner lane, or failing that the oncoming one (nobody coming, nothing down the middle)
  passLane() {
    if (this.laneClear(3.6)) return 3.6;
    const L = Math.max(45, Math.max(0, this.car.vFwd) * 3.2);
    if (this.carsClear(3.6, -4, 12) && this.oncomingClear(7.6, 4.5) && this.probe(5.6, 1.0, 0.5, L) == null && this.probe(7.6, 1.2, 1.0, L) == null) return 7.6;
    return 0;
  }
  // nobody in the lane at offset lo who could reach us within `secs` (counting how fast they're closing)
  oncomingClear(lo, secs) {
    const car = this.car, v = Math.max(0, car.vFwd); const F = this.laneFrame();
    for (const o of this.game.cars) {
      if (o === car) continue; const f = (o.pos.x - car.pos.x) * F.ux + (o.pos.z - car.pos.z) * F.uz, l = F.side(o.pos.x, o.pos.z);
      if (Math.abs(l - lo) > 2.3 || f < -8) continue; const close = v - (o.vel.x * F.ux + o.vel.z * F.uz);
      if (f < 30 + Math.max(0, close) * secs) return false;
    }
    return true;
  }
  // somebody crossing (or about to) at the junction ahead
  crossTraffic() {
    const W = this.game.world, car = this.car; const [bx, bz] = W.nodePos(...this.b);
    for (const o of this.game.cars) {
      if (o === car || o.speed < 4) continue; const dx = o.pos.x - bx, dz = o.pos.z - bz; if (dx * dx + dz * dz > 36 * 36) continue;
      if (Math.abs(o.vel.x * car.fwd.x + o.vel.z * car.fwd.z) / o.speed < 0.55) return true;
    }
    return false;
  }
  // into a proper corner at speed: flick the handbrake at turn-in and power through the slide
  drift(dt) {
    const car = this.car, c = car.ctrl, P = this.path, v = Math.max(0, car.vFwd);
    if (this.driftT > 0) { this.driftT -= dt; const kick = this.driftT > 0.22; c.handbrake = kick; c.brake = 0; if (kick) c.steer = this.driftDir; c.throttle = kick ? 0.3 : Math.max(c.throttle, 0.6); return; } // (snap it round on lock, then catch it on the throttle)
    if (v < 12.5 || car.flying) return;
    for (const o of this.game.cars) if (o !== car && Math.hypot(o.pos.x - car.pos.x, o.pos.z - car.pos.z) < 24) return; // (no sliding into anybody)
    let i0 = -1; for (let i = P.seg; i <= P.seg + 2 && i < P.pts.length - 1; i++) if (P.flags[i]) { i0 = i; break; }
    if (i0 < 0) return; const key = P.pts[i0][0].toFixed(1) + ',' + P.pts[i0][1].toFixed(1); if (this.driftKey === key) return;
    const d = P.remainingTo(i0, car.pos.x, car.pos.z); if (d > 1.5 + v * 0.1 || d < -5) return;
    let j = i0; while (j + 1 < P.pts.length - 1 && P.flags[j + 1]) j++; const [ax, az] = P.pts[j], [bx, bz] = P.pts[j + 1]; const ex = bx - ax, ez = bz - az, el = Math.hypot(ex, ez) || 1;
    if (Math.acos(clamp((ex * car.fwd.x + ez * car.fwd.z) / el, -1, 1)) < 0.9) return; // (only proper corners)
    const cr = car.fwd.x * ez - car.fwd.z * ex; this.driftDir = cr < 0 ? -1 : 1; // (which way the corner goes, as a steering sign: left is negative)
    this.driftKey = key; this.driftT = 0.42; this.drifts = (this.drifts || 0) + 1; c.handbrake = true; c.steer = this.driftDir;
  }
}

// ---------------- police ----------------
// Chases whoever it is after: the player (but only where the cops *think* the player is — live while seen, the
// last sighting otherwise, then a search pattern around it), or an NPC suspect (a driver who hit a cruiser, a
// troublemaker who shot at one). With nothing to do it just patrols like traffic.
export class PoliceDriver {
  constructor(game, car) { this.game = game; this.car = car; this.path = new Path(); this.repath = 0; this.stuckT = 0; this.reverseT = 0; this.offset = (Math.random() - 0.5) * 6; this.traffic = null; this.leaveT = 0; this.boost = 1; this.suspect = null; this.searchPt = null; }
  buildPath(tgt, snap) {
    const W = this.game.world, car = this.car;
    // start from the intersection ahead of us (never one behind, or we'd U-turn back and forth)
    _W = W; const k0 = Math.floor((car.pos.x + HALF) / P), l0 = Math.floor((car.pos.z + HALF) / P); let from = null, bs = 1e9;
    for (let k = k0; k <= k0 + 1; k++) for (let l = l0; l <= l0 + 1; l++) {
      if (k < 0 || l < 0 || k > NB || l > NB || !W.nodeOK(k, l)) continue; const [x, z] = W.nodePos(k, l); const dxn = x - car.pos.x, dzn = z - car.pos.z;
      const sc = Math.hypot(dxn, dzn) + (dxn * car.fwd.x + dzn * car.fwd.z < 0 ? 300 : 0); if (sc < bs) { bs = sc; from = [k, l]; }
    }
    if (!from) from = W.nearestNode(car.pos.x, car.pos.z);
    const to = W.nearestNode(tgt.x, tgt.z);
    const nodes = W.route(from, to); const pts = [[car.pos.x, car.pos.z]];
    let prev = null, prevN = null;
    for (const nd of nodes) {
      const [x, z] = W.nodePos(...nd);
      if (prev) { let dx = x - prev[0], dz = z - prev[1]; const L = Math.hypot(dx, dz) || 1; dx /= L; dz /= L; const s0 = W.stopDist(prevN[0], prevN[1]), s1 = W.stopDist(nd[0], nd[1]); pts.push([prev[0] + dx * (s0 - 2) - dz * 2.2, prev[1] + dz * (s0 - 2) + dx * 2.2]); pts.push([x - dx * (s1 - 2) - dz * 2.2, z - dz * (s1 - 2) + dx * 2.2]); }
      else pts.push([x, z]);
      prev = [x, z]; prevN = nd;
    }
    pts.push(snap ? roadSnap(tgt.x, tgt.z) : [tgt.x, tgt.z]); this.path.set(pts); // (someone on a sidewalk: stop on the street beside them, not in the building behind)
  }
  // s: { car } or { ch }, plus for an on-duty player's 911 call { call, role: 'block' | 'tail' }
  setSuspect(s, force) { if (!force && this.suspect && !this.suspect.done) return false; this.suspect = { ...s, t: 0, bustT: 0, doneT: 0, done: false }; this.traffic = null; this.car.siren = true; this.repath = 0; this.ahead = false; if (this.car.officer && s.ch) this.car.officer.target = s.ch; return true; }
  endSuspect() { this.suspect = null; }
  suspectState() {
    const s = this.suspect, g = this.game; if (!s) return null;
    if (s.car) { const c = s.car; if (!g.cars.includes(c) || c === g.playerCar || c.dead) return null; return { x: c.pos.x, z: c.pos.z, vx: c.vel.x, vz: c.vel.z, lx: c.left.x, lz: c.left.z, fx: c.fwd.x, fz: c.fwd.z, onFoot: false, speed: c.speed }; }
    const ch = s.ch; if (!g.peds.list.includes(ch)) return null; return { x: ch.pos.x, z: ch.pos.z, vx: ch.vel.x, vz: ch.vel.z, lx: 1, lz: 0, onFoot: true, speed: ch.speed, ch };
  }
  update(dt) {
    const car = this.car, g = this.game, W = g.world; const c = car.ctrl; c.handbrake = false; car.signal = null; car.hazard = false;
    if (car.dead) { c.throttle = 0; c.brake = 1; car.siren = false; return; }
    const WT = g.wanted; let tgt = null, chasingPlayer = false, sus = null;
    if (this.suspect) {
      sus = this.suspectState(); const s = this.suspect;
      if (!sus || (WT.stars >= 2 && Math.hypot(g.focus.x - car.pos.x, g.focus.z - car.pos.z) < 60)) { this.endSuspect(); sus = null; }
      else {
        s.t += dt; const d = Math.hypot(sus.x - car.pos.x, sus.z - car.pos.z);
        if (s.done) { s.doneT += dt; if (s.doneT > 6) { this.endSuspect(); sus = null; } }
        else if (s.call) { // backing up the player on a 911 call: stay on it until the call is over (the job decides when a car is boxed in)
          if (!g.police || g.police.call !== s.call || d > 420) { this.endSuspect(); sus = null; }
          else if (sus.onFoot && (sus.ch.detained || sus.ch.cuffed)) s.done = true;
        }
        else if (d > 170 || s.t > 150) { this.endSuspect(); sus = null; } // got away
        else if (!sus.onFoot && sus.speed < 1.5 && d < 9) { s.bustT += dt; if (s.bustT > 2.4) { s.done = true; if (s.car.ai) s.car.ai.busted = true; if (Math.hypot(g.focus.x - car.pos.x, g.focus.z - car.pos.z) < 90) g.hud.help('~b~Police~w~ pulled over a reckless driver.', 2.5); } }
        else if (sus.onFoot && (sus.ch.surrender || sus.ch.state === 'down')) s.done = true;
        if (sus) tgt = sus;
      }
    }
    if (!tgt && WT.stars > 0) { tgt = WT.copTarget(); chasingPlayer = true; }
    if (!tgt && car.officer && g.peds.cops.includes(car.officer)) { // wait for our officer to walk back
      this.waitT = (this.waitT || 0) + dt; c.throttle = 0; c.brake = 1; c.steer = 0; car.siren = false; car.hazard = true;
      if (this.waitT > 30 && !g.inView(car.officer.pos.x, car.officer.pos.z, 2)) { g.peds.removeCop(car.officer); this.waitT = 0; }
      return;
    }
    this.waitT = 0;
    if (!tgt) { // patrol: drive around like normal traffic
      car.siren = false;
      if (!this.traffic) { const n = W.nearestNode(car.pos.x, car.pos.z); const nb = W.neighbors(...n)[0]; this.traffic = new TrafficDriver(g, car, n, nb, 0); this.traffic.reroute(); this.traffic.cruise = 11 + Math.random() * 2; }
      this.leaveT += dt; this.traffic.update(dt); car.siren = false; return;
    }
    this.traffic = null; car.siren = !(this.suspect && this.suspect.done);
    // our officer is out chasing on foot: park up and wait (don't run them over)
    if (!chasingPlayer && car.officer && g.peds.cops.includes(car.officer)) {
      if (!car.officer.target) { this.waitT = (this.waitT || 0) + dt; if (this.waitT > 20 && !g.inView(car.officer.pos.x, car.officer.pos.z, 2)) { g.peds.removeCop(car.officer); this.waitT = 0; } } else this.waitT = 0;
      c.throttle = 0; c.brake = 1; c.steer = 0; return;
    }
    const v = car.vFwd;
    // lost sight of the player: drive to the last sighting, then search the blocks around it
    const searching = chasingPlayer && !WT.seen && WT.sinceSeen > 1.5;
    if (searching) {
      const k = WT.lastKnown; const dk = Math.hypot(k.x - car.pos.x, k.z - car.pos.z);
      if (this.searchPt && Math.hypot(this.searchPt.x - car.pos.x, this.searchPt.z - car.pos.z) < 16) this.searchPt = null;
      if (!this.searchPt && dk < 28) { const n = W.nearestNode(k.x + (Math.random() - 0.5) * 120, k.z + (Math.random() - 0.5) * 120); const [x, z] = W.nodePos(...n); this.searchPt = { x, z, vx: 0, vz: 0, lx: 1, lz: 0 }; this.repath = 0; }
      if (this.searchPt) tgt = this.searchPt;
    } else this.searchPt = null;
    const dx = tgt.x - car.pos.x, dz = tgt.z - car.pos.z; const dist = Math.hypot(dx, dz);
    const onFoot = chasingPlayer ? !g.playerCar : !!tgt.onFoot;
    this.repath -= dt;
    const los = !searching && dist < 70 && (chasingPlayer ? WT.seen || dist < 18 : W.raycast(car.pos.x, 1.2, car.pos.z, tgt.x, 1.2, tgt.z, 1.2) >= 1);
    let aimX, aimZ, target;
    if (los) {
      const lead = clamp(dist / 30, 0, 1.0);
      aimX = tgt.x + tgt.vx * lead; aimZ = tgt.z + tgt.vz * lead;
      if (dist > 12 && !onFoot) { aimX += tgt.lx * this.offset; aimZ += tgt.lz * this.offset; } // spread out to box the suspect in
      const pv = Math.hypot(tgt.vx, tgt.vz);
      const block = !onFoot && tgt.fx != null && this.suspect && this.suspect.role === 'block';
      if (block) { // get past them, cut in across their nose and brake so they're boxed between us and the units behind
        const rel = (car.pos.x - tgt.x) * tgt.fx + (car.pos.z - tgt.z) * tgt.fz; const side = Math.sign(this.offset || 1);
        if (rel > 4) this.ahead = true; else if (rel < -4) this.ahead = false;
        if (pv < 4) { aimX = tgt.x + tgt.fx * 6.5; aimZ = tgt.z + tgt.fz * 6.5; target = Math.sqrt(Math.max(0, 2 * 6 * (Math.hypot(aimX - car.pos.x, aimZ - car.pos.z) - 1))); }
        else if (!this.ahead) { aimX = tgt.x + tgt.vx * lead + tgt.lx * side * 3.6 + tgt.fx * 7; aimZ = tgt.z + tgt.vz * lead + tgt.lz * side * 3.6 + tgt.fz * 7; target = Math.min(car.type.vmax, pv + 10); }
        else { aimX = tgt.x + tgt.fx * (9 + pv * 0.45); aimZ = tgt.z + tgt.fz * (9 + pv * 0.45); target = Math.max(0, pv - (rel < 9 ? 7 : 3)); }
      }
      else if (onFoot) target = chasingPlayer ? clamp((dist - 9) * 1.4, 0, 30) : Math.min(30, Math.sqrt(2 * 6 * Math.max(0, dist - 10))); // brake in time for a suspect on foot — don't flatten them
      else if (pv < 4) { target = Math.sqrt(Math.max(0, 2 * 6 * (dist - 5.5))); aimX = tgt.x + tgt.lx * Math.sign(this.offset || 1) * 3.2; aimZ = tgt.z + tgt.lz * Math.sign(this.offset || 1) * 3.2; } // pull up alongside and box them in
      else target = Math.min(car.type.vmax, Math.sqrt((pv + 8) * (pv + 8) + 2 * 7 * Math.max(0, dist - 10))); // catch up, then ram
      this.path.set([]); this.repath = 0;
      // 4+ stars: the passenger leans out and shoots
      if (chasingPlayer && WT.stars >= 4 && dist < 32 && g.state === 'play') { this.shootT = (this.shootT ?? 1.2) - dt; if (this.shootT <= 0) { this.shootT = 1.0 + Math.random() * 0.9; const from = car.pos.clone().addScaledVector(car.left, -(car.ex + 0.15)).addScaledVector(car.up, 0.75); g.weapons.npcShoot(from, onFoot ? 0.32 : 0.28, 6); } }
    } else {
      if (this.repath <= 0 || this.path.pts.length < 2) { this.repath = 1.4; this.buildPath(tgt, onFoot && !chasingPlayer); }
      [aimX, aimZ] = this.path.track(car.pos.x, car.pos.z, 7 + Math.abs(v) * 0.45);
      target = searching && this.searchPt ? 14 : car.type.vmax;
      // braking curve into the next corner: v^2 = vc^2 + 2ad
      const P2 = this.path.pts; let dAcc = Math.hypot(P2[this.path.seg + 1][0] - car.pos.x, P2[this.path.seg + 1][1] - car.pos.z);
      for (let i = this.path.seg + 1; i + 1 < P2.length && dAcc < 120; i++) {
        const [ax, az] = P2[i - 1], [bx, bz] = P2[i], [cx, cz] = P2[i + 1];
        const turn = Math.abs(wrapAngle(Math.atan2(cx - bx, cz - bz) - Math.atan2(bx - ax, bz - az)));
        if (turn > 0.5) { const vc = turn > 1.2 ? 11.5 : 17; target = Math.min(target, Math.sqrt(vc * vc + 2 * 8 * Math.max(0, dAcc - 4))); break; }
        dAcc += Math.hypot(cx - bx, cz - bz);
      }
      if (dist < 12) target = Math.min(target, 6);
      if (onFoot && !chasingPlayer) target = Math.min(target, Math.sqrt(2 * 6 * Math.max(0, dist - 10)) + 2, dist < 26 ? Math.max(0, (dist - 10) * 0.8) : 99); // suspect behind a corner: slow down, pull up and go on foot
    }
    // a suspect on foot: pull up and send the officer after them
    if (sus && sus.onFoot && !this.suspect.done && dist < (los ? 15 : 24) && car.speed < 3 && !car.officer) g.peds.spawnCop(car, sus.ch);
    // rubber band: far-away cruisers get a bit of extra urgency (only once they know where to go)
    this.boost = chasingPlayer && !searching && dist > 70 && !g.inView(car.pos.x, car.pos.z, 4) ? 1.3 : 1;
    if (this.suspect && this.suspect.call && !onFoot && dist > 40) this.boost = 1.35; // backup closing in on a fleeing car
    // feelers: steer away from anything solid right in front
    let avoid = 0;
    for (const [ang, d] of [[0.5, 6], [-0.5, 6], [0.22, 12], [-0.22, 12]]) {
      const cs = Math.cos(ang), sn = Math.sin(ang); const fx = car.fwd.x * cs + car.left.x * sn, fz = car.fwd.z * cs + car.left.z * sn;
      if (W.blocked(car.pos.x + fx * d, car.pos.z + fz * d, 0.9)) avoid += ang > 0 ? 0.8 : -0.8;
    }
    if (W.blocked(car.pos.x + car.fwd.x * 7, car.pos.z + car.fwd.z * 7, 0.6) && v > 14) target = Math.min(target, 10);
    if (this.suspect && this.suspect.done) target = 0;
    if (this.reverseT > 0) { this.reverseT -= dt; c.throttle = 0; c.brake = 1; c.noReverse = false; c.steer = -this.revSteer; return; }
    if (target > 3 && Math.abs(v) < 0.9) { this.stuckT += dt; if (this.stuckT > 1.4) { this.stuckT = 0; this.reverseT = 1.2; this.revSteer = clamp(pursue(car, aimX, aimZ) + avoid, -1, 1); this.repath = 0; this.stuckN = (this.stuckN || 0) + 1; } } else this.stuckT = 0;
    if (Math.abs(v) > 6) this.stuckN = Math.max(0, (this.stuckN || 0) - dt * 0.4);
    c.steer = clamp(pursue(car, aimX, aimZ) + avoid, -1, 1);
    speedCtl(car, target);
    if (this.boost > 1 && c.throttle > 0) car.boost = this.boost; else car.boost = 1;
    if (onFoot && dist < 11) { c.throttle = 0; c.brake = 1; }
  }
}

// ---------------- traffic + parked car population ----------------
export class Population {
  constructor(game) { this.game = game; this.timer = 0; this.parkTimer = 0; }
  spawnPoint(minD, maxD, needHidden = true, center = null) {
    const g = this.game, W = g.world; const f = center || g.focus;
    for (let tries = 0; tries < 30; tries++) {
      const [k0, l0] = W.nearestNode(f.x, f.z); const k = clamp(k0 + Math.floor(Math.random() * 7) - 3, 0, NB), l = clamp(l0 + Math.floor(Math.random() * 7) - 3, 0, NB);
      if (!W.nodeOK(k, l)) continue; const nbs = W.neighbors(k, l); if (!nbs.length) continue; const nb = nbs[Math.floor(Math.random() * nbs.length)]; const li = Math.random() < 0.5 ? 0 : 1;
      const [s, e] = W.lanePath(k, l, nb[0], nb[1], li); const t = 0.15 + Math.random() * 0.6;
      const x = s[0] + (e[0] - s[0]) * t, z = s[1] + (e[1] - s[1]) * t; const d = Math.hypot(x - f.x, z - f.z);
      if (li === 1 && W.closureFor([k, l], nb, 1)) continue; // (that lane's dug up)
      if (d < minD || d > maxD) continue;
      if (needHidden && g.inView(x, z, 6) && Math.hypot(x - g.focus.x, z - g.focus.z) < 170) continue;
      if (g.cars.some((c) => Math.hypot(c.pos.x - x, c.pos.z - z) < 12)) continue;
      return { x, z, yaw: Math.atan2(e[0] - s[0], e[1] - s[1]), a: [k, l], b: nb, li };
    }
    return null;
  }
  update(dt) {
    const g = this.game; const f = g.focus; this.timer -= dt; this.parkTimer -= dt;
    // despawn far cars
    for (const car of [...g.cars]) {
      if (car === g.playerCar || car === g.lastCar || car.keep) continue;
      const d = Math.hypot(car.pos.x - f.x, car.pos.z - f.z);
      const far = car.role === 'parked' ? 210 : car.role === 'police' ? 300 : 270;
      if (d > far || (car.role === 'traffic' && car.ai && car.ai.stuckLong > 20 && !g.inView(car.pos.x, car.pos.z, 4)) || (car.dead && d > 120) || (car.role === 'police' && !car.patrol && car.ai && car.ai.leaveT > 25 && !g.inView(car.pos.x, car.pos.z, 4))) g.removeCar(car);
      else if (car.upsideT > 6 && d > 40 && !g.inView(car.pos.x, car.pos.z, 4)) g.removeCar(car);
    }
    const traffic = g.cars.filter((c) => c.role === 'traffic').length;
    if (this.timer <= 0 && traffic < g.trafficTarget) {
      this.timer = 0.35; const sp = this.spawnPoint(70, 230, true);
      // now and then a patrol car instead of a civilian
      const patrols = g.cars.filter((c) => c.patrol).length;
      if (sp) { if (patrols < 2 && Math.random() < 0.12) { const pc = g.spawnPolice(sp); pc.patrol = true; pc.siren = false; pc.vel.multiplyScalar(0.6); } else g.spawnTraffic(sp); }
    }
    if (this.parkTimer <= 0) {
      this.parkTimer = 1.0;
      const parked = g.cars.filter((c) => c.role === 'parked').length;
      if (parked < g.parkedTarget) {
        const slots = g.world.parkingSlots; for (let k = 0; k < 40; k++) {
          const s = slots[Math.floor(Math.random() * slots.length)]; const d = Math.hypot(s.x - f.x, s.z - f.z);
          if (d < 45 || d > 170 || s.used) continue; if (g.inView(s.x, s.z, 4) && d < 120) continue;
          if (g.cars.some((c) => Math.hypot(c.pos.x - s.x, c.pos.z - s.z) < 5)) continue;
          g.spawnParked(s); break;
        }
      }
    }
  }
}
export { Path, pursue, speedCtl, startNodes };
void THREE; void HALF;
