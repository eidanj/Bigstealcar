// Big Steal Car — the phone (P). Three apps:
//   My Cars: bring one of your cars to you. The Voltaic Roadster drives itself over; anything else turns up on the
//            back of a tow truck.
//   Cab:     pick a spot on the map, a cab comes to you, you get in and it drives you there (or skip the ride).
//   Work:    clock off the police, EMS or Metro shift you're on from wherever you are, or set a waypoint to sign on.
import * as THREE from 'three';
import { CAR_TYPES } from './config.js';
import { AutopilotDriver, TrafficDriver, startNodes } from './ai.js';
import { Character } from './humans.js';
import { randomLook } from './peds.js';
import { $, fmtMoney } from './util.js';
import { fmt } from './hud.js';

const TOW_FEE = 150, REPAIR = 200;
const CAB_BASE = 15, CAB_PER_KM = 12;
const V3 = THREE.Vector3;

const ICONS = {
  cars: '<svg viewBox="0 0 48 48"><path d="M9 29l3.5-9.5C13.3 17.4 15 16 17.3 16h13.4c2.3 0 4 1.4 4.8 3.5L39 29v8h-5v-3H14v3H9z" fill="#fff"/><circle cx="15.5" cy="29.5" r="2.6" fill="#1b8a6b"/><circle cx="32.5" cy="29.5" r="2.6" fill="#1b8a6b"/><path d="M15 25l2.2-5.6c.3-.8 1-1.3 1.8-1.3h10c.8 0 1.5.5 1.8 1.3L33 25z" fill="#1b8a6b"/></svg>',
  cab: '<svg viewBox="0 0 48 48"><rect x="18" y="9" width="12" height="5" rx="1.5" fill="#222"/><path d="M8 30l3.6-9.2c.8-2 2.6-3.3 4.7-3.3h15.4c2.1 0 3.9 1.3 4.7 3.3L40 30v7h-5v-3H13v3H8z" fill="#222"/><circle cx="15" cy="30" r="2.4" fill="#f2b705"/><circle cx="33" cy="30" r="2.4" fill="#f2b705"/><path d="M8 26h32" stroke="#f2b705" stroke-width="1.5" stroke-dasharray="3 3"/></svg>',
  work: '<svg viewBox="0 0 48 48"><path d="M24 6l14 5v9c0 9.5-6.2 16.5-14 19-7.8-2.5-14-9.5-14-19v-9z" fill="#fff"/><path d="M24 15l2.6 5.3 5.8.8-4.2 4.1 1 5.8L24 28.3 18.8 31l1-5.8-4.2-4.1 5.8-.8z" fill="#2f6fd6"/></svg>',
};
const APPS = [['cars', 'My Cars', '#1b8a6b'], ['cab', 'Cab', '#f2b705'], ['work', 'Work', '#2f6fd6']];

export class Phone {
  constructor(game) {
    this.g = game; this.app = 'home'; this.delivery = null; this.cab = null;
    const el = $('#phone');
    if (el) el.addEventListener('click', (e) => { const b = e.target.closest('[data-ph]'); if (b && !b.classList.contains('off')) this.act(b.dataset.ph); });
  }

