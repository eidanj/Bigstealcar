// Big Steal Car — gas stations: a forecourt with pumps under a lit canopy, and a little walk-in shop with a clerk
// behind the till. Pull a gun in there and you can rob it (the silent alarm brings the cops); now and then one of
// the city's crooks does the same, and you can be the hero who stops them.
import * as THREE from 'three';
import { CITY } from './config.js';
import { GB } from './world.js';
import * as TX from './textures.js';
import { R, clamp } from './util.js';

const { CURB, LOT } = CITY;
export const BRANDS = [['PETROL PETE', '#c1121f', '#ffffff'], ['GUZZOLINE', '#2a9d8f', '#ffffff'], ['FILL-R-UP', '#ffbe0b', '#141414'], ['GAS & GULP', '#3a0ca3', '#ffffff'], ['OIL BE BACK', '#1d3557', '#ffd166'], ['PUMP DADDY', '#e85d04', '#ffffff']];
const hex = (s) => { const n = parseInt(s.slice(1), 16); return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]; };

// ----- world side: built on a block reserved for it (the west half of its road-facing side) -----
export const GasWorld = {
  pickGasBlocks(R2) {
    const cand = this.blocks.filter((b) => b.kind === 'buildings' && !b.special && !b.diag && !b.alley && !['downtown', 'harbor'].includes(b.district));
    const out = []; for (let t = 0; t < 400 && out.length < 6 && cand.length; t++) { const b = cand[Math.floor(R2() * cand.length)]; if (out.every((o) => Math.hypot(o.cx - b.cx, o.cz - b.cz) > 330)) { b.special = 'gas'; out.push(b); } }
    return out;
  },
  ensureGasMats() {
    if (this.gasGB) return; this.ensureStoreMats(); this.ensureMarketMats();
    this.gasMat = { glow: new THREE.MeshBasicMaterial({ color: 0xa8a294 }), screen: new THREE.MeshBasicMaterial({ color: 0x5fa8c0 }) };
    this.gasGB = { glow: new GB(), screen: new GB() };
  },
  placeGas(b, rects) {
    this.ensureGasMats(); const n = (this.gasN = (this.gasN || 0) + 1); const brand = BRANDS[(n * 5 + b.i * 3 + b.j) % BRANDS.length]; const bc = hex(brand[1]);
    const { cx, cz } = b; const x0 = cx - LOT, x1 = cx - 2, z0 = cz - LOT, gx = (x0 + x1) / 2;
    const G = this.gb;
    // forecourt (concrete apron, oil-stained), with two pump islands under the canopy
    G.asphalt.top(x0, x1, CURB + 0.006, z0, z0 + 15.5, 12);
    const isl = [gx - 5.5, gx + 5.5], zp = z0 + 7.5; const pumps = [];
    for (const ix of isl) {
      G.props.box(ix - 0.7, ix + 0.7, CURB, CURB + 0.2, zp - 2.6, zp + 2.6, [0.75, 0.74, 0.7]);
      for (const dz of [-1.3, 1.3]) {
        const pz = zp + dz; G.props.box(ix - 0.32, ix + 0.32, CURB + 0.2, CURB + 1.85, pz - 0.28, pz + 0.28, bc); G.props.box(ix - 0.34, ix + 0.34, CURB + 1.85, CURB + 2.05, pz - 0.3, pz + 0.3, [0.92, 0.92, 0.9]);
        for (const s of [-1, 1]) { const xs = ix + s * 0.335; this.gasGB.screen.quad(s > 0 ? [xs, CURB + 1.25, pz + 0.18] : [xs, CURB + 1.25, pz - 0.18], s > 0 ? [xs, CURB + 1.25, pz - 0.18] : [xs, CURB + 1.25, pz + 0.18], s > 0 ? [xs, CURB + 1.6, pz - 0.18] : [xs, CURB + 1.6, pz + 0.18], s > 0 ? [xs, CURB + 1.6, pz + 0.18] : [xs, CURB + 1.6, pz - 0.18], [s, 0, 0], 0, 1, 0, 1); }
        G.metal.box(ix - 0.05, ix + 0.05, CURB + 0.7, CURB + 1.4, pz - 0.36, pz - 0.3, [0.2, 0.2, 0.2]); // nozzle
        pumps.push([ix, pz]);
      }
      this.boxCollider(ix - 0.75, ix + 0.75, zp - 2.65, zp + 2.65, 0, CURB + 2.1);
    }
    // canopy on four columns, lit underneath, brand colour fascia
    const ca0 = x0 + 1.5, ca1 = x1 - 1.5, cz0 = z0 + 2.5, cz1 = z0 + 12.5, ch = CURB + 5.2;
    G.props.box(ca0, ca1, ch, ch + 0.25, cz0, cz1, [0.94, 0.94, 0.94]); G.props.box(ca0 - 0.05, ca1 + 0.05, ch + 0.25, ch + 1.0, cz0 - 0.05, cz1 + 0.05, bc);
    for (let lx = ca0 + 2; lx < ca1 - 1; lx += 3.4) for (let lz = cz0 + 1.6; lz < cz1 - 1; lz += 3) this.gasGB.glow.quad([lx - 0.6, ch - 0.01, lz - 0.4], [lx + 0.6, ch - 0.01, lz - 0.4], [lx + 0.6, ch - 0.01, lz + 0.4], [lx - 0.6, ch - 0.01, lz + 0.4], [0, -1, 0], 0, 1, 0, 1);
    for (const px of [isl[0], isl[1]]) for (const pz of [cz0 + 1.2, cz1 - 1.2]) { G.metal.box(px - 0.22, px + 0.22, CURB, ch, pz - 0.22, pz + 0.22, [0.85, 0.86, 0.88]); this.boxCollider(px - 0.25, px + 0.25, pz - 0.25, pz + 0.25, 0, ch); }
    this.props.sign(brand[0], gx, ch + 0.62, cz0 - 0.1, Math.PI, Math.min(ca1 - ca0 - 2, 3 + brand[0].length * 0.9), 0.72, { bg: brand[1], fg: brand[2], size: 70 });
    // price sign by the road
    { const sx = x0 + 1.2, sz = z0 + 0.8; G.metal.box(sx - 0.12, sx + 0.12, CURB, CURB + 4.2, sz - 0.12, sz + 0.12, [0.5, 0.5, 0.52]); this.circleCollider(sx, sz, 0.2, 0, CURB + 4.2, null, true);
      this.props.sign(brand[0], sx, CURB + 5.0, sz - 0.14, Math.PI, 2.8, 0.8, { bg: brand[1], fg: brand[2], size: 56 });
      this.props.sign(`REG ${(4 + (n % 9) / 10 + 0.09).toFixed(2)}`, sx, CURB + 4.3, sz - 0.14, Math.PI, 2.8, 0.6, { bg: '#111', fg: '#ff4d4d', size: 64 }); }
    // the shop: glass front with a door, counter + till, shelves of snacks, a fridge wall
    const kx0 = x0 + 2.5, kx1 = x1 - 2.5, kz0 = z0 + 16.5, kz1 = z0 + 26, kh = CURB + 4.2, t = 0.3, dw = 2.2, gxk = (kx0 + kx1) / 2;
    const F = this.facade.stucco; const tint = [0.96, 0.95, 0.92];
    const wall = (ax0, ax1, ay0, ay1, az0, az1) => { F.gb.sides(ax0, ax1, ay0, ay1, az0, az1, F.tw, F.th, tint, ay0 - CURB); this.boxCollider(ax0, ax1, az0, az1, 0, ay1); };
    wall(kx0, kx1, CURB, kh, kz1 - t, kz1); wall(kx0, kx0 + t, CURB, kh, kz0, kz1); wall(kx1 - t, kx1, CURB, kh, kz0, kz1);
    // front: low wall + glass, gap for the door
    for (const [a, c] of [[kx0, gxk - dw / 2], [gxk + dw / 2, kx1]]) { wall(a, c, CURB, CURB + 0.6, kz0, kz0 + t); const gm = new THREE.Mesh(new THREE.PlaneGeometry(c - a, 2.4), this.storeMat.glass); gm.position.set((a + c) / 2, CURB + 1.8, kz0 + 0.05); gm.rotation.y = Math.PI; this.root.add(gm); this.boxCollider(a, c, kz0, kz0 + t, 0, CURB + 3.1); }
    F.gb.sides(kx0, kx1, CURB + 3.0, kh, kz0, kz0 + t, F.tw, F.th, tint, 3.0);
    this.gb.roof.top(kx0, kx1, kh, kz0, kz1, 4, [0.62, 0.62, 0.62]); G.props.box(kx0 - 0.1, kx1 + 0.1, kh - 1.0, kh, kz0 - 0.15, kz0, bc);
    this.props.sign(brand[0] === 'GAS & GULP' ? 'GULP MART' : 'MINI MART', gxk, kh - 0.5, kz0 - 0.2, Math.PI, 5, 0.75, { bg: brand[1], fg: brand[2], size: 60 });
    const P = this.storeGB, ix0 = kx0 + t + 0.01, ix1 = kx1 - t - 0.01, iz0 = kz0 + t + 0.01, iz1 = kz1 - t - 0.01;
    P.floor.top(ix0, ix1, CURB + 0.02, iz0, iz1, 2.5);
    P.ceil.quad([ix0, kh - 0.02, iz0], [ix1, kh - 0.02, iz0], [ix1, kh - 0.02, iz1], [ix0, kh - 0.02, iz1], [0, -1, 0], 0, (ix1 - ix0) / 3, 0, (iz1 - iz0) / 3);
    this.storeGB.plaster && this.storeGB.plaster.quad([ix0, CURB, iz1], [ix1, CURB, iz1], [ix1, kh, iz1], [ix0, kh, iz1], [0, 0, -1], 0, 1, 0, 1);
    // counter on the east side, facing the door
    const tx0 = ix1 - 3.4, tx1 = ix1 - 0.2, tz0 = iz0 + 1.6, tz1 = iz0 + 2.4;
    G.props.box(tx0, tx1, CURB, CURB + 1.0, tz0, tz1, [0.55, 0.36, 0.22]); G.props.box(tx0 - 0.02, tx1 + 0.02, CURB + 1.0, CURB + 1.05, tz0 - 0.02, tz1 + 0.02, [0.85, 0.85, 0.83]); this.boxCollider(tx0, tx1, tz0, tz1, 0, CURB + 1.05);
    G.props.box(tx0 + 0.4, tx0 + 0.85, CURB + 1.05, CURB + 1.35, tz0 + 0.1, tz0 + 0.5, [0.15, 0.15, 0.17]); // the till
    G.props.box(ix1 - 0.5, ix1, CURB + 1.2, CURB + 2.6, tz1 + 0.6, iz1 - 1, [0.6, 0.6, 0.62]); // cigarettes and lottery behind the counter
    // snack shelves and the fridge wall
    const M = this.marketGB;
    for (let k = 0; k < 2; k++) { const sx = ix0 + 1.6 + k * 2.3; const sz0 = iz0 + 2.2, sz1 = iz1 - 1.6; G.props.box(sx - 0.45, sx + 0.45, CURB, CURB + 0.12, sz0, sz1, [0.3, 0.3, 0.32]);
      M.shelf[k % 3].quad([sx - 0.46, CURB + 0.12, sz1], [sx - 0.46, CURB + 0.12, sz0], [sx - 0.46, CURB + 1.6, sz0], [sx - 0.46, CURB + 1.6, sz1], [-1, 0, 0], 0, (sz1 - sz0) / 2.5, 0, 1);
      M.shelf[(k + 1) % 3].quad([sx + 0.46, CURB + 0.12, sz0], [sx + 0.46, CURB + 0.12, sz1], [sx + 0.46, CURB + 1.6, sz1], [sx + 0.46, CURB + 1.6, sz0], [1, 0, 0], 0, (sz1 - sz0) / 2.5, 0, 1);
      G.props.box(sx - 0.45, sx + 0.45, CURB + 1.6, CURB + 1.65, sz0, sz1, [0.85, 0.85, 0.85]); this.boxCollider(sx - 0.46, sx + 0.46, sz0, sz1, 0, CURB + 1.65); }
    M.fridge.quad([ix1 - 3.6, CURB, iz1 - 0.55], [ix0 + 0.2, CURB, iz1 - 0.55], [ix0 + 0.2, CURB + 2.3, iz1 - 0.55], [ix1 - 3.6, CURB + 2.3, iz1 - 0.55], [0, 0, -1], 0, (ix1 - 3.8 - ix0) / 8, 0, 1);
    G.props.box(ix0 + 0.2, ix1 - 3.6, CURB + 2.3, kh - 0.5, iz1 - 0.6, iz1, [0.9, 0.9, 0.92]); this.boxCollider(ix0 + 0.2, ix1 - 3.6, iz1 - 0.6, iz1, 0, kh);
    this.buildings.push({ x0: kx0, z0: kz0, x1: kx1, z1: kz1, h: 4.2, style: 'store' });
    const st = { name: brand[0], color: brand[1], x: gxk, z: kz0 - 2, door: [gxk, kz0], x0: ix0, x1: ix1, z0: iz0, z1: iz1, roofY: kh, till: [(tx0 + tx1) / 2, tz0 - 0.9], clerk: [(tx0 + tx1) / 2, tz1 + 0.75], light: [gxk, kh - 0.7, (kz0 + kz1) / 2], pumps, fore: [x0, z0, x1, z0 + 15.5], robbedT: -1e9 };
    (this.specials.gas || (this.specials.gas = [])).push(st);
    return [[x1 + 1, cz - LOT, cx + LOT, cz + LOT], [cx - LOT, kz1 + 1, x1 + 1, cz + LOT]];
  },
  finishGas() {
    if (!this.gasGB) return;
    for (const k of ['glow', 'screen']) { const gb = this.gasGB[k]; if (gb.empty) continue; const m = new THREE.Mesh(gb.build(), this.gasMat[k]); this.root.add(m); }
  },
};

