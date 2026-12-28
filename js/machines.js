// Big Steal Car — roadworks and heavy machinery. A few streets have a lane coned off with a real hole dug in the
// road, piles of dirt, barriers, lamps and a crew in hi-vis; parked inside are machines you can steal:
//   excavator — [LMB] swings the bucket down: dents cars, knocks people flying, digs holes in buildings
//   bulldozer — [LMB] drops / lifts the blade; blade down, it shoves whatever's in front along with it
//   road roller — flattens any car it rolls over
//   dump truck — [LMB] tips a load of gravel out the back
import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { CITY } from './config.js';
import * as TX from './textures.js';
import { clamp, R } from './util.js';
import { Character } from './humans.js';
import { randomLook } from './peds.js';

const { CURB, LANES } = CITY;
const V3 = THREE.Vector3; const _a = new V3(), _b = new V3(), _c = new V3();
export const PIT_U = { uPitA: { value: [] }, uPitN: { value: 0 } }; for (let i = 0; i < 8; i++) PIT_U.uPitA.value.push(new THREE.Vector4());
// road surfaces (asphalt, lane wear, lines) open up over a pit
export function pitCut(mat) {
  if (mat.userData.pitCut) return; mat.userData.pitCut = true; const prev = mat.onBeforeCompile, prevKey = mat.customProgramCacheKey;
  mat.onBeforeCompile = (sh, r) => {
    if (prev) prev.call(mat, sh, r); Object.assign(sh.uniforms, PIT_U);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vPitWP;').replace('#include <project_vertex>', '#include <project_vertex>\n vec4 pitP = vec4( transformed, 1.0 );\n#ifdef USE_INSTANCING\n pitP = instanceMatrix * pitP;\n#endif\n vPitWP = ( modelMatrix * pitP ).xyz;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vPitWP; uniform vec4 uPitA[8]; uniform int uPitN;')
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
        for ( int i = 0; i < 8; i++ ) { if ( i >= uPitN ) break; vec4 P = uPitA[ i ]; if ( vPitWP.x > P.x && vPitWP.x < P.y && vPitWP.z > P.z && vPitWP.z < P.w && vPitWP.y > -1.15 && vPitWP.y < 0.12 ) discard; }`);
  };
  mat.customProgramCacheKey = () => (prevKey ? prevKey.call(mat) : '') + '-pits'; mat.needsUpdate = true;
}

// a heap of dug-out earth: a rough dome, pocked and slumped (positions hash to the same offset, so faces stay joined)
function lumpy(r, seed) {
  const g0 = new THREE.IcosahedronGeometry(r, 3); g0.deleteAttribute('normal'); g0.deleteAttribute('uv'); const g = mergeVertices(g0); const P = g.attributes.position;
  for (let i = 0; i < P.count; i++) { const x = P.getX(i) / r, y = P.getY(i) / r, z = P.getZ(i) / r;
    const k = 1 + 0.16 * Math.sin(x * 5.3 + seed) * Math.cos(z * 4.7 + seed * 1.3) + 0.07 * Math.sin(y * 11 + x * 9 + seed) + 0.04 * Math.sin(z * 23 + y * 17);
    P.setXYZ(i, x * r * k, Math.max(y, -0.15) * r * k, z * r * k); }
  const uv = new Float32Array(P.count * 2); for (let i = 0; i < P.count; i++) { uv[i * 2] = P.getX(i) / 1.6; uv[i * 2 + 1] = P.getZ(i) / 1.6; } g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.computeVertexNormals(); return g;
}
// ---------------- world side ----------------
// Each zone is laid out in metres along the closed (kerb-side) lane: cones, roller, dozer, the pit, excavator, dump truck.
const PIT0 = 18.5, PITL = 10, FLAT = 5.5, ZLEN = 45;
export const MachineWorld = {
  buildWorkZones(R) {
    this.pits = []; this.closures = []; this.workZones = [];
    const segs = [];
    for (let l = 1; l < 16; l++) for (let k = 1; k < 16; k++) { if (!this.nodeOK(k, l)) continue; for (const nb of this.neighbors(k, l)) { if (nb[0] !== k && nb[1] !== l) continue; segs.push([[k, l], nb]); } }
    const dirtTex = TX.sand(); const mat = { dirt: new THREE.MeshStandardMaterial({ map: dirtTex, color: 0x8a6a48, roughness: 1, side: THREE.DoubleSide }), barrier: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75 }) };
    const pitGB = new this.GBClass(), bar = new this.GBClass(), dirtGB = new this.GBClass();
    const used = new Set();
    for (let tries = 0; tries < 400 && this.workZones.length < 4; tries++) {
      const [a, b] = segs[Math.floor(R() * segs.length)];
      const [s1, e1] = this.lanePath(a[0], a[1], b[0], b[1], 1), [s0] = this.lanePath(a[0], a[1], b[0], b[1], 0);
      const L = Math.hypot(e1[0] - s1[0], e1[1] - s1[1]); if (L < ZLEN + 14) continue;
      const dx = (e1[0] - s1[0]) / L, dz = (e1[1] - s1[1]) / L; const rx = s1[0] - s0[0], rz = s1[1] - s0[1]; const rl = Math.hypot(rx, rz); const ux = rx / rl, uz = rz / rl; // (u: toward the kerb)
      const Z = L - ZLEN - 3; const at = (m, lat) => [s1[0] + dx * (Z + m) + ux * lat, s1[1] + dz * (Z + m) + uz * lat]; // m: metres into the zone, lat: off the lane centre
      const [mx, mz] = at(ZLEN / 2, 0); if (this.workZones.some((z) => Math.hypot(z.mx - mx, z.mz - mz) < 300)) continue;
      const key = Math.min(a[0] * 100 + a[1], b[0] * 100 + b[1]) + ':' + Math.max(a[0] * 100 + a[1], b[0] * 100 + b[1]); if (used.has(key)) continue;
      let ok = true; for (let m = -4; m <= ZLEN + 2 && ok; m += 3) for (const lat of [-1.6, 0, 3.4]) { const [x, z] = at(m, lat); const h = this.ground(x, z); if (Math.abs(h) > 0.03 && !(lat === 3.4 && Math.abs(h - CURB) < 0.03)) ok = false; if (this.query(x - 1.2, z - 1.2, x + 1.2, z + 1.2, this._wzq || (this._wzq = [])).some((c) => c.y1 > 0.2 && c.solid !== false && lat < 3)) ok = false; }
      if (!ok) continue; used.add(key);
      const zone = { a, b, li: 1, L, Z, mx, mz, at, dx, dz, ux, uz, slots: [], live: false };
      // the pit: 10 m along, nearly a lane wide, 1.4 m deep, with a ramp up at the far end
      const p0 = at(PIT0, -1.45), p1 = at(PIT0 + PITL, 1.45); const pit = { x0: Math.min(p0[0], p1[0]), x1: Math.max(p0[0], p1[0]), z0: Math.min(p0[1], p1[1]), z1: Math.max(p0[1], p1[1]), depth: 1.4, dx, dz };
      const q0 = at(PIT0, 0); pit.along = (x, z) => (x - q0[0]) * dx + (z - q0[1]) * dz; this.pits.push(pit); zone.pit = pit;
      { const N = 14, w = 1.45; const P = (m, lat, y) => { const [x, z] = at(PIT0 + m, lat); return [x, y, z]; };
        for (let i = 0; i < N; i++) { const m0 = (i / N) * PITL, m1 = ((i + 1) / N) * PITL; const h0 = -this.pitDepth(pit, m0), h1 = -this.pitDepth(pit, m1);
          pitGB.quad(P(m0, -w, h0), P(m0, w, h0), P(m1, w, h1), P(m1, -w, h1), [0, 1, 0], 0, 1.2, m0 / 2.5, m1 / 2.5); // floor
          pitGB.quad(P(m0, -w, 0), P(m1, -w, 0), P(m1, -w, h1), P(m0, -w, h0), [ux, 0, uz], m0 / 2.5, m1 / 2.5, 0, 0.55); // side walls
          pitGB.quad(P(m1, w, 0), P(m0, w, 0), P(m0, w, h0), P(m1, w, h1), [-ux, 0, -uz], m1 / 2.5, m0 / 2.5, 0, 0.55); }
        pitGB.quad(P(0, w, 0), P(0, -w, 0), P(0, -w, -pit.depth), P(0, w, -pit.depth), [dx, 0, dz], 0, 1.2, 0, 0.55); // the near end
        // walls you can't drive back out through (the ramp end stays open)
        const wall = (m0, m1, l0, l1) => { const A = at(m0, l0), B = at(m1, l1); this.boxCollider(Math.min(A[0], B[0]), Math.max(A[0], B[0]), Math.min(A[1], B[1]), Math.max(A[1], B[1]), -pit.depth - 0.4, 0.0); };
        wall(-0.35, 0, -w - 0.3, w + 0.3); wall(0, FLAT + 1.5, -w - 0.35, -w); wall(0, FLAT + 1.5, w, w + 0.35);
        // broken asphalt lumps round the rim
        for (let k = 0; k < 16; k++) { const m = R() * PITL, side = R() < 0.5 ? -1 : 1; const [x, z] = at(PIT0 + m, side * (w + 0.1 + R() * 0.35)); const g = new THREE.DodecahedronGeometry(0.12 + R() * 0.16, 0); const mm = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(R() * 3, R() * 3, R() * 3)); mm.scale(new THREE.Vector3(1.3, 0.45, 1)); mm.setPosition(x, 0.03, z); bar.geo(g, mm, [0.17, 0.17, 0.18]); }
      }
      // concrete barriers between the lanes (red/white), a taper of cones in, cones across the end
      const yaw = Math.atan2(dx, dz);
      for (let m = 5; m < ZLEN - 1; m += 3.1) { const [cx, cz] = at(m, -1.85); const mm = new THREE.Matrix4().makeRotationY(yaw); mm.setPosition(cx, 0.4, cz); bar.geo(new THREE.BoxGeometry(0.45, 0.8, 2.95), mm, (Math.round(m / 3.1) % 2) ? [0.92, 0.92, 0.9] : [0.85, 0.22, 0.12]);
        const hx = Math.abs(dx) * 1.48 + Math.abs(dz) * 0.23, hz = Math.abs(dz) * 1.48 + Math.abs(dx) * 0.23; this.boxCollider(cx - hx, cx + hx, cz - hz, cz + hz, 0, 0.8); }
      const cone = (m, lat) => { const [cx, cz] = at(m, lat); const mm = new THREE.Matrix4().makeTranslation(cx, 0.36, cz); bar.geo(new THREE.ConeGeometry(0.2, 0.72, 10), mm, [1, 0.42, 0.05]); const band = new THREE.Matrix4().makeTranslation(cx, 0.44, cz); bar.geo(new THREE.CylinderGeometry(0.1, 0.135, 0.12, 10), band, [1, 1, 1]); const base = new THREE.Matrix4().makeTranslation(cx, 0.02, cz); bar.geo(new THREE.BoxGeometry(0.46, 0.04, 0.46), base, [0.12, 0.12, 0.12]); this.circleCollider(cx, cz, 0.22, 0, 0.7, null, false); };
      for (let k = 0; k <= 6; k++) cone((k / 6) * 5, 1.6 - (k / 6) * 3.45);
      for (const lat of [-1.3, 0, 1.3]) cone(ZLEN, lat);
      { const [sx, sz] = at(-22, 4.9); this.props.sign('ROAD WORK AHEAD', sx, CURB + 2.0, sz, Math.atan2(-dx, -dz), 2.4, 0.9, { bg: '#ff8c00', fg: '#111111', border: '#111111', size: 150 }); const mm = new THREE.Matrix4().makeTranslation(sx, CURB + 0.75, sz); bar.geo(new THREE.CylinderGeometry(0.04, 0.04, 1.5, 6), mm, [0.5, 0.5, 0.52]); }
      // spoil heaps in the parking strip
      for (const [m, r] of [[PIT0 - 1.5, 1.4], [PIT0 + 4, 1.6], [PIT0 + 8.5, 1.1]]) { const [cx, cz] = at(m, 3.7); const mm = new THREE.Matrix4().makeScale(1, 0.5, 1.15); mm.setPosition(cx, -0.1, cz); dirtGB.geo(lumpy(r, R() * 10), mm, [1, 1, 1]); this.circleCollider(cx, cz, r * 0.8, 0, r * 0.45, null, true); }
      // where the machines sit, and the crew
      zone.slots = [{ type: 'roller', p: at(7.5, 0.3), yaw }, { type: 'dozer', p: at(13.5, 0.3), yaw }, { type: 'excavator', p: at(PIT0 + PITL + 4.6, 0.2), yaw: yaw + Math.PI }, { type: 'dump', p: at(40, 0.4), yaw: yaw + Math.PI }];
      zone.crew = [at(PIT0 - 1.4, 1.9), at(PIT0 + 5, 2.0), at(PIT0 + 3, 0.2), at(30, 2.3)];
      this.closures.push({ ak: a[0], al: a[1], bk: b[0], bl: b[1], li: 1, zone }); this.workZones.push(zone);
    }
    const add = (gb, m, cast) => { if (!gb.p.length) return; const mesh = new THREE.Mesh(gb.build(), m); mesh.receiveShadow = true; mesh.castShadow = cast; this.root.add(mesh); };
    add(pitGB, mat.dirt, false); add(dirtGB, mat.dirt, true); add(bar, mat.barrier, true);
    PIT_U.uPitN.value = Math.min(8, this.pits.length); this.pits.slice(0, 8).forEach((p, i) => PIT_U.uPitA.value[i].set(p.x0, p.x1, p.z0, p.z1));
    for (const m of [this.mat.asphalt, this.mat.wear, this.mat.line, this.mat.yline]) if (m) pitCut(m);
    // the parking spaces inside a coned-off lane are out of use
    for (const z of this.workZones) for (const sl of this.parkingSlots) for (let m = -2; m <= ZLEN + 2; m += 2) { const [x, zz] = z.at(m, 3.1); if (Math.hypot(sl.x - x, sl.z - zz) < 3.5) { sl.used = sl.blocked = true; break; } }
  },
  pitDepth(pit, m) { return m < FLAT ? pit.depth : pit.depth * Math.max(0, 1 - (m - FLAT) / (PITL - FLAT)); },
  pitAt(x, z, out) {
    const P = this.pits; if (!P) return null;
    for (let i = 0; i < P.length; i++) { const p = P[i]; if (x <= p.x0 || x >= p.x1 || z <= p.z0 || z >= p.z1) continue; const m = clamp(p.along(x, z), 0, PITL); const h = -this.pitDepth(p, m);
      if (out) { if (m > FLAT && m < PITL) { const s = p.depth / (PITL - FLAT); const l = Math.hypot(s, 1); out.nx = -p.dx * s / l; out.ny = 1 / l; out.nz = -p.dz * s / l; } else { out.nx = 0; out.ny = 1; out.nz = 0; } }
      return h; }
    return null;
  },
  closureFor(a, b, li) { const C = this.closures; if (!C || li !== 1) return null; for (let i = 0; i < C.length; i++) { const c = C[i]; if (c.ak === a[0] && c.al === a[1] && c.bk === b[0] && c.bl === b[1]) return c; } return null; },
  // a lane's points from a to b, swinging out round a coned-off stretch
  laneRoute(a, b, li) {
    const [s, e] = this.lanePath(a[0], a[1], b[0], b[1], li); const c = this.closureFor(a, b, li); if (!c) return [s, e];
    const z = c.zone; const o = [-z.ux * 3.6, -z.uz * 3.6]; const p = (m, sh) => { const [x, zz] = z.at(m, 0); return [x + (sh ? o[0] : 0), zz + (sh ? o[1] : 0)]; };
    const m0 = Math.max(-z.Z + 1, -16); return [s, p(m0, false), p(-3, true), p(ZLEN + 1.5, true), [e[0] + o[0], e[1] + o[1]]];
  },
  // is (x, z) in the coned-off part of a lane?
  inClosure(x, z) { for (const zn of this.workZones || []) { const m = (x - zn.at(0, 0)[0]) * zn.dx + (z - zn.at(0, 0)[1]) * zn.dz; if (m < -2 || m > ZLEN + 2) continue; const lat = (x - zn.at(0, 0)[0]) * zn.ux + (z - zn.at(0, 0)[1]) * zn.uz; if (lat > -1.8 && lat < 4.5) return zn; } return null; },
};

// ---------------- the machines themselves ----------------
const YEL = 0xf2b705;
export function buildRig(car) {
  const t = car.type; if (!t.rig) return; const M = car.model; const root = M.model;
  for (const o of root.children) o.visible = false; // (the truck body it's built on stays out of sight)
  const g = new THREE.Group(); g.userData.noSoft = true; root.add(g); const F = car.game.carFactory;
  const yel = new THREE.MeshStandardMaterial({ color: YEL, roughness: 0.45, metalness: 0.15 }), dark = new THREE.MeshStandardMaterial({ color: 0x232325, roughness: 0.8, metalness: 0.2 }), steel = F.steel, glass = F.glass;
  const tread = TX.corrugated('#2b2b2b'); tread.repeat.set(6, 1); const trackM = new THREE.MeshStandardMaterial({ map: tread, roughness: 0.9 });
  const box = (w, h, d, x, y, z, m, parent = g) => { const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); o.position.set(x, y, z); o.castShadow = true; o.receiveShadow = true; parent.add(o); return o; };
  const cyl = (r, len, x, y, z, m, axis = 'x', parent = g) => { const geo = new THREE.CylinderGeometry(r, r, len, 20); if (axis === 'x') geo.rotateZ(Math.PI / 2); else if (axis === 'z') geo.rotateX(Math.PI / 2); const o = new THREE.Mesh(geo, m); o.position.set(x, y, z); o.castShadow = true; parent.add(o); return o; };
  const L = t.L, W = t.W; const R = { kind: t.rig, g, t: 0, act: 0 }; car.rig = R;
  const tracks = () => { for (const s of [-1, 1]) { box(0.62, 0.78, L * 0.92, s * (W / 2 - 0.31), 0.39, 0, trackM); cyl(0.39, 0.64, s * (W / 2 - 0.31), 0.39, L * 0.46 - 0.05, dark); cyl(0.39, 0.64, s * (W / 2 - 0.31), 0.39, -L * 0.46 + 0.05, dark); } box(W - 1.3, 0.5, L * 0.7, 0, 0.55, 0, dark); };
  if (t.rig === 'excavator') {
    tracks();
    const house = new THREE.Group(); house.position.set(0, 0.95, -0.2); g.add(house); R.house = house;
    box(2.5, 1.1, 3.2, 0, 0.55, -0.2, yel, house); box(2.5, 0.9, 0.9, 0, 0.6, -1.95, dark, house); // body + counterweight
    box(1.0, 1.55, 1.25, -0.72, 1.85, 0.75, yel, house); box(0.95, 1.1, 1.2, -0.72, 1.95, 0.77, glass, house); // cab
    cyl(0.07, 0.8, 0.8, 1.5, -1.2, steel, 'y', house); // exhaust
    const boom = new THREE.Group(); boom.position.set(0.35, 1.0, 1.2); house.add(boom); R.boom = boom;
    box(0.42, 0.5, 3.6, 0, 0, 1.8, yel, boom); const stick = new THREE.Group(); stick.position.set(0, 0, 3.6); boom.add(stick); R.stick = stick;
    box(0.34, 0.4, 2.5, 0, 0, 1.25, yel, stick); const bucket = new THREE.Group(); bucket.position.set(0, 0, 2.5); stick.add(bucket); R.bucket = bucket;
    box(1.0, 0.65, 0.7, 0, -0.2, 0.25, dark, bucket); for (let k = 0; k < 5; k++) box(0.08, 0.08, 0.22, -0.4 + k * 0.2, -0.5, 0.62, steel, bucket);
    cyl(0.08, 2.4, 0.15, 0.3, 1.6, steel, 'z', boom); // hydraulic ram
    R.pose = (dig) => { boom.rotation.x = -0.75 + dig * 0.95; stick.rotation.x = 1.75 - dig * 0.95; bucket.rotation.x = 0.7 - dig * 0.5; };
    R.pose(0);
  } else if (t.rig === 'dozer') {
    tracks(); box(1.8, 1.2, 2.6, 0, 1.4, 0.4, yel); box(1.7, 1.5, 1.4, 0, 2.6, -0.9, yel); box(1.6, 1.15, 1.3, 0, 2.7, -0.88, glass); cyl(0.08, 1.2, 0.5, 2.6, 1.2, steel, 'y');
    const blade = new THREE.Group(); blade.position.set(0, 0, L / 2 + 0.25); g.add(blade); R.blade = blade;
    box(W + 0.5, 1.3, 0.32, 0, 0.75, 0, yel, blade); box(W + 0.5, 0.12, 0.42, 0, 0.12, 0.05, steel, blade); for (const s of [-1, 1]) box(0.22, 0.25, 2.1, s * (W / 2 - 0.25), 0.7, -1.1, dark, blade);
    R.bladeUp = 0;
  } else if (t.rig === 'roller') {
    const drumZ = L / 2 - 0.85; R.drumZ = drumZ; R.drum = cyl(0.78, W - 0.1, 0, 0.78, drumZ, steel); box(0.15, 0.9, 1.3, W / 2 - 0.02, 0.95, drumZ, yel); box(0.15, 0.9, 1.3, -W / 2 + 0.02, 0.95, drumZ, yel); box(W, 0.3, 0.6, 0, 1.65, drumZ - 0.2, yel);
    box(W - 0.3, 1.1, 2.2, 0, 1.25, -0.9, yel); for (const s of [-1, 1]) cyl(0.62, 0.45, s * (W / 2 - 0.22), 0.62, -1.35, dark);
    for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) box(0.08, 1.5, 0.08, sx * (W / 2 - 0.25), 2.55, -0.4 + sz * 0.6, dark); box(W - 0.3, 0.1, 1.5, 0, 3.3, -0.4, yel);
  }
  // a rotating amber beacon on top
  const bc = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.12, 0.18, 10), new THREE.MeshBasicMaterial({ color: 0xff9a00 })); bc.position.set(0.3, t.H + 0.05, -0.5); g.add(bc); R.beacon = bc;
}

export class Machines {
  constructor(g) { this.g = g; this.crew = []; this.hintFor = null; this._q = []; if (g.env && g.env.sea && g.world.pits && g.world.pits.length) pitCut(g.env.sea.material); } // (the sea sits under the whole city: open it up under the pits too)
  // machines and crew appear when you come near a site and go again once you're well away
  manage() {
    const g = this.g, f = g.focus, W = g.world;
    for (const z of W.workZones || []) {
      const d = Math.hypot(z.mx - f.x, z.mz - f.z);
      if (!z.live && d < 200) {
        z.live = true;
        for (const s of z.slots) { if (s.car && g.cars.includes(s.car)) continue; const car = g.Vehicle(g, s.type, s.type === 'dump' ? 0xe8a90c : null, s.p[0], s.p[1], s.yaw, 0.6); car.role = 'parked'; car.keep = true; car.machine = z; car.sleeping = false; g.cars.push(car); s.car = car; }
        z.crewCh = z.crew.map(([x, zz], i) => { const L = randomLook(false); const ch = new Character(g, { ...L, shirt: R.pick([0x3a5a78, 0x5b4636, 0x2e2e33, 0x6b705c]), sleeve: R.pick([0x3a5a78, 0xd8d2c4, 0x2e2e33]), pants: R.pick([0x2b3a55, 0x3b3b3b, 0x4a3b2a]), coat: null, hat: 'hard', hatCol: R.pick([0xf2c200, 0xf2c200, 0xffffff, 0xff7a00]), vest: R.pick([0xd8ff1a, 0xff7a00]), pack: false, old: false, stoop: 0 }, x, zz, 0);
          if (ch.slot == null) { ch.dispose(); return null; } g.peds.adopt(ch, 0); ch.keep = true; ch.health = 80; ch.brain.mode = 'work'; ch.brain.work = { zone: z, home: [x, zz], job: i === 2 ? 'dig' : i === 0 ? 'wave' : 'look', t: Math.random() * 6 }; return ch; }).filter(Boolean);
      } else if (z.live && d > 260) {
        z.live = false;
        for (const s of z.slots) { const c = s.car; if (!c) continue; if (c === g.playerCar || c === g.lastCar || !g.cars.includes(c)) { s.car = null; c.keep = false; continue; } g.removeCar(c); s.car = null; }
        for (const ch of z.crewCh || []) if (ch.keep && g.peds.list.includes(ch)) g.peds.remove(ch); z.crewCh = [];
      }
    }
    // a machine left somewhere far off is cleared away like any other car
    for (const c of g.cars) if (c.machine && c.keep && !c.machine.live && c !== g.playerCar && c !== g.lastCar) c.keep = false;
  }
  update(dt) {
    const g = this.g; this.manage();
    const pc = g.playerCar;
    for (const car of g.cars) { const Rg = car.rig; if (!Rg) continue; Rg.t += dt; if (Rg.beacon) { const on = car.driver || car.machine; Rg.beacon.material.color.setHSL(0.08, 1, on ? 0.3 + 0.35 * Math.max(0, Math.sin(Rg.t * 9)) : 0.25); }
      if (Rg.kind === 'roller' && Math.abs(car.vFwd) > 0.4) this.roll(car); if (Rg.kind === 'roller' && Rg.drum) Rg.drum.rotation.x += car.vFwd * dt / 0.78; }
    if (pc && pc.rig) this.drive(pc, dt);
    else if (pc && pc.typeKey === 'dump') this.dumpTruck(pc, dt);
    if (pc && (pc.rig || pc.typeKey === 'dump') && this.hintFor !== pc) { this.hintFor = pc; const touch = g.touch; const btn = touch ? '[FIRE]' : '[LMB]'; g.hud.help({ excavator: `~y~Excavator~w~ · ${btn} swing the bucket`, dozer: `~y~Bulldozer~w~ · ${btn} blade down / up`, roller: '~y~Road roller~w~ · flatten anything you roll over', dump: `~y~Dump truck~w~ · ${btn} tip the gravel` }[pc.rig ? pc.rig.kind : 'dump'], 4); }
    if (!pc) this.hintFor = null;
    const m = !!(pc && (pc.rig || pc.typeKey === 'dump')); if (m !== this._mach) { this._mach = m; document.body.classList.toggle('mach', m); }
  }
  // the crew at their spots: one digging in the hole, one waving traffic by, the rest standing about
  crewThink(ch, dt) {
    const g = this.g, B = ch.brain, W = B.work, z = W.zone; W.t += dt; const pc = g.player && g.player.char; const wish = _a.set(0, 0, 0);
    const dx = W.home[0] - ch.pos.x, dz = W.home[1] - ch.pos.z, d = Math.hypot(dx, dz);
    if (d > 0.5) { wish.set(dx / d * 1.4, 0, dz / d * 1.4); ch.faceToward(dx, dz, dt, 8); ch.shovel = null; }
    else {
      const dp = pc ? Math.hypot(pc.pos.x - ch.pos.x, pc.pos.z - ch.pos.z) : 99;
      if (dp < 5 && !g.playerCar && pc.state === 'walk') { ch.faceToward(pc.pos.x - ch.pos.x, pc.pos.z - ch.pos.z, dt, 4); ch.shovel = null; if (!W.greet) { W.greet = true; ch.wave = 1.0; } }
      else if (W.job === 'dig') { const [px, pz] = z.at(PIT0 + 2.5, 0); ch.faceToward(px - ch.pos.x, pz - ch.pos.z, dt, 3); ch.shovel = 0.5 + 0.5 * Math.sin(W.t * 2.6); }
      else if (W.job === 'wave') { ch.faceToward(-z.dx, -z.dz, dt, 2); if ((W.t % 6) < 0.05 && !(ch.wave > 0)) ch.wave = 1.6; }
      else { const k = Math.floor(W.t / 5) % 3; const lk = k === 0 ? [z.dx, z.dz] : k === 1 ? [-z.ux, -z.uz] : [z.ux, z.uz]; ch.faceToward(lk[0], lk[1], dt, 1.5); ch.shovel = null; }
      if (dp > 9) W.greet = false;
    }
    ch.move(dt, wish); ch.animate(dt);
  }
  // you've just taken one of the machines: a worker nearby may come and drag you out
  stolen(car) {
    const g = this.g, z = car.machine; if (!z || !z.crewCh) return;
    let best = null, bd = 30; for (const ch of z.crewCh) { if (ch.gone || ch.angry) continue; const d = Math.hypot(ch.pos.x - car.pos.x, ch.pos.z - car.pos.z); if (d < bd) { bd = d; best = ch; } }
    if (!best || Math.random() > 0.65) return; best.angry = true; best.keep = false; best.shovel = null; best.naughty = true; best.health = 100;
    const B = best.brain; B.work = null; B.mode = 'carfight'; B.car = car; B.t = 0; B.speed = 1.4; best.panic = 0;
    g.hud.help('~o~"HEY! That\'s MY rig!"~w~', 2.5);
  }
  fire() { const inp = this.g.input; return this.g.lockControls <= 0 && (inp.hit('Mouse0') || inp.hit('MachineAct')); }
  drive(car, dt) {
    const g = this.g, Rg = car.rig;
    if (Rg.kind === 'excavator') {
      if (Rg.act <= 0 && this.fire()) { Rg.act = 1.15; Rg.hit = false; Rg.swing = (g.input.down('KeyQ') ? 0.7 : g.input.down('KeyE') ? -0.7 : 0); g.audio.thud(car.pos, 0.4); }
      if (Rg.act > 0) { Rg.act -= dt; const u = 1 - Rg.act / 1.15; const dig = u < 0.4 ? Math.sin((u / 0.4) * Math.PI / 2) : Math.max(0, 1 - (u - 0.4) / 0.6); Rg.pose(dig); Rg.house.rotation.y = Rg.swing * Math.sin(Math.min(1, u * 2.5) * Math.PI / 2) * (u < 0.85 ? 1 : (1 - u) / 0.15);
        if (!Rg.hit && u >= 0.4) { Rg.hit = true; this.bucketHit(car); } } else { Rg.pose(0); Rg.house.rotation.y *= Math.max(0, 1 - dt * 4); }
    } else if (Rg.kind === 'dozer') {
      if (this.fire()) { Rg.down = !Rg.down; g.audio.thud(car.pos, 0.35); } Rg.bladeUp = THREE.MathUtils.damp(Rg.bladeUp, Rg.down ? 0 : 0.55, 6, dt); Rg.blade.position.y = Rg.bladeUp;
      if (Rg.down && car.vFwd > 0.4) this.shove(car, dt);
    }
  }
  bucketHit(car) {
    const g = this.g, R = car.rig; const p = _a; R.bucket.updateWorldMatrix(true, false); p.setFromMatrixPosition(R.bucket.matrixWorld); p.y = Math.max(p.y, 0.3);
    g.effects.smokeAt(p.x, Math.max(p.y, 0.4), p.z, 0, 1, 0, 1.8, 0.62, 0.45, 2.4); g.audio.crash(p, 1.1); g.rig.shake(0.3);
    if (p.y < 0.5) for (let i = 0; i < 9; i++) g.destruct.chunk(p.x + (Math.random() - 0.5) * 0.9, 0.35, p.z + (Math.random() - 0.5) * 0.9, (Math.random() - 0.5) * 3, 2 + Math.random() * 2.5, (Math.random() - 0.5) * 3, 0.1 + Math.random() * 0.16, 'concrete', [0.5, 0.38, 0.27]); // (a bucketful of dirt)
    for (const o of g.cars) { if (o === car) continue; const d = Math.hypot(o.pos.x - p.x, o.pos.z - p.z); if (d > Math.max(o.ex, o.ez) + 1.4) continue;
      o.dent(_b.set(o.pos.x + (p.x - o.pos.x) * 0.5, o.pos.y + 0.9, o.pos.z + (p.z - o.pos.z) * 0.5), _c.set(0, -1, 0), 240, 1.2); o.vel.y += 3; o.vel.x += car.fwd.x * 3; o.vel.z += car.fwd.z * 3;
      if (o.driver === 'ai') g.wanted.crime(o.role === 'police' ? 40 : 6, null, { type: 'reckless', x: p.x, z: p.z }); }
    for (const h of g.walkers()) { const dx = h.pos.x - p.x, dz = h.pos.z - p.z, d = Math.hypot(dx, dz); if (d < 2.2 && h.knock) h.knock(_b.set(dx / (d || 1) * 6 + car.fwd.x * 3, 4, dz / (d || 1) * 6 + car.fwd.z * 3), 1); }
    // a building in reach: tear a hole in it
    const W = g.world; const L = W.query(p.x - 2, p.z - 2, p.x + 2, p.z + 2, this._q || (this._q = []));
    for (const col of L) { if (!col.bld || col.k !== 0) continue; const qx = clamp(p.x, col.x0, col.x1), qz = clamp(p.z, col.z0, col.z1); const d = Math.hypot(qx - p.x, qz - p.z); if (d > 2.2) continue;
      let nx = p.x - qx, nz = p.z - qz; const l = Math.hypot(nx, nz); if (l < 0.01) { nx = -car.fwd.x; nz = -car.fwd.z; } else { nx /= l; nz /= l; }
      g.destruct.breach(col, qx, clamp(p.y + 0.6, 1.2, col.y1 - 1), qz, nx, nz, 1.5, 'blast'); g.wanted.crime(10, null, { type: 'vandal', x: p.x, z: p.z }); break; }
  }
  shove(car) {
    const g = this.g; const bx = car.pos.x + car.fwd.x * (car.ez + 0.6), bz = car.pos.z + car.fwd.z * (car.ez + 0.6);
    for (const o of g.cars) { if (o === car) continue; const dx = o.pos.x - bx, dz = o.pos.z - bz; const f = dx * car.fwd.x + dz * car.fwd.z, l = dx * car.left.x + dz * car.left.z;
      if (f < -1 || f > o.ez + 1.2 || Math.abs(l) > car.ex + o.ex) continue; const v = car.vFwd; const of = o.vel.x * car.fwd.x + o.vel.z * car.fwd.z;
      if (of < v + 0.3) { o.vel.x += car.fwd.x * (v + 0.6 - of); o.vel.z += car.fwd.z * (v + 0.6 - of); if (o.sleeping) o.wake && o.wake(); } }
  }
  roll(car) { // anything under the drum gets flattened
    const g = this.g, R = car.rig; const dzc = R.drumZ; const cx = car.pos.x + car.fwd.x * dzc, cz = car.pos.z + car.fwd.z * dzc;
    for (const o of g.cars) { if (o === car || o.rig) continue; const dx = o.pos.x - cx, dz = o.pos.z - cz; if (Math.hypot(dx, dz) > Math.max(o.ex, o.ez) + 0.9) continue;
      o.crushT = (o.crushT || 0) - 1 / 60; if (o.crushT > 0 || (o.crushN || 0) >= 3) continue; o.crushT = 0.25; o.crushN = (o.crushN || 0) + 1; // (flattened, not blown up)
      o.dent(_b.set(cx, o.pos.y + 1.2, cz), _c.set(0, -1, 0), 280, 1.9); o.vel.y = Math.min(o.vel.y, -1.5); g.audio.crash(_b, 0.8); g.effects.sparksAt(_b, 6, null, 3);
      if (o.driver === 'ai' && car === g.playerCar) g.wanted.crime(o.role === 'police' ? 40 : 8, null, { type: 'reckless', victim: o, x: cx, z: cz }); }
    for (const h of g.walkers()) { const dx = h.pos.x - cx, dz = h.pos.z - cz; if (Math.hypot(dx, dz) < 1.4 && h.knock) h.knock(_b.set(dx * 3 + car.fwd.x * 2, 3, dz * 3 + car.fwd.z * 2), 1); }
  }
  dumpTruck(car, dt) {
    const g = this.g; car.dumpCD = Math.max(0, (car.dumpCD || 0) - dt); if (car.dumpCD > 0 || !this.fire()) return; car.dumpCD = 3;
    const bx = car.pos.x - car.fwd.x * (car.ez + 0.6), bz = car.pos.z - car.fwd.z * (car.ez + 0.6);
    for (let i = 0; i < 34; i++) g.destruct.chunk(bx + (Math.random() - 0.5) * 1.6, 2.2 + Math.random() * 0.8, bz + (Math.random() - 0.5) * 1.6, -car.fwd.x * (1 + Math.random() * 3) + (Math.random() - 0.5) * 2, Math.random() * 2, -car.fwd.z * (1 + Math.random() * 3) + (Math.random() - 0.5) * 2, 0.12 + Math.random() * 0.25, 'concrete', [0.55, 0.5, 0.45]);
    for (let i = 0; i < 14; i++) g.effects.smokeAt(bx, 1.5, bz, -car.fwd.x * 2, 0.5, -car.fwd.z * 2, 2, 0.75, 0.5, 2.5); g.audio.thud && g.audio.thud(car.pos, 1);
  }
}
