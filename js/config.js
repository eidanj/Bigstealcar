// Big Steal Car — world constants, vehicle catalogue and default settings.
export const VERSION = '1.0.0';

// City grid (Lost Angels). Roads run along x = k*P - HALF and z = k*P - HALF, but only where a land block
// touches them: CITY_MAP says which grid cells are land (and which neighbourhood they belong to), so the
// coastline is ragged, not square. A beach runs down the west side, the port sits in the south.
export const CITY = {
  NB: 16,           // grid cells per side (not all of them land)
  P: 88,            // grid pitch (m)
  RW: 20,           // road width: 2 lanes each way + parking strip
  SW: 5,            // sidewalk width
  CURB: 0.15,       // sidewalk/curb height
  LANES: [2.0, 5.6], // lane centre offsets from the road centre line (right-hand traffic)
  PARK: 8.7,        // parking strip offset
  EDGE: 30,         // waterfront promenade beyond the outer roads
};
CITY.HALF = (CITY.NB * CITY.P) / 2;          // 704
CITY.SLAB = (CITY.P - CITY.RW) / 2;          // half size of a raised block (34)
CITY.LOT = CITY.SLAB - CITY.SW;              // half size of the buildable lot (29)
CITY.LIMIT = CITY.HALF + CITY.RW / 2 + CITY.EDGE; // furthest promenade edge
CITY.G0 = 1300;                               // collision-grid origin offset (covers the beach and the far-off interiors)

// one letter per grid cell: '.' is sea, anything else is land in that neighbourhood (row = j, north to south)
export const CITY_MAP = [
  '.....BBBHHHH....',
  '...BBBBBHHHHHE..',
  'VVWWBBBBHHHHHEE.',
  'VVWWBBBBHHHHEEEE',
  'VVWWWKKKDDDDEEEE',
  'VVWWKKKKDDDDDEEE',
  'VSWWKKKKDDDDDAAE',
  'VSSWKKKKDDDDAAAA',
  'SSSIIIKKDDDAAAA.',
  'SSSIIIIIIDAAAAA.',
  'SSIIIIIIIIAAAA..',
  '.SIIIIIIIIPPAA..',
  '..IIIIPPPPPPP...',
  '...PPPPP..PPP...',
  '....PPPP..PPP...',
  '..........PP....',
];
// neighbourhoods: display name + building class (what gets built there)
export const HOODS = {
  V: { name: 'Venus Beach', cls: 'beach' },
  S: { name: 'Santa Monique', cls: 'beach2' },
  W: { name: 'Westwould', cls: 'midtown' },
  B: { name: 'Beverly Heights', cls: 'hills' },
  H: { name: "Hollywoodn't", cls: 'studio' },
  D: { name: 'Downtown', cls: 'downtown' },
  K: { name: 'K-Town', cls: 'midtown' },
  E: { name: 'Echo Valley', cls: 'residential' },
  A: { name: 'Arts District', cls: 'arts' },
  I: { name: 'Inglewould', cls: 'suburb' },
  P: { name: 'Port of Lost Angels', cls: 'harbor' },
};
export const DISTRICTS = {
  midtown: { name: 'K-Town' },
  beach: { name: 'Venus Beach' },
  stunt: { name: 'Port Stunt Yard' },
  pier: { name: 'Santa Monique Pier' },
};
// landmarks by grid cell [i, j]
export const LANDMARKS = {
  police: [6, 6], hospital: [9, 9], tower: [10, 5], dealer: [6, 2],
  spray: [[2, 8], [13, 9]], store: [[5, 9], [13, 6]], mods: [[4, 7], [11, 10]], // mods: Lost Angels Customs
  market: [[3, 4], [6, 9], [12, 8], [10, 2], [14, 3]],
  parks: { '12,2': 'Griffin Park', '14,5': 'Echo Park', '7,8': 'MacArthy Park', '4,10': 'Inglewould Park' },
  megaPark: [4, 10], rampPark: [14, 5],
  stunt: [5, 13], parking: [[4, 11], [6, 1]], plaza: [9, 5], // (6,1): the dealer's overflow lot, where bought helicopters land
};
// the beach (west of the grid) and the pier
CITY.BEACH_Z0 = 2 * CITY.P - CITY.HALF;   // -528: north end of the sand
CITY.BEACH_Z1 = 11 * CITY.P - CITY.HALF;  // 264: south end
CITY.PIER_Z = 132;
// Lost Angels Customs: accessories for the car you drive in. auto = the gun picks its own targets (switchable off);
// manual = it fires where you aim. Upgrading manual -> auto costs the difference.
export const MODS = {
  pushbar: { name: 'Pushbar', price: 250 },
  minigun: { name: 'Roof Minigun', manual: 20000, auto: 50000 },
  laser: { name: 'Laser Cannon', manual: 45000, auto: 75000, cool: 10, fastCool: 4, fastPrice: 15000 }, // mount: front (bonnet) / roof / back (boot)
  missiles: { name: 'Missile Pods', manual: 9000, auto: 15000, max: 6 },
  ammo: { price: 150, n: 100 },   // a belt of minigun rounds
  missile: { price: 350 },        // each, up to 6 loaded
  autopilot: { name: 'Autopilot', price: 7500, car: 'volt' },
  paint: { price: 500 },
};
export const CAR_WEAPONS = ['minigun', 'laser', 'missiles'];
// every job pays this much more than its base rate
export const JOB_PAY = 1.5;

