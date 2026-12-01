// Big Steal Car — Lost Angels: the coastline (roads, promenade, sea walls, the beach and the pier), the port,
// houses, mansions, beach houses, sound stages, shop fronts (every one different), supermarkets you can walk
// into, and doors on most buildings that lead into furnished rooms. Mixed into World (world.js): `this` is the World.
import * as THREE from 'three';
import { CITY } from './config.js';
import { GB, inset, orient, centroid, ROOM_X } from './world.js';
import * as TX from './textures.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { rng, clamp } from './util.js';

const { P, RW, CURB, HALF, SLAB, LOT, EDGE } = CITY;
const RES = 2;                                   // coast raster (m): every road/promenade edge lands on it exactly
const RX0 = -HALF - 240, RX1 = HALF + 60, RZ0 = -HALF - 60, RZ1 = HALF + 60;
const BW = -HALF - RW / 2;                       // west road edge = inner edge of the boardwalk
const BW8 = BW - 8;                              // outer edge of the boardwalk (sand starts here)
const hexCol = (h, k = 1) => { const c = new THREE.Color(h); return [c.r * k, c.g * k, c.b * k]; };
const PASTEL = [0xf6d6d6, 0xd7eef2, 0xf8eac4, 0xd9f0d3, 0xe8dcf3, 0xfde2c8, 0xcfe3f7, 0xfff4e0, 0xf3c9b8, 0xc9e8e0];
const ROOF = [[0.62, 0.3, 0.22], [0.36, 0.38, 0.42], [0.45, 0.33, 0.25], [0.55, 0.42, 0.3], [0.25, 0.27, 0.3]];

// greedy meshing of one value in a raster: list of [x, y, w, h] cell rectangles
function greedy(code, NX, NZ, want) {
  const used = new Uint8Array(NX * NZ); const out = [];
  for (let j = 0; j < NZ; j++) for (let i = 0; i < NX; i++) {
    const k = j * NX + i; if (used[k] || code[k] !== want) continue;
    let w = 1; while (i + w < NX && !used[k + w] && code[k + w] === want) w++;
    let h = 1; grow: while (j + h < NZ) { for (let q = 0; q < w; q++) { const kk = (j + h) * NX + i + q; if (used[kk] || code[kk] !== want) break grow; } h++; }
    for (let a = 0; a < h; a++) for (let q = 0; q < w; q++) used[(j + a) * NX + i + q] = 1;
    out.push([i, j, w, h]);
  }
  return out;
}
const HARD = (c) => c === 2 || c === 5; const WET = (c) => c === 0 || c === 4;
function edgeKind(a, b) { // what goes on the boundary between raster codes a | b (and which side is the high one)
  if (HARD(a) && WET(b)) return ['wall', -1]; if (HARD(b) && WET(a)) return ['wall', 1];
  if (HARD(a) && b === 1) return ['curb', -1]; if (HARD(b) && a === 1) return ['curb', 1];
  if (HARD(a) && b === 3) return ['edge', -1]; if (HARD(b) && a === 3) return ['edge', 1];
  if (a === 6 && b !== 6 && b !== 5 && b !== 2) return ['rail', -1]; if (b === 6 && a !== 6 && a !== 5 && a !== 2) return ['rail', 1];
  return null;
}
// a face from points in order, its normal made to agree with `hint` (the side it should face)
function face(gb, pts, hint, col) {
  const [a, b, c] = pts; const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
  let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx; if (nx * hint[0] + ny * hint[1] + nz * hint[2] < 0) { pts = pts.slice().reverse(); nx = -nx; ny = -ny; nz = -nz; }
  const l = Math.hypot(nx, ny, nz) || 1; const n = [nx / l, ny / l, nz / l];
  if (pts.length === 4) gb.quad(pts[0], pts[1], pts[2], pts[3], n, 0, 1, 0, 1, col); else gb.tri(pts[0], pts[1], pts[2], n, [0, 0], [1, 0], [0, 1], col);
}
// pitched roof over a box: ridge along the long side (gable ends) or a hip roof
function pitchedRoof(gb, x0, z0, x1, z1, y, rise, col, hip = false, o = 0.45) {
  const alongX = x1 - x0 >= z1 - z0; const X0 = x0 - o, X1 = x1 + o, Z0 = z0 - o, Z1 = z1 + o; const yE = y - o * rise / ((alongX ? z1 - z0 : x1 - x0) / 2);
  if (alongX) {
    const zc = (z0 + z1) / 2, hx = hip ? (z1 - z0) / 2 : 0;
    face(gb, [[X0, yE, Z1], [X1, yE, Z1], [X1 - hx, y + rise, zc], [X0 + hx, y + rise, zc]], [0, 1, 1], col);
    face(gb, [[X1, yE, Z0], [X0, yE, Z0], [X0 + hx, y + rise, zc], [X1 - hx, y + rise, zc]], [0, 1, -1], col);
    if (hip) { face(gb, [[X0, yE, Z0], [X0, yE, Z1], [X0 + hx, y + rise, zc]], [-1, 1, 0], col); face(gb, [[X1, yE, Z1], [X1, yE, Z0], [X1 - hx, y + rise, zc]], [1, 1, 0], col); }
    else { const w = [0.93, 0.91, 0.88]; face(gb, [[x0, y, z0], [x0, y, z1], [x0, y + rise, zc]], [-1, 0, 0], w); face(gb, [[x1, y, z1], [x1, y, z0], [x1, y + rise, zc]], [1, 0, 0], w); }
  } else {
    const xc = (x0 + x1) / 2, hz = hip ? (x1 - x0) / 2 : 0;
    face(gb, [[X1, yE, Z1], [X1, yE, Z0], [xc, y + rise, Z0 + hz], [xc, y + rise, Z1 - hz]], [1, 1, 0], col);
    face(gb, [[X0, yE, Z0], [X0, yE, Z1], [xc, y + rise, Z1 - hz], [xc, y + rise, Z0 + hz]], [-1, 1, 0], col);
    if (hip) { face(gb, [[X1, yE, Z0], [X0, yE, Z0], [xc, y + rise, Z0 + hz]], [0, 1, -1], col); face(gb, [[X0, yE, Z1], [X1, yE, Z1], [xc, y + rise, Z1 - hz]], [0, 1, 1], col); }
    else { const w = [0.93, 0.91, 0.88]; face(gb, [[x1, y, z0], [x0, y, z0], [xc, y + rise, z0]], [0, 0, -1], w); face(gb, [[x0, y, z1], [x1, y, z1], [xc, y + rise, z1]], [0, 0, 1], w); }
  }
}

