// Big Steal Car — the Lost Angels Metro. An elevated loop above the streets (concrete viaduct on pillars, ballast,
// sleepers, two running rails and a third rail), nine stations with platforms, canopies and lift towers, trains
// that run the loop on their own, and the Train Conductor job: drive a train yourself, stop at the platforms and
// earn $50 for every passenger who gets on — or only $10 a head if you drive badly (speeding, slamming the
// brakes, stopping off the mark, running late, skipping a station).
import * as THREE from 'three';
import { CITY } from './config.js';
import * as TX from './textures.js';
import { Character } from './humans.js';
import { randomLook } from './peds.js';
import { clamp, damp, fmtMoney } from './util.js';

const { P, HALF } = CITY;
export const DECK = 9;                // top of the viaduct deck (clears trucks, signal arms and streetlights)
const FLOOR = DECK + 1.05;            // platform and car-floor height
const RC = 40;                        // corner radius
const CAR_L = 17, GAP = 0.7, NCARS = 3; const TRAIN_L = NCARS * CAR_L + (NCARS - 1) * GAP;
const VMAX = 26, VCURVE = 13.5;       // m/s
const PLAT = 58;                      // platform length
const STEPS = 42, TREAD = 0.3;        // station stairs: 42 steps of 0.3 m up to the platform
const gx = (k) => k * P - HALF;
const LOOP = [[1, 9], [13, 9], [13, 3], [1, 3]]; // corners, in the direction of travel
// [name, side (0: corner0->1 ...), grid position of the platform centre along that side]
const STATIONS = [['Inglewould', 0, 4.5], ['Union Station', 0, 9.5], ['Arts District', 1, 7.5], ['Echo Valley', 1, 4.5], ["Hollywoodn't", 2, 10.5], ['Beverly Heights', 2, 6.5], ['Westwould', 2, 2.5], ['Venus Beach', 3, 4.5], ['Santa Monique', 3, 7.5]];
const PAY_GOOD = 50, PAY_BAD = 10;
const FARE = 5;                       // a ride on the metro, any distance

// ---------------- the track: a closed path sampled every ~2 m ----------------
function buildPath() {
  const C = LOOP.map(([k, l]) => [gx(k), gx(l)]); const n = C.length; const X = [], Z = [], CUR = [];
  const corner = (i) => { const p0 = C[(i + n - 1) % n], p1 = C[i], p2 = C[(i + 1) % n]; const a = [p1[0] - p0[0], p1[1] - p0[1]], b = [p2[0] - p1[0], p2[1] - p1[1]]; const la = Math.hypot(...a), lb = Math.hypot(...b); const din = [a[0] / la, a[1] / la], dout = [b[0] / lb, b[1] / lb]; return { p1, din, dout, tin: [p1[0] - din[0] * RC, p1[1] - din[1] * RC], tout: [p1[0] + dout[0] * RC, p1[1] + dout[1] * RC] }; };
  for (let i = 0; i < n; i++) {
    const c = corner(i), nx = corner((i + 1) % n);
    const cc = [c.tin[0] + c.dout[0] * RC, c.tin[1] + c.dout[1] * RC]; let a0 = Math.atan2(c.tin[1] - cc[1], c.tin[0] - cc[0]), a1 = Math.atan2(c.tout[1] - cc[1], c.tout[0] - cc[0]); let da = a1 - a0; while (da > Math.PI) da -= Math.PI * 2; while (da < -Math.PI) da += Math.PI * 2;
    for (let k = 0; k < 24; k++) { const a = a0 + da * (k / 24); X.push(cc[0] + Math.cos(a) * RC); Z.push(cc[1] + Math.sin(a) * RC); CUR.push(1); }
    const L = Math.hypot(nx.tin[0] - c.tout[0], nx.tin[1] - c.tout[1]); const m = Math.max(1, Math.round(L / 2));
    for (let k = 0; k < m; k++) { X.push(c.tout[0] + (nx.tin[0] - c.tout[0]) * (k / m)); Z.push(c.tout[1] + (nx.tin[1] - c.tout[1]) * (k / m)); CUR.push(0); }
  }
  const N = X.length; const S = new Float32Array(N + 1); for (let i = 1; i <= N; i++) S[i] = S[i - 1] + Math.hypot(X[i % N] - X[i - 1], Z[i % N] - Z[i - 1]);
  return { X: Float32Array.from(X), Z: Float32Array.from(Z), CUR: Uint8Array.from(CUR), S, N, L: S[N], corners: C.map((_, i) => corner(i)) };
}
function locate(T, s) { s = ((s % T.L) + T.L) % T.L; let lo = 0, hi = T.N; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (T.S[m] <= s) lo = m; else hi = m; } return [lo, (s - T.S[lo]) / (T.S[lo + 1] - T.S[lo] || 1)]; }
function posAt(T, s, out) { const [i, f] = locate(T, s); const j = (i + 1) % T.N; out.x = T.X[i] + (T.X[j] - T.X[i]) * f; out.z = T.Z[i] + (T.Z[j] - T.Z[i]) * f; return out; }
function limitAt(T, s) { const [i] = locate(T, s); return T.CUR[i] ? VCURVE : VMAX; }
const wrapD = (T, d) => ((d % T.L) + T.L) % T.L; // forward distance along the loop