export const PAINT = [
  0xf2f2f0, 0x111214, 0xb8bcc2, 0x5d6168, 0x1d3a6e, 0xb3121b, 0x5e1320, 0x1f4d36,
  0xc9b48f, 0xe0661b, 0x2a7f8f, 0x2b2f3a, 0x8a1538, 0x3c6e9e, 0xd8c33a, 0x6b4e9b,
];

// Vehicle catalogue. Lengths in metres, power in watts, speeds in m/s.
// prof: side-profile key points (z positive = front). Heights above ground. cabH: roof of the cab when the vehicle is
// taller than its cab (box truck). cabZ: z of a vertical cab back wall (pickups, trucks); bed: open load bed behind it.
// lamp: every model has its own headlight (hs), taillight (ts) and grille (gs) design, plus where they sit:
//   f = front cluster {hw width, hh height, hy top below the nose line, turn: out|in|under|none, drl: under|top|bar|none}
//   r = rear {k: horiz|vert|bar|bumper, tw, th, ty}   g = grille {w half-width / W, h, y top below the nose line}
// age: how likely a parked/traffic example is to show rust and fading (new: never, mid: rarely, old: sometimes)
export const CAR_TYPES = {
  sedan: {
    name: 'Meridian', cls: 'Sedan', mass: 1450, L: 4.7, W: 1.86, H: 1.46, clear: 0.2, wheelR: 0.34, wheelW: 0.24, wb: 2.8, track: 1.58,
    power: 150e3, fmax: 7600, vmax: 55, drive: 'rwd', grip: 1.18, steer: 0.62, sus: 1.0, age: 'mid', price: 4000,
    prof: { noseH: 0.68, hoodH: 0.95, beltH: 0.97, deckH: 1.0, tailH: 0.8, ws: 0.78, rf: -0.08, rr: -1.05, rg: -1.62 },
    lamp: { hs: 'twinProj', ts: 'threeBar', gs: 'honey' },
  },
  sports: {
    name: 'Vortex GT', cls: 'Sports', mass: 1350, L: 4.45, W: 1.96, H: 1.2, clear: 0.13, wheelR: 0.34, wheelW: 0.3, wb: 2.62, track: 1.66, doors: 2,
    power: 330e3, fmax: 11000, vmax: 78, drive: 'rwd', grip: 1.32, steer: 0.58, sus: 1.35, spoiler: true, age: 'new', price: 28000,
    prof: { noseH: 0.52, hoodH: 0.78, beltH: 0.82, deckH: 0.86, tailH: 0.76, ws: 0.58, rf: -0.38, rr: -1.0, rg: -1.9 },
    lamp: { hs: 'ledSlim', ts: 'twinRing', gs: 'mesh', f: { hw: 0.56, hh: 0.1, hy: 0.1, turn: 'in', drl: 'top' }, r: { k: 'horiz', tw: 0.46, th: 0.13 }, g: { w: 0.24, h: 0.12, y: 0.13 } },
  },
  muscle: {
    name: 'Brute SS', cls: 'Muscle', mass: 1650, L: 4.9, W: 1.95, H: 1.36, clear: 0.18, wheelR: 0.36, wheelW: 0.3, wb: 2.86, track: 1.62, doors: 2,
    power: 280e3, fmax: 10200, vmax: 69, drive: 'rwd', grip: 1.08, steer: 0.58, sus: 0.95, scoop: true, age: 'old', price: 16000,
    prof: { noseH: 0.84, hoodH: 0.98, beltH: 1.0, deckH: 0.99, tailH: 0.86, ws: 0.32, rf: -0.32, rr: -1.22, rg: -1.62 },
    lamp: { hs: 'quadRound', ts: 'ribbedWide', gs: 'hbars', f: { hw: 0.6, hh: 0.2, hy: 0.06, turn: 'under', drl: 'none' }, r: { k: 'bar', tw: 0.5, th: 0.16, ty: 0.06 }, g: { w: 0.22, h: 0.22, y: 0.06 } },
  },
  suv: {
    name: 'Bison', cls: 'SUV', mass: 2100, L: 4.8, W: 1.98, H: 1.82, clear: 0.28, wheelR: 0.42, wheelW: 0.28, wb: 2.9, track: 1.66,
    power: 200e3, fmax: 9800, vmax: 52, drive: 'awd', grip: 1.05, steer: 0.6, sus: 0.85, rack: true, age: 'mid', price: 9500,
    prof: { noseH: 1.0, hoodH: 1.16, beltH: 1.2, deckH: 1.24, tailH: 1.08, ws: 0.95, rf: 0.28, rr: -1.92, rg: -2.05 },
    lamp: { hs: 'squareProj', ts: 'vertStack', gs: 'vbars', f: { hw: 0.52, hh: 0.2, hy: 0.1 }, r: { k: 'vert', tw: 0.2, th: 0.5, ty: 0.02 }, g: { w: 0.24, h: 0.24, y: 0.09 } },
  },
  hatch: {
    name: 'Pip', cls: 'Compact', mass: 1100, L: 3.9, W: 1.74, H: 1.48, clear: 0.18, wheelR: 0.31, wheelW: 0.21, wb: 2.45, track: 1.5,
    power: 95e3, fmax: 6000, vmax: 47, drive: 'fwd', grip: 1.15, steer: 0.66, sus: 1.0, age: 'old', price: 2500,
    prof: { noseH: 0.7, hoodH: 0.92, beltH: 0.98, deckH: 1.0, tailH: 0.92, ws: 0.72, rf: 0.0, rr: -1.5, rg: -1.6 },
    lamp: { hs: 'roundCompact', ts: 'boomerang', gs: 'smile', f: { hw: 0.44, hh: 0.18, hy: 0.09, turn: 'out', drl: 'none' }, r: { k: 'vert', tw: 0.22, th: 0.32, ty: 0.0 }, g: { w: 0.17, h: 0.1, y: 0.16 } },
  },
  taxi: {
    name: 'Cab', cls: 'Taxi', base: 'sedan', livery: 'taxi', fixedColor: 0xf2b705, power: 140e3, vmax: 52, sign: 'taxi', age: 'old', price: 3500,
    lamp: { hs: 'halogenRect', ts: 'oldRect', gs: 'chromeBars', f: { hw: 0.5, hh: 0.15, hy: 0.1, turn: 'under', drl: 'none' }, r: { k: 'horiz', tw: 0.48, th: 0.15 } }, chromeBumper: true,
  },
  police: {
    name: 'Interceptor', cls: 'Police', base: 'sedan', livery: 'police', fixedColor: 0x14161a, mass: 1600, age: 'new',
    power: 230e3, fmax: 9600, vmax: 64, grip: 1.3, sus: 1.15, lightbar: true, pushbar: true,
    lamp: { hs: 'policeStrobe', ts: 'policeTail', gs: 'police', f: { hw: 0.5, hh: 0.16, hy: 0.11, turn: 'out', drl: 'under' }, r: { k: 'horiz', tw: 0.5, th: 0.15 } },
  },
  policeSUV: {
    name: 'Interceptor Utility', cls: 'Police', base: 'suv', livery: 'police', fixedColor: 0x14161a, mass: 2250, age: 'new', tough: 1.25,
    power: 270e3, fmax: 11500, vmax: 60, grip: 1.2, sus: 1.05, lightbar: true, pushbar: true, rack: false,
    lamp: { hs: 'ledMatrixBlue', ts: 'vertBlue', gs: 'police', f: { hw: 0.52, hh: 0.18, hy: 0.11, turn: 'in', drl: 'top' }, r: { k: 'vert', tw: 0.18, th: 0.52, ty: 0.02 }, g: { w: 0.24, h: 0.22, y: 0.1 } },
  },
  // the Vortex GT's speed with the Interceptor Utility's toughness (armor: damage taken; tough: how much the body folds)
  policeGT: {
    name: 'Pursuit GT', cls: 'Police', base: 'sports', livery: 'police', fixedColor: 0x14161a, mass: 1450, age: 'new', armor: 0.64, tough: 1.25,
    power: 330e3, fmax: 11000, vmax: 78, grip: 1.36, sus: 1.35, lightbar: true, pushbar: true, spoiler: true,
    lamp: { hs: 'policeBlade', ts: 'policeChevron', gs: 'policeSlats', f: { hw: 0.56, hh: 0.11, hy: 0.1, turn: 'in', drl: 'under' }, r: { k: 'horiz', tw: 0.46, th: 0.12 }, g: { w: 0.26, h: 0.12, y: 0.13 } },
  },
  // no speed limiter, and a double-tap of Space and it flies
  phantom: {
    name: 'Phantom X', cls: 'Illegal', mass: 1500, L: 4.85, W: 2.05, H: 1.08, clear: 0.1, wheelR: 0.36, wheelW: 0.34, wb: 2.85, track: 1.76, doors: 2,
    power: 1.15e6, fmax: 17500, vmax: 150, drive: 'awd', grip: 1.55, steer: 0.52, sus: 1.6, spoiler: true, age: 'new', price: 300000, fly: true, underglow: 0x9b30ff,
    prof: { noseH: 0.36, hoodH: 0.62, beltH: 0.68, deckH: 0.78, tailH: 0.72, ws: 1.2, rf: 0.12, rr: -0.9, rg: -2.15 },
    lamp: { hs: 'phantomBlade', ts: 'phantomHalo', gs: 'phantomVent', f: { hw: 0.6, hh: 0.09, hy: -0.03, turn: 'none', drl: 'under', slope: true }, r: { k: 'bar', tw: 0.52, th: 0.07, ty: 0.04 }, g: { w: 0.34, h: 0.1, y: 0.19 } },
  },
  // stupid-quick electric roadster with cold-gas thrusters (jump, kickflips), a suction fan and rockets
  volt: {
    name: 'Voltaic Roadster', cls: 'Electric', mass: 1300, L: 3.98, W: 1.86, H: 1.13, clear: 0.12, wheelR: 0.33, wheelW: 0.29, wb: 2.36, track: 1.6, doors: 2,
    power: 680e3, fmax: 21000, vmax: 100, drive: 'awd', grip: 1.6, steer: 0.6, sus: 1.4, electric: true, age: 'new', price: 120000, tricks: true,
    prof: { noseH: 0.48, hoodH: 0.7, beltH: 0.77, deckH: 0.84, tailH: 0.8, ws: 0.4, rf: -0.25, rr: -0.85, rg: -1.38 },
    lamp: { hs: 'voltEye', ts: 'voltArc', gs: 'voltPanel', f: { hw: 0.5, hh: 0.12, hy: 0.09, turn: 'in', drl: 'top' }, r: { k: 'bar', tw: 0.5, th: 0.08, ty: 0.05 }, g: { w: 0.2, h: 0.08, y: 0.14 } },
  },
  // helicopters (their own model and flight physics: see heli.js). gun: a nose minigun
  heli: {
    name: 'Sparrow', cls: 'Heli', heli: true, mass: 1700, L: 4.4, W: 1.9, H: 2.5, clear: 0.0, wheelR: 0.3, wheelW: 0.2, wb: 2.6, track: 1.9,
    power: 400e3, fmax: 9000, vmax: 62, drive: 'awd', grip: 1, steer: 0.6, sus: 1, age: 'new', price: 100000, gun: true, rotorR: 5.4, tail: 4.6,
    prof: { seatY: 0.78, cabH: 2.15, ws: 1.35, rr: -0.35, hoodH: 2.0, beltH: 1.3, noseH: 1.0, tailH: 1.3, deckH: 1.3, rf: 0.9, rg: -0.6 }, // (where the seats and door are)
  },
  policeHeli: { name: 'Police Sparrow', cls: 'Heli', base: 'heli', livery: 'police', fixedColor: 0x14161a, gun: true, searchlight: true },
  medHeli: { name: 'Air Medic', cls: 'Heli', base: 'heli', livery: 'medic', fixedColor: 0xf2f2f2, gun: false },
  ambulance: { name: 'Ambulance', cls: 'EMS', base: 'van', livery: 'medic', fixedColor: 0xf4f4f4, power: 210e3, fmax: 10500, vmax: 52, grip: 1.1, lightbar: true, age: 'new', tough: 1.2, mass: 2900 },
  van: {
    name: 'Haulmark', cls: 'Van', mass: 2600, L: 5.3, W: 2.06, H: 2.35, clear: 0.24, wheelR: 0.38, wheelW: 0.26, wb: 3.3, track: 1.72, doors: 2,
    power: 150e3, fmax: 9000, vmax: 42, drive: 'rwd', grip: 1.0, steer: 0.62, sus: 0.8, cargo: true, age: 'old', price: 6500,
    prof: { noseH: 0.95, hoodH: 1.12, beltH: 1.18, deckH: 1.2, tailH: 1.0, ws: 2.02, rf: 1.5, rr: 0.92, rg: 0.8 },
    lamp: { hs: 'vanBig', ts: 'vanVert', gs: 'van', f: { hw: 0.5, hh: 0.22, hy: 0.1 }, r: { k: 'vert', tw: 0.17, th: 0.5, ty: -0.12 }, g: { w: 0.25, h: 0.24, y: 0.08 } },
  },
  super: {
    name: 'Zentra R', cls: 'Super', mass: 1420, L: 4.55, W: 2.02, H: 1.12, clear: 0.11, wheelR: 0.35, wheelW: 0.32, wb: 2.7, track: 1.72, doors: 2,
    power: 470e3, fmax: 13000, vmax: 92, drive: 'awd', grip: 1.42, steer: 0.55, sus: 1.5, spoiler: true, age: 'new', price: 45000,
    prof: { noseH: 0.42, hoodH: 0.7, beltH: 0.74, deckH: 0.82, tailH: 0.72, ws: 0.98, rf: 0.02, rr: -0.75, rg: -1.92 },
    lamp: { hs: 'superSlit', ts: 'superX', gs: 'carbon', f: { hw: 0.56, hh: 0.13, hy: -0.04, turn: 'none', drl: 'under', slope: true }, r: { k: 'bar', tw: 0.46, th: 0.09, ty: 0.05 }, g: { w: 0.32, h: 0.11, y: 0.2 } },
  },
  coupe: {
    name: 'Lumen', cls: 'Coupe', mass: 1480, L: 4.6, W: 1.9, H: 1.3, clear: 0.14, wheelR: 0.34, wheelW: 0.27, wb: 2.68, track: 1.62, doors: 2,
    power: 245e3, fmax: 9400, vmax: 70, drive: 'rwd', grip: 1.24, steer: 0.6, sus: 1.2, age: 'new', price: 12000,
    prof: { noseH: 0.6, hoodH: 0.84, beltH: 0.88, deckH: 0.93, tailH: 0.82, ws: 0.6, rf: -0.28, rr: -1.2, rg: -1.78 },
    lamp: { hs: 'lProj', ts: 'thinLine', gs: 'diamond', f: { hw: 0.54, hh: 0.13, hy: 0.1, turn: 'none', drl: 'under' }, r: { k: 'bar', tw: 0.42, th: 0.08, ty: 0.06 }, g: { w: 0.2, h: 0.14, y: 0.12 } },
  },
  luxury: {
    name: 'Regent', cls: 'Luxury', mass: 2050, L: 5.25, W: 1.96, H: 1.5, clear: 0.18, wheelR: 0.37, wheelW: 0.26, wb: 3.2, track: 1.66,
    power: 300e3, fmax: 11000, vmax: 68, drive: 'awd', grip: 1.2, steer: 0.6, sus: 1.05, age: 'new', price: 18000, chromeBumper: true,
    prof: { noseH: 0.74, hoodH: 0.98, beltH: 1.0, deckH: 1.04, tailH: 0.88, ws: 0.85, rf: -0.05, rr: -1.38, rg: -1.95 },
    lamp: { hs: 'crystal', ts: 'chromeGrid', gs: 'chromeBig', f: { hw: 0.54, hh: 0.14, hy: 0.09 }, r: { k: 'bar', tw: 0.5, th: 0.12, ty: 0.05 }, g: { w: 0.19, h: 0.3, y: 0.02 } },
  },
  wagon: {
    name: 'Estate', cls: 'Wagon', mass: 1560, L: 4.85, W: 1.84, H: 1.5, clear: 0.17, wheelR: 0.33, wheelW: 0.23, wb: 2.82, track: 1.56,
    power: 140e3, fmax: 7400, vmax: 52, drive: 'fwd', grip: 1.12, steer: 0.62, sus: 0.95, rack: true, age: 'mid', price: 4500,
    prof: { noseH: 0.7, hoodH: 0.94, beltH: 0.98, deckH: 1.04, tailH: 0.94, ws: 0.8, rf: 0.02, rr: -1.95, rg: -2.02 },
    lamp: { hs: 'twinBowl', ts: 'lShape', gs: 'egg', f: { hw: 0.5, hh: 0.17, hy: 0.1, turn: 'out', drl: 'none' }, r: { k: 'vert', tw: 0.26, th: 0.4, ty: 0.0 } },
  },
  ev: {
    name: 'Ion', cls: 'Electric', mass: 1950, L: 4.72, W: 1.92, H: 1.42, clear: 0.15, wheelR: 0.35, wheelW: 0.26, wb: 2.92, track: 1.64,
    power: 330e3, fmax: 13500, vmax: 69, drive: 'awd', grip: 1.25, steer: 0.62, sus: 1.15, age: 'new', price: 14000, electric: true,
    prof: { noseH: 0.64, hoodH: 0.84, beltH: 0.92, deckH: 0.98, tailH: 0.9, ws: 1.0, rf: 0.22, rr: -1.35, rg: -1.92 },
    lamp: { hs: 'evPixel', ts: 'evBar', gs: 'blank', f: { hw: 0.4, hh: 0.08, hy: 0.12, turn: 'none', drl: 'bar' }, r: { k: 'bar', tw: 0.38, th: 0.07, ty: 0.06 }, g: { w: 0.3, h: 0.1, y: 0.3 } },
  },
  classic: {
    name: 'Cruisemaster', cls: 'Classic', mass: 1800, L: 5.4, W: 2.0, H: 1.42, clear: 0.2, wheelR: 0.36, wheelW: 0.22, wb: 3.05, track: 1.6,
    power: 210e3, fmax: 9000, vmax: 56, drive: 'rwd', grip: 0.98, steer: 0.58, sus: 0.78, fins: true, chromeBumper: true, age: 'old', price: 20000,
    prof: { noseH: 0.82, hoodH: 0.9, beltH: 0.94, deckH: 0.95, tailH: 0.9, ws: 0.5, rf: 0.12, rr: -1.05, rg: -1.5 },
    lamp: { hs: 'bigRound', ts: 'roundFin', gs: 'chromeTeeth', f: { hw: 0.3, hh: 0.26, hy: 0.04, turn: 'under', drl: 'none' }, r: { k: 'horiz', tw: 0.3, th: 0.2, ty: 0.02 }, g: { w: 0.3, h: 0.2, y: 0.08 } },
  },
  minivan: {
    name: 'Nestor', cls: 'Minivan', mass: 2000, L: 5.05, W: 1.96, H: 1.78, clear: 0.17, wheelR: 0.35, wheelW: 0.24, wb: 3.03, track: 1.66, doors: 'slide',
    power: 185e3, fmax: 8800, vmax: 52, drive: 'fwd', grip: 1.04, steer: 0.62, sus: 0.9, age: 'mid', price: 5500,
    prof: { noseH: 0.82, hoodH: 1.0, beltH: 1.08, deckH: 1.14, tailH: 1.05, ws: 1.15, rf: 0.6, rr: -2.1, rg: -2.18 },
    lamp: { hs: 'swept', ts: 'mvCurve', gs: 'mvGrille', f: { hw: 0.58, hh: 0.19, hy: 0.08 }, r: { k: 'vert', tw: 0.2, th: 0.56, ty: -0.1 }, g: { w: 0.22, h: 0.14, y: 0.1 } },
  },
  pickup: {
    name: 'Workhorse', cls: 'Pickup', mass: 2400, L: 5.8, W: 2.05, H: 1.92, clear: 0.3, wheelR: 0.42, wheelW: 0.3, wb: 3.6, track: 1.72,
    power: 280e3, fmax: 12500, vmax: 56, drive: 'awd', grip: 1.04, steer: 0.58, sus: 0.85, age: 'mid', price: 8000, cabZ: -1.02, com: 0.6,
    bed: { rail: 1.34, wall: 0.17 },
    prof: { noseH: 1.1, hoodH: 1.24, beltH: 1.32, deckH: 0.98, tailH: 1.34, ws: 0.95, rf: 0.35, rr: -0.92, rg: -0.98 },
    lamp: { hs: 'cShape', ts: 'pickupC', gs: 'truckBig', f: { hw: 0.52, hh: 0.26, hy: 0.06, turn: 'in', drl: 'none' }, r: { k: 'vert', tw: 0.15, th: 0.5, ty: 0.05 }, g: { w: 0.29, h: 0.36, y: 0.05 } },
  },
  pickupS: {
    name: 'Mutt', cls: 'Pickup', mass: 1650, L: 4.85, W: 1.82, H: 1.72, clear: 0.24, wheelR: 0.35, wheelW: 0.24, wb: 2.9, track: 1.54, doors: 2,
    power: 125e3, fmax: 7600, vmax: 46, drive: 'rwd', grip: 1.0, steer: 0.62, sus: 0.85, age: 'old', price: 3000, cabZ: -0.52, chromeBumper: true, com: 0.54,
    bed: { rail: 1.12, wall: 0.16 },
    prof: { noseH: 0.95, hoodH: 1.04, beltH: 1.1, deckH: 0.84, tailH: 1.12, ws: 0.75, rf: 0.3, rr: -0.42, rg: -0.48 },
    lamp: { hs: 'sealedSquare', ts: 'squareOld', gs: 'oldBars', f: { hw: 0.36, hh: 0.2, hy: 0.06, turn: 'under', drl: 'none' }, r: { k: 'vert', tw: 0.14, th: 0.28, ty: 0.06 }, g: { w: 0.26, h: 0.22, y: 0.07 } },
  },
  tow: { // the tow truck that brings your cars when you call for them on the phone (a Workhorse with a boom on the back)
    name: 'Hook & Haul', cls: 'Tow', base: 'pickup', fixedColor: 0xf2a900, age: 'mid',
  },
  boxtruck: {
    name: 'Packrat', cls: 'Truck', mass: 7500, L: 7.4, W: 2.4, H: 3.4, clear: 0.32, wheelR: 0.5, wheelW: 0.32, wb: 4.3, track: 2.0, doors: 2,
    power: 250e3, fmax: 22000, vmax: 34, drive: 'rwd', grip: 0.92, steer: 0.5, sus: 0.75, age: 'old', price: 11000, cabZ: 1.72, box: { z0: 1.58, y0: 1.18 },
    prof: { noseH: 1.48, hoodH: 1.52, beltH: 1.56, deckH: 1.12, tailH: 1.12, ws: 3.1, rf: 2.9, rr: 1.8, rg: 1.76, cabH: 2.85, seatY: 1.02 },
    lamp: { hs: 'truckStack', ts: 'roundTriple', gs: 'truckSlots', f: { hw: 0.44, hh: 0.3, hy: 0.4, turn: 'out', drl: 'none' }, r: { k: 'bumper' }, g: { w: 0.26, h: 0.5, y: 0.2 } },
  },
  dump: {
    name: 'Rockhauler', cls: 'Truck', mass: 9000, L: 7.0, W: 2.45, H: 3.0, clear: 0.38, wheelR: 0.56, wheelW: 0.36, wb: 3.9, track: 2.02, doors: 2,
    power: 290e3, fmax: 27000, vmax: 32, drive: 'awd', grip: 0.95, steer: 0.5, sus: 0.7, age: 'old', price: 15000, cabZ: 1.62, bed: { rail: 2.6, wall: 0.22, z0: 1.48, head: true },
    prof: { noseH: 1.56, hoodH: 1.6, beltH: 1.64, deckH: 1.5, tailH: 2.6, ws: 2.92, rf: 2.72, rr: 1.74, rg: 1.68, cabH: 2.92, seatY: 1.1 },
    lamp: { hs: 'twinRoundBlack', ts: 'roundPair', gs: 'truckMesh', f: { hw: 0.46, hh: 0.24, hy: 0.48, turn: 'out', drl: 'none' }, r: { k: 'bumper' }, g: { w: 0.27, h: 0.56, y: 0.12 } },
  },  // heavy machinery (only found parked at the roadworks; the body you see is the machine's own rig, see machines.js)
  excavator: {
    name: 'Digmaster 320', cls: 'Truck', base: 'dump', rig: 'excavator', seat: [-0.72, 2.02, 0.5, 0.86], fixedColor: 0xf2b705, mass: 16000, L: 5.0, W: 2.8, H: 3.4, clear: 0.32, wheelR: 0.39, wheelW: 0.6, wb: 3.3, track: 2.18,
    power: 110e3, fmax: 52000, vmax: 6.5, drive: 'awd', grip: 1.35, steer: 0.62, sus: 0.6, price: 60000, bed: null, com: 1.0, noDealer: true, tough: 2.2,
  },
  dozer: {
    name: 'Shovemaster D6', cls: 'Truck', base: 'dump', rig: 'dozer', seat: [0, 1.95, -0.85, 0.86], fixedColor: 0xf2b705, mass: 18000, L: 5.2, W: 3.0, H: 3.4, clear: 0.32, wheelR: 0.39, wheelW: 0.6, wb: 3.5, track: 2.38,
    power: 150e3, fmax: 70000, vmax: 6, drive: 'awd', grip: 1.45, steer: 0.6, sus: 0.6, price: 55000, bed: null, com: 0.95, noDealer: true, tough: 2.4,
  },
  roller: {
    name: 'Flatliner', cls: 'Truck', base: 'dump', rig: 'roller', seat: [0, 1.8, -0.55, 0.86], fixedColor: 0xf2b705, mass: 11000, L: 5.0, W: 2.2, H: 3.4, clear: 0.3, wheelR: 0.7, wheelW: 0.5, wb: 3.0, track: 1.7,
    power: 80e3, fmax: 34000, vmax: 5.5, drive: 'awd', grip: 1.2, steer: 0.55, sus: 0.6, price: 40000, bed: null, com: 0.95, noDealer: true, tough: 2,
  },
};
// resolve variants
for (const k in CAR_TYPES) {
  const t = CAR_TYPES[k]; t.key = k;
  if (t.base) { const b = CAR_TYPES[t.base]; for (const p in b) if (t[p] === undefined && p !== 'key' && p !== 'price') t[p] = b[p]; }
}
// traffic mix (weights)
export const TRAFFIC_MIX = [['sedan', 22], ['hatch', 16], ['suv', 13], ['taxi', 10], ['van', 6], ['muscle', 4], ['sports', 3], ['coupe', 5], ['luxury', 4], ['wagon', 6], ['ev', 6], ['classic', 2], ['minivan', 7], ['pickup', 8], ['pickupS', 5], ['boxtruck', 4], ['dump', 2]];
export const PARKED_MIX = [['sedan', 18], ['hatch', 15], ['suv', 13], ['muscle', 8], ['sports', 8], ['van', 4], ['super', 3], ['taxi', 3], ['coupe', 6], ['luxury', 5], ['wagon', 6], ['ev', 6], ['classic', 4], ['minivan', 6], ['pickup', 6], ['pickupS', 5]];
// what the dealership sells, cheapest first
export const DEALER_LIST = ['hatch', 'pickupS', 'taxi', 'sedan', 'wagon', 'minivan', 'van', 'pickup', 'suv', 'boxtruck', 'coupe', 'ev', 'dump', 'muscle', 'luxury', 'classic', 'sports', 'super', 'heli', 'volt', 'phantom'];
export const HELI_ROUND = { n: 120, price: 300, start: 2 }; // minigun: 120 bullets a round, 2 rounds with the helicopter

