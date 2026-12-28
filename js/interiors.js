// Big Steal Car — interiors. Every door leads somewhere of its own: the room behind it is built when you walk in,
// from a seed made of where the door is (or, for a shop, from the shop's name — so two branches of the same chain
// look alike). Shops are furnished for what they sell, office lobbies get their own reception and company,
// apartments, lofts and houses each get their own layout, colours and clutter. Staff and the odd customer included.
import * as THREE from 'three';
import { CITY } from './config.js';
import { GB, ROOM_X } from './world.js';
import * as TX from './textures.js';
import { rng } from './util.js';
import { Character } from './humans.js';
import { randomLook } from './peds.js';

const CURB = CITY.CURB; const BX = ROOM_X + 1500, BZ = 0;
function hash(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0) % 1000003 + 1; }
const hexc = (n) => [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
const SHOP_KIND = {
  'Taco Town': 'diner', 'Noodle King': 'diner', 'Sushi Go-Go': 'diner', 'Smokehouse Bbq': 'diner', 'K-Bbq House': 'diner',
  'Bean There': 'cafe', 'Donut Worry': 'cafe', 'Bake My Day': 'cafe', 'Ice Dream': 'cafe', 'Juice Box': 'cafe',
  'Zip Phones': 'tech', 'Cloud 9 Games': 'tech', 'Bookworm': 'books', 'Comic Kingdom': 'books', 'Vinyl Vault': 'records', 'Pawn Deals': 'pawn',
  'Dealz 99¢': 'market', 'Corner Pharmacy': 'market', 'Toys 4 All': 'market', 'Fresh Threads': 'clothes', 'Thrift Life': 'clothes', 'Surf Shack': 'surf',
  'Optics & Co': 'optics', 'Flower Power': 'flowers', 'Pet Palace': 'pets', 'Glam Nails': 'salon', 'Sharp Cuts': 'barber', 'Ink & Iron': 'tattoo', 'Gym Rats': 'gym', 'Laundromat': 'laundry',
};
const WALLS = { warm: [[0.93, 0.87, 0.78], [0.88, 0.78, 0.62], [0.82, 0.64, 0.52], [0.96, 0.93, 0.86]], cool: [[0.86, 0.9, 0.93], [0.78, 0.86, 0.84], [0.9, 0.9, 0.92], [0.7, 0.78, 0.86]],
  bold: [[0.85, 0.32, 0.3], [0.2, 0.42, 0.55], [0.32, 0.55, 0.42], [0.96, 0.76, 0.3], [0.38, 0.3, 0.5]], plain: [[0.95, 0.95, 0.93], [0.9, 0.9, 0.88], [0.85, 0.85, 0.84]] };
const COMPANIES = ['NEXUS DYNAMICS', 'BRIGHTPATH', 'OMNICORP', 'VELOCITY LABS', 'HALCYON PARTNERS', 'IRONCLAD LAW', 'PIXELFORGE', 'SUNSET CAPITAL', 'BLUEWAVE MEDIA', 'GRIDLOCK INSURANCE', 'ZENITH HOLDINGS', 'PALM & PINE', 'QUANTUM BAGEL', 'STELLAR SYSTEMS'];

export class Interiors {
  constructor(g) {
    this.g = g; this.cur = null; this.root = new THREE.Group(); g.scene.add(this.root); this.people = [];
    const W = g.world; W.ensureMarketMats && W.ensureMarketMats();
    this.mats = {
      wood: new THREE.MeshStandardMaterial({ map: TX.planks(), roughness: 0.55 }), tile: new THREE.MeshStandardMaterial({ map: TX.tiles(), roughness: 0.3, metalness: 0.05 }),
      carpet: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1 }), concrete: (() => { const c = TX.concrete(2, 150); return new THREE.MeshStandardMaterial({ map: c.map, normalMap: c.normalMap, roughness: 0.75 }); })(),
      wall: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 }), props: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0.08 }),
      metal: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.3, metalness: 0.85 }),
      glow: new THREE.MeshBasicMaterial({ color: 0xfff6e6 }), screen: new THREE.MeshBasicMaterial({ color: 0x6fb7ff }), neon: new THREE.MeshBasicMaterial({ vertexColors: true }),
      glass: new THREE.MeshPhysicalMaterial({ color: 0xbfe6f2, roughness: 0.05, transparent: true, opacity: 0.3 }), water: new THREE.MeshBasicMaterial({ color: 0x3fa9d6, transparent: true, opacity: 0.75 }),
      books: new THREE.MeshStandardMaterial({ map: booksTex(), roughness: 0.8 }), shelf: W.marketMats ? W.marketMats.shelf : [new THREE.MeshStandardMaterial({ color: 0xcccccc })],
    };
  }
  // the room behind this door (built now, or the one we already have)
  roomFor(door) {
    if (door.kind === 'studio' || door.kind === 'mansion') return this.g.world.roomFor(door.kind);
    const key = door.kind === 'shop' ? 'shop:' + door.name : door.kind + ':' + Math.round(door.x) + ',' + Math.round(door.z);
    if (this.cur && this.cur.key === key) return this.cur.room;
    this.clear(); const room = this.build(door, key); this.cur = { key, room }; return room;
  }
  clear() {
    const W = this.g.world;
    if (this.cur) { const r = this.cur.room; const i = W.rooms.indexOf(r); if (i >= 0) W.rooms.splice(i, 1); for (const c of r.cols) W.removeCollider(c); }
    for (const m of [...this.root.children]) { this.root.remove(m); m.geometry && m.geometry.dispose(); if (m.userData.ownMat) m.material.dispose(); }
    for (const c of this.people) c.dispose(); this.people.length = 0; this.cur = null;
  }
  update(dt) {
    const g = this.g; if (!g.indoor || !this.cur || g.indoor.room !== this.cur.room) return; const pc = g.player.char;
    for (const c of this.people) { c.speed = 0; if (c.mannequin) { g.humans.draw(c); continue; } const d = Math.hypot(pc.pos.x - c.pos.x, pc.pos.z - c.pos.z);
      if (c.staff && d < 6) c.faceToward(pc.pos.x - c.pos.x, pc.pos.z - c.pos.z, dt, 5); else c.faceToward(Math.sin(c.homeYaw), Math.cos(c.homeYaw), dt, 2);
      if (c.staff && d < 4 && !c.greeted) { c.greeted = true; c.wave = 1.2; } if (d > 8) c.greeted = false; c.animate(dt); g.humans.draw(c); }
  }
  build(door, key) {
    const g = this.g, W = g.world; const R = rng(hash(key)); const kind = door.kind === 'beach' ? (R() < 0.5 ? 'house' : 'apartment') : door.kind;
    const theme = kind === 'shop' ? SHOP_KIND[door.name] || 'market' : kind;
    const dims = { shop: [10 + R() * 6, 8 + R() * 5, 3.4 + R() * 0.8], office: [16 + R() * 8, 11 + R() * 6, 4 + R() * 1.5], apartment: [9 + R() * 5, 7 + R() * 4, 2.9 + R() * 0.3],
      loft: [13 + R() * 6, 10 + R() * 5, 4.5 + R() * 1.2], house: [11 + R() * 5, 8 + R() * 4, 3 + R() * 0.4] }[kind] || [12, 9, 3.4];
    let [w, d, h] = dims; if (theme === 'gym' || theme === 'laundry') { w = Math.max(w, 13); d = Math.max(d, 10); }
    const x0 = BX - w / 2, x1 = BX + w / 2, z0 = BZ - d / 2, z1 = BZ + d / 2, y0 = CURB, y1 = CURB + h, cx = BX, cz = BZ;
    const G = {}; for (const k of ['wood', 'tile', 'carpet', 'concrete', 'wall', 'props', 'metal', 'glow', 'screen', 'neon', 'glass', 'water', 'books', 'shelf0', 'shelf1', 'shelf2']) G[k] = new GB();
    const cols = []; const col = (a, b, c, e, hh) => cols.push(W.boxCollider(a, b, c, e, 0, y0 + hh));
    const pick = (a) => a[Math.floor(R() * a.length)];
    const wallCol = theme === 'gym' || theme === 'tattoo' || theme === 'records' ? [0.2, 0.2, 0.22] : kind === 'office' ? pick(WALLS.cool) : kind === 'loft' ? [0.72, 0.42, 0.34] : kind === 'shop' ? (R() < 0.5 ? pick(WALLS.bold) : pick(WALLS.plain)) : pick(WALLS.warm);
    const accent = pick([[0.85, 0.2, 0.2], [0.15, 0.45, 0.7], [0.2, 0.6, 0.35], [0.95, 0.7, 0.15], [0.55, 0.25, 0.6], [0.1, 0.1, 0.12]]);
    const floorKind = { gym: 'concrete', laundry: 'tile', diner: R() < 0.5 ? 'tile' : 'wood', cafe: 'wood', office: R() < 0.6 ? 'carpet' : 'tile', apartment: R() < 0.7 ? 'wood' : 'carpet', loft: 'concrete', house: 'wood', market: 'tile', clothes: 'wood', salon: 'tile', barber: 'tile', tattoo: 'concrete' }[theme] || (R() < 0.5 ? 'tile' : 'wood');
    const carpetCol = pick([[0.36, 0.4, 0.46], [0.5, 0.35, 0.3], [0.3, 0.42, 0.36], [0.55, 0.52, 0.48]]);
    if (floorKind === 'carpet') G.carpet.top(x0, x1, y0 + 0.005, z0, z1, 3, carpetCol); else G[floorKind].top(x0, x1, y0 + 0.005, z0, z1, floorKind === 'tile' ? 2.5 : 3);
    // walls (facing in), ceiling, skirting, colliders round the outside
    const wl = G.wall, tw = 3;
    wl.quad([x1, y0, z1], [x0, y0, z1], [x0, y1, z1], [x1, y1, z1], [0, 0, -1], 0, w / tw, 0, h / tw, wallCol);
    wl.quad([x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [0, 0, 1], 0, w / tw, 0, h / tw, wallCol);
    wl.quad([x0, y0, z1], [x0, y0, z0], [x0, y1, z0], [x0, y1, z1], [1, 0, 0], 0, d / tw, 0, h / tw, wallCol);
    wl.quad([x1, y0, z0], [x1, y0, z1], [x1, y1, z1], [x1, y1, z0], [-1, 0, 0], 0, d / tw, 0, h / tw, wallCol);
    wl.quad([x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1], [0, -1, 0], 0, 1, 0, 1, kind === 'loft' ? [0.3, 0.3, 0.32] : [0.96, 0.96, 0.95]);
    for (const [a, b, c, e] of [[x0 - 1, x1 + 1, z0 - 1, z0], [x0 - 1, x1 + 1, z1, z1 + 1], [x0 - 1, x0, z0, z1], [x1, x1 + 1, z0, z1]]) cols.push(W.boxCollider(a, b, c, e, -1, y1 + 2));
    const P = G.props; const box = (a, b, ya, yb, c, e, colr) => P.box(a, b, y0 + ya, y0 + yb, c, e, colr);
    box(x0, x1, 0, 0.1, z1 - 0.03, z1, [0.22, 0.2, 0.18]); box(x0, x1, 0, 0.1, z0, z0 + 0.03, [0.22, 0.2, 0.18]);
    // ceiling lights (strips in shops and offices, a few warm spots at home)
    const home = kind === 'apartment' || kind === 'house';
    if (home) for (let k = 0; k < 2 + (R() * 2 | 0); k++) { const lx = x0 + 2 + R() * (w - 4), lz = z0 + 2 + R() * (d - 4); G.glow.quad([lx - 0.25, y1 - 0.02, lz - 0.25], [lx + 0.25, y1 - 0.02, lz - 0.25], [lx + 0.25, y1 - 0.02, lz + 0.25], [lx - 0.25, y1 - 0.02, lz + 0.25], [0, -1, 0], 0, 1, 0, 1); }
    else for (let lx = x0 + 2.5; lx < x1 - 1; lx += 4) for (let lz = z0 + 2; lz < z1 - 1; lz += 3.6) G.glow.quad([lx - 0.9, y1 - 0.02, lz - 0.18], [lx + 0.9, y1 - 0.02, lz - 0.18], [lx + 0.9, y1 - 0.02, lz + 0.18], [lx - 0.9, y1 - 0.02, lz + 0.18], [0, -1, 0], 0, 1, 0, 1);
    // the way out (south wall) with an EXIT sign
    box(cx - 0.85, cx + 0.85, 0, 2.6, z0, z0 + 0.1, [0.92, 0.92, 0.9]); box(cx - 0.65, cx + 0.65, 0, 2.3, z0 + 0.1, z0 + 0.16, kind === 'shop' ? [0.75, 0.85, 0.9] : [0.38, 0.23, 0.14]);
    G.glow.quad([cx - 0.45, y0 + 2.75, z0 + 0.06], [cx + 0.45, y0 + 2.75, z0 + 0.06], [cx + 0.45, y0 + 3.05, z0 + 0.06], [cx - 0.45, y0 + 3.05, z0 + 0.06], [0, 0, 1], 0, 1, 0, 1);
    const room = { kind, name: door.name, x0, z0, x1, z1, roofY: y1, spawn: [cx, z0 + 1.6, 0], exit: [cx, z0 + 0.9], light: [cx, y1 - 0.6, cz], cols, unique: true };
    const ctx = { R, G, P, box, col, pick, x0, x1, z0, z1, y0, y1, w, d, h, cx, cz, accent, wallCol, door, kind, theme, staff: [], guests: [] };
    this.furnish(ctx);
    // meshes
    const add = (gb, mat) => { if (gb.empty) return; const m = new THREE.Mesh(gb.build(), mat); m.receiveShadow = true; this.root.add(m); };
    for (const k in G) { if (k.startsWith('shelf')) add(G[k], this.mats.shelf[(+k.slice(5)) % this.mats.shelf.length]); else add(G[k], this.mats[k]); }
    for (const s of ctx.signs || []) this.root.add(s);
    // people
    for (const [x, z, yaw, look] of ctx.staff) this.person(x, z, yaw, look, true);
    for (const [x, z, yaw] of ctx.guests) this.person(x, z, yaw, randomLook(!!(g.season && g.season.on)), false);
    W.rooms.push(room); return room;
  }
  person(x, z, yaw, look, staff) {
    const c = new Character(this.g, look, x, z, yaw); if (c.slot == null) { c.dispose(); return; } c.staff = staff && !look.mannequin; c.mannequin = !!look.mannequin; c.homeYaw = yaw; c.keep = true; this.people.push(c); if (c.mannequin) { c.animate(0.016); }
  }
  sign(ctx, text, x, y, z, yaw, w, hgt, bg, fg) {
    const t = TX.label(text, { w: 512, h: 128, bg, fg, size: 70 }); const m = new THREE.Mesh(new THREE.PlaneGeometry(w, hgt), new THREE.MeshBasicMaterial({ map: t }));
    m.position.set(x, y, z); m.rotation.y = yaw; m.userData.ownMat = true; (ctx.signs || (ctx.signs = [])).push(m);
  }
  // ---------------- furniture by theme ----------------
  furnish(c) {
    const { R, G, P, box, col, pick, x0, x1, z0, z1, y0, y1, w, d, cx, cz, accent, theme, kind } = c;
    const zN = z1 - 0.02;
    const table = (x, z, w2, d2, hh, colr) => { box(x - w2 / 2, x + w2 / 2, hh - 0.05, hh, z - d2 / 2, z + d2 / 2, colr); for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) box(x + sx * (w2 / 2 - 0.08) - 0.03, x + sx * (w2 / 2 - 0.08) + 0.03, 0, hh - 0.05, z + sz * (d2 / 2 - 0.08) - 0.03, z + sz * (d2 / 2 - 0.08) + 0.03, [0.2, 0.2, 0.2]); col(x - w2 / 2, x + w2 / 2, z - d2 / 2, z + d2 / 2, hh); };
    const chair = (x, z, colr) => { box(x - 0.22, x + 0.22, 0.42, 0.47, z - 0.22, z + 0.22, colr); box(x - 0.22, x + 0.22, 0.47, 0.9, z + 0.18, z + 0.22, colr); for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) box(x + sx * 0.18 - 0.02, x + sx * 0.18 + 0.02, 0, 0.42, z + sz * 0.18 - 0.02, z + sz * 0.18 + 0.02, [0.15, 0.15, 0.15]); };
    const stool = (x, z, colr) => { box(x - 0.18, x + 0.18, 0.7, 0.76, z - 0.18, z + 0.18, colr); box(x - 0.03, x + 0.03, 0, 0.7, z - 0.03, z + 0.03, [0.6, 0.6, 0.62]); };
    const plant = (x, z) => { const m = new THREE.Matrix4().makeTranslation(x, y0 + 0.25, z); P.geo(new THREE.CylinderGeometry(0.22, 0.18, 0.5, 8), m, [0.55 + R() * 0.2, 0.3, 0.22]); m.makeTranslation(x, y0 + 0.9 + R() * 0.3, z); P.geo(new THREE.IcosahedronGeometry(0.42 + R() * 0.2, 0), m, [0.2, 0.42 + R() * 0.2, 0.22]); col(x - 0.25, x + 0.25, z - 0.25, z + 0.25, 1); };
    const sofa = (x, z, colr, face = 1) => { const L = 2 + R() * 0.8, D = 0.9; box(x - L / 2, x + L / 2, 0.12, 0.48, z - D / 2, z + D / 2, colr); const bz = face > 0 ? z + D / 2 - 0.22 : z - D / 2; box(x - L / 2, x + L / 2, 0.48, 0.92, bz, bz + 0.22, colr); box(x - L / 2, x - L / 2 + 0.2, 0.48, 0.68, z - D / 2, z + D / 2, colr); box(x + L / 2 - 0.2, x + L / 2, 0.48, 0.68, z - D / 2, z + D / 2, colr); col(x - L / 2, x + L / 2, z - D / 2, z + D / 2, 0.9); };
    const screenQ = (x, z, w2, hh, yb, facing, gb = G.screen) => { const z2 = z + facing * 0.03; const a = [x - w2 / 2, y0 + yb, z2], b = [x + w2 / 2, y0 + yb, z2], cc = [x + w2 / 2, y0 + yb + hh, z2], dd = [x - w2 / 2, y0 + yb + hh, z2]; if (facing > 0) gb.quad(a, b, cc, dd, [0, 0, 1], 0, 1, 0, 1); else gb.quad(b, a, dd, cc, [0, 0, -1], 0, 1, 0, 1); };
    const winN = (x, w2, hh, yb) => screenQ(x, zN, w2, hh, yb, -1, G.glass);
    const counter = (ax, bx, az, bz, hh = 1.0, colr = accent) => { box(ax, bx, 0, hh, az, bz, colr); box(ax - 0.03, bx + 0.03, hh, hh + 0.05, az - 0.03, bz + 0.03, [0.86, 0.86, 0.84]); col(ax, bx, az, bz, hh + 0.05); };
    const shelfRun = (ax, bx, z, face, hh = 1.8, k = 0) => { // a wall of goods facing +z (face 1) or -z (-1)
      box(ax, bx, 0, hh, face > 0 ? z - 0.5 : z, face > 0 ? z : z + 0.5, [0.85, 0.85, 0.86]); const zz = face > 0 ? z + 0.01 : z - 0.01;
      const a = [ax, y0 + 0.1, zz], b = [bx, y0 + 0.1, zz], cc = [bx, y0 + hh - 0.1, zz], dd = [ax, y0 + hh - 0.1, zz]; const gb = G['shelf' + (k % 3)];
      if (face > 0) gb.quad(a, b, cc, dd, [0, 0, 1], 0, (bx - ax) / 2.5, 0, 1); else gb.quad(b, a, dd, cc, [0, 0, -1], 0, (bx - ax) / 2.5, 0, 1); col(ax, bx, face > 0 ? z - 0.5 : z, face > 0 ? z : z + 0.5, hh);
    };
    const island = (x, z, L, k) => { box(x - 0.45, x + 0.45, 0, 0.1, z - L / 2, z + L / 2, [0.3, 0.3, 0.32]); for (const s of [-1, 1]) { const xx = x + s * 0.46; const a = [xx, y0 + 0.1, z - L / 2], b = [xx, y0 + 0.1, z + L / 2], cc = [xx, y0 + 1.5, z + L / 2], dd = [xx, y0 + 1.5, z - L / 2]; const gb = G['shelf' + ((k + (s > 0 ? 1 : 0)) % 3)]; if (s > 0) gb.quad(a, b, cc, dd, [1, 0, 0], 0, L / 2.5, 0, 1); else gb.quad(b, a, dd, cc, [-1, 0, 0], 0, L / 2.5, 0, 1); } box(x - 0.45, x + 0.45, 1.5, 1.55, z - L / 2, z + L / 2, [0.85, 0.85, 0.85]); col(x - 0.46, x + 0.46, z - L / 2, z + L / 2, 1.55); };
    const clerkAt = (x, z, yaw = Math.PI, shirt = null) => { const L = randomLook(); if (shirt) { L.shirt = shirt; L.sleeve = shirt; L.coat = null; } c.staff.push([x, z, yaw, L]); };
    const guest = (x, z, yaw) => { if (R() < 0.75) c.guests.push([x, z, yaw]); };
    const nameSign = () => { if (c.door && c.kind === 'shop') this.sign(c, c.door.name.toUpperCase(), cx, y1 - 0.55, zN - 0.02, Math.PI, Math.min(w - 2, 1 + c.door.name.length * 0.42), 0.6, '#' + new THREE.Color(...accent).getHexString(), '#ffffff'); };
    const shirt = new THREE.Color(...accent).getHex();
    switch (theme) {
      case 'diner': { // order counter at the back with menu boards, tables (or booths) out front
        counter(x0 + 1.2, x1 - 1.2, zN - 2.2, zN - 1.5, 1.05); clerkAt(cx + (R() - 0.5) * 2, zN - 0.9, Math.PI, shirt);
        for (let k = 0; k < 3; k++) screenQ(x0 + 2 + k * (w - 4) / 2, zN, 1.6, 0.8, 2.0, -1);
        box(x0 + 1.2, x1 - 1.2, 1.1, 1.2, zN - 0.5, zN, [0.75, 0.75, 0.77]); // kitchen pass behind
        const booths = R() < 0.5; const tc = pick([[0.55, 0.38, 0.25], [0.85, 0.85, 0.82], [0.2, 0.2, 0.22]]);
        for (let tx = x0 + 1.8; tx < x1 - 1.5; tx += 2.6) for (let tz = z0 + 2.4; tz < zN - 3.4; tz += 2.4) {
          if (Math.abs(tx - cx) < 1.3 && tz < z0 + 3.2) continue; table(tx, tz, 1.0, 0.8, 0.76, tc);
          if (booths) { box(tx - 0.6, tx + 0.6, 0.15, 0.46, tz - 1.0, tz - 0.5, accent); box(tx - 0.6, tx + 0.6, 0.46, 1.0, tz - 1.0, tz - 0.86, accent); box(tx - 0.6, tx + 0.6, 0.15, 0.46, tz + 0.5, tz + 1.0, accent); box(tx - 0.6, tx + 0.6, 0.46, 1.0, tz + 0.86, tz + 1.0, accent); }
          else { chair(tx, tz - 0.65, accent); chair(tx, tz + 0.65, accent); }
          if (R() < 0.35) guest(tx + 0.1, tz - 0.6, 0);
        }
        nameSign(); break;
      }
      case 'cafe': { // glass display case and coffee machine, a few small round-ish tables, stools at the window
        counter(cx - 2.5, cx + 2.5, zN - 2.6, zN - 1.9, 1.0, [0.45, 0.3, 0.2]); box(cx - 2.4, cx - 0.2, 1.05, 1.45, zN - 2.55, zN - 1.95, [0.9, 0.85, 0.7]);
        const gq = (ax, bx) => G.glass.box(ax, bx, y0 + 1.05, y0 + 1.5, zN - 2.6, zN - 1.9, [1, 1, 1]); gq(cx - 2.45, cx - 0.15);
        box(cx + 0.8, cx + 1.6, 1.05, 1.6, zN - 2.5, zN - 2.0, [0.15, 0.15, 0.16]); clerkAt(cx, zN - 1.2, Math.PI, shirt);
        for (let k = 0; k < 3; k++) screenQ(cx - 2 + k * 2, zN, 1.5, 0.7, 2.0, -1);
        const n = 3 + (R() * 3 | 0); for (let k = 0; k < n; k++) { const tx = x0 + 1.5 + R() * (w - 3), tz = z0 + 2 + R() * (d - 6); table(tx, tz, 0.7, 0.7, 0.74, [0.92, 0.9, 0.85]); chair(tx - 0.6, tz, accent); chair(tx + 0.6, tz, accent); if (R() < 0.3) guest(tx - 0.5, tz, Math.PI / 2); }
        for (let k = 0; k < 4; k++) stool(x0 + 1.2 + k * 1.1, z0 + 0.9, accent); box(x0 + 0.6, x0 + 5.2, 0.98, 1.03, z0 + 0.15, z0 + 0.55, [0.55, 0.4, 0.28]);
        plant(x1 - 0.7, z0 + 0.8); nameSign(); break;
      }
      case 'market': case 'tech': case 'books': case 'records': case 'pawn': case 'clothes': case 'surf': case 'optics': case 'flowers': case 'pets': {
        // till by the door, goods round the walls and in the middle
        counter(x1 - 3.6, x1 - 0.6, z0 + 1.4, z0 + 2.1); clerkAt(x1 - 2.1, z0 + 2.8, Math.PI, shirt); box(x1 - 3.2, x1 - 2.7, 1.05, 1.35, z0 + 1.5, z0 + 1.9, [0.12, 0.12, 0.14]);
        if (theme === 'books' || theme === 'records') {
          const shelfH = theme === 'books' ? 2.2 : 1.2;
          G.books.quad([x1 - 0.5, y0 + 0.1, zN - 0.5], [x0 + 0.5, y0 + 0.1, zN - 0.5], [x0 + 0.5, y0 + shelfH, zN - 0.5], [x1 - 0.5, y0 + shelfH, zN - 0.5], [0, 0, -1], 0, (w - 1) / 1.6, 0, shelfH / 1.6); box(x0 + 0.4, x1 - 0.4, 0, shelfH + 0.05, zN - 0.48, zN, [0.4, 0.28, 0.18]); col(x0 + 0.4, x1 - 0.4, zN - 0.5, zN, shelfH);
          for (let k = 0; k < 2 + (R() * 2 | 0); k++) { const ix = x0 + 2 + k * 2.6; if (ix > x1 - 4) break; const L = d - 6; box(ix - 0.5, ix + 0.5, 0, theme === 'records' ? 0.9 : 1.6, cz - L / 2, cz + L / 2, [0.4, 0.28, 0.18]);
            for (const s of [-1, 1]) { const xx = ix + s * 0.51; const yh = theme === 'records' ? 0.85 : 1.55; const a = [xx, y0 + 0.1, cz - L / 2], b = [xx, y0 + 0.1, cz + L / 2], cc = [xx, y0 + yh, cz + L / 2], dd = [xx, y0 + yh, cz - L / 2]; if (s > 0) G.books.quad(a, b, cc, dd, [1, 0, 0], 0, L / 1.6, 0, yh / 1.6); else G.books.quad(b, a, dd, cc, [-1, 0, 0], 0, L / 1.6, 0, yh / 1.6); }
            col(ix - 0.5, ix + 0.5, cz - L / 2, cz + L / 2, 1.6); if (R() < 0.5) guest(ix + 0.9, cz + (R() - 0.5) * 2, -Math.PI / 2); }
          if (theme === 'records') for (let k = 0; k < 6; k++) { const px = x0 + 1 + k * 1.2; if (px > x1 - 1) break; P.box(px - 0.4, px + 0.4, y0 + 2.0, y0 + 2.8, zN - 0.04, zN, [R(), R() * 0.5, R()]); } // album covers on the wall
        } else if (theme === 'tech' || theme === 'optics' || theme === 'pawn') {
          // display tables with things on them, a lit wall of products
          for (let k = 0; k < 3; k++) { const tx = x0 + 2.4 + k * (w - 5.5) / 2, tz = cz + 0.5; table(tx, tz, 1.8, 1.0, 0.9, [0.95, 0.95, 0.95]); for (let q = 0; q < 4; q++) { const px = tx - 0.6 + q * 0.4; G.screen.quad([px - 0.12, y0 + 0.91, tz - 0.2], [px + 0.12, y0 + 0.91, tz - 0.2], [px + 0.12, y0 + 0.91, tz + 0.2], [px - 0.12, y0 + 0.91, tz + 0.2], [0, 1, 0], 0, 1, 0, 1); } if (R() < 0.5) guest(tx, tz - 1.0, 0); }
          for (let k = 0; k < Math.floor((w - 2) / 1.4); k++) { const px = x0 + 1.2 + k * 1.4; box(px - 0.6, px + 0.6, 0.9, 2.4, zN - 0.35, zN, [0.92, 0.92, 0.94]); if (theme !== 'optics') screenQ(px, zN - 0.36, 0.9, 0.5, 1.5, -1); else { box(px - 0.4, px + 0.4, 1.4, 1.44, zN - 0.5, zN - 0.35, [0.1, 0.1, 0.1]); box(px - 0.4, px + 0.4, 1.9, 1.94, zN - 0.5, zN - 0.35, [0.1, 0.1, 0.1]); } }
          if (theme === 'pawn') { counter(x0 + 0.8, x0 + 1.5, z0 + 3, zN - 1.5, 1.0, [0.3, 0.3, 0.32]); G.glass.box(x0 + 0.8, x0 + 1.5, y0 + 1.05, y0 + 1.4, z0 + 3, zN - 1.5, [1, 1, 1]); P.box(x0 + 0.05, x0 + 0.15, y0 + 1.4, y0 + 2.8, cz - 1.5, cz + 1.5, [0.75, 0.55, 0.2]); } // guitars and gold on the wall
          if (theme === 'optics') { G.glass.quad([x0 + 0.05, y0 + 0.4, cz + 1], [x0 + 0.05, y0 + 0.4, cz - 1], [x0 + 0.05, y0 + 2.2, cz - 1], [x0 + 0.05, y0 + 2.2, cz + 1], [1, 0, 0], 0, 1, 0, 1); chair(cx, zN - 2, [0.3, 0.3, 0.35]); }
        } else if (theme === 'clothes' || theme === 'surf') {
          // clothes rails and a few mannequins (or surfboards on the walls)
          for (let k = 0; k < 3; k++) { const rx = x0 + 2.2 + k * (w - 5) / 2; P.box(rx - 1.2, rx + 1.2, y0 + 1.55, y0 + 1.6, cz - 0.02, cz + 0.02, [0.7, 0.7, 0.72]); for (const s of [-1.2, 1.2]) P.box(rx + s - 0.02, rx + s + 0.02, y0, y0 + 1.6, cz - 0.02, cz + 0.02, [0.7, 0.7, 0.72]);
            for (let q = 0; q < 10; q++) { const px = rx - 1.1 + q * 0.24; P.box(px - 0.08, px + 0.08, y0 + 0.7, y0 + 1.5, cz - 0.25, cz + 0.25, [R(), R(), R()]); } col(rx - 1.2, rx + 1.2, cz - 0.3, cz + 0.3, 1.6); if (R() < 0.5) guest(rx, cz - 1, 0); }
          if (theme === 'surf') for (let k = 0; k < Math.floor(w / 1.2); k++) { const px = x0 + 0.8 + k * 1.2; P.box(px - 0.28, px + 0.28, y0 + 0.3, y0 + 2.7, zN - 0.1, zN - 0.02, [R() * 0.5 + 0.5, R() * 0.6 + 0.3, R()]); }
          else for (let k = 0; k < 3; k++) { const mx = x0 + 1.5 + k * 1.2, mz = zN - 1.0; c.staff.push([mx, mz, Math.PI, { skin: 0xe8e4dc, hair: 0xe8e4dc, hairStyle: 'bald', shirt: (R() * 0xffffff) | 0, pants: (R() * 0xffffff) | 0, shoes: 0xe8e4dc, mannequin: true }]); }
        } else if (theme === 'flowers' || theme === 'pets') {
          for (let k = 0; k < Math.floor((w - 2) / 1.3); k++) for (const z of [cz - 1.5, cz + 1.5]) { const px = x0 + 1.4 + k * 1.3; if (px > x1 - 4) break;
            if (theme === 'flowers') { const m = new THREE.Matrix4().makeTranslation(px, y0 + 0.3, z); P.geo(new THREE.CylinderGeometry(0.25, 0.2, 0.6, 8), m, [0.3, 0.3, 0.35]); for (let q = 0; q < 5; q++) { m.makeTranslation(px + (R() - 0.5) * 0.35, y0 + 0.75 + R() * 0.3, z + (R() - 0.5) * 0.35); P.geo(new THREE.IcosahedronGeometry(0.1, 0), m, pick([[0.9, 0.2, 0.3], [1, 0.8, 0.2], [0.95, 0.5, 0.7], [0.6, 0.3, 0.8], [1, 1, 1]])); } col(px - 0.3, px + 0.3, z - 0.3, z + 0.3, 1); }
            else { box(px - 0.5, px + 0.5, 0, 0.8, z - 0.35, z + 0.35, [0.4, 0.4, 0.42]); G.water.box(px - 0.45, px + 0.45, y0 + 0.82, y0 + 1.4, z - 0.3, z + 0.3, [1, 1, 1]); col(px - 0.5, px + 0.5, z - 0.35, z + 0.35, 1.4); }
          }
          if (theme === 'pets') for (let k = 0; k < 4; k++) { const px = x0 + 1 + k * 1.3; P.box(px - 0.5, px + 0.5, y0 + 1.2, y0 + 2.2, zN - 0.7, zN, [0.85, 0.85, 0.86]); for (let q = 0; q < 6; q++) P.box(px - 0.45 + q * 0.18, px - 0.43 + q * 0.18, y0 + 1.2, y0 + 2.2, zN - 0.71, zN - 0.69, [0.3, 0.3, 0.3]); }
        } else { // a mini market: aisles and fridges
          shelfRun(x0 + 0.8, x1 - 0.8, zN, -1, 2.0, 0);
          for (let k = 0; k < 3; k++) { const ix = x0 + 2.2 + k * 2.4; if (ix > x1 - 4.5) break; island(ix, cz + 0.6, d - 6.5, k); if (R() < 0.5) guest(ix + 1.0, cz + (R() - 0.5) * 2, -Math.PI / 2); }
        }
        nameSign(); break;
      }
      case 'salon': case 'barber': case 'tattoo': {
        const n = Math.floor((w - 3) / 2.2);
        for (let k = 0; k < n; k++) { const sx = x0 + 1.8 + k * 2.2; // chairs facing a mirror wall
          box(sx - 0.35, sx + 0.35, 0, 0.5, zN - 1.6, zN - 1.0, [0.15, 0.15, 0.17]); box(sx - 0.35, sx + 0.35, 0.5, 1.2, zN - 1.0, zN - 0.85, accent); box(sx - 0.33, sx + 0.33, 0.45, 0.6, zN - 1.6, zN - 1.0, accent); col(sx - 0.4, sx + 0.4, zN - 1.6, zN - 0.85, 1.2);
          G.glass.quad([sx + 0.6, y0 + 1.1, zN - 0.02], [sx - 0.6, y0 + 1.1, zN - 0.02], [sx - 0.6, y0 + 2.3, zN - 0.02], [sx + 0.6, y0 + 2.3, zN - 0.02], [0, 0, -1], 0, 1, 0, 1); box(sx - 0.6, sx + 0.6, 0.9, 0.95, zN - 0.35, zN, [0.9, 0.9, 0.9]);
          if (k % 2 === 0) clerkAt(sx + 0.5, zN - 1.9, Math.PI * 0.85, shirt); }
        for (let k = 0; k < 3; k++) chair(x0 + 1 + k * 0.6, z0 + 1, [0.3, 0.3, 0.32]); if (theme === 'barber') { const m = new THREE.Matrix4().makeTranslation(x1 - 0.2, y0 + 1.6, z0 + 0.8); P.geo(new THREE.CylinderGeometry(0.1, 0.1, 0.9, 10), m, [0.9, 0.2, 0.2]); }
        if (theme === 'tattoo') for (let k = 0; k < 8; k++) P.box(x0 + 0.02, x0 + 0.05, y0 + 1 + (k % 2) * 0.8, y0 + 1.7 + (k % 2) * 0.8, z0 + 1 + (k >> 1) * 1.2, z0 + 1.9 + (k >> 1) * 1.2, [R(), R(), R()]);
        nameSign(); break;
      }
      case 'gym': {
        for (let k = 0; k < Math.floor((w - 2) / 1.6); k++) { const tx = x0 + 1.4 + k * 1.6; box(tx - 0.4, tx + 0.4, 0, 0.25, zN - 2.4, zN - 0.6, [0.15, 0.15, 0.16]); box(tx - 0.42, tx + 0.42, 0.25, 1.3, zN - 0.75, zN - 0.6, [0.25, 0.25, 0.27]); screenQ(tx, zN - 0.76, 0.5, 0.3, 1.0, -1); col(tx - 0.42, tx + 0.42, zN - 2.4, zN - 0.6, 1.3); if (R() < 0.35) guest(tx, zN - 1.6, Math.PI); }
        for (let k = 0; k < 3; k++) { const bx = x0 + 2 + k * 3, bz = cz - 0.5; box(bx - 0.3, bx + 0.3, 0, 0.45, bz - 0.7, bz + 0.7, [0.6, 0.1, 0.1]); P.box(bx - 0.9, bx + 0.9, y0 + 1.0, y0 + 1.05, bz - 0.5, bz - 0.45, [0.7, 0.7, 0.72]); for (const s of [-1, 1]) { const m = new THREE.Matrix4().makeRotationZ(Math.PI / 2); m.setPosition(bx + s * 0.85, y0 + 1.03, bz - 0.48); P.geo(new THREE.CylinderGeometry(0.22, 0.22, 0.08, 14), m, [0.12, 0.12, 0.12]); } col(bx - 0.3, bx + 0.3, bz - 0.7, bz + 0.7, 0.45); }
        G.glass.quad([x1 - 0.02, y0 + 0.3, z0 + 1], [x1 - 0.02, y0 + 0.3, zN - 3], [x1 - 0.02, y0 + 2.4, zN - 3], [x1 - 0.02, y0 + 2.4, z0 + 1], [-1, 0, 0], 0, 1, 0, 1);
        counter(x0 + 0.6, x0 + 3.2, z0 + 1.2, z0 + 1.9, 1.05, [0.1, 0.1, 0.1]); clerkAt(x0 + 1.9, z0 + 2.6, Math.PI, 0x111111); nameSign(); break;
      }
      case 'laundry': {
        for (const row of [zN - 0.45, cz]) for (let k = 0; k < Math.floor((w - 2.5) / 0.85); k++) { const mx = x0 + 1.2 + k * 0.85, mz = row; box(mx - 0.38, mx + 0.38, 0, 0.95, mz - 0.38, mz + 0.38, [0.95, 0.95, 0.96]); const m = new THREE.Matrix4().makeRotationX(Math.PI / 2); const fz = row === cz ? mz - 0.39 : mz - 0.39; m.setPosition(mx, y0 + 0.5, fz); P.geo(new THREE.CylinderGeometry(0.24, 0.24, 0.03, 16), m, [0.2, 0.25, 0.3]); col(mx - 0.38, mx + 0.38, mz - 0.38, mz + 0.38, 0.95); }
        table(cx, z0 + 2.2, 3, 0.8, 0.9, [0.85, 0.85, 0.82]); for (let k = 0; k < 4; k++) chair(x0 + 1 + k * 0.7, z0 + 0.9, [0.95, 0.7, 0.15]); guest(cx + 1, z0 + 1.4, 0); nameSign(); break;
      }
      case 'office': { // a lobby: reception desk, a company name on the wall, sofas, plants, lifts
        const co = pick(COMPANIES); this.sign(c, co, cx, y0 + 2.6, zN - 0.03, Math.PI, Math.min(w - 4, 1 + co.length * 0.35), 0.55, '#' + new THREE.Color(...accent).getHexString(), '#ffffff');
        counter(cx - 2.2, cx + 2.2, zN - 4.0, zN - 3.2, 1.1, [0.85, 0.85, 0.86]); clerkAt(cx, zN - 2.5, Math.PI, 0x22252b); screenQ(cx + 1, zN - 3.6, 0.5, 0.3, 1.15, -1);
        const lifts = 2 + (R() * 2 | 0); for (let k = 0; k < lifts; k++) { const lx = x0 + 1.6 + k * 1.9; if (lx > cx - 3) break; P.box(lx - 0.7, lx + 0.7, y0, y0 + 2.4, zN - 0.08, zN, [0.75, 0.76, 0.78]); P.box(lx - 0.01, lx + 0.01, y0, y0 + 2.4, zN - 0.09, zN - 0.08, [0.3, 0.3, 0.3]); G.glow.quad([lx - 0.15, y0 + 2.55, zN - 0.04], [lx + 0.15, y0 + 2.55, zN - 0.04], [lx + 0.15, y0 + 2.7, zN - 0.04], [lx - 0.15, y0 + 2.7, zN - 0.04], [0, 0, -1], 0, 1, 0, 1); }
        sofa(x0 + 2.4, z0 + 2.2, pick([[0.2, 0.2, 0.22], [0.55, 0.4, 0.3], [0.3, 0.38, 0.5]]), 1); sofa(x1 - 2.4, z0 + 2.2, [0.2, 0.2, 0.22], 1); table(x0 + 2.4, z0 + 3.4, 1, 0.6, 0.4, [0.1, 0.1, 0.1]);
        plant(x0 + 0.6, zN - 0.6); plant(x1 - 0.6, zN - 0.6); plant(x1 - 0.6, z0 + 0.6); if (R() < 0.5) P.box(cx - 2, cx + 2, y0, y0 + 0.01, z0 + 0.8, zN - 4.5, [0.5, 0.1, 0.12]);
        for (let k = 0; k < 4; k++) winN(x1 - 2 - k * 2, 1.4, 2, 0.6); if (R() < 0.7) guest(x0 + 3.5, z0 + 3.3, -Math.PI * 0.75); break;
      }
      case 'loft': {
        for (let k = 0; k < 3; k++) { const wx = x0 + 3 + k * (w - 6) / 2; winN(wx, 2.8, 3, 0.8); for (let q = 1; q < 4; q++) P.box(wx - 1.4 + q * 0.7 - 0.03, wx - 1.4 + q * 0.7 + 0.03, y0 + 0.8, y0 + 3.8, zN - 0.08, zN, [0.1, 0.1, 0.1]); }
        const art = R() < 0.5; sofa(cx - 2, cz + 1, pick([[0.6, 0.35, 0.18], [0.2, 0.2, 0.22], [0.75, 0.72, 0.65]]), 1); table(cx - 2, cz - 0.3, 1.3, 0.6, 0.4, [0.3, 0.3, 0.3]);
        if (art) for (let k = 0; k < 3; k++) { const ex = x1 - 2 - k * 1.6; P.box(ex - 0.04, ex + 0.04, y0, y0 + 1.6, z0 + 2.5, z0 + 2.6, [0.4, 0.3, 0.2]); P.box(ex - 0.5, ex + 0.5, y0 + 1.0, y0 + 2.0, z0 + 2.62, z0 + 2.66, [R(), R(), R()]); }
        else { table(x1 - 3, z0 + 2.5, 2.4, 1, 0.75, [0.55, 0.4, 0.28]); for (let k = 0; k < 3; k++) chair(x1 - 3.8 + k * 0.8, z0 + 1.7, [0.15, 0.15, 0.15]); screenQ(x1 - 3, z0 + 2.9, 0.8, 0.45, 0.8, -1); }
        box(x0 + 0.5, x0 + 2.5, 0, 0.45, zN - 2.6, zN - 0.4, [0.3, 0.25, 0.22]); box(x0 + 0.55, x0 + 2.45, 0.45, 0.6, zN - 2.55, zN - 0.45, [0.92, 0.92, 0.95]); col(x0 + 0.5, x0 + 2.5, zN - 2.6, zN - 0.4, 0.6);
        for (let px = x0 + 1; px < x1; px += 3) { const m = new THREE.Matrix4().makeRotationX(Math.PI / 2); m.setPosition(px, y1 - 0.4, cz); P.geo(new THREE.CylinderGeometry(0.1, 0.1, d, 8), m, [0.55, 0.3, 0.2]); }
        plant(x0 + 0.6, z0 + 0.7); if (R() < 0.5) guest(cx, cz + 2.2, Math.PI); break;
      }
      default: { // an apartment or a house: living room, kitchen, bed, each laid out its own way
        const warm = kind === 'house'; const flip = R() < 0.5 ? 1 : -1; const kx = flip > 0 ? x1 : x0;
        for (let k = 0; k < 2 + (R() * 2 | 0); k++) winN(x0 + 2 + k * (w - 4) / 2.5, 1.5, 1.4, 1.0);
        const rug = pick([[0.7, 0.3, 0.25], [0.3, 0.4, 0.6], [0.8, 0.75, 0.6], [0.35, 0.5, 0.35]]); P.box(cx - 1.8, cx + 1.8, y0 + 0.006, y0 + 0.012, cz - 1.2, cz + 1.4, rug);
        sofa(cx, cz + 1.3, pick([[0.45, 0.3, 0.22], [0.3, 0.38, 0.5], [0.6, 0.6, 0.58], [0.5, 0.15, 0.15], [0.2, 0.35, 0.3]]), 1); table(cx, cz - 0.1, 1.2, 0.6, 0.42, pick([[0.5, 0.36, 0.24], [0.9, 0.9, 0.9], [0.15, 0.15, 0.15]]));
        box(cx - 1.1, cx + 1.1, 0, 0.55, cz - 2.3, cz - 1.9, [0.2, 0.2, 0.22]); box(cx - 0.9, cx + 0.9, 0.55, 1.55, cz - 2.18, cz - 2.1, [0.05, 0.05, 0.06]); screenQ(cx, cz - 2.09, 1.7, 0.9, 0.6, 1); col(cx - 1.1, cx + 1.1, cz - 2.3, cz - 1.9, 1.5);
        // kitchen along one side wall
        const kc = pick([[0.9, 0.9, 0.88], [0.25, 0.35, 0.3], [0.55, 0.4, 0.28], [0.2, 0.2, 0.22]]); const ka = kx - flip * 0.7, kb = kx;
        box(Math.min(ka, kb), Math.max(ka, kb), 0, 0.92, cz - 3, cz + 1.8, kc); box(Math.min(ka, kb) - 0.02, Math.max(ka, kb) + 0.02, 0.92, 0.97, cz - 3, cz + 1.8, [0.85, 0.85, 0.83]); col(Math.min(ka, kb), Math.max(ka, kb), cz - 3, cz + 1.8, 1);
        box(Math.min(kx - flip * 0.8, kx), Math.max(kx - flip * 0.8, kx), 0, 1.9, cz + 2, cz + 2.8, [0.85, 0.87, 0.9]); col(Math.min(kx - flip * 0.8, kx), Math.max(kx - flip * 0.8, kx), cz + 2, cz + 2.8, 2);
        // bed in the far corner opposite
        const bx0 = flip > 0 ? x0 : x1 - 2.1; box(bx0, bx0 + 2.1, 0, 0.45, zN - 2.6, zN - 0.1, [0.4, 0.28, 0.2]); box(bx0 + 0.05, bx0 + 2.05, 0.45, 0.62, zN - 2.55, zN - 0.15, pick([[0.95, 0.95, 0.97], [0.6, 0.7, 0.85], [0.8, 0.6, 0.6]])); col(bx0, bx0 + 2.1, zN - 2.6, zN - 0.1, 0.62);
        table(flip > 0 ? x0 + 1.3 : x1 - 1.3, cz - 2, 1.3, 0.9, 0.75, [0.55, 0.4, 0.28]); chair(flip > 0 ? x0 + 1.3 : x1 - 1.3, cz - 1.3, [0.3, 0.25, 0.2]);
        if (R() < 0.6) plant(flip > 0 ? x0 + 0.5 : x1 - 0.5, z0 + 0.6);
        if (R() < 0.5) for (let k = 0; k < 5; k++) P.box(x0 + 0.8 + R() * (w - 1.6), x0 + 1.1 + R() * (w - 1.6), y0 + 0.01, y0 + 0.08, z0 + 1 + R() * (d - 2), z0 + 1.2 + R() * (d - 2), [R(), R(), R()]); // stuff on the floor
        if (warm) { box(cx - 1, cx + 1, 0, 1.2, zN - 0.5, zN, [0.6, 0.55, 0.5]); G.neon.quad([cx - 0.5, y0 + 0.2, zN - 0.53], [cx + 0.5, y0 + 0.2, zN - 0.53], [cx + 0.5, y0 + 0.6, zN - 0.53], [cx - 0.5, y0 + 0.6, zN - 0.53], [0, 0, -1], 0, 1, 0, 1, [1.6, 0.7, 0.2]); }
        for (let k = 0; k < 2; k++) P.box(x0 + 1 + k * 2.2, x0 + 2 + k * 2.2, y0 + 1.5, y0 + 2.2, z0 + 0.05, z0 + 0.08, [R(), R(), R()]); // pictures by the door
        if (R() < 0.45) guest(flip > 0 ? x0 + 1.3 : x1 - 1.3, cz - 1.3, Math.PI);
      }
    }
  }
}

function booksTex() {
  const [c, x] = TX.cv(256, 256); x.fillStyle = '#3b2a1c'; x.fillRect(0, 0, 256, 256);
  for (let row = 0; row < 4; row++) { const y0 = row * 64; x.fillStyle = '#2a1d13'; x.fillRect(0, y0 + 58, 256, 6); let px = 2;
    while (px < 254) { const bw = 5 + Math.random() * 9, bh = 34 + Math.random() * 20; x.fillStyle = `hsl(${Math.random() * 360},${30 + Math.random() * 40}%,${25 + Math.random() * 35}%)`; x.fillRect(px, y0 + 58 - bh, bw, bh); x.fillStyle = 'rgba(255,255,255,0.25)'; x.fillRect(px + 1, y0 + 58 - bh + 4, bw - 2, 2); px += bw + 0.6; } }
  return TX.tex(c);
}