// ---------------- building it into the world (called by World.build, before the meshes are finished) ----------------
export function buildMetro(W, R) {
  const T = buildPath(); const gbT = W.gb.track = new (W.gb.top.constructor)(); const gbP = W.gb.props, gbM = W.gb.metal;
  const conc = [0.74, 0.73, 0.7], dark = [0.55, 0.54, 0.52], railC = [0.6, 0.62, 0.66];
  // a ribbon of quads between two centre points a and b, from offset o0 to o1 (left negative) at height y, facing up/down
  const flat = (gb, ax, az, bx, bz, o0, o1, y, col, up = true, uv = null) => {
    const dx = bx - ax, dz = bz - az, l = Math.hypot(dx, dz) || 1; const nx = dz / l, nz = -dx / l; // right-hand normal
    const p = (x, z, o) => [x + nx * o, y, z + nz * o];
    const a0 = p(ax, az, o0), a1 = p(ax, az, o1), b0 = p(bx, bz, o0), b1 = p(bx, bz, o1);
    const [u0, u1, v0, v1] = uv || [0, 1, 0, 1];
    if (up) gb.quad(a1, a0, b0, b1, [0, 1, 0], u1, u0, v0, v1, col); else gb.quad(a0, a1, b1, b0, [0, -1, 0], 0, 1, 0, 1, col);
  };
  const side = (gb, ax, az, bx, bz, o, y0, y1, sgn, col) => { // vertical face at offset o facing sgn (+1 right, -1 left)
    const dx = bx - ax, dz = bz - az, l = Math.hypot(dx, dz) || 1; const nx = dz / l, nz = -dx / l; const A = [ax + nx * o, az + nz * o], B = [bx + nx * o, bz + nz * o];
    if (sgn > 0) gb.quad([A[0], y0, A[1]], [B[0], y0, B[1]], [B[0], y1, B[1]], [A[0], y1, A[1]], [nx, 0, nz], 0, 1, 0, 1, col);
    else gb.quad([B[0], y0, B[1]], [A[0], y0, A[1]], [A[0], y1, A[1]], [B[0], y1, B[1]], [-nx, 0, -nz], 0, 1, 0, 1, col);
  };
  // deck segments: the straights in one piece each, the curves in short pieces
  const segs = []; { let i0 = 0; for (let i = 1; i <= T.N; i++) { const ii = i % T.N; const brk = T.CUR[ii] || T.CUR[i - 1] || i === T.N; if (brk) { segs.push([i0, i]); i0 = i; } } }
  let vAcc = 0;
  for (const [i, j] of segs) {
    const ax = T.X[i % T.N], az = T.Z[i % T.N], bx = T.X[j % T.N], bz = T.Z[j % T.N]; const L = Math.hypot(bx - ax, bz - az); if (L < 0.01) continue;
    const v0 = vAcc / 0.9, v1 = (vAcc + L) / 0.9; vAcc += L;
    flat(gbT, ax, az, bx, bz, -2.0, 2.0, DECK + 0.02, [1, 1, 1], true, [0, 1, v0, v1]);                 // ballast, sleepers, rails' bed
    flat(gbP, ax, az, bx, bz, -2.6, -2.0, DECK, conc); flat(gbP, ax, az, bx, bz, 2.0, 2.6, DECK, conc); // walkways
    flat(gbP, ax, az, bx, bz, -2.6, 2.6, DECK - 1.2, dark, false);                                      // underside
    side(gbP, ax, az, bx, bz, -2.6, DECK - 1.2, DECK + 0.75, -1, conc); side(gbP, ax, az, bx, bz, 2.6, DECK - 1.2, DECK + 0.75, 1, conc); // girder + parapet outside
    side(gbP, ax, az, bx, bz, -2.45, DECK, DECK + 0.75, 1, conc); side(gbP, ax, az, bx, bz, 2.45, DECK, DECK + 0.75, -1, conc);         // parapet inside
    flat(gbP, ax, az, bx, bz, -2.6, -2.45, DECK + 0.75, conc); flat(gbP, ax, az, bx, bz, 2.45, 2.6, DECK + 0.75, conc);                  // parapet tops
    for (const o of [-0.72, 0.72]) { flat(gbM, ax, az, bx, bz, o - 0.04, o + 0.04, DECK + 0.2, railC); side(gbM, ax, az, bx, bz, o - 0.04, DECK + 0.02, DECK + 0.2, -1, railC); side(gbM, ax, az, bx, bz, o + 0.04, DECK + 0.02, DECK + 0.2, 1, railC); }
    flat(gbP, ax, az, bx, bz, 1.25, 1.45, DECK + 0.24, [0.85, 0.7, 0.15]);                              // third rail cover
  }
  // the deck and its parapets are solid all the way round (the curves in short overlapping pieces)
  const strip = (ax, az, bx, bz, o0, o1, y0, y1, ext = 0) => {
    const dx = bx - ax, dz = bz - az, l = Math.hypot(dx, dz) || 1; const ux = dx / l, uz = dz / l, nx = uz, nz = -ux;
    ax -= ux * ext; az -= uz * ext; bx += ux * ext; bz += uz * ext;
    const P = [[ax + nx * o0, az + nz * o0], [bx + nx * o0, bz + nz * o0], [bx + nx * o1, bz + nz * o1], [ax + nx * o1, az + nz * o1]];
    if (Math.abs(ux) < 1e-4 || Math.abs(uz) < 1e-4) { const xs = P.map((q) => q[0]), zs = P.map((q) => q[1]); return W.boxCollider(Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs), y0, y1); }
    return W.polyCollider(P, y0, y1);
  };
  for (const [i, j] of segs) {
    const ax = T.X[i % T.N], az = T.Z[i % T.N], bx = T.X[j % T.N], bz = T.Z[j % T.N]; if (Math.hypot(bx - ax, bz - az) < 0.01) continue; const e = T.CUR[i % T.N] ? 0.3 : 0;
    strip(ax, az, bx, bz, -2.6, 2.6, DECK - 1.2, DECK + 0.02, e);
    strip(ax, az, bx, bz, -2.6, -2.45, DECK - 1.2, DECK + 0.75, e); strip(ax, az, bx, bz, 2.45, 2.6, DECK - 1.2, DECK + 0.75, e);
  }
  // stations
  const stations = STATIONS.map(([name, sideI, at], idx) => {
    const c0 = T.corners[sideI].p1, c1 = T.corners[(sideI + 1) % LOOP.length].p1; const dx = Math.sign(c1[0] - c0[0]), dz = Math.sign(c1[1] - c0[1]);
    const x = dx ? gx(at) : c0[0], z = dz ? gx(at) : c0[1];
    let best = 0, bd = 1e9; for (let i = 0; i < T.N; i++) { const d = Math.hypot(T.X[i] - x, T.Z[i] - z); if (d < bd) { bd = d; best = i; } }
    const s = T.S[best]; return { name, idx, x, z, s, tx: dx, tz: dz, waiting: R.int(3, 11), chars: [], stop: s + TRAIN_L / 2 };
  });
  for (const st of stations) {
    const { x, z, tx, tz } = st; const nx = tz, nz = -tx; // right of travel
    // a box given in this station's frame: along the track a0..a1, out to the side o0..o1 (both orders fine)
    const aabb = (a0, a1, o0, o1) => { const X0 = x + tx * a0 + nx * o0, X1 = x + tx * a1 + nx * o1, Z0 = z + tz * a0 + nz * o0, Z1 = z + tz * a1 + nz * o1; return [Math.min(X0, X1), Math.max(X0, X1), Math.min(Z0, Z1), Math.max(Z0, Z1)]; };
    const abox = (a0, a1, o0, o1, y0, y1, top = true) => { const [X0, X1, Z0, Z1] = aabb(a0, a1, o0, o1); const c = W.boxCollider(X0, X1, Z0, Z1, y0, y1); if (!top) c.noTop = true; return c; };
    const wbox = (gb, a0, a1, o0, o1, y0, y1, col) => { const [X0, X1, Z0, Z1] = aabb(a0, a1, o0, o1); gb.box(X0, X1, y0, y1, Z0, Z1, col); };
    // a sloping balustrade panel up the stairs (both faces): from along a0 (height 0) to a1 (height h), at side offset o, t thick, k tall
    const slant = (gb, a0, a1, o, t, h, k, col) => {
      for (const f of [-1, 1]) { // the face at o + f·t/2 looks along f·n; (A,B,C,D) going up the stairs winds to face -n
        const oo = o + f * t / 2; const p = (a, y) => [x + tx * a + nx * oo, y, z + tz * a + nz * oo]; const A = p(a0, 0.9), B = p(a1, h + 0.9), C = p(a1, h + k), D = p(a0, k);
        if (f < 0) gb.quad(A, B, C, D, [-nx, 0, -nz], 0, 1, 0, 1, col); else gb.quad(B, A, D, C, [nx, 0, nz], 0, 1, 0, 1, col);
      }
    };
    const ax = x - tx * PLAT / 2, az = z - tz * PLAT / 2, bx = x + tx * PLAT / 2, bz = z + tz * PLAT / 2;
    for (const sg of [-1, 1]) {
      const o0 = sg * 2.05, o1 = sg * 5.3; const lo = Math.min(o0, o1), hi = Math.max(o0, o1);
      flat(W.gb.top, ax, az, bx, bz, lo, hi, FLOOR, [0.88, 0.87, 0.85]); flat(gbP, ax, az, bx, bz, lo, hi, FLOOR - 0.45, dark, false);
      side(gbP, ax, az, bx, bz, sg * 2.05, FLOOR - 0.45, FLOOR, -sg, [0.8, 0.8, 0.78]); 
      flat(gbP, ax, az, bx, bz, sg > 0 ? 2.05 : -2.6, sg > 0 ? 2.6 : -2.05, FLOOR + 0.006, [0.95, 0.8, 0.1]); // tactile yellow edge
      // canopy
      flat(gbP, x - tx * 22, z - tz * 22, x + tx * 22, z + tz * 22, Math.min(sg * 1.9, sg * 5.6), Math.max(sg * 1.9, sg * 5.6), FLOOR + 3.4, [0.9, 0.9, 0.9]);
      flat(gbP, x - tx * 22, z - tz * 22, x + tx * 22, z + tz * 22, Math.min(sg * 1.9, sg * 5.6), Math.max(sg * 1.9, sg * 5.6), FLOOR + 3.25, [0.7, 0.7, 0.72], false);
      for (let k = -20; k <= 20; k += 8) { const px = x + tx * k + nx * sg * 5.0, pz = z + tz * k + nz * sg * 5.0; gbM.box(px - 0.08, px + 0.08, FLOOR, FLOOR + 3.3, pz - 0.08, pz + 0.08, [1, 1, 1]); }
      for (const k of [-12, 4]) { const px = x + tx * k + nx * sg * 4.4, pz = z + tz * k + nz * sg * 4.4; const w = 1.2; gbP.box(px - (tx ? w : 0.25), px + (tx ? w : 0.25), FLOOR + 0.42, FLOOR + 0.5, pz - (tz ? w : 0.25), pz + (tz ? w : 0.25), [0.3, 0.45, 0.6]); }
      W.props.sign(`METRO · ${st.name.toUpperCase()}`, x + nx * sg * 1.95, FLOOR + 2.9, z + nz * sg * 1.95, Math.atan2(-nx * sg, -nz * sg), Math.min(14, 3.5 + st.name.length * 0.62), 0.9, { bg: '#1d3557', fg: '#ffffff', border: '#d62828' });
      // a staircase in the parking strip up to a landing that joins the platform, and a ticket machine at its foot
      const S0 = PLAT / 2 - 4.2, S1 = PLAT / 2 - 1.8, RUN = STEPS * TREAD, SB = S0 - RUN, OI = 7.5, OO = 9.9; // (lateral span of the stairs)
      const rise = FLOOR / STEPS;
      for (let k = 0; k < STEPS; k++) wbox(gbP, SB + k * TREAD, SB + (k + 1) * TREAD, sg * OI, sg * OO, 0, (k + 1) * rise, k % 2 ? [0.78, 0.77, 0.74] : [0.74, 0.73, 0.7]);
      W.addRamp(x + tx * SB + nx * sg * (OI + OO) / 2, z + tz * SB + nz * sg * (OI + OO) / 2, Math.atan2(tx, tz), OO - OI, RUN, FLOOR, 0, 'stairs');
      // balustrades up both sides (solid, in pieces that follow the slope) and a wall under the top step
      for (const o of [OI, OO]) {
        const o0 = sg * (o === OI ? o - 0.15 : o), o1 = sg * (o === OI ? o : o + 0.15);
        for (let k = 0; k < 6; k++) { const a0 = SB + RUN * k / 6, a1 = SB + RUN * (k + 1) / 6; abox(a0, a1, o0, o1, 0, FLOOR * (k + 1) / 6 + 1.0); }
        slant(gbM, SB, S0, sg * o, 0.06, FLOOR, 1.0, [0.55, 0.58, 0.62]);
        for (let k = 0; k <= 6; k++) { const a = SB + RUN * k / 6 - (k === 6 ? 0.06 : 0), hh = FLOOR * k / 6; wbox(gbM, a, a + 0.06, sg * (o - 0.03), sg * (o + 0.03), hh, hh + 0.95, [0.55, 0.58, 0.62]); }
      }
      abox(S0 - 0.15, S0, sg * OI, sg * OO, 0, FLOOR - 0.35, false);
      // the landing between the top of the stairs and the platform
      flat(gbP, x + tx * S0, z + tz * S0, x + tx * S1, z + tz * S1, Math.min(sg * 5.3, sg * OO), Math.max(sg * 5.3, sg * OO), FLOOR, [0.85, 0.85, 0.83]);
      flat(gbP, x + tx * S0, z + tz * S0, x + tx * S1, z + tz * S1, Math.min(sg * 5.3, sg * OO), Math.max(sg * 5.3, sg * OO), FLOOR - 0.35, dark, false);
      abox(S0, S1, sg * 5.3, sg * OO, FLOOR - 0.35, FLOOR);
      wbox(gbP, S1, S1 + 0.15, sg * 5.45, sg * (OO + 0.15), FLOOR - 0.35, FLOOR + 1.0, [0.8, 0.8, 0.78]); abox(S1, S1 + 0.15, sg * 5.45, sg * (OO + 0.15), FLOOR - 0.35, FLOOR + 1.0);
      wbox(gbP, S0 - 0.15, S1 + 0.15, sg * OO, sg * (OO + 0.15), FLOOR - 0.35, FLOOR + 1.0, [0.8, 0.8, 0.78]); abox(S0 - 0.15, S1 + 0.15, sg * OO, sg * (OO + 0.15), FLOOR - 0.35, FLOOR + 1.0);
      wbox(gbP, S0 - 0.15, S0, sg * 5.45, sg * (OI - 0.15), FLOOR - 0.35, FLOOR + 1.0, [0.8, 0.8, 0.78]); abox(S0 - 0.15, S0, sg * 5.45, sg * (OI - 0.15), FLOOR - 0.35, FLOOR + 1.0);
      // the platform itself: solid, with a parapet on the street side (open where the landing joins) and rails across the ends
      abox(-PLAT / 2, PLAT / 2, sg * 2.05, sg * 5.3, FLOOR - 0.45, FLOOR);
      for (const [a0, a1] of [[-PLAT / 2, S0], [S1, PLAT / 2]]) {
        wbox(gbP, a0, a1, sg * 5.3, sg * 5.45, FLOOR - 0.45, FLOOR + 1.0, [0.8, 0.8, 0.78]); abox(a0, a1, sg * 5.3, sg * 5.45, FLOOR - 0.45, FLOOR + 1.0);
      }
      for (const e of [-1, 1]) { const a = e * PLAT / 2; wbox(gbM, Math.min(a, a + e * 0.1), Math.max(a, a + e * 0.1), sg * 2.3, sg * 5.45, FLOOR, FLOOR + 1.05, [0.55, 0.58, 0.62]); abox(Math.min(a, a + e * 0.15), Math.max(a, a + e * 0.15), sg * 2.05, sg * 5.45, FLOOR - 0.45, FLOOR + 1.05); }
      // street entrance: a METRO sign over the foot of the stairs and a ticket machine on the sidewalk beside it
      for (const o of [OI, OO]) wbox(gbM, SB - 0.5, SB - 0.38, sg * (o - 0.06), sg * (o + 0.06), 0, 3.3, [0.55, 0.58, 0.62]);
      { const sx = x + tx * (SB - 0.44) + nx * sg * (OI + OO) / 2, sz = z + tz * (SB - 0.44) + nz * sg * (OI + OO) / 2; W.props.sign('METRO', sx, 3.0, sz, Math.atan2(-tx, -tz), 2.4, 0.7, { bg: '#d62828', fg: '#ffffff' }); }
      const kx = x + tx * (SB + 1.2) + nx * sg * 10.9, kz = z + tz * (SB + 1.2) + nz * sg * 10.9; if (sg > 0) st.kiosk = [kx, kz]; else st.kiosk2 = [kx, kz];
      wbox(gbP, SB + 0.9, SB + 1.5, sg * 10.65, sg * 11.05, CITY.CURB, CITY.CURB + 1.6, [0.11, 0.21, 0.34]); wbox(gbP, SB + 0.95, SB + 1.45, sg * 10.6, sg * 10.65, CITY.CURB + 0.9, CITY.CURB + 1.4, [0.75, 0.9, 1]);
      W.parkingSlots = W.parkingSlots.filter((p) => { const a = (p.x - x) * tx + (p.z - z) * tz, o = ((p.x - x) * nx + (p.z - z) * nz) * sg; return !(o > 6 && o < 12.5 && a > SB - 5 && a < S1 + 3); });
    }
    // supports under the platforms
    for (const k of [-18, 18]) { const px = x + tx * k, pz = z + tz * k; W.gb.props.box(px - 0.7, px + 0.7, 0, DECK - 1.2, pz - 0.7, pz + 0.7, conc); W.circleCollider(px, pz, 0.85, 0, DECK); const w = 5.3; W.gb.props.box(px - (tx ? 0.6 : w), px + (tx ? 0.6 : w), FLOOR - 1.4, FLOOR - 0.45, pz - (tz ? 0.6 : w), pz + (tz ? 0.6 : w), conc); }
  }
  // pillars along the straights (clear of junctions, corners and stations)
  for (const [i, j] of segs) {
    if (T.CUR[i % T.N]) continue; const ax = T.X[i % T.N], az = T.Z[i % T.N], bx = T.X[j % T.N], bz = T.Z[j % T.N]; const L = Math.hypot(bx - ax, bz - az); if (L < 30) continue;
    const ux = (bx - ax) / L, uz = (bz - az) / L;
    for (let d = 14; d < L - 10; d += 26) {
      const px = ax + ux * d, pz = az + uz * d; const k = Math.round((px + HALF) / P), l = Math.round((pz + HALF) / P);
      if (Math.hypot(px - gx(k), pz - gx(l)) < 23) continue; if (stations.some((st) => Math.hypot(px - st.x, pz - st.z) < 34)) continue;
      gbP.box(px - 0.55, px + 0.55, 0, DECK - 1.2, pz - 0.55, pz + 0.55, conc);
      const cw = 2.2; gbP.box(px - (ux ? 0.7 : cw), px + (ux ? 0.7 : cw), DECK - 2.0, DECK - 1.2, pz - (uz ? 0.7 : cw), pz + (uz ? 0.7 : cw), conc);
      W.circleCollider(px, pz, 0.7, 0, DECK);
    }
  }
  W.metroMap = { pts: Array.from({ length: Math.ceil(T.N / 4) }, (_, k) => [T.X[(k * 4) % T.N], T.Z[(k * 4) % T.N]]), stations: stations.map((s) => [s.x, s.z, s.name]) };
  return { T, stations };
}

