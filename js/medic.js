// Big Steal Car — Lost Angels EMS: the hospital worker job. Join at the hospital's EMS desk, take an ambulance
// (later, the air ambulance — it has no gun) and answer calls: somebody's hurt somewhere in the city. Drive there
// with lights and siren, get out, load the patient (your vehicle has to be close), and get them to the ER bay
// (or the helipad) before their time runs out. A smooth, quick run pays best. Pays like a police shift: same base
// amounts, same rank multipliers, same 1.5x. On duty, an explosion doesn't get the cops called on you.
import * as THREE from 'three';
import { MEDIC_RANKS, JOB_PAY } from './config.js';
import { claimSpot, helipadNear } from './career.js';
import { R, clamp, fmtMoney } from './util.js';

const V3 = THREE.Vector3;
const SCRUBS = { shirt: 0xf2f4f7, sleeve: 0xf2f4f7, pants: 0x1d3557, shoes: 0x111111 };
const CALLS = [
  { title: 'Hit by a car', pay: 950 }, { title: 'Collapsed on the sidewalk', pay: 800 }, { title: 'Fell off a ladder', pay: 850 },
  { title: 'Skateboard wipeout', pay: 750 }, { title: 'Allergic reaction', pay: 800 }, { title: 'Hurt in a fender bender', pay: 900 },
];

export class Medic {
  constructor(g, saved) {
    this.g = g; this.s = Object.assign({ joined: false, rescues: 0, earned: 0, lost: 0 }, saved || {}); this.onDuty = false;
    this.call = null; this.patient = null; this.unit = null; this.heliUnit = null; this.nextT = 8; this.loadT = 0;
  }
  get rankIndex() { let k = 0; MEDIC_RANKS.forEach((r, i) => { if (this.s.rescues >= r.at) k = i; }); return k; }
  get rank() { return MEDIC_RANKS[this.rankIndex]; }
  payFor(base) { return Math.round(base * this.rank.pay * JOB_PAY / 5) * 5; } // (the same formula as a police call)
  save() { this.g.save.medic = { ...this.s }; }

  // ---------- the EMS desk ----------
  deskPrompt() { return !this.s.joined ? '[F] Join ~r~Lost Angels EMS~w~ (hospital worker)' : this.onDuty ? '[F] End your EMS shift' : `[F] Start an EMS shift · ${this.rank.name}`; }
  desk() {
    const g = this.g; if (!this.s.joined) { this.s.joined = true; this.save(); g.hud.big('LOST ANGELS EMS', 'Answer calls, load patients, get them to the ER. Pays like the police.', 'passed', 4); }
    if (this.onDuty) { this.offDuty(); return; }
    if (g.wanted.stars > 0) { g.hud.help("Not while the ~r~cops~w~ are after you.", 3); return; }
    if (g.police && g.police.onDuty) g.police.offDuty(true);
    if (g.metro && g.metro.job) g.metro.endShift();
    this.onDuty = true; this.nextT = 6; const ch = g.player.char; this.civvies = ch.look; this.relook({ ...ch.look, ...SCRUBS });
    this.spawnUnit(); g.hud.help(`On shift as an ~r~${this.rank.name}~w~. Your ambulance is in the bay out front. [H] lights and siren.`, 4.5); g.audio.chime && g.audio.chime(true); this.save(); g.saveGame();
  }
  relook(look) { const ch = this.g.player.char; ch.look = look; this.g.humans.remove(ch); this.g.humans.add(ch); }
  spawnUnit() {
    const g = this.g, H = g.world.specials.hospital; if (!this.unit || !g.cars.includes(this.unit) || this.unit.dead) {
      const bay = claimSpot(g, H.unitBays || [H.unitBay]) || g.population.spawnPoint(6, 40, false, H.unitBay) || H.unitBay;
      const car = new g.Vehicle(g, 'ambulance', 0, bay.x, bay.z, bay.yaw, 0); car.role = 'parked'; car.owned = true; car.keep = true; car.unit = true; car.ems = true; car.sleeping = false; g.cars.push(car); this.unit = car;
    }
    if (this.rank.heli && (!this.heliUnit || !g.cars.includes(this.heliUnit) || this.heliUnit.dead)) {
      const pad = (g.world.pads && g.world.pads.hospital) || helipadNear(g, H.x, H.z, 'hospital');
      for (const c of [...g.cars]) if (c !== g.playerCar && !c.personal && !c.unit && Math.hypot(c.pos.x - pad.x, c.pos.z - pad.z) < 7) g.removeCar(c);
      const h = new g.Vehicle(g, this.rank.heli, 0, pad.x, pad.z, pad.yaw || 0, 0); h.role = 'parked'; h.owned = true; h.keep = true; h.unit = true; h.ems = true; g.cars.push(h); this.heliUnit = h;
    }
  }
  offDuty(silent) {
    const g = this.g; if (!this.onDuty) return; this.onDuty = false; this.endCall(null); this.patient = null;
    if (this.civvies) this.relook(this.civvies); this.civvies = null;
    for (const k of ['unit', 'heliUnit']) { const u = this[k]; if (u && u !== g.playerCar && g.cars.includes(u)) g.removeCar(u); else if (u) { u.keep = false; u.unit = false; } this[k] = null; }
    g.hud.objective(''); if (!silent) g.hud.help(`Shift over · ${this.s.rescues} patients delivered in total.`, 3); this.save(); g.saveGame();
  }
  dutyText() { return this.onDuty ? `EMS · ${this.rank.name.toUpperCase()} · ${this.patient ? 'PATIENT ABOARD' : this.call ? 'ON A CALL' : 'AVAILABLE'}` : ''; }
  // on duty, setting off explosives doesn't bring the police (the job is cleaning up after them)
  excuse(amount, why, o = {}) { return this.onDuty && ['explosive', 'explosion'].includes(o.type); }