  // ======================= the UI =======================
  show() { const el = $('#phone'); el.classList.remove('hidden', 'out'); el.classList.remove('pop'); void el.offsetWidth; el.classList.add('pop'); this.render(); }
  hide() { const el = $('#phone'); if (el) el.classList.add('hidden'); this.mapInv = null; }
  open(app = 'home') { this.app = app; this.g.openShop(null, 'phone'); }
  act(a) {
    const g = this.g; const [k, v] = a.split(':');
    if (k === 'app') { this.app = v; g.audio.ui(); this.msg = ''; this.render(); return; }
    if (k === 'home') { this.app = 'home'; g.audio.uiBack(); this.msg = ''; this.render(); return; }
    if (k === 'close') { g.closeShop(); return; }
    let r = '';
    if (k === 'bring') r = this.bring(+v);
    else if (k === 'callcab') r = this.callCab();
    else if (k === 'cancelcab') r = this.cancelCab();
    else if (k === 'redirect') r = this.redirect();
    else if (k === 'skip') { r = this.skipRide(); if (r === 'ok') { g.closeShop(); return; } }
    else if (k === 'off') r = this.clockOff(v);
    else if (k === 'wp') r = this.waypoint(v);
    if (r === 'ok' || (r && r.startsWith('~ok~'))) { g.audio.chime ? g.audio.chime(true) : g.audio.ui(); this.msg = r === 'ok' ? '' : r.slice(4); }
    else if (r) { g.audio.uiBack(); this.msg = r; }
    this.render();
  }
  render() {
    const g = this.g; const el = $('#phone'); if (!el || el.classList.contains('hidden')) return;
    $('#phTime').textContent = g.env.clock();
    $('#phCash').textContent = fmtMoney(g.cash);
    const head = { home: 'LOST ANGELS', cars: 'MY CARS', cab: 'CAB', work: 'WORK' }[this.app];
    $('#phHead').textContent = head; el.dataset.app = this.app;
    const body = $('#phBody');
    if (this.app === 'home') body.innerHTML = `<div class="phGrid">${APPS.map(([k, n, c]) => `<button class="phApp" data-ph="app:${k}"><i style="background:${c}">${ICONS[k]}</i><span>${n}</span></button>`).join('')}</div>` +
      `<div class="phHint">${this.statusLine() || 'Tap an app.'}</div>`;
    else if (this.app === 'cars') body.innerHTML = this.carsHTML();
    else if (this.app === 'work') body.innerHTML = this.workHTML();
    else if (this.app === 'cab') { body.innerHTML = this.cabHTML(); this.cabMap(); }
    const m = $('#phMsg'); if (m) m.innerHTML = this.msg ? fmt(this.msg) : '';
  }
  statusLine() {
    const g = this.g, P = this.where(); const D = this.delivery, C = this.cab; const out = [];
    if (D) out.push(`Your ${D.name} is ${D.self ? 'driving over' : 'on a tow truck'}: ${this.dist(D.self ? D.car : D.truck, P)}.`);
    if (C) out.push(C.state === 'coming' ? `Your cab is ${this.dist(C.car, P)} away.` : C.state === 'waiting' ? 'Your cab is waiting for you.' : 'In a cab.');
    void g; return out.join('<br>');
  }
  dist(car, P) { const d = Math.hypot(car.pos.x - P.x, car.pos.z - P.z); return d >= 1000 ? `${(d / 1000).toFixed(1)} km` : `${Math.round(d / 10) * 10} m`; }
  where() { const g = this.g; return g.playerCar ? g.playerCar.pos : g.player.char.pos; }
  row(title, sub, btn, act, cls = '', img = '') {
    return `<div class="phRow ${cls}">${img}<div class="phTxt"><b>${title}</b><small>${sub}</small></div>${btn ? `<button class="phBtn ${act ? '' : 'off'}" ${act ? `data-ph="${act}"` : ''}>${btn}</button>` : ''}</div>`;
  }
  carsHTML() {
    const g = this.g, D = g.dealer; const rows = [];
    if (!g.save.garage.length) rows.push('<div class="phEmpty">No cars yet. Buy one at <b>Big Deal Autos</b> and it\'ll show up here.</div>');
    g.save.garage.forEach((e, i) => {
      const t = CAR_TYPES[e.type]; const out = D.personal && D.personal.garage === e && g.cars.includes(D.personal) && !(this.delivery && this.delivery.entry === e && !this.delivery.self) ? D.personal : null;
      const img = `<img src="${D.thumb(e.type)}" alt="">`; const chip = `<i class="chip" style="background:#${(e.color >>> 0).toString(16).padStart(6, '0')}"></i>`;
      let sub, btn, act = `bring:${i}`;
      if (this.delivery && this.delivery.entry === e) { sub = this.delivery.self ? 'Driving itself over.' : 'On the tow truck.'; btn = 'ON ITS WAY'; act = ''; }
      else if (out && out === g.playerCar) { sub = 'You\'re driving it.'; btn = ''; act = ''; }
      else if (t.heli) { sub = out ? `Out: ${this.dist(out, this.where())} away.` : 'In the hangar.'; btn = 'HELIPAD'; }
      else if (out) { sub = `${out.dead ? 'Totaled, ' : 'Parked '}${this.dist(out, this.where())} away.`; btn = e.type === 'volt' && !out.dead ? 'CALL IT' : `TOW <small>${fmtMoney(TOW_FEE + (out.dead || e.wrecked ? REPAIR : 0))}</small>`; }
      else { sub = e.wrecked ? 'Totaled. Fixed up on the way.' : 'In the garage.'; btn = e.type === 'volt' ? `CALL IT${e.wrecked ? ` <small>${fmtMoney(REPAIR)}</small>` : ''}` : `TOW <small>${fmtMoney(TOW_FEE + (e.wrecked ? REPAIR : 0))}</small>`; }
      if (this.delivery && this.delivery.entry !== e && act) act = '';
      rows.push(this.row(`${t.name} ${chip}`, sub, btn, act, 'car', img));
    });
    return `<div class="phList">${rows.join('')}</div><div class="phNote">The ${CAR_TYPES.volt.name} drives itself to you for free. Anything else comes on a tow truck. Helicopters wait on the helipad.</div><div id="phMsg"></div>`;
  }
  workHTML() {
    const g = this.g; const rows = []; const Pj = g.police, M = g.medic, T = g.metro;
    if (Pj.onDuty) rows.push(this.row('LAPD · on duty', Pj.mode === 'patrol' ? 'On patrol.' : 'Answering 911 calls.', 'CLOCK OUT', 'off:police', 'on'));
    else rows.push(this.row('LAPD', Pj.s && Pj.s.joined ? 'Off duty. Start a shift at the front desk.' : 'Join up at the police station.', 'WAYPOINT', 'wp:police'));
    if (M.onDuty) rows.push(this.row('EMS · on duty', M.patient ? 'Patient aboard.' : M.call ? 'On a call.' : 'Waiting for a call.', 'CLOCK OUT', 'off:medic', 'on'));
    else rows.push(this.row('EMS', M.s && M.s.joined ? 'Off duty. Start a shift at the hospital desk.' : 'Sign up at the hospital\'s EMS desk.', 'WAYPOINT', 'wp:hospital'));
    if (T.job) rows.push(this.row('Metro · driving', `${T.job.carried} passengers · ${fmtMoney(T.job.earned)} so far.`, 'END SHIFT', 'off:metro', 'on'));
    else rows.push(this.row('Metro', 'Drive a train: ticket machine at any station.', 'WAYPOINT', 'wp:metro'));
    return `<div class="phList">${rows.join('')}</div><div id="phMsg"></div>`;
  }
  cabHTML() {
    const g = this.g, C = this.cab; const dest = g.hud.waypoint; let info, btns;
    if (C && C.state === 'riding') { info = `Riding to your waypoint. Fare so far ${fmtMoney(this.fareNow())}. Tap the map to change where you're going.`; btns = `<button class="phBtn wide" data-ph="redirect">GO HERE INSTEAD</button><button class="phBtn wide alt" data-ph="skip">SKIP THE RIDE</button>`; }
    else if (C) { info = C.state === 'coming' ? `Your cab is ${this.dist(C.car, this.where())} away.` : 'Your cab is waiting. Walk up to it and get in.'; btns = '<button class="phBtn wide alt" data-ph="cancelcab">CANCEL</button>'; }
    else { info = dest ? `About ${fmtMoney(this.estimate(dest))} to the waypoint. A cab comes to you, then takes you there.` : 'Tap the map where you want to go.'; btns = `<button class="phBtn wide ${dest ? '' : 'off'}" ${dest ? 'data-ph="callcab"' : ''}>CALL A CAB</button>`; }
    return `<canvas id="phMap"></canvas><div class="phInfo">${info}</div><div class="phBtns">${btns}</div><div id="phMsg"></div>`;
  }
  cabMap() {
    const g = this.g, c = $('#phMap'); if (!c) return;
    const draw = () => { const r = c.getBoundingClientRect(); const dpr = Math.min(2, devicePixelRatio || 1); c.width = Math.max(200, r.width * dpr); c.height = Math.max(160, r.height * dpr); this.mapInv = g.hud.drawFullMap(c); };
    requestAnimationFrame(draw);
    c.addEventListener('click', (e) => {
      const r = c.getBoundingClientRect(); if (!this.mapInv) return; const [wx, wz] = this.mapInv((e.clientX - r.left) * (c.width / r.width), (e.clientY - r.top) * (c.height / r.height));
      g.hud.waypoint = [wx, wz]; g.hud.routeCache = null; g.audio.checkpoint(); this.msg = ''; this.render();
    });
  }

