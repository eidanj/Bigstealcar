// Big Steal Car — procedural city: roads, blocks, buildings, parks, ramps, traffic lights, colliders and the road graph.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CITY, CITY_MAP, HOODS, LANDMARKS, DISTRICTS, CAR_TYPES } from './config.js';
import { LostAngels } from './lostangels.js';
import { GasWorld } from './gas.js';
import { MachineWorld } from './machines.js';
import { buildMetro } from './train.js';
import { rng, clamp } from './util.js';
import * as TX from './textures.js';

const { NB, P, RW, SW, CURB, HALF, SLAB, LOT, LIMIT, LANES, G0 } = CITY;
export const ROOM_X = 8000; // far-off interiors (rooms you walk into through a door) live east of here
const SEA_FLOOR = -12;
const SHOPPY = new Set(['midtown', 'downtown', 'beach', 'beach2', 'studio', 'arts', 'suburb']); // classes with shops along the ground floor
const STOP = 14;            // stop line distance from a node centre
const CELL = 16;            // collision grid cell size
// Diagonal avenues cut corner-to-corner through a run of blocks, splitting each into two wedges.
const DW = 16, DH = DW / 2, HH = DH * Math.SQRT2; // avenue width, half width, half width measured in (dx ± dz)
export const DIAGS = [
  { name: 'Wilshyre Boulevard', from: [3, 2], dir: [1, 1], n: 6 },  // Westwould -> Downtown
  { name: 'Sunset Strip', from: [14, 3], dir: [-1, 1], n: 4 },      // Echo Valley -> Downtown
];

// ---------- convex polygon helpers (XZ, positive orientation = counter-clockwise with x right, z up) ----------
export function polyArea(p) { let a = 0; for (let i = 0; i < p.length; i++) { const [x1, z1] = p[i], [x2, z2] = p[(i + 1) % p.length]; a += x1 * z2 - x2 * z1; } return a / 2; }
export function orient(p) { return polyArea(p) < 0 ? p.slice().reverse() : p; }
export function inset(p, d) { // offset every edge inward by d (negative grows the polygon)
  const n = p.length, L = [];
  for (let i = 0; i < n; i++) { const [ax, az] = p[i], [bx, bz] = p[(i + 1) % n]; let ex = bx - ax, ez = bz - az; const l = Math.hypot(ex, ez) || 1; ex /= l; ez /= l; L.push([ax - ez * d, az + ex * d, ex, ez]); }
  const out = [];
  for (let i = 0; i < n; i++) {
    const A = L[(i - 1 + n) % n], B = L[i]; const den = A[2] * B[3] - A[3] * B[2];
    if (Math.abs(den) < 1e-9) { out.push([B[0], B[1]]); continue; }
    const t = ((B[0] - A[0]) * B[3] - (B[1] - A[1]) * B[2]) / den; out.push([A[0] + A[2] * t, A[1] + A[3] * t]);
  }
  return out;
}
export function centroid(p) { let x = 0, z = 0; for (const [a, b] of p) { x += a; z += b; } return [x / p.length, z / p.length]; }
function scalePoly(p, k) { const [cx, cz] = centroid(p); return p.map(([x, z]) => [cx + (x - cx) * k, cz + (z - cz) * k]); }
function bbox(p) { let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9; for (const [x, z] of p) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); } return [x0, z0, x1, z1]; }
export function inPoly(p, x, z, pad = 0) { // convex, positive orientation
  for (let i = 0; i < p.length; i++) { const [ax, az] = p[i], [bx, bz] = p[(i + 1) % p.length]; const ex = bx - ax, ez = bz - az, l = Math.hypot(ex, ez) || 1; if (((x - ax) * ez - (z - az) * ex) / l > pad) return false; }
  return true;
}
// blunt any corner sharper than ~50 degrees (flatiron noses)
function bluntTips(p, cut) {
  const out = []; const n = p.length;
  for (let i = 0; i < n; i++) {
    const a = p[(i - 1 + n) % n], b = p[i], c = p[(i + 1) % n]; const ux = a[0] - b[0], uz = a[1] - b[1], vx = c[0] - b[0], vz = c[1] - b[1]; const lu = Math.hypot(ux, uz), lv = Math.hypot(vx, vz);
    const cos = (ux * vx + uz * vz) / (lu * lv || 1);
    if (cos > 0.64 && lu > cut * 2 && lv > cut * 2) { out.push([b[0] + ux / lu * cut, b[1] + uz / lu * cut], [b[0] + vx / lv * cut, b[1] + vz / lv * cut]); } else out.push(b);
  }
  return out;
}

// ---------- geometry builder (positions, normals, uvs, colors) ----------
// ---- surface shaders: world-space variation so big flat areas don't show their texture repeating ----
const HASH = 'float bscHash( vec2 p ) { return fract( sin( dot( p, vec2( 127.1, 311.7 ) ) ) * 43758.5453 ); }';
// fine grain and pebbles for close up (null on Low): crisp at any distance instead of a stretched texture
let DETAIL = null;
// up-close relief from the detail map: bumps the shading normal by the height's screen-space slope
const DETAIL_BUMP = (h) => `
    #ifdef BSC_DETAIL
    { float hd = ${h}; vec3 vSX = dFdx( -vViewPosition ), vSY = dFdy( -vViewPosition ); vec3 R1 = cross( vSY, normal ), R2 = cross( normal, vSX ); float fD = dot( vSX, R1 );
      vec2 dH = vec2( dFdx( hd ), dFdy( hd ) ); vec3 grad = sign( fD ) * ( dH.x * R1 + dH.y * R2 ); normal = normalize( abs( fD ) * normal - grad ); }
    #endif`;
function surfaceShader(mat, kind, noise) {
  mat.userData.surface = kind; // (the holiday snow reads this: streets get patchy slush, not a white sheet)
  const det = DETAIL;
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uNoise = { value: noise }; if (det) { sh.uniforms.uDetail = { value: det }; sh.defines = sh.defines || {}; sh.defines.BSC_DETAIL = ''; }
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWP;')
      .replace('#include <project_vertex>', '#include <project_vertex>\n vWP = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;');
    let pre = 'uniform sampler2D uNoise; varying vec3 vWP;\n#ifdef BSC_DETAIL\nuniform sampler2D uDetail;\n#endif\n' + HASH, mapc = '', rough = '', bump = '', metal = '';
    // fine detail sample + its fade with distance (the detail map is mip-mapped too, this just keeps far surfaces calm)
    const detail = (coord, albedo) => `
        float dFade = 1.0 - smoothstep( 9.0, 36.0, distance( vWP, cameraPosition ) ); float dH = 0.0;
        #ifdef BSC_DETAIL
          vec4 dtl = texture2D( uDetail, ${coord} ); diffuseColor.rgb *= 1.0 + ( dtl.b - 0.5 ) * ${albedo} * dFade; dH = dtl.a;
        #endif`;
    if (kind === 'asphalt') {
      // second, rotated sample of the same map blended by large blobs (kills the 12 m repeat), macro tone,
      // and the odd darker rectangular utility patch with a sealed seam round it
      mapc = `vec4 bnA = texture2D( uNoise, vWP.xz / 150.0 ), bnB = texture2D( uNoise, vWP.xz / 41.0 + 0.5 );
        #ifdef USE_MAP
          vec4 t1 = texture2D( map, vMapUv ), t2 = texture2D( map, mat2( 0.8, -0.6, 0.6, 0.8 ) * vMapUv * 0.73 + 0.37 );
          diffuseColor *= mix( t1, t2, smoothstep( 0.38, 0.62, bnA.g ) );
        #endif
        diffuseColor.rgb *= 1.0 + ( bnA.r - 0.5 ) * 0.3 + ( bnB.g - 0.5 ) * 0.16;
        vec2 cl = floor( vWP.xz / 16.0 ), fc = fract( vWP.xz / 16.0 );
        vec2 lo = vec2( bscHash( cl + 3.1 ), bscHash( cl + 7.7 ) ) * 0.5 + 0.05, sz = vec2( bscHash( cl + 11.3 ), bscHash( cl + 5.9 ) ) * 0.3 + 0.12;
        vec2 dd = min( fc - lo, lo + sz - fc ); float dm = min( dd.x, dd.y ), hasP = step( 0.9, bscHash( cl ) );
        float inP = hasP * step( 0.0, dm ), seam = hasP * ( 1.0 - smoothstep( 0.002, 0.007, abs( dm ) ) );
        diffuseColor.rgb *= mix( 1.0, 0.7 + bnB.b * 0.12, inP ) * ( 1.0 - seam * 0.5 );
        ${detail('vWP.xz / 0.85', '0.55')}
        float far = 1.0 - smoothstep( 40.0, 90.0, distance( vWP, cameraPosition ) ); float bumpH = dH * 0.006;
        // cracks: thin wandering lines in tired patches
        { float cn = texture2D( uNoise, vWP.xz / 7.3 + 0.21 ).g, cm = texture2D( uNoise, vWP.xz / 61.0 + 0.7 ).r;
          float crk = ( 1.0 - smoothstep( 0.0, 0.0035, abs( cn - 0.5 ) ) ) * smoothstep( 0.55, 0.66, cm ) * far;
          diffuseColor.rgb *= 1.0 - crk * 0.4; }
        // potholes: the odd ragged hole, darker and damp in the bottom, a crumbly lighter rim
        float hole = 0.0, rim = 0.0;
        { vec2 pc = floor( vWP.xz / 17.0 ), pf = vWP.xz - ( pc + 0.5 ) * 17.0; vec2 po = ( vec2( bscHash( pc + 2.3 ), bscHash( pc + 8.8 ) ) - 0.5 ) * 9.0;
          float pr = 0.32 + bscHash( pc + 6.1 ) * 0.5, pn = texture2D( uNoise, vWP.xz / 1.7 ).g; float pd = length( pf - po ) / pr + ( pn - 0.5 ) * 0.7;
          float has = step( 0.93, bscHash( pc + 0.4 ) ); hole = has * ( 1.0 - smoothstep( 0.85, 1.0, pd ) ); rim = has * smoothstep( 0.8, 1.0, pd ) * ( 1.0 - smoothstep( 1.0, 1.25, pd ) );
          diffuseColor.rgb *= mix( 1.0, 0.5, hole ) * ( 1.0 + rim * 0.25 ); bumpH -= hole * 0.06; }
        // manhole covers here and there, with a cast pattern
        float mInside = 0.0;
        { vec2 mc = floor( vWP.xz / 23.0 ), mf = vWP.xz - ( mc + 0.5 ) * 23.0; vec2 mo = ( vec2( bscHash( mc + 1.7 ), bscHash( mc + 9.1 ) ) - 0.5 ) * 12.0; vec2 mp = mf - mo; float md = length( mp );
          float has = step( 0.8, bscHash( mc + 4.4 ) ); float ring = has * ( 1.0 - smoothstep( 0.012, 0.03, abs( md - 0.37 ) ) ); mInside = has * ( 1.0 - smoothstep( 0.35, 0.36, md ) );
          float pat = step( 0.5, fract( ( mp.x + mp.y ) * 6.0 ) ) * step( 0.5, fract( ( mp.x - mp.y ) * 6.0 ) ) + ( 1.0 - smoothstep( 0.0, 0.012, abs( md - 0.25 ) ) );
          diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.13, 0.12, 0.11 ) * ( 0.8 + 0.4 * pat ) * ( 0.85 + bnB.b * 0.3 ), mInside ); diffuseColor.rgb *= 1.0 - ring * 0.7; bumpH += mInside * pat * 0.004 - ring * 0.01; }
        // skid marks: a pair of black stripes where somebody stood on it
        { vec2 sc = floor( vWP.xz / 37.0 ); float has = step( 0.86, bscHash( sc + 3.3 ) ), ax = step( 0.5, bscHash( sc + 7.1 ) );
          vec2 sf = vWP.xz - ( sc + 0.5 ) * 37.0; sf = ax > 0.5 ? sf : sf.yx; float along = sf.x - ( bscHash( sc + 1.1 ) - 0.5 ) * 12.0, L = 5.0 + bscHash( sc + 5.5 ) * 9.0;
          float side = sf.y - ( bscHash( sc + 9.9 ) - 0.5 ) * 6.0 - sin( along * 0.25 ) * 0.4 * along / L;
          float trk = max( 1.0 - smoothstep( 0.08, 0.12, abs( side - 0.8 ) ), 1.0 - smoothstep( 0.08, 0.12, abs( side + 0.8 ) ) );
          float ends = smoothstep( 0.0, 1.5, along ) * ( 1.0 - smoothstep( L - 2.0, L, along ) ); diffuseColor.rgb *= 1.0 - has * trk * ends * ( 0.35 + 0.25 * bnB.b ); }`;
      rough = 'roughnessFactor *= mix( 1.0, 0.86, max( inP, seam ) ); roughnessFactor = mix( roughnessFactor, 0.55, hole * 0.7 ); roughnessFactor = mix( roughnessFactor, 0.5, mInside );'; metal = 'metalnessFactor = max( metalnessFactor, mInside * 0.5 );';
      bump = DETAIL_BUMP('bumpH * dFade');
    } else if (kind === 'sidewalk') {
      // every 2 m slab its own shade, broad weathering, and stains that wander across slabs
      mapc = `#ifdef USE_MAP
          diffuseColor *= texture2D( map, vMapUv );
        #endif
        vec4 bn = texture2D( uNoise, vWP.xz / 60.0 ), st = texture2D( uNoise, vWP.xz / 23.0 + 0.3 );
        float slab = bscHash( floor( vMapUv * 2.0 ) + 0.5 );
        diffuseColor.rgb *= ( 1.0 + ( slab - 0.5 ) * 0.12 + ( bn.r - 0.5 ) * 0.18 ) * ( 1.0 - st.a * 0.2 );
        ${detail('vWP.xz / 0.7', '0.35')}
        { float cn = texture2D( uNoise, vWP.xz / 5.1 + 0.4 ).g, cm = texture2D( uNoise, vWP.xz / 33.0 + 0.1 ).r;
          float crk = ( 1.0 - smoothstep( 0.0, 0.0035, abs( cn - 0.5 ) ) ) * smoothstep( 0.55, 0.66, cm ) * ( 1.0 - smoothstep( 30.0, 70.0, distance( vWP, cameraPosition ) ) );
          diffuseColor.rgb *= 1.0 - crk * 0.35; }`;
      rough = 'roughnessFactor *= 1.0 - st.a * 0.15;';
      bump = DETAIL_BUMP('dH * 0.004 * dFade');
    } else if (kind === 'curb') {
      mapc = `#ifdef USE_MAP
          diffuseColor *= texture2D( map, vMapUv );
        #endif
        vec4 bn = texture2D( uNoise, vWP.xz / 30.0 + vWP.y * 0.1 );
        diffuseColor.rgb *= 1.0 + ( bn.g - 0.5 ) * 0.2 - smoothstep( 0.12, 0.0, vWP.y ) * 0.25;
        ${detail('vec2( vWP.x + vWP.z, vWP.y * 2.0 ) / 0.6', '0.3')}`;
      bump = DETAIL_BUMP('dH * 0.003 * dFade');
    } else if (kind === 'facade') {
      // whole walls vary a little (no two floors identical), and the street level is dirtier: splash-back,
      // exhaust soot and grime fading out over the first few metres
      mapc = `#ifdef USE_MAP
          diffuseColor *= texture2D( map, vMapUv );
        #endif
        vec2 wq = vec2( vWP.x + vWP.z, vWP.y * 1.6 );
        vec4 bn = texture2D( uNoise, wq / 70.0 ), bf = texture2D( uNoise, wq / 9.0 );
        float street = smoothstep( 4.0, 0.2, vWP.y ) * ( 0.55 + 0.45 * bf.g );
        diffuseColor.rgb *= ( 1.0 + ( bn.r - 0.5 ) * 0.16 + ( bn.g - 0.5 ) * 0.08 ) * ( 1.0 - street * 0.3 );
        ${detail('wq / 1.3', '0.18')}`;
      rough = 'roughnessFactor = mix( roughnessFactor, 1.0, street * 0.5 );';
      bump = DETAIL_BUMP('dH * 0.0025 * dFade * step( 0.3, roughnessFactor )');
    }
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\n' + pre).replace('#include <map_fragment>', mapc);
    if (rough) sh.fragmentShader = sh.fragmentShader.replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n' + rough);
    if (metal) sh.fragmentShader = sh.fragmentShader.replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\n' + metal);
    if (bump) sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n' + bump);
  };
  mat.customProgramCacheKey = () => 'bsc-surf-' + kind + (det ? '-d' : '');
  return mat;
}