export const LostAngels = {
  // =================== coast: road surface, promenade, curbs, sea walls, beach, boardwalk, pier ===================
  buildCoastGround() {
    const NX = (RX1 - RX0) / RES, NZ = (RZ1 - RZ0) / RES; const code = new Uint8Array(NX * NZ);
    // 0 sea · 1 road (or a block, under its slab) · 2 promenade · 3 dry sand · 4 sand under water · 5 boardwalk · 6 pier
    for (let jz = 0; jz < NZ; jz++) for (let ix = 0; ix < NX; ix++) {
      const x = RX0 + ix * RES + RES / 2, z = RZ0 + jz * RES + RES / 2;
      const i = Math.floor((x + HALF) / P), j = Math.floor((z + HALF) / P); let c = 0;
      if (this.isLand(i, j)) c = 1;
      else {
        const d = this.landDist(x, z, i, j);
        if (d <= RW / 2) c = 1;
        else if (this.inBeach(x, z)) c = this.inPier(x, z) ? 6 : x > BW8 ? 5 : this.baseH(x, z) > -0.75 ? 3 : 4;
        else if (d <= RW / 2 + EDGE) c = 2;
      }
      code[jz * NX + ix] = c;
    }
    this.coast = { code, NX, NZ };
    const rects = (want) => greedy(code, NX, NZ, want).map(([a, b, w, h]) => [RX0 + a * RES, RZ0 + b * RES, RX0 + (a + w) * RES, RZ0 + (b + h) * RES]);
    this.gb.road = new GB(); this.gb.planks = new GB(); this.gb.wall = new GB();
    for (const [x0, z0, x1, z1] of rects(1)) { this.gb.road.top(x0, x1, 0, z0, z1, 12); this.mapRects.road.push([x0, z0, x1, z1]); }
    for (const [x0, z0, x1, z1] of rects(2)) { this.gb.top.top(x0, x1, CURB, z0, z1, 4, [0.92, 0.9, 0.86]); this.mapRects.prom.push([x0, z0, x1, z1]); }
    for (const want of [5, 6]) for (const [x0, z0, x1, z1] of rects(want)) { this.gb.planks.top(x0, x1, CURB, z0, z1, 4); this.mapRects.prom.push([x0, z0, x1, z1]); }
    // boundaries between raster codes -> merged straight runs
    const runs = new Map(); const push = (key, v) => { let L = runs.get(key); if (!L) runs.set(key, L = []); L.push(v); };
    for (let jz = 0; jz < NZ; jz++) for (let ix = 0; ix + 1 < NX; ix++) { const e = edgeKind(code[jz * NX + ix], code[jz * NX + ix + 1]); if (e) push(`v|${ix + 1}|${e[0]}|${e[1]}`, jz); }
    for (let jz = 0; jz + 1 < NZ; jz++) for (let ix = 0; ix < NX; ix++) { const e = edgeKind(code[jz * NX + ix], code[(jz + 1) * NX + ix]); if (e) push(`h|${jz + 1}|${e[0]}|${e[1]}`, ix); }
    this.coastWalls = [];
    for (const [key, list] of runs) {
      const [ori, line, kind, sideS] = key.split('|'); const side = +sideS; list.sort((a, b) => a - b);
      let s0 = list[0], prev = list[0];
      const emit = (a, b) => this.coastEdge(ori, ori === 'v' ? RX0 + +line * RES : RZ0 + +line * RES, (ori === 'v' ? RZ0 : RX0) + a * RES, (ori === 'v' ? RZ0 : RX0) + (b + 1) * RES, kind, side);
      for (let q = 1; q < list.length; q++) { if (list[q] !== prev + 1) { emit(s0, prev); s0 = list[q]; } prev = list[q]; }
      emit(s0, prev);
    }
    this.buildBeach();
  },
  // one straight boundary run. ori 'v': the line x = c from a to b (along z); 'h': z = c (along x). side: +1 = high
  // (hard) ground on the + side of the line
  coastEdge(ori, c, a, b, kind, side) {
    const V = ori === 'v'; const L = b - a; if (L < 0.5) return;
    const vface = (gb, y0, y1, dir, col) => { // vertical face on the line, facing `dir` (-1/+1 across the line)
      if (V) face(gb, [[c, y0, a], [c, y0, b], [c, y1, b], [c, y1, a]], [dir, 0, 0], col);
      else face(gb, [[a, y0, c], [b, y0, c], [b, y1, c], [a, y1, c]], [0, 0, dir], col);
    };
    const box = (gb, t0, t1, y0, y1, col) => { // box hugging the line on the hard side between offsets t0..t1
      const o0 = c + side * t0, o1 = c + side * t1; const lo = Math.min(o0, o1), hi = Math.max(o0, o1);
      if (V) gb.box(lo, hi, y0, y1, a, b, col); else gb.box(a, b, y0, y1, lo, hi, col);
      return V ? [lo, hi, a, b] : [a, b, lo, hi];
    };
    if (kind === 'curb') { vface(this.gb.curb, 0, CURB, -side, [1, 1, 1]); return; }
    if (kind === 'edge') { vface(this.gb.wall, -0.7, CURB, -side, [0.5, 0.4, 0.3]); return; }
    if (kind === 'rail') { // pier railing: posts and a top rail
      const col = [0.42, 0.3, 0.2];
      box(this.gb.props, 0.05, 0.2, CURB + 0.95, CURB + 1.05, col);
      for (let s = a; s <= b; s += 3) { const p = c + side * 0.12; if (V) this.gb.props.box(p - 0.07, p + 0.07, CURB, CURB + 1.0, s - 0.07, s + 0.07, col); else this.gb.props.box(s - 0.07, s + 0.07, CURB, CURB + 1.0, p - 0.07, p + 0.07, col); }
      const [x0, x1, z0, z1] = V ? [Math.min(c, c + side * 0.25), Math.max(c, c + side * 0.25), a, b] : [a, b, Math.min(c, c + side * 0.25), Math.max(c, c + side * 0.25)];
      this.boxCollider(x0, x1, z0, z1, -5, CURB + 1.05); return;
    }
    // sea wall: a drop to the water and a chest-high barrier on top
    vface(this.gb.wall, -3.2, CURB, -side, [0.72, 0.71, 0.68]);
    const [x0, x1, z0, z1] = box(this.gb.props, 0, 0.55, CURB, CURB + 1.0, [0.78, 0.77, 0.74]);
    this.boxCollider(x0, x1, z0, z1, -5, CURB + 1.0);
    this.coastWalls.push({ V, c, a, b, side, x0, x1, z0, z1 });
  },
  buildBeach() {
    const z0 = CITY.BEACH_Z0, z1 = CITY.BEACH_Z1, xs0 = BW8, xs1 = BW8 - 240; const sx = 4, sz = 4;
    const nx = Math.round((xs0 - xs1) / sx), nz = Math.round((z1 - z0) / sz);
    const pos = [], col = [], uv = [], idx = [];
    for (let j = 0; j <= nz; j++) for (let i = 0; i <= nx; i++) {
      const x = xs0 - i * sx, z = z0 + j * sz; const d = xs0 - x; const y = this.sandH(d, z); const wl = this.waterline(z);
      pos.push(x, y, z); uv.push(x / 8, z / 8);
      const wet = clamp(1 - Math.abs(d - wl + 4) / 10, 0, 1), under = clamp((d - wl) / 20, 0, 1);
      const r = 0.95 - wet * 0.22 - under * 0.25, g = 0.87 - wet * 0.22 - under * 0.25, b = 0.7 - wet * 0.18 - under * 0.18; col.push(r, g, b);
    }
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) { const a = j * (nx + 1) + i, b = a + 1, c = a + nx + 1, d = c + 1; idx.push(a, c, b, b, c, d); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
    // make sure it faces up
    const n = g.attributes.normal; if (n.getY(0) < 0) { idx.reverse(); g.setIndex(idx); g.computeVertexNormals(); }
    const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ map: TX.sand(), vertexColors: true, roughness: 1 })); m.receiveShadow = true; this.root.add(m);
    this.mapSand = { x0: xs1, x1: xs0, z0, z1 };
  },

  // =================== waterfront dressing: promenade palms and lamps, the port, the beach, the pier ===================
  buildCoast(R) {
    // palms + lamps along the sea walls (on the promenade, clear of roads and buildings)
    for (const w of this.coastWalls) {
      const L = w.b - w.a; if (L < 14) continue; const port = (w.V ? (w.a + w.b) / 2 : w.c) > 430 || (!w.V && w.c > 430);
      for (let s = w.a + 7; s < w.b - 6; s += port ? 30 : 22) {
        const o = w.c + w.side * 4.5, o2 = w.c + w.side * 9; const [px, pz] = w.V ? [o, s] : [s, o], [lx, lz] = w.V ? [o2, s + 11] : [s + 11, o2];
        if (!port && this.onSlab(px, pz) && !this.insideBuilding(px, pz, 1.2) && R.chance(0.85)) this.props.tree(px, pz, CURB, R.range(0.9, 1.3), 'palm');
        if (this.onSlab(lx, lz) && !this.insideBuilding(lx, lz, 0.8)) this.props.lamp(lx, lz, CURB);
      }
    }
    // the port: cranes on the quays that face open water, container stacks behind them
    const cols = [0xc0392b, 0x2471a3, 0x229954, 0xd68910, 0x7d3c98, 0x1f6f8b];
    for (const w of this.coastWalls) {
      const mid = (w.a + w.b) / 2, mx = w.V ? w.c : mid, mz = w.V ? mid : w.c; if (mz < 470 || w.b - w.a < 60) continue;
      const wdx = w.V ? -w.side : 0, wdz = w.V ? 0 : -w.side; // toward the water
      for (let s = w.a + 25; s < w.b - 20; s += 70) { const o = w.c + w.side * 10; const [cx, cz] = w.V ? [o, s] : [s, o]; if (this.onSlab(cx, cz) && !this.insideBuilding(cx, cz, 7)) this.crane(cx, cz, R, Math.atan2(-wdx, -wdz)); }
      for (let s = w.a + 8; s < w.b - 8; s += 7) {
        if (!R.chance(0.6)) continue; const o = w.c + w.side * R.range(19, 26); const [cx, cz] = w.V ? [o, s] : [s, o]; if (!this.onSlab(cx, cz) || this.insideBuilding(cx, cz, 4)) continue;
        this.container(cx, cz, w.V ? Math.PI / 2 : 0, R.pick(cols), R); void mx;
      }
    }
    this.buildBeachLife(R);
    this.buildPier(R);
    this.buildBackdrop(R);
  },
  buildBeachLife(R) {
    const z0 = CITY.BEACH_Z0, z1 = CITY.BEACH_Z1;
    // beach houses on stilts just west of the boardwalk (Venus Beach), with gaps for beach access
    for (let z = z0 + 30; z < 40; z += R.range(15, 19)) {
      if (Math.abs(((z + HALF) % P) - 0) < 14 || Math.abs(((z + HALF) % P) - P) < 14) { z += 10; continue; } // leave the street ends open
      if (R.chance(0.15)) continue;
      const w = R.range(9, 12), d = R.range(10, 13), x1 = BW8 - 3, x0 = x1 - d; const zz0 = z, zz1 = z + w; this.beachHouse(x0, zz0, x1, zz1, R);
    }
    // lifeguard towers, umbrellas and a couple of volleyball nets on the dry sand
    const umb = [0xe63946, 0xffb703, 0x219ebc, 0x8338ec, 0x06d6a0, 0xfb8500, 0xf1faee];
    for (let z = z0 + 60; z < z1 - 40; z += 110) { const x = BW8 - Math.min(48, this.waterline(z) * 0.55); this.lifeguard(x, z, R); }
    for (let k = 0; k < 70; k++) {
      const z = R.range(z0 + 30, z1 - 30); const wl = this.waterline(z); if (wl < 30) continue; const d = R.range(20, wl - 8); const x = BW8 - d;
      if (Math.abs(z - CITY.PIER_Z) < 12 || this.insideBuilding(x, z, 2)) continue; const y = this.sandH(d, z);
      const m = new THREE.Matrix4().makeTranslation(x, y + 1.15, z); this.gb.props.geo(new THREE.CylinderGeometry(0.03, 0.03, 2.3, 4), m, [0.9, 0.9, 0.9]);
      m.makeTranslation(x, y + 2.25, z); this.gb.props.geo(new THREE.ConeGeometry(1.25, 0.5, 8, 1, true), m, hexCol(R.pick(umb)));
      m.makeTranslation(x + 0.9, y + 0.02, z + 0.2); this.gb.props.geo(new THREE.BoxGeometry(0.8, 0.02, 1.8), m, hexCol(R.pick(umb), 0.9));
    }
    for (const z of [-300, -120]) { const d = 40, x = BW8 - d, y = this.sandH(d, z); for (const dz of [-4.5, 4.5]) { const m = new THREE.Matrix4().makeTranslation(x, y + 1.2, z + dz); this.gb.metal.geo(new THREE.CylinderGeometry(0.05, 0.05, 2.4, 6), m, [1, 1, 1]); } const m = new THREE.Matrix4().makeTranslation(x, y + 2.15, z); this.gb.props.geo(new THREE.BoxGeometry(0.04, 0.8, 9), m, [0.95, 0.95, 0.95]); }
    // palms along the boardwalk
    for (let z = z0 + 8; z < z1 - 8; z += 19) { const x = BW8 + 1.2; if (Math.abs(z - CITY.PIER_Z) < 10 || this.insideBuilding(x, z, 1)) continue; this.props.tree(x, z, CURB, R.range(1.0, 1.35), 'palm'); }
    for (let z = z0 + 18; z < z1 - 8; z += 38) this.props.lamp(BW + 0.9, z, CURB);
    const sign = this.props.sign('VENUS BEACH', BW8 + 0.5, CURB + 4.2, z0 + 22, -Math.PI / 2, 9, 1.6, { bg: '#ff7b00', fg: '#ffffff', border: '#ffd60a' }); void sign;
  },
  beachHouse(x0, z0, x1, z1, R) {
    const lift = 1.1, y0 = 0.1 + lift, floors = R.chance(0.6) ? 2 : 1, h = floors * 3.1; const F = this.facade[R.chance(0.3) ? 'house' : 'stucco']; const tint = hexCol(R.pick(PASTEL), 1.0);
    for (const [px, pz] of [[x0 + 0.4, z0 + 0.4], [x1 - 0.4, z0 + 0.4], [x0 + 0.4, z1 - 0.4], [x1 - 0.4, z1 - 0.4], [(x0 + x1) / 2, z0 + 0.4], [(x0 + x1) / 2, z1 - 0.4]]) { const m = new THREE.Matrix4().makeTranslation(px, (y0 - 1.5) / 2, pz); this.gb.props.geo(new THREE.BoxGeometry(0.3, y0 + 1.5, 0.3), m, [0.55, 0.45, 0.35]); }
    this.gb.props.box(x0 - 0.2, x1 + 1.6, y0 - 0.25, y0, z0 - 0.2, z1 + 0.2, [0.6, 0.48, 0.36]); // deck slab (with a porch on the boardwalk side)
    F.gb.sides(x0, x1, y0, y0 + h, z0, z1, F.tw, F.th, tint);
    if (R.chance(0.5)) pitchedRoof(this.gb.props, x0, z0, x1, z1, y0 + h, 2.2, R.pick(ROOF), R.chance(0.4));
    else { this.gb.roof.top(x0, x1, y0 + h, z0, z1, 4, [0.75, 0.75, 0.75]); for (const [a, b, c2, d] of [[x0, x1, z0, z0 + 0.1], [x0, x1, z1 - 0.1, z1], [x0, x0 + 0.1, z0, z1], [x1 - 0.1, x1, z0, z1]]) this.gb.metal.box(a, b, y0 + h, y0 + h + 1.0, c2, d, [1, 1, 1]); }
    // steps from the boardwalk to the porch
    for (let k = 0; k < 4; k++) this.gb.props.box(x1 + 1.6 + k * 0.35, x1 + 1.95 + k * 0.35, 0.1, y0 - k * (y0 - 0.15) / 4, (z0 + z1) / 2 - 0.8, (z0 + z1) / 2 + 0.8, [0.62, 0.5, 0.38]);
    this.boxCollider(x0 - 0.2, x1 + 0.2, z0 - 0.2, z1 + 0.2, 0, y0 + h).bld = { style: 'house', tint, pad: 0.2 };
    this.buildings.push({ x0, z0, x1, z1, h: y0 + h, style: 'house' });
    this.addDoor(x1, (z0 + z1) / 2 + 1.6, 1, 0, 'beach', 'Beach house', true, y0 - CURB);
  },
  lifeguard(x, z, R) {
    const y = this.sandH(BW8 - x, z); const col = R.pick([[0.95, 0.85, 0.2], [0.9, 0.3, 0.3], [0.3, 0.7, 0.9]]); const m = new THREE.Matrix4();
    for (const [dx, dz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) { m.makeTranslation(x + dx, y + 1.1, z + dz); this.gb.props.geo(new THREE.BoxGeometry(0.15, 2.2, 0.15), m, [0.9, 0.9, 0.9]); }
    this.gb.props.box(x - 1.6, x + 1.6, y + 2.2, y + 4.4, z - 1.4, z + 1.4, col); this.gb.props.box(x - 1.9, x + 1.9, y + 4.4, y + 4.6, z - 1.7, z + 1.7, [0.95, 0.95, 0.95]);
    for (let k = 0; k < 5; k++) this.gb.props.box(x + 1.3 + k * 0.4, x + 1.6 + k * 0.4, y + 2.2 - k * 0.44 - 0.08, y + 2.2 - k * 0.44, z - 0.5, z + 0.5, [0.85, 0.85, 0.85]);
    this.circleCollider(x, z, 1.8, -2, y + 4.6, null, true);
  },
  buildPier(R) {
    const pz = CITY.PIER_Z, x1 = BW8, x0 = BW - 175;
    for (let x = x1 - 4; x > x0; x -= 6) for (const dz of [-6.5, 0, 6.5]) { const d = BW8 - x; const yb = this.sandH(d, pz); const m = new THREE.Matrix4().makeTranslation(x, (CURB + yb) / 2 - 0.1, pz + dz); this.gb.props.geo(new THREE.CylinderGeometry(0.25, 0.25, CURB - yb + 0.2, 6), m, [0.4, 0.32, 0.25]); }
    this.props.sign('SANTA MONIQUE PIER', x1 - 2, CURB + 5.4, pz, -Math.PI / 2, 12, 1.6, { bg: '#1d3557', fg: '#ffd166', border: '#ffd166' });
    for (const dz of [-7, 7]) { const m = new THREE.Matrix4().makeTranslation(x1 - 2, CURB + 3, pz + dz); this.gb.metal.geo(new THREE.CylinderGeometry(0.15, 0.15, 6, 8), m, [1, 1, 1]); this.circleCollider(x1 - 2, pz + dz, 0.25, 0, 6); }
    for (let x = x1 - 20; x > x0 + 10; x -= 22) for (const dz of [-6.6, 6.6]) this.props.lamp(x, pz + dz, CURB);
    // Ferris wheel near the end (it turns: World.update spins it)
    const wx = x0 + 34, wz = pz - 1, R0 = 14, hub = CURB + R0 + 2.5;
    const mat = new THREE.MeshStandardMaterial({ color: 0xf1f1f1, roughness: 0.4, metalness: 0.6, emissive: 0xff3366, emissiveIntensity: 0 });
    const parts = []; const mtx = new THREE.Matrix4(), rot = new THREE.Matrix4();
    for (const dz of [-0.9, 0.9]) parts.push(new THREE.TorusGeometry(R0, 0.18, 6, 48).translate(0, 0, dz).toNonIndexed());
    for (let k = 0; k < 16; k++) { const a = (k / 16) * Math.PI * 2; for (const dz of [-0.9, 0.9]) { rot.makeRotationZ(a - Math.PI / 2); mtx.makeTranslation(Math.cos(a) * R0 / 2, Math.sin(a) * R0 / 2, dz).multiply(rot); parts.push(new THREE.CylinderGeometry(0.06, 0.06, R0, 4).applyMatrix4(mtx).toNonIndexed()); } }
    for (const p of parts) p.deleteAttribute('uv');
    const wheel = new THREE.Mesh(mergeGeometries(parts), mat); wheel.position.set(wx, hub, wz); wheel.castShadow = true; this.root.add(wheel);
    // gondolas hang level as the wheel turns (World.update moves them)
    const gcols = [0xe63946, 0xffb703, 0x219ebc, 0x8338ec, 0x06d6a0, 0xfb8500];
    const gond = new THREE.InstancedMesh(new THREE.BoxGeometry(1.6, 1.5, 1.6), new THREE.MeshStandardMaterial({ roughness: 0.5 }), 12); gond.castShadow = true; gond.frustumCulled = false;
    for (let k = 0; k < 12; k++) gond.setColorAt(k, new THREE.Color(gcols[k % gcols.length])); this.root.add(gond);
    this.ferris = { wheel, R0, mat, gond, hub: [wx, hub, wz] };
    const legs = []; for (const dz of [-2.4, 2.4]) for (const dx of [-5, 5]) { rot.makeRotationZ(Math.atan2(dx, hub - CURB)); mtx.makeTranslation(wx + dx / 2, (hub + CURB) / 2, wz + dz).multiply(rot); legs.push(new THREE.CylinderGeometry(0.22, 0.32, Math.hypot(hub - CURB, 5), 8).applyMatrix4(mtx).toNonIndexed()); this.circleCollider(wx + dx, wz + dz, 0.4, 0, 3); }
    const lm = new THREE.Mesh(mergeGeometries(legs), mat); lm.castShadow = true; this.root.add(lm);
    // a little roller coaster track along the pier's other side
    const curve = []; for (let k = 0; k <= 60; k++) { const t = k / 60; curve.push(new THREE.Vector3(x0 + 70 + t * 70, CURB + 3 + Math.abs(Math.sin(t * Math.PI * 3)) * 6, pz + 4.5)); }
    const track = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(curve), 120, 0.2, 5), new THREE.MeshStandardMaterial({ color: 0xd62828, roughness: 0.4, metalness: 0.5 })); track.castShadow = true; this.root.add(track);
    for (let k = 0; k <= 12; k++) { const p = curve[k * 5]; const m = new THREE.Matrix4().makeTranslation(p.x, (p.y + CURB) / 2, p.z); this.gb.metal.geo(new THREE.CylinderGeometry(0.1, 0.1, p.y - CURB, 5), m, [1, 1, 1]); this.circleCollider(p.x, p.z, 0.2, 0, p.y); }
    void R;
  },
  // the hills to the north with the LOST ANGELS sign, so the skyline has its famous backdrop
  buildBackdrop(R) {
    const mat = new THREE.MeshStandardMaterial({ color: 0x6f7d58, roughness: 1, flatShading: true });
    const g = new THREE.PlaneGeometry(2600, 700, 52, 14); g.rotateX(-Math.PI / 2); const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) { const x = p.getX(i), z = p.getZ(i); const t = clamp((350 - z) / 700, 0, 1); const ridge = Math.sin(x * 0.004 + 1.2) * 60 + Math.sin(x * 0.011) * 30 + Math.sin(x * 0.027 + z * 0.01) * 12; p.setY(i, Math.max(-20, t * (180 + ridge) - 30 + R.range(-6, 6))); }
    g.computeVertexNormals(); const m = new THREE.Mesh(g, mat); m.position.set(0, 0, -1450); m.receiveShadow = true; this.root.add(m);
    // the sign: big white letters on the slope, facing the city
    const letters = 'LOST ANGELS'; const lm = new THREE.MeshStandardMaterial({ color: 0xf4f4f0, roughness: 0.7, emissive: 0xffffff, emissiveIntensity: 0 }); this.signMat = lm;
    const lw = 15, gap = 4; const total = letters.length * (lw + gap); let x = -total / 2;
    const lg = []; const mt = new THREE.Matrix4(), rx = new THREE.Matrix4().makeRotationX(-0.35);
    for (const ch of letters) { if (ch !== ' ') { mt.makeTranslation(x + lw / 2, 160 + Math.sin(x * 0.02) * 4, -1360).multiply(rx); lg.push(new THREE.BoxGeometry(lw, 26, 1.5).applyMatrix4(mt)); } x += lw + gap; }
    this.root.add(new THREE.Mesh(mergeGeometries(lg), lm));
  },

  // =================== houses, mansions, sound stages ===================
  // which face of a footprint looks at the street: 0 +z, 1 -z, 2 +x, 3 -x
  frontFace(b, x0, z0, x1, z1) {
    const d = [(b.cz + SLAB) - z1, z0 - (b.cz - SLAB), (b.cx + SLAB) - x1, x0 - (b.cx - SLAB)]; let k = 0; for (let q = 1; q < 4; q++) if (d[q] < d[k]) k = q; return k;
  },
  house(b, x0, z0, x1, z1, R) {
    const front = this.frontFace(b, x0, z0, x1, z1); const fn = [[0, 1], [0, -1], [1, 0], [-1, 0]][front];
    const pw = x1 - x0, pd = z1 - z0; const along = front < 2 ? pw : pd, deep = front < 2 ? pd : pw; if (along < 8 || deep < 8) return;
    const hw = Math.min(along - 2.4, R.range(8.5, 13)) / 2, dd = Math.min(deep - 5.5, R.range(7.5, 11.5)); if (dd < 5) return;
    const yard = Math.min(deep - dd - 1.2, R.range(3.5, 6)); const c = front < 2 ? (x0 + x1) / 2 + R.range(-1, 1) * Math.max(0, along / 2 - hw - 1.2) : (z0 + z1) / 2 + R.range(-1, 1) * Math.max(0, along / 2 - hw - 1.2);
    let hx0, hx1, hz0, hz1; // house footprint
    if (front === 0) { hz1 = z1 - yard; hz0 = hz1 - dd; hx0 = c - hw; hx1 = c + hw; } else if (front === 1) { hz0 = z0 + yard; hz1 = hz0 + dd; hx0 = c - hw; hx1 = c + hw; }
    else if (front === 2) { hx1 = x1 - yard; hx0 = hx1 - dd; hz0 = c - hw; hz1 = c + hw; } else { hx0 = x0 + yard; hx1 = hx0 + dd; hz0 = c - hw; hz1 = c + hw; }
    const floors = R.chance(0.45) ? 2 : 1, h = floors * 3.2; const style = R.chance(0.7) ? 'house' : R.chance(0.5) ? 'stucco' : 'brick'; const F = this.facade[style];
    const tint = style === 'brick' ? [1, 1, 1] : hexCol(R.pick(PASTEL), R.range(0.92, 1.02));
    F.gb.sides(hx0, hx1, CURB, CURB + h, hz0, hz1, F.tw, F.th, tint);
    pitchedRoof(this.gb.props, hx0, hz0, hx1, hz1, CURB + h, R.range(1.8, 3.0), R.pick(ROOF), R.chance(0.45));
    this.boxCollider(hx0 - 0.2, hx1 + 0.2, hz0 - 0.2, hz1 + 0.2, 0, CURB + h + 2).bld = { style: style === 'brick' ? 'brick' : 'house', tint, pad: 0.2 };
    this.buildings.push({ x0: hx0, z0: hz0, x1: hx1, z1: hz1, h, style: 'house' });
    // the front door with a little porch roof, a path to the sidewalk, a tree and maybe a garage + driveway
    const fx = front < 2 ? c : front === 2 ? hx1 : hx0, fz = front < 2 ? (front === 0 ? hz1 : hz0) : c;
    this.addDoor(fx, fz, fn[0], fn[1], 'house', 'House', true);
    const porch = (front < 2) ? [c - 1.5, c + 1.5, Math.min(fz, fz + fn[1] * 1.6), Math.max(fz, fz + fn[1] * 1.6)] : [Math.min(fx, fx + fn[0] * 1.6), Math.max(fx, fx + fn[0] * 1.6), c - 1.5, c + 1.5];
    this.gb.props.box(porch[0], porch[1], CURB + 2.7, CURB + 2.85, porch[2], porch[3], [0.92, 0.92, 0.9]);
    if (front < 2) this.gb.top.top(c - 0.7, c + 0.7, CURB + 0.02, Math.min(fz, front === 0 ? z1 : z0), Math.max(fz, front === 0 ? z1 : z0), 2, [0.8, 0.78, 0.74]);
    else this.gb.top.top(Math.min(fx, front === 2 ? x1 : x0), Math.max(fx, front === 2 ? x1 : x0), CURB + 0.02, c - 0.7, c + 0.7, 2, [0.8, 0.78, 0.74]);
    this.gb.grass.top(x0 + 0.3, x1 - 0.3, CURB + 0.006, z0 + 0.3, z1 - 0.3, 6);
    const tx = front < 2 ? (c > (x0 + x1) / 2 ? x0 + 2 : x1 - 2) : (front === 2 ? x1 - 2 : x0 + 2), tz = front < 2 ? (front === 0 ? z1 - 2 : z0 + 2) : (c > (z0 + z1) / 2 ? z0 + 2 : z1 - 2);
    if (R.chance(0.8) && !this.insideBuilding(tx, tz, 1.5)) this.props.tree(tx, tz, CURB, R.range(0.6, 0.9), b.district === 'residential' && R.chance(0.3) ? 'palm' : 'leaf');
    // low hedge along the front edge (with a gap for the path)
    if (R.chance(0.55)) { const hc = [0.22, 0.4, 0.2]; if (front < 2) { const zz = front === 0 ? z1 - 0.4 : z0 + 0.4; this.gb.props.box(x0 + 0.3, c - 1.2, CURB, CURB + 0.9, zz - 0.35, zz + 0.35, hc); this.gb.props.box(c + 1.2, x1 - 0.3, CURB, CURB + 0.9, zz - 0.35, zz + 0.35, hc); } else { const xx = front === 2 ? x1 - 0.4 : x0 + 0.4; this.gb.props.box(xx - 0.35, xx + 0.35, CURB, CURB + 0.9, z0 + 0.3, c - 1.2, hc); this.gb.props.box(xx - 0.35, xx + 0.35, CURB, CURB + 0.9, c + 1.2, z1 - 0.3, hc); } }
  },
  mansion(b, x0, z0, x1, z1, R) {
    const front = this.frontFace(b, x0, z0, x1, z1); const fn = [[0, 1], [0, -1], [1, 0], [-1, 0]][front]; const w = x1 - x0, d = z1 - z0; if (w < 14 || d < 14) return this.house(b, x0, z0, x1, z1, R);
    const modern = R.chance(0.4); const mw = Math.min(w - 6, R.range(16, 24)) / 2, md = Math.min(d - 9, R.range(11, 16)) / 2; const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    // set back from the street, garden in front
    const off = [[0, -2.5], [0, 2.5], [-2.5, 0], [2.5, 0]][front]; const hx = cx + off[0], hz = cz + off[1];
    const h = modern ? 7.4 : 7.0; const F = this.facade[modern ? 'glass' : 'stucco']; const tint = modern ? [1, 1, 1] : hexCol(R.pick([0xfff8ec, 0xf6efe2, 0xfbf3f0, 0xf2f2ee]), 1);
    const [ax, bx, az, bz] = front < 2 ? [hx - mw, hx + mw, hz - md, hz + md] : [hx - md, hx + md, hz - mw, hz + mw];
    F.gb.sides(ax, bx, CURB, CURB + h, az, bz, F.tw, F.th, tint);
    if (modern) { this.gb.roof.top(ax, bx, CURB + h, az, bz, 4, [0.8, 0.8, 0.8]); this.gb.metal.box(ax - 0.6, bx + 0.6, CURB + h, CURB + h + 0.35, az - 0.6, bz + 0.6, [1, 1, 1]); }
    else pitchedRoof(this.gb.props, ax, az, bx, bz, CURB + h, 2.8, [0.66, 0.32, 0.22], true, 0.8);
    // a wing / garage on one side
    const gw = 6.5; const side = R.chance(0.5) ? 1 : -1;
    if (front < 2) { const gx0 = side > 0 ? bx : ax - gw, gx1 = side > 0 ? bx + gw : ax; if (gx0 > x0 + 1 && gx1 < x1 - 1) { this.facade.stucco.gb.sides(gx0, gx1, CURB, CURB + 3.4, az + 2, bz, 12, 12, tint); this.gb.roof.top(gx0, gx1, CURB + 3.4, az + 2, bz, 4, [0.75, 0.75, 0.75]); this.boxCollider(gx0, gx1, az + 2, bz, 0, CURB + 3.4); } }
    else { const gz0 = side > 0 ? bz : az - gw, gz1 = side > 0 ? bz + gw : az; if (gz0 > z0 + 1 && gz1 < z1 - 1) { this.facade.stucco.gb.sides(ax + 2, bx, CURB, CURB + 3.4, gz0, gz1, 12, 12, tint); this.gb.roof.top(ax + 2, bx, CURB + 3.4, gz0, gz1, 4, [0.75, 0.75, 0.75]); this.boxCollider(ax + 2, bx, gz0, gz1, 0, CURB + 3.4); } }
    this.boxCollider(ax - 0.2, bx + 0.2, az - 0.2, bz + 0.2, 0, CURB + h + 2.8).bld = { style: modern ? 'glass' : 'stucco', tint, pad: 0.2 };
    this.buildings.push({ x0: ax, z0: az, x1: bx, z1: bz, h, style: modern ? 'glass' : 'stucco' });
    this.gb.grass.top(x0 + 0.4, x1 - 0.4, CURB + 0.006, z0 + 0.4, z1 - 0.4, 6);
    const fx = front < 2 ? hx : front === 2 ? bx : ax, fz = front < 2 ? (front === 0 ? bz : az) : hz;
    this.addDoor(fx, fz, fn[0], fn[1], 'mansion', 'Mansion', true);
    // columns at the entrance, a pool round the back, hedges round the plot with a gate, palms
    if (!modern) for (const s of [-2, 2]) { const px = front < 2 ? fx + s : fx + fn[0] * 1.8, pz = front < 2 ? fz + fn[1] * 1.8 : fz + s; const m = new THREE.Matrix4().makeTranslation(px, CURB + h / 2, pz); this.gb.props.geo(new THREE.CylinderGeometry(0.3, 0.34, h, 10), m, [0.95, 0.94, 0.9]); this.circleCollider(px, pz, 0.4, 0, CURB + h); }
    const back = [[0, -1], [0, 1], [-1, 0], [1, 0]][front]; const pcx = hx + back[0] * (front < 2 ? 0 : md + 4.5), pcz = hz + back[1] * (front < 2 ? md + 4.5 : 0);
    if (front < 2 ? (pcz - 3 > z0 + 0.8 && pcz + 3 < z1 - 0.8) : (pcx - 3 > x0 + 0.8 && pcx + 3 < x1 - 0.8)) this.props.pool(pcx - (front < 2 ? 5 : 2.5), pcz - (front < 2 ? 2.5 : 5), pcx + (front < 2 ? 5 : 2.5), pcz + (front < 2 ? 2.5 : 5), CURB);
    const hc = [0.18, 0.36, 0.17], t = 0.45, hh = 1.6; const gateC = front < 2 ? hx : hz;
    const runs = [[x0, x1, z0, z0 + t], [x0, x1, z1 - t, z1], [x0, x0 + t, z0, z1], [x1 - t, x1, z0, z1]];
    runs.forEach((r, q) => {
      const isFront = (front === 0 && q === 1) || (front === 1 && q === 0) || (front === 2 && q === 3) || (front === 3 && q === 2); const fq = [1, 0, 3, 2][front]; void isFront;
      if (q === fq) { // the street side: two pieces either side of the gate
        if (q < 2) { this.gb.props.box(r[0], gateC - 2.2, CURB, CURB + hh, r[2], r[3], hc); this.gb.props.box(gateC + 2.2, r[1], CURB, CURB + hh, r[2], r[3], hc); this.boxCollider(r[0], gateC - 2.2, r[2], r[3], 0, CURB + hh); this.boxCollider(gateC + 2.2, r[1], r[2], r[3], 0, CURB + hh); }
        else { this.gb.props.box(r[0], r[1], CURB, CURB + hh, r[2], gateC - 2.2, hc); this.gb.props.box(r[0], r[1], CURB, CURB + hh, gateC + 2.2, r[3], hc); this.boxCollider(r[0], r[1], r[2], gateC - 2.2, 0, CURB + hh); this.boxCollider(r[0], r[1], gateC + 2.2, r[3], 0, CURB + hh); }
      } else { this.gb.props.box(r[0], r[1], CURB, CURB + hh, r[2], r[3], hc); this.boxCollider(r[0], r[1], r[2], r[3], 0, CURB + hh); }
    });
    for (const [px, pz] of [[x0 + 2, z0 + 2], [x1 - 2, z0 + 2], [x0 + 2, z1 - 2], [x1 - 2, z1 - 2]]) if (R.chance(0.75) && !this.insideBuilding(px, pz, 1.5)) this.props.tree(px, pz, CURB, R.range(1.0, 1.4), 'palm');
  },
  soundStage(b, x0, z0, x1, z1, R) {
    const h = R.range(13, 17); const tint = hexCol(R.pick([0xe9dfc9, 0xd9d4c7, 0xefe6d2, 0xcfc8b8]), 1); const F = this.facade.warehouse;
    F.gb.sides(x0, x1, CURB, CURB + h, z0, z1, F.tw, F.th, tint); this.gb.roof.top(x0, x1, CURB + h, z0, z1, 4, [0.78, 0.78, 0.76]);
    // barrel roof feel: a raised band along the ridge
    if (x1 - x0 > z1 - z0) this.gb.props.box(x0, x1, CURB + h, CURB + h + 1.6, (z0 + z1) / 2 - (z1 - z0) * 0.3, (z0 + z1) / 2 + (z1 - z0) * 0.3, [0.8, 0.79, 0.76]);
    else this.gb.props.box((x0 + x1) / 2 - (x1 - x0) * 0.3, (x0 + x1) / 2 + (x1 - x0) * 0.3, CURB + h, CURB + h + 1.6, z0, z1, [0.8, 0.79, 0.76]);
    this.boxCollider(x0 - 0.3, x1 + 0.3, z0 - 0.3, z1 + 0.3, 0, CURB + h + 1.6).bld = { style: 'warehouse', tint };
    this.buildings.push({ x0, z0, x1, z1, h, style: 'warehouse' });
    const front = this.frontFace(b, x0, z0, x1, z1); const fn = [[0, 1], [0, -1], [1, 0], [-1, 0]][front];
    const fx = front < 2 ? (x0 + x1) / 2 : front === 2 ? x1 : x0, fz = front < 2 ? (front === 0 ? z1 : z0) : (z0 + z1) / 2;
    const n = (this.stageN = (this.stageN || 0) + 1);
    this.props.sign(`STAGE ${n + 2}`, fx + fn[0] * 0.35 + (front < 2 ? 0 : 0), CURB + h - 3, fz + fn[1] * 0.35, Math.atan2(fn[0], fn[1]), 8, 2.4, { bg: '#1b1b1b', fg: '#f2e8cf', border: '#f2e8cf' });
    // big elephant door (painted) beside the people door
    const sx = front < 2 ? fx + 6 : fx + fn[0] * 0.08, sz = front < 2 ? fz + fn[1] * 0.08 : fz + 6;
    if (front < 2) this.gb.metal.box(sx - 3.5, sx + 3.5, CURB, CURB + 8, Math.min(sz, sz + fn[1] * 0.15), Math.max(sz, sz + fn[1] * 0.15), [0.6, 0.62, 0.65]);
    else this.gb.metal.box(Math.min(sx, sx + fn[0] * 0.15), Math.max(sx, sx + fn[0] * 0.15), CURB, CURB + 8, sz - 3.5, sz + 3.5, [0.6, 0.62, 0.65]);
    this.addDoor(front < 2 ? fx - 4 : fx, front < 2 ? fz : fz - 4, fn[0], fn[1], 'studio', 'Sound stage', true);
  },

  // =================== shop fronts: one atlas, every unit a different shop ===================
  ensureShops() {
    if (this.shopAtlas) return;
    const A = TX.shopAtlas(); this.shopAtlas = A;
    const m = new THREE.MeshStandardMaterial({ map: A.map, emissiveMap: A.emissiveMap, emissive: 0xffffff, emissiveIntensity: 0, roughnessMap: A.rm, metalnessMap: A.rm, normalMap: A.normalMap, normalScale: new THREE.Vector2(0.7, -0.7), roughness: 1, metalness: 1 });
    this.shopMat = m; this.facadeMats.push(m); this.shopGB = new GB(); this.shops = [{ mat: m, gb: this.shopGB }]; this.shopLast = -1;
  },
  pickShop(R) { const n = this.shopAtlas.cells.length; let k; do k = Math.floor(R() * n); while (k === this.shopLast); this.shopLast = k; return this.shopAtlas.cells[k]; },
  // shop units along a polygon's edges (positive orientation), the band from y0 to y0+4.5. returns the faces with
  // their units so the caller can put the building's door in one of them
  shopBandEdges(edges, y0, R) {
    this.ensureShops(); const out = []; const y1 = y0 + 4.5;
    for (const { S, Rd, N, L } of edges) {
      if (L < 5) continue; const n = Math.max(1, Math.round(L / 11)); const uw = L / n; const units = [];
      for (let k = 0; k < n; k++) {
        const cell = this.pickShop(R); const ax = S[0] + Rd[0] * k * uw, az = S[1] + Rd[1] * k * uw, bx = ax + Rd[0] * uw, bz = az + Rd[1] * uw;
        this.shopGB.quad([ax, y0, az], [bx, y0, bz], [bx, y1, bz], [ax, y1, az], [N[0], 0, N[1]], cell.u0, cell.u1, cell.v0, cell.v1, [1, 1, 1]); units.push({ cell, k });
      }
      // awning ledge above the shops
      const ex = S[0] + Rd[0] * L, ez = S[1] + Rd[1] * L; const m = new THREE.Matrix4(); const yaw = Math.atan2(Rd[0], Rd[1]);
      m.makeRotationY(yaw); m.setPosition((S[0] + ex) / 2 + N[0] * 0.35, y1 + 0.17, (S[1] + ez) / 2 + N[1] * 0.35); this.gb.metal.geo(new THREE.BoxGeometry(0.7, 0.35, L + 0.4), m, [1, 1, 1]);
      out.push({ S, Rd, N, L, uw, units });
    }
    return out;
  },
  shopBandBox(x0, z0, x1, z1, y0, R) {
    const o = 0.25; const X0 = x0 - o, X1 = x1 + o, Z0 = z0 - o, Z1 = z1 + o;
    return this.shopBandEdges([
      { S: [X0, Z1], Rd: [1, 0], N: [0, 1], L: X1 - X0, face: 0 }, { S: [X1, Z0], Rd: [-1, 0], N: [0, -1], L: X1 - X0, face: 1 },
      { S: [X1, Z1], Rd: [0, -1], N: [1, 0], L: Z1 - Z0, face: 2 }, { S: [X0, Z0], Rd: [0, 1], N: [-1, 0], L: Z1 - Z0, face: 3 }].map((e) => e), y0, R);
  },
  shopBandPoly(poly, y0, R) {
    const p = inset(orient(poly), -0.25); const edges = [];
    for (let i = 0; i < p.length; i++) { const a = p[i], b = p[(i + 1) % p.length]; const ex = b[0] - a[0], ez = b[1] - a[1], L = Math.hypot(ex, ez); if (L < 0.01) continue; edges.push({ S: b, Rd: [-ex / L, -ez / L], N: [ez / L, -ex / L], L }); }
    return this.shopBandEdges(edges, y0, R);
  },
  // put the building's door in the shop unit on the face nearest the street
  shopDoor(b, faces) {
    let best = null, bd = 1e9;
    for (const f of faces) { const mx = f.S[0] + f.Rd[0] * f.L / 2, mz = f.S[1] + f.Rd[1] * f.L / 2; const d = SLAB - Math.max(Math.abs(mx - b.cx), Math.abs(mz - b.cz)); if (d < bd) { bd = d; best = f; } }
    if (!best || !best.units.length) return;
    const u = best.units[Math.floor(best.units.length / 2)]; const t = (u.k + u.cell.doorU) * best.uw; const x = best.S[0] + best.Rd[0] * t, z = best.S[1] + best.Rd[1] * t;
    this.addDoor(x, z, best.N[0], best.N[1], 'shop', titleCase(u.cell.name), false);
  },

  // =================== supermarkets (walk in) ===================
  placeMarket(b, rects) {
    const { cx, cz } = b; const NAMES = [['HOLE FOODS', '#2d6a4f', '#ffffff'], ['COSTGO', '#c1121f', '#ffffff'], ["TRADER JOEL'S", '#9d0208', '#ffe8d6'], ['VONZ', '#d00000', '#ffffff'], ["RALPHIE'S", '#1d3557', '#ffd166']];
    const nm = NAMES[(this.marketN = (this.marketN || 0) + 1) % NAMES.length];
    const x0 = cx - 24, x1 = cx + 24, z0 = cz - LOT + 15, z1 = cz + 12, h = CURB + 7.5, t = 0.35; const gx = cx;
    this.ensureStoreMats(); this.ensureMarketMats();
    const F = this.facade.warehouse; const tint = hexCol(R2(nm[0]) ? 0xe8e2d6 : 0xd9dde2);
    const wall = (ax0, ax1, az0, az1) => { F.gb.sides(ax0, ax1, CURB, h, az0, az1, F.tw, F.th, tint); this.gb.roof.top(ax0, ax1, h, az0, az1, 4, [0.6, 0.6, 0.6]); this.boxCollider(ax0, ax1, az0, az1, 0, h); };
    wall(x0, x1, z1 - t, z1); wall(x0, x0 + t, z0, z1); wall(x1 - t, x1, z0, z1);
    // front: two automatic-door openings with glass between them
    const doors = [gx - 9, gx + 9], dw = 4;
    let px = x0; for (const d of [...doors, x1 + dw / 2]) { const a = px, c = Math.min(x1, d - dw / 2); if (c - a > 0.2) { const gm = new THREE.Mesh(new THREE.PlaneGeometry(c - a, 3.2), this.storeMat.glass); gm.position.set((a + c) / 2, CURB + 1.6, z0); gm.rotation.y = Math.PI; this.root.add(gm); this.boxCollider(a, c, z0 - 0.12, z0 + 0.12, 0, h); F.gb.sides(a, c, CURB + 3.2, h, z0, z0 + t, F.tw, F.th, tint); } px = d + dw / 2; }
    for (const d of doors) { this.gb.metal.box(d - dw / 2 - 0.15, d - dw / 2, CURB, CURB + 3.3, z0 - 0.1, z0 + 0.1, [1, 1, 1]); this.gb.metal.box(d + dw / 2, d + dw / 2 + 0.15, CURB, CURB + 3.3, z0 - 0.1, z0 + 0.1, [1, 1, 1]); this.gb.metal.box(d - dw / 2, d + dw / 2, CURB + 3.2, CURB + 3.35, z0 - 0.1, z0 + 0.1, [1, 1, 1]); F.gb.sides(d - dw / 2, d + dw / 2, CURB + 3.35, h, z0, z0 + t, F.tw, F.th, tint); }
    this.gb.roof.top(x0, x1, h, z0, z1, 4, [0.72, 0.72, 0.72]);
    this.gb.props.box(x0 - 0.3, x1 + 0.3, h, h + 2.2, z0 - 0.4, z0 + 0.2, hexCol(nm[1])); // parapet the sign sits on
    this.props.sign(nm[0], gx, h + 1.1, z0 - 0.5, Math.PI, Math.min(30, 4 + nm[0].length * 2.2), 2.4, { bg: nm[1], fg: nm[2] });
    // inside: tiled floor, light panels, aisles of shelves, a fridge wall and the checkouts
    const M = this.marketGB, ix0 = x0 + t + 0.01, ix1 = x1 - t - 0.01, iz0 = z0 + 0.15, iz1 = z1 - t - 0.01;
    this.storeGB.floor.top(ix0, ix1, CURB + 0.02, iz0, iz1, 2.5);
    this.storeGB.ceil.quad([ix0, h - 0.02, iz0], [ix1, h - 0.02, iz0], [ix1, h - 0.02, iz1], [ix0, h - 0.02, iz1], [0, -1, 0], 0, (ix1 - ix0) / 3, 0, (iz1 - iz0) / 3);
    this.storeGB.plaster.quad([ix0, CURB, iz1], [ix0, CURB, iz0], [ix0, h, iz0], [ix0, h, iz1], [1, 0, 0], 0, 1, 0, 1);
    this.storeGB.plaster.quad([ix1, CURB, iz0], [ix1, CURB, iz1], [ix1, h, iz1], [ix1, h, iz0], [-1, 0, 0], 0, 1, 0, 1);
    this.storeGB.plaster.quad([ix1, h - 3, iz1], [ix0, h - 3, iz1], [ix0, h, iz1], [ix1, h, iz1], [0, 0, -1], 0, 1, 0, 1);
    { const zf = z0 + t + 0.012; this.storeGB.plaster.quad([ix0, CURB + 3.2, zf], [ix1, CURB + 3.2, zf], [ix1, h, zf], [ix0, h, zf], [0, 0, 1], 0, 1, 0, 1); } // inside, above the glass front
    // fridge wall along the back
    M.fridge.quad([ix1, CURB, iz1 - 0.6], [ix0, CURB, iz1 - 0.6], [ix0, CURB + 2.6, iz1 - 0.6], [ix1, CURB + 2.6, iz1 - 0.6], [0, 0, -1], 0, (ix1 - ix0) / 8, 0, 1);
    this.gb.props.box(ix0, ix1, CURB + 2.6, h - 3, iz1 - 0.7, iz1, [0.9, 0.9, 0.92]); this.boxCollider(ix0, ix1, iz1 - 0.7, iz1, 0, h);
    // aisles
    const sh = 1.9; let shelfK = 0;
    for (let az = z0 + 10; az < iz1 - 3.5; az += 3.6) {
      for (const [a, c] of [[ix0 + 2, gx - 1.6], [gx + 1.6, ix1 - 2]]) {
        const v = shelfK++ % 3; const L = c - a;
        M.shelf[v].quad([a, CURB, az + 0.6], [c, CURB, az + 0.6], [c, CURB + sh, az + 0.6], [a, CURB + sh, az + 0.6], [0, 0, 1], 0, L / 8, 0, 1);
        M.shelf[(v + 1) % 3].quad([c, CURB, az - 0.6], [a, CURB, az - 0.6], [a, CURB + sh, az - 0.6], [c, CURB + sh, az - 0.6], [0, 0, -1], 0, L / 8, 0, 1);
        this.gb.props.box(a - 0.05, c + 0.05, CURB + sh, CURB + sh + 0.06, az - 0.62, az + 0.62, [0.75, 0.77, 0.8]);
        this.gb.props.box(a - 0.06, a, CURB, CURB + sh, az - 0.6, az + 0.6, [0.82, 0.84, 0.86]); this.gb.props.box(c, c + 0.06, CURB, CURB + sh, az - 0.6, az + 0.6, [0.82, 0.84, 0.86]);
        this.boxCollider(a, c, az - 0.62, az + 0.62, 0, CURB + sh);
      }
    }
    // checkouts by the doors
    for (let k = 0; k < 4; k++) { const ccx = gx - 13.5 + k * 9, ccz = z0 + 5.2; this.gb.props.box(ccx - 0.5, ccx + 0.5, CURB, CURB + 0.95, ccz - 2, ccz + 2, [0.25, 0.27, 0.3]); this.gb.metal.box(ccx - 0.45, ccx + 0.45, CURB + 0.95, CURB + 1.0, ccz - 1.9, ccz + 1.9, [1, 1, 1]); this.gb.props.box(ccx - 0.25, ccx + 0.25, CURB + 1.0, CURB + 1.35, ccz + 1.2, ccz + 1.7, [0.15, 0.15, 0.17]); this.boxCollider(ccx - 0.5, ccx + 0.5, ccz - 2, ccz + 2, 0, CURB + 1); }
    // parking lot out front
    const L = LOT; this.gb.asphalt.top(cx - L, cx + L, CURB + 0.004, cz - L, z0 - 0.3, 12);
    for (let k = -7; k <= 7; k++) { const sx = cx + k * 3.1; this.gb.props.box(sx - 0.06, sx + 0.06, CURB + 0.006, CURB + 0.012, z0 - 6.5, z0 - 1.2, [0.92, 0.92, 0.9]); if (Math.abs(k) < 7 && Math.abs(k) > 0) this.parkingSlots.push({ x: sx + 1.55, z: z0 - 3.9, yaw: 0, lot: true }); }
    for (const [ux, uz] of [[cx - 20, cz - L + 2], [cx + 20, cz - L + 2]]) { this.props.lamp(ux, uz, CURB); }
    for (let k = 0; k < 3; k++) this.props.add('trash', gx - 4 + k * 4, z0 - 0.8, 0, CURB);
    this.buildings.push({ x0, z0, x1, z1, h: 7.5, style: 'market' });
    const st = { market: true, name: titleCase(nm[0]), x: gx, z: z0 - 2, door: [gx, z0], x0: ix0, x1: ix1, z0: iz0, z1: iz1, roofY: h, clerk: [gx - 13.5 + 0.9, z0 + 5.2], light: [gx, h - 0.7, (z0 + z1) / 2] };
    (this.specials.markets || (this.specials.markets = [])).push(st);
    return rects.flatMap(([a, c, e, f]) => [[a, z1 + 1, e, f]]).filter(([a, c, e, f]) => e - a > 6 && f - c > 6);
  },
  ensureMarketMats() {
    if (this.marketGB) return;
    this.marketMats = { shelf: [1, 2, 3].map((s) => new THREE.MeshStandardMaterial({ map: TX.groceries(s), roughness: 0.6 })), fridge: new THREE.MeshStandardMaterial({ map: TX.groceries(9), emissiveMap: TX.groceries(9), emissive: 0xbfe6ff, emissiveIntensity: 0.55, roughness: 0.15, metalness: 0.2 }) };
    this.marketGB = { shelf: [new GB(), new GB(), new GB()], fridge: new GB() };
  },

  // =================== doors and the rooms behind them ===================
  // (x, z) on the facade, (nx, nz) pointing out. draw: put a door panel there (shop doors are painted on)
  addDoor(x, z, nx, nz, kind, name, draw = true, y = 0) {
    const yaw = Math.atan2(nx, nz);
    if (draw) {
      const m = new THREE.Matrix4(); m.makeRotationY(yaw); m.setPosition(x + nx * 0.06, CURB + y + 1.2, z + nz * 0.06);
      const frame = [0.92, 0.92, 0.9], panel = kind === 'office' ? [0.16, 0.2, 0.26] : kind === 'mansion' ? [0.32, 0.18, 0.1] : kind === 'studio' ? [0.45, 0.47, 0.5] : [0.38, 0.23, 0.14];
      this.gb.props.geo(new THREE.BoxGeometry(1.7, 2.6, 0.12), m, frame);
      m.makeRotationY(yaw); m.setPosition(x + nx * 0.13, CURB + y + 1.15, z + nz * 0.13); this.gb.props.geo(new THREE.BoxGeometry(1.3, 2.3, 0.06), m, panel);
      m.makeRotationY(yaw); m.setPosition(x + nx * 0.18 + Math.cos(yaw) * 0.45, CURB + y + 1.1, z + nz * 0.18 - Math.sin(yaw) * 0.45); this.gb.metal.geo(new THREE.BoxGeometry(0.06, 0.18, 0.06), m, [1, 1, 1]);
      if (kind === 'office' || kind === 'apartment' || kind === 'loft') { m.makeRotationY(yaw); m.setPosition(x + nx * 0.7, CURB + y + 2.85, z + nz * 0.7); this.gb.metal.geo(new THREE.BoxGeometry(2.4, 0.12, 1.4), m, [1, 1, 1]); }
    }
    const d = { x: x + nx * 0.75, z: z + nz * 0.75, y: CURB + y, fx: x, fz: z, nx, nz, kind, name };
    this.doors.push(d); const key = Math.floor(d.x / 24) + ',' + Math.floor(d.z / 24); const g = this.doorGrid || (this.doorGrid = new Map()); if (!g.has(key)) g.set(key, []); g.get(key).push(d);
    return d;
  },
  doorNear(x, z, r = 1.5) {
    if (!this.doorGrid) return null; const ci = Math.floor(x / 24), cj = Math.floor(z / 24); let best = null, bd = r;
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) { const L = this.doorGrid.get((ci + di) + ',' + (cj + dj)); if (!L) continue; for (const d of L) { const dd = Math.hypot(d.x - x, d.z - z); if (dd < bd) { bd = dd; best = d; } } }
    return best;
  },
  roomAt(x, z) { for (const r of this.rooms) if (x > r.x0 - 0.5 && x < r.x1 + 0.5 && z > r.z0 - 0.5 && z < r.z1 + 0.5) return r; return null; },
  roomFor(kind) { const map = { beach: 'apartment' }; const k = map[kind] || kind; return this.rooms.find((r) => r.kind === k) || this.rooms[0]; },
  buildRooms(R) {
    this.roomRoot = new THREE.Group(); this.scene.add(this.roomRoot);
    const mats = {
      wood: new THREE.MeshStandardMaterial({ map: TX.planks(), roughness: 0.55 }), tile: new THREE.MeshStandardMaterial({ map: TX.tiles(), roughness: 0.3, metalness: 0.05 }),
      carpet: new THREE.MeshStandardMaterial({ color: 0x5b6475, roughness: 1 }), marble: (() => { const c = TX.concrete(2, 225); return new THREE.MeshStandardMaterial({ map: c.map, color: 0xf6f3ee, roughness: 0.12, metalness: 0.05 }); })(),
      concrete: (() => { const c = TX.concrete(2, 120); return new THREE.MeshStandardMaterial({ map: c.map, roughness: 0.85 }); })(),
      wall: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 }), props: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0.1 }),
      glow: new THREE.MeshBasicMaterial({ color: 0xfff6e6 }), screen: new THREE.MeshBasicMaterial({ color: 0x6fb7ff }), window: new THREE.MeshBasicMaterial({ color: 0x9fd0ff }),
      shelf: this.marketMats ? this.marketMats.shelf[0] : new THREE.MeshStandardMaterial({ color: 0xcccccc }),
    };
    this.roomMats = mats; const G = {}; for (const k in mats) G[k] = new GB(); this.roomGB = G;
    const kinds = [['apartment', 'Apartment', 11, 8, 3, 'wood', [0.94, 0.92, 0.88]], ['office', 'Office floor', 17, 11, 3.2, 'carpet', [0.92, 0.93, 0.95]], ['house', 'House', 13, 9, 3, 'wood', [0.96, 0.9, 0.82]],
      ['mansion', 'Mansion', 22, 16, 6.5, 'marble', [0.97, 0.95, 0.9]], ['loft', 'Loft', 16, 12, 5, 'concrete', [0.78, 0.5, 0.42]], ['studio', 'Sound stage', 26, 18, 9, 'concrete', [0.2, 0.21, 0.23]], ['shop', 'Shop', 12, 9, 3.4, 'tile', [0.95, 0.95, 0.93]]];
    kinds.forEach(([kind, name, w, d, h, floor, wallCol], q) => {
      const cx = ROOM_X + 300 + q * 70, cz = 0; const x0 = cx - w / 2, x1 = cx + w / 2, z0 = cz - d / 2, z1 = cz + d / 2, y0 = CURB, y1 = CURB + h;
      G[floor].top(x0, x1, y0 + 0.005, z0, z1, floor === 'tile' ? 2.5 : 3);
      const wl = G.wall, wcol = wallCol, tw = 3, th = 3;
      // walls facing in, ceiling facing down, colliders round the outside
      wl.quad([x1, y0, z1], [x0, y0, z1], [x0, y1, z1], [x1, y1, z1], [0, 0, -1], 0, w / tw, 0, h / th, wcol);
      wl.quad([x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [0, 0, 1], 0, w / tw, 0, h / th, wcol);
      wl.quad([x0, y0, z1], [x0, y0, z0], [x0, y1, z0], [x0, y1, z1], [1, 0, 0], 0, d / tw, 0, h / th, wcol);
      wl.quad([x1, y0, z0], [x1, y0, z1], [x1, y1, z1], [x1, y1, z0], [-1, 0, 0], 0, d / tw, 0, h / th, wcol);
      G.wall.quad([x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1], [0, -1, 0], 0, 1, 0, 1, kind === 'studio' ? [0.12, 0.12, 0.13] : [0.97, 0.97, 0.96]);
      for (const [a, b, c, e] of [[x0 - 1, x1 + 1, z0 - 1, z0], [x0 - 1, x1 + 1, z1, z1 + 1], [x0 - 1, x0, z0, z1], [x1, x1 + 1, z0, z1]]) this.boxCollider(a, b, c, e, -1, y1 + 2);
      G.props.box(x0, x1, y0, y0 + 0.12, z1 - 0.03, z1, [0.25, 0.22, 0.2]); G.props.box(x0, x1, y0, y0 + 0.12, z0, z0 + 0.03, [0.25, 0.22, 0.2]);
      // ceiling lights
      if (kind !== 'studio') for (let lx = x0 + 3; lx < x1 - 1; lx += 4.5) for (let lz = z0 + 2.5; lz < z1 - 1; lz += 4) down(G.glow, lx - 0.6, lx + 0.6, y1 - 0.03, lz - 0.6, lz + 0.6);
      // the way out: a door in the south wall (-z) with an EXIT sign over it
      const ex = cx; G.props.box(ex - 0.85, ex + 0.85, y0, y0 + 2.6, z0, z0 + 0.1, [0.92, 0.92, 0.9]); G.props.box(ex - 0.65, ex + 0.65, y0, y0 + 2.3, z0 + 0.1, z0 + 0.16, kind === 'office' ? [0.16, 0.2, 0.26] : [0.38, 0.23, 0.14]);
      G.glow.quad([ex - 0.45, y0 + 2.75, z0 + 0.06], [ex + 0.45, y0 + 2.75, z0 + 0.06], [ex + 0.45, y0 + 3.05, z0 + 0.06], [ex - 0.45, y0 + 3.05, z0 + 0.06], [0, 0, 1], 0, 1, 0, 1);
      const room = { kind, name, x0, z0, x1, z1, roofY: y1, spawn: [ex, z0 + 1.6, 0], exit: [ex, z0 + 0.9], light: [cx, y1 - 0.6, cz] };
      this.rooms.push(room);
      this.furnish(room, G, R, w, d, h);
    });
    const add = (gb, mat, recv = true) => { if (gb.empty) return; const m = new THREE.Mesh(gb.build(), mat); m.receiveShadow = recv; m.castShadow = false; this.roomRoot.add(m); };
    for (const k in G) add(G[k], mats[k]);
  },
  // furniture for each kind of room (boxes, vertex coloured)
  furnish(r, G, R, w, d, h) {
    const P2 = G.props; const y = CURB; const cx = (r.x0 + r.x1) / 2, cz = (r.z0 + r.z1) / 2; const col = (x0, x1, z0, z1, hh) => this.boxCollider(x0, x1, z0, z1, 0, y + hh);
    const box = (x0, x1, y0, y1, z0, z1, c) => P2.box(x0, x1, y + y0, y + y1, z0, z1, c);
    const sofa = (x, z, ang, c) => { const L = 2.4, D = 0.95; if (ang === 0) { box(x - L / 2, x + L / 2, 0.15, 0.5, z - D / 2, z + D / 2, c); box(x - L / 2, x + L / 2, 0.5, 0.95, z + D / 2 - 0.25, z + D / 2, c); box(x - L / 2, x - L / 2 + 0.22, 0.5, 0.7, z - D / 2, z + D / 2, c); box(x + L / 2 - 0.22, x + L / 2, 0.5, 0.7, z - D / 2, z + D / 2, c); col(x - L / 2, x + L / 2, z - D / 2, z + D / 2, 0.9); } else { box(x - D / 2, x + D / 2, 0.15, 0.5, z - L / 2, z + L / 2, c); box(x + D / 2 - 0.25, x + D / 2, 0.5, 0.95, z - L / 2, z + L / 2, c); col(x - D / 2, x + D / 2, z - L / 2, z + L / 2, 0.9); } };
    const table = (x, z, w2, d2, hh, c) => { box(x - w2 / 2, x + w2 / 2, hh - 0.06, hh, z - d2 / 2, z + d2 / 2, c); for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) box(x + sx * (w2 / 2 - 0.08) - 0.04, x + sx * (w2 / 2 - 0.08) + 0.04, 0, hh - 0.06, z + sz * (d2 / 2 - 0.08) - 0.04, z + sz * (d2 / 2 - 0.08) + 0.04, [0.2, 0.18, 0.16]); col(x - w2 / 2, x + w2 / 2, z - d2 / 2, z + d2 / 2, hh); };
    const plant = (x, z) => { const m = new THREE.Matrix4().makeTranslation(x, y + 0.25, z); P2.geo(new THREE.CylinderGeometry(0.25, 0.2, 0.5, 10), m, [0.6, 0.35, 0.25]); m.makeTranslation(x, y + 0.95, z); P2.geo(new THREE.IcosahedronGeometry(0.5, 0), m, [0.25, 0.5, 0.25]); col(x - 0.3, x + 0.3, z - 0.3, z + 0.3, 1); };
    const screen = (x, z, w2, hh, yb, facing) => { const z2 = z + facing * 0.04; G.screen.quad(facing > 0 ? [x - w2 / 2, y + yb, z2] : [x + w2 / 2, y + yb, z2], facing > 0 ? [x + w2 / 2, y + yb, z2] : [x - w2 / 2, y + yb, z2], facing > 0 ? [x + w2 / 2, y + yb + hh, z2] : [x - w2 / 2, y + yb + hh, z2], facing > 0 ? [x - w2 / 2, y + yb + hh, z2] : [x + w2 / 2, y + yb + hh, z2], [0, 0, facing], 0, 1, 0, 1); };
    const win = (x, w2, hh, yb, zWall, facing) => { G.window.quad(facing < 0 ? [x + w2 / 2, y + yb, zWall] : [x - w2 / 2, y + yb, zWall], facing < 0 ? [x - w2 / 2, y + yb, zWall] : [x + w2 / 2, y + yb, zWall], facing < 0 ? [x - w2 / 2, y + yb + hh, zWall] : [x + w2 / 2, y + yb + hh, zWall], facing < 0 ? [x + w2 / 2, y + yb + hh, zWall] : [x - w2 / 2, y + yb + hh, zWall], [0, 0, facing], 0, 1, 0, 1); P2.box(x - w2 / 2 - 0.08, x + w2 / 2 + 0.08, y + yb - 0.1, y + yb, zWall + facing * 0.12, zWall, [0.95, 0.95, 0.95]); };
    const zN = r.z1 - 0.02, zS = r.z0;
    if (r.kind === 'apartment' || r.kind === 'house') {
      const warm = r.kind === 'house';
      for (let k = 0; k < 3; k++) win(r.x0 + 2 + k * (w - 4) / 2, 1.6, 1.4, 1.0, zN, -1);
      box(cx - 1.8, cx + 1.8, 0, 0.01, cz - 1.2, cz + 1.4, [0.7, 0.3, 0.25]); // rug
      sofa(cx, cz + 1.4, 0, warm ? [0.45, 0.3, 0.22] : [0.3, 0.38, 0.5]); table(cx, cz - 0.1, 1.2, 0.6, 0.42, [0.5, 0.36, 0.24]);
      box(cx - 1.1, cx + 1.1, 0, 0.55, cz - 2.3, cz - 1.9, [0.2, 0.2, 0.22]); box(cx - 0.9, cx + 0.9, 0.55, 1.55, cz - 2.18, cz - 2.1, [0.05, 0.05, 0.06]); screen(cx, cz - 2.09, 1.7, 0.9, 0.6, 1); col(cx - 1.1, cx + 1.1, cz - 2.3, cz - 1.9, 1.5);
      // kitchen along the east wall
      box(r.x1 - 0.7, r.x1, 0, 0.92, cz - 3, cz + 2, [0.9, 0.9, 0.88]); box(r.x1 - 0.75, r.x1, 0.92, 0.97, cz - 3, cz + 2, [0.2, 0.2, 0.22]); box(r.x1 - 0.4, r.x1, 1.5, 2.3, cz - 3, cz + 2, [0.9, 0.9, 0.88]); col(r.x1 - 0.75, r.x1, cz - 3, cz + 2, 1);
      box(r.x1 - 0.8, r.x1, 0, 1.9, cz + 2.1, cz + 2.9, [0.85, 0.87, 0.9]); col(r.x1 - 0.8, r.x1, cz + 2.1, cz + 2.9, 2);
      // bed in the west corner
      box(r.x0, r.x0 + 2.1, 0, 0.45, r.z1 - 2.6, r.z1 - 0.1, [0.4, 0.28, 0.2]); box(r.x0 + 0.05, r.x0 + 2.05, 0.45, 0.62, r.z1 - 2.55, r.z1 - 0.15, [0.95, 0.95, 0.97]); box(r.x0 + 0.2, r.x0 + 1.9, 0.62, 0.78, r.z1 - 0.7, r.z1 - 0.25, [0.9, 0.9, 0.95]); box(r.x0 + 0.05, r.x0 + 2.05, 0.62, 0.66, r.z1 - 2.55, r.z1 - 1.0, warm ? [0.7, 0.2, 0.2] : [0.25, 0.45, 0.6]); col(r.x0, r.x0 + 2.1, r.z1 - 2.6, r.z1 - 0.1, 0.8);
      table(r.x0 + 1.3, cz - 2, 1.4, 0.9, 0.75, [0.55, 0.4, 0.28]); plant(r.x0 + 0.5, zS + 0.6); plant(r.x1 - 0.5, zS + 0.6);
      if (warm) { box(cx - 1, cx + 1, 0, 1.2, zN - 0.5, zN, [0.6, 0.55, 0.5]); box(cx - 0.6, cx + 0.6, 0.15, 0.85, zN - 0.52, zN - 0.48, [0.1, 0.08, 0.06]); G.glow.quad([cx - 0.5, y + 0.2, zN - 0.53], [cx + 0.5, y + 0.2, zN - 0.53], [cx + 0.5, y + 0.6, zN - 0.53], [cx - 0.5, y + 0.6, zN - 0.53], [0, 0, -1], 0, 1, 0, 1); }
    } else if (r.kind === 'office') {
      for (let k = 0; k < 4; k++) win(r.x0 + 2.2 + k * (w - 4.4) / 3, 2.6, 1.8, 0.9, zN, -1);
      for (let row = 0; row < 3; row++) for (let k = 0; k < 4; k++) {
        const dx = r.x0 + 2.6 + k * 3.6, dz = r.z0 + 3.2 + row * 2.7; box(dx - 0.8, dx + 0.8, 0.72, 0.76, dz - 0.4, dz + 0.4, [0.85, 0.85, 0.83]); box(dx - 0.75, dx - 0.7, 0, 0.72, dz - 0.35, dz + 0.35, [0.3, 0.3, 0.32]); box(dx + 0.7, dx + 0.75, 0, 0.72, dz - 0.35, dz + 0.35, [0.3, 0.3, 0.32]);
        box(dx - 0.3, dx + 0.3, 0.76, 1.15, dz + 0.15, dz + 0.2, [0.08, 0.08, 0.09]); screen(dx, dz + 0.14, 0.52, 0.32, 0.8, -1); box(dx - 0.25, dx + 0.25, 0, 0.5, dz - 0.8, dz - 0.45, [0.15, 0.15, 0.18]); col(dx - 0.8, dx + 0.8, dz - 0.4, dz + 0.4, 0.8);
      }
      table(r.x1 - 3, cz + 1.5, 3, 1.4, 0.75, [0.4, 0.3, 0.22]); plant(r.x1 - 0.6, zN - 0.6); plant(r.x0 + 0.6, zN - 0.6); box(r.x1 - 0.6, r.x1 - 0.2, 0, 1.3, zS + 1.2, zS + 1.6, [0.85, 0.9, 0.95]); col(r.x1 - 0.6, r.x1 - 0.2, zS + 1.2, zS + 1.6, 1.3);
    } else if (r.kind === 'mansion') {
      // grand staircase up to a gallery on the north side, chandelier, piano, sofas, columns
      for (let k = 0; k < 12; k++) box(cx - 2.2, cx + 2.2, 0, 0.27 * (k + 1), zN - 5.5 + k * 0.32, zN - 5.5 + (k + 1) * 0.32, [0.95, 0.94, 0.92]);
      box(r.x0, r.x1, 3.2, 3.45, zN - 2, zN, [0.9, 0.88, 0.85]); col(cx - 2.2, cx + 2.2, zN - 5.5, zN, 3.4);
      for (let k = 0; k < 13; k++) box(r.x0 + k * w / 12 - 0.05, r.x0 + k * w / 12 + 0.05, 3.45, 4.4, zN - 2.05, zN - 1.95, [0.8, 0.7, 0.4]); box(r.x0, r.x1, 4.35, 4.45, zN - 2.08, zN - 1.92, [0.8, 0.7, 0.4]);
      for (const sx of [-6, -3, 3, 6]) { const m = new THREE.Matrix4().makeTranslation(cx + sx, y + h / 2, zS + 4); P2.geo(new THREE.CylinderGeometry(0.35, 0.4, h, 12), m, [0.96, 0.95, 0.92]); col(cx + sx - 0.4, cx + sx + 0.4, zS + 3.6, zS + 4.4, h); }
      const m = new THREE.Matrix4().makeTranslation(cx, y + h - 1.6, cz); G.glow.geo(new THREE.IcosahedronGeometry(0.9, 1), m, [1, 1, 1]); m.makeTranslation(cx, y + h - 0.6, cz); P2.geo(new THREE.CylinderGeometry(0.03, 0.03, 1.2, 4), m, [0.8, 0.7, 0.4]);
      sofa(r.x0 + 3.5, cz, 1, [0.55, 0.12, 0.15]); sofa(r.x0 + 6.5, cz, 0, [0.55, 0.12, 0.15]); table(r.x0 + 5.5, cz - 1.5, 1.6, 0.8, 0.45, [0.25, 0.15, 0.1]);
      box(r.x1 - 4.5, r.x1 - 2.5, 0, 1.0, cz - 1, cz + 0.6, [0.04, 0.04, 0.05]); box(r.x1 - 4.5, r.x1 - 2.5, 1.0, 1.05, cz - 1, cz - 0.6, [0.95, 0.95, 0.95]); col(r.x1 - 4.5, r.x1 - 2.5, cz - 1, cz + 0.6, 1.1);
      for (const px of [r.x0 + 0.05, r.x1 - 0.05]) for (const pz of [cz - 3, cz + 1]) { const s = px < cx ? 1 : -1; P2.box(Math.min(px, px + s * 0.08), Math.max(px, px + s * 0.08), y + 2, y + 3.6, pz - 1, pz + 1, [0.75, 0.6, 0.25]); G.screen.quad(s > 0 ? [px + 0.09, y + 2.15, pz + 0.85] : [px - 0.09, y + 2.15, pz - 0.85], s > 0 ? [px + 0.09, y + 2.15, pz - 0.85] : [px - 0.09, y + 2.15, pz + 0.85], s > 0 ? [px + 0.09, y + 3.45, pz - 0.85] : [px - 0.09, y + 3.45, pz + 0.85], s > 0 ? [px + 0.09, y + 3.45, pz + 0.85] : [px - 0.09, y + 3.45, pz - 0.85], [s, 0, 0], 0, 1, 0, 1); }
      box(cx - 3, cx + 3, 0, 0.01, zS + 1.2, zS + 9, [0.55, 0.1, 0.12]); plant(r.x0 + 1, zS + 1); plant(r.x1 - 1, zS + 1);
    } else if (r.kind === 'loft') {
      for (let k = 0; k < 3; k++) { const wx = r.x0 + 3 + k * (w - 6) / 2; win(wx, 3.2, 3.2, 1.0, zN, -1); for (let q = 1; q < 4; q++) P2.box(wx - 1.6 + q * 0.8 - 0.03, wx - 1.6 + q * 0.8 + 0.03, y + 1.0, y + 4.2, zN - 0.1, zN, [0.1, 0.1, 0.1]); P2.box(wx - 1.6, wx + 1.6, y + 2.57, y + 2.63, zN - 0.1, zN, [0.1, 0.1, 0.1]); }
      sofa(cx - 2, cz + 1, 0, [0.6, 0.35, 0.18]); table(cx - 2, cz - 0.4, 1.4, 0.7, 0.4, [0.3, 0.3, 0.3]);
      box(r.x1 - 5, r.x1 - 1, 0, 1.05, zS + 2, zS + 2.7, [0.25, 0.18, 0.12]); box(r.x1 - 5.1, r.x1 - 0.9, 1.05, 1.12, zS + 1.95, zS + 2.75, [0.6, 0.6, 0.62]); col(r.x1 - 5, r.x1 - 1, zS + 2, zS + 2.7, 1.1);
      for (let k = 0; k < 3; k++) { const m = new THREE.Matrix4().makeTranslation(r.x1 - 4.5 + k * 1.5, y + 0.35, zS + 3.4); P2.geo(new THREE.CylinderGeometry(0.2, 0.2, 0.7, 8), m, [0.2, 0.2, 0.2]); }
      for (let px = r.x0 + 1; px < r.x1; px += 3) { const m = new THREE.Matrix4().makeRotationX(Math.PI / 2); m.setPosition(px, y + h - 0.5, cz); P2.geo(new THREE.CylinderGeometry(0.12, 0.12, d, 8), m, [0.55, 0.3, 0.2]); }
      box(r.x0 + 1, r.x0 + 1.1, 0, 1.6, cz - 2, cz - 1.2, [0.5, 0.35, 0.2]); P2.box(r.x0 + 0.95, r.x0 + 1.15, y + 1.1, y + 1.9, cz - 2.2, cz - 1.0, [0.95, 0.92, 0.85]); plant(r.x0 + 0.7, zN - 0.7);
    } else if (r.kind === 'studio') {
      // green screen, a fake living-room set, light stands, cameras and a director's chair
      G.screen.quad([r.x1 - 0.1, y, cz - 6], [r.x1 - 0.1, y, cz + 6], [r.x1 - 0.1, y + 7, cz + 6], [r.x1 - 0.1, y + 7, cz - 6], [-1, 0, 0], 0, 1, 0, 1);
      box(r.x1 - 9, r.x1 - 0.1, 0, 0.02, cz - 6, cz + 6, [0.2, 0.75, 0.3]);
      box(r.x0 + 1, r.x0 + 9, 0, 0.3, zN - 7, zN - 1, [0.55, 0.42, 0.3]); box(r.x0 + 1, r.x0 + 9, 0.3, 3.5, zN - 1.1, zN - 1, [0.85, 0.75, 0.6]); box(r.x0 + 1, r.x0 + 1.1, 0.3, 3.5, zN - 7, zN - 1, [0.85, 0.75, 0.6]); sofa(r.x0 + 5, zN - 2.2, 0, [0.6, 0.2, 0.3]); col(r.x0 + 1, r.x0 + 9, zN - 7, zN - 1, 0.3);
      for (const [lx, lz] of [[cx - 4, cz - 3], [cx + 4, cz - 3], [cx, cz + 5]]) { const m = new THREE.Matrix4().makeTranslation(lx, y + 1.5, lz); P2.geo(new THREE.CylinderGeometry(0.05, 0.05, 3, 6), m, [0.1, 0.1, 0.1]); box(lx - 0.4, lx + 0.4, 3, 3.6, lz - 0.3, lz + 0.3, [0.12, 0.12, 0.12]); G.glow.quad([lx - 0.35, y + 3.05, lz + 0.31], [lx + 0.35, y + 3.05, lz + 0.31], [lx + 0.35, y + 3.55, lz + 0.31], [lx - 0.35, y + 3.55, lz + 0.31], [0, 0, 1], 0, 1, 0, 1); col(lx - 0.3, lx + 0.3, lz - 0.3, lz + 0.3, 3); }
      box(cx - 1, cx - 0.3, 0.8, 1.3, cz - 1, cz - 0.4, [0.1, 0.1, 0.1]); box(cx - 0.7, cx - 0.6, 0, 0.8, cz - 0.75, cz - 0.65, [0.2, 0.2, 0.2]);
      box(cx + 2, cx + 2.6, 0.5, 0.56, cz - 5, cz - 4.4, [0.15, 0.15, 0.15]); box(cx + 2, cx + 2.6, 0.56, 1.3, cz - 4.45, cz - 4.4, [0.15, 0.15, 0.15]);
      for (let k = 0; k < 5; k++) down(G.glow, r.x0 + 3 + k * 5, r.x0 + 4 + k * 5, y + h - 0.05, cz - 0.5, cz + 0.5);
    } else if (r.kind === 'shop') {
      for (let k = 0; k < 3; k++) { const az = r.z0 + 3 + k * 1.9; if (az > r.z1 - 1.5) break; box(r.x0 + 2, r.x1 - 4, 0, 1.6, az - 0.35, az + 0.35, [0.75, 0.77, 0.8]); G.shelf.quad([r.x0 + 2, y, az + 0.36], [r.x1 - 4, y, az + 0.36], [r.x1 - 4, y + 1.6, az + 0.36], [r.x0 + 2, y + 1.6, az + 0.36], [0, 0, 1], 0, (w - 6) / 8, 0, 1); col(r.x0 + 2, r.x1 - 4, az - 0.35, az + 0.35, 1.6); }
      box(r.x1 - 2.8, r.x1 - 1, 0, 1.0, zS + 1.5, zS + 4.5, [0.3, 0.2, 0.15]); box(r.x1 - 2.2, r.x1 - 1.6, 1.0, 1.35, zS + 2, zS + 2.5, [0.15, 0.15, 0.17]); col(r.x1 - 2.8, r.x1 - 1, zS + 1.5, zS + 4.5, 1);
      box(r.x0, r.x0 + 0.8, 0, 2.2, r.z0 + 1, r.z1 - 1, [0.85, 0.88, 0.92]); G.screen.quad([r.x0 + 0.81, y + 0.2, r.z1 - 1.1], [r.x0 + 0.81, y + 0.2, r.z0 + 1.1], [r.x0 + 0.81, y + 2.0, r.z0 + 1.1], [r.x0 + 0.81, y + 2.0, r.z1 - 1.1], [1, 0, 0], 0, 1, 0, 1); col(r.x0, r.x0 + 0.8, r.z0 + 1, r.z1 - 1, 2.2);
    }
  },
};
const R2 = (s) => s.length % 2 === 0;
const down = (gb, x0, x1, y, z0, z1) => gb.quad([x0, y, z0], [x1, y, z0], [x1, y, z1], [x0, y, z1], [0, -1, 0], 0, 1, 0, 1); // a panel facing down (ceiling lights)
function titleCase(s) { return s.toLowerCase().replace(/(^|[\s&'-])(\S)/g, (m, a, b) => a + b.toUpperCase()); }
export { titleCase };
void rng; void centroid;