export const WANTED = {
  thresholds: [0, 12, 55, 130, 240, 400], // heat needed for 1..5 stars
  copsPerStar: [0, 1, 2, 3, 4, 6],
  loseTime: [0, 9, 13, 17, 22, 28],        // seconds unseen to drop a star
};

// police career: ranks by arrests, pay multiplier, and which cruiser the rank gets
export const POLICE_RANKS = [
  { name: 'Officer', at: 0, pay: 1, car: 'police' },
  { name: 'Senior Officer', at: 5, pay: 1.15, car: 'police' },
  { name: 'Sergeant', at: 12, pay: 1.3, car: 'policeSUV' },
  { name: 'Lieutenant', at: 22, pay: 1.45, car: 'policeSUV' },
  { name: 'Captain', at: 35, pay: 1.6, car: 'policeSUV' },
  { name: 'Commander', at: 50, pay: 1.8, car: 'policeGT' }, // three ranks after the Utility: the Pursuit GT
  { name: 'Deputy Chief', at: 68, pay: 2.0, car: 'policeGT' },
  { name: 'Assistant Chief', at: 90, pay: 2.2, car: 'policeGT' },
  { name: 'Chief of Police', at: 115, pay: 2.4, car: 'policeGT' },
  { name: 'Commissioner', at: 145, pay: 2.6, car: 'policeGT', heli: 'policeHeli' }, // four after that: the police helicopter
];