// ---------------- a train: 3 cars on the loop ----------------
function carGeometry() {
  // sides (group 0), ends (group 1), everything else (group 2, vertex coloured): roof, floor, bogies, roof units
  const W2 = 1.45, H0 = 0.35, H1 = 3.7, L2 = CAR_L / 2; const pos = [], nor = [], uv = [], col = [], idx = []; const groups = [[], [], []];
  const q = (g, a, b, c, d, n, c3 = [1, 1, 1], uvs = [0, 1, 0, 1]) => { const o = pos.length / 3; pos.push(...a, ...b, ...c, ...d); for (let k = 0; k < 4; k++) { nor.push(...n); col.push(...c3); } uv.push(uvs[0], uvs[2], uvs[1], uvs[2], uvs[1], uvs[3], uvs[0], uvs[3]); groups[g].push(o, o + 1, o + 2, o, o + 2, o + 3); };
  // (bottom-left, bottom-right, top-right, top-left as seen from outside, so they face out)
  q(0, [W2, H0, L2], [W2, H0, -L2], [W2, H1, -L2], [W2, H1, L2], [1, 0, 0]);
  q(0, [-W2, H0, -L2], [-W2, H0, L2], [-W2, H1, L2], [-W2, H1, -L2], [-1, 0, 0]);
  q(1, [-W2, H0, L2], [-W2, H1, L2], [W2, H1, L2], [W2, H0, L2].slice(), [0, 0, 1]); // (fixed below)
  pos.splice(pos.length - 12, 12, -W2, H0, L2, W2, H0, L2, W2, H1, L2, -W2, H1, L2); // front: bottom-left, bottom-right, top-right, top-left seen from the front
  q(1, [W2, H0, -L2], [-W2, H0, -L2], [-W2, H1, -L2], [W2, H1, -L2], [0, 0, -1]);
  const roof = [0.86, 0.88, 0.9], under = [0.18, 0.18, 0.2];
  q(2, [-W2, H1, -L2], [-W2, H1, L2], [W2, H1, L2], [W2, H1, -L2], [0, 1, 0], roof); q(2, [-W2, H0, L2], [-W2, H0, -L2], [W2, H0, -L2], [W2, H0, L2], [0, -1, 0], under);
  const box = (x0, x1, y0, y1, z0, z1, c3) => { q(2, [x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [0, 1, 0], c3); q(2, [x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [1, 0, 0], c3); q(2, [x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [-1, 0, 0], c3); q(2, [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [0, 0, 1], c3); q(2, [x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [0, 0, -1], c3); };
  for (const bz of [-5.8, 5.8]) box(-1.2, 1.2, -0.05, H0, bz - 1.4, bz + 1.4, under);
  box(-0.8, 0.8, H1, H1 + 0.35, -3, 3, [0.75, 0.77, 0.8]);
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  const all = []; groups.forEach((G, k) => { g.addGroup(all.length, G.length, k); all.push(...G); }); g.setIndex(all); g.computeBoundingSphere(); return g;
}

export class Metro {
  constructor(game) {
    this.g = game; const W = game.world; this.T = W.metro.T; this.stations = W.metro.stations; this.trains = []; this.job = null;
    const side = TX.trainSide(1), end = TX.trainEnd(true);
    this.mats = [new THREE.MeshStandardMaterial({ map: side.map, emissiveMap: side.emissiveMap, emissive: 0xffffff, emissiveIntensity: 0, metalness: 0.55, roughness: 0.38 }),
      new THREE.MeshStandardMaterial({ map: end.map, emissiveMap: end.emissiveMap, emissive: 0xffffff, emissiveIntensity: 0.15, metalness: 0.5, roughness: 0.4 }),
      new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.4, roughness: 0.55 })];
    this.geo = carGeometry(); this.tmp = { x: 0, z: 0 }; this.tmp2 = { x: 0, z: 0 };
    for (let k = 0; k < 3; k++) this.addTrain(this.T.L * (k / 3) + 30, true);
    this.waitT = 0; this.boardT = 0;
  }
  addTrain(s, ai) {
    const cars = []; for (let k = 0; k < NCARS; k++) { const m = new THREE.Mesh(this.geo, this.mats); m.castShadow = true; m.receiveShadow = true; this.g.scene.add(m); cars.push(m); }
    const t = { s, v: 0, ai, cars, dwell: 0, next: this.nextStation(s), doors: false, light: null }; this.trains.push(t); this.place(t); return t;
  }
  nextStation(s) { let best = 0, bd = 1e9; for (const st of this.stations) { const d = wrapD(this.T, st.stop - s); if (d < bd && d > 1) { bd = d; best = st.idx; } } return best; }
  // the gap from this train's nose to the tail of the next train ahead
  gapAhead(t) { let g = 1e9; for (const o of this.trains) { if (o === t) continue; const d = wrapD(this.T, (o.s - TRAIN_L) - t.s); if (d < g) g = d; } return g; }
  place(t) {
    const T = this.T, a = this.tmp, b = this.tmp2;
    t.cars.forEach((m, k) => { const f = t.s - k * (CAR_L + GAP); posAt(T, f - 2.2, a); posAt(T, f - CAR_L + 2.2, b); m.position.set((a.x + b.x) / 2, DECK + 0.2, (a.z + b.z) / 2); m.rotation.set(0, Math.atan2(a.x - b.x, a.z - b.z), 0); });
  }
  // braking-curve speed: what we may do here given the curves and the stop ahead
  allowed(t, dec = 1.1) {
    let v = VMAX; for (let d = 0; d < 260; d += 6) { const lim = limitAt(this.T, t.s + d - (d < 1 ? 0 : 0)), lim2 = limitAt(this.T, t.s - TRAIN_L + d); const l = Math.min(lim, d < TRAIN_L ? lim2 : lim); v = Math.min(v, Math.sqrt(l * l + 2 * dec * d)); }
    return v;
  }
  update(dt) {
    const g = this.g, T = this.T;
    // passengers turn up at every station over time
    if ((this.waitT -= dt) <= 0) { this.waitT = 9; for (const st of this.stations) if (st.waiting < 16 && Math.random() < 0.45) st.waiting++; }
    for (const t of this.trains) {
      if (t === (this.job && this.job.train)) { this.drive(t, dt); continue; }
      // ---- trains that run themselves: keep the line speed, slow for curves, stop at every station, keep their distance
      let tgt = this.allowed(t);
      const st = this.stations[t.next]; const ds = wrapD(T, st.stop - t.s);
      if (t.dwell > 0) { tgt = 0; t.v = 0; t.dwell -= dt; if (t.dwell <= 0) { t.next = (t.next + 1) % this.stations.length; t.doors = false; } }
      else { if (ds > T.L - 5) { t.next = (t.next + 1) % this.stations.length; } else { tgt = Math.min(tgt, Math.sqrt(2 * 1.0 * Math.max(0, ds - 0.4))); if (ds < 1.2 && t.v < 1.2) { t.v = 0; t.dwell = 12; t.doors = true; st.waiting = Math.max(0, st.waiting - Math.floor(Math.random() * 8)); } } }
      const gap = this.gapAhead(t); tgt = Math.min(tgt, Math.sqrt(2 * 1.2 * Math.max(0, gap - 45)));
      t.v += clamp(tgt - t.v, -1.6 * dt, 0.85 * dt); t.v = Math.max(0, t.v); t.s = wrapD(T, t.s + t.v * dt);
      this.place(t); const vis = Math.hypot(t.cars[0].position.x - g.focus.x, t.cars[0].position.z - g.focus.z) < 1100; for (const c of t.cars) c.visible = vis;
    }
    if (this.ride) this.rideUpdate(dt);
    this.trackHits(dt);
    this.updatePassengers(dt);
    if (g.world.night !== this._night) { this._night = g.world.night; this.mats[0].emissiveIntensity = 0.15 + g.world.night * 1.1; this.mats[1].emissiveIntensity = 0.15 + g.world.night * 1.2; }
    if (this.job) this.hud();
  }

  // ======================= riding as a passenger =======================
  // the station whose platform (or landing) you're standing on, either side of the track
  platformAt(p) {
    if (Math.abs(p.y - FLOOR) > 0.6) return null;
    for (const st of this.stations) { const dx = p.x - st.x, dz = p.z - st.z; const a = dx * st.tx + dz * st.tz, o = Math.abs(dx * st.tz - dz * st.tx); if (Math.abs(a) < PLAT / 2 + 0.5 && o > 1.6 && o < 10.2) return st; }
    return null;
  }
  // a train standing at this station with its doors open (not the one you're driving)
  trainAt(st) { return this.trains.find((t) => t.ai && t.dwell > 0.6 && t.doors && t.next === st.idx) || null; }
  // rough wait for the next train to reach this station: the run in, plus a stop at each station on the way
  etaTo(st) {
    let best = 1e9;
    for (const t of this.trains) {
      if (!t.ai) continue; const d = wrapD(this.T, st.stop - t.s); let stops = 0; for (const o of this.stations) if (o !== st && wrapD(this.T, o.stop - t.s) < d) stops++;
      best = Math.min(best, d / (VMAX * 0.72) + stops * 18 + (t.dwell > 0 ? t.dwell : 0));
    }
    return best;
  }
  etaText(sec) { return sec < 20 ? 'arriving now' : sec < 75 ? `in about ${Math.max(1, Math.round(sec / 10)) * 10} s` : `in about ${Math.round(sec / 60)} min`; }
  // on foot: the platform prompts. Returns true when it showed one
  footPrompt(ch, input) {
    const g = this.g; if (this.job || this.ride || g.indoor || g.lockControls > 0) return false; const st = this.platformAt(ch.pos); if (!st) return false;
    const t = this.trainAt(st);
    if (!t) { g.hud.prompt(`~y~${st.name}~w~ · next train ${this.etaText(this.etaTo(st))}`); return true; }
    g.hud.prompt(`[F] Board the train · ~g~$${FARE}~w~`); if (input.hit('KeyF', 'KeyE')) this.board(t, st); return true;
  }
  board(t, st) {
    const g = this.g; if (g.cash < FARE) { g.hud.help(`The fare is ~g~$${FARE}~w~.`, 2.5); return; }
    g.addCash(-FARE); g.audio.register && g.audio.register(); t.dwell = Math.max(t.dwell, 2.5);
    this.ride = { train: t, from: st.idx, gone: false, t: 0 };
    const ch = g.player.char; ch.visible = false; ch.vel.set(0, 0, 0); g.rig.setMode('train'); g.rig.yaw = t.cars[0].rotation.y;
    document.body.classList.add('riding', 'driving'); g.releaseTouches && g.releaseTouches(); g.hud.prompt('');
    g.hud.help(`All aboard. Next stop: ~y~${this.stations[(st.idx + 1) % this.stations.length].name}~w~. ${g.touch ? 'Tap ~y~GET OFF~w~' : 'Press [F]'} when the train stops where you want to be.`, 5);
  }
  rideUpdate(dt) {
    const g = this.g, R = this.ride, t = R.train; const ch = g.player.char; const mid = t.cars[1] || t.cars[0];
    ch.pos.set(mid.position.x, FLOOR, mid.position.z); ch.vel.set(0, 0, 0); g.focus.set(mid.position.x, 0, mid.position.z); for (const c of t.cars) c.visible = true;
    if (t.next !== R.from && !R.gone) R.gone = true;
    const ctl = g.lockControls <= 0 && g.state === 'play'; const stopped = t.dwell > 0.4 && t.doors; const here = this.stations[t.next];
    if (stopped) g.hud.prompt(`${g.touch ? 'Tap GET OFF' : '[F] Get off'} at ~y~${here.name}~w~`);
    else { const nx = this.stations[t.next]; const d = wrapD(this.T, nx.stop - t.s); g.hud.prompt(`Next stop: ~y~${nx.name}~w~ · ${d < 300 ? 'arriving' : `${Math.round(d / 100) * 100} m`}`); }
    R.t += dt; if (ctl && R.t > 0.5 && g.input.hit('KeyF', 'KeyE')) { if (stopped) this.alight(here); else g.hud.help('Wait for the train to stop at a station.', 2); }
  }
  // step off onto the platform beside the middle car
  alight(st) {
    const g = this.g, R = this.ride; if (!R) return; this.ride = null; const t = R.train; const mid = t.cars[1] || t.cars[0]; const rx = st.tz, rz = -st.tx;
    const ch = g.player.char; ch.state = 'walk'; ch.pos.set(mid.position.x + rx * 3.6, FLOOR, mid.position.z + rz * 3.6); ch.vel.set(0, 0, 0); ch.onGround = true; ch.visible = true; ch.yaw = Math.atan2(rx, rz);
    g.rig.setMode('foot'); g.rig.yaw = ch.yaw; document.body.classList.remove('riding', 'driving'); g.releaseTouches && g.releaseTouches(); g.hud.prompt('');
    g.hud.help(`~y~${st.name}~w~. The stairs down to the street are at the end of the platform.`, 3.5); t.dwell = Math.max(t.dwell, 1.5);
  }
  // stop riding without stepping off anywhere (respawns, teleports): the caller places the player
  dropRide() { if (!this.ride) return; this.ride = null; document.body.classList.remove('riding', 'driving'); this.g.hud.prompt(''); }
  // a moving train knocks anyone on the track out of the way
  trackHits(dt) {
    const g = this.g; const ch = g.player.char; if (!ch || !ch.visible || g.playerCar || this.ride || Math.abs(ch.pos.y - DECK) > 2.2) return;
    if ((this.hitCool = (this.hitCool || 0) - dt) > 0) return;
    for (const t of this.trains) {
      if (Math.abs(t.v) < 0.8) continue;
      for (const m of t.cars) {
        const yaw = m.rotation.y, fx = Math.sin(yaw), fz = Math.cos(yaw); const dx = ch.pos.x - m.position.x, dz = ch.pos.z - m.position.z;
        const a = dx * fx + dz * fz, o = dx * fz - dz * fx; if (Math.abs(a) > CAR_L / 2 + 0.4 || Math.abs(o) > 1.9) continue;
        const side = o >= 0 ? 1 : -1; this.hitCool = 1.5;
        ch.knock(new THREE.Vector3(fx * t.v * 0.6 + fz * side * 5, 5, fz * t.v * 0.6 - fx * side * 5), 1.4); g.player.hurt(20 + Math.abs(t.v) * 3.2, 'hit'); g.audio.thud && g.audio.thud(ch.pos, 1); g.rig.shake && g.rig.shake(0.4);
        return;
      }
    }
  }

  // ======================= the Train Conductor job =======================
  kioskNear(x, z) { for (const st of this.stations) for (const k of [st.kiosk, st.kiosk2]) if (k && Math.hypot(k[0] - x, k[1] - z) < 2.4) return st; return null; }
  startShift(st) {
    const g = this.g; if (g.wanted.stars > 0) { g.hud.help('Lose the ~r~cops~w~ before you start a shift.', 3); return; }
    // clear the platform: move any train sitting near this station round to the other side of the loop
    for (const o of this.trains) { const d = wrapD(this.T, st.stop - o.s), d2 = wrapD(this.T, o.s - st.stop); if (d < 260 || d2 < TRAIN_L + 120) { o.s = wrapD(this.T, st.stop + this.T.L / 2 + (Math.random() - 0.5) * 120); o.v = 0; o.dwell = 0; o.next = this.nextStation(o.s); this.place(o); } }
    const t = this.trains.find((o) => o.ai) || this.addTrain(st.stop, false); t.ai = false; t.s = st.stop; t.v = 0; t.dwell = 0; this.place(t);
    this.job = { train: t, at: st.idx, next: (st.idx + 1) % this.stations.length, doors: false, bad: [], segT: 0, sched: 0, stops: 0, riders: R0(), earned: 0, carried: 0, speedT: 0, prevStop: st.idx, boarding: null };
    this.job.sched = this.schedule(st.idx, this.job.next);
    g.player.char.visible = false; g.rig.setMode('train'); g.rig.yaw = t.cars[0].rotation.y; g.hud.big('METRO CONDUCTOR', 'W go · S brake · Space emergency · F doors at a platform · F elsewhere to clock off', 'mission', 5);
    document.body.classList.add('train', 'driving'); g.releaseTouches && g.releaseTouches(); this.openDoors(st, true);
  }
  schedule(a, b) { const d = wrapD(this.T, this.stations[b].stop - this.stations[a].stop); return d / 17 + 22; }
  endShift() {
    const g = this.g, J = this.job; if (!J) return; const t = J.train; t.ai = true; t.dwell = 0; t.doors = false; t.next = this.nextStation(t.s);
    // step out at the nearest station's street entrance
    let best = this.stations[0], bd = 1e9; for (const st of this.stations) { const d = Math.hypot(st.x - t.cars[0].position.x, st.z - t.cars[0].position.z); if (d < bd) { bd = d; best = st; } }
    const k = best.kiosk; const ch = g.player.char; ch.pos.set(k[0], g.world.ground(k[0], k[1]), k[1]); ch.vel.set(0, 0, 0); ch.visible = true;
    g.rig.setMode('foot'); document.body.classList.remove('train', 'driving'); g.releaseTouches && g.releaseTouches(); this.clearChars();
    g.hud.big('SHIFT OVER', `${J.carried} passengers · ${fmtMoney(J.earned)} earned`, 'passed', 4); this.job = null; g.hud.prompt('');
  }
  // the player's train: W power, S brake (and reverse slowly from a standstill), Space emergency, F doors
  drive(t, dt) {
    const g = this.g, J = this.job, T = this.T, inp = g.input; const ctl = g.lockControls <= 0 && g.state === 'play';
    const st = this.stations[J.next]; const off = this.signedOff(t, st); // + past the mark, - short of it
    const atPlat = Math.abs(off) < 9 && Math.abs(t.v) < 0.4;
    if (J.doors) { t.v = 0; if (J.boarding && J.boarding.done && J.boarding.t > 1.2) this.closeDoors(); }
    else {
      const thr = ctl && inp.down('KeyW', 'ArrowUp', 'GasPedal'), brk = ctl && inp.down('KeyS', 'ArrowDown', 'BrakePedal'), emer = ctl && inp.down('Space');
      let a = -0.05 * Math.sign(t.v) - 0.0006 * t.v * Math.abs(t.v);
      if (thr) a += t.v < -0.05 ? 1.6 : 1.05 * clamp(1 - t.v / (VMAX + 3), 0, 1);
      if (brk) { if (t.v > 0.05) a -= 1.5; else { J.revT = (J.revT || 0) + dt; if (J.revT > 0.5 && t.v > -3) a -= 0.6; } } else J.revT = 0;
      if (emer) { a = -3.2 * Math.sign(t.v); if (t.v > 4 && !J.emerFlag) { J.emerFlag = true; this.fault('Emergency stop — passengers went flying'); } }
      if (!emer) J.emerFlag = false;
      // automatic train protection: never into the back of the train ahead
      const gap = this.gapAhead(t); if (gap < 8 + t.v * t.v / 4) { a = Math.min(a, -3.2); if (!J.atpFlag) { J.atpFlag = true; this.fault('Too close to the train ahead (automatic brakes)'); } } else J.atpFlag = false;
      if (gap < 0.5) { t.v = Math.min(t.v, 0); }
      const before = t.v; t.v += a * dt; if (before > 0 && t.v < 0 && !brk) t.v = 0; if (before < 0 && t.v > 0) t.v = 0;
      t.s = wrapD(T, t.s + t.v * dt);
      // speeding (more than a little over the limit for a moment)
      const lim = this.allowedHere(t); if (t.v > lim + 2.5) { J.speedT += dt; if (J.speedT > 1.4 && !J.speedFlag) { J.speedFlag = true; this.fault('Speeding'); } } else { J.speedT = Math.max(0, J.speedT - dt); if (J.speedT === 0) J.speedFlag = false; }
      // ran straight through the station?
      if (off > PLAT / 2 + 12) { this.fault(`Skipped ${st.name}`); J.bad.push('skipped'); J.next = (J.next + 1) % this.stations.length; J.prevStop = st.idx; J.segT = 0; J.sched = this.schedule(st.idx, J.next); }
      if (ctl && inp.hit('KeyF', 'KeyE')) { if (atPlat) this.openDoors(st); else if (Math.abs(t.v) < 0.5) { this.endShift(); this.place(t); return; } else g.hud.help('Stop at a platform to open the doors (or stop anywhere to clock off).', 2.5); }
      J.segT += dt;
    }
    this.place(t); for (const c of t.cars) c.visible = true;
    g.focus.set(t.cars[0].position.x, 0, t.cars[0].position.z);
    // keep the player "on board" (so anything that looks for them finds them on the train)
    const ch = g.player.char; ch.pos.set(t.cars[0].position.x, FLOOR, t.cars[0].position.z);
  }
  allowedHere(t) { return Math.min(limitAt(this.T, t.s), limitAt(this.T, t.s - TRAIN_L)); }
  signedOff(t, st) { let d = t.s - st.stop; if (d > this.T.L / 2) d -= this.T.L; if (d < -this.T.L / 2) d += this.T.L; return d; }
  fault(why) { const J = this.job; if (!J) return; if (!J.bad.includes(why)) J.bad.push(why); this.g.hud.help(`~r~${why}~w~ — this stop will pay ~r~$${PAY_BAD}~w~ a passenger.`, 3); this.g.audio.uiBack(); }
  openDoors(st, first = false) {
    const g = this.g, J = this.job; const t = J.train; const off = Math.abs(this.signedOff(t, st));
    if (!first) { if (off > 4) J.bad.push(`Stopped ${off.toFixed(1)} m off the mark`); if (J.segT > J.sched * 1.4) J.bad.push('Running late'); }
    J.doors = true; J.at = st.idx; t.doors = true; g.audio.chime && g.audio.chime(true);
    const off2 = 1 + Math.floor(Math.random() * Math.min(J.riders, 9)); const alight = first ? 0 : Math.min(J.riders, off2);
    J.boarding = { st, t: 0, want: st.waiting, boarded: 0, alight, done: false, pay: 0 }; J.riders -= alight; this.spawnChars(st, true);
  }
  closeDoors() {
    const g = this.g, J = this.job; const B = J.boarding; const t = J.train; J.doors = false; t.doors = false;
    const bad = J.bad.length > 0; const per = bad ? PAY_BAD : PAY_GOOD; const pay = B.boarded * per; // (the conductor job pays exactly these rates)
    if (pay > 0) g.addCash(pay); J.earned += pay; J.carried += B.boarded; J.riders += B.boarded; J.stops++;
    g.hud.stunt(B.st.name.toUpperCase(), `${B.boarded} boarded · ${B.alight} got off · ${bad ? J.bad[0] : 'smooth and on time'}`, pay); g.audio.passed && g.audio.passed();
    B.st.waiting = Math.max(0, B.st.waiting - B.boarded); this.clearChars(B.st);
    J.prevStop = B.st.idx; J.next = (B.st.idx + 1) % this.stations.length; J.bad = []; J.segT = 0; J.sched = this.schedule(J.prevStop, J.next); J.boarding = null;
    if (!J.tipShown) { J.tipShown = true; g.hud.help(`Next stop: ~y~${this.stations[J.next].name}~w~. Stop with the nose on the mark, gently.`, 4); }
  }
  // ---- passengers: people waiting on the platform walk to the doors and get on
  spawnChars(st, boarding) {
    const g = this.g; if (st.chars.length) return; const n = Math.min(st.waiting, 10); const { x, z, tx, tz } = st; const rx = tz, rz = -tx;
    for (let k = 0; k < n; k++) { const a = (Math.random() - 0.5) * (PLAT - 10), o = 3.0 + Math.random() * 1.8; const c = new Character(g, randomLook(), x + tx * a + rx * o, z + tz * a + rz * o, Math.atan2(-rx, -rz)); c.pos.y = FLOOR; c.drawPos.copy(c.pos); c.board = boarding; c.target = null; st.chars.push(c); }
  }
  clearChars(st) { for (const s of st ? [st] : this.stations) { for (const c of s.chars) c.dispose(); s.chars.length = 0; } }
  updatePassengers(dt) {
    const g = this.g, J = this.job;
    // show the crowd on the platform the player's train is heading for
    if (J && !J.doors) { const st = this.stations[J.next]; const d = wrapD(this.T, st.stop - J.train.s); if (d < 320 && !st.chars.length && st.waiting) this.spawnChars(st, false); }
    if (J && J.boarding) {
      const B = J.boarding; B.t += dt; const t = J.train; const st = B.st; const rx = st.tz, rz = -st.tx;
      // door positions along the train on the platform side
      const doors = []; t.cars.forEach((m) => { const yaw = m.rotation.y, fx = Math.sin(yaw), fz = Math.cos(yaw); for (const u of [-0.23, 0.23]) doors.push([m.position.x + fx * u * CAR_L + rx * 1.7, m.position.z + fz * u * CAR_L + rz * 1.7]); });
      let walking = 0;
      for (const c of st.chars) {
        if (c.gone) continue; if (!c.target) { let bd = 1e9; for (const d of doors) { const dd = Math.hypot(d[0] - c.pos.x, d[1] - c.pos.z); if (dd < bd) { bd = dd; c.target = d; } } }
        const dx = c.target[0] - c.pos.x, dz = c.target[1] - c.pos.z, dd = Math.hypot(dx, dz); walking++;
        if (dd < 0.5) { c.gone = true; c.visible = false; B.boarded++; continue; }
        c.speed = 2.6; c.pos.x += dx / dd * c.speed * dt; c.pos.z += dz / dd * c.speed * dt; c.faceToward(dx, dz, dt, 8);
      }
      // the rest of the crowd (not drawn) boards in a steady stream
      const hidden = Math.max(0, B.want - st.chars.length); if (!B.hb) B.hb = 0; if (B.hb < hidden && (B.ht = (B.ht || 0) + dt) > 0.35) { B.ht = 0; B.hb++; B.boarded++; }
      if (!walking && B.hb >= hidden && B.t > 2.2) { if (!B.done) { B.done = true; B.t = 0; } }
    }
    for (const st of this.stations) for (const c of st.chars) { if (c.gone) continue; if (!(J && J.boarding && J.boarding.st === st)) { c.speed = 0; c.faceToward(-st.tz, st.tx, dt, 2); } c.pos.y = FLOOR; c.animate(dt); c.drawPos.y = FLOOR; g.humans.draw(c); }
  }
  hud() {
    const g = this.g, J = this.job, t = J.train; const el = this.hudEl || (this.hudEl = document.getElementById('trainhud')); if (!el) return;
    const st = this.stations[J.next]; const off = this.signedOff(t, st); const lim = this.allowedHere(t);
    const late = J.segT > J.sched; const mark = Math.abs(off) < 60 ? `<div class="mark ${Math.abs(off) < 4 ? 'ok' : ''}">${off < 0 ? `${(-off).toFixed(1)} m to the mark` : `${off.toFixed(1)} m past the mark`}</div>` : '';
    el.innerHTML = `<div class="spd"><b>${Math.round(Math.abs(t.v) * 3.6)}</b> km/h <span class="${t.v > lim + 1 ? 'over' : ''}">limit ${Math.round(lim * 3.6)}</span></div>` +
      `<div class="nx">${J.doors ? `Doors open at <b>${this.stations[J.at].name}</b>` : `Next: <b>${st.name}</b> · ${Math.max(0, Math.round(-off))} m`}</div>${mark}` +
      `<div class="row"><span>${J.riders} aboard</span><span class="${late ? 'over' : ''}">${late ? 'late' : 'on time'}</span><span>${fmtMoney(J.earned)}</span></div>${J.bad.length ? `<div class="bad">${J.bad[J.bad.length - 1]}</div>` : ''}`;
    if (J.doors) g.hud.prompt(J.boarding && J.boarding.done ? 'Doors closing…' : 'Passengers boarding…');
    else if (Math.abs(off) < 9 && Math.abs(t.v) < 0.4) g.hud.prompt('[F] Open the doors'); else if (Math.abs(t.v) < 0.4) g.hud.prompt('[F] Clock off'); else g.hud.prompt('');
  }
}
function R0() { return 4 + Math.floor(Math.random() * 10); }
void damp;
