import * as THREE from 'three';
// Big Steal Car — soft-body crash deformation (the same node-and-beam idea as a BeamNG-style sim, tuned tougher and stiffer).
// Each car gets a small 3D lattice of nodes joined by beams the first time it's hit. A crash drives an "impactor" into the
// lattice; beams in the crumple zones yield (bend permanently) first, the cabin is stiffer, the floor pan under it holds.
// Every mesh of the car is skinned to the lattice (trilinear), so bumpers, lamps, trim and glass all fold with the body.
// It's solved at the moment of impact (a few dozen relaxation passes), so it costs nothing while you're just driving.

const ITER_STEPS = 6, ITER_PER = 4, ITER_RELAX = 8;
const _f = [0, 0, 0];
// unit normal of triangle t (vertices t, t+1, t+2) in a flat position array
function faceN(a, t) {
  const i = t * 3; const ux = a[i + 3] - a[i], uy = a[i + 4] - a[i + 1], uz = a[i + 5] - a[i + 2], vx = a[i + 6] - a[i], vy = a[i + 7] - a[i + 1], vz = a[i + 8] - a[i + 2];
  const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx; const l = Math.hypot(x, y, z) || 1; _f[0] = x / l; _f[1] = y / l; _f[2] = z / l; return _f;
}
const BIND = new Map(); // car model -> per-mesh vertex bindings (the same for every car of that model; v2 lattice)
const FINE = new Map(); // car model -> per-mesh finely tessellated geometry (made once, cloned per crashed car)

