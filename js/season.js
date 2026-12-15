// Big Steal Car — the holidays (Dec 1 – Jan 15, or forced on/off in Settings).
//   * snow lies on everything that faces up: roofs, ledges, sidewalks, grass, trees; the streets get patchy slush
//   * parked cars wear a cap of snow (it blows off once you drive away in one)
//   * now and then it snows for a few minutes (flakes, whiter and closer fog)
//   * a big decorated tree in MacArthy Park
//   * presents turn up in the street, a bit rarely: walk or drive into one. 60% $15,000, 30% it blows up, 10% $20,000
//   * sheets of black ice on some roads: tyres barely grip, and on foot you slide
import * as THREE from 'three';
import { LANDMARKS } from './config.js';

const SNOW = { value: 0 }; // shared by every patched material: 0 = no snow anywhere, 1 = the season's snow cover
const PATCHED = new WeakSet();
const NOISE = `
float snH( vec2 p ) { return fract( sin( dot( p, vec2( 127.1, 311.7 ) ) ) * 43758.5453 ); }
float snN( vec2 p ) { vec2 i = floor( p ), f = fract( p ); f = f * f * ( 3.0 - 2.0 * f );
  return mix( mix( snH( i ), snH( i + vec2( 1.0, 0.0 ) ), f.x ), mix( snH( i + vec2( 0.0, 1.0 ) ), snH( i + vec2( 1.0, 1.0 ) ), f.x ), f.y ); }`;

export function seasonDue(settings, now = new Date()) {
  const s = settings.season || 'auto'; if (s === 'on') return true; if (s === 'off') return false;
  const m = now.getMonth(), d = now.getDate(); return m === 11 || (m === 0 && d <= 15);
}

// snow on the up-facing parts of a lit material (cover < 1: patchy, for the streets)
function patchSnow(mat, cover) {
  if (PATCHED.has(mat) || mat.userData.noSnow || mat.transparent) return;
  if (!(mat.isMeshStandardMaterial || mat.isMeshLambertMaterial || mat.isMeshPhongMaterial)) return;
  PATCHED.add(mat);
  const prev = mat.onBeforeCompile, prevKey = mat.customProgramCacheKey.bind(mat), uCover = { value: cover };
  mat.onBeforeCompile = function (sh, r) {
    if (prev) prev.call(this, sh, r);
    sh.uniforms.uSnow = SNOW; sh.uniforms.uSnowCover = uCover;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vSnN; varying vec3 vSnW;')
      .replace('#include <defaultnormal_vertex>', '#include <defaultnormal_vertex>\n vSnN = normalize( ( vec4( transformedNormal, 0.0 ) * viewMatrix ).xyz );')
      .replace('#include <project_vertex>', `#include <project_vertex>
        #ifdef USE_INSTANCING
          vSnW = ( modelMatrix * instanceMatrix * vec4( transformed, 1.0 ) ).xyz;
        #else
          vSnW = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;
        #endif`);
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uSnow; uniform float uSnowCover; varying vec3 vSnN; varying vec3 vSnW;' + NOISE)
      .replace('#include <alphahash_fragment>', `#include <alphahash_fragment>
        float snowK = 0.0;
        float up = uSnow > 0.0 ? smoothstep( 0.42, 0.78, vSnN.y ) : 0.0;
        if ( up > 0.0 ) { // (walls, most of what's on screen in a city, skip the noise entirely)
          float n = snN( vSnW.xz * 0.19 ) * 0.62 + snN( vSnW.xz * 1.37 ) * 0.38;
          float cov = uSnowCover > 0.99 ? smoothstep( 0.12, 0.3, n + 0.1 ) : smoothstep( 1.0 - uSnowCover, 1.06 - uSnowCover, n ) * 0.9;
          snowK = clamp( uSnow * up * cov, 0.0, 1.0 );
          diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.84, 0.87, 0.92 ) * ( 0.95 + n * 0.08 ), snowK );
        }`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n roughnessFactor = mix( roughnessFactor, 0.82, snowK );')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\n metalnessFactor = mix( metalnessFactor, 0.0, snowK );')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n totalEmissiveRadiance *= 1.0 - snowK;');
  };
  mat.customProgramCacheKey = () => prevKey() + '|snow';
  mat.needsUpdate = true;
}