const _pitN = { nx: 0, ny: 1, nz: 0 };
class GB {
  constructor() { this.p = []; this.n = []; this.u = []; this.c = []; this.i = []; }
  quad(a, b, c, d, n, u0, u1, v0, v1, col = [1, 1, 1]) {
    const o = this.p.length / 3;
    this.p.push(...a, ...b, ...c, ...d);
    for (let k = 0; k < 4; k++) { this.n.push(...n); this.c.push(...col); }
    this.u.push(u0, v0, u1, v0, u1, v1, u0, v1);
    this.i.push(o, o + 1, o + 2, o, o + 2, o + 3);
  }
  // axis-aligned box sides with world-scaled uvs (tw x th metres per texture tile)
  sides(x0, x1, y0, y1, z0, z1, tw, th, col, vOff = 0) {
    const v0 = vOff / th, v1 = (y1 - y0 + vOff) / th;
    const wx = (x1 - x0) / tw, wz = (z1 - z0) / tw;
    this.quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [1, 0, 0], 0, wz, v0, v1, col);
    this.quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [-1, 0, 0], 0, wz, v0, v1, col);
    this.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [0, 0, 1], 0, wx, v0, v1, col);
    this.quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [0, 0, -1], 0, wx, v0, v1, col);
  }
  top(x0, x1, y, z0, z1, ts = 4, col) { this.quad([x0, y, z1], [x1, y, z1], [x1, y, z0], [x0, y, z0], [0, 1, 0], x0 / ts, x1 / ts, -z1 / ts, -z0 / ts, col); }
  box(x0, x1, y0, y1, z0, z1, col, ts = 2) { this.sides(x0, x1, y0, y1, z0, z1, ts, ts, col); this.top(x0, x1, y1, z0, z1, ts, col); }
  geo(geom, m, col) { // append an arbitrary BufferGeometry transformed by matrix m
    const g = geom.index ? geom.toNonIndexed() : geom; const pos = g.attributes.position, nor = g.attributes.normal, uv = g.attributes.uv;
    const v = new THREE.Vector3(), nm = new THREE.Matrix3().getNormalMatrix(m); const o = this.p.length / 3;
    for (let k = 0; k < pos.count; k++) {
      v.fromBufferAttribute(pos, k).applyMatrix4(m); this.p.push(v.x, v.y, v.z);
      v.fromBufferAttribute(nor, k).applyMatrix3(nm).normalize(); this.n.push(v.x, v.y, v.z);
      this.u.push(uv ? uv.getX(k) : 0, uv ? uv.getY(k) : 0); this.c.push(...col); this.i.push(o + k);
    }
  }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.u, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.setIndex(this.i); g.computeBoundingSphere(); return g;
  }
  get empty() { return this.p.length === 0; }
  // split into square tiles (by triangle centre) so the camera and the shadow map can skip what they can't see
  buildTiles(T = 704) {
    if (this.p.length / 3 < 4000) return [this.build()];
    const P = this.p, N = this.n, U = this.u, C = this.c, I = this.i; const tiles = new Map();
    for (let t = 0; t < I.length; t += 3) {
      const a = I[t], b = I[t + 1], c = I[t + 2]; const cx = (P[a * 3] + P[b * 3] + P[c * 3]) / 3, cz = (P[a * 3 + 2] + P[b * 3 + 2] + P[c * 3 + 2]) / 3;
      const key = Math.floor(cx / T) * 1000 + Math.floor(cz / T); let tl = tiles.get(key); if (!tl) tiles.set(key, tl = { map: new Map(), p: [], n: [], u: [], c: [], i: [] });
      for (const v of [a, b, c]) { let ni = tl.map.get(v); if (ni === undefined) { ni = tl.p.length / 3; tl.map.set(v, ni); tl.p.push(P[v * 3], P[v * 3 + 1], P[v * 3 + 2]); tl.n.push(N[v * 3], N[v * 3 + 1], N[v * 3 + 2]); tl.u.push(U[v * 2], U[v * 2 + 1]); tl.c.push(C[v * 3], C[v * 3 + 1], C[v * 3 + 2]); } tl.i.push(ni); }
    }
    return [...tiles.values()].map((tl) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(tl.p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(tl.n, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(tl.u, 2)); g.setAttribute('color', new THREE.Float32BufferAttribute(tl.c, 3)); g.setIndex(tl.i); g.computeBoundingSphere(); g.computeBoundingBox(); return g; });
  }
  tri(a, b, c, n, ua, ub, uc, col = [1, 1, 1]) {
    const o = this.p.length / 3; this.p.push(...a, ...b, ...c); for (let k = 0; k < 3; k++) { this.n.push(...n); this.c.push(...col); }
    this.u.push(...ua, ...ub, ...uc); this.i.push(o, o + 1, o + 2);
  }
  poly(pts, y, ts = 4, col) { // flat, facing up; pts convex in positive orientation
    for (let i = 1; i < pts.length - 1; i++) { const a = pts[0], b = pts[i + 1], c = pts[i]; this.tri([a[0], y, a[1]], [b[0], y, b[1]], [c[0], y, c[1]], [0, 1, 0], [a[0] / ts, -a[1] / ts], [b[0] / ts, -b[1] / ts], [c[0] / ts, -c[1] / ts], col); }
  }
  // vertical wall over edge a->b (positive orientation => outward normal (ez, -ex)); flip faces it inward
  wall(a, b, y0, y1, tw, th, col, vOff = 0, u0 = 0, flip = false) {
    const ex = b[0] - a[0], ez = b[1] - a[1], l = Math.hypot(ex, ez) || 1; const v0 = vOff / th, v1 = (y1 - y0 + vOff) / th, u1 = u0 + l / tw;
    if (!flip) this.quad([b[0], y0, b[1]], [a[0], y0, a[1]], [a[0], y1, a[1]], [b[0], y1, b[1]], [ez / l, 0, -ex / l], u0, u1, v0, v1, col);
    else this.quad([a[0], y0, a[1]], [b[0], y0, b[1]], [b[0], y1, b[1]], [a[0], y1, a[1]], [-ez / l, 0, ex / l], u0, u1, v0, v1, col);
  }
  prism(pts, y0, y1, tw, th, col, vOff = 0) { // windows run continuously round the corners
    let u = 0; for (let i = pts.length - 1; i >= 0; i--) { const a = pts[i], b = pts[(i + 1) % pts.length]; this.wall(a, b, y0, y1, tw, th, col, vOff, u); u += Math.hypot(b[0] - a[0], b[1] - a[1]) / tw; }
  }
  ring(pts, y0, y1, w, col) { // parapet / cap band around a polygon roof
    const inn = inset(pts, w); const n = pts.length;
    for (let i = 0; i < n; i++) {
      const a = pts[i], b = pts[(i + 1) % n], ia = inn[i], ib = inn[(i + 1) % n];
      this.wall(a, b, y0, y1, 2, 2, col); this.wall(ia, ib, y0, y1, 2, 2, col, 0, 0, true); this.poly([a, b, ib, ia], y1, 2, col);
    }
  }
}
const hexCol = (h, k = 1) => { const c = new THREE.Color(h); return [c.r * k, c.g * k, c.b * k]; };
function octagon(x0, z0, x1, z1, k) { const c = Math.min(x1 - x0, z1 - z0) * k; return [[x0 + c, z0], [x1 - c, z0], [x1, z0 + c], [x1, z1 - c], [x1 - c, z1], [x0 + c, z1], [x0, z1 - c], [x0, z0 + c]]; }
function rotatedRect(x0, z0, x1, z1, a) { // the largest same-proportion rectangle turned by a that still fits the lot
  const w = x1 - x0, d = z1 - z0, cs = Math.abs(Math.cos(a)), sn = Math.abs(Math.sin(a)); const k = Math.min(w / (w * cs + d * sn), d / (w * sn + d * cs));
  const hw = w * k / 2, hd = d * k / 2, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, c = Math.cos(a), s = Math.sin(a);
  return [[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]].map(([x, z]) => [cx + x * c - z * s, cz + x * s + z * c]);
}

export class World {
  constructor(scene, props) {
    this.scene = scene; this.props = props;
    this.root = new THREE.Group(); scene.add(this.root);
    this.colliders = []; this.grid = new Map(); this.stamp = 0;
    this.ramps = []; this.blocks = []; this.buildings = []; this.alleys = [];
    this.parkingSlots = []; this.lights = []; this.specials = {}; this.rings = [];
    this.facadeMats = []; this.emissiveMats = []; this.nightMats = [];
    this.night = 0; this.time = 0;
    this.doors = []; this.rooms = []; this.mapRects = { road: [], prom: [] };
    // land mask: 1 = land block, and which neighbourhood letter each cell is
    this.land = new Uint8Array(NB * NB); this.hood = [];
    for (let j = 0; j < NB; j++) for (let i = 0; i < NB; i++) { const ch = CITY_MAP[j][i]; this.land[j * NB + i] = ch !== '.' ? 1 : 0; this.hood[j * NB + i] = ch; }
    this.blockGrid = new Array(NB * NB).fill(null);
  }
  isLand(i, j) { return i >= 0 && j >= 0 && i < NB && j < NB && this.land[j * NB + i] === 1; }