  // ======================= My Cars: deliveries =======================
  bring(i) {
    const g = this.g, e = g.save.garage[i]; if (!e) return 'No such car.'; const t = CAR_TYPES[e.type];
    if (this.delivery) return 'One delivery at a time.';
    if (t.heli) { const r = g.dealer.deliver(i); return r === 'ok' ? '~ok~Your helicopter is on the helipad by Big Deal Autos. Waypoint set.' : r; }
    const P = this.where(); const D = g.dealer; const out = D.personal && D.personal.garage === e && g.cars.includes(D.personal) ? D.personal : null;
    if (out && out === g.playerCar) return 'You\'re driving it.';
    if (out && !out.dead && Math.hypot(out.pos.x - P.x, out.pos.z - P.z) < 40) return 'It\'s right here.';
    const self = e.type === 'volt' && !(out && out.dead);
    const fee = (self ? 0 : TOW_FEE) + (e.wrecked || (out && out.dead) ? REPAIR : 0); if (g.cash < fee) return `That's ${fmtMoney(fee)}. You need ${fmtMoney(fee - g.cash)} more.`;
    if (g.metro.ride || g.metro.job) return 'Get off the train first.';
    if (self && out) { // the Roadster that's already out somewhere: it just drives over
      this.selfDrive(out, e); return `~ok~Your ${t.name} is on its way.`;
    }
    const sp = this.near(P, self ? 110 : 140, self ? 240 : 280, false); if (!sp) return 'No way through to you right now. Try again in a moment.';
    if (out) { if (out.dead && out.garage) out.garage.wrecked = true; g.removeCar(out); }
    if (self) {
      const r = D.deliver(i, { x: sp.x, z: sp.z, yaw: sp.yaw }); if (r !== 'ok') return r;
      this.selfDrive(D.lastOut, e); return `~ok~Your ${t.name} is driving itself over.`;
    }
    // a tow truck brings anything else
    if (e.wrecked) { e.wrecked = false; } g.addCash(-fee); g.saveGame();
    const truck = this.spawnService('tow', sp); this.fitBoom(truck);
    const r = D.deliver(i, { x: sp.x - Math.sin(sp.yaw) * 8, z: sp.z - Math.cos(sp.yaw) * 8, yaw: sp.yaw }); if (r !== 'ok') { this.release(truck); return r; }
    const car = D.lastOut; const k = g.cars.indexOf(car); if (k >= 0) g.cars.splice(k, 1); // (hooked up: not driving, not colliding; posed behind the truck)
    truck.ai = new AutopilotDriver(g, truck, [P.x, P.z], 'normal');
    this.delivery = { entry: e, name: t.name, self: false, car, truck, best: 1e9, stall: 0, replan: 3, t: 0 };
    return `~ok~A tow truck is bringing your ${t.name}. ${fmtMoney(fee)} paid.`;
  }
  selfDrive(car, e) {
    const g = this.g, P = this.where(); car.driver = 'ai'; car.role = 'service'; car.keep = true; car.sleeping = false; car.wake(); car.hazard = false;
    car.ai = new AutopilotDriver(g, car, [P.x, P.z], 'normal');
    this.delivery = { entry: e, name: car.type.name, self: true, car, best: 1e9, stall: 0, replan: 3, t: 0 };
  }
  spawnService(type, sp) {
    const g = this.g; const car = new g.Vehicle(g, type, CAR_TYPES[type].fixedColor ?? 0xf2b705, sp.x, sp.z, sp.yaw, 0);
    car.role = 'service'; car.keep = true; car.driver = 'ai'; car.sleeping = false; car.wake(); g.cars.push(car); car.vel.copy(car.fwd).multiplyScalar(6);
    const d = new Character(g, randomLook(), sp.x, sp.z, sp.yaw); if (d.slot != null) { d.seatIn(car); car.driverChar = d; } else d.dispose();
    return car;
  }
  // done with a service vehicle: it drives off into traffic and gets tidied away like any other car
  release(car) {
    const g = this.g; if (!car || !g.cars.includes(car)) return; car.keep = false; car.role = 'traffic'; car.hazard = false; car.driver = 'ai';
    const [a, b] = startNodes(g.world, car); car.ai = new TrafficDriver(g, car, a, b, 1);
  }
  // a yellow boom on the bed, a strap and an amber light bar
  fitBoom(truck) {
    const t = truck.type, p = t.prof; const grp = new THREE.Group(); grp.position.y = -truck.comH;
    const yel = new THREE.MeshStandardMaterial({ color: 0xf2a900, roughness: 0.5, metalness: 0.3 }), blk = new THREE.MeshStandardMaterial({ color: 0x222222, roughness: 0.7 });
    const amber = new THREE.MeshStandardMaterial({ color: 0xffa000, emissive: 0xff8a00, emissiveIntensity: 1.2 });
    const bedZ = (t.cabZ ?? -1) - 0.2, tailZ = -t.L / 2; const bh = p.deckH ?? 1;
    const beam = (a, b2, w, mat) => { const d = new THREE.Vector3().subVectors(b2, a); const m = new THREE.Mesh(new THREE.BoxGeometry(w, w, d.length()), mat); m.position.copy(a).addScaledVector(d, 0.5); m.lookAt(b2.x, b2.y, b2.z); grp.add(m); return m; };
    const top = new THREE.Vector3(0, bh + 1.55, bedZ - 0.35), tip = new THREE.Vector3(0, bh + 1.05, tailZ + 0.05);
    for (const sx of [-0.35, 0.35]) beam(new THREE.Vector3(sx, bh, bedZ - 0.35), new THREE.Vector3(sx * 0.4, top.y, top.z), 0.16, yel); // A-frame
    beam(top, tip, 0.18, yel); // the boom, sloping back over the tail
    beam(tip, new THREE.Vector3(0, 0.62, tailZ - 0.32), 0.05, blk); // cable down to the lift
    const lift = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.12, 0.34), blk); lift.position.set(0, 0.5, tailZ - 0.32); grp.add(lift);
    for (const sx of [-0.55, 0.55]) { const fork = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.1, 0.7), yel); fork.position.set(sx, 0.46, tailZ - 0.62); grp.add(fork); }
    const bar = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.12, 0.24), amber); bar.position.set(0, (p.cabH ?? t.H) + 0.08, (p.rf + p.rr) / 2); grp.add(bar);
    truck.model.group.add(grp); truck.boom = grp;
  }
  // the towed car: front wheels up on the lift just behind the truck, rear wheels rolling along behind
  towPose(D, dt) {
    const tr = D.truck, car = D.car, W = this.g.world;
    if (!D.ax) { let fz = -1e9, rz = 1e9; for (const w of car.wheels) { fz = Math.max(fz, w.local.z); rz = Math.min(rz, w.local.z); } D.ax = { fz, rz, wb: fz - rz, over: car.ez - fz }; }
    const { fz, rz, wb, over } = D.ax; const back = tr.ez + over + 0.35; // (its front bumper a hand's width off the truck's tail)
    const ax = tr.pos.x - tr.fwd.x * back, az = tr.pos.z - tr.fwd.z * back;
    if (!D.rear) D.rear = [ax - tr.fwd.x * wb, az - tr.fwd.z * wb];
    let dx = ax - D.rear[0], dz = az - D.rear[1]; const L = Math.hypot(dx, dz) || 1; dx /= L; dz /= L; D.rear = [ax - dx * wb, az - dz * wb];
    const lift = 0.5, pitch = -Math.atan2(lift, wb); const ox = ax - dx * fz, oz = az - dz * fz; const k = -rz / wb; // (how far up the slope the car's origin sits)
    car.quat.setFromEuler(new THREE.Euler(pitch, Math.atan2(dx, dz), 0, 'YXZ'));
    car.pos.set(ox, W.ground(ox, oz) + car.comH + lift * k + 0.02, oz); car.vel.copy(tr.vel); car.angVel.set(0, 0, 0); car.axes(); car.syncVisual(dt);
  }
  updDelivery(dt) {
    const D = this.delivery; if (!D) return; const g = this.g; const P = this.where(); const lead = D.self ? D.car : D.truck; D.t += dt;
    if (!g.cars.includes(lead) || lead.dead) { // wrecked or gone on the way
      if (!D.self) { this.dropTow(D, true); g.hud.help(`The tow truck got wrecked. Your ${D.name} is where it went down.`, 4); }
      else { if (g.cars.includes(D.car)) { D.car.ai = null; D.car.driver = null; D.car.role = 'parked'; } g.hud.help(`Your ${D.name} didn't make it.`, 3); }
      this.delivery = null; return;
    }
    if (D.self && g.playerCar === D.car) { this.delivery = null; return; } // (you met it halfway and jumped in)
    if (!D.self) this.towPose(D, dt);
    const d = Math.hypot(lead.pos.x - P.x, lead.pos.z - P.z);
    // keep coming to wherever you are now; if it's making no headway, hop it closer
    if ((D.replan -= dt) <= 0) { D.replan = 3; const ai = lead.ai; if (ai && ai.dest && Math.hypot(ai.dest[0] - P.x, ai.dest[1] - P.z) > 30) lead.ai = new AutopilotDriver(g, lead, [P.x, P.z], 'normal'); }
    if (d < D.best - 4) { D.best = d; D.stall = 0; } else D.stall += dt;
    if (D.stall > 25 && d > 60) { const sp = this.near(P, 35, 140, true); if (sp) { lead.place(sp.x, sp.z, sp.yaw); lead.ai = new AutopilotDriver(g, lead, [P.x, P.z], 'normal'); D.rear = null; D.stall = 0; D.best = 1e9; } }
    const there = (lead.ai && lead.ai.arrived && d < 45) || (d < 13 && lead.speed < 3);
    if (there) { if (D.self) this.parkDelivered(D); else this.dropTow(D); }
  }
  parkDelivered(D) {
    const g = this.g, car = D.car; car.ai = null; car.driver = null; car.role = 'parked'; car.ctrl.throttle = 0; car.ctrl.brake = 1; this.flash(car);
    g.hud.help(`Your ~y~${D.name}~w~ is here.`, 3); g.audio.chime && g.audio.chime(true); this.delivery = null;
  }
  dropTow(D, wrecked = false) {
    const g = this.g, tr = D.truck, car = D.car; const yaw = Math.atan2(tr.fwd.x, tr.fwd.z);
    const x = tr.pos.x - tr.fwd.x * (tr.ez + car.ez + 1.2), z = tr.pos.z - tr.fwd.z * (tr.ez + car.ez + 1.2);
    car.place(x, z, yaw); if (!g.cars.includes(car)) g.cars.push(car); car.role = 'parked'; car.driver = null; car.keep = true; if (!wrecked) this.flash(car);
    if (!wrecked) { g.hud.help(`Your ~y~${D.name}~w~ is here. The tow truck's off.`, 3); g.audio.chime && g.audio.chime(true); this.release(tr); }
    this.delivery = null;
  }

  // ======================= Cab =======================
  estimate(dest) { const P = this.where(); return Math.round(CAB_BASE + Math.hypot(dest[0] - P.x, dest[1] - P.z) * 1.3 / 1000 * CAB_PER_KM); }
  fareNow() { const C = this.cab; return C ? Math.round(CAB_BASE + (C.dist || 0) / 1000 * CAB_PER_KM) : 0; }
  callCab() {
    const g = this.g; const dest = g.hud.waypoint; if (!dest) return 'Tap the map where you want to go.';
    if (this.cab) return 'You already have a cab.'; if (g.wanted.stars > 0) return 'No cab will stop for you with the cops on your tail.';
    if (g.metro.ride || g.metro.job) return 'You\'re on the train.';
    const P = this.where(); if (Math.hypot(dest[0] - P.x, dest[1] - P.z) < 60) return 'That\'s just round the corner. Walk it!';
    if (g.cash < this.estimate(dest)) return `You'll need about ${fmtMoney(this.estimate(dest))} for that ride.`;
    const sp = this.near(P, 110, 240, false); if (!sp) return 'No cabs around right now. Try again in a moment.';
    const car = this.spawnService('taxi', sp); car.ai = new AutopilotDriver(g, car, [P.x, P.z], 'normal');
    this.cab = { car, dest: [dest[0], dest[1]], state: 'coming', t: 0, best: 1e9, stall: 0, replan: 3, dist: 0 };
    return '~ok~A cab is on its way to you.';
  }
  cancelCab() { const C = this.cab; if (!C || C.state === 'riding') return ''; this.release(C.car); this.cab = null; return '~ok~Cab cancelled.'; }
  redirect() {
    const g = this.g, C = this.cab, dest = g.hud.waypoint; if (!C || C.state !== 'riding' || !dest) return 'Tap the map first.';
    C.dest = [dest[0], dest[1]]; g.autopilot = new AutopilotDriver(g, C.car, C.dest, 'normal'); g.autopilot.taxi = true; return '~ok~Okay, heading there instead.';
  }
  // fast travel: the cab jumps most of the way (the full estimate gets charged)
  skipRide() {
    const g = this.g, C = this.cab; if (!C || C.state !== 'riding' || g.playerCar !== C.car) return 'You need to be in the cab.';
    const sp = this.near({ x: C.dest[0], z: C.dest[1] }, 20, 130, false); if (!sp) return 'Can\'t skip from here.';
    C.dist += Math.hypot(C.dest[0] - C.car.pos.x, C.dest[1] - C.car.pos.z) * 1.3;
    C.car.place(sp.x, sp.z, sp.yaw); C.car.vel.copy(C.car.fwd).multiplyScalar(6); g.focus.set(sp.x, 0, sp.z);
    g.autopilot = new AutopilotDriver(g, C.car, C.dest, 'normal'); g.autopilot.taxi = true; g.rig.yaw = sp.yaw; g.rig.snap && g.rig.snap();
    g.hud.help('~y~Skipped ahead.~w~ Nearly there.', 2.5); return 'ok';
  }
  // on foot by the waiting cab
  footPrompt(ch, input) {
    const g = this.g, C = this.cab; if (!C || C.state !== 'waiting' || g.lockControls > 0) return false; const car = C.car;
    if (Math.hypot(car.pos.x - ch.pos.x, car.pos.z - ch.pos.z) > Math.max(car.ex, car.ez) + 2.2) return false;
    g.hud.prompt(`[F] Get in the ~y~cab~w~ · about ${fmtMoney(this.estimate(C.dest))}`); if (input.hit('KeyF', 'KeyE')) this.enterCab(); return true;
  }
  enterCab() {
    const g = this.g, C = this.cab, car = C.car; const ch = g.player.char;
    car.ai = null; car.role = 'player'; car.driver = 'player'; car.hazard = false; car.wake();
    g.playerCar = car; g.lastCar = car; ch.seatIn(car, -1); ch.visible = true;
    g.rig.setMode('car'); g.rig.yaw = Math.atan2(car.fwd.x, car.fwd.z); g.hud.vehicle('Cab'); g.hud.prompt(''); g.audio.door();
    document.body.classList.add('driving', 'passenger'); g.releaseTouches();
    g.autopilot = new AutopilotDriver(g, car, C.dest, 'normal'); g.autopilot.taxi = true; g.autopilotMode = 'normal'; g.hud.waypoint = [C.dest[0], C.dest[1]]; g.hud.routeCache = null;
    C.state = 'riding'; C.dist = 0;
    g.hud.help(`Sit back. ${g.touch ? '~y~SKIP~w~ jumps ahead, ~y~GET OUT~w~ stops here' : '~y~[Space]~w~ skips the ride, ~y~[F]~w~ gets out early'}.`, 4);
  }
  // you got there (or got out early): pay and the cab goes on its way
  endRide(arrived) {
    const g = this.g, C = this.cab; if (!C) return; const car = C.car; const fare = Math.min(g.cash, this.fareNow());
    if (g.playerCar === car) {
      g.exitCar(true); const ch = g.player.char; const sx = car.pos.x - car.left.x * (car.ex + 0.7), sz = car.pos.z - car.left.z * (car.ex + 0.7);
      if (!g.world.insideBuilding(sx, sz, 0.4)) { ch.pos.set(sx, Math.max(g.world.ground(sx, sz), car.pos.y - car.comH), sz); ch.yaw = Math.atan2(-car.left.x, -car.left.z); } // (out on the curb side)
    }
    document.body.classList.remove('passenger'); if (fare > 0) g.addCash(-fare);
    g.hud.help(arrived ? `~y~Here you go.~w~ Fare ~g~${fmtMoney(fare)}~w~.` : `You hop out. Fare ~g~${fmtMoney(fare)}~w~.`, 3); if (arrived) g.hud.waypoint = null;
    this.release(car); this.cab = null;
  }
  updCab(dt) {
    const C = this.cab; if (!C) return; const g = this.g, car = C.car; const P = this.where(); C.t += dt;
    if (!g.cars.includes(car) || car.dead) { if (C.state === 'riding') document.body.classList.remove('passenger'); else g.hud.help('Your cab got wrecked on the way. Call another.', 3); this.cab = null; return; }
    if (C.state === 'coming') {
      const d = Math.hypot(car.pos.x - P.x, car.pos.z - P.z);
      if ((C.replan -= dt) <= 0) { C.replan = 3; const ai = car.ai; if (ai && ai.dest && Math.hypot(ai.dest[0] - P.x, ai.dest[1] - P.z) > 25) car.ai = new AutopilotDriver(g, car, [P.x, P.z], 'normal'); }
      if (d < C.best - 4) { C.best = d; C.stall = 0; } else C.stall += dt;
      if (C.stall > 25 && d > 60) { const sp = this.near(P, 35, 140, true); if (sp) { car.place(sp.x, sp.z, sp.yaw); car.ai = new AutopilotDriver(g, car, [P.x, P.z], 'normal'); C.stall = 0; C.best = 1e9; } }
      if ((car.ai && car.ai.arrived && d < 40) || (d < 12 && car.speed < 3)) {
        C.state = 'waiting'; C.waitT = 75; car.hazard = true; if (car.ai) car.ai.arrived = true;
        g.hud.help(g.playerCar ? 'Your ~y~cab~w~ is here. Get out and hop in.' : `Your ~y~cab~w~ is here. ${g.touch ? 'Walk up and tap ~y~F~w~' : 'Walk up and press ~y~[F]~w~'} to get in.`, 4); g.audio.honk && g.audio.honk(car.pos, 1);
      }
    } else if (C.state === 'waiting') {
      C.waitT -= dt; const d = Math.hypot(car.pos.x - P.x, car.pos.z - P.z);
      if (C.waitT <= 0 || d > 150) { g.hud.help('Your cab got tired of waiting.', 3); this.release(car); this.cab = null; }
    } else if (C.state === 'riding') {
      if (g.playerCar !== car) { this.endRide(false); return; } // (got out early)
      C.dist += car.speed * dt;
      // wedged somewhere and getting nowhere: the driver finds a way round (the cab hops back onto a road nearby)
      const ap = g.autopilot, rem = ap ? ap.remaining : 0; if (ap && ap.redT > 0) ap.redT -= dt; if (rem < (C.rbest ?? 1e9) - 10) { C.rbest = rem; C.rstall = 0; } else if (!(ap && ap.redT > 0)) C.rstall = (C.rstall || 0) + dt; // (not while it waits at a red)
      if (C.rstall > 14 && car.speed < 2) { const sp = this.near(car.pos, 8, 90, false); if (sp) { car.place(sp.x, sp.z, sp.yaw); g.autopilot = new AutopilotDriver(g, car, C.dest, 'normal'); g.autopilot.taxi = true; g.rig.yaw = sp.yaw; } C.rstall = 0; C.rbest = 1e9; }
    }
  }

  // ======================= Work =======================
  clockOff(which) {
    const g = this.g;
    if (which === 'police') { if (!g.police.onDuty) return 'You\'re not on duty.'; g.police.offDuty(); return '~ok~Clocked out of the LAPD.'; }
    if (which === 'medic') { if (!g.medic.onDuty) return 'You\'re not on duty.'; g.medic.offDuty(); return '~ok~Clocked out of EMS.'; }
    if (which === 'metro') { if (!g.metro.job) return 'You\'re not driving a train.'; g.metro.endShift(); return '~ok~Shift over. You\'re at the nearest station.'; }
    return '';
  }
  waypoint(where) {
    const g = this.g, P = this.where(); let pt = null;
    if (where === 'metro') { let bd = 1e9; for (const st of g.metro.stations) for (const k of [st.kiosk, st.kiosk2]) { if (!k) continue; const d = Math.hypot(k[0] - P.x, k[1] - P.z); if (d < bd) { bd = d; pt = k; } } }
    else { const s = g.world.specials[where]; if (s) pt = s.desk || [s.x, s.z]; }
    if (!pt) return 'Can\'t find it.'; g.hud.waypoint = [pt[0], pt[1]]; g.hud.routeCache = null; return '~ok~Waypoint set.';
  }

  // a spot on a road lane between a and b metres from c (widening the search if it has to)
  near(c, a, b, hidden) { const pop = this.g.population; for (let i = 0; i < 4; i++) { const sp = pop.spawnPoint(a, b, hidden, c); if (sp) return sp; } return pop.spawnPoint(a, b + 150, false, c) || pop.spawnPoint(Math.max(5, a / 3), b + 300, false, c); }
  flash(car) { if (this.haz && this.haz !== car) this.haz.hazard = false; this.haz = car; this.hazT = 10; car.hazard = true; }
  update(dt) {
    this.updDelivery(dt); this.updCab(dt);
    if (this.haz && ((this.hazT -= dt) <= 0 || this.g.playerCar === this.haz)) { this.haz.hazard = false; this.haz = null; }
  }
}