// Lost Angels EMS: same pay steps as the police (so a shift pays the same), counted in patients delivered
export const MEDIC_RANKS = [
  { name: 'EMT', at: 0, pay: 1 }, { name: 'Paramedic', at: 5, pay: 1.15 }, { name: 'Senior Paramedic', at: 12, pay: 1.3 },
  { name: 'Flight Medic', at: 20, pay: 1.45, heli: 'medHeli' }, // the air ambulance (no gun, ever)
  { name: 'Lead Paramedic', at: 32, pay: 1.6, heli: 'medHeli' }, { name: 'EMS Captain', at: 48, pay: 1.8, heli: 'medHeli' }, { name: 'Chief of EMS', at: 70, pay: 2.0, heli: 'medHeli' },
];

export const DEFAULT_SETTINGS = {
  quality: 'high', time: 'dynamic', dayMinutes: 24, volume: 0.8, music: 0.45, sfx: 1,
  sens: 1, invertY: false, units: 'mph', fov: 62, showFps: false, radio: true, touch: 'auto', fps: 'auto', season: 'auto', raytrace: 'auto', sunrays: 'auto', // fps: auto = 30 on Low on phones / tablets, 60 otherwise
};

// Weapons (teen rating: hits knock people out, nobody gets hurt for real). dmg is per bullet/pellet against 100 health.
export const WEAPONS = {
  fists: { name: 'Fists', key: 'fists', slot: 1, melee: true, dmg: 24, range: 1.5, rate: 0.42, price: 0 },
  bat: { name: 'Baseball Bat', key: 'bat', slot: 2, melee: true, dmg: 48, range: 2.0, rate: 0.62, price: 150, desc: 'Home-run swing. Knocks props flying.' },
  pistol: { name: 'Pistol', key: 'pistol', slot: 3, dmg: 28, rate: 0.26, spread: 0.012, range: 130, mag: 12, start: 48, ammo: [24, 60], price: 350, auto: false, desc: 'Reliable sidearm. 12-round magazine.' },
  smg: { name: 'SMG', key: 'smg', slot: 4, dmg: 15, rate: 0.075, spread: 0.032, range: 90, mag: 30, start: 120, ammo: [60, 90], price: 900, auto: true, desc: 'Sprays fast. Great up close.' },
  shotgun: { name: 'Pump Shotgun', key: 'shotgun', slot: 5, dmg: 14, pellets: 8, rate: 0.85, spread: 0.075, range: 45, mag: 6, start: 24, ammo: [12, 80], price: 1250, auto: false, desc: 'Eight pellets per shell. Short range.' },
  rifle: { name: 'Assault Rifle', key: 'rifle', slot: 6, dmg: 25, rate: 0.11, spread: 0.014, range: 170, mag: 30, start: 120, ammo: [60, 140], price: 2200, auto: true, desc: 'Accurate and full-auto.' },
  // heavy stuff. carDmg: damage to a car per hit (cars have 1000 health). throw: lobbed from the hand. pool: shares another weapon's ammo
  sniper: { name: 'Sniper Rifle', key: 'sniper', slot: 7, dmg: 120, carDmg: 255, rate: 1.25, spread: 0.0006, range: 480, mag: 5, start: 15, ammo: [10, 200], cap: 200, reload: 2.3, price: 3500, auto: false, scope: true, desc: 'Scoped and deadly at range. Four hits total a car.' },
  rpg: { name: 'RPG-7', key: 'rpg', slot: 8, rocket: { speed: 62, vmax: 95, acc: 120, grav: 0, range: 340 }, blast: 'rpg', rate: 0.6, range: 340, mag: 1, start: 3, ammo: [1, 200], cap: 20, reload: 1.9, price: 6000, auto: false, desc: 'Fast, far and one-shots any car. $200 a rocket.' },
  bazooka: { name: 'Bazooka', key: 'bazooka', slot: 9, rocket: { speed: 38, vmax: 46, acc: 30, grav: 0.7, range: 170 }, blast: 'bazooka', rate: 0.6, range: 170, mag: 1, start: 3, ammo: [1, 150], cap: 20, reload: 1.5, price: 4000, auto: false, desc: 'Slower rockets with less reach. Still one-shots cars. $150 a rocket.' },
  gl: { name: 'Grenade Launcher', key: 'gl', slot: 0, lob: 33, blast: 'grenade', pool: 'grenade', rate: 0.55, range: 120, mag: 6, start: 6, ammo: [1, 100], cap: 25, reload: 2.6, price: 3000, auto: false, desc: 'Lobs grenades much further than you can throw. Uses your grenades.' },
  grenade: { name: 'Grenades', key: 'grenade', slot: 'Minus', throw: 17, blast: 'grenade', fuse: 2.5, rate: 0.8, range: 40, mag: 0, start: 1, ammo: [1, 100], cap: 25, price: 100, auto: false, desc: 'Pull the pin, throw, 2.5 seconds later: boom. $100 each.' },
  c4: { name: 'C-4', key: 'c4', slot: 'Equal', throw: 11, blast: 'c4', sticky: true, rate: 0.6, range: 25, mag: 0, start: 1, ammo: [1, 400], cap: 10, price: 400, auto: false, desc: 'Sticks to anything. Detonate with [B]. Totals any car, huge blast. $400 a charge.' },
};
export const WEAPON_ORDER = ['fists', 'bat', 'pistol', 'smg', 'shotgun', 'rifle', 'sniper', 'rpg', 'bazooka', 'gl', 'grenade', 'c4'];
export const THROWN = { grenade: true, c4: true };
export const ARMOR_PRICE = 250;