// a canvas blob for an ice sheet: bright glassy middle, ragged see-through edges
function iceTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 256; const x = c.getContext('2d');
  const g = x.createRadialGradient(128, 128, 20, 128, 128, 128); g.addColorStop(0, 'rgba(225,240,255,0.92)'); g.addColorStop(0.62, 'rgba(205,228,248,0.78)'); g.addColorStop(1, 'rgba(200,225,245,0)');
  x.fillStyle = g; x.fillRect(0, 0, 256, 256);
  x.globalCompositeOperation = 'destination-out'; for (let i = 0; i < 70; i++) { const a = Math.random() * Math.PI * 2, r = 84 + Math.random() * 44; x.beginPath(); x.arc(128 + Math.cos(a) * r, 128 + Math.sin(a) * r, 6 + Math.random() * 20, 0, Math.PI * 2); x.fillStyle = 'rgba(0,0,0,0.85)'; x.fill(); }
  x.globalCompositeOperation = 'source-over'; x.strokeStyle = 'rgba(255,255,255,0.45)'; x.lineWidth = 1;
  for (let i = 0; i < 26; i++) { x.beginPath(); let px = 50 + Math.random() * 156, py = 50 + Math.random() * 156; x.moveTo(px, py); for (let k = 0; k < 4; k++) { px += (Math.random() - 0.5) * 50; py += (Math.random() - 0.5) * 50; x.lineTo(px, py); } x.stroke(); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

export class Season {
  constructor(game) {
    this.g = game; this.on = false; this.built = false;
    this.snowing = 0; this.snowTarget = 0; this.wxT = 150; this.presents = []; this.presentT = 25; this.capCars = new Set(); this.ice = []; this.iceGrid = new Map();
    this.apply();
  }
  // switch everything on or off to match the date / the setting
  apply() {
    const want = seasonDue(this.g.settings); if (want && !this.built) this.build();
    this.on = want; SNOW.value = want ? 1 : 0; document.body.classList.toggle('xmas', want);
    if (!this.built) return;
    this.treeGroup.visible = want; this.treeCol.y1 = want ? 15 : -5; this.treeCol.y0 = want ? 0 : -6;
    this.iceMesh.visible = want; this.flakes.visible = want && this.snowing > 0.01;
    for (const p of this.presents) p.mesh.visible = want;
    for (const car of this.capCars) if (car.snowCap) car.snowCap.visible = want;
    if (!want) { this.fogK = 0; }
  }
  build() {
    this.built = true; const g = this.g, W = g.world;
    for (const root of [W.root, g.props.root]) root.traverse((o) => { if (!o.material) return; for (const m of Array.isArray(o.material) ? o.material : [o.material]) patchSnow(m, m.userData.surface === 'asphalt' ? 0.5 : 1); });
    this.buildTree(); this.buildFlakes(); this.buildIce();
  }

  // ======================= the tree in MacArthy Park =======================
  buildTree() {
    const g = this.g, W = g.world; let park = null; const want = Object.entries(LANDMARKS.parks).find(([, n]) => n === 'MacArthy Park');
    for (const b of W.blocks) if (b.kind === 'park' && want && b.i + ',' + b.j === want[0]) park = b;
    if (!park) park = W.blocks.find((b) => b.kind === 'park');
    const x = park.cx, z = park.cz + 25, y0 = 0.15; this.treePos = [x, z]; this.treeName = park.districtName;
    const grp = new THREE.Group(); grp.position.set(x, y0, z); g.scene.add(grp); this.treeGroup = grp;
    const needles = new THREE.MeshStandardMaterial({ color: 0x123f22, roughness: 0.85, flatShading: true }), bark = new THREE.MeshStandardMaterial({ color: 0x4a2f1c, roughness: 0.9 });
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.6, 2.4, 10), bark); trunk.position.y = 1.2; grp.add(trunk);
    const tiers = [[4.6, 4.2, 2.2], [3.9, 3.8, 4.6], [3.2, 3.4, 6.9], [2.5, 3.0, 9.0], [1.8, 2.6, 10.9], [1.1, 2.2, 12.6]];
    for (const [r, h, yb] of tiers) { const c = new THREE.Mesh(new THREE.ConeGeometry(r, h, 14, 1), needles); c.position.y = yb + h / 2; c.castShadow = true; grp.add(c); }
    patchSnow(needles, 0.5); // (patches of snow settled on the boughs)
    // star
    const sh = new THREE.Shape(); for (let k = 0; k < 10; k++) { const a = Math.PI / 2 + k * Math.PI / 5, rr = k % 2 ? 0.42 : 1.0; k ? sh.lineTo(Math.cos(a) * rr, Math.sin(a) * rr) : sh.moveTo(Math.cos(a) * rr, Math.sin(a) * rr); }
    const star = new THREE.Mesh(new THREE.ExtrudeGeometry(sh, { depth: 0.25, bevelEnabled: false }).translate(0, 0, -0.125), new THREE.MeshStandardMaterial({ color: 0xffd23f, emissive: 0xffc21a, emissiveIntensity: 2.2, metalness: 0.4, roughness: 0.3 }));
    star.position.y = 15.4; grp.add(star); this.star = star;
    // baubles and a spiral of lights (instanced, twinkling)
    const ball = new THREE.SphereGeometry(1, 10, 8); const cols = [0xd62828, 0xffd23f, 0x2a6fdb, 0xf2f2f2, 0xc1121f, 0x9b5de5];
    const baubles = new THREE.InstancedMesh(ball, new THREE.MeshStandardMaterial({ roughness: 0.22, metalness: 0.55 }), 70);
    const lights = new THREE.InstancedMesh(ball, new THREE.MeshBasicMaterial({ color: 0xffffff }), 150);
    const m4 = new THREE.Matrix4(), col = new THREE.Color(); const onCone = (t, a, out = 0.12) => { // t: 0 bottom .. 1 top of the foliage
      const yy = 2.2 + t * 12.4; let r = 0; for (const [rr, h, yb] of tiers) if (yy >= yb && yy <= yb + h) r = Math.max(r, rr * (1 - (yy - yb) / h)); return [Math.cos(a) * (r + out), yy, Math.sin(a) * (r + out)]; };
    for (let k = 0; k < 70; k++) { const [bx, by, bz] = onCone(Math.random() * 0.92, Math.random() * Math.PI * 2, 0.05); const s = 0.22 + Math.random() * 0.12; m4.makeScale(s, s, s).setPosition(bx, by, bz); baubles.setMatrixAt(k, m4); baubles.setColorAt(k, col.setHex(cols[k % cols.length])); }
    this.lightCols = []; for (let k = 0; k < 150; k++) { const t = k / 150; const [lx, ly, lz] = onCone(t * 0.95, t * Math.PI * 2 * 7, 0.08); m4.makeScale(0.09, 0.09, 0.09).setPosition(lx, ly, lz); lights.setMatrixAt(k, m4); const c = [0xfff3b0, 0xff4d4d, 0x7cc6ff, 0x9dff8a][k % 4]; this.lightCols.push(c); lights.setColorAt(k, col.setHex(c)); }
    grp.add(baubles, lights); this.lights = lights; this.twT = 0;
    // presents under it
    const wrap = [0xd62828, 0x2a9d4b, 0x2a6fdb, 0xffd23f, 0x9b5de5, 0xf2f2f2], ribbon = new THREE.MeshStandardMaterial({ color: 0xffd23f, emissive: 0x8a6a00, emissiveIntensity: 0.3, roughness: 0.4 });
    for (let k = 0; k < 9; k++) {
      const a = k / 9 * Math.PI * 2 + 0.3, r = 2.6 + (k % 2) * 1.2, s = 0.55 + (k % 3) * 0.2;
      const box = new THREE.Mesh(new THREE.BoxGeometry(s, s * 0.8, s), new THREE.MeshStandardMaterial({ color: wrap[k % wrap.length], roughness: 0.55 })); box.position.set(Math.cos(a) * r, s * 0.4, Math.sin(a) * r); box.rotation.y = a * 2; grp.add(box);
      const rb1 = new THREE.Mesh(new THREE.BoxGeometry(s * 1.02, s * 0.82, s * 0.16), ribbon), rb2 = new THREE.Mesh(new THREE.BoxGeometry(s * 0.16, s * 0.82, s * 1.02), ribbon); box.add(rb1, rb2);
    }
    // a ring of fence so nobody parks in it, and something solid to bump into
    const post = new THREE.MeshStandardMaterial({ color: 0x2b2b2b, roughness: 0.6, metalness: 0.4 });
    for (let k = 0; k < 20; k++) { const a = k / 20 * Math.PI * 2; const p = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.8, 6), post); p.position.set(Math.cos(a) * 5.4, 0.4, Math.sin(a) * 5.4); grp.add(p); }
    const rail = new THREE.Mesh(new THREE.TorusGeometry(5.4, 0.04, 4, 48).rotateX(Math.PI / 2), post); rail.position.y = 0.75; grp.add(rail);
    this.treeCol = W.circleCollider(x, z, 4.4, 0, 15); this.treeCol.noTop = true;
    grp.traverse((o) => { o.layers.enable(2); });
  }

  // ======================= falling snow =======================
  buildFlakes() {
    const g = this.g, N = { low: 2200, medium: 3500, high: 5000, ultra: 7000 }[g.settings.quality] || 4000; this.box = new THREE.Vector3(90, 42, 90);
    const pos = new Float32Array(N * 3), seed = new Float32Array(N);
    for (let i = 0; i < N; i++) { pos[i * 3] = Math.random() * this.box.x; pos[i * 3 + 1] = Math.random() * this.box.y; pos[i * 3 + 2] = Math.random() * this.box.z; seed[i] = Math.random(); }
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
    this.flakeU = { uTime: { value: 0 }, uCam: { value: new THREE.Vector3() }, uBox: { value: this.box }, uAmt: { value: 0 }, uPx: { value: 1 } };
    const mat = new THREE.ShaderMaterial({
      uniforms: this.flakeU, transparent: true, depthWrite: false, fog: false,
      vertexShader: `uniform float uTime; uniform vec3 uCam; uniform vec3 uBox; uniform float uAmt; uniform float uPx; attribute float aSeed; varying float vA;
        void main() {
          vec3 p = position; float t = uTime;
          p.y -= t * ( 1.1 + aSeed * 0.9 );
          p.x += t * 0.7 + sin( t * 0.8 + aSeed * 40.0 ) * 0.7; p.z += t * 0.25 + cos( t * 0.6 + aSeed * 23.0 ) * 0.7;
          p = mod( p - uCam + uBox * 0.5, uBox ) + uCam - uBox * 0.5;
          vec4 mv = modelViewMatrix * vec4( p, 1.0 ); gl_Position = projectionMatrix * mv;
          float on = step( aSeed, uAmt ); vA = on * smoothstep( 1.0, 4.0, -mv.z ) * ( 1.0 - smoothstep( 30.0, 45.0, -mv.z ) );
          gl_PointSize = on * uPx * ( 0.55 + aSeed * 0.7 ) * 26.0 / max( 1.0, -mv.z );
        }`,
      fragmentShader: `varying float vA; void main() { vec2 q = gl_PointCoord - 0.5; float d = dot( q, q ); if ( d > 0.25 ) discard; gl_FragColor = vec4( 0.96, 0.97, 1.0, vA * ( 1.0 - d * 3.2 ) * 0.9 ); }`,
    });
    this.flakes = new THREE.Points(geo, mat); this.flakes.frustumCulled = false; this.flakes.renderOrder = 5; this.flakes.visible = false; g.scene.add(this.flakes);
  }

  // ======================= black ice =======================
  buildIce() {
    const g = this.g, W = g.world; let seed = 1234567; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const geo = new THREE.BufferGeometry(); const pos = [], uv = [], idx = [];
    const tried = new Set();
    for (let tries = 0; tries < 600 && this.ice.length < 34; tries++) {
      const b = W.blocks[Math.floor(rnd() * W.blocks.length)]; if (!b) continue;
      const [k, l] = W.nearestNode(b.cx - 44, b.cz - 44); if (!W.nodeOK(k, l)) continue; const nb = W.neighbors(k, l); if (!nb.length) continue;
      const [k2, l2] = nb[Math.floor(rnd() * nb.length)]; const key = Math.min(k, k2) + ',' + Math.min(l, l2) + ',' + (k === k2 ? 'v' : 'h'); if (tried.has(key)) continue; tried.add(key);
      const [ax, az] = W.nodePos(k, l), [bx, bz] = W.nodePos(k2, l2); const dx = bx - ax, dz = bz - az, L = Math.hypot(dx, dz); if (L < 60) continue;
      const ux = dx / L, uz = dz / L, nx = uz, nz = -ux; const t = 0.3 + rnd() * 0.4, side = rnd() < 0.5 ? -1 : 1, off = side * (1 + rnd() * 4.5);
      const cx = ax + dx * t + nx * off, cz = az + dz * t + nz * off; if (W.ground(cx, cz) > 0.05 || W.insideBuilding(cx, cz, 1)) continue;
      const len = 8 + rnd() * 12, wid = 4 + rnd() * 4.5; const y = W.ground(cx, cz) + 0.018;
      const p = { x: cx, z: cz, ux, uz, a: len / 2, b: wid / 2 }; this.ice.push(p);
      const i0 = pos.length / 3; for (const [s, q] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { pos.push(cx + ux * s * len / 2 + nx * q * wid / 2, y, cz + uz * s * len / 2 + nz * q * wid / 2); uv.push((s + 1) / 2, (q + 1) / 2); }
      idx.push(i0, i0 + 1, i0 + 2, i0, i0 + 2, i0 + 3); // (counter-clockwise from above: faces up)
      const r = Math.max(len, wid) / 2; for (let gx = Math.floor((cx - r) / 32); gx <= Math.floor((cx + r) / 32); gx++) for (let gz = Math.floor((cz - r) / 32); gz <= Math.floor((cz + r) / 32); gz++) { const kk = gx + ',' + gz; if (!this.iceGrid.has(kk)) this.iceGrid.set(kk, []); this.iceGrid.get(kk).push(p); }
    }
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); geo.setIndex(idx); geo.computeVertexNormals();
    const mat = new THREE.MeshStandardMaterial({ map: iceTexture(), transparent: true, roughness: 0.06, metalness: 0.1, envMapIntensity: 1.6, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, side: THREE.DoubleSide });
    mat.userData.noSnow = true; this.iceMesh = new THREE.Mesh(geo, mat); this.iceMesh.renderOrder = 1; this.iceMesh.receiveShadow = true; g.scene.add(this.iceMesh);
  }
  // is (x, z) on a sheet of ice?
  iceAt(x, z) {
    if (!this.on) return false; const list = this.iceGrid.get(Math.floor(x / 32) + ',' + Math.floor(z / 32)); if (!list) return false;
    for (const p of list) { const dx = x - p.x, dz = z - p.z; const u = (dx * p.ux + dz * p.uz) / p.a, v = (dx * p.uz - dz * p.ux) / p.b; if (u * u + v * v < 0.8) return true; }
    return false;
  }

  // ======================= snow on parked cars =======================
  // a second skin made of the car's own up-facing triangles, lifted a few cm: it follows dents, and blows off when you drive
  capGeo(car) {
    const cache = this.caps || (this.caps = new Map()); if (cache.has(car.typeKey)) return cache.get(car.typeKey);
    const out = [], v = new THREE.Vector3(), a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3();
    car.model.model.traverse((o) => {
      if (!o.isMesh || !o.geometry || !o.geometry.attributes.position || o.geometry.index) return; if (o.userData.noSoft) return;
      const ms = Array.isArray(o.material) ? o.material : [o.material]; if (ms.some((m) => m.transparent || m.isMeshBasicMaterial)) return;
      const p = o.geometry.attributes.position.array, ox = o.position.x, oy = o.position.y, oz = o.position.z;
      for (let i = 0; i < p.length; i += 9) {
        a.set(p[i] + ox, p[i + 1] + oy, p[i + 2] + oz); b.set(p[i + 3] + ox, p[i + 4] + oy, p[i + 5] + oz); c.set(p[i + 6] + ox, p[i + 7] + oy, p[i + 8] + oz);
        n.subVectors(b, a).cross(v.subVectors(c, a)); const l = n.length(); if (l < 1e-7) continue; n.multiplyScalar(1 / l); if (n.y < 0.62) continue;
        const lift = 0.035 + (1 - n.y) * 0.03; for (const q of [a, b, c]) out.push(q.x, q.y + lift, q.z);
      }
    });
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(out, 3)); geo.computeVertexNormals(); cache.set(car.typeKey, geo); return geo;
  }
  capMat() {
    if (this._capMat) return this._capMat;
    const m = new THREE.MeshStandardMaterial({ color: 0xe9eef5, roughness: 0.88, metalness: 0 });
    m.onBeforeCompile = (sh) => {
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vCp;').replace('#include <begin_vertex>', '#include <begin_vertex>\n vCp = position;');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vCp;' + NOISE)
        .replace('#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>\n float sn = snN( vCp.xz * 3.1 ) * 0.6 + snN( vCp.zx * 9.0 + 3.0 ) * 0.4; if ( sn < 0.3 ) discard;');
    };
    m.customProgramCacheKey = () => 'snowcap'; return (this._capMat = m);
  }
  dressCar(car) {
    if (!this.on || car.snowCap || car.isHeli || car.type.fly) return;
    const geo = this.capGeo(car); if (!geo.attributes.position.count) return;
    const cap = new THREE.Mesh(geo, this.capMat()); cap.castShadow = false; cap.receiveShadow = true; car.model.model.add(cap); car.snowCap = cap; this.capCars.add(car);
  }
  updateCaps(dt) {
    const g = this.g;
    for (const car of g.cars) { if (car._snowSeen) continue; car._snowSeen = true; if (car.role === 'parked' && !car.personal && Math.random() < 0.85) this.dressCar(car); }
    for (const car of this.capCars) {
      const cap = car.snowCap; if (!cap || !g.cars.includes(car)) { this.capCars.delete(car); continue; }
      if (cap.userData.going) { // blowing off: shrinks and puffs away
        cap.userData.k -= dt * 1.6; cap.scale.y = Math.max(0.02, cap.userData.k); if (Math.random() < 0.4) g.effects.debris(car.pos.clone().addScaledVector(car.up, car.ey), 2, 0xffffff, car.up, 2.5);
        if (cap.userData.k <= 0) { cap.visible = false; cap.parent && cap.parent.remove(cap); car.snowCap = null; this.capCars.delete(car); }
      } else if (car.speed > 11) { cap.userData.t = (cap.userData.t || 0) + dt; if (cap.userData.t > 1.2) { cap.userData.going = true; cap.userData.k = 1; } }
    }
  }

  // ======================= presents =======================
  presentMesh() {
    const wrap = [0xd62828, 0x2a9d4b, 0x2a6fdb, 0x9b5de5, 0xff7b00][Math.floor(Math.random() * 5)];
    const grp = new THREE.Group(); const box = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.6, 0.75), new THREE.MeshStandardMaterial({ color: wrap, roughness: 0.5, emissive: wrap, emissiveIntensity: 0.12 })); box.position.y = 0.3; grp.add(box);
    const rib = this._rib || (this._rib = new THREE.MeshStandardMaterial({ color: 0xffd23f, emissive: 0xffb400, emissiveIntensity: 0.55, roughness: 0.35, metalness: 0.3 }));
    const r1 = new THREE.Mesh(new THREE.BoxGeometry(0.77, 0.62, 0.13), rib), r2 = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.62, 0.77), rib); r1.position.y = r2.position.y = 0.3; grp.add(r1, r2);
    for (const s of [-1, 1]) { const bow = new THREE.Mesh(new THREE.TorusGeometry(0.13, 0.04, 6, 12), rib); bow.position.set(s * 0.12, 0.66, 0); bow.rotation.set(0, Math.PI / 2, s * 0.6); grp.add(bow); }
    return grp;
  }
  spawnPresent() {
    const g = this.g, W = g.world, P = g.playerCar ? g.playerCar.pos : g.player.char.pos;
    for (let tries = 0; tries < 20; tries++) {
      const [k0, l0] = W.nearestNode(P.x, P.z); const k = k0 + Math.floor(Math.random() * 5) - 2, l = l0 + Math.floor(Math.random() * 5) - 2; if (!W.nodeOK(k, l)) continue;
      const nb = W.neighbors(k, l); if (!nb.length) continue; const [k2, l2] = nb[Math.floor(Math.random() * nb.length)];
      const [ax, az] = W.nodePos(k, l), [bx, bz] = W.nodePos(k2, l2); const dx = bx - ax, dz = bz - az, L = Math.hypot(dx, dz) || 1; const nx = dz / L, nz = -dx / L;
      const t = 0.25 + Math.random() * 0.5, s = Math.random() < 0.5 ? -1 : 1, off = s * (Math.random() < 0.6 ? 8.6 : 5.6); // (by the curb, now and then in a lane)
      const x = ax + dx * t + nx * off, z = az + dz * t + nz * off; const d = Math.hypot(x - P.x, z - P.z);
      if (d < 35 || d > 190 || W.blocked(x, z, 0.7) || W.insideBuilding(x, z, 0.5)) continue;
      if (this.presents.some((p) => Math.hypot(p.x - x, p.z - z) < 60)) continue;
      const mesh = this.presentMesh(); const y = W.ground(x, z); mesh.position.set(x, y, z); mesh.rotation.y = Math.random() * 6; g.scene.add(mesh);
      this.presents.push({ x, z, y, mesh, t: 0 }); return true;
    }
    return false;
  }
  openPresent(p) {
    const g = this.g; this.removePresent(p); const r = Math.random(), at = new THREE.Vector3(p.x, p.y + 0.5, p.z);
    g.effects.debris(at, 14, [0xd62828, 0x2a9d4b, 0xffd23f][Math.floor(Math.random() * 3)], new THREE.Vector3(0, 1, 0), 4);
    if (r < 0.3) { g.hud.big('SURPRISE!', 'It was full of fireworks', 'failed', 2.5); g.explosives.explode(at, 'grenade', {}); this.stats.boom++; }
    else { const cash = r < 0.9 ? 15000 : 20000; g.addCash(cash, 'present'); g.audio.chime(true); g.hud.big('MERRY CHRISTMAS', `There was ~g~$${cash.toLocaleString()}~w~ inside`, 'passed', 3); this.stats.cash += cash; }
    this.stats.opened++;
  }
  removePresent(p) { const i = this.presents.indexOf(p); if (i >= 0) this.presents.splice(i, 1); this.g.scene.remove(p.mesh); p.mesh.traverse((o) => { if (o.geometry) o.geometry.dispose(); if (o.material && o.material !== this._rib) o.material.dispose(); }); }
  updatePresents(dt) {
    const g = this.g; if (!this.stats) this.stats = { opened: 0, boom: 0, cash: 0 };
    const car = g.playerCar, P = car ? car.pos : g.player.char.pos; const onFoot = !car && g.player.char.visible;
    if ((this.presentT -= dt) <= 0) { this.presentT = 50 + Math.random() * 60; if (this.presents.length < 3) this.spawnPresent(); }
    for (const p of [...this.presents]) {
      p.t += dt; p.mesh.rotation.y += dt * 0.8; p.mesh.position.y = p.y + Math.sin(p.t * 2.4) * 0.05;
      const d = Math.hypot(p.x - P.x, p.z - P.z);
      if (d > 280) { this.removePresent(p); continue; }
      if (onFoot ? d < 1.25 && Math.abs(P.y - p.y) < 1.8 : car && !car.isHeli && !car.flying && d < Math.max(car.ex, car.ez) + 0.5 && Math.abs(car.pos.y - car.comH - p.y) < 1.5) this.openPresent(p);
    }
  }

  // ======================= weather =======================
  update(dt) {
    const g = this.g; if ((this.dueT = (this.dueT || 0) - dt) <= 0) { this.dueT = 5; if (seasonDue(g.settings) !== this.on) this.apply(); } if (!this.on) return;
    // snow comes and goes: a few minutes of it, then a clear spell
    if ((this.wxT -= dt) <= 0) { if (this.snowTarget > 0) { this.snowTarget = 0; this.wxT = 200 + Math.random() * 260; } else { this.snowTarget = 0.45 + Math.random() * 0.55; this.wxT = 140 + Math.random() * 200; } }
    if (this.first == null) { this.first = true; this.snowTarget = 0.8; this.wxT = 150; } // (it's snowing when you arrive)
    this.snowing += Math.sign(this.snowTarget - this.snowing) * Math.min(Math.abs(this.snowTarget - this.snowing), dt / 12);
    const U = this.flakeU; U.uTime.value += dt; U.uCam.value.copy(g.camera.position); U.uAmt.value = this.snowing; U.uPx.value = g.renderer.getDrawingBufferSize(this._v2 || (this._v2 = new THREE.Vector2())).y / 720;
    this.flakes.visible = this.snowing > 0.01 && !g.indoor;
    // the tree's lights twinkle
    if ((this.twT -= dt) <= 0) { this.twT = 0.35; const c = new THREE.Color(); for (let k = 0; k < 18; k++) { const i = Math.floor(Math.random() * 150); this.lights.setColorAt(i, c.setHex(Math.random() < 0.35 ? 0x222222 : this.lightCols[i])); } this.lights.instanceColor.needsUpdate = true; }
    this.star.rotation.y += dt * 0.6;
    this.updateCaps(dt); this.updatePresents(dt);
    if (!this.greeted && (this.greetT = (this.greetT || 0) + dt) > 6 && g.lockControls <= 0) { this.greeted = true; g.hud.help(`~g~Happy holidays!~w~ There's a Christmas tree in ~y~${this.treeName}~w~, presents turn up in the street, and watch out for ~b~black ice~w~.`, 7); }
  }
  // after the sky has set the fog: snow closes it in
  fog() {
    if (!this.on || this.snowing <= 0.01) return; const f = this.g.env.fog, k = this.snowing;
    f.near *= 1 - k * 0.5; f.far *= 1 - k * 0.42; f.color.lerp(this._fc || (this._fc = new THREE.Color(0xc9d3de)), k * 0.35);
  }
}