// ----- game side: the clerks, robbing the till (you), and the city's own crooks having a go -----
export class GasStations {
  constructor(g) {
    this.g = g; this.list = g.world.specials.gas || []; this.rob = null; this.npcT = 70 + Math.random() * 60; this.npc = null;
  }
  // clerks are spawned with the other shop staff (see main)
  stationAt(x, z) { for (const s of this.list) if (x > s.x0 - 0.2 && x < s.x1 + 0.2 && z > s.z0 - 0.2 && z < s.z1 + 0.2) return s; return null; }
  nearest(x, z) { let b = null, bd = 1e9; for (const s of this.list) { const d = Math.hypot(s.x - x, s.z - z); if (d < bd) { bd = d; b = s; } } return [b, bd]; }
  // called from the player's on-foot update: returns true if it took the prompt
  footPrompt(ch, input) {
    const g = this.g, st = this.stationAt(ch.pos.x, ch.pos.z); if (!st || !st.clerkCh) { if (this.rob) this.abort('You ran off. The clerk is ~y~calling the cops~w~ anyway.'); return false; }
    const d = Math.hypot(ch.pos.x - st.clerk[0], ch.pos.z - st.clerk[1]); const w = g.weapons.w; const gun = w && !w.melee && !w.throw;
    if (this.rob) { this.robTick(st, d, gun); return true; }
    if (d > 4.2) return false;
    const fresh = g.t - st.robbedT > 240;
    if (!gun) { g.hud.prompt(fresh ? `~y~${st.name}~w~ mini mart · get a ~r~gun~w~ out to rob it` : 'The till is still empty from the last robbery.'); return true; }
    if (!fresh) { g.hud.prompt('"We just got robbed! There\'s nothing left!"'); return true; }
    g.hud.prompt('[F] ~r~Rob~w~ the till'); if (input.hit('KeyF', 'KeyE') && g.lockControls <= 0) this.start(st);
    return true;
  }
  start(st) {
    const g = this.g; this.rob = { st, t: 0, alarm: false, take: Math.round(900 + Math.random() * 2600) };
    const c = st.clerkCh; c.surrenderPose = true; g.audio.ui && g.audio.ui(); g.hud.help('~r~"Empty the till!"~w~ Keep your gun on the clerk.', 2.5);
  }
  robTick(st, d, gun) {
    const g = this.g, r = this.rob; r.t += 1 / 60; const need = 7;
    if (!gun || d > 7) { this.abort('You lowered the gun. The clerk hit the ~r~alarm~w~.'); return; }
    if (!r.alarm && r.t > 2.2) { r.alarm = true; g.wanted.crime(60, '~r~Silent alarm!~w~ The cops are on their way.', { direct: true, type: 'robbery', x: st.x, z: st.z }); }
    const pct = Math.min(1, r.t / need); const bar = '|'.repeat(Math.round(pct * 20)).padEnd(20, '.');
    g.hud.prompt(`Bagging the cash... ~g~[${bar}]~w~`);
    if (r.t >= need) { st.robbedT = g.t; g.addCash(r.take, 'robbery'); g.hud.help(`You got away with ~g~$${r.take.toLocaleString()}~w~ from ${st.name}. Now ~r~lose the cops~w~.`, 3.5); g.audio.cash && g.audio.cash(); this.release(st); this.rob = null; g.stats.robberies = (g.stats.robberies || 0) + 1; }
  }
  abort(msg) { const r = this.rob; if (!r) return; if (!r.alarm) this.g.wanted.crime(40, null, { direct: true, type: 'robbery', x: r.st.x, z: r.st.z }); r.st.robbedT = this.g.t - 180; this.g.hud.help(msg, 3); this.release(r.st); this.rob = null; }
  release(st) { if (st.clerkCh) st.clerkCh.surrenderPose = false; }
  update(dt) {
    const g = this.g; if (g.state !== 'play') return;
    for (const st of this.list) { const c = st.clerkCh; if (!c) continue; c.surrender = !!c.surrenderPose || !!st.npcRob; }
    this.npcRobberies(dt);
  }
  // one of the city's crooks walks in, holds the place up and runs for it; stop them for a reward
  npcRobberies(dt) {
    const g = this.g, P = g.peds; const f = g.focus;
    if (this.npc) {
      const N = this.npc, ch = N.ch, st = N.st; N.t += dt;
      if (!P.list.includes(ch) || ch.health <= 0 || ch.state !== 'walk' && N.phase !== 'down') {
        if (N.phase !== 'done') { // knocked down or worse: the hero bonus, if it was you
          if (N.phase === 'run' || N.phase === 'rob') { const near = Math.hypot(g.player.char.pos.x - ch.pos.x, g.player.char.pos.z - ch.pos.z) < 25 || g.playerCar; if (near) { g.addCash(500, 'hero'); g.hud.help(`You stopped the ${st.name} robber. Reward: ~g~$500~w~.`, 3); } }
          N.phase = 'done'; st.npcRob = false;
        }
        if (!P.list.includes(ch) || N.t > 200) this.npc = null; return;
      }
      const B = ch.brain;
      if (N.phase === 'walk') { // stroll to the door, then in to the counter
        const tgt = Math.hypot(ch.pos.x - st.door[0], ch.pos.z - st.door[1]) > 1.2 && !this.stationAt(ch.pos.x, ch.pos.z) ? st.door : st.till;
        B.mode = 'goto'; B.goto = tgt; if (Math.hypot(ch.pos.x - st.till[0], ch.pos.z - st.till[1]) < 1.0) { N.phase = 'rob'; N.t = 0; st.npcRob = true; ch.armed = true;
          if (Math.hypot(st.x - f.x, st.z - f.z) < 160) g.hud.help(`~r~Robbery in progress~w~ at ${st.name}! Stop the robber for a ~g~reward~w~.`, 3.5);
          g.audio.stealAlarm && g.audio.stealAlarm(new THREE.Vector3(st.x, 1, st.z)); }
        if (N.t > 60) { N.phase = 'done'; this.npc = null; }
      } else if (N.phase === 'rob') {
        B.mode = 'holdup'; B.aimAt = st.clerkCh; if (N.t > 6) { N.phase = 'run'; N.t = 0; st.npcRob = false; st.robbedT = g.t; B.mode = 'flee'; B.t = 0; ch.panic = 0; ch.suspect = ch.suspect || { type: 'robbery' };
          const cop = g.cars.find((c) => c.role === 'police' && !c.dead && c.ai && !c.ai.suspect && Math.hypot(c.pos.x - st.x, c.pos.z - st.z) < 300);
          if (cop) P.becomeSuspect(ch, cop, `The ~b~police~w~ are after the ${st.name} robber.`); }
      } else if (N.phase === 'run') { if (N.t > 40) { N.phase = 'done'; this.npc = null; } }
      return;
    }
    this.npcT -= dt; if (this.npcT > 0) return; this.npcT = 110 + Math.random() * 150;
    const cands = this.list.filter((s) => { const d = Math.hypot(s.x - f.x, s.z - f.z); return d > 40 && d < 230 && g.t - s.robbedT > 240 && !(this.rob && this.rob.st === s); });
    if (!cands.length) return; const st = cands[Math.floor(Math.random() * cands.length)];
    // the robber comes round the corner, out of sight
    let sx = st.door[0] + (Math.random() < 0.5 ? -1 : 1) * 14, sz = st.door[1] - 18; if (g.world.blocked(sx, sz, 0.5)) { sx = st.door[0]; sz = st.door[1] - 20; }
    const ch = P.spawnCriminal(sx, sz); if (!ch) return; ch.keep = true; ch.brain.mode = 'goto'; ch.brain.goto = st.door;
    this.npc = { ch, st, t: 0, phase: 'walk' };
  }
}