  // ---------- calls ----------
  // somebody already hurt (knocked down by a car, caught in a blast): that's the next call
  report(ch, title) {
    if (!this.onDuty || this.call || this.patient || !ch || ch.cop || ch.suspect || ch.injured) return;
    if (!this.g.peds.list.includes(ch)) return; this.startCall(ch, { title, pay: 950 });
  }
  startCall(ped, kind) {
    const g = this.g; const f = g.focus;
    if (!ped) { // find someone 120-420 m away and have them take a tumble
      const cands = g.peds.list.filter((h) => h.state === 'walk' && !h.cop && !h.suspect && !h.naughty && !h.keep && Math.hypot(h.pos.x - f.x, h.pos.z - f.z) > 120 && Math.hypot(h.pos.x - f.x, h.pos.z - f.z) < 420);
      ped = cands.length ? R.pick(cands) : g.peds.spawn(140, 380); if (!ped) { this.nextT = 4; return; }
      ped.knock(new V3((Math.random() - 0.5) * 1.5, 1.2, (Math.random() - 0.5) * 1.5), 0.4);
    }
    kind = kind || R.pick(CALLS); ped.injured = true; ped.keep = true; ped.koT = 1e9; ped.panic = 0;
    const d = Math.hypot(ped.pos.x - f.x, ped.pos.z - f.z);
    this.call = { ped, title: kind.title, base: kind.pay, t: 0, limit: Math.round(60 + d / 7) };
    g.hud.waypoint = [ped.pos.x, ped.pos.z]; g.hud.routeCache = null; g.audio.radio && g.audio.radio();
    g.hud.help(`~r~EMS call:~w~ ${kind.title}. ${Math.round(d)} m away. Get there, then load them into your vehicle.`, 4.5);
  }
  endCall(msg) {
    const c = this.call; if (c && c.ped) { c.ped.keep = false; c.ped.koT = 2.6; c.ped.injured = false; } this.call = null; if (msg) this.g.hud.help(msg, 3.5);
    this.g.hud.waypoint = null; this.nextT = 10 + Math.random() * 8;
  }
  vehicles() { const g = this.g; return [this.unit, this.heliUnit, g.lastCar, g.playerCar].filter((c, i, a) => c && !c.dead && g.cars.includes(c) && a.indexOf(c) === i); }
  // on foot next to the patient: [F] to load them (a vehicle has to be within 20 m)
  footPrompt(ch, input) {
    const g = this.g, c = this.call; if (!this.onDuty || !c || !c.ped || this.patient) return false;
    if (Math.hypot(ch.pos.x - c.ped.pos.x, ch.pos.z - c.ped.pos.z) > 2.4) return false;
    const v = this.vehicles().sort((a, b) => Math.hypot(a.pos.x - ch.pos.x, a.pos.z - ch.pos.z) - Math.hypot(b.pos.x - ch.pos.x, b.pos.z - ch.pos.z))[0];
    if (!v || Math.hypot(v.pos.x - ch.pos.x, v.pos.z - ch.pos.z) > 20) { g.hud.prompt('Bring your vehicle closer to load the patient'); return true; }
    if (this.loadT > 0) { g.hud.prompt(`Loading the patient… ${Math.ceil(this.loadT)}`); return true; }
    g.hud.prompt('[F] Load the patient'); if (input.hit('KeyF', 'KeyE') && g.lockControls <= 0) this.loadT = 1.6; return true;
  }
  load() {
    const g = this.g, c = this.call; const p = c.ped; const H = g.world.specials.hospital;
    const d = Math.hypot(p.pos.x - H.x, p.pos.z - H.z); g.peds.remove(p);
    this.patient = { title: c.title, base: c.base, t: 0, limit: Math.round(55 + d / 7.5), pickT: c.t, pickLimit: c.limit, rough: 0 };
    this.call = null; g.hud.waypoint = [H.er[0], H.er[1]]; g.hud.routeCache = null; g.audio.chime && g.audio.chime(false);
    g.hud.help(`Patient loaded. Get them to ~r~Lost Angels General~w~ — the ER bay out front${this.rank.heli ? ', or the helipad round the back' : ''}. Drive smoothly!`, 4.5);
  }
  // a hard knock while carrying someone
  bump(vn) { if (this.patient && vn > 6) { this.patient.rough += (vn - 6) * 0.04; if (vn > 9 && !this._bt) { this._bt = 1.5; this.g.hud.help('~r~Ouch!~w~ Easy — you have a patient in the back.', 2); } } }
  deliver(v) {
    const g = this.g, P = this.patient; this.patient = null; g.hud.waypoint = null;
    const fast = P.t < P.limit * 0.6; const rough = clamp(P.rough, 0, 0.6); const k = (fast ? 1.25 : 1) * (1 - rough);
    const pay = Math.round(this.payFor(P.base) * k / 5) * 5; const was = this.rankIndex;
    g.addCash(pay); this.s.earned += pay; this.s.rescues++; this.save();
    g.hud.stunt('PATIENT DELIVERED', `${P.title}${fast ? ' · fast' : ''}${rough > 0.05 ? ` · bumpy ride −${Math.round(rough * 100)}%` : ' · smooth ride'}`, pay); g.audio.passed && g.audio.passed();
    if (this.rankIndex > was) { const Rk = this.rank; if (Rk.heli) this.spawnUnit(); setTimeout(() => g.hud.big('PROMOTED', `You are now a ~r~${Rk.name}~w~. Pay x${Rk.pay}${Rk.heli && !MEDIC_RANKS[was].heli ? ' · the air ambulance is yours (on the hospital helipad)' : ''}`, 'passed', 4), 1800); }
    this.nextT = 8 + Math.random() * 6; void v;
  }
  update(dt) {
    const g = this.g; if (!this.onDuty) return; this._bt = Math.max(0, (this._bt || 0) - dt);
    if (g.wanted.stars >= 3) { this.offDuty(true); g.hud.help("EMS doesn't employ fugitives. You're off shift.", 3.5); return; }
    if (!this.call && !this.patient) { this.nextT -= dt; if (this.nextT <= 0) this.startCall(null); }
    const c = this.call;
    if (c) {
      c.t += dt; const p = c.ped;
      if (!g.peds.list.includes(p)) { this.endCall('The patient got a ride from someone else.'); }
      else {
        if (p.state === 'getup' || p.state === 'walk') { p.state = 'down'; p.downT = 0; } // they stay down until you arrive
        if (c.t > c.limit) { this.s.lost++; this.save(); this.endCall('~r~Too late~w~ — another crew got to the patient first.'); }
      }
      if (this.loadT > 0 && this.call) { this.loadT -= dt; if (this.loadT <= 0) this.load(); }
    }
    const P = this.patient;
    if (P) {
      P.t += dt; const H = g.world.specials.hospital; const car = g.playerCar;
      if (P.t > P.limit) { this.patient = null; g.hud.waypoint = null; this.s.lost++; this.save(); g.hud.help('~r~The patient had to be flown in by another crew.~w~ No pay this time.', 4); this.nextT = 10; }
      else if (car && this.vehicles().includes(car) && car.speed < 2.5) {
        const atER = Math.hypot(car.pos.x - H.er[0], car.pos.z - H.er[1]) < 16; const pad = H.pad || (g.world.pads && g.world.pads.hospital); const atPad = car.isHeli && pad && Math.hypot(car.pos.x - pad.x, car.pos.z - pad.z) < 18 && car.pos.y < 6;
        if (atER || atPad) this.deliver(car);
      }
    }
    // objective line
    const o = this.patient ? `Patient aboard: ~y~${this.patient.title}~w~ · get to the ER · ${Math.max(0, Math.ceil(this.patient.limit - this.patient.t))} s`
      : this.call ? `EMS call: ~y~${this.call.title}~w~ · ${Math.round(Math.hypot(this.call.ped.pos.x - g.focus.x, this.call.ped.pos.z - g.focus.z))} m · ${Math.max(0, Math.ceil(this.call.limit - this.call.t))} s` : 'Waiting for the next call…';
    if (o !== this._o) { this._o = o; g.hud.objective(o); }
  }
}
void fmtMoney;