// Panels are built from big triangles (a whole bonnet can be a couple of them), so a dent in the middle of one would have no
// vertices to move. Split every edge longer than maxL at its midpoint, the same way in every triangle that shares it (so
// nothing cracks open when it folds), until all edges are short. Non-indexed geometry; every attribute is interpolated.
function tessellate(geo, maxL = 0.45, maxTris = 24000) {
  if (geo.index) geo = geo.toNonIndexed();
  let A = Object.keys(geo.attributes).map((nm) => ({ nm, size: geo.attributes[nm].itemSize, arr: geo.attributes[nm].array }));
  const maxL2 = maxL * maxL;
  for (let pass = 0; pass < 5; pass++) {
    const pos = A.find((a) => a.nm === 'position').arr, nv = pos.length / 3, nt = nv / 3; if (nt > maxTris) break;
    // weld by position (so both triangles on an edge agree whether it's split), then find the long edges
    const ids = new Int32Array(nv), map = new Map(); for (let v = 0; v < nv; v++) { const k = ((Math.round(pos[v * 3] * 2000) + 32768) * 65536 + (Math.round(pos[v * 3 + 1] * 2000) + 32768)) * 65536 + (Math.round(pos[v * 3 + 2] * 2000) + 32768); let id = map.get(k); if (id === undefined) { id = map.size; map.set(k, id); } ids[v] = id; } // (numeric keys: half-mm grid, ±16 m)
    const W = map.size + 1, long = new Set();
    for (let t = 0; t < nt; t++) for (let e = 0; e < 3; e++) {
      const i = t * 3 + e, j = t * 3 + ((e + 1) % 3); const dx = pos[j * 3] - pos[i * 3], dy = pos[j * 3 + 1] - pos[i * 3 + 1], dz = pos[j * 3 + 2] - pos[i * 3 + 2];
      if (dx * dx + dy * dy + dz * dz > maxL2) { const a = ids[i], b = ids[j]; long.add(a < b ? a * W + b : b * W + a); }
    }
    if (!long.size) break;
    // count the output first, then fill typed arrays
    const pat = new Uint8Array(nt); let outT = 0;
    for (let t = 0; t < nt; t++) { let m = 0; for (let e = 0; e < 3; e++) { const a = ids[t * 3 + e], b = ids[t * 3 + (e + 1) % 3]; if (long.has(a < b ? a * W + b : b * W + a)) m |= 1 << e; } pat[t] = m; const n = (m & 1) + ((m >> 1) & 1) + ((m >> 2) & 1); outT += n === 0 ? 1 : n === 1 ? 2 : n === 2 ? 3 : 4; }
    const out = A.map((a) => ({ nm: a.nm, size: a.size, src: a.arr, arr: new Float32Array(outT * 3 * a.size) })); let w = 0;
    // a vertex of triangle t: corner c, or the midpoint of edge c (corners c and c+1) when mid
    const put = (t, c, mid) => { for (const o of out) { const sz = o.size, s0 = o.src, d = o.arr; const i0 = (t * 3 + c) * sz; if (!mid) for (let q = 0; q < sz; q++) d[w * sz + q] = s0[i0 + q]; else { const i1 = (t * 3 + (c + 1) % 3) * sz; for (let q = 0; q < sz; q++) d[w * sz + q] = (s0[i0 + q] + s0[i1 + q]) * 0.5; } } w++; };
    const T = (t, a, am, b, bm, c, cm) => { put(t, a, am); put(t, b, bm); put(t, c, cm); };
    for (let t = 0; t < nt; t++) {
      const m = pat[t], n = (m & 1) + ((m >> 1) & 1) + ((m >> 2) & 1);
      if (n === 0) T(t, 0, 0, 1, 0, 2, 0);
      else if (n === 3) { T(t, 0, 0, 0, 1, 2, 1); T(t, 0, 1, 1, 0, 1, 1); T(t, 2, 1, 1, 1, 2, 0); T(t, 0, 1, 1, 1, 2, 1); } // (mids: edge 0 = 0-1, edge 1 = 1-2, edge 2 = 2-0)
      else if (n === 1) { const e = m & 1 ? 0 : m & 2 ? 1 : 2; const b = (e + 1) % 3, c = (e + 2) % 3; T(t, e, 0, e, 1, c, 0); T(t, e, 1, b, 0, c, 0); }
      else { const e = !(m & 1) ? 0 : !(m & 2) ? 1 : 2; const a = (e + 1) % 3, b = (e + 2) % 3; // edge e (corner e -> a) not split; edges a (a -> b) and b (b -> e) are
        T(t, a, 0, a, 1, e, 0); T(t, a, 1, b, 0, b, 1); T(t, a, 1, b, 1, e, 0); }
    }
    A = out.map((o) => ({ nm: o.nm, size: o.size, arr: o.arr }));
  }
  const g2 = new THREE.BufferGeometry(); for (const a of A) g2.setAttribute(a.nm, new THREE.BufferAttribute(a.arr instanceof Float32Array ? a.arr : new Float32Array(a.arr), a.size));
  const nrm = g2.attributes.normal; if (nrm) { const N = nrm.array; for (let i = 0; i < N.length; i += 3) { const l = Math.hypot(N[i], N[i + 1], N[i + 2]) || 1; N[i] /= l; N[i + 1] /= l; N[i + 2] /= l; } }
  return g2;
}

// do the expensive part (tessellating and binding a model's meshes) ahead of time, e.g. while the city loads
export function warmSoftBody(game, typeKey) {
  const t = CAR_TYPES_REF[typeKey]; if (!t || BIND.has(typeKey)) return;
  const model = game.carFactory.build(typeKey, 0xffffff, 0); const fake = { type: t, typeKey, model };
  const sb = new SoftBody(fake); sb.build();
  model.model.traverse((o) => { if (o.isMesh && o.userData.ownGeo && o.geometry) o.geometry.dispose(); });
}
let CAR_TYPES_REF = {}; export function setCarTypes(T) { CAR_TYPES_REF = T; }

export class SoftBody {
  constructor(car) { this.car = car; this.ready = false; this.deformed = false; }