  // ======================= public queries =======================
  district(x, z) {
    const i = Math.floor((x + HALF) / P), j = Math.floor((z + HALF) / P);
    if (this.isLand(i, j)) { const b = this.blockGrid[j * NB + i]; return b ? b.districtName : HOODS[this.hood[j * NB + i]].name; }
    if (x > ROOM_X) { const r = this.roomAt(x, z); return r ? r.name : 'Indoors'; }
    if (this.inPier(x, z)) return DISTRICTS.pier.name;
    if (x < -HALF && z > CITY.BEACH_Z0 - 40 && z < CITY.BEACH_Z1 + 40) return z > 2 * P - HALF + 6 * P ? 'Santa Monique Beach' : 'Venus Beach';
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) if (this.isLand(i + di, j + dj)) { const b = this.blockGrid[(j + dj) * NB + i + di]; if (b) return b.districtName; }
    return 'Lost Angels Bay';
  }
  blockAt(x, z) {
    const i = Math.floor((x + HALF) / P), j = Math.floor((z + HALF) / P); if (!this.isLand(i, j)) return null;
    const b = this.blockGrid[j * NB + i]; return b && (Math.abs(x - b.cx) <= SLAB && Math.abs(z - b.cz) <= SLAB) ? b : null;
  }
  // Chebyshev distance from (x, z) to the nearest land cell (only the 3x3 around cell i,j can be within the promenade)
  landDist(x, z, i, j) {
    let best = 1e9;
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
      const a = i + di, b = j + dj; if (!this.isLand(a, b)) continue;
      const x0 = a * P - HALF, z0 = b * P - HALF; const dx = Math.max(x0 - x, 0, x - x0 - P), dz = Math.max(z0 - z, 0, z - z0 - P);
      const d = Math.max(dx, dz); if (d < best) best = d;
    }
    return best;
  }
  inBeach(x, z) { return x < -HALF - RW / 2 && z > CITY.BEACH_Z0 && z < CITY.BEACH_Z1; }
  inPier(x, z) { return Math.abs(z - CITY.PIER_Z) < 7.5 && x < -HALF - RW / 2 - 4 && x > -HALF - RW / 2 - 175; }
  // how far west of the boardwalk's outer edge the water starts, along the beach
  waterline(z) {
    const t = Math.min(1, Math.max(0, (z - CITY.BEACH_Z0) / 100)) * Math.min(1, Math.max(0, (CITY.BEACH_Z1 - z) / 100)); const s = t * t * (3 - 2 * t);
    const W = 92 + 14 * Math.sin(z * 0.011 + 0.7) + 7 * Math.sin(z * 0.031 + 2.1); return 4 + (W - 4) * s;
  }
  // sand height d metres west of the boardwalk: dry sand down to the waterline, then a shelf, then the deep
  sandH(d, z) {
    const wl = this.waterline(z);
    if (d <= wl) return 0.1 - 1.1 * (d / wl);
    const u = d - wl; return Math.max(SEA_FLOOR, -1.0 - u * 0.06 - Math.max(0, u - 30) * 0.3);
  }
  // ground under (x, z) ignoring ramps: roads 0, sidewalks/promenade CURB, sand slopes, sea floor deep
  baseH(x, z) {
    if (x > ROOM_X) return CURB; // indoors
    const i = Math.floor((x + HALF) / P), j = Math.floor((z + HALF) / P);
    if (this.isLand(i, j)) {
      const cx = (i + 0.5) * P - HALF, cz = (j + 0.5) * P - HALF;
      if (Math.abs(x - cx) <= SLAB && Math.abs(z - cz) <= SLAB) {
        const b = this.blockGrid[j * NB + i];
        if (b && b.diag && Math.abs(b.diag > 0 ? (x - cx) - (z - cz) : (x - cx) + (z - cz)) < HH) return 0; // the avenue
        return CURB;
      }
      return 0;
    }
    const d = this.landDist(x, z, i, j);
    if (d <= RW / 2) return 0; // the road round the edge of the land
    if (this.inBeach(x, z)) {
      if (this.inPier(x, z)) return CURB;
      const db = -HALF - RW / 2 - x; if (db < 8) return CURB; // boardwalk
      return this.sandH(db - 8, z);
    }
    if (d <= RW / 2 + CITY.EDGE) return CURB; // promenade / quay
    return SEA_FLOOR;
  }
  // ground height (+ optional normal) — roads 0, slabs/promenade CURB, ramps on top
  ground(x, z, out) {
    let h = this.baseH(x, z), nx = 0, ny = 1, nz = 0;
    if (h < CURB && h > -2 && this.inBeach(x, z) && !this.inPier(x, z) && -HALF - RW / 2 - x >= 8) { // sloping sand: tilt the normal
      const e = 0.6, hx = this.baseH(x + e, z), hz = this.baseH(x, z + e); const ax = (h - hx) / e, az = (h - hz) / e; const l = Math.hypot(ax, 1, az); nx = ax / l; ny = 1 / l; nz = az / l;
    }
    for (let k = 0; k < this.ramps.length; k++) {
      const r = this.ramps[k]; const dx = x - r.x, dz = z - r.z;
      if (dx * dx + dz * dz > r.rad2) continue;
      const lx = dx * r.c - dz * r.s, lz = dx * r.s + dz * r.c; // into ramp space (+z up the slope)
      if (Math.abs(lx) > r.w / 2 || lz < 0 || lz > r.l) continue;
      const rh = r.base + r.h * (lz / r.l);
      if (rh > h) { h = rh; nx = r.nx; ny = r.ny; nz = r.nz; }
    }
    if (this.pits && h < 0.05 && h > -0.05) { const ph = this.pitAt(x, z, _pitN); if (ph !== null) { h = ph; nx = _pitN.nx; ny = _pitN.ny; nz = _pitN.nz; } } // (dug up for roadworks)
    if (out) { out.h = h; out.nx = nx; out.ny = ny; out.nz = nz; }
    return h;
  }
  // the highest flat top (a roof, a wall top) under (x, z) that's at or below y: where a helicopter can set down
  roofAt(x, z, y) {
    const L = this._rq || (this._rq = []); this.query(x - 0.5, z - 0.5, x + 0.5, z + 0.5, L); let best = -1e9;
    for (const c of L) {
      if (c.solid === false || c.noTop) continue; if (c.y1 > y + 0.6 || c.y1 <= best) continue;
      if (c.k === 0 ? (x > c.x0 && x < c.x1 && z > c.z0 && z < c.z1) : c.k === 2 ? this.polyDepth(c, x, z).depth > 0 : (x - c.x) * (x - c.x) + (z - c.z) * (z - c.z) < c.r * c.r) best = c.y1;
    }
    return best;
  }
  // what's underfoot at (x, z) for something at height y: the street, or once it's up off the street, a solid top under it
  // (a roof, a station platform, the metro viaduct). Only looks for tops when y is more than `above` over the street.
  surface(x, z, y, out, above = 1.2) {
    const h = this.ground(x, z, out); if (y < h + above) return h;
    const r = this.roofAt(x, z, y); if (r <= h) return h;
    if (out) { out.h = r; out.nx = 0; out.ny = 1; out.nz = 0; } return r;
  }
  // an open patch of flat ground r metres across (no buildings, trees, lamps…), as close to (x, z) as possible: a helipad spot
  findClearing(x, z, r = 7.5) {
    const L = [], ok = (px, pz) => {
      const h = this.ground(px, pz); if (h < -0.2) return false;
      for (const [dx, dz] of [[r, 0], [-r, 0], [0, r], [0, -r]]) if (Math.abs(this.ground(px + dx, pz + dz) - h) > 0.05) return false;
      this.query(px - r, pz - r, px + r, pz + r, L);
      for (const c of L) { const cx = c.k === 1 ? c.x : c.k === 0 ? clamp(px, c.x0, c.x1) : px, cz = c.k === 1 ? c.z : c.k === 0 ? clamp(pz, c.z0, c.z1) : pz; if (c.k === 2 || Math.hypot(cx - px, cz - pz) < r + (c.r || 0)) return false; }
      return true;
    };
    // parks, plazas and parking lots first (not the middle of a street)
    const open = this.blocks.filter((b) => b && ['park', 'plaza', 'lot', 'parking'].includes(b.kind)).sort((a, b) => Math.hypot(a.cx - x, a.cz - z) - Math.hypot(b.cx - x, b.cz - z));
    for (const b of open.slice(0, 8)) for (let gz = -SLAB + r; gz <= SLAB - r; gz += 4) for (let gx = -SLAB + r; gx <= SLAB - r; gx += 4) if (ok(b.cx + gx, b.cz + gz)) return { x: b.cx + gx, z: b.cz + gz, yaw: 0 };
    for (let d = 10; d < 220; d += 6) for (let a = 0; a < 24; a++) { const px = x + Math.cos(a / 24 * Math.PI * 2) * d, pz = z + Math.sin(a / 24 * Math.PI * 2) * d; if (ok(px, pz)) return { x: px, z: pz, yaw: 0 }; }
    return null;
  }
  // collect colliders overlapping an XZ rectangle
  query(x0, z0, x1, z1, out) {
    out.length = 0; const s = ++this.stamp;
    const i0 = Math.floor((x0 + G0) / CELL), i1 = Math.floor((x1 + G0) / CELL);
    const j0 = Math.floor((z0 + G0) / CELL), j1 = Math.floor((z1 + G0) / CELL);
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const cell = this.grid.get(j * 1000 + i); if (!cell) continue;
      for (const c of cell) if (c.stamp !== s && !c.dead) { c.stamp = s; out.push(c); }
    }
    return out;
  }
  // segment vs buildings (line of sight / camera). returns hit fraction 0..1 (1 = clear)
  raycast(ax, ay, az, bx, by, bz, pad = 0) {
    const steps = Math.ceil(Math.hypot(bx - ax, bz - az) / 3) + 1; let best = 1; const tmp = this._rc || (this._rc = []);
    this.query(Math.min(ax, bx) - pad, Math.min(az, bz) - pad, Math.max(ax, bx) + pad, Math.max(az, bz) + pad, tmp);
    for (const c of tmp) {
      if (!c.solid) continue;
      if (c.k === 2 || c.k === 1) { const t = this.rayPrism(c, ax, ay, az, bx, by, bz, pad); if (t < best) best = t; continue; }
      // slab test in 3D
      let t0 = 0, t1 = 1; const d = [bx - ax, by - ay, bz - az], o = [ax, ay, az], mn = [c.x0 - pad, c.y0, c.z0 - pad], mx = [c.x1 + pad, c.y1, c.z1 + pad]; let ok = true;
      for (let a = 0; a < 3 && ok; a++) {
        if (Math.abs(d[a]) < 1e-9) { if (o[a] < mn[a] || o[a] > mx[a]) ok = false; }
        else { let ta = (mn[a] - o[a]) / d[a], tb = (mx[a] - o[a]) / d[a]; if (ta > tb) [ta, tb] = [tb, ta]; t0 = Math.max(t0, ta); t1 = Math.min(t1, tb); if (t0 > t1) ok = false; }
      }
      if (ok && t0 < best) best = t0;
    }
    void steps; return best;
  }
  // segment vs vertical prism (convex polygon or circle) -> entry fraction, 1 if missed
  rayPrism(c, ax, ay, az, bx, by, bz, pad) {
    const dx = bx - ax, dy = by - ay, dz = bz - az; let t0 = 0, t1 = 1;
    if (Math.abs(dy) < 1e-9) { if (ay < c.y0 || ay > c.y1) return 1; } else { let ta = (c.y0 - ay) / dy, tb = (c.y1 - ay) / dy; if (ta > tb) [ta, tb] = [tb, ta]; t0 = Math.max(t0, ta); t1 = Math.min(t1, tb); if (t0 > t1) return 1; }
    if (c.k === 1) {
      const ox = ax - c.x, oz = az - c.z, r = c.r + pad; const A = dx * dx + dz * dz, B = 2 * (ox * dx + oz * dz), C = ox * ox + oz * oz - r * r;
      if (C < 0) return t0; if (A < 1e-9) return 1; const disc = B * B - 4 * A * C; if (disc < 0) return 1;
      const sq = Math.sqrt(disc); const e0 = (-B - sq) / (2 * A), e1 = (-B + sq) / (2 * A); t0 = Math.max(t0, e0); t1 = Math.min(t1, e1); return t0 <= t1 ? t0 : 1;
    }
    for (let i = 0; i < c.nrm.length; i++) {
      const [nx, nz] = c.nrm[i]; const num = c.off[i] + pad - (nx * ax + nz * az), den = nx * dx + nz * dz;
      if (Math.abs(den) < 1e-9) { if (num < 0) return 1; continue; }
      const t = num / den; if (den < 0) t0 = Math.max(t0, t); else t1 = Math.min(t1, t); if (t0 > t1) return 1;
    }
    return t0;
  }
  polyCollider(pts, y0, y1, solid = true) {
    const p = orient(pts); const nrm = [], off = [];
    for (let i = 0; i < p.length; i++) { const [ax, az] = p[i], [bx, bz] = p[(i + 1) % p.length]; const ex = bx - ax, ez = bz - az, l = Math.hypot(ex, ez) || 1; nrm.push([ez / l, -ex / l]); off.push((ez * ax - ex * az) / l); }
    const [x0, z0, x1, z1] = bbox(p); return this.addCollider({ k: 2, pts: p, nrm, off, x0, z0, x1, z1, y0, y1, solid });
  }
  // how far (x,z) sits inside polygon collider c (negative = outside by that much) and the outward normal of the nearest face
  polyDepth(c, x, z) {
    let best = -1e9, bi = 0; for (let i = 0; i < c.nrm.length; i++) { const d = c.nrm[i][0] * x + c.nrm[i][1] * z - c.off[i]; if (d > best) { best = d; bi = i; } }
    return { depth: -best, nx: c.nrm[bi][0], nz: c.nrm[bi][1] };
  }
  // closest point on a polygon's boundary (for round things touching a polygon from outside)
  polyClosest(c, x, z) {
    const p = c.pts; let bd = 1e9, qx = x, qz = z;
    for (let i = 0; i < p.length; i++) { const [ax, az] = p[i], [bx, bz] = p[(i + 1) % p.length]; const ex = bx - ax, ez = bz - az; const L2 = ex * ex + ez * ez || 1; const t = clamp(((x - ax) * ex + (z - az) * ez) / L2, 0, 1); const px = ax + ex * t, pz = az + ez * t; const d = (x - px) ** 2 + (z - pz) ** 2; if (d < bd) { bd = d; qx = px; qz = pz; } }
    return [qx, qz];
  }
  addCollider(c) {
    c.stamp = 0; c.dead = false; this.colliders.push(c);
    const bx = c.k !== 1; const x0 = bx ? c.x0 : c.x - c.r, x1 = bx ? c.x1 : c.x + c.r, z0 = bx ? c.z0 : c.z - c.r, z1 = bx ? c.z1 : c.z + c.r;
    const i0 = Math.floor((x0 + G0) / CELL), i1 = Math.floor((x1 + G0) / CELL);
    const j0 = Math.floor((z0 + G0) / CELL), j1 = Math.floor((z1 + G0) / CELL);
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) { const key = j * 1000 + i; let a = this.grid.get(key); if (!a) this.grid.set(key, a = []); a.push(c); }
    return c;
  }
  removeCollider(c) {
    c.dead = true; const bx = c.k !== 1; const x0 = bx ? c.x0 : c.x - c.r, x1 = bx ? c.x1 : c.x + c.r, z0 = bx ? c.z0 : c.z - c.r, z1 = bx ? c.z1 : c.z + c.r;
    const i0 = Math.floor((x0 + G0) / CELL), i1 = Math.floor((x1 + G0) / CELL), j0 = Math.floor((z0 + G0) / CELL), j1 = Math.floor((z1 + G0) / CELL);
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) { const a = this.grid.get(j * 1000 + i); if (!a) continue; const k = a.indexOf(c); if (k >= 0) a.splice(k, 1); }
    const k = this.colliders.lastIndexOf(c); if (k >= 0) this.colliders.splice(k, 1);
  }
  boxCollider(x0, x1, z0, z1, y0, y1, solid = true) { return this.addCollider({ k: 0, x0, x1, z0, z1, y0, y1, solid }); }
  circleCollider(x, z, r, y0, y1, prop = null, solid = false) { return this.addCollider({ k: 1, x, z, r, y0, y1, prop, solid }); }
  // anything solid a car would hit (buildings, trees, poles, walls) — used by AI feelers
  blocked(x, z, pad = 0) {
    const t = this._bk || (this._bk = []); this.query(x - pad - 1, z - pad - 1, x + pad + 1, z + pad + 1, t);
    for (const c of t) {
      if (c.y0 > 2.5) continue; // (raised: a platform overhead)
      if (c.k === 0) { if (x > c.x0 - pad && x < c.x1 + pad && z > c.z0 - pad && z < c.z1 + pad && c.y1 > 0.5) return true; }
      else if (c.k === 2) { if (c.y1 > 0.5 && inPoly(c.pts, x, z, pad)) return true; }
      else if (!c.prop && c.y1 > 0.5) { if (Math.hypot(x - c.x, z - c.z) < c.r + pad) return true; }
    }
    return false;
  }
  insideBuilding(x, z, pad = 0) {
    const t = this._ib || (this._ib = []); this.query(x - pad, z - pad, x + pad, z + pad, t);
    for (const c of t) {
      if (!c.solid) continue;
      if (c.k === 0) { if (x > c.x0 - pad && x < c.x1 + pad && z > c.z0 - pad && z < c.z1 + pad) return true; }
      else if (c.k === 2) { if (inPoly(c.pts, x, z, pad)) return true; }
      else if (Math.hypot(x - c.x, z - c.z) < c.r + pad) return true;
    }
    return false;
  }
  onSlab(x, z) { return x < ROOM_X && this.baseH(x, z) === CURB; } // a hard raised surface: sidewalk, promenade, boardwalk

  // ======================= road graph =======================
  nodePos(k, l) { return [k * P - HALF, l * P - HALF]; }
  nodeIndex(k, l) { return l * (NB + 1) + k; }
  isDiagNode(k, l) { return !!(this.diagAdj && this.diagAdj.has(k + ',' + l)); }
  isDiagEdge(a, b) { return a[0] !== b[0] && a[1] !== b[1]; }
  // stop-line distance from a node: junctions where an avenue comes in are bigger
  stopDist(k, l, diag = false) { return this.isDiagNode(k, l) ? (diag ? 23 : 20) : STOP; }
  // a node exists where any of its four cells is land; a grid edge exists where either cell beside it is land
  nodeOK(k, l) { return this.isLand(k - 1, l - 1) || this.isLand(k, l - 1) || this.isLand(k - 1, l) || this.isLand(k, l); }
  edgeOK(ak, al, bk, bl) {
    if (ak !== bk && al !== bl) return !!(this.diagAdj && (this.diagAdj.get(ak + ',' + al) || []).some((n) => n[0] === bk && n[1] === bl));
    if (al === bl) { const k = Math.min(ak, bk); return this.isLand(k, al - 1) || this.isLand(k, al); }
    const l = Math.min(al, bl); return this.isLand(ak - 1, l) || this.isLand(ak, l);
  }
  nearestNode(x, z) {
    const k0 = clamp(Math.round((x + HALF) / P), 0, NB), l0 = clamp(Math.round((z + HALF) / P), 0, NB); if (this.nodeOK(k0, l0)) return [k0, l0];
    let best = null, bd = 1e9;
    for (let r = 1; r <= 4 && !best; r++) for (let l = l0 - r; l <= l0 + r; l++) for (let k = k0 - r; k <= k0 + r; k++) {
      if (k < 0 || l < 0 || k > NB || l > NB || !this.nodeOK(k, l)) continue; const [nx, nz] = this.nodePos(k, l); const d = Math.hypot(nx - x, nz - z); if (d < bd) { bd = d; best = [k, l]; }
    }
    return best || [8, 8];
  }
  // nearest point on a street (the middle of the nearest road that really exists)
  roadSnap(x, z) {
    const k = Math.round((x + HALF) / P), l = Math.round((z + HALF) / P); const gx = k * P - HALF, gz = l * P - HALF;
    const ka = Math.floor((x + HALF) / P), la = Math.floor((z + HALF) / P);
    const cand = [];
    if (this.edgeOK(k, la, k, la + 1)) cand.push([gx, clamp(z, la * P - HALF, (la + 1) * P - HALF)]);
    if (this.edgeOK(ka, l, ka + 1, l)) cand.push([clamp(x, ka * P - HALF, (ka + 1) * P - HALF), gz]);
    if (!cand.length) { const n = this.nearestNode(x, z); return this.nodePos(...n); }
    cand.sort((a, b) => Math.hypot(a[0] - x, a[1] - z) - Math.hypot(b[0] - x, b[1] - z)); return cand[0];
  }
  neighbors(k, l) {
    const out = []; if (k > 0 && this.edgeOK(k, l, k - 1, l)) out.push([k - 1, l]); if (k < NB && this.edgeOK(k, l, k + 1, l)) out.push([k + 1, l]);
    if (l > 0 && this.edgeOK(k, l, k, l - 1)) out.push([k, l - 1]); if (l < NB && this.edgeOK(k, l, k, l + 1)) out.push([k, l + 1]);
    const d = this.diagAdj && this.diagAdj.get(k + ',' + l); if (d) for (const n of d) out.push(n);
    return out;
  }
  // light state for traffic travelling along axis ('x', 'z' or 'd' for an avenue) into node -> 'g' | 'y' | 'r'
  lightState(k, l, axis) {
    if (!this.hasLight(k, l)) return 'g';
    if (this.isDiagNode(k, l)) { // three phases: x, z, then the avenue
      const t = (this.time + (k * 3.1 + l * 5.3)) % 33;
      const ph = axis === 'x' ? 0 : axis === 'z' ? 11 : 22; const u = (t - ph + 33) % 33;
      return u < 8 ? 'g' : u < 10.5 ? 'y' : 'r';
    }
    const t = (this.time + (k * 3.1 + l * 5.3)) % 23;
    if (axis === 'x') return t < 8 ? 'g' : t < 10.5 ? 'y' : 'r';
    return t >= 11.5 && t < 19.5 ? 'g' : t >= 19.5 && t < 22 ? 'y' : 'r';
  }
  axisOf(a, b) { return a[1] === b[1] ? 'x' : a[0] === b[0] ? 'z' : 'd'; }
  hasLight(k, l) { const key = l * (NB + 1) + k; const c = this._lit || (this._lit = new Map()); let v = c.get(key); if (v === undefined) { v = this.nodeOK(k, l) && this.neighbors(k, l).length >= 3; c.set(key, v); } return v; } // junctions only (not corners of the coast road)
  // lane polyline from node a to node b in lane li
  lanePath(ak, al, bk, bl, li) {
    const [ax, az] = this.nodePos(ak, al), [bx, bz] = this.nodePos(bk, bl);
    let dx = bx - ax, dz = bz - az; const L = Math.hypot(dx, dz) || 1; dx /= L; dz /= L; const rx = -dz, rz = dx; const off = LANES[li];
    const dg = ak !== bk && al !== bl; const sa = this.stopDist(ak, al, dg), sb = this.stopDist(bk, bl, dg);
    return [[ax + dx * sa + rx * off, az + dz * sa + rz * off], [bx - dx * sb + rx * off, bz - dz * sb + rz * off]];
  }
  turnPath(ak, al, bk, bl, ck, cl, li, lo = li) { // through node b from a towards c (any angle)
    const [ax, az] = this.nodePos(ak, al), [bx, bz] = this.nodePos(bk, bl), [cx, cz] = this.nodePos(ck, cl);
    let d1x = bx - ax, d1z = bz - az, d2x = cx - bx, d2z = cz - bz; const l1 = Math.hypot(d1x, d1z) || 1, l2 = Math.hypot(d2x, d2z) || 1; d1x /= l1; d1z /= l1; d2x /= l2; d2z /= l2;
    const o1 = LANES[li], o2 = LANES[lo];
    const s1 = this.stopDist(bk, bl, ak !== bk && al !== bl), s2 = this.stopDist(bk, bl, bk !== ck && bl !== cl);
    const p0 = [bx - d1x * s1 - d1z * o1, bz - d1z * s1 + d1x * o1];
    const p2 = [bx + d2x * s2 - d2z * o2, bz + d2z * s2 + d2x * o2];
    const cr = d1x * d2z - d1z * d2x; let c;
    if (Math.abs(cr) < 0.05) c = [(p0[0] + p2[0]) / 2, (p0[1] + p2[1]) / 2];
    else { // control point where the incoming and outgoing lane lines meet
      const t = clamp(((p2[0] - p0[0]) * d2z - (p2[1] - p0[1]) * d2x) / cr, 1, Math.hypot(p2[0] - p0[0], p2[1] - p0[1]) * 1.3);
      c = [p0[0] + d1x * t, p0[1] + d1z * t];
    }
    const pts = []; const n = 8;
    for (let i = 1; i <= n; i++) { const t = i / n, a = (1 - t) * (1 - t), b = 2 * (1 - t) * t, d = t * t; pts.push([a * p0[0] + b * c[0] + d * p2[0], a * p0[1] + b * c[1] + d * p2[1]]); }
    return pts;
  }
  // BFS route on the grid between nodes -> list of [k,l]
  route(from, to) {
    const N = NB + 1, key = (k, l) => l * N + k; const prev = new Map(); const q = [from]; prev.set(key(...from), null);
    while (q.length) { const cur = q.shift(); if (cur[0] === to[0] && cur[1] === to[1]) break; for (const nb of this.neighbors(...cur)) { const kk = key(...nb); if (!prev.has(kk)) { prev.set(kk, cur); q.push(nb); } } }
    const path = []; let c = to; while (c) { path.unshift(c); c = prev.get(key(...c)); } return path;
  }

  // ======================= build =======================
  async build(progress = () => {}) {
    const R = rng(20251120);
    const step = async (p, label) => { progress(p, label); await new Promise((r) => setTimeout(r, 0)); };
    await step(0.05, 'Pouring asphalt');
    this.setupDiagonals();
    this.makeMaterials();
    this.buildGround();
    await step(0.15, 'Painting the streets');
    this.buildMarkings();
    await step(0.25, 'Zoning the neighbourhoods');
    this.layoutBlocks(R);
    this.buildCoastGround();
    await step(0.35, 'Raising the skyline');
    this.buildBlocks(R);
    await step(0.6, 'Wiring the traffic lights');
    this.buildIntersections();
    this.buildStreetFurniture(R);
    this.buildAvenueFurniture(R);
    this.buildWorkZones(rng(4242)); // a few lanes dug up for roadworks
    await step(0.72, 'Planting trees');
    this.metro = buildMetro(this, R); // the elevated Metro loop and its stations
    this.buildCoast(R);
    this.buildRooms(R);
    this.finishMeshes(); this.finishGas();
    await step(0.8, 'Building ramps');
    this.props.finish();
  }

  makeMaterials() {
    const a = TX.asphalt(); this.asphaltTex = a; const nt = TX.noiseTex(); this.noiseTex = nt; DETAIL = TX.texScale() > 1 ? TX.detailTex() : null;
    this.mat = {};
    this.mat.asphalt = surfaceShader(new THREE.MeshStandardMaterial({ map: a.map, normalMap: a.normalMap, roughnessMap: a.roughnessMap, roughness: 1, metalness: 0, normalScale: new THREE.Vector2(0.6, 0.6) }), 'asphalt', nt);
    const cw = TX.concrete(2, 150); const cw2 = TX.concrete(1, 130);
    this.mat.sidewalk = surfaceShader(new THREE.MeshStandardMaterial({ map: cw.map, normalMap: cw.normalMap, roughness: 0.92, vertexColors: true }), 'sidewalk', nt);
    this.mat.curb = surfaceShader(new THREE.MeshStandardMaterial({ map: cw2.map, normalMap: cw2.normalMap, normalScale: new THREE.Vector2(0.6, 0.6), roughness: 0.9, color: 0xd8d6d0 }), 'curb', nt);
    this.mat.wear = new THREE.MeshStandardMaterial({ map: TX.laneWear(), transparent: true, depthWrite: false, roughness: 0.55, metalness: 0, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
    const gr = TX.grass(); this.mat.grass = new THREE.MeshStandardMaterial({ map: gr.map, normalMap: gr.normalMap, roughness: 0.95 });
    this.mat.roof = new THREE.MeshStandardMaterial({ map: TX.gravel(), roughness: 0.95, vertexColors: true });
    this.mat.props = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.65, metalness: 0.2 });
    this.mat.planks = new THREE.MeshStandardMaterial({ map: TX.planks(), roughness: 0.8 });
    this.mat.track = new THREE.MeshStandardMaterial({ map: TX.trackbed(), roughness: 0.95 });
    { const sw = TX.concrete(1, 120); this.mat.seawall = new THREE.MeshStandardMaterial({ map: sw.map, vertexColors: true, roughness: 0.95 }); }
    this.mat.metal = new THREE.MeshStandardMaterial({ color: 0x3a3e44, roughness: 0.45, metalness: 0.8 });
    this.mat.line = new THREE.MeshStandardMaterial({ color: 0xc9c9c4, roughness: 0.75, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    this.mat.yline = new THREE.MeshStandardMaterial({ color: 0xc89a18, roughness: 0.75, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    this.mat.chevron = new THREE.MeshStandardMaterial({ map: TX.chevrons(), roughness: 0.6 });
    this.mat.sand = new THREE.MeshStandardMaterial({ map: TX.sand(), roughness: 1 });
    this.styles = ['glass', 'teal', 'office', 'brick', 'dark', 'stucco', 'warehouse', 'house'];
    this.facade = {};
    for (const s of this.styles) {
      const f = TX.facade(s, this.styles.indexOf(s) + 1);
      const m = surfaceShader(new THREE.MeshStandardMaterial({ map: f.map, emissiveMap: f.emissiveMap, emissive: 0xffffff, emissiveIntensity: 0, roughnessMap: f.rm, metalnessMap: f.rm, normalMap: f.normalMap, normalScale: new THREE.Vector2(1, -1), roughness: 1, metalness: 1, vertexColors: true }), 'facade', nt);
      this.facade[s] = { mat: m, tw: f.tileW, th: f.tileH, gb: new GB() }; this.facadeMats.push(m);
    }
    this.shops = []; this.ensureShops();
    this.gb = { side: new GB(), top: new GB(), grass: new GB(), curb: new GB(), roof: new GB(), props: new GB(), metal: new GB(), asphalt: new GB(), chevron: new GB(), sand: new GB() };
    { // remember every roof as it's laid (the holiday snow piles up on them)
      this.roofPatches = []; const R0 = this.gb.roof, top0 = R0.top.bind(R0), poly0 = R0.poly.bind(R0);
      R0.top = (x0, x1, y, z0, z1, ts, col) => { this.roofPatches.push({ r: [Math.min(x0, x1), Math.max(x0, x1), Math.min(z0, z1), Math.max(z0, z1)], y }); return top0(x0, x1, y, z0, z1, ts, col); };
      R0.poly = (pts, y, ts, col) => { this.roofPatches.push({ pts: pts.map((q) => [q[0], q[1]]), y }); return poly0(pts, y, ts, col); };
    }
  }

  buildGround() { /* the road surface is built from the land mask (buildCoastGround), there is no plane under the sea */ }

  buildMarkings() {
    const quads = [], yq = [];
    const add = (arr, x, z, yaw, w, l) => arr.push([x, z, yaw, w, l]);
    // segments along X (constant z) and along Z (constant x)
    for (let l = 0; l <= NB; l++) for (let k = 0; k < NB; k++) {
      for (const axis of ['x', 'z']) {
        if (axis === 'x' ? !this.edgeOK(k, l, k + 1, l) : !this.edgeOK(l, k, l, k + 1)) continue;
        const [ax, az] = axis === 'x' ? this.nodePos(k, l) : this.nodePos(l, k);
        const dx = axis === 'x' ? 1 : 0, dz = axis === 'x' ? 0 : 1, yaw = axis === 'x' ? Math.PI / 2 : 0;
        const [kA, lA] = axis === 'x' ? [k, l] : [l, k], [kB, lB] = axis === 'x' ? [k + 1, l] : [l, k + 1];
        const stA = this.stopDist(kA, lA), stB = this.stopDist(kB, lB);
        const s0 = stA - 0.4, s1 = P - stB + 0.4, len = s1 - s0, mid = (s0 + s1) / 2;
        const at = (s, off) => [ax + dx * s - dz * off, az + dz * s + dx * off];
        for (const off of [-0.16, 0.16]) { const [x, z] = at(mid, off); add(yq, x, z, yaw, 0.12, len); }
        for (const off of [-7.4, 7.4]) { const [x, z] = at(mid, off); add(quads, x, z, yaw, 0.16, len); }
        for (const off of [-3.8, 3.8]) for (let s = s0 + 2; s < s1 - 3; s += 9) { const [x, z] = at(s + 1.5, off); add(quads, x, z, yaw, 0.13, 3); }
        // parking bay ticks (not on the sea side of a coast road)
        for (const off of [-8.7, 8.7]) { const [tx, tz] = at(P / 2, off * 1.9); if (!this.blockAt(tx, tz)) continue; for (let s = 20.75; s < P - 20; s += 6.5) { const [x, z] = at(s, off); add(quads, x, z, yaw + Math.PI / 2, 0.1, 2.4); } }
        // stop lines (inbound side) + crosswalks at both ends
        for (const [s, sideSign] of [[stA, -1], [P - stB, 1]]) {
          const [x, z] = at(s, sideSign * 3.8); add(quads, x, z, yaw + Math.PI / 2, 0.45, 7.2);
          const cs = s - sideSign * -2.0; // crosswalk centre just inside the stop line
          for (let o = -9.2; o <= 9.2; o += 1.25) { const [cx, cz] = at(s + sideSign * 2.2, o); add(quads, cx, cz, yaw, 0.62, 3.0); }
          void cs;
        }
      }
    }
    // the avenues: double yellow, lane dashes, edge lines, stop lines and zebra crossings at both ends
    for (const D of this.diags) for (let i = 0; i + 1 < D.nodes.length; i++) {
      const [ax, az] = this.nodePos(...D.nodes[i]), [bx, bz] = this.nodePos(...D.nodes[i + 1]); const L = Math.hypot(bx - ax, bz - az); const dx = (bx - ax) / L, dz = (bz - az) / L; const yaw = Math.atan2(dx, dz);
      const at = (s, off) => [ax + dx * s - dz * off, az + dz * s + dx * off]; const s0 = 22.6, s1 = L - 22.6, mid = (s0 + s1) / 2;
      for (const off of [-0.16, 0.16]) { const [x, z] = at(mid, off); add(yq, x, z, yaw, 0.12, s1 - s0); }
      for (const off of [-7.4, 7.4]) { const [x, z] = at(mid, off); add(quads, x, z, yaw, 0.16, s1 - s0); }
      for (const off of [-3.8, 3.8]) for (let s = s0 + 2; s < s1 - 3; s += 9) { const [x, z] = at(s + 1.5, off); add(quads, x, z, yaw, 0.13, 3); }
      for (const [s, side] of [[23, -1], [L - 23, 1]]) {
        const [x, z] = at(s, side * 3.8); add(quads, x, z, yaw + Math.PI / 2, 0.45, 7.2);
        for (let o = -7.2; o <= 7.2; o += 1.25) { const [cx, cz] = at(s + side * 2.4, o); add(quads, cx, cz, yaw, 0.62, 3.0); }
      }
    }
    // polished wheel paths + oil drips down the middle of every lane (one decal per lane per block)
    const wear = [];
    for (let l = 0; l <= NB; l++) for (let k = 0; k < NB; k++) for (const axis of ['x', 'z']) {
      if (axis === 'x' ? !this.edgeOK(k, l, k + 1, l) : !this.edgeOK(l, k, l, k + 1)) continue;
      const [ax, az] = axis === 'x' ? this.nodePos(k, l) : this.nodePos(l, k); const dx = axis === 'x' ? 1 : 0, dz = 1 - dx, yaw = axis === 'x' ? Math.PI / 2 : 0;
      const [kA, lA] = axis === 'x' ? [k, l] : [l, k], [kB, lB] = axis === 'x' ? [k + 1, l] : [l, k + 1];
      const s0 = this.stopDist(kA, lA) - 1, s1 = P - this.stopDist(kB, lB) + 1, mid = (s0 + s1) / 2;
      for (const off of [-5.6, -1.98, 1.98, 5.6]) add(wear, ax + dx * mid - dz * off, az + dz * mid + dx * off, yaw, 3.4, s1 - s0);
    }
    for (const D of this.diags) for (let i = 0; i + 1 < D.nodes.length; i++) {
      const [ax, az] = this.nodePos(...D.nodes[i]), [bx, bz] = this.nodePos(...D.nodes[i + 1]); const L = Math.hypot(bx - ax, bz - az); const dx = (bx - ax) / L, dz = (bz - az) / L;
      for (const off of [-5.6, -1.98, 1.98, 5.6]) add(wear, ax + dx * L / 2 - dz * off, az + dz * L / 2 + dx * off, Math.atan2(dx, dz), 3.4, L - 44);
    }
    const make = (arr, mat, y = 0.012) => {
      const g = new THREE.PlaneGeometry(1, 1); g.rotateX(-Math.PI / 2);
      const im = new THREE.InstancedMesh(g, mat, arr.length); const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3();
      arr.forEach(([x, z, yaw, w, l], i) => { q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw); p.set(x, y, z); s.set(w, 1, l); m4.compose(p, q, s); im.setMatrixAt(i, m4); });
      im.receiveShadow = true; im.frustumCulled = false; this.root.add(im);
    };
    make(wear, this.mat.wear, 0.006); make(quads, this.mat.line); make(yq, this.mat.yline);
  }

  setupDiagonals() {
    this.diagAdj = new Map(); this.diagBlocks = new Map(); this.diags = DIAGS;
    const add = (a, b) => { const k = a[0] + ',' + a[1]; if (!this.diagAdj.has(k)) this.diagAdj.set(k, []); this.diagAdj.get(k).push(b); };
    for (const D of DIAGS) {
      let [k, l] = D.from; D.nodes = [[k, l]];
      for (let st = 0; st < D.n; st++) {
        const nk = k + D.dir[0], nl = l + D.dir[1]; add([k, l], [nk, nl]); add([nk, nl], [k, l]);
        this.diagBlocks.set(Math.min(k, nk) + ',' + Math.min(l, nl), D.dir[0] * D.dir[1] > 0 ? 1 : -1); k = nk; l = nl; D.nodes.push([k, l]);
      }
    }
  }
  // sidewalk loops pedestrians walk round, and which corners connect across a street (straight across a grid
  // street, or square across an avenue)
  linkRings() {
    const all = []; for (const r of this.rings) r.pts.forEach((p, i) => all.push([r, i, p]));
    for (const [r, i, p] of all) {
      r.links[i] = [];
      for (const [r2, j, q] of all) {
        if (r2 === r) continue; const dx = q[0] - p[0], dz = q[1] - p[1], d = Math.hypot(dx, dz); if (d > 30 || d < 3) continue;
        const mx = (p[0] + q[0]) / 2, mz = (p[1] + q[1]) / 2; if (this.ground(mx, mz) > 0.05) continue;
        const [nk, nl] = this.nearestNode(mx, mz); const [nx, nz] = this.nodePos(nk, nl); if (Math.hypot(mx - nx, mz - nz) < 9) continue;
        const grid = Math.abs(dx) < 2.5 || Math.abs(dz) < 2.5;
        const b = r.block, b2 = r2.block; const avenue = b === b2 && b.diag && Math.abs(Math.abs(dx) - Math.abs(dz)) < 3 && Math.sign(dx) * Math.sign(dz) === -b.diag;
        if (grid || avenue) r.links[i].push({ ring: r2, idx: j });
      }
    }
  }
  layoutBlocks(R) {
    const LM = LANDMARKS, key = (c) => c[0] + ',' + c[1];
    const kinds = new Map();
    for (const c in LM.parks) kinds.set(c, 'park');
    kinds.set(key(LM.stunt), 'stunt'); kinds.set(key(LM.plaza), 'plaza'); for (const c of LM.parking) kinds.set(key(c), 'parking');
    for (let j = 0; j < NB; j++) for (let i = 0; i < NB; i++) {
      if (!this.isLand(i, j)) continue;
      const cx = (i + 0.5) * P - HALF, cz = (j + 0.5) * P - HALF;
      const H = HOODS[this.hood[j * NB + i]]; const district = H.cls;
      const kind = kinds.get(i + ',' + j) || 'buildings';
      const name = kind === 'park' ? LM.parks[i + ',' + j] : kind === 'stunt' ? DISTRICTS.stunt.name : H.name;
      const b = { i, j, cx, cz, district, hood: this.hood[j * NB + i], kind, districtName: name, alley: null, items: [] };
      if (kind === 'buildings' && ['midtown', 'arts', 'harbor', 'beach2', 'studio'].includes(district) && R.chance(0.5)) b.alley = R.chance(0.5) ? 'x' : 'z';
      b.diag = this.diagBlocks.get(i + ',' + j) || 0; if (b.diag) b.alley = null;
      const sq = [[cx - SLAB, cz - SLAB], [cx + SLAB, cz - SLAB], [cx + SLAB, cz + SLAB], [cx - SLAB, cz + SLAB]];
      if (!b.diag) b.pieces = [sq];
      else if (b.diag > 0) b.pieces = [[[cx + HH - SLAB, cz - SLAB], [cx + SLAB, cz - SLAB], [cx + SLAB, cz + SLAB - HH]], [[cx - SLAB, cz + HH - SLAB], [cx + SLAB - HH, cz + SLAB], [cx - SLAB, cz + SLAB]]].map(orient);
      else b.pieces = [[[cx + SLAB, cz + HH - SLAB], [cx + SLAB, cz + SLAB], [cx + HH - SLAB, cz + SLAB]], [[cx - SLAB, cz - SLAB], [cx + SLAB - HH, cz - SLAB], [cx - SLAB, cz + SLAB - HH]]].map(orient);
      b.rings = b.pieces.map((pc) => ({ pts: inset(pc, 2.6), block: b, links: [] })); this.rings.push(...b.rings);
      this.blocks.push(b); this.blockGrid[j * NB + i] = b;
    }
    // landmarks
    const at = (c) => this.blockGrid[c[1] * NB + c[0]];
    const mark = (c, sp) => { const b = at(c); if (!b) { console.warn('landmark on water', c, sp); return; } b.special = sp; b.alley = null; };
    for (const c of LM.spray) mark(c, 'spray'); for (const c of LM.mods || []) mark(c, 'mods'); for (const c of LM.store) mark(c, 'store'); for (const c of LM.market) mark(c, 'market');
    mark(LM.police, 'police'); mark(LM.hospital, 'hospital'); mark(LM.dealer, 'dealer'); mark(LM.tower, 'tower');
    at(LM.megaPark).mega = true; at(LM.rampPark).ramp = true; { const t = at(LM.tower); this.towerPos = [t.cx, t.cz]; }
    this.pickGasBlocks(R); // gas stations on a few ordinary blocks, well spread out
    this.linkRings();
  }

  // ---------- blocks ----------
  buildBlocks(R) {
    const G = this.gb;
    for (const b of this.blocks) {
      const { cx, cz } = b; const x0 = cx - SLAB, x1 = cx + SLAB, z0 = cz - SLAB, z1 = cz + SLAB;
      // curb sides
      if (!b.diag) G.curb.sides(x0, x1, 0, CURB, z0, z1, 3, 3, [1, 1, 1]);
      const sidewalkCol = b.district === 'downtown' ? [0.95, 0.95, 0.97] : b.district === 'harbor' || b.district === 'arts' ? [0.82, 0.8, 0.78] : b.district === 'beach' || b.district === 'beach2' ? [0.95, 0.9, 0.82] : [0.9, 0.88, 0.85];
      if (b.kind === 'park') {
        // sidewalk ring + grass lot + crossing paths
        const L = LOT;
        G.top.top(x0, x1, CURB, z0, cz - L, 4, sidewalkCol); G.top.top(x0, x1, CURB, cz + L, z1, 4, sidewalkCol);
        G.top.top(x0, cx - L, CURB, cz - L, cz + L, 4, sidewalkCol); G.top.top(cx + L, x1, CURB, cz - L, cz + L, 4, sidewalkCol);
        G.grass.top(cx - L, cx + L, CURB + 0.004, cz - L, cz + L, 6);
        G.top.top(cx - 2.2, cx + 2.2, CURB + 0.01, cz - L, cz + L, 4, [0.86, 0.82, 0.74]); G.top.top(cx - L, cx + L, CURB + 0.011, cz - 2.2, cz + 2.2, 4, [0.86, 0.82, 0.74]);
        this.buildPark(b, R);
      } else if (b.kind === 'stunt' || b.kind === 'parking') {
        const L = LOT;
        G.top.top(x0, x1, CURB, z0, cz - L, 4, sidewalkCol); G.top.top(x0, x1, CURB, cz + L, z1, 4, sidewalkCol);
        G.top.top(x0, cx - L, CURB, cz - L, cz + L, 4, sidewalkCol); G.top.top(cx + L, x1, CURB, cz - L, cz + L, 4, sidewalkCol);
        G.asphalt.top(cx - L, cx + L, CURB + 0.003, cz - L, cz + L, 12);
        if (b.kind === 'stunt') this.buildStuntYard(b, R); else this.buildParkingLot(b, R);
      } else if (b.kind === 'plaza') {
        G.top.top(x0, x1, CURB, z0, z1, 4, [0.92, 0.88, 0.82]);
        this.buildPlaza(b, R);
      } else if (b.diag) { // split by an avenue: two wedge-shaped islands
        for (const pc of b.pieces) { G.curb.prism(pc, 0, CURB, 3, 3, [1, 1, 1]); G.top.poly(pc, CURB, 4, sidewalkCol); }
        this.buildWedges(b, R);
      } else {
        G.top.top(x0, x1, CURB, z0, z1, 4, sidewalkCol);
        this.buildLot(b, R);
      }
    }
  }

  buildLot(b, R) {
    const { cx, cz } = b; const L = LOT; let rects = [[cx - L, cz - L, cx + L, cz + L]];
    if (b.alley) {
      const w = 4;
      if (b.alley === 'x') { rects = [[cx - L, cz - L, cx + L, cz - w], [cx - L, cz + w, cx + L, cz + L]]; this.gb.asphalt.top(cx - SLAB, cx + SLAB, CURB + 0.004, cz - w, cz + w, 12); this.alleys.push({ x0: cx - SLAB, x1: cx + SLAB, z0: cz - w, z1: cz + w, axis: 'x', cx, cz }); }
      else { rects = [[cx - L, cz - L, cx - w, cz + L], [cx + w, cz - L, cx + L, cz + L]]; this.gb.asphalt.top(cx - w, cx + w, CURB + 0.004, cz - SLAB, cz + SLAB, 12); this.alleys.push({ x0: cx - w, x1: cx + w, z0: cz - SLAB, z1: cz + SLAB, axis: 'z', cx, cz }); }
      // dumpsters in alley
      for (let k = 0; k < 2; k++) {
        const t = (k ? 1 : -1) * R.range(8, 20);
        const px = b.alley === 'x' ? cx + t : cx + (k ? 2.6 : -2.6), pz = b.alley === 'x' ? cz + (k ? 2.6 : -2.6) : cz + t;
        this.props.add('dumpster', px, pz, b.alley === 'x' ? 0 : Math.PI / 2, CURB);
      }
    }
    // specials reserve the north-west quarter facing the road
    if (b.special === 'spray') rects = this.placeSpray(b, rects);
    if (b.special === 'mods') rects = this.placeMods(b, rects);
    if (b.special === 'police') rects = this.placeCivic(b, rects, 'police');
    if (b.special === 'hospital') rects = this.placeCivic(b, rects, 'hospital');
    if (b.special === 'store') rects = this.placeStore(b);
    if (b.special === 'dealer') rects = this.placeDealer(b);
    if (b.special === 'market') rects = this.placeMarket(b, rects);
    if (b.special === 'gas') rects = this.placeGas(b, rects);
    for (const r of rects) this.subdivide(b, r, R, 0);
  }

  subdivide(b, r, R, depth) {
    const [x0, z0, x1, z1] = r; const w = x1 - x0, d = z1 - z0;
    const maxP = { downtown: 34, midtown: 26, beach: 19, beach2: 24, hills: 31, studio: 34, residential: 18, suburb: 19, arts: 30, harbor: 36 }[b.district] || 26;
    if ((w > maxP || d > maxP) && depth < 4) {
      const alongX = w >= d; const t = R.range(0.38, 0.62);
      if (alongX) { const m = x0 + w * t; this.subdivide(b, [x0, z0, m, z1], R, depth + 1); this.subdivide(b, [m, z0, x1, z1], R, depth + 1); }
      else { const m = z0 + d * t; this.subdivide(b, [x0, z0, x1, m], R, depth + 1); this.subdivide(b, [x0, m, x1, z1], R, depth + 1); }
      return;
    }
    if (w < 6 || d < 6) return;
    this.makeBuilding(b, x0, z0, x1, z1, R);
  }

  pickBuilding(b, R) {
    const D = b.district; const tw = this.towerPos || [0, 0]; const dist = Math.hypot(b.cx - tw[0], b.cz - tw[1]);
    let h, style;
    if (D === 'downtown') { h = R.range(60, 130) + Math.max(0, 300 - dist * 0.85) * R.range(0.25, 0.85); style = R.pick(['glass', 'glass', 'teal', 'dark', 'office']); }
    else if (D === 'midtown') { h = R.range(14, 56); style = R.pick(['office', 'stucco', 'brick', 'dark', 'office', 'glass']); }
    else if (D === 'beach') { h = R.range(6, 13); style = R.pick(['stucco', 'stucco', 'stucco', 'brick']); }
    else if (D === 'beach2') { h = R.range(9, 32); style = R.pick(['stucco', 'stucco', 'office', 'glass']); }
    else if (D === 'studio') { h = R.range(10, 34); style = R.pick(['stucco', 'office', 'dark', 'brick']); }
    else if (D === 'arts') { h = R.range(10, 30); style = R.pick(['brick', 'brick', 'brick', 'warehouse', 'dark']); }
    else if (D === 'hills' || D === 'residential' || D === 'suburb') { h = R.range(7, 14); style = R.pick(['stucco', 'brick']); }
    else { h = R.range(7, 16); style = R.pick(['warehouse', 'warehouse', 'brick']); }
    let tower = false; if (b.special === 'tower' && !b.towerDone) { h = 420; b.towerDone = true; tower = true; }
    const pastel = D === 'beach' || D === 'beach2' ? [0xf6c9c9, 0xc9ecf2, 0xf8e3a8, 0xcdeec4, 0xe2d0f3, 0xfdd6b0, 0xffffff] : [0xf4e1c6, 0xe8d0d0, 0xd6e4e8, 0xf0ecd8, 0xdde5cf, 0xf3d6b8];
    const tintBase = style === 'stucco' ? R.pick(pastel) : style === 'warehouse' ? R.pick([0xb8c0c8, 0xc9a68b, 0x9fb3a6, 0xd0d0d0]) : 0xffffff;
    return { h, style, tint: hexCol(tintBase, R.range(0.86, 1.04)), tower };
  }
  makeBuilding(b, x0, z0, x1, z1, R) {
    const D = b.district;
    if (D === 'residential' || (D === 'suburb' && R.chance(0.78))) return this.house(b, x0, z0, x1, z1, R);
    if (D === 'hills') return this.mansion(b, x0, z0, x1, z1, R);
    if (D === 'beach' && R.chance(0.3)) return this.house(b, x0, z0, x1, z1, R);
    if (D === 'studio' && x1 - x0 > 22 && z1 - z0 > 16 && R.chance(0.55)) return this.soundStage(b, x0 + 1, z0 + 1, x1 - 1, z1 - 1, R);
    const gap = D === 'downtown' ? 0.6 : R.range(0.4, 1.6);
    x0 += gap; z0 += gap; x1 -= gap; z1 -= gap;
    const { h, style, tint, tower } = this.pickBuilding(b, R);
    const w = x1 - x0, d = z1 - z0, v = R(), cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    // footprint variety: not every lot gets a plain box
    if (tower) return this.polyBuilding(b, octagon(x0, z0, x1, z1, 0.24), h, style, tint, R, true);
    if ((D === 'downtown' || D === 'midtown') && w > 13 && d > 13 && v < 0.11) return this.roundBuilding(b, cx, cz, Math.min(w, d) / 2, h, D === 'midtown' ? 'glass' : style, tint, R);
    if (D === 'harbor' && w > 9 && d > 9 && v < 0.16) return this.silos(b, x0, z0, x1, z1, R);
    if (D !== 'harbor' && w > 10 && d > 10 && v < 0.27) return this.polyBuilding(b, octagon(x0, z0, x1, z1, R.range(0.14, 0.3)), h, style, tint, R);
    if (D !== 'downtown' && w > 12 && d > 12 && v < 0.38) { this.polyBuilding(b, rotatedRect(x0, z0, x1, z1, R.range(0.22, 0.6) * (R.chance(0.5) ? 1 : -1)), h, style, tint, R); this.lotTrees(b, x0, z0, x1, z1, R); return; }
    const F = this.facade[style]; const y0 = CURB;
    // setback sections for tall buildings
    const sections = [];
    if (h > 70 && R.chance(0.7)) {
      const h1 = h * R.range(0.45, 0.6), h2 = h * R.range(0.78, 0.88); const ins1 = R.range(0.12, 0.2), ins2 = R.range(0.25, 0.34);
      sections.push([x0, z0, x1, z1, y0, y0 + h1]);
      sections.push([x0 + w * ins1, z0 + d * ins1, x1 - w * ins1, z1 - d * ins1, y0 + h1, y0 + h2]);
      sections.push([x0 + w * ins2, z0 + d * ins2, x1 - w * ins2, z1 - d * ins2, y0 + h2, y0 + h]);
    } else sections.push([x0, z0, x1, z1, y0, y0 + h]);
    const hasShop = SHOPPY.has(D) && style !== 'warehouse';
    for (const [sx0, sz0, sx1, sz1, sy0, sy1] of sections) {
      F.gb.sides(sx0, sx1, sy0, sy1, sz0, sz1, F.tw, F.th, tint, sy0 - y0);
      this.gb.roof.top(sx0, sx1, sy1, sz0, sz1, 4, [0.75, 0.75, 0.75]);
      if (style !== 'glass' && style !== 'teal') { // parapet
        const p = 0.35, ph = 0.9, col = [0.62, 0.6, 0.58];
        this.gb.props.box(sx0, sx1, sy1, sy1 + ph, sz0, sz0 + p, col); this.gb.props.box(sx0, sx1, sy1, sy1 + ph, sz1 - p, sz1, col);
        this.gb.props.box(sx0, sx0 + p, sy1, sy1 + ph, sz0, sz1, col); this.gb.props.box(sx1 - p, sx1, sy1, sy1 + ph, sz0, sz1, col);
      } else {
        this.gb.metal.box(sx0 - 0.15, sx1 + 0.15, sy1 - 0.2, sy1 + 0.5, sz0 - 0.15, sz1 + 0.15, [1, 1, 1]);
      }
    }
    if (hasShop && h > 7.5) this.shopDoor(b, this.shopBandBox(x0, z0, x1, z1, y0, R));
    else this.boxDoor(b, x0, z0, x1, z1, D, style);
    // rooftop clutter on the top section
    const [tx0, tz0, tx1, tz1, , ty] = sections[sections.length - 1];
    const tw = tx1 - tx0, td = tz1 - tz0;
    const nAC = Math.floor(R.range(1, 4));
    for (let k = 0; k < nAC; k++) { const ax = R.range(tx0 + 1.5, tx1 - 3.5), az = R.range(tz0 + 1.5, tz1 - 3.5); this.gb.props.box(ax, ax + 2, ty, ty + 1.2, az, az + 1.6, [0.72, 0.74, 0.76]); this.gb.props.box(ax + 0.3, ax + 1.7, ty + 1.2, ty + 1.3, az + 0.3, az + 1.3, [0.3, 0.3, 0.32]); }
    if (style === 'brick' && R.chance(0.5) && tw > 8) this.waterTower(tx0 + tw * 0.7, tz0 + td * 0.3, ty, R);
    if (h > 120) { const ax = (tx0 + tx1) / 2, az = (tz0 + tz1) / 2; const hgt = R.range(12, 30); const m = new THREE.Matrix4().makeTranslation(ax, ty + hgt / 2, az); this.gb.metal.geo(new THREE.CylinderGeometry(0.25, 0.5, hgt, 6), m, [1, 1, 1]); this.props.beacon(ax, ty + hgt + 0.3, az); }
    if (D === 'downtown' && h > 90 && h < 170 && tw > 14 && td > 14 && R.chance(0.6)) this.helipad((tx0 + tx1) / 2, ty + 0.05, (tz0 + tz1) / 2, Math.min(tw, td) * 0.42);
    if ((D === 'midtown' || D === 'studio' || D === 'beach2') && R.chance(0.16) && tw > 10) this.props.billboard((tx0 + tx1) / 2, ty, (tz0 + tz1) / 2, R.chance(0.5) ? 0 : Math.PI / 2, Math.min(12, tw * 0.9));
    const col = this.boxCollider(x0 - 0.3, x1 + 0.3, z0 - 0.3, z1 + 0.3, 0, CURB + h); col.bld = { style, tint };
    this.buildings.push({ x0, z0, x1, z1, h, style });
  }
  // a door on the street-facing side of a plain box building, and the kind of room behind it
  boxDoor(b, x0, z0, x1, z1, D, style) {
    if (x1 - x0 < 5 || z1 - z0 < 5) return;
    const f = this.frontFace(b, x0, z0, x1, z1); const n = [[0, 1], [0, -1], [1, 0], [-1, 0]][f];
    const x = f < 2 ? (x0 + x1) / 2 : f === 2 ? x1 : x0, z = f < 2 ? (f === 0 ? z1 : z0) : (z0 + z1) / 2;
    const kind = D === 'downtown' || style === 'glass' || style === 'teal' || style === 'office' ? 'office' : D === 'arts' || style === 'warehouse' || style === 'brick' ? 'loft' : 'apartment';
    this.addDoor(x, z, n[0], n[1], kind, kind === 'office' ? 'Office building' : kind === 'loft' ? 'Loft building' : 'Apartment building', true);
  }
  // any convex footprint: octagons, rotated slabs, flatiron wedges along the avenues
  polyBuilding(b, poly, h, style, tint, R, tower = false) {
    const D = b.district; const F = this.facade[style]; const y0 = CURB; poly = orient(poly);
    const sections = [];
    if (h > 70 && (tower || R.chance(0.7))) { const h1 = h * R.range(0.45, 0.6), h2 = h * R.range(0.78, 0.88); sections.push([poly, y0, y0 + h1], [scalePoly(poly, 0.8), y0 + h1, y0 + h2], [scalePoly(poly, 0.6), y0 + h2, y0 + h]); }
    else sections.push([poly, y0, y0 + h]);
    for (const [sp, sy0, sy1] of sections) {
      F.gb.prism(sp, sy0, sy1, F.tw, F.th, tint, sy0 - y0);
      this.gb.roof.poly(sp, sy1, 4, [0.75, 0.75, 0.75]);
      if (style !== 'glass' && style !== 'teal') this.gb.props.ring(sp, sy1, sy1 + 0.9, 0.35, [0.62, 0.6, 0.58]);
      else this.gb.metal.ring(inset(sp, -0.15), sy1 - 0.2, sy1 + 0.5, 0.3, [1, 1, 1]);
    }
    const hasShop = SHOPPY.has(D) && style !== 'warehouse';
    if (hasShop && h > 7.5) this.shopDoor(b, this.shopBandPoly(poly, y0, R));
    else this.polyDoor(b, poly, D, style);
    const top = sections[sections.length - 1][0], ty = sections[sections.length - 1][2]; const [bx0, bz0, bx1, bz1] = bbox(top); const [ccx, ccz] = centroid(top);
    for (let k = 0, n = 0; k < 12 && n < 3; k++) { const ax = R.range(bx0, bx1), az = R.range(bz0, bz1); if (!inPoly(top, ax, az, -2.4)) continue; n++; this.gb.props.box(ax - 1, ax + 1, ty, ty + 1.2, az - 0.8, az + 0.8, [0.72, 0.74, 0.76]); this.gb.props.box(ax - 0.7, ax + 0.7, ty + 1.2, ty + 1.3, az - 0.5, az + 0.5, [0.3, 0.3, 0.32]); }
    if (h > 120) { const hgt = R.range(14, 34); const m = new THREE.Matrix4().makeTranslation(ccx, ty + hgt / 2, ccz); this.gb.metal.geo(new THREE.CylinderGeometry(0.25, 0.55, hgt, 6), m, [1, 1, 1]); this.props.beacon(ccx, ty + hgt + 0.3, ccz); }
    else if (style === 'brick' && R.chance(0.4) && inPoly(top, ccx, ccz, -3)) this.waterTower(ccx, ccz, ty, R);
    const pc = this.polyCollider(inset(poly, -0.3), 0, CURB + h); pc.bld = { style, tint };
    const [x0, z0, x1, z1] = bbox(poly); this.buildings.push({ x0, z0, x1, z1, h, style, poly });
  }
  polyDoor(b, poly, D, style) {
    const p = orient(poly); let best = null, bd = 1e9;
    for (let i = 0; i < p.length; i++) { const a = p[i], c = p[(i + 1) % p.length]; const L = Math.hypot(c[0] - a[0], c[1] - a[1]); if (L < 3) continue; const mx = (a[0] + c[0]) / 2, mz = (a[1] + c[1]) / 2; const d = SLAB - Math.max(Math.abs(mx - b.cx), Math.abs(mz - b.cz)); if (d < bd) { bd = d; best = [mx, mz, (c[1] - a[1]) / L, -(c[0] - a[0]) / L]; } }
    if (!best) return; const kind = D === 'downtown' || style === 'glass' || style === 'teal' || style === 'office' ? 'office' : D === 'arts' || style === 'brick' ? 'loft' : 'apartment';
    this.addDoor(best[0], best[1], best[2], best[3], kind, kind === 'office' ? 'Office building' : kind === 'loft' ? 'Loft building' : 'Apartment building', true);
  }
  roundBuilding(b, cx, cz, r, h, style, tint, R) {
    const N = 22; const circ = (rr) => Array.from({ length: N }, (_, i) => { const a = (i / N) * Math.PI * 2; return [cx + Math.cos(a) * rr, cz + Math.sin(a) * rr]; });
    const D = b.district; const F = this.facade[style]; const y0 = CURB; const tiers = h > 70 ? [[1, 0.5], [0.84, 0.82], [0.66, 1]] : [[1, 1]];
    let yb = y0;
    for (const [k, f] of tiers) {
      const yt = y0 + h * f; const pts = orient(circ(r * k));
      F.gb.prism(pts, yb, yt, F.tw, F.th, tint, yb - y0); this.gb.roof.poly(pts, yt, 4, [0.75, 0.75, 0.75]); this.gb.metal.ring(orient(circ(r * k + 0.2)), yt - 0.2, yt + 0.6, 0.35, [1, 1, 1]); yb = yt;
    }
    if ((D === 'midtown' || D === 'downtown') && h > 8) this.shopDoor(b, this.shopBandPoly(circ(r), y0, R));
    const top = r * tiers[tiers.length - 1][0];
    if (h > 120) { const hgt = R.range(18, 36); const m = new THREE.Matrix4().makeTranslation(cx, y0 + h + hgt / 2, cz); this.gb.metal.geo(new THREE.CylinderGeometry(0.25, 0.6, hgt, 6), m, [1, 1, 1]); this.props.beacon(cx, y0 + h + hgt + 0.3, cz); }
    else if (top > 8 && h > 40 && R.chance(0.5)) this.helipad(cx, y0 + h + 0.05, cz, top * 0.6);
    const cc = this.circleCollider(cx, cz, r + 0.3, 0, CURB + h, null, true); cc.bld = { style, tint };
    this.buildings.push({ x0: cx - r, z0: cz - r, x1: cx + r, z1: cz + r, h, style, poly: circ(r), round: true });
    this.lotTrees(b, cx - r, cz - r, cx + r, cz + r, R);
  }
  // grain silos / tanks for the industrial district
  silos(b, x0, z0, x1, z1, R) {
    const w = x1 - x0, d = z1 - z0, along = w >= d; const n = Math.max(1, Math.min(4, Math.floor((along ? w : d) / ((along ? d : w) * 0.95)))); const r = (along ? d : w) * 0.42; const h = R.range(12, 22);
    const F = this.facade.warehouse; const col = hexCol(R.pick([0xd9d9d6, 0xc8ccd0, 0xb9b2a4]), 1);
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n; const cx = along ? x0 + w * t : (x0 + x1) / 2, cz = along ? (z0 + z1) / 2 : z0 + d * t;
      const pts = orient(Array.from({ length: 18 }, (_, k) => { const a = (k / 18) * Math.PI * 2; return [cx + Math.cos(a) * r, cz + Math.sin(a) * r]; }));
      F.gb.prism(pts, CURB, CURB + h, F.tw, F.th, col); this.gb.roof.poly(pts, CURB + h, 4, [0.7, 0.7, 0.7]);
      const m = new THREE.Matrix4().makeTranslation(cx, CURB + h + r * 0.3, cz); this.gb.metal.geo(new THREE.ConeGeometry(r * 1.02, r * 0.6, 18), m, [1, 1, 1]);
      this.circleCollider(cx, cz, r + 0.25, 0, CURB + h + r * 0.6, null, true);
      this.buildings.push({ x0: cx - r, z0: cz - r, x1: cx + r, z1: cz + r, h, style: 'warehouse', poly: pts, round: true });
    }
  }
  // a few street trees in the open space a rotated or round building leaves behind
  lotTrees(b, x0, z0, x1, z1, R) {
    if (b.district === 'harbor') return;
    for (const [x, z] of [[x0 + 1.2, z0 + 1.2], [x1 - 1.2, z0 + 1.2], [x1 - 1.2, z1 - 1.2], [x0 + 1.2, z1 - 1.2]]) if (R.chance(0.6) && !this.insideBuilding(x, z, 1.4) && this.onSlab(x, z)) this.props.tree(x, z, CURB, R.range(0.6, 0.85), 'leaf');
  }
  // split blocks along an avenue: a regular corner building plus two wedges with blunt flatiron noses
  buildWedges(b, R) {
    for (const pc of b.pieces) {
      const lot = inset(pc, SW); const n = lot.length; let ci = 0;
      for (let i = 0; i < n; i++) { const a = lot[(i - 1 + n) % n], c0 = lot[i], c1 = lot[(i + 1) % n]; const ux = a[0] - c0[0], uz = a[1] - c0[1], vx = c1[0] - c0[0], vz = c1[1] - c0[1]; if (Math.abs(ux * vx + uz * vz) < 1e-3 * Math.hypot(ux, uz) * Math.hypot(vx, vz)) { ci = i; break; } }
      const C = lot[ci], T1 = lot[(ci + 1) % n], T2 = lot[(ci - 1 + n) % n]; const U = [T1[0] - C[0], T1[1] - C[1]], V = [T2[0] - C[0], T2[1] - C[1]];
      const s = R.range(0.38, 0.46); const at = (u, v) => [C[0] + U[0] * u + V[0] * v, C[1] + U[1] * u + V[1] * v];
      const [qx0, qz0, qx1, qz1] = bbox([at(0, 0), at(s, 0), at(s, s), at(0, s)]); this.subdivide(b, [qx0, qz0, qx1, qz1], R, 2);
      for (const w of [orient([at(s, 0), at(1, 0), at(s, 1 - s)]), orient([at(0, s), at(s, s), at(s, 1 - s), at(0, 1)])]) {
        const { h, style, tint } = this.pickBuilding(b, R); this.polyBuilding(b, bluntTips(inset(w, 0.7), 2.4), h, style, tint, R);
      }
    }
  }
  waterTower(x, z, y, R) {
    const wood = [0.42, 0.28, 0.18]; const m = new THREE.Matrix4();
    for (const [dx, dz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) { m.makeTranslation(x + dx * 1.2, y + 1.5, z + dz * 1.2); this.gb.props.geo(new THREE.CylinderGeometry(0.08, 0.08, 3, 5), m, [0.2, 0.2, 0.2]); }
    m.makeTranslation(x, y + 4.4, z); this.gb.props.geo(new THREE.CylinderGeometry(1.8, 1.8, 3, 14), m, wood);
    m.makeTranslation(x, y + 6.5, z); this.gb.props.geo(new THREE.ConeGeometry(2.0, 1.3, 14), m, [0.25, 0.2, 0.18]);
    void R;
  }
  helipad(x, y, z, r) {
    const g = new THREE.CircleGeometry(r, 32); g.rotateX(-Math.PI / 2);
    const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ map: TX.helipad(), roughness: 0.8, polygonOffset: true, polygonOffsetFactor: -2 }));
    m.position.set(x, y + 0.02, z); m.receiveShadow = true; this.root.add(m);
  }

  placeSpray(b, rects) {
    // garage on the block's north side (-z), door facing the north road
    const { cx, cz } = b; const gx = cx - 8, gz0 = cz - LOT, w = 14, d = 16, h = 6.5, door = 8;
    const x0 = gx - w / 2, x1 = gx + w / 2, z0 = gz0, z1 = gz0 + d; const col = [0.36, 0.52, 0.74];
    const t = 0.5;
    this.gb.props.box(x0, x0 + t, CURB, h, z0, z1, col); this.gb.props.box(x1 - t, x1, CURB, h, z0, z1, col);
    this.gb.props.box(x0, x1, CURB, h, z1 - t, z1, col);
    this.gb.props.box(x0, gx - door / 2, CURB, h, z0, z0 + t, col); this.gb.props.box(gx + door / 2, x1, CURB, h, z0, z0 + t, col);
    this.gb.props.box(gx - door / 2, gx + door / 2, 4.8, h, z0, z0 + t, col);
    this.gb.roof.top(x0, x1, h, z0, z1, 4, [0.7, 0.7, 0.7]);
    this.gb.props.box(x0 + t, x1 - t, CURB, CURB + 0.02, z0 + t, z1 - t, [0.25, 0.27, 0.3]);
    this.boxCollider(x0, x0 + t, z0, z1, 0, h); this.boxCollider(x1 - t, x1, z0, z1, 0, h); this.boxCollider(x0, x1, z1 - t, z1, 0, h);
    this.boxCollider(x0, gx - door / 2, z0, z0 + t, 0, h); this.boxCollider(gx + door / 2, x1, z0, z0 + t, 0, h);
    const sign = this.props.sign('PAY & SPRAY', gx, h + 1.3, z0 - 0.4, Math.PI, 11, 2.4, { bg: '#0b3d91', fg: '#ffffff', border: '#ffd60a' });
    // roll-up door (animated by gameplay)
    const dm = new THREE.Mesh(new THREE.BoxGeometry(door, 4.6, 0.12), new THREE.MeshStandardMaterial({ map: TX.corrugated('#9aa3ad'), roughness: 0.5, metalness: 0.6 }));
    dm.position.set(gx, 4.8 + 2.3, z0 + 0.2); dm.castShadow = true; this.root.add(dm);
    this.buildings.push({ x0, z0, x1, z1, h, style: 'spray' });
    (this.specials.spray || (this.specials.spray = [])).push({ x: gx, z: (z0 + z1) / 2 + 1, x0: x0 + 1, x1: x1 - 1, z0: z0 + 1.5, z1: z1 - 1.5, door: dm, doorOpenY: 4.8 + 2.3, doorClosedY: CURB + 2.3, sign, entrance: [gx, z0 - 12] });
    // remaining lot space
    return rects.flatMap(([a, c, e, f]) => [[x1 + 1, c, e, f], [a, z1 + 1, x1 + 1, f]]).filter(([a, c, e, f]) => e - a > 6 && f - c > 6);
  }

  // Lost Angels Customs: a drive-in mod garage (same layout as the Pay & Spray, bigger, with a workshop inside)
  placeMods(b, rects) {
    const { cx, cz } = b; const gx = cx - 6, gz0 = cz - LOT, w = 16, d = 18, h = 7, door = 9;
    const x0 = gx - w / 2, x1 = gx + w / 2, z0 = gz0, z1 = gz0 + d; const col = [0.16, 0.16, 0.18], trim = [0.95, 0.45, 0.12];
    const t = 0.5, P = this.gb.props;
    P.box(x0, x0 + t, CURB, h, z0, z1, col); P.box(x1 - t, x1, CURB, h, z0, z1, col); P.box(x0, x1, CURB, h, z1 - t, z1, col);
    P.box(x0, gx - door / 2, CURB, h, z0, z0 + t, col); P.box(gx + door / 2, x1, CURB, h, z0, z0 + t, col);
    P.box(gx - door / 2, gx + door / 2, 5.2, h, z0, z0 + t, col);
    P.box(x0 - 0.05, x1 + 0.05, h - 0.5, h - 0.2, z0 - 0.06, z0 + 0.1, trim); // orange stripe across the front
    this.gb.roof.top(x0, x1, h, z0, z1, 4, [0.3, 0.3, 0.32]);
    P.box(x0 + t, x1 - t, CURB, CURB + 0.02, z0 + t, z1 - t, [0.2, 0.21, 0.24]);
    // workshop: tool chests along the back, a workbench and tyre stacks down the sides, a lit turntable in the middle
    for (const tx of [-5, -3.4, 3.4, 5]) P.box(gx + tx - 0.7, gx + tx + 0.7, CURB, CURB + 1.1, z1 - t - 0.7, z1 - t, [0.75, 0.08, 0.06]);
    P.box(x0 + t, x0 + t + 0.9, CURB, CURB + 0.95, z0 + 6, z0 + 11, [0.35, 0.36, 0.4]);
    for (const tz of [z0 + 4, z0 + 13]) for (let k = 0; k < 4; k++) P.box(x1 - t - 1.1, x1 - t - 0.2, CURB + k * 0.26, CURB + k * 0.26 + 0.24, tz - 0.45, tz + 0.45, [0.05, 0.05, 0.06]);
    P.box(gx - 3.2, gx + 3.2, CURB + 0.02, CURB + 0.05, z0 + 6, z0 + 13, [0.95, 0.45, 0.12]);
    this.boxCollider(x0, x0 + t, z0, z1, 0, h); this.boxCollider(x1 - t, x1, z0, z1, 0, h); this.boxCollider(x0, x1, z1 - t, z1, 0, h);
    this.boxCollider(x0, gx - door / 2, z0, z0 + t, 0, h); this.boxCollider(gx + door / 2, x1, z0, z0 + t, 0, h);
    const sign = this.props.sign('LOST ANGELS CUSTOMS', gx, h + 1.4, z0 - 0.4, Math.PI, 14, 2.4, { bg: '#141416', fg: '#ff8c1a', border: '#ff8c1a' });
    const dm = new THREE.Mesh(new THREE.BoxGeometry(door, 5.0, 0.12), new THREE.MeshStandardMaterial({ map: TX.corrugated('#c9ccd1'), roughness: 0.45, metalness: 0.6 }));
    dm.position.set(gx, 5.2 + 2.5, z0 + 0.2); dm.castShadow = true; this.root.add(dm);
    this.buildings.push({ x0, z0, x1, z1, h, style: 'spray' });
    (this.specials.mods || (this.specials.mods = [])).push({ x: gx, z: z0 + 9.5, x0: x0 + 1, x1: x1 - 1, z0: z0 + 3, z1: z1 - 1.5, door: dm, doorOpenY: 5.2 + 2.5, doorClosedY: CURB + 2.5, sign, entrance: [gx, z0 - 12] });
    return rects.flatMap(([a, c, e, f]) => [[x1 + 1, c, e, f], [a, z1 + 1, x1 + 1, f]]).filter(([a, c, e, f]) => e - a > 6 && f - c > 6);
  }

  ensureStoreMats() {
    if (this.storeMat) return;
    this.storeMat = {
      peg: new THREE.MeshStandardMaterial({ map: TX.pegboard(), roughness: 0.8, emissive: 0x2a1c0c, emissiveIntensity: 0.6 }),
      floor: new THREE.MeshStandardMaterial({ map: TX.tiles(), roughness: 0.35, metalness: 0.1 }),
      ceil: new THREE.MeshStandardMaterial({ map: TX.ceilingPanels(), emissiveMap: TX.ceilingPanels(), emissive: 0xffffff, emissiveIntensity: 1.6 }),
      glass: new THREE.MeshPhysicalMaterial({ color: 0x9fd3e6, roughness: 0.05, metalness: 0.1, transparent: true, opacity: 0.35 }),
      showFloor: (() => { const c = TX.concrete(2, 205); return new THREE.MeshStandardMaterial({ map: c.map, normalMap: c.normalMap, normalScale: new THREE.Vector2(0.25, 0.25), color: 0xf2f2f2, roughness: 0.16, metalness: 0.05 }); })(),
      plaster: new THREE.MeshStandardMaterial({ color: 0xeeeeea, roughness: 0.85 }),
      dark: new THREE.MeshPhysicalMaterial({ color: 0x0c1418, roughness: 0.08, metalness: 0.3, clearcoat: 1, transparent: true, opacity: 0.8 }),
    };
    this.storeGB = { peg: new GB(), floor: new GB(), ceil: new GB(), show: new GB(), plaster: new GB() };
  }

  // car dealership: glass showroom with cars on turntables, a salesperson's desk, and a lot full of cars out front
  placeDealer(b) {
    const { cx, cz } = b; const L = LOT; this.ensureStoreMats();
    const x0 = cx - 22, x1 = cx + 22, z0 = cz + 0.5, z1 = cz + 25, h = CURB + 7.2, t = 0.35, dw = 4.2;
    const F = this.facade.stucco; const tint = hexCol(0xf3f4f6);
    const wall = (ax0, ax1, ay0, ay1, az0, az1) => { F.gb.sides(ax0, ax1, ay0, ay1, az0, az1, F.tw, F.th, tint, ay0 - CURB); this.gb.roof.top(ax0, ax1, ay1, az0, az1, 4, [0.6, 0.6, 0.6]); this.boxCollider(ax0, ax1, az0, az1, 0, ay1); };
    wall(x0, x1, CURB, h, z1 - t, z1); wall(x0, x0 + t, CURB, h, z0, z1); wall(x1 - t, x1, CURB, h, z0, z1);
    this.gb.roof.top(x0, x1, h, z0, z1, 4, [0.72, 0.72, 0.72]);
    // glass front with mullions, a dark fascia band and the door
    const gy0 = CURB, gy1 = h - 1.5;
    for (const [a, c] of [[x0, cx - dw / 2], [cx + dw / 2, x1]]) {
      const gm = new THREE.Mesh(new THREE.PlaneGeometry(c - a, gy1 - gy0), this.storeMat.glass); gm.position.set((a + c) / 2, (gy0 + gy1) / 2, z0); gm.rotation.y = Math.PI; this.root.add(gm);
      this.boxCollider(a, c, z0 - 0.12, z0 + 0.12, 0, h);
    }
    for (let x = x0; x <= x1 + 0.01; x += 4) if (Math.abs(x - cx) > dw / 2 + 0.2) this.gb.metal.box(x - 0.07, x + 0.07, CURB, gy1, z0 - 0.08, z0 + 0.08, [1, 1, 1]);
    for (const x of [cx - dw / 2, cx + dw / 2]) this.gb.metal.box(x - 0.1, x + 0.1, CURB, gy1, z0 - 0.1, z0 + 0.1, [1, 1, 1]);
    this.gb.metal.box(x0, x1, gy0 + 3.1, gy0 + 3.2, z0 - 0.06, z0 + 0.06, [1, 1, 1]);
    this.gb.props.box(x0 - 0.2, x1 + 0.2, gy1, h + 0.3, z0 - 0.3, z0 + 0.05, [0.12, 0.13, 0.16]);
    this.props.sign('BIG DEAL AUTOS', cx, gy1 + 0.85, z0 - 0.42, Math.PI, 16, 1.3, { bg: '#111318', fg: '#ffd60a', border: '#ffd60a' });
    // inside: gloss floor, light panels, turntables, salesperson desk
    const P = this.storeGB, ix0 = x0 + t + 0.01, ix1 = x1 - t - 0.01, iz0 = z0 + 0.15, iz1 = z1 - t - 0.01;
    P.show.top(ix0, ix1, CURB + 0.02, iz0, iz1, 4);
    // plain plastered walls inside (the outside facade stays outside), with a dark skirting line
    P.plaster.quad([ix1, CURB, iz1], [ix0, CURB, iz1], [ix0, h, iz1], [ix1, h, iz1], [0, 0, -1], 0, 1, 0, 1);
    P.plaster.quad([ix0, CURB, iz1], [ix0, CURB, iz0], [ix0, h, iz0], [ix0, h, iz1], [1, 0, 0], 0, 1, 0, 1);
    P.plaster.quad([ix1, CURB, iz0], [ix1, CURB, iz1], [ix1, h, iz1], [ix1, h, iz0], [-1, 0, 0], 0, 1, 0, 1);
    this.gb.props.box(ix0, ix1, CURB, CURB + 0.14, iz1 - 0.04, iz1, [0.2, 0.2, 0.22]); this.gb.props.box(ix0, ix0 + 0.04, CURB, CURB + 0.14, iz0, iz1, [0.2, 0.2, 0.22]); this.gb.props.box(ix1 - 0.04, ix1, CURB, CURB + 0.14, iz0, iz1, [0.2, 0.2, 0.22]);
    for (const [px, w] of [[cx - 12, 9], [cx + 3, 9]]) this.props.sign(px < cx ? 'NEW ARRIVALS' : 'LUXURY LINE', px, CURB + 5.2, iz1 - 0.12, Math.PI, w * 0.6, 0.9, { bg: '#15171c', fg: '#ffd60a', size: 60 });
    P.ceil.quad([ix0, h - 0.02, iz0], [ix1, h - 0.02, iz0], [ix1, h - 0.02, iz1], [ix0, h - 0.02, iz1], [0, -1, 0], 0, (ix1 - ix0) / 3, 0, (iz1 - iz0) / 3);
    const turn = [[cx - 12, cz + 11], [cx + 3, cz + 11]]; const m = new THREE.Matrix4();
    for (const [tx, tz] of turn) { m.makeTranslation(tx, CURB + 0.06, tz); this.gb.metal.geo(new THREE.CylinderGeometry(3.4, 3.5, 0.1, 40), m, [0.85, 0.86, 0.9]); m.makeTranslation(tx, CURB + 0.115, tz); this.gb.props.geo(new THREE.CylinderGeometry(3.2, 3.2, 0.02, 40), m, [0.16, 0.17, 0.2]); this.circleCollider(tx, tz, 2.9, 0, 1.4, null, true); }
    const dx0 = cx + 13.5, dx1 = cx + 19.5, dz0 = cz + 17.2, dz1 = cz + 18.4;
    this.gb.props.box(dx0, dx1, CURB, CURB + 1.05, dz0, dz1, [0.95, 0.95, 0.96]); this.gb.props.box(dx0 - 0.05, dx1 + 0.05, CURB + 1.05, CURB + 1.1, dz0 - 0.1, dz1 + 0.05, [0.2, 0.21, 0.24]);
    this.boxCollider(dx0, dx1, dz0, dz1, 0, CURB + 1.1);
    this.props.sign('SALES', (dx0 + dx1) / 2, CURB + 3.4, z1 - t - 0.1, Math.PI, 3.2, 0.8, { bg: '#0b3d91', fg: '#ffffff', size: 70 });
    const inside = [{ type: 'super', color: 0xe0661b, x: turn[0][0], z: turn[0][1], yaw: 0.6, spin: 1 }, { type: 'phantom', color: 0x0d0d10, x: turn[1][0], z: turn[1][1], yaw: -0.4, spin: -1 },
      { type: 'sports', color: 0xd8c33a, x: cx - 14, z: cz + 20.5, yaw: Math.PI / 2 + 0.35 }, { type: 'volt', color: 0xb3121b, x: cx + 3, z: cz + 20.6, yaw: -Math.PI / 2 - 0.3 }];
    // outdoor lot: asphalt, painted bays, two rows of cars nose-out to the street, flags and a pylon sign
    this.gb.asphalt.top(cx - L, cx + L, CURB + 0.004, cz - L, cz - 0.6, 12);
    const lot = []; const rows = [cz - 21.5, cz - 9.5]; const outTypes = ['coupe', 'muscle', 'suv', 'pickup', 'minivan', 'wagon', 'classic', 'hatch', 'sedan', 'pickupS', 'van', 'taxi', 'boxtruck', 'dump'];
    const cols = [0xb3121b, 0x1d3a6e, 0xb8bcc2, 0x1f4d36, 0x2a7f8f, 0xc9b48f, 0x8a1538, 0x3c6e9e, 0xf2f2f0, 0xe0661b, 0x5d6168, 0x6b4e9b];
    let k = 0;
    for (const rz of rows) for (let i = 0; i < 6; i++) {
      const x = cx - 25 + i * 7; const type = outTypes[k % outTypes.length]; lot.push({ type, color: cols[k % cols.length], x, z: rz, yaw: Math.PI }); k++;
      for (const e of [-3.5, 3.5]) this.gb.props.box(x + e - 0.06, x + e + 0.06, CURB + 0.006, CURB + 0.012, rz - 3, rz + 3, [0.92, 0.92, 0.9]);
    }
    // the trucks are long: give the back row's last two bays to them
    lot[10].type = 'boxtruck'; lot[11].type = 'dump';
    for (const d of lot) { const ty = CAR_TYPES[d.type]; this.boxCollider(d.x - ty.W / 2, d.x + ty.W / 2, d.z - ty.L / 2, d.z + ty.L / 2, 0, CURB + ty.H, true); }
    const bay = { x: cx + 23, z: cz - 16, yaw: Math.PI };
    for (const [ax, az, bx, bz] of [[bay.x - 1.6, bay.z - 3.2, bay.x + 1.6, bay.z - 3.05], [bay.x - 1.6, bay.z + 3.05, bay.x + 1.6, bay.z + 3.2], [bay.x - 1.6, bay.z - 3.2, bay.x - 1.45, bay.z + 3.2], [bay.x + 1.45, bay.z - 3.2, bay.x + 1.6, bay.z + 3.2]]) this.gb.props.box(ax, bx, CURB + 0.006, CURB + 0.014, az, bz, [1.0, 0.82, 0.1]);
    { const g = this.props.sign('DELIVERY', bay.x + 2.6, CURB + 2.4, bay.z + 3.3, Math.PI, 2.6, 0.7, { bg: '#ffd60a', fg: '#111', size: 70 }); void g; m.makeTranslation(bay.x + 2.6, CURB + 1.0, bay.z + 3.45); this.gb.metal.geo(new THREE.CylinderGeometry(0.05, 0.05, 2.0, 8), m, [1, 1, 1]); }
    // pylon sign at the corner, readable from both directions
    m.makeTranslation(cx - L + 2, CURB + 5, cz - L + 2); this.gb.metal.geo(new THREE.CylinderGeometry(0.22, 0.28, 10, 12), m, [1, 1, 1]); this.circleCollider(cx - L + 2, cz - L + 2, 0.3, 0, 10, null, true);
    for (const yaw of [Math.PI, 0, Math.PI / 2, -Math.PI / 2]) this.props.sign('BIG DEAL', cx - L + 2 + Math.sin(yaw) * 0.25, CURB + 9.6, cz - L + 2 + Math.cos(yaw) * 0.25, yaw, 3.6, 1.6, { bg: '#c1121f', fg: '#ffffff', border: '#ffd60a' });
    const flagCols = [[0.85, 0.1, 0.1], [1, 0.8, 0.1], [0.1, 0.35, 0.85], [0.95, 0.95, 0.95]];
    for (let i = 0; i < 7; i++) { const fx = cx - 24 + i * 8, fz = cz - L + 0.6; m.makeTranslation(fx, CURB + 2.8, fz); this.gb.metal.geo(new THREE.CylinderGeometry(0.05, 0.05, 5.6, 6), m, [1, 1, 1]); m.makeTranslation(fx + 0.55, CURB + 5.1, fz); this.gb.props.geo(new THREE.BoxGeometry(1.0, 0.7, 0.03), m, flagCols[i % 4]); }
    this.buildings.push({ x0, z0, x1, z1, h: 7.2, style: 'dealer' });
    this.specials.dealer = { x: cx + 23, z: cz - L - 4, yaw: Math.PI, door: [cx, z0], desk: [(dx0 + dx1) / 2, dz0 - 1.0], clerk: [(dx0 + dx1) / 2, dz1 + 1.0], light: [cx, h - 0.8, cz + 13], x0: ix0, x1: ix1, z0: iz0, z1: iz1, bay, displays: [...inside, ...lot], icon: [cx, cz - 10] };
    return [];
  }

  // walk-in gun store: brick shell with an open doorway, pegboard gun wall, counter and a clerk
  placeStore(b) {
    const { cx, cz } = b; const x0 = cx + 2, x1 = cx + 16, z0 = cz - LOT, z1 = z0 + 13, h = CURB + 5.2, t = 0.3, dw = 2.6, dh = CURB + 3.1; const gx = (x0 + x1) / 2;
    this.ensureStoreMats();
    const F = this.facade.brick; const tint = [0.78, 0.42, 0.38];
    const wall = (ax0, ax1, ay0, ay1, az0, az1) => { F.gb.sides(ax0, ax1, ay0, ay1, az0, az1, F.tw, F.th, tint, ay0 - CURB); this.gb.roof.top(ax0, ax1, ay1, az0, az1, 4, [0.6, 0.6, 0.6]); this.boxCollider(ax0, ax1, az0, az1, 0, ay1); };
    wall(x0, x1, CURB, h, z1 - t, z1); wall(x0, x0 + t, CURB, h, z0, z1); wall(x1 - t, x1, CURB, h, z0, z1);
    wall(x0, gx - dw / 2, CURB, h, z0, z0 + t); wall(gx + dw / 2, x1, CURB, h, z0, z0 + t);
    F.gb.sides(gx - dw / 2, gx + dw / 2, dh, h, z0, z0 + t, F.tw, F.th, tint, dh - CURB);
    this.gb.roof.top(x0, x1, h, z0, z1, 4, [0.7, 0.7, 0.7]);
    const P = this.storeGB, ix0 = x0 + t + 0.01, ix1 = x1 - t - 0.01, iz0 = z0 + t + 0.01, iz1 = z1 - t - 0.01;
    P.peg.quad([ix1, CURB, iz1], [ix0, CURB, iz1], [ix0, h, iz1], [ix1, h, iz1], [0, 0, -1], 0, (ix1 - ix0) / 4, 0, (h - CURB) / 4);
    P.peg.quad([ix0, CURB, iz1], [ix0, CURB, iz0], [ix0, h, iz0], [ix0, h, iz1], [1, 0, 0], 0, (iz1 - iz0) / 4, 0, (h - CURB) / 4);
    P.peg.quad([ix1, CURB, iz0], [ix1, CURB, iz1], [ix1, h, iz1], [ix1, h, iz0], [-1, 0, 0], 0, (iz1 - iz0) / 4, 0, (h - CURB) / 4);
    P.floor.top(ix0, ix1, CURB + 0.02, iz0, iz1, 2.5);
    P.ceil.quad([ix0, h - 0.02, iz0], [ix1, h - 0.02, iz0], [ix1, h - 0.02, iz1], [ix0, h - 0.02, iz1], [0, -1, 0], 0, (ix1 - ix0) / 3, 0, (iz1 - iz0) / 3);
    // counter with a glass top, display rack and a shutter frame around the door
    const cz0 = z1 - 4.4, cz1 = z1 - 3.6;
    this.gb.props.box(x0 + 2.2, x1 - 2.2, CURB, CURB + 1.0, cz0, cz1, [0.32, 0.2, 0.12]);
    const glass = new THREE.Mesh(new THREE.BoxGeometry(x1 - x0 - 4.4, 0.06, 0.8), this.storeMat.glass); glass.position.set(gx, CURB + 1.03, (cz0 + cz1) / 2); this.root.add(glass);
    this.boxCollider(x0 + 2.2, x1 - 2.2, cz0, cz1, 0, CURB + 1.05);
    this.gb.metal.box(x0 + 1.0, x1 - 1.0, CURB, CURB + 0.08, z1 - 1.0, z1 - 0.6, [1, 1, 1]);
    this.gb.metal.box(gx - dw / 2 - 0.15, gx - dw / 2, CURB, dh, z0 - 0.08, z0 + t + 0.08, [1, 1, 1]); this.gb.metal.box(gx + dw / 2, gx + dw / 2 + 0.15, CURB, dh, z0 - 0.08, z0 + t + 0.08, [1, 1, 1]);
    for (const dx of [-1.9, 1.9]) { const m = new THREE.Matrix4().makeTranslation(gx + dx, CURB + 0.5, z0 - 1.3); this.gb.props.geo(new THREE.CylinderGeometry(0.14, 0.16, 1.0, 10), m, [0.95, 0.75, 0.1]); this.circleCollider(gx + dx, z0 - 1.3, 0.18, 0, CURB + 1); }
    this.props.sign('BLAST BARN', gx, h + 1.25, z0 - 0.35, Math.PI, 11, 2.3, { bg: '#7a0f0f', fg: '#ffd60a', border: '#ffd60a' });
    this.props.sign('GUNS · AMMO · ARMOR', gx, dh + 0.55, z0 - 0.25, Math.PI, 4.6, 0.7, { bg: '#111', fg: '#ff5a5f', size: 60 });
    this.buildings.push({ x0, z0, x1, z1, h: 5.2, style: 'store' });
    (this.specials.stores || (this.specials.stores = [])).push({ x: gx, z: z0 - 2, door: [gx, z0], x0: ix0, x1: ix1, z0: iz0, z1: iz1, roofY: h, counter: [gx, cz0 - 0.9], clerk: [gx, cz1 + 1.0], light: [gx, h - 0.7, (z0 + z1) / 2] });
    const L = LOT; return [[cx - L, cz - L, x0 - 1, cz + L], [x1 + 1, cz - L, cx + L, cz + L], [x0 - 1, z1 + 1, x1 + 1, cz + L]];
  }
  interiorAt(x, z) { if (x > ROOM_X) return this.roomAt(x, z); for (const s of [...(this.specials.stores || []), ...(this.specials.markets || []), ...(this.specials.gas || [])]) if (x > s.x0 - 0.2 && x < s.x1 + 0.2 && z > s.z0 - 0.4 && z < s.z1 + 0.2) return s; return null; }
  inDealer(x, z) { const d = this.specials.dealer; return !!d && x > d.x0 && x < d.x1 && z > d.z0 - 0.3 && z < d.z1; }

  placeCivic(b, rects, kind) {
    const { cx, cz } = b; const x0 = cx - LOT, x1 = cx + LOT, z0 = cz - LOT + 12, z1 = cz + 8; const h = kind === 'police' ? 16 : 26;
    const style = kind === 'police' ? 'office' : 'stucco'; const F = this.facade[style];
    const tint = kind === 'police' ? hexCol(0xc8d2e0) : hexCol(0xffffff);
    F.gb.sides(x0, x1, CURB, CURB + h, z0, z1, F.tw, F.th, tint);
    this.gb.roof.top(x0, x1, CURB + h, z0, z1, 4, [0.75, 0.75, 0.75]);
    this.gb.props.box(x0 - 0.2, x1 + 0.2, CURB + h, CURB + h + 0.8, z0 - 0.2, z0 + 0.3, [0.6, 0.6, 0.62]);
    this.boxCollider(x0 - 0.2, x1 + 0.2, z0 - 0.2, z1 + 0.2, 0, CURB + h);
    this.buildings.push({ x0, z0, x1, z1, h, style });
    // forecourt with a canopy
    this.gb.metal.box(cx - 8, cx + 8, CURB + 4.2, CURB + 4.6, z0 - 6, z0, [1, 1, 1]);
    for (const dx of [-7.5, 7.5]) { const m = new THREE.Matrix4().makeTranslation(cx + dx, CURB + 2.1, z0 - 5.6); this.gb.metal.geo(new THREE.CylinderGeometry(0.15, 0.15, 4.2, 8), m, [1, 1, 1]); this.circleCollider(cx + dx, z0 - 5.6, 0.2, 0, 4.4); }
    if (kind === 'police') this.props.sign('POLICE', cx, CURB + 6.4, z0 - 0.35, Math.PI, 12, 2.6, { bg: '#0d2c6b', fg: '#ffffff', border: '#ffffff' });
    else this.props.sign('HOSPITAL', cx, CURB + 6.4, z0 - 0.35, Math.PI, 14, 2.6, { bg: '#ffffff', fg: '#c1121f', border: '#c1121f', icon: 'cross' });
    this.specials[kind] = { x: cx, z: z0 - 4, yaw: Math.PI, road: [cx, cz - SLAB - 6] };
    if (kind === 'police') { // glass front doors with the front desk behind them, and cruiser bays in the forecourt
      this.ensureStoreMats();
      const dm = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 2.8), this.storeMat.dark); dm.position.set(cx, CURB + 1.4, z0 - 0.03); dm.rotation.y = Math.PI; this.root.add(dm);
      this.gb.metal.box(cx - 1.75, cx - 1.6, CURB, CURB + 2.95, z0 - 0.15, z0, [1, 1, 1]); this.gb.metal.box(cx + 1.6, cx + 1.75, CURB, CURB + 2.95, z0 - 0.15, z0, [1, 1, 1]); this.gb.metal.box(cx - 1.75, cx + 1.75, CURB + 2.8, CURB + 2.95, z0 - 0.15, z0, [1, 1, 1]); this.gb.metal.box(cx - 0.03, cx + 0.03, CURB, CURB + 2.8, z0 - 0.1, z0, [1, 1, 1]);
      this.props.sign('FRONT DESK · JOIN LAPD', cx, CURB + 3.45, z0 - 0.3, Math.PI, 4.8, 0.55, { bg: '#0d2c6b', fg: '#ffffff', size: 56 });
      const bays = [cx + 12.5, cx + 17.5, cx + 22.5, cx - 12.5, cx - 17.5, cx - 22.5].map((x) => ({ x, z: z0 - 5.2, yaw: Math.PI }));
      for (const bb of bays) for (const e of [-1.6, 1.6]) this.gb.props.box(bb.x + e - 0.06, bb.x + e + 0.06, CURB + 0.006, CURB + 0.012, bb.z - 2.8, bb.z + 2.8, [0.95, 0.95, 0.95]);
      const displays = [{ type: 'police', x: bays[1].x, z: bays[1].z, yaw: Math.PI }, { type: 'policeSUV', x: bays[2].x, z: bays[2].z, yaw: Math.PI }, { type: 'police', x: bays[4].x, z: bays[4].z, yaw: Math.PI }];
      for (const d of displays) { const ty = CAR_TYPES[d.type]; this.boxCollider(d.x - ty.W / 2, d.x + ty.W / 2, d.z - ty.L / 2, d.z + ty.L / 2, 0, CURB + ty.H, true); }
      Object.assign(this.specials.police, { desk: [cx, z0 - 1.3], unitBay: bays[0], unitBays: [bays[0], bays[3], bays[5]], displays });
    }
    if (kind === 'hospital') { // emergency entrance with the EMS desk, ambulance bays, and a helipad round the back
      this.ensureStoreMats();
      const dm = new THREE.Mesh(new THREE.PlaneGeometry(4.2, 2.8), this.storeMat.dark); dm.position.set(cx, CURB + 1.4, z0 - 0.03); dm.rotation.y = Math.PI; this.root.add(dm);
      this.gb.metal.box(cx - 2.25, cx - 2.1, CURB, CURB + 2.95, z0 - 0.15, z0, [1, 1, 1]); this.gb.metal.box(cx + 2.1, cx + 2.25, CURB, CURB + 2.95, z0 - 0.15, z0, [1, 1, 1]); this.gb.metal.box(cx - 2.25, cx + 2.25, CURB + 2.8, CURB + 2.95, z0 - 0.15, z0, [1, 1, 1]);
      this.props.sign('EMERGENCY · JOIN EMS', cx, CURB + 3.45, z0 - 0.3, Math.PI, 5.2, 0.55, { bg: '#c1121f', fg: '#ffffff', size: 56 });
      const bays = [cx + 12.5, cx + 17.5, cx + 22.5, cx - 12.5, cx - 17.5, cx - 22.5].map((x) => ({ x, z: z0 - 5.2, yaw: Math.PI }));
      for (const bb of bays) for (const e of [-1.6, 1.6]) this.gb.props.box(bb.x + e - 0.06, bb.x + e + 0.06, CURB + 0.006, CURB + 0.012, bb.z - 2.8, bb.z + 2.8, [0.95, 0.85, 0.2]);
      const displays = [{ type: 'ambulance', x: bays[2].x, z: bays[2].z, yaw: Math.PI }, { type: 'ambulance', x: bays[4].x, z: bays[4].z, yaw: Math.PI }];
      for (const d of displays) { const ty = CAR_TYPES.van; this.boxCollider(d.x - ty.W / 2, d.x + ty.W / 2, d.z - ty.L / 2, d.z + ty.L / 2, 0, CURB + ty.H, true); }
      const pad = { x: cx + 19, z: cz + 19.5, yaw: 0 }; this.helipad(pad.x, CURB, pad.z, 7); this.pads = this.pads || {}; this.pads.hospital = pad;
      Object.assign(this.specials.hospital, { desk: [cx, z0 - 1.3], er: [cx, z0 - 7], unitBay: bays[0], unitBays: [bays[0], bays[3], bays[1]], displays, pad });
      return [[x0, z1 + 1, cx + 8, cz + LOT]];
    }
    return [[x0, z1 + 1, x1, cz + LOT]];
  }

  buildPark(b, R) {
    const { cx, cz } = b; const L = LOT;
    // fountain or pond in the middle
    const m = new THREE.Matrix4().makeTranslation(cx, CURB + 0.35, cz);
    this.gb.props.geo(new THREE.CylinderGeometry(5.2, 5.6, 0.7, 28, 1, true), m, [0.78, 0.76, 0.72]);
    m.makeTranslation(cx, CURB + 0.72, cz); this.gb.props.geo(new THREE.TorusGeometry(5.4, 0.25, 6, 32).rotateX(Math.PI / 2), m, [0.82, 0.8, 0.76]);
    m.makeTranslation(cx, CURB + 1.4, cz); this.gb.props.geo(new THREE.CylinderGeometry(0.4, 0.8, 2.2, 10), m, [0.8, 0.78, 0.74]);
    m.makeTranslation(cx, CURB + 2.6, cz); this.gb.props.geo(new THREE.CylinderGeometry(1.5, 0.5, 0.4, 16), m, [0.8, 0.78, 0.74]);
    this.props.water(cx, CURB + 0.55, cz, 5.1);
    this.circleCollider(cx, cz, 5.7, 0, 0.9);
    if (b.mega) this.addRamp(cx + 14, cz + SLAB - 13, 0, 7, 13, 2.4, CURB, 'mega'); // mega jump across the road south into the parking lot
    if (b.ramp) this.addRamp(cx - 16, cz - 10, Math.PI / 2, 5, 9, 1.4, CURB + 0.004);
    // trees avoiding paths, fountain and ramp run-ups
    let n = 0;
    for (let k = 0; k < 120 && n < 34; k++) {
      const x = cx + R.range(-L + 2, L - 2), z = cz + R.range(-L + 2, L - 2);
      if (Math.abs(x - cx) < 4.5 || Math.abs(z - cz) < 4.5 || Math.hypot(x - cx, z - cz) < 9 || this.nearRamp(x, z)) continue;
      this.props.tree(x, z, CURB, R.range(0.8, 1.35), 'leaf'); n++;
    }
    for (const [dx, dz, yaw] of [[3.5, 12, Math.PI / 2], [-3.5, -12, -Math.PI / 2], [12, -3.5, Math.PI], [-12, 3.5, 0], [3.5, -20, Math.PI / 2], [-3.5, 20, -Math.PI / 2]]) this.props.add('bench', cx + dx, cz + dz, yaw, CURB);
    for (let k = 0; k < 4; k++) this.props.add('trash', cx + (k % 2 ? 3.2 : -3.2), cz + (k < 2 ? 7 : -7), 0, CURB);
  }

  buildPlaza(b, R) {
    const { cx, cz } = b;
    const m = new THREE.Matrix4();
    // stepped circular monument
    for (let k = 0; k < 3; k++) { m.makeTranslation(cx, CURB + 0.2 + k * 0.4, cz); this.gb.props.geo(new THREE.CylinderGeometry(9 - k * 2.5, 9.2 - k * 2.5, 0.4, 32), m, [0.85, 0.82, 0.76]); }
    m.makeTranslation(cx, CURB + 7, cz); this.gb.props.geo(new THREE.CylinderGeometry(0.7, 1.2, 12, 8), m, [0.7, 0.68, 0.64]);
    m.makeTranslation(cx, CURB + 13.4, cz); this.gb.props.geo(new THREE.OctahedronGeometry(1.6, 0), m, [0.95, 0.78, 0.3]);
    this.circleCollider(cx, cz, 9.2, 0, 1.4);
    this.addRamp(cx - 20, cz + 20, Math.PI, 6, 10, 1.7, CURB);
    for (let k = 0; k < 16; k++) { const a = (k / 16) * Math.PI * 2; if (this.nearRamp(cx + Math.cos(a) * 22, cz + Math.sin(a) * 22)) continue; this.props.tree(cx + Math.cos(a) * 22, cz + Math.sin(a) * 22, CURB, R.range(0.9, 1.2), 'leaf'); }
    for (let k = 0; k < 8; k++) { const a = (k / 8) * Math.PI * 2 + 0.2; this.props.add('bench', cx + Math.cos(a) * 14, cz + Math.sin(a) * 14, -a + Math.PI / 2, CURB); }
    for (let k = 0; k < 6; k++) { const a = (k / 6) * Math.PI * 2 + 0.5; this.props.lamp(cx + Math.cos(a) * 17, cz + Math.sin(a) * 17, CURB); }
  }

  buildStuntYard(b, R) {
    const { cx, cz } = b;
    this.addRamp(cx - 24, cz + 18, Math.PI, 8, 17, 3.6, CURB + 0.003, 'big'); // big ramp heading north (-z)
    this.addRamp(cx + 16, cz + 22, Math.PI, 6, 10, 1.6, CURB + 0.003);
    this.addRamp(cx + 16, cz - 6, 0, 6, 10, 1.6, CURB + 0.003); // facing pair
    this.addRamp(cx - 4, cz - 22, Math.PI / 2, 7, 12, 2.2, CURB + 0.003);
    for (let k = 0; k < 20; k++) this.props.add('cone', cx + R.range(-26, 26), cz + R.range(-26, 26), R.range(0, 6), CURB);
    // shipping container wall to smash past
    const cols = [0xc0392b, 0x2471a3, 0x229954, 0xd68910];
    for (let k = 0; k < 3; k++) this.container(cx + 24, cz - 22 + k * 3.0, 0, cols[k % 4], R);
    this.props.sign('STUNT YARD', cx, CURB + 3.5, cz + SLAB - 0.8, 0, 14, 3, { bg: '#111', fg: '#ffcc00', border: '#ffcc00' });
  }

  buildParkingLot(b, R) {
    const { cx, cz } = b; const L = LOT;
    for (let row = -1; row <= 1; row += 2) for (let k = -8; k <= 8; k++) {
      const x = cx + k * 3.2, z = cz + row * 9; const g = new THREE.Matrix4().makeTranslation(x - 1.6, CURB + 0.01, z);
      this.gb.props.geo(new THREE.BoxGeometry(0.12, 0.01, 5.2), g, [0.9, 0.9, 0.9]);
      if (Math.abs(k) < 8) this.parkingSlots.push({ x, z, yaw: row > 0 ? Math.PI : 0, lot: true });
    }
    void L; void R;
  }

  container(x, z, yaw, col, R) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(6, 2.6, 2.45), new THREE.MeshStandardMaterial({ map: TX.corrugated('#' + new THREE.Color(col).getHexString()), roughness: 0.6, metalness: 0.4 }));
    m.position.set(x, CURB + 1.3, z); m.rotation.y = yaw; m.castShadow = m.receiveShadow = true; this.root.add(m);
    const hw = yaw ? 1.25 : 3, hd = yaw ? 3 : 1.25; this.boxCollider(x - hw, x + hw, z - hd, z + hd, 0, CURB + 2.6);
    void R;
  }

  nearRamp(x, z) {
    for (const r of this.ramps) { if (r.tag === 'stairs') continue; const dx = x - r.x, dz = z - r.z; const lx = dx * r.c - dz * r.s, lz = dx * r.s + dz * r.c; if (Math.abs(lx) < r.w / 2 + 3 && lz > -24 && lz < r.l + 8) return true; }
    return false;
  }
  addRamp(x, z, yaw, w, l, h, base, tag) {
    // ramp rises along local +z; (x,z) is the low edge centre
    const c = Math.cos(yaw), s = Math.sin(yaw);
    const n = new THREE.Vector3(0, l, -h).normalize(); const nx = n.x * c + n.z * s, nz = -n.x * s + n.z * c;
    const cxw = x + s * (l / 2), czw = z + c * (l / 2);
    const r = { x, z, yaw, w, l, h, base, c, s, nx, ny: n.y, nz, rad2: (l + w) * (l + w), tag, top: [x + s * l, z + c * l] };
    this.ramps.push(r); if (tag === 'stairs') return r; // (the station stairs draw their own steps)
    // geometry: wedge
    const g = new THREE.BufferGeometry(); const hw = w / 2;
    const v = [[-hw, 0, 0], [hw, 0, 0], [hw, h, l], [-hw, h, l], [-hw, 0, l], [hw, 0, l]];
    const pos = [], uv = [];
    const tri = (a, b2, c2, ua, ub, uc) => { pos.push(...v[a], ...v[b2], ...v[c2]); uv.push(...ua, ...ub, ...uc); };
    const L = Math.hypot(l, h) / 4;
    tri(0, 3, 2, [0, 0], [0, L], [w / 4, L]); tri(0, 2, 1, [0, 0], [w / 4, L], [w / 4, 0]); // slope
    tri(4, 3, 0, [0, 0], [0, 1], [1, 0]); tri(1, 2, 5, [0, 0], [0, 1], [1, 0]); // sides
    tri(5, 2, 3, [0, 0], [1, 0], [1, 1]); tri(5, 3, 4, [0, 0], [1, 1], [0, 1]); // back
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.computeVertexNormals();
    g.addGroup(0, 6, 0); g.addGroup(6, 12, 1);
    const mesh = new THREE.Mesh(g, [this.mat.chevron, this.mat.metal]);
    mesh.position.set(x, base, z); mesh.rotation.y = yaw; mesh.castShadow = mesh.receiveShadow = true; this.root.add(mesh);
    void cxw; void czw; return r;
  }

  // ---------- intersections ----------
  buildIntersections() {
    for (let l = 0; l <= NB; l++) for (let k = 0; k <= NB; k++) {
      if (!this.hasLight(k, l)) continue;
      const [nx, nz] = this.nodePos(k, l); const big = this.isDiagNode(k, l);
      for (const [ak, al] of this.neighbors(k, l)) {
        const [ax, az] = this.nodePos(ak, al); let dx = nx - ax, dz = nz - az; const L = Math.hypot(dx, dz); dx /= L; dz /= L; const rx = -dz, rz = dx;
        const dg = ak !== k && al !== l; const half = (dg ? DH : RW / 2) + 1.2;
        // corner of the junction on the right of the approach; at the big avenue junctions slide back until it's on a sidewalk
        let t = big ? this.stopDist(k, l, dg) - 1.5 : 11.2, px = 0, pz = 0;
        for (let tries = 0; tries < 16; tries++) { px = nx - dx * t + rx * half; pz = nz - dz * t + rz * half; if (this.onSlab(px, pz) && !this.insideBuilding(px, pz, 0.6)) break; t += 1; }
        this.props.trafficLight(px, pz, dx, dz, rx, rz, k, l, this.axisOf([ak, al], [k, l])); // (knockable: registers its own collider)
      }
    }
  }

  buildStreetFurniture(R) {
    const edge = RW / 2 + 0.7;
    for (let l = 0; l <= NB; l++) for (let k = 0; k < NB; k++) for (const axis of ['x', 'z']) {
      if (axis === 'x' ? !this.edgeOK(k, l, k + 1, l) : !this.edgeOK(l, k, l, k + 1)) continue;
      const [ax, az] = axis === 'x' ? this.nodePos(k, l) : this.nodePos(l, k);
      const dx = axis === 'x' ? 1 : 0, dz = axis === 'x' ? 0 : 1;
      for (const side of [-1, 1]) {
        const ox = -dz * side, oz = dx * side; // lateral unit (side)
        const blk = this.blockAt(ax + dx * P / 2 + ox * (RW / 2 + 5), az + dz * P / 2 + oz * (RW / 2 + 5));
        const outer = !blk; // outer side of perimeter roads: the promenade handles it
        const leafy = blk && (['residential', 'suburb', 'hills', 'midtown', 'beach', 'beach2', 'studio'].includes(blk.district) || blk.kind === 'park'); const palms = blk && ['hills', 'beach', 'beach2', 'studio'].includes(blk.district);
        for (let s = 24; s < P - 20; s += 30) {
          const x = ax + dx * (s + (side > 0 ? 6 : 0)) + ox * edge, z = az + dz * (s + (side > 0 ? 6 : 0)) + oz * edge;
          if (this.onSlab(x, z) && !this.insideBuilding(x, z, 0.5)) this.props.streetlight(x, z, Math.atan2(-ox, -oz), CURB);
        }
        if (outer) continue;
        if (leafy) for (let s = 16; s < P - 14; s += 15) { const x = ax + dx * (s + 7) + ox * (RW / 2 + 1.4), z = az + dz * (s + 7) + oz * (RW / 2 + 1.4); if (R.chance(0.75) && !this.nearRamp(x, z) && this.onSlab(x, z) && !this.insideBuilding(x, z, 0.8)) this.props.tree(x, z, CURB, palms ? R.range(1.0, 1.3) : R.range(0.75, 1.05), palms ? 'palm' : 'leaf'); }
        // misc props near block corners
        if (blk && blk.kind !== 'park') {
          const put = (kind, s, lat, yaw) => { const x = ax + dx * s + ox * lat, z = az + dz * s + oz * lat; if (this.onSlab(x, z) && !this.insideBuilding(x, z, 0.6)) this.props.add(kind, x, z, yaw, CURB); };
          if (R.chance(0.7)) put('hydrant', blk.diag ? 30 : 18, RW / 2 + 0.9, 0);
          if (R.chance(0.5)) put('mailbox', P - 22, RW / 2 + 0.9, Math.atan2(ox, oz));
          if (R.chance(0.6)) put('trash', P / 2 + 4, RW / 2 + 0.9, 0);
          if (blk.district !== 'harbor' && R.chance(0.35)) put('bench', P / 2 - 6, RW / 2 + 4.2, Math.atan2(ox, oz) + Math.PI);
        }
        // parking slots on the right-hand strip for traffic heading +axis when side=+1 ... both strips used
        for (let s = 24; s < P - 24; s += 6.5) {
          if (R.chance(0.45)) continue;
          const x = ax + dx * s + ox * CITY.PARK, z = az + dz * s + oz * CITY.PARK;
          // cars park facing the direction of the adjacent lane's traffic
          const travel = side > 0 ? 1 : -1; const yaw = Math.atan2(dx * travel, dz * travel);
          this.parkingSlots.push({ x, z, yaw });
        }
      }
    }
  }

  // lamps and trees down both sides of each avenue
  buildAvenueFurniture(R) {
    for (const D of this.diags) for (let i = 0; i + 1 < D.nodes.length; i++) {
      const [ax, az] = this.nodePos(...D.nodes[i]), [bx, bz] = this.nodePos(...D.nodes[i + 1]); const L = Math.hypot(bx - ax, bz - az); const dx = (bx - ax) / L, dz = (bz - az) / L;
      const blk = this.blockAt((ax + bx) / 2 + 20 * dz, (az + bz) / 2 - 20 * dx); const leafy = blk && blk.district !== 'harbor';
      for (const side of [-1, 1]) {
        const ox = -dz * side, oz = dx * side;
        for (let s = 32 + (side > 0 ? 13 : 0); s < L - 30; s += 26) { const x = ax + dx * s + ox * (DH + 0.8), z = az + dz * s + oz * (DH + 0.8); if (this.onSlab(x, z) && !this.insideBuilding(x, z, 0.5)) this.props.streetlight(x, z, Math.atan2(-ox, -oz), CURB); }
        if (leafy) for (let s = 38; s < L - 34; s += 13) { const x = ax + dx * s + ox * (DH + 1.7), z = az + dz * s + oz * (DH + 1.7); if (R.chance(0.7) && this.onSlab(x, z) && !this.insideBuilding(x, z, 1)) this.props.tree(x, z, CURB, R.range(0.75, 1.0), 'leaf'); }
      }
    }
  }
  crane(x, z, R, yaw = 0) {
    const col = [0.85, 0.55, 0.1]; const m = new THREE.Matrix4(), r = new THREE.Matrix4().makeRotationY(yaw); const c = Math.cos(yaw), s = Math.sin(yaw);
    const at = (lx, ly, lz, g, colr) => { m.makeTranslation(x + lx * c + lz * s, ly, z - lx * s + lz * c); m.multiply(r); this.gb.props.geo(g, m, colr); };
    for (const [dx, dz] of [[-5, -4], [5, -4], [-5, 4], [5, 4]]) { at(dx, CURB + 14, dz, new THREE.BoxGeometry(0.9, 28, 0.9), col); this.circleCollider(x + dx * c + dz * s, z - dx * s + dz * c, 0.6, 0, 28); }
    at(0, CURB + 28.5, -6, new THREE.BoxGeometry(12, 2, 40), col); at(0, CURB + 31, -2, new THREE.BoxGeometry(5, 4, 5), [0.9, 0.9, 0.88]); at(0, CURB + 24, -20, new THREE.BoxGeometry(3, 1, 3), [0.2, 0.2, 0.2]);
    void R;
  }

  finishMeshes() {
    const add = (gb, mat, cast = true, recv = true) => { if (gb.empty) return null; for (const g of gb.buildTiles()) { const m = new THREE.Mesh(g, mat); m.castShadow = cast; m.receiveShadow = recv; this.root.add(m); } return true; };
    add(this.gb.road, this.mat.asphalt, false, true);
    add(this.gb.planks, this.mat.planks, false, true);
    if (this.gb.track) add(this.gb.track, this.mat.track, false, true);
    add(this.gb.wall, this.mat.seawall, false, true);
    if (this.marketGB) { for (let k = 0; k < 3; k++) add(this.marketGB.shelf[k], this.marketMats.shelf[k], false, true); add(this.marketGB.fridge, this.marketMats.fridge, false, false); }
    for (const s of this.styles) add(this.facade[s].gb, this.facade[s].mat);
    for (const sh of this.shops) add(sh.gb, sh.mat);
    add(this.gb.top, this.mat.sidewalk, false, true);
    add(this.gb.curb, this.mat.curb, false, true);
    add(this.gb.grass, this.mat.grass, false, true);
    add(this.gb.roof, this.mat.roof, false, true);
    add(this.gb.props, this.mat.props, true, true);
    add(this.gb.metal, this.mat.metal, true, true);
    if (this.storeGB) { add(this.storeGB.peg, this.storeMat.peg, false, true); add(this.storeGB.floor, this.storeMat.floor, false, true); add(this.storeGB.ceil, this.storeMat.ceil, false, false); add(this.storeGB.show, this.storeMat.showFloor, false, true); add(this.storeGB.plaster, this.storeMat.plaster, false, true); }
    const asp = this.mat.asphalt.clone(); asp.map = this.asphaltTex.map.clone(); asp.map.repeat.set(1, 1); asp.normalMap = this.asphaltTex.normalMap.clone(); asp.normalMap.repeat.set(1, 1); asp.roughnessMap = null; asp.roughness = 0.88; asp.color.setScalar(0.9); surfaceShader(asp, 'asphalt', this.noiseTex);
    asp.map.needsUpdate = true; asp.normalMap.needsUpdate = true;
    asp.polygonOffset = true; asp.polygonOffsetFactor = -1; asp.polygonOffsetUnits = -1;
    add(this.gb.asphalt, asp, false, true);
    // mountains on the horizon
    const mm = new THREE.MeshStandardMaterial({ color: 0x5b6f63, roughness: 1, flatShading: true });
    const R = rng(77); const mg = [];
    for (let k = 0; k < 26; k++) {
      const a = (k / 26) * Math.PI * 2 + R.range(-0.1, 0.1), d = R.range(1900, 2700), h = R.range(120, 420), r = R.range(250, 520);
      const g = new THREE.ConeGeometry(r, h, 7, 2); const p = g.attributes.position; for (let i = 0; i < p.count; i++) if (p.getY(i) > -h / 2 + 1) { p.setX(i, p.getX(i) * R.range(0.8, 1.2)); p.setZ(i, p.getZ(i) * R.range(0.8, 1.2)); }
      g.translate(Math.cos(a) * d, h / 2 - 20, Math.sin(a) * d); mg.push(g.toNonIndexed());
    }
    { const g = mergeGeometries(mg); g.computeVertexNormals(); this.root.add(new THREE.Mesh(g, mm)); } // (one draw call for the whole horizon)
  }

  setNight(n) {
    this.night = n;
    for (const m of this.facadeMats) m.emissiveIntensity = n * 1.35;
    if (this.ferris) this.ferris.mat.emissiveIntensity = n * 1.6;
    if (this.signMat) this.signMat.emissiveIntensity = n * 0.35;
    if (this.roomMats) this.roomMats.window.color.setRGB(0.62 - n * 0.55, 0.82 - n * 0.7, 1.0 - n * 0.75);
    this.props.setNight(n);
  }
  update(dt) {
    this.time += dt;
    if (this.ferris) { const F = this.ferris, w = F.wheel; w.rotation.z += dt * 0.06; const m = this._fm || (this._fm = new THREE.Matrix4());
      for (let k = 0; k < 12; k++) { const a = (k / 12) * Math.PI * 2 + w.rotation.z; m.makeTranslation(F.hub[0] + Math.cos(a) * F.R0, F.hub[1] + Math.sin(a) * F.R0 - 0.9, F.hub[2]); F.gond.setMatrixAt(k, m); } F.gond.instanceMatrix.needsUpdate = true; }
  }
}

export { GB };
Object.assign(World.prototype, LostAngels, GasWorld, MachineWorld);
World.prototype.GBClass = GB;
void RoundedBoxGeometry; void mergeGeometries; void SW;