  // ---------- setup (lazy: only cars that actually get hit pay for it) ----------
  build() {
    const car = this.car, t = car.type, W = t.W, L = t.L, H = t.H, wb = t.wb;
    // a fine lattice: 7 nodes across, 4 up, a node every ~0.42 m along, so a hit in the middle dents the middle, not the whole end
    const NX = 7, NY = 4; const xs = []; for (let i = 0; i < NX; i++) xs.push(-W / 2 + (W * i) / (NX - 1));
    const belt = t.prof && t.prof.beltH ? t.prof.beltH : H * 0.55; const y0 = Math.max(0.1, t.clear * 0.8), yb = Math.min(belt, H - 0.25);
    const ys = [y0, y0 + (yb - y0) * 0.5, yb, H];
    const nz = Math.max(6, Math.round(L / 0.42) + 1); const zs = []; for (let k = 0; k < nz; k++) zs.push(-L / 2 + (L * k) / (nz - 1));
    this.xs = xs; this.ys = ys; this.zs = zs; this.nx = NX; this.ny = NY; this.nz = nz; this.sj = NX * 3; this.sk = NX * NY * 3;
    const N = NX * NY * nz; this.N = N;
    this.X = new Float32Array(N * 3); this.P = new Float32Array(N * 3); this.pin = new Uint8Array(N);
    const id = (i, j, k) => (k * NY + j) * NX + i; this.id = id;
    // the cabin: between just behind the rear axle and just behind the front one (cab vehicles: the cab itself)
    const cab0 = t.cabZ != null ? t.cabZ - 0.1 : -wb / 2 + 0.15, cab1 = t.cabZ != null ? L / 2 - 0.55 : wb / 2 - 0.35;
    for (let k = 0; k < nz; k++) for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) {
      const n = id(i, j, k); this.X[n * 3] = xs[i]; this.X[n * 3 + 1] = ys[j]; this.X[n * 3 + 2] = zs[k];
      if (j === 0 && i >= 2 && i <= NX - 3 && zs[k] > cab0 + 0.1 && zs[k] < cab1 - 0.1) this.pin[n] = 1; // floor pan
    }
    this.P.set(this.X);
    // beams: every neighbour in the 3x3x3 block (faces, edges and body diagonals)
    const A = [], B = [], S = [], Y = [];
    const tough = t.tough || 1;
    for (let k = 0; k < nz; k++) for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) {
      for (let dk = 0; dk <= 1; dk++) for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
        if (dk === 0 && (dj < 0 || (dj === 0 && di <= 0))) continue; // each pair once
        const i2 = i + di, j2 = j + dj, k2 = k + dk; if (i2 < 0 || i2 >= NX || j2 < 0 || j2 >= NY || k2 >= nz) continue;
        const a = id(i, j, k), b = id(i2, j2, k2); A.push(a); B.push(b);
        const zm = (zs[k] + zs[k2]) / 2, ym = (ys[j] + ys[j2]) / 2;
        const inCab = zm > cab0 && zm < cab1; const side = (i === 0 && i2 === 0) || (i === NX - 1 && i2 === NX - 1); // (the sills / chassis rails along each side)
        let s, y;
        if (inCab) { s = ym > belt ? 0.6 : 0.88; y = ym > belt ? 0.03 : side ? 0.07 : 0.05; } // roof pillars bend, the floor and sills hold better
        else { const end = Math.min(Math.abs(zm - zs[0]), Math.abs(zm - zs[nz - 1])); s = end < 0.6 ? 0.3 : 0.42; y = end < 0.6 ? 0.008 : side ? 0.02 : 0.015; } // bumpers fold first, then the crash structure
        if (dk === 0 && dj === 0) { s *= 0.7; y *= 0.8; } // (across the car: panels between the rails give, so a narrow hit stays narrow)
        S.push(s); Y.push(y * tough);
      }
    }
    const M = A.length; this.M = M; this.A = Int32Array.from(A); this.B = Int32Array.from(B); this.S = Float32Array.from(S); this.Y = Float32Array.from(Y);
    this.L0 = new Float32Array(M); this.L = new Float32Array(M);
    for (let m = 0; m < M; m++) { const a = this.A[m] * 3, b = this.B[m] * 3; const l = Math.hypot(this.X[b] - this.X[a], this.X[b + 1] - this.X[a + 1], this.X[b + 2] - this.X[a + 2]); this.L0[m] = this.L[m] = l; }
    // skin every mesh of the car to the lattice (cloning shared geometry so other cars of this model don't fold too)
    this.skins = []; const cache = BIND.get(car.typeKey) || []; let mi = 0;
    car.model.model.traverse((o) => {
      if (!o.isMesh || !o.geometry || !o.geometry.attributes.position) return;
      for (let q = o; q && q !== car.model.model; q = q.parent) if (q.userData.noSoft) return; // spinning rotors, decals, glow: leave alone
      if (!o.userData.ownGeo) { // its own copy, finely tessellated so a dent can be as narrow as what made it
        const fine = FINE.get(car.typeKey) || []; let fg = fine[mi];
        if (!fg || fg.src !== o.geometry.attributes.position.count) { fg = { geo: o.geometry.attributes.position.count > 12 && !o.geometry.groups.length ? tessellate(o.geometry) : o.geometry.clone(), src: o.geometry.attributes.position.count }; fine[mi] = fg; FINE.set(car.typeKey, fine); }
        o.geometry = fg.geo.clone(); o.userData.ownGeo = true;
      }
      const pos = o.geometry.attributes.position; const a = pos.array; const n = a.length / 3;
      const orig = a.slice(), dent = new Float32Array(a.length);
      let bind = cache[mi];
      if (!bind || bind.n !== n) { // (meshes are children of the model group with their own offset; the lattice is in model space)
        const base = new Uint16Array(n), frac = new Float32Array(n * 3); const ox = o.position.x, oy = o.position.y, oz = o.position.z;
        for (let v = 0; v < n; v++) {
          const [ci, fi] = this.cellOf(xs, a[v * 3] + ox), [cj, fj] = this.cellOf(ys, a[v * 3 + 1] + oy), [ck, fk] = this.cellOf(zs, a[v * 3 + 2] + oz);
          base[v] = id(ci, cj, ck); frac[v * 3] = fi; frac[v * 3 + 1] = fj; frac[v * 3 + 2] = fk;
        }
        bind = cache[mi] = { n, base, frac };
      }
      // lighting follows the crumple: original normals + each triangle's original face normal, to rotate from
      const geo = o.geometry; let nrm = null, nOrig = null, fOrig = null, hash = null;
      if (!geo.index && geo.attributes.normal && n % 3 === 0) {
        nrm = geo.attributes.normal; nOrig = nrm.array.slice(); fOrig = new Float32Array(n);
        for (let t = 0; t < n; t += 3) { const f = faceN(orig, t); fOrig[t] = f[0]; fOrig[t + 1] = f[1]; fOrig[t + 2] = f[2]; }
      }
      // a per-vertex wrinkle phase, keyed on position so the copies of a corner on different triangles agree
      hash = new Float32Array(n); for (let v = 0; v < n; v++) { const h = Math.sin(orig[v * 3] * 127.1 + orig[v * 3 + 1] * 311.7 + orig[v * 3 + 2] * 74.7) * 43758.5453; hash[v] = (h - Math.floor(h)) - 0.5; }
      mi++; this.skins.push({ mesh: o, pos, orig, dent, base: bind.base, frac: bind.frac, n, nrm, nOrig, fOrig, hash, big: n > 300 });
    });
    BIND.set(car.typeKey, cache); this.D = new Float32Array(N * 3);
    this.ready = true;
  }
  cellOf(axis, v) {
    const n = axis.length; if (v <= axis[0]) return [0, 0]; if (v >= axis[n - 1]) return [n - 2, 1];
    for (let i = 0; i < n - 1; i++) if (v <= axis[i + 1]) return [i, (v - axis[i]) / (axis[i + 1] - axis[i])];
    return [n - 2, 1];
  }

  // ---------- a crash ----------
  // (lx, ly, lz): contact point in model space; (dx, dy, dz): direction into the car; depth: how far the impactor pushes in (m);
  // radius: how wide the thing that hit us was (Infinity for a flat wall, ~0.3 for a pole)
  crush(lx, ly, lz, dx, dy, dz, depth, radius = 0.9) {
    if (depth < 0.006) return; if (!this.ready) this.build();
    const dl = Math.hypot(dx, dy, dz) || 1; dx /= dl; dy /= dl; dz /= dl;
    const P = this.P, X = this.X, N = this.N, r2 = radius * radius;
    // which nodes the impactor can reach: within its footprint around the axis through the contact point
    const foot = []; for (let n = 0; n < N; n++) {
      const qx = P[n * 3] - lx, qy = P[n * 3 + 1] - ly, qz = P[n * 3 + 2] - lz; const u = qx * dx + qy * dy + qz * dz;
      const px = qx - dx * u, py = qy - dy * u, pz = qz - dz * u; const lat2 = px * px + py * py + pz * pz;
      if (lat2 < r2) foot.push(n, u, radius === Infinity ? 1 : 1 - Math.sqrt(lat2) / radius);
    }
    // the deepest node defines where the impactor face starts
    let u0 = 1e9; for (let f = 0; f < foot.length; f += 3) u0 = Math.min(u0, foot[f + 1]);
    // only the structure near the hit takes part (the far end of the car doesn't move anyway): beams with an end inside reach
    const reach = radius === Infinity ? 1e9 : radius * 2.2 + depth * 2.5 + 0.9, R2 = reach * reach, act = this.act || (this.act = new Int32Array(this.M)); let na = 0;
    for (let m = 0; m < this.M; m++) {
      const a = this.A[m] * 3, b = this.B[m] * 3; const ax = P[a] - lx, ay = P[a + 1] - ly, az = P[a + 2] - lz, bx = P[b] - lx, by = P[b + 1] - ly, bz = P[b + 2] - lz;
      if (ax * ax + ay * ay + az * az < R2 || bx * bx + by * by + bz * bz < R2) act[na++] = m;
    }
    this.na = na;
    for (let st = 1; st <= ITER_STEPS; st++) {
      const s = u0 + depth * (st / ITER_STEPS);
      for (let it = 0; it < ITER_PER; it++) {
        for (let f = 0; f < foot.length; f += 3) { // push nodes in front of the impactor face back to it (a round impactor tapers off at its rim)
          const n = foot[f]; if (this.pin[n]) continue; const k = foot[f + 2]; const face = u0 + (s - u0) * (radius === Infinity ? 1 : Math.min(1, k * 1.6));
          const u = (P[n * 3] - lx) * dx + (P[n * 3 + 1] - ly) * dy + (P[n * 3 + 2] - lz) * dz; if (u < face) { const m = face - u; P[n * 3] += dx * m; P[n * 3 + 1] += dy * m; P[n * 3 + 2] += dz * m; }
        }
        this.relax(1);
      }
      this.plastic();
    }
    for (let it = 0; it < ITER_RELAX; it++) this.relax(1);
    this.plastic(); this.na = -1;
    // nothing gets shoved more than the car can physically fold
    for (let n = 0; n < N; n++) { const ox = P[n * 3] - X[n * 3], oy = P[n * 3 + 1] - X[n * 3 + 1], oz = P[n * 3 + 2] - X[n * 3 + 2]; const d = Math.hypot(ox, oy, oz); if (d > 1.15) { const k = 1.15 / d; P[n * 3] = X[n * 3] + ox * k; P[n * 3 + 1] = X[n * 3 + 1] + oy * k; P[n * 3 + 2] = X[n * 3 + 2] + oz * k; } }
    this.deformed = true; this.skin();
  }
  // beams pull back toward their rest lengths; the pinned floor holds still
  relax(iters) {
    const P = this.P, X = this.X, A = this.A, B = this.B, S = this.S, L = this.L, pin = this.pin; const act = this.act, na = this.na >= 0 && act ? this.na : this.M, all = !(this.na >= 0 && act);
    for (let it = 0; it < iters; it++) {
      for (let q = 0; q < na; q++) { const m = all ? q : act[q];
        const a = A[m] * 3, b = B[m] * 3; const ex = P[b] - P[a], ey = P[b + 1] - P[a + 1], ez = P[b + 2] - P[a + 2]; const len = Math.sqrt(ex * ex + ey * ey + ez * ez) || 1e-6;
        const pa = pin[A[m]], pb = pin[B[m]]; if (pa && pb) continue;
        const k = ((len - L[m]) / len) * S[m]; const wa = pa ? 0 : pb ? 1 : 0.5, wb = pb ? 0 : pa ? 1 : 0.5;
        P[a] += ex * k * wa; P[a + 1] += ey * k * wa; P[a + 2] += ez * k * wa; P[b] -= ex * k * wb; P[b + 1] -= ey * k * wb; P[b + 2] -= ez * k * wb;
      }
      const pl = this.pins || (this.pins = Int32Array.from([...pin.keys()].filter((n) => pin[n]))); for (let q = 0; q < pl.length; q++) { const n = pl[q] * 3; P[n] = X[n]; P[n + 1] = X[n + 1]; P[n + 2] = X[n + 2]; }
    }
  }
  // beams strained past their yield point take a permanent set
  plastic() {
    const P = this.P, A = this.A, B = this.B, L = this.L, L0 = this.L0, Y = this.Y; const act = this.act, all = !(this.na >= 0 && act), na = all ? this.M : this.na;
    for (let q = 0; q < na; q++) { const m = all ? q : act[q];
      const a = A[m] * 3, b = B[m] * 3; const ex = P[b] - P[a], ey = P[b + 1] - P[a + 1], ez = P[b + 2] - P[a + 2]; const len = Math.sqrt(ex * ex + ey * ey + ez * ez);
      const e = (len - L[m]) / L0[m]; const y = Y[m];
      if (e > y) L[m] = len - y * L0[m]; else if (e < -y) L[m] = len + y * L0[m];
      L[m] = Math.min(L0[m] * 1.5, Math.max(L0[m] * 0.3, L[m]));
    }
  }
  // displacement of the lattice at a model-space point
  dispAt(x, y, z, out) {
    if (!this.deformed) { out.x = out.y = out.z = 0; return out; }
    const [i, u] = this.cellOf(this.xs, x), [j, v] = this.cellOf(this.ys, y), [k, w] = this.cellOf(this.zs, z);
    this.trilerp(i, j, k, u, v, w, out); return out;
  }
  trilerp(i, j, k, u, v, w, out) {
    const P = this.P, X = this.X, id = this.id; let ox = 0, oy = 0, oz = 0;
    for (let c = 0; c < 8; c++) {
      const di = c & 1, dj = (c >> 1) & 1, dk = (c >> 2) & 1; const wt = (di ? u : 1 - u) * (dj ? v : 1 - v) * (dk ? w : 1 - w); if (wt === 0) continue;
      const n = id(i + di, j + dj, k + dk) * 3; ox += (P[n] - X[n]) * wt; oy += (P[n + 1] - X[n + 1]) * wt; oz += (P[n + 2] - X[n + 2]) * wt;
    }
    out.x = ox; out.y = oy; out.z = oz;
  }
  skin() {
    const D = this.D, P = this.P, X = this.X; for (let i = 0; i < D.length; i++) D[i] = P[i] - X[i];
    // corner offsets of a cell in floats: +i (3), +j (one row), +k (one slice)
    const SJ = this.sj, SK = this.sk;
    for (const s of this.skins) {
      if (!s.mesh.visible) continue; // (a bumper that came off, or the trim it was swapped out of)
      const a = s.pos.array, o = s.orig, d = s.dent, B = s.base, f = s.frac;
      for (let v = 0; v < s.n; v++) {
        const v3 = v * 3, u = f[v3], w = f[v3 + 1], t = f[v3 + 2], u1 = 1 - u, w1 = 1 - w, t1 = 1 - t;
        const n0 = B[v] * 3, n1 = n0 + 3, n2 = n0 + SJ, n3 = n2 + 3, n4 = n0 + SK, n5 = n4 + 3, n6 = n4 + SJ, n7 = n6 + 3;
        const k0 = u1 * w1 * t1, k1 = u * w1 * t1, k2 = u1 * w * t1, k3 = u * w * t1, k4 = u1 * w1 * t, k5 = u * w1 * t, k6 = u1 * w * t, k7 = u * w * t;
        a[v3] = o[v3] + d[v3] + D[n0] * k0 + D[n1] * k1 + D[n2] * k2 + D[n3] * k3 + D[n4] * k4 + D[n5] * k5 + D[n6] * k6 + D[n7] * k7;
        a[v3 + 1] = o[v3 + 1] + d[v3 + 1] + D[n0 + 1] * k0 + D[n1 + 1] * k1 + D[n2 + 1] * k2 + D[n3 + 1] * k3 + D[n4 + 1] * k4 + D[n5 + 1] * k5 + D[n6 + 1] * k6 + D[n7 + 1] * k7;
        a[v3 + 2] = o[v3 + 2] + d[v3 + 2] + D[n0 + 2] * k0 + D[n1 + 2] * k1 + D[n2 + 2] * k2 + D[n3 + 2] * k3 + D[n4 + 2] * k4 + D[n5 + 2] * k5 + D[n6 + 2] * k6 + D[n7 + 2] * k7;
        // crinkles: crushed metal doesn't fold smoothly. Push each vertex a little along (or against) the way it was shoved
        if (s.big) { const ex = a[v3] - o[v3] - d[v3], ey = a[v3 + 1] - o[v3 + 1] - d[v3 + 1], ez = a[v3 + 2] - o[v3 + 2] - d[v3 + 2]; const m = Math.hypot(ex, ey, ez);
          if (m > 0.02) { const amp = Math.min(0.055, (m - 0.02) * 0.22) * s.hash[v] * 2 / m; a[v3] += ex * amp; a[v3 + 1] += ey * amp; a[v3 + 2] += ez * amp; } }
      }
      s.pos.needsUpdate = true;
      if (s.nrm) { // rotate each vertex normal by how much its triangle turned
        const N = s.nrm.array, no = s.nOrig, fo = s.fOrig;
        for (let t = 0; t < s.n; t += 3) {
          const f = faceN(a, t); const dx = f[0] - fo[t], dy = f[1] - fo[t + 1], dz = f[2] - fo[t + 2];
          if (dx * dx + dy * dy + dz * dz < 1e-6) { for (let q = t * 3; q < t * 3 + 9; q++) N[q] = no[q]; continue; }
          for (let q = 0; q < 3; q++) { const i = (t + q) * 3; let x = no[i] + dx, y = no[i + 1] + dy, z = no[i + 2] + dz; const l = Math.hypot(x, y, z) || 1; N[i] = x / l; N[i + 1] = y / l; N[i + 2] = z / l; }
        }
        s.nrm.needsUpdate = true;
      }
    }
  }
  // small local dents (bullets, fists, a bat, shrapnel): too small for the lattice, pushed straight into the panels
  dent(lx, ly, lz, dx, dy, dz, amt, R = 0.55) {
    if (amt <= 0) return; if (!this.ready) this.build();
    for (const s of this.skins) {
      const a = s.pos.array, d = s.dent; const ox = s.mesh.position.x, oy = s.mesh.position.y, oz = s.mesh.position.z; let ch = false;
      for (let v = 0; v < a.length; v += 3) {
        const ex = a[v] + ox - lx, ey = a[v + 1] + oy - ly, ez = a[v + 2] + oz - lz; const d2 = ex * ex + ey * ey + ez * ez; if (d2 > R * R) continue;
        const k = (1 - Math.sqrt(d2) / R) ** 2 * amt; d[v] += dx * k; d[v + 1] += dy * k; d[v + 2] += dz * k;
        const dd = Math.hypot(d[v], d[v + 1], d[v + 2]); if (dd > 0.14) { const q = 0.14 / dd; d[v] *= q; d[v + 1] *= q; d[v + 2] *= q; }
        ch = true;
      }
      if (ch) this.dirty = true;
    }
    if (this.dirty) { this.dirty = false; this.skin(); }
  }
  reset() {
    if (!this.ready) return; this.P.set(this.X); this.L.set(this.L0); this.deformed = false;
    for (const s of this.skins) { s.dent.fill(0); s.pos.array.set(s.orig); s.pos.needsUpdate = true; if (s.nrm) { s.nrm.array.set(s.nOrig); s.nrm.needsUpdate = true; } }
  }
  // how badly bent the car is at a spot (for steering pull etc.)
  bent() { if (!this.deformed) return 0; let m = 0; for (let n = 0; n < this.N; n++) m = Math.max(m, Math.hypot(this.P[n * 3] - this.X[n * 3], this.P[n * 3 + 1] - this.X[n * 3 + 1], this.P[n * 3 + 2] - this.X[n * 3 + 2])); return m; }
  dispose() { if (!this.ready) return; for (const s of this.skins) if (s.mesh.userData.ownGeo) s.mesh.geometry.dispose(); }
}
