// Big Steal Car — entry point: Altekz intro + loading, renderer/post, game state, simulation loop.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { DEFAULT_SETTINGS, PAINT, TRAFFIC_MIX, PARKED_MIX, CITY, CAR_TYPES } from './config.js';
import { $, clamp, damp, R, isTouch, fmtMoney } from './util.js';
import { setAnisotropy, setTexQuality } from './textures.js';
import { World } from './world.js';
import { Props } from './props.js';
import { Environment } from './sky.js';
import { CarFactory, Wheels } from './cars.js';
import { Vehicle, collideCars } from './vehicle.js';
import { HumanRenderer, Character } from './humans.js';
import { Peds, randomLook } from './peds.js';
import { Player } from './player.js';
import { TrafficDriver, PoliceDriver, Population, AutopilotDriver, AUTOPILOT_MODES, MOODS, pickMood } from './ai.js';
import { Wanted, Missions, Pickups, Stunts } from './gameplay.js';
import { Effects } from './effects.js';
import { HUD } from './hud.js';
import { AudioEngine } from './audio.js';
import { Input } from './input.js';
import { CameraRig } from './camera.js';
import { UI } from './ui.js';
import { Weapons } from './weapons.js';
import { Explosives } from './explosives.js';
import { Destruct } from './destruct.js';
import { Debris } from './debris.js';
import { CarMods } from './carmods.js';
import { Metro } from './train.js';
import { Medic } from './medic.js';
import { Heli } from './heli.js';
import { Phone } from './phone.js';
import { Season } from './season.js';
import { RayTracePass, patchGloss } from './raytrace.js';
import { GasStations } from './gas.js';
import { Interiors } from './interiors.js';
import { Machines } from './machines.js';
import { CityLife } from './life.js';
import { SunRaysPass } from './sunrays.js';
import { warmSoftBody, setCarTypes } from './softbody.js';
// one constructor for anything with an engine: helicopters get their own class (usable with \`new\`)
function AnyVehicle(game, type, ...a) { return CAR_TYPES[type] && CAR_TYPES[type].heli ? new Heli(game, type, ...a) : new Vehicle(game, type, ...a); }
import { Showcase, Dealer, PoliceJob } from './career.js';

const V3 = THREE.Vector3;
const pickWeighted = (list) => { const tot = list.reduce((s, [, w]) => s + w, 0); let r = Math.random() * tot; for (const [k, w] of list) { r -= w; if (r <= 0) return k; } return list[0][0]; };

const GradeShader = {
  uniforms: { tDiffuse: { value: null }, uVig: { value: 0.9 }, uSat: { value: 1.12 }, uDesat: { value: 0 }, uFlash: { value: 0 }, uFade: { value: 1 }, uTint: { value: new THREE.Vector3(1, 1, 1) }, uContrast: { value: 1.06 } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
  fragmentShader: `uniform sampler2D tDiffuse; uniform float uVig, uSat, uDesat, uFlash, uContrast, uFade; uniform vec3 uTint; varying vec2 vUv;
    void main(){ vec4 c = texture2D(tDiffuse, vUv); vec3 col = c.rgb; float l = dot(col, vec3(0.299,0.587,0.114));
      col = mix(vec3(l), col, uSat); col = (col - 0.5) * uContrast + 0.5; col = mix(col, vec3(l) * uTint, uDesat);
      vec2 d = vUv - 0.5; col *= 1.0 - dot(d, d) * uVig; col += uFlash; col *= uFade; gl_FragColor = vec4(clamp(col, 0.0, 1.0), c.a); }`,
};

class Game {
  constructor() {
    this.settings = { ...DEFAULT_SETTINGS, ...(JSON.parse(localStorage.getItem('bsc_settings') || '{}')) };
    const sv = JSON.parse(localStorage.getItem('bsc_save_v1') || '{}');
    this.cash = sv.cash ?? 250; this.save = { done: sv.done || {}, tutDone: !!sv.tutDone, weapons: sv.weapons || {}, garage: sv.garage || [], cop: sv.cop || null, medic: sv.medic || null, heliAmmo: sv.heliAmmo || 0 }; this.Vehicle = AnyVehicle; this.npcs = []; this.touch = false; this.fsAsked = false;
    this.stats = { earned: 0, missions: 0, stolen: 0, topSpeed: 0, dist: 0, longestJump: 0, maxAir: 0, bestDrift: 0, knocked: 0, lights: 0, escapes: 0, busted: 0, ko: 0, ...(sv.stats || {}) };
    this.state = 'boot'; this.cars = []; this.playerCar = null; this.lastCar = null; this.lockControls = 0; this.cinematic = null; this.timeScale = 1;
    this.focus = new V3(0, 0, 0); this.night = 0; this.bustT = 0; this.carBustT = 0; this.t = 0; this.saveT = 0; this.tutorial = 0; this.tutT = 0; this.frameN = 0;
    this.trafficTarget = 11; this.parkedTarget = 14; this.pedTarget = 20; this.colList = []; this.frustum = new THREE.Frustum(); this.projM = new THREE.Matrix4();
    window.__game = this;
  }

  // ======================= boot =======================
  async boot() {
    const intro = $('#intro'); requestAnimationFrame(() => requestAnimationFrame(() => intro.classList.add('show')));
    const t0 = performance.now(); const bar = $('#loadBar'), txt = $('#loadText');
    const progress = (p, label) => { bar.style.width = `${Math.round(p * 100)}%`; if (label) txt.textContent = label; };
    if (this.wantTouch() && !localStorage.getItem('bsc_settings')) this.settings.quality = 'medium';
    this.applyTouchMode();
    this.buildRenderer(); progress(0.02, 'Starting engines');
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(62, innerWidth / innerHeight, 0.2, 8000);
    this.env = new Environment(this.renderer, this.scene, this.settings);
    this.props = new Props(this.scene, null); this.world = new World(this.scene, this.props); this.props.setWorld(this.world);
    await this.world.build(progress);
    progress(0.84, 'Polishing the paint');
    this.carFactory = new CarFactory();
    { // fold-ready versions of the common cars (finely tessellated panels), so the first crash in each doesn't stutter
      setCarTypes(CAR_TYPES); const w = new Map(); for (const [k, n] of [...TRAFFIC_MIX, ...PARKED_MIX]) w.set(k, (w.get(k) || 0) + n); const keys = [...[...w].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k]) => k), 'police', 'volt']; // (the most common ones; rarer models get done on their first crash)
      const tw = performance.now(); for (let i = 0; i < keys.length; i++) { progress(0.84 + 0.05 * i / keys.length, 'Tuning the crumple zones'); try { warmSoftBody(this, keys[i]); } catch (e) { console.warn('soft warm', keys[i], e); } await new Promise((r) => setTimeout(r, 0)); }
      window.__warmMs = Math.round(performance.now() - tw); void tw;
    }
    this.wheels = new Wheels(this.scene); this.humans = new HumanRenderer(this.scene, 96); this.effects = new Effects(this.scene, this.world);
    // the reflection probe sees the static world (layer 2): buildings, streets, trees, lamps, sky, sea, clouds and the lights
    this.env.camPos = this.camera.position;
    const L2 = (o) => o.traverse((q) => q.layers.enable(2)); L2(this.world.root); L2(this.props.root);
    for (const o of [this.env.sky, this.env.sea, this.env.clouds, this.env.stars, this.env.moon, this.env.sun, this.env.hemi]) o.layers.enable(2);
    this.env.onProbe = (tex) => this.carFactory.setEnvMap(tex); if (this.env.probeReady) this.carFactory.setEnvMap(this.env.probeRT.texture);
    this.audio = new AudioEngine(); this.input = new Input(this.renderer.domElement);
    this.hud = new HUD(this); this.hud.buildMap();
    this.peds = new Peds(this); this.population = new Population(this);
    this.wanted = new Wanted(this); this.missions = new Missions(this); this.pickups = new Pickups(this); this.stunts = new Stunts(this);
    this.rig = new CameraRig(this.camera, this); this.rig.setMode('menu'); this.rig.blend = 1;
    this.props.onBreak = (rec, speed) => this.onPropBreak(rec, speed);
    this.weapons = new Weapons(this, this.save.weapons); this.explosives = new Explosives(this); this.destruct = new Destruct(this); this.debris = new Debris(this); this.carMods = new CarMods(this); this.autopilot = null;
    $('#carArms').addEventListener('click', () => { if (this.state === 'play' && this.playerCar && this.carMods.armed(this.playerCar)) this.openShop(null, 'arms'); });
    $('#apBtn').addEventListener('click', () => { if (this.state === 'play' && this.playerCar) this.autopilotMenu(this.playerCar); }); this.world.onBlast = (p, r, B) => this.destruct.blast(p, r, B); this.metro = new Metro(this); this.medic = new Medic(this, this.save.medic);
    // gun store clerks + one interior light that follows the player to the nearest store
    for (const st of this.world.specials.stores || []) { const c = new Character(this, { skin: 0xc68642, hair: 0x2b1b12, shirt: 0x2f6f3a, sleeve: 0xe9e4da, pants: 0x2b2d42, shoes: 0x222222 }, st.clerk[0], st.clerk[1], Math.PI); c.store = st; this.npcs.push(c); }
    this.showcase = new Showcase(this); this.dealer = new Dealer(this); this.police = new PoliceJob(this); this.phone = new Phone(this); this.season = new Season(this);
    { const dl = this.world.specials.dealer; if (dl) { const c = new Character(this, { skin: 0xf1c27d, hair: 0x3b2a1a, shirt: 0xf2f2f2, sleeve: 0x22252b, pants: 0x22252b, shoes: 0x111111 }, dl.clerk[0], dl.clerk[1], Math.PI); c.store = dl; this.npcs.push(c); } }
    { const hs = this.world.specials.hospital; if (hs && hs.desk) { const c = new Character(this, { skin: 0xc68642, hair: 0x1b1b1b, shirt: 0xf2f4f7, sleeve: 0xf2f4f7, pants: 0x1d3557, shoes: 0x111111 }, hs.desk[0] + 2.2, hs.desk[1] + 0.4, Math.PI); c.store = hs; this.npcs.push(c); } }
    { const ps = this.world.specials.police; if (ps && ps.desk) { const c = new Character(this, { skin: 0x8d5524, hair: 0x101830, shirt: 0x1b2a4a, sleeve: 0x1b2a4a, pants: 0x121a2e, shoes: 0x111111 }, ps.desk[0] + 2.3, ps.desk[1] + 0.4, Math.PI); c.store = ps; this.npcs.push(c); } }
    for (const st of this.world.specials.gas || []) { const c = new Character(this, { ...randomLook(), shirt: parseInt(st.color.slice(1), 16), sleeve: parseInt(st.color.slice(1), 16), coat: null, hat: 'cap', hatCol: parseInt(st.color.slice(1), 16), pack: false }, st.clerk[0], st.clerk[1], Math.PI); c.store = st; st.clerkCh = c; this.npcs.push(c); }
    this.gas = new GasStations(this); this.interiors = new Interiors(this); this.machines = new Machines(this); this.life = new CityLife(this);
    for (const st of this.world.specials.markets || []) { const c = new Character(this, { skin: 0xe0ac69, hair: 0x1b1b1b, shirt: 0xc1121f, sleeve: 0xc1121f, pants: 0x2b2d42, shoes: 0x222222 }, st.clerk[0], st.clerk[1], Math.PI); c.store = st; this.npcs.push(c); }
    this.storeLight = new THREE.PointLight(0xfff0d8, 0, 20, 1.4); this.scene.add(this.storeLight);
    // player + a starter car
    const start = this.startSpot();
    this.player = new Player(this, start.x, start.z, start.yaw); this.player.char.visible = false;
    this.headlight = new THREE.SpotLight(0xfff1d6, 0, 70, 0.62, 0.6, 1.4); this.scene.add(this.headlight, this.headlight.target);
    this.copLights = [new THREE.PointLight(0xff2020, 0, 26, 2), new THREE.PointLight(0x2050ff, 0, 26, 2)]; for (const l of this.copLights) this.scene.add(l);
    progress(0.9, 'Waking up the city');
    this.applySettings('all');
    this.ui = new UI(this);
    this.menuEnv(true);
    // seed the menu backdrop with traffic around downtown
    for (let i = 0; i < 9; i++) { const sp = this.population.spawnPoint(20, 220, false); if (sp) this.spawnTraffic(sp); }
    for (let i = 0; i < 12; i++) this.peds.spawn(20, 160);
    progress(0.96, 'Compiling shaders');
    await new Promise((r) => setTimeout(r, 0));
    try { this.renderer.compile(this.scene, this.camera); } catch (e) { /* not fatal */ }
    this.state = 'intro'; this.last = performance.now(); requestAnimationFrame((t) => this.frame(t));
    const wait = Math.max(0, 2600 - (performance.now() - t0)); await new Promise((r) => setTimeout(r, wait));
    progress(1, 'Ready'); intro.classList.add('ready');
    const go = () => {
      intro.removeEventListener('click', go); removeEventListener('keydown', go); this.audio.init(); this.audio.setVolume(this.settings.volume, this.settings.music); this.audio.menuMode = true;
      intro.classList.add('fadeText'); setTimeout(() => { intro.classList.add('out'); this.state = 'menu'; this.ui.showMenu(); }, 700); setTimeout(() => intro.remove(), 1800);
    };
    intro.addEventListener('click', go); addEventListener('keydown', go);
    addEventListener('resize', () => this.resize());
    document.addEventListener('pointerlockchange', () => { if (!document.pointerLockElement && this.state === 'play' && !this.touch && !this.ignoreUnlock && !this.lockOnKeyup && performance.now() - (this.resumedAt || 0) > 700) this.pause('map'); this.ignoreUnlock = false; }); // (a lock lost right after resuming is the browser, not the player)
    document.addEventListener('visibilitychange', () => { if (document.hidden && this.state === 'play') this.pause('map'); });
    this.renderer.domElement.addEventListener('click', () => { if (this.state === 'play') this.input.lock(); });
    this.input.touch = this.touch; this.input.onFullscreenBtn = () => this.toggleFullscreen();
    for (const ev of ['fullscreenchange', 'webkitfullscreenchange']) document.addEventListener(ev, () => setTimeout(() => this.resize(), 60));
    document.addEventListener('pointerlockerror', () => { if (this.state === 'play' && !this.touch) this.hud.help('Click the game to take back the mouse.', 2.5); }); // (Chrome refuses a re-lock right after you pressed Esc)
    addEventListener('keyup', (e) => { if (this.lockOnKeyup && (e.code === 'Escape' || e.code === 'KeyP')) { this.lockOnKeyup = false; if (this.state === 'play') this.input.lock(); } });
    addEventListener('keydown', (e) => { if (this.state === 'shop' && (e.code === 'Escape' || ((e.code === 'KeyF' || e.code === 'KeyE') && this.shopKind !== 'auto' && this.shopKind !== 'phone') || (e.code === 'KeyT' && this.shopKind === 'arms') || (e.code === 'KeyP' && this.shopKind === 'phone')) && !e.repeat) { e.preventDefault(); this.closeShop(); return; } if (this.state === 'paused' && (e.code === 'Escape' || e.code === 'KeyP') && !e.repeat) { e.preventDefault(); this.resume(true); } else if (this.state === 'paused' && e.code === 'KeyM' && this.ui.curTab !== 'map') this.ui.tab('map'); });
  }

  // ---------- touch + full screen ----------
  wantTouch() { const q = new URLSearchParams(location.search).get('touch'); if (q === '1') return true; if (q === '0') return false; const t = this.settings.touch || 'auto'; return t === 'on' || (t === 'auto' && isTouch()); }
  applyTouchMode() {
    this.touch = this.wantTouch(); document.body.classList.toggle('touch', this.touch);
    if (this.input) { this.input.touch = this.touch; if (!this.touch && this.input.releaseTouches) this.input.releaseTouches(); }
    const t = $('#touch'); if (t) t.classList.toggle('hidden', !this.touch);
    document.body.classList.toggle('nofs', !this.canFullscreen());
  }
  canFullscreen() { const d = document, e = d.documentElement; return !!(e.requestFullscreen || e.webkitRequestFullscreen) && (d.fullscreenEnabled ?? d.webkitFullscreenEnabled ?? true) !== false; }
  isFullscreen() { return !!(document.fullscreenElement || document.webkitFullscreenElement); }
  // Full screen is asked for exactly once (the first Play tap) and from the on-screen button. If you leave it — edge
  // swipe, Esc, the browser's own button — the game never pulls you back in.
  goFullscreen() {
    const e = document.documentElement; const req = e.requestFullscreen || e.webkitRequestFullscreen; if (!req) return;
    try { const pr = req.call(e, { navigationUI: 'hide' }); if (pr && pr.then) pr.then(() => { try { const o = screen.orientation; if (o && o.lock) o.lock('landscape').catch(() => {}); } catch (err) { /* not supported */ } }).catch(() => {}); } catch (err) { /* refused */ }
  }
  exitFullscreen() { const d = document; const ex = d.exitFullscreen || d.webkitExitFullscreen; if (ex && this.isFullscreen()) { try { const pr = ex.call(d); if (pr && pr.catch) pr.catch(() => {}); } catch (err) { /* ignore */ } } }
  toggleFullscreen() { if (this.isFullscreen()) this.exitFullscreen(); else this.goFullscreen(); }
  firstPlayFullscreen() { if (this.touch && !this.fsAsked && this.canFullscreen() && !this.isFullscreen()) { this.fsAsked = true; this.goFullscreen(); } this.fsAsked = true; }

  buildRenderer() {
    // near-field cap for point/spot lights: a lamp a metre from a surface lights it like one ~2 m away instead of
    // blowing it out to pure white (cop flashers, headlights nosed up to another car)
    THREE.ShaderChunk.lights_pars_begin = THREE.ShaderChunk.lights_pars_begin.replace('max( pow( lightDistance, decayExponent ), 0.01 )', 'max( pow( lightDistance, decayExponent ), 3.0 )');
    patchGloss(); // (opaque surfaces tell the ray tracer how glossy they are)
    const canvas = $('#game');
    const r = this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', stencil: false });
    r.toneMapping = THREE.ACESFilmicToneMapping; r.toneMappingExposure = 0.7; r.outputColorSpace = THREE.SRGBColorSpace;
    r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFShadowMap; r.setSize(innerWidth, innerHeight);
    setAnisotropy(Math.min(this.settings.quality === 'low' ? 4 : 16, r.capabilities.getMaxAnisotropy())); setTexQuality(this.settings.quality); // (sharp road and walls at a glancing angle)
  }
  buildComposer() {
    const q = this.settings.quality; const samples = { low: 0, medium: 2, high: 4, ultra: 4 }[q];
    if (this.composer) this.composer.dispose();
    const rt = new THREE.WebGLRenderTarget(innerWidth, innerHeight, { type: THREE.HalfFloatType, samples });
    const rtMode = this.rtMode(), rays = this.sunRaysOn(); if (rtMode !== 'off' || rays) rt.depthTexture = new THREE.DepthTexture(innerWidth, innerHeight); // (the ray tracing and the sun rays both read this)
    this.composer = new EffectComposer(this.renderer, rt);
    const rp = new RenderPass(this.scene, this.camera), rpRender = rp.render.bind(rp);
    rp.render = (r, wb, rb, ...rest) => { this.sceneTarget = rb; return rpRender(r, wb, rb, ...rest); }; // (the composer swaps its two targets, so remember which one holds this frame's depth)
    this.composer.addPass(rp);
    this.rtPass = rtMode !== 'off' ? new RayTracePass(this, rtMode, q) : null; if (this.rtPass) this.composer.addPass(this.rtPass);
    this.raysPass = rays ? new SunRaysPass(this, q) : null; if (this.raysPass) this.composer.addPass(this.raysPass);
    this.bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth / 2, innerHeight / 2), 0.35, 0.55, 0.92); this.bloom.enabled = q !== 'low'; this.bloomFor(this.bloomNight || 0); // (right away: a menu rebuild while paused mustn't show the default glare)
    // bloom input is capped so a single scorching highlight (sun glint, a lamp in your face) can't flood the screen
    { const hp = this.bloom.materialHighPassFilter; hp.fragmentShader = hp.fragmentShader.replace('vec4 texel = texture2D( tDiffuse, vUv );', 'vec4 texel = texture2D( tDiffuse, vUv );\n\t\t\ttexel.rgb *= min( 1.0, 3.5 / max( luminance( texel.rgb ), 1e-4 ) );'); hp.needsUpdate = true; }
    this.composer.addPass(this.bloom); this.composer.addPass(new OutputPass());
    this.grade = new ShaderPass(GradeShader); this.composer.addPass(this.grade);
    this.composer.setPixelRatio(this.renderer.getPixelRatio()); this.composer.setSize(innerWidth, innerHeight);
  }
  sunRaysOn() { const v = this.settings.sunrays || 'auto'; return v === 'auto' ? this.settings.quality !== 'low' : v === 'on'; }
  // ray tracing: 'off' | 'refl' (reflections) | 'full' (reflections + ambient occlusion); auto = full on a desktop at High/Ultra
  rtMode() {
    const v = this.settings.raytrace || 'auto'; if (v !== 'auto') return v;
    const touchy = this.touch || (typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches);
    const q = this.settings.quality; return touchy || q === 'low' ? 'off' : q === 'medium' ? 'refl' : 'full';
  }
  bloomFor(night) { this.bloomNight = night; this.bloom.strength = 0.18 + night * 0.62; this.bloom.threshold = 3.2 - night * 2.25; this.bloom.radius = 0.5 + night * 0.25; }
  resize() { this.camera.aspect = innerWidth / innerHeight; this.camera.updateProjectionMatrix(); this.renderer.setSize(innerWidth, innerHeight); this.composer && this.composer.setSize(innerWidth, innerHeight); this.hud && this.hud.resize(); }
  fpsCap() { const f = this.settings.fps; if (f === 'auto' || f == null) return this.touch && this.settings.quality === 'low' ? 30 : 60; return +f || 0; }
  applySettings(key) {
    const s = this.settings; localStorage.setItem('bsc_settings', JSON.stringify(s));
    if (key === 'all' || key === 'quality') {
      const pr = { low: 0.7, medium: 1, high: Math.min(devicePixelRatio, 1.5), ultra: Math.min(devicePixelRatio, 2) }[s.quality];
      this.renderer.setPixelRatio(pr); this.renderer.shadowMap.enabled = s.quality !== 'low'; this.env.applyQuality(s.quality); this.buildComposer();
      this.trafficTarget = s.quality === 'low' ? 8 : 11; this.parkedTarget = s.quality === 'low' ? 10 : 14; this.pedTarget = s.quality === 'low' ? 13 : 20;
      this.scene.traverse((o) => { if (o.material) { const ms = Array.isArray(o.material) ? o.material : [o.material]; ms.forEach((m) => { m.needsUpdate = true; }); } });
    }
    if (key === 'season' && this.season) this.season.apply();
    if ((key === 'all' || key === 'time') && this.state !== 'menu' && this.state !== 'intro' && this.state !== 'boot') this.env.setTimeMode(s.time);
    if (key === 'touch') { this.applyTouchMode(); this.hud && this.hud.resize(); }
    if (key === 'raytrace' || key === 'sunrays' || (key === 'touch' && (this.settings.raytrace || 'auto') === 'auto')) this.buildComposer();
    if (key === 'all' || key === 'volume' || key === 'music') this.audio.setVolume(s.volume, s.music);
    if (key === 'showFps') this.hud.fpsEl.textContent = '';
  }
  menuEnv(on) { if (on) { this.env.mode = 'fixed'; this.env.hours = 17.25; this.env.envTimer = 99; } else { this.env.setTimeMode(this.settings.time); if (this.settings.time === 'dynamic') this.env.hours = 10.2; } }

  startSpot() {
    // the sidewalk next to a parking bay in Westwould, with a sports car waiting
    const W = this.world; let best = W.parkingSlots[0], bd = 1e9;
    for (const s of W.parkingSlots) { if (s.lot || Math.abs(Math.sin(s.yaw)) < 0.5) continue; const d = Math.hypot(s.x + 484, s.z + 330); if (d < bd) { bd = d; best = s; } } // (Westwould, a few blocks from the beach)
    const lx = Math.cos(best.yaw), lz = -Math.sin(best.yaw); // car's left
    let x = best.x + lx * 2.7, z = best.z + lz * 2.7; if (W.ground(x, z) < 0.1) { x = best.x - lx * 2.7; z = best.z - lz * 2.7; }
    return { x, z, yaw: best.yaw + Math.PI / 2, slot: best };
  }

  // ======================= flow =======================
  startPlay() {
    if (this.state !== 'menu') return;
    this.input.lock(); this.ignoreUnlock = false;
    this.state = 'loading'; this.ui.hideMenu(); this.ui.loading(true); this.audio.menuMode = false;
    setTimeout(() => {
      this.clearCity();
      const st = this.startSpot(); this.player.char.state = 'walk'; this.player.char.visible = true; this.player.char.pos.set(st.x, this.world.ground(st.x, st.z), st.z); this.player.char.yaw = st.yaw; this.player.health = 100;
      this.focus.copy(this.player.char.pos);
      this.starter = this.spawnParked(st.slot, 'sports', 0xd00000); this.starter.isStarter = true;
      for (const sl of this.world.parkingSlots) if (sl !== st.slot && Math.hypot(sl.x - st.slot.x, sl.z - st.slot.z) < 16) sl.used = true; // room to pull out
      this.menuEnv(false); this.env.update(0.016, this.focus, this.settings);
      for (let i = 0; i < this.trafficTarget; i++) { const sp = this.population.spawnPoint(30, 200, false); if (sp) this.spawnTraffic(sp); }
      for (let i = 0; i < 10; i++) this.population.parkTimer = 0, this.population.update(0.01);
      for (let i = 0; i < this.pedTarget; i++) this.peds.spawn(12, 140);
      this.rig.setMode('foot'); this.rig.blend = 1; this.rig.yaw = st.slot.yaw + 0.35; this.rig.pitch = 0.12;
      try { this.renderer.compile(this.scene, this.camera); } catch (e) { /* ignore */ }
      setTimeout(() => {
        this.ui.loading(false); this.hud.show(true); this.hud.shownCash = this.cash; this.state = 'play'; this.tutorial = this.save.tutDone ? 99 : 0; this.tutT = 0.5;
        this.applyTouchMode();
        if (this.save.tutDone) this.hud.help(`Welcome back to ~y~Lost Angels~w~. You have ~g~${fmtMoney(this.cash)}~w~.`, 4);
      }, 900);
    }, 500);
  }
  clearCity() { for (const c of [...this.cars]) this.removeCar(c, true); this.peds.clear(); this.playerCar = null; this.lastCar = null; this.wanted.clear(true); this.missions.abort(); }
  pause(tab) { if (this.state !== 'play') return; this.state = 'paused'; this.input.unlock(); this.releaseTouches(); this.ui.openPause(tab); this.audio.ui(); }
  resume(byKey = false) { if (this.state !== 'paused') return; this.ui.closePause(); this.state = 'play'; this.input.hits.clear(); this.input.keys.clear(); this.releaseTouches(); this.last = performance.now(); this.resumedAt = performance.now(); if (byKey) this.lockOnKeyup = true; else this.input.lock(); }
  releaseTouches() { if (this.input && this.input.releaseTouches) this.input.releaseTouches(); }
  quitToMenu() {
    this.ui.closePause(); this.hud.show(false); $('#touch').classList.add('hidden'); this.missions.abort(); this.police.offDuty(true); this.wanted.clear(true); this.saveGame();
    if (this.playerCar) this.exitCar(true); this.player.char.visible = false; this.state = 'menu'; this.audio.menuMode = true; this.rig.setMode('menu'); this.rig.blend = 1; this.menuEnv(true);
    this.focus.set(0, 0, 0); this.ui.showMenu(); this.cinematic = null; this.timeScale = 1; this.grade.uniforms.uDesat.value = 0;
  }
  // ---- the roadster's autopilot ----
  autopilotMenu(car) {
    if (this.autopilot) { this.stopAutopilot('~y~Autopilot off.'); return; }
    if (car.typeKey !== 'volt') { this.hud.help('Autopilot is a ~y~Voltaic Roadster~w~ option.', 2.5); return; }
    if (!(car.mods && car.mods.autopilot)) { this.hud.help('No autopilot fitted. ~o~Lost Angels Customs~w~ installs it for ~g~$7,500~w~.', 3); return; }
    this.openShop(null, 'auto');
  }
  startAutopilot(dest, mode) {
    const car = this.playerCar; if (!car || !dest) return false;
    this.autopilot = new AutopilotDriver(this, car, dest, mode); this.autopilotMode = mode; this.hud.waypoint = [dest[0], dest[1]]; this.hud.routeCache = null;
    this.hud.help(`~b~Autopilot~w~ (${AUTOPILOT_MODES[mode].name}) engaged. ${this.touch ? 'Touch the pedals or steering' : 'Steer, brake or press ~y~[Shift]+[A]~w~'} to take over.`, 4); this.audio.chime && this.audio.chime(); return true;
  }
  stopAutopilot(msg) { const ap = this.autopilot; this.autopilot = null; this.apWhy = msg || 'silent'; if (ap && ap.car) { ap.car.signal = null; ap.car.hazard = false; } if (msg) this.hud.help(msg, 2.5); }
  saveGame() { localStorage.setItem('bsc_save_v1', JSON.stringify({ cash: this.cash, stats: this.stats, done: this.save.done, tutDone: this.save.tutDone, weapons: this.weapons ? this.weapons.save() : this.save.weapons, garage: this.save.garage, cop: this.save.cop, medic: this.save.medic, heliAmmo: this.save.heliAmmo || 0 })); }
  openShop(st, kind = 'guns') { if (this.state !== 'play') return; this.state = 'shop'; this.shopStore = st; this.shopKind = kind; this.hud.prompt(''); this.input.unlock(); this.releaseTouches(); this.ui.openShop(kind); if (kind === 'guns') this.audio.register(); else this.audio.ui(); }
  closeShop() { if (this.state !== 'shop') return; this.ui.closeShop(); this.state = 'play'; this.input.hits.clear(); this.input.keys.clear(); this.releaseTouches(); this.last = performance.now(); this.input.lock(); this.saveGame(); }
  addCash(n, why) { if (!n) return; this.cash = Math.max(0, this.cash + n); if (n > 0) this.stats.earned += n; this.hud.cashDelta(n); void why; }

  // ======================= spawning =======================
  spawnTraffic(sp, forced) {
    const type = forced || pickWeighted(TRAFFIC_MIX); const car = new Vehicle(this, type, R.pick(PAINT), sp.x, sp.z, sp.yaw);
    car.role = 'traffic'; car.driver = 'ai'; car.ai = new TrafficDriver(this, car, sp.a, sp.b, sp.li).setMood(pickMood()); car.vel.copy(car.fwd).multiplyScalar(7);
    const ch = new Character(this, randomLook(!!(this.season && this.season.on)), sp.x, sp.z, sp.yaw); if (ch.slot != null) { ch.seatIn(car); car.driverChar = ch; } else ch.dispose();
    this.cars.push(car); return car;
  }
  spawnParked(slot, type, color) {
    let t = type || pickWeighted(PARKED_MIX); if (!type && slot.lot) for (let k = 0; k < 6 && CAR_TYPES[t].L > 5.3; k++) t = pickWeighted(PARKED_MIX); /* lot bays are short */ const car = new Vehicle(this, t, color ?? R.pick(PAINT), slot.x, slot.z, slot.yaw + (Math.random() < 0.06 ? Math.PI : 0));
    car.role = 'parked'; car.slot = slot; slot.used = true; car.sleeping = false; this.cars.push(car); return car;
  }
  spawnPolice(sp, f = this.focus) {
    const toward = Math.atan2(f.x - sp.x, f.z - sp.z);
    const car = new Vehicle(this, 'police', 0, sp.x, sp.z, Math.abs(Math.atan2(Math.sin(toward - sp.yaw), Math.cos(toward - sp.yaw))) < 1.6 ? sp.yaw : sp.yaw + Math.PI);
    car.role = 'police'; car.driver = 'ai'; car.ai = new PoliceDriver(this, car); car.siren = true; car.vel.copy(car.fwd).multiplyScalar(14);
    const ch = new Character(this, { skin: R.pick([0xf1c27d, 0xc68642, 0x8d5524, 0xffdbac]), hair: 0x101830, shirt: 0x1b2a4a, pants: 0x121a2e, shoes: 0x111111 }, sp.x, sp.z, 0);
    if (ch.slot != null) { ch.seatIn(car); car.driverChar = ch; } else ch.dispose();
    this.cars.push(car); return car;
  }
  removeCar(car) {
    const i = this.cars.indexOf(car); if (i >= 0) this.cars.splice(i, 1);
    if (car.driverChar) { car.driverChar.dispose(); car.driverChar = null; }
    if (car.officer) this.peds.removeCop(car.officer);
    if (car.slot) car.slot.used = false;
    if (this.lastCar === car) this.lastCar = null;
    car.dispose();
  }

  // ======================= vehicles: enter / exit =======================
  enterCar(car) {
    const p = this.player; const wasPolice = car.role === 'police';
    if (car.driverChar) { // car-jack: the driver gets pulled out and runs off
      const ch = car.driverChar; car.driverChar = null;
      ch.state = 'walk'; ch.scale = 1; ch.pos.copy(car.pos).addScaledVector(car.left, car.ex + 1.1); ch.pos.y = this.world.ground(ch.pos.x, ch.pos.z); ch.yaw = Math.atan2(car.left.x, car.left.z);
      const mood = car.ai && car.ai.mood ? MOODS[car.ai.mood] : MOODS.calm;
      if (wasPolice) { ch.cop = true; ch.car = null; ch.brain = { mode: 'chase', speed: 4.9 }; this.peds.cops.push(ch); }
      else if (ch.criminal || Math.random() < (mood.fight || 0)) { var fighter = true; this.peds.adopt(ch, 0); ch.naughty = true; ch.health = 75; ch.brain.mode = 'carfight'; ch.brain.car = car; ch.brain.t = 0; ch.panic = 0; if (ch.criminal && Math.random() < 0.6) { ch.brain.mode = 'shootback'; ch.brain.t = 0; } } // (some people don't let go of their car that easily)
      else this.peds.adopt(ch, 5);
      if (wasPolice) this.wanted.crime(70, 'You stole a ~b~police car~w~!', { direct: true, type: 'copcar' });
      else this.wanted.crime(32, 'Car jacked in front of the ~b~police~w~!', { type: 'carjack', victim: fighter ? null : ch, x: car.pos.x, z: car.pos.z }); // (a fighter's busy fighting, not phoning it in)
    } else if (car !== this.lastCar && !car.owned) {
      if (car.machine) this.machines.stolen(car); // (the roadworks crew aren't happy)
      const alarm = !wasPolice && !car.machine && Math.random() < 0.35; if (alarm) this.audio.stealAlarm(car.pos);
      if (wasPolice) this.wanted.crime(50, 'You stole a ~b~police car~w~!', { type: 'copcar', x: car.pos.x, z: car.pos.z });
      else this.wanted.crime(14, 'The ~b~police~w~ saw you steal that car.', { type: alarm ? 'carjack' : 'theft', x: car.pos.x, z: car.pos.z });
    }
    if (!car.owned) { this.stats.stolen++; car.owned = true; }
    if (car.ai) car.ai = null; car.siren = false;
    car.role = 'player'; car.driver = 'player'; car.wake(); if (car.slot) { car.slot.used = false; car.slot = null; }
    this.playerCar = car; this.lastCar = car; p.char.seatIn(car, 1); p.char.visible = true;
    this.rig.setMode('car'); this.rig.yaw = Math.atan2(car.fwd.x, car.fwd.z); this.hud.vehicle(car.type.name); this.hud.prompt(''); this.audio.door();
    document.body.classList.add('driving'); this.releaseTouches();
    if (this.tutorial === 1) { this.tutorial = 2; this.tutT = 1.5; }
  }
  // a road-raging driver stops, gets out and comes for you
  fightOutOf(car) {
    const ch = car.driverChar; if (!ch) return; car.driverChar = null; car.ai = null; car.driver = null; car.role = 'parked'; car.ctrl.throttle = 0; car.ctrl.brake = 1; car.hazard = true;
    ch.state = 'walk'; ch.scale = 1; ch.pos.copy(car.pos).addScaledVector(car.left, car.ex + 1.1); ch.pos.y = this.world.ground(ch.pos.x, ch.pos.z);
    this.peds.adopt(ch, 0); ch.naughty = true; ch.health = 80; ch.brain.mode = 'fight'; ch.panic = 0; this.audio.doorSlam && this.audio.doorSlam(car.pos);
  }
  exitCar(silent) {
    const car = this.playerCar; if (!car) return; if (this.autopilot) this.stopAutopilot(); const ch = this.player.char; const sp = car.speed; car.signal = null;
    const W = this.world; let side = 1; let door = car.pos.clone().addScaledVector(car.left, car.ex + 0.6).addScaledVector(car.fwd, car.type.prof.ws - 0.7);
    if (W.insideBuilding(door.x, door.z, 0.4) || this.cars.some((c) => c !== car && Math.hypot(c.pos.x - door.x, c.pos.z - door.z) < c.ex + 0.3)) { side = -1; door = car.pos.clone().addScaledVector(car.left, -(car.ex + 0.6)); }
    if (W.insideBuilding(door.x, door.z, 0.4)) door = car.pos.clone().add(new V3(0, car.type.H, 0));
    ch.state = 'walk'; ch.scale = 1; ch.carT = null; ch.pos.set(door.x, Math.max(W.ground(door.x, door.z), door.y - car.comH), door.z); ch.vel.set(0, 0, 0); ch.yaw = Math.atan2(car.left.x * side, car.left.z * side);
    car.driver = null; car.role = 'parked'; car.ctrl.throttle = 0; car.ctrl.brake = 0; car.ctrl.steer = 0; car.ctrl.handbrake = false;
    this.playerCar = null; this.rig.setMode('foot'); this.rig.yaw = Math.atan2(car.fwd.x, car.fwd.z); document.body.classList.remove('driving'); this.releaseTouches();
    if (!silent && sp > 5) { // bail out!
      ch.knock(car.vel.clone().multiplyScalar(0.75).addScaledVector(car.left, 3 * side).add(new V3(0, 2.5, 0)), 0.8);
      if (sp > 14) this.player.hurt((sp - 14) * 2.5, 'bail');
    } else if (!silent) this.audio.door();
    this.stunts.endDrift(true);
  }

  // ======================= events =======================
  onImpact(car, other, impulse, point, normal, kind, vn = 0, vt = 0, col = null) {
    const p = point.clone(), n = normal.clone(); const now = this.t;
    const isPlayer = !!this.playerCar && (car === this.playerCar || other === this.playerCar); // (on foot, playerCar is null — and so is `other` for a wall)
    if (kind === 'prop') return;
    if (other && other.ai !== undefined && vn > 2.5) this.npcCollision(car, other);
    if (kind === 'ground') {
      if (vt > 4.5 && Math.random() < 0.3) { this.effects.sparksAt(p, 2, null, vt * 0.3, 0.8); if (isPlayer) this.scraping = 1; }
      if (vn > 7 && now - car.lastHit > 0.3) { car.lastHit = now; this.audio.crash(p, vn / 12); car.dent(p, n, (vn - 7) * 9, 1.4); if (isPlayer) this.rig.shake(vn * 0.03); }
      return;
    }
    if (vn < 2.2) { if (vt > 5 && isPlayer && Math.random() < 0.4) { this.effects.sparksAt(p, 2, null, 3, 0.7); this.scraping = 1; } return; }
    if (now - car.lastHit < 0.12) return; car.lastHit = now;
    if (kind === 'wall' && col && col.bld && vn > 8.5) this.destruct.wallHit(car, col, p, n, vn); // buildings give: hole, falling slab, debris, dust
    if (isPlayer && this.medic.patient) this.medic.bump(vn);
    const hard = clamp(vn / 14, 0, 1.5);
    this.effects.sparksAt(p, Math.round(4 + vn * 1.6), n, 3 + vn * 0.4);
    if (vn > 7) this.effects.debris(p, Math.round(vn * 0.5), car.color, n, 2 + vn * 0.2);
    if (vn > 9) this.audio.glass(p);
    this.audio.crash(p, hard);
    const dmg = (vn - 3) * 13 * (car.role === 'police' ? 0.7 : 1);
    car.dent(p, n, dmg * (other ? other.mass / (car.mass + other.mass) * 2 : 1), other ? 0.62 : car.hitR); // (another car: a bumper-sized impactor, so the dent stays where it hit)
    if (other && other.dent) other.dent(p, n.clone().negate(), dmg * (car.mass / (car.mass + other.mass)) * 2, 0.62);
    if (isPlayer) {
      this.rig.shake(hard * 0.5); if (vn > 6) this.stunts.crashed();
      const victim = car === this.playerCar ? other : car;
      // whose fault? The normal points from other toward car, so compare how fast each one was closing in.
      // Only blame the player when their car did most of the closing: parked, stopped or simply being
      // rammed (a cruiser boxing you in, a driver rear-ending you) is not a crime.
      // (the crash impulse is already applied, so undo it to get each car's speed just before contact)
      const pre = (c) => c.vel.dot(n) - (c === car ? 1 : -1) * impulse * c.invMass;
      const pc = this.playerCar, sgn = car === pc ? -1 : 1; const mine = sgn * pre(pc), theirs = victim ? -sgn * pre(victim) : 0;
      const atFault = mine > 2 && mine >= theirs * 0.8;
      if (victim && !atFault && theirs > 2) pc.shovedT = now; // knocked into whatever's next to us: not the player's doing either
      if (victim && victim.driver && atFault && now - (victim.hitByPlayer || -9) > 1.2) {
        victim.hitByPlayer = now;
        if (victim.role === 'police') this.wanted.crime(vn > 4 ? 40 : 15, 'Ramming the ~b~police~w~? Bold move.', { direct: true, type: 'rampolice', victim });
        else this.wanted.crime(vn > 5 ? 9 : 4, this.wanted.stars === 0 ? 'Reckless driving right in front of a ~b~cop~w~!' : null, { type: 'reckless', victim, x: p.x, z: p.z });
        if (victim.ai && victim.ai.honkT !== undefined) { victim.ai.honkT = 1; this.audio.honk(victim.pos, 0.8); }
        if (victim.ai && victim.ai.onHitByPlayer) victim.ai.onHitByPlayer(vn);
      }
    }
  }
  // a civilian driver who smashes into a cruiser gets chased (unless that cop is already busy)
  npcCollision(a, b) {
    const cop = a.role === 'police' ? a : b.role === 'police' ? b : null; const civ = cop === a ? b : a;
    if (!cop || !civ || civ.role !== 'traffic' || !civ.ai || civ.driver !== 'ai' || cop === this.playerCar || !cop.ai || cop.dead) return;
    if (cop.ai.suspect || (this.wanted.stars > 0 && !cop.ai.traffic)) return;
    if (cop.ai.setSuspect({ car: civ })) { civ.ai.flee(); if (Math.hypot(cop.pos.x - this.focus.x, cop.pos.z - this.focus.z) < 110) this.hud.help('A driver smashed into a ~b~cruiser~w~ and took off. ~b~Police pursuit!', 3); }
  }
  onPropBreak(rec, speed) {
    const p = new V3(rec.x, rec.y + 0.5, rec.z);
    if (rec.pole) { this.effects.sparksAt(new V3(rec.x, rec.y + 0.4, rec.z), 10, null, 4); this.audio.crash(p, 0.6); this.audio.glass(p); }
    else { this.audio.thud(p, 0.8); if (rec.kind === 'hydrant') for (let i = 0; i < 14; i++) this.effects.smokeAt(rec.x, rec.y + 0.6, rec.z, (Math.random() - 0.5) * 2, 4 + Math.random() * 3, (Math.random() - 0.5) * 2, 0.6, 0.95, 0.5, 1.3); }
    const near = this.playerCar && Math.hypot(this.playerCar.pos.x - rec.x, this.playerCar.pos.z - rec.z) < 8;
    if (near) {
      this.rig.shake(0.15);
      if (rec.pole) { this.stats.lights++; this.wanted.crime(rec.type === 'signal' ? 14 : 10, this.wanted.stars === 0 ? `A ~b~cop~w~ watched you flatten that ${rec.type === 'signal' ? 'traffic light' : 'streetlight'}!` : null, { type: 'vandal', x: rec.x, z: rec.z }); }
      else this.wanted.crime(rec.kind === 'hydrant' ? 4 : 1, null, { type: 'vandal', x: rec.x, z: rec.z });
    }
    void speed;
  }
  onPersonHit(ch, car, rel) {
    this.audio.thud(ch.pos, clamp(rel / 10, 0.3, 1.2));
    if (ch === this.player.char) { this.player.hurt((rel - 2.5) * 6.5, 'hit'); return; }
    if (car === this.playerCar && this.t - (car.shovedT || -9) > 1.5) {
      this.stats.knocked++; this.rig.shake(0.12);
      this.wanted.crime(ch.cop ? 45 : 20, ch.cop ? 'You flattened a ~b~cop~w~. That is a lot of paperwork.' : 'Watch the sidewalk! The ~r~cops~w~ saw that.', { direct: ch.cop, type: 'hitped', x: ch.pos.x, z: ch.pos.z, victim: ch }); // (on duty, running down a fleeing or armed suspect is police work)
      if (!ch.cop && this.medic.onDuty) this.medic.report(ch, 'Hit by a car');
      for (const h of this.peds.list) if (h !== ch && Math.hypot(h.pos.x - ch.pos.x, h.pos.z - ch.pos.z) < 18) { h.panic = 3; h.brain.flee = [h.pos.x - ch.pos.x, h.pos.z - ch.pos.z]; }
    }
  }
  onWrecked(car) {
    if (!car.isHeli && !car.burnt) this.explosives.ignite(car, 5 + Math.random() * 3); // totaled in a crash: the engine catches fire
    if (car.personal && car.garage) { car.garage.wrecked = true; this.saveGame(); } // (still yours: $200 to fix, here or at the dealer)
    if (car === this.playerCar) { this.hud.big(car.personal ? 'TOTALED' : 'WRECKED', car.personal ? `Repair it for $200: ${this.touch ? 'tap REPAIR' : 'press R'}.` : 'Engine destroyed. Find another ride.', 'wrecked', 2.6); this.audio.crash(car.pos, 1.2); }
    else if (car.personal) this.hud.help(`Your ~y~${car.type.name}~w~ got totaled. Walk up to it and press ~b~[F]~w~ to repair it for ~g~$200~w~.`, 4);
  }
  bustProgress(dt) { this.bustT += dt * 2; if (this.bustT > 2.4) this.busted(); }

  busted() {
    if (this.state !== 'play') return; this.state = 'busted'; this.cinematic = 'busted'; this.timeScale = 0.35; this.stats.busted++;
    const stars = Math.max(1, this.wanted.stars | 0); const fee = Math.min(this.cash, Math.max(100, Math.min(Math.round(this.cash * 0.1), 1500 * stars))); // 10% of your cash, capped at $1,500 a star
    this.hud.big('BUSTED', fee ? `Bail paid: ~r~-${fmtMoney(fee)}` : '', 'busted', 4.4); this.audio.busted(); this.missions.abort();
    for (const a of new Set(Object.values(this.weapons.ammo))) a.res = Math.floor(a.res / 2); this.weapons.armor = 0; // the cops keep half your ammo
    setTimeout(() => this.respawn('police', fee), 4300);
  }
  knockedOut(why) {
    if (this.state !== 'play') return; this.leaveRoom(true); this.state = 'ko'; this.cinematic = 'ko'; this.timeScale = 0.35; this.stats.ko++;
    this.weapons.armor = 0; const fee = Math.min(this.cash, 100); this.hud.big('KNOCKED OUT', `Hospital bill: ~r~-${fmtMoney(fee)}`, 'ko', 4.4); this.audio.knockout(); this.missions.abort();
    if (this.player.char.state === 'walk' && !this.playerCar) this.player.char.knock(new V3(0, 2, 0), 0.4);
    void why; setTimeout(() => this.respawn('hospital', fee), 4300);
  }
  // ---- going into a building through its door, and back out ----
  enterRoom(door) {
    if (this.indoor) return; if (this.wanted.stars > 0) { this.hud.help('The door is locked. Lose the ~r~cops~w~ first.', 2.5); this.audio.uiBack(); return; }
    const room = this.interiors ? this.interiors.roomFor(door) : this.world.roomFor(door.kind); if (!room) return; const ch = this.player.char; // (every door has its own room behind it)
    this.indoor = { door, room }; ch.pos.set(room.spawn[0], this.world.ground(room.spawn[0], room.spawn[1]), room.spawn[1]); ch.vel.set(0, 0, 0); ch.yaw = room.spawn[2];
    this.rig.yaw = room.spawn[2]; this.rig.pitch = 0.1; this.rig.blend = 1; this.setIndoorView(true);
    this.hud.areaEl.textContent = door.name; this.hud.areaT = 3; this.fade = 0;
  }
  leaveRoom(quiet = false) {
    if (!this.indoor) return; const { door } = this.indoor; this.indoor = null; this.setIndoorView(false); if (this.interiors) this.interiors.clear();
    if (quiet) return; const ch = this.player.char; ch.pos.set(door.x + door.nx * 0.4, this.world.ground(door.x + door.nx * 0.4, door.z + door.nz * 0.4), door.z + door.nz * 0.4); ch.vel.set(0, 0, 0); ch.yaw = Math.atan2(door.nx, door.nz);
    this.rig.yaw = ch.yaw; this.rig.blend = 1; this.fade = 0;
  }
  setIndoorView(on) {
    this.world.root.visible = !on; this.props.root.visible = !on; this.env.indoor = on;
    for (const o of [this.env.sky, this.env.sea, this.env.clouds, this.env.stars, this.env.moon]) if (o) o.visible = !on;
  }
  respawn(where, fee) {
    this.leaveRoom(true); if (this.metro.job) this.metro.endShift(); this.metro.dropRide(); if (this.medic.patient) { this.medic.patient = null; this.hud.waypoint = null; }
    if (this.playerCar) { const c = this.playerCar; this.exitCar(true); this.removeCar(c); }
    this.addCash(-fee); this.wanted.clear(true); this.peds.clear(); for (const c of [...this.cars]) if (c.role === 'police') this.removeCar(c);
    const s = this.world.specials[where]; const ch = this.player.char; ch.state = 'walk'; ch.visible = true; ch.scale = 1; ch.pos.set(s.x, this.world.ground(s.x, s.z), s.z); ch.yaw = s.yaw; ch.vel.set(0, 0, 0); ch.dizzy = 0;
    this.player.health = 100; this.bustT = 0; this.carBustT = 0; this.cinematic = null; this.timeScale = 1; this.state = 'play'; this.rig.setMode('foot'); this.rig.blend = 1; this.rig.yaw = s.yaw;
    this.hud.help(where === 'police' ? 'Released from ~b~LAPD~w~ custody. Try to keep a lower profile.' : 'Patched up at ~r~Lost Angels General~w~. Walk it off.', 4); this.saveGame();
  }

  // ======================= helpers =======================
  walkers() { const a = this._walk || (this._walk = []); a.length = 0; for (const h of this.peds.list) if (h.state === 'walk') a.push(h); for (const c of this.peds.cops) a.push(c); if (!this.playerCar && this.player && this.player.char.visible) a.push(this.player.char); return a; }
  playerTarget() {
    const o = this._pt || (this._pt = { x: 0, z: 0, vx: 0, vz: 0, lx: 0, lz: 0 }); const car = this.playerCar;
    if (car) { o.x = car.pos.x; o.z = car.pos.z; o.vx = car.vel.x; o.vz = car.vel.z; o.lx = car.left.x; o.lz = car.left.z; }
    else { const c = this.player.char; o.x = c.pos.x; o.z = c.pos.z; o.vx = c.vel.x; o.vz = c.vel.z; o.lx = 1; o.lz = 0; }
    return o;
  }
  inView(x, z, r = 3) { return this.frustum.intersectsSphere(new THREE.Sphere(new V3(x, 1.5, z), r)); }

  // ======================= simulation =======================
  physics(dt) {
    const n = Math.max(1, Math.ceil(dt / (1 / 120) - 0.01)); const h = dt / n; const cars = this.cars; const W = this.world; const list = this.colList;
    for (let s = 0; s < n; s++) {
      for (const c of cars) c.forces(h, W);
      for (const c of cars) c.staticContacts(h, W, list);
      for (let i = 0; i < cars.length; i++) for (let j = i + 1; j < cars.length; j++) { const a = cars[i], b = cars[j]; if (a.sleeping && b.sleeping) continue; collideCars(a, b, this); }
      for (const c of cars) c.groundContacts(h, W);
      for (const c of cars) c.integrate(h);
    }
    for (const c of cars) {
      c.age += dt;
      if (!c.driver && !c.sleeping && c.grounded === 4 && c.speed < 0.15 && c.angVel.lengthSq() < 0.03) { c.sleepT += dt; if (c.sleepT > 1.2) { c.sleeping = true; c.vel.set(0, 0, 0); c.angVel.set(0, 0, 0); } } else if (!c.sleeping) c.sleepT = 0;
      if (c.up.y < 0.3) c.upsideT += dt; else c.upsideT = 0;
      if (c.ai && c.upsideT > 3.5 && c.speed < 2 && (!this.inView(c.pos.x, c.pos.z, 3) || c.upsideT > 6)) c.flip(); // AI cars quietly right themselves
      if (c.pos.y < -6) { if (c.personal && c.garage && !c.garage.wrecked) { c.garage.wrecked = true; this.saveGame(); } if (c === this.playerCar) { this.exitCar(true); this.knockedOut('water'); } else this.removeCar(c); } // (a bought car that sinks can be fixed at the dealer)
    }
  }
  sim(dt) {
    const g = this; const inp = this.input; const play = this.state === 'play';
    this.t += dt; this.lockControls = Math.max(0, this.lockControls - dt);
    if (play) this.controls(dt);
    this.weapons.update(dt, play ? inp : null); this.explosives.update(dt); this.destruct.update(dt); this.gas && this.gas.update(dt); this.interiors && this.interiors.update(dt); this.machines && this.machines.update(dt); this.life && this.life.update(dt); this.debris.update(dt); this.carMods.update(dt); this.metro.update(dt); this.medic.update(dt); this.phone.update(dt); this.season.update(dt);
    if (play) { /* fallthrough */ }
    else if (this.playerCar) { const c = this.playerCar.ctrl; c.throttle = 0; c.brake = 0.5; c.handbrake = false; }
    // AI
    for (const car of this.cars) if (car.ai) car.ai.update(dt);
    this.physics(dt);
    // focus point
    if (this.state === 'menu' || this.state === 'intro') this.focus.set(-60, 0, -170);
    else if (this.indoor) this.focus.set(this.indoor.door.x, this.indoor.door.y, this.indoor.door.z); // (the city keeps going round the door while you're inside)
    else if (this.playerCar) this.focus.copy(this.playerCar.pos); else this.focus.copy(this.player.char.state === 'walk' ? this.player.char.pos : this.player.char.drawPos);
    if (this.state !== 'intro') { this.peds.update(dt); this.population.update(dt); }
    // wading out past the beach shelf: you can't swim
    if (play && !this.playerCar && !this.indoor && this.player.char.state === 'walk' && this.player.char.pos.y < -1.7) { this.hud.help("You can't swim! The lifeguards fished you out.", 3.5); this.knockedOut('water'); }
    if (play || this.state === 'busted' || this.state === 'ko') { this.wanted.update(dt); this.missions.update(dt); this.pickups.update(dt); this.stunts.update(dt); this.police.update(dt); }
    this.showcase.update(dt);
    // bust checks
    this.bustT = Math.max(0, this.bustT - dt);
    if (play && this.playerCar && this.wanted.stars > 0) {
      const car = this.playerCar;
      // only a car sitting on the road with cruisers right beside it (same level) is boxed in; hovering over them in a heli or flying car isn't
      const onRoad = !car.flying && car.grounded > 0 && (!car.isHeli || car.pos.y - this.world.ground(car.pos.x, car.pos.z) < 2.5);
      const pinned = onRoad && car.speed < 1.4 && this.cars.some((c) => c.role === 'police' && !c.dead && Math.abs(c.pos.y - car.pos.y) < 2.5 && Math.hypot(c.pos.x - car.pos.x, c.pos.z - car.pos.z) < 7.5);
      if (pinned) { this.carBustT += dt; if (this.carBustT > 1) this.hud.help(`~r~You're boxed in!~w~ Get moving! ${Math.max(0, 3.5 - this.carBustT).toFixed(1)}`, 0.2); if (this.carBustT > 3.5) this.busted(); } else this.carBustT = Math.max(0, this.carBustT - dt * 2);
    } else this.carBustT = 0;
    // world + lighting
    this.world.update(dt); { const qk = { low: 0.62, medium: 0.8, high: 1, ultra: 1.15 }[this.settings.quality] || 1; this.props.qualityK = qk; this.props.cullFar = (this.playerCar && this.playerCar.isHeli ? 720 : 470) * qk; } this.props.update(dt, this.world, this.focus);
    this.env.update(dt, this.focus, this.settings); if (this.season) this.season.fog();
    const night = this.env.night; if (Math.abs(night - this.night) > 0.004 || this.frameN < 3) { this.night = night; this.world.setNight(night); this.carFactory.setNight(night); }
    this.bloomFor(night);
    // per-car fx + visuals
    const cam = this.camera.position; let sirenD = 1e9, nearestCop = null; let scrape = this.scraping; this.scraping = 0;
    for (const car of this.cars) {
      car.syncVisual(dt);
      if (car.driverChar) car.driverChar.updateSeat(car);
      const d = Math.hypot(car.pos.x - cam.x, car.pos.z - cam.z);
      if (car.siren && (car.role === 'police' || car === this.playerCar || car.ems)) { if (d < sirenD) { sirenD = d; nearestCop = car; } }
      if (d < 130 && !car.sleeping) this.carFx(car, dt, d);
    }
    if (this.playerCar) { this.player.char.updateSeat(this.playerCar); }
    // lights: player headlight + police flashers
    const hl = this.headlight; const pc = this.playerCar;
    if (pc && night > 0.25 && pc.isHeli) { // helicopter: the light becomes a searchlight raking the ground ahead
      hl.position.copy(pc.pos).addScaledVector(pc.fwd, 1.8).addScaledVector(pc.up, -0.3); const gy = this.world.ground(pc.pos.x, pc.pos.z);
      hl.target.position.copy(pc.pos).addScaledVector(pc.fwd, 18 + Math.sin(this.t * 0.7) * 4).setY(gy); hl.target.updateMatrixWorld(); hl.intensity = 2600 * night; hl.distance = 180;
    } else if (pc && night > 0.25) {
      hl.distance = 70; hl.position.copy(pc.pos).addScaledVector(pc.fwd, pc.ez - 0.2).addScaledVector(pc.up, 0.25); hl.target.position.copy(pc.pos).addScaledVector(pc.fwd, 30).addScaledVector(pc.up, -2.5); hl.target.updateMatrixWorld();
      // keep the beam from glaring off anything nosed right up to the bumper: cap the light that reaches it
      let near = 30 * this.world.raycast(hl.position.x, hl.position.y, hl.position.z, hl.position.x + pc.fwd.x * 30, hl.position.y, hl.position.z + pc.fwd.z * 30, 0.6);
      for (const c of this.cars) { if (c === pc) continue; const dx = c.pos.x - hl.position.x, dz = c.pos.z - hl.position.z; const f = dx * pc.fwd.x + dz * pc.fwd.z; if (f < 0 || f > 30) continue; const l = Math.abs(dx * pc.left.x + dz * pc.left.z); if (l < c.ex + 1.5 + f * 0.25) near = Math.min(near, Math.max(0.5, f - c.ez)); }
      const want = 420 * night; this.hlI = damp(this.hlI ?? want, Math.min(want, 2.2 * Math.max(1, near) * Math.max(1, near)), 10, dt); hl.intensity = this.hlI;
    } else hl.intensity = 0;
    if (nearestCop && sirenD < 70) { const ph = Math.floor(this.t * 7) % 4; const p = nearestCop.pos.clone().addScaledVector(nearestCop.up, nearestCop.type.H - nearestCop.comH + 0.4); this.copLights[0].position.copy(p).addScaledVector(nearestCop.left, 0.5); this.copLights[1].position.copy(p).addScaledVector(nearestCop.left, -0.5); this.copLights[0].intensity = ph < 2 ? 50 + night * 150 : 0; this.copLights[1].intensity = ph >= 2 ? 50 + night * 150 : 0; } else for (const l of this.copLights) l.intensity = 0;
    // humans
    for (const ch of this.peds.list) this.humans.draw(ch); for (const ch of this.peds.cops) this.humans.draw(ch);
    for (const car of this.cars) if (car.driverChar) { car.driverChar.animate(dt); this.humans.draw(car.driverChar); }
    if (this.player && !this.metro.job && !this.metro.ride) { if (this.playerCar) this.player.char.animate(dt); this.humans.draw(this.player.char); } // (on a train shift you're in the cab)
    let nearStore = null, nsd = 50;
    for (const c of this.npcs) {
      const pc = this.player.char; const d = Math.hypot(pc.pos.x - c.pos.x, pc.pos.z - c.pos.z); c.speed = 0;
      if (d < 7 && !this.playerCar) c.faceToward(pc.pos.x - c.pos.x, pc.pos.z - c.pos.z, dt, 5); else c.faceToward(0, -1, dt, 2);
      if (d < 5 && !c.greeted) { c.greeted = true; c.wave = 1.2; } if (d > 12) c.greeted = false;
      c.animate(dt); this.humans.draw(c); if (c.store.light) { const sd = Math.hypot(this.focus.x - c.store.x, this.focus.z - c.store.z); if (sd < nsd) { nsd = sd; nearStore = c.store; } }
    }
    if (this.indoor) { const r = this.indoor.room; this.storeLight.position.set(...r.light); this.storeLight.intensity = r.kind === 'mansion' || r.kind === 'studio' ? 90 : r.unique ? 60 : 40; this.storeLight.distance = r.kind === 'studio' ? 40 : 28; }
    else if (nearStore && nearStore.light) { const big = nearStore === this.world.specials.dealer || nearStore.market; this.storeLight.position.set(...nearStore.light); this.storeLight.intensity = big ? 60 : 28; this.storeLight.distance = big ? 34 : 20; } else this.storeLight.intensity = 0;
    if (this.life) this.life.draw();
    this.weapons.postDraw(); this.humans.commit(dt); this.wheels.commit();
    this.effects.update(dt);
    // stats
    if (this.playerCar) { this.stats.topSpeed = Math.max(this.stats.topSpeed, this.playerCar.speed); this.stats.dist += this.playerCar.speed * dt; }
    // audio
    this.audio.update(dt, { lx: cam.x, lz: cam.z, car: this.state === 'play' || this.state === 'paused' ? this.playerCar : null, sirenDist: sirenD, stars: this.wanted.stars, horn: play && this.playerCar && inp.down('KeyH') && (!this.playerCar.type.lightbar || this.hornT > 0.3), radio: this.settings.radio, menu: this.state === 'menu' || this.state === 'intro', scrape });
    void g;
  }
  carFx(car, dt, dist) {
    const fx = this.effects; const t = car.type;
    car.fxAcc = (car.fxAcc || 0) + dt; const puff = car.fxAcc > 0.045; if (puff) car.fxAcc = 0;
    for (let i = 0; i < car.wheels.length; i++) {
      const w = car.wheels[i]; const key = (car.uid || (car.uid = Math.random() * 1e9 | 0)) * 4 + i;
      if (w.contact && w.slip > 3.2) {
        const rx = car.left.x, rz = car.left.z; fx.skid(key, w.cp.x, w.cp.y + 0.025, w.cp.z, rx, rz, t.wheelW, w.slip - 3);
        if (puff && w.slip > 5.5 && dist < 90) fx.smokeAt(w.cp.x, w.cp.y + 0.2, w.cp.z, car.vel.x * 0.15, 0.2, car.vel.z * 0.15, 1.1, 0.88, Math.min(0.5, (w.slip - 5) * 0.06), 1.8);
      } else fx.skid(key, 0, 0, 0, 0, 0, 0, 0);
    }
    if (car.bump && puff && car.speed > 5) for (let e = 0; e < 2; e++) { // a bumper hanging off one clip scrapes the road
      const b = car.bump[e]; if (!b.sag || b.sag < 0.3 || !b.tip) continue; const m = e ? car.model.bumperR : car.model.bumperF; if (!m || !m.visible) continue;
      const p = new V3(b.tip[0], b.tip[1], b.tip[2]).applyQuaternion(m.quaternion).add(m.position); p.y -= car.comH; p.applyQuaternion(car.quat).add(car.pos);
      if (p.y - this.world.ground(p.x, p.z) < 0.25) { fx.sparksAt(p, 3, null, 2 + car.speed * 0.15, 0.9); if (car === this.playerCar) this.scraping = 1; }
    }
    if (car.health < 420 && puff && Math.random() < 0.6) {
      const p = new V3(0, t.prof.hoodH - car.comH + 0.1, t.L * 0.32).applyQuaternion(car.quat).add(car.pos); const sh = car.health < 160 ? 0.18 : 0.6;
      fx.smokeAt(p.x, p.y, p.z, car.vel.x * 0.3, 1.2, car.vel.z * 0.3, 0.8, sh, 0.5, 2.4);
    }
  }
  // helicopters, the flying car and the roadster's tricks
  specialControls(dt, car) {
    const inp = this.input, t = car.type, c = car.ctrl;
    const up = inp.down('Space'), down = inp.down('KeyZ', 'ControlLeft', 'ControlRight') || ((car.isHeli || car.flying) && inp.down('ShiftLeft', 'ShiftRight'));
    c.lift = up && !down ? 1 : down && !up ? -1 : 0;
    if (car.isHeli) {
      c.handbrake = false;
      if (car.type.gun) car.gun(dt, inp.down('Mouse0') && this.lockControls <= 0);
      if (!this._heliTold) { this._heliTold = true; this.hud.help(this.touch ? 'Helicopter: hold ~y~UP~w~ to lift off, GAS / BRAKE tilt forward / back, the arrows turn. ~r~FIRE~w~ shoots the minigun.' : 'Helicopter: hold ~y~[Space]~w~ to climb, ~y~[Shift]~w~ to sink, [W][S] fly forward / back, [A][D] turn. Aim with the mouse, ~r~[LMB]~w~ fires the minigun.', 7); }
      return;
    }
    if (t.fly) { // double-tap Space: take off / land
      if (inp.hit('Space')) { if (this.t - (this._spaceT || -9) < 0.35) { if (car.setFlying(!car.flying)) { this.audio.beep(); this.hud.help(car.flying ? 'Flying! Hold ~y~' + (this.touch ? 'UP' : '[Space]') + '~w~ to climb, ~y~' + (this.touch ? 'DOWN' : '[Shift]') + '~w~ to sink. Double-tap again to land.' : 'Landing gear down.', 3); } this._spaceT = -9; } else this._spaceT = this.t; }
      if (car.flying) c.handbrake = false;
      else if (!this._flyTold) { this._flyTold = true; this.hud.help(`The ~y~${t.name}~w~ has no speed limiter. ${this.touch ? 'Double-tap DRIFT' : 'Double-tap [Space]'} to fly.`, 5); }
    }
    if (t.tricks) {
      if (inp.hit('KeyK')) car.hop() && this.audio.burst(800, 0.8, 0.25, 0.4);
      if (inp.hit('KeyU')) car.kickflip(-1) && this.audio.burst(900, 0.8, 0.3, 0.35);
      if (inp.hit('KeyO')) car.kickflip(1) && this.audio.burst(900, 0.8, 0.3, 0.35);
      if (inp.hit('KeyY')) { car.fan = !car.fan; this.audio.beep(); this.hud.help(car.fan ? 'Suction fan ~g~ON~w~: glued to the road.' : 'Suction fan off.', 1.6); }
      car.boostFuel = Math.min(1, (car.boostFuel ?? 1) + dt * 0.14);
      car.boosting = inp.down('KeyG') && car.boostFuel > 0.02 && !car.dead;
      if (car.boosting) { car.boostFuel = Math.max(0, car.boostFuel - dt * 0.33); if ((this._rkT = (this._rkT || 0) - dt) <= 0) { this._rkT = 0.12; this.audio.burst(320, 0.6, 0.2, 0.25); } }
      if (!this._trickTold) { this._trickTold = true; this.hud.help(this.touch ? 'Roadster: ~y~JUMP~w~ hops over traffic, ~y~◀ ▶~w~ kickflip, ~y~GRIP~w~ suction fan, ~y~BOOST~w~ rockets.' : 'Roadster: ~y~[K]~w~ jump · ~y~[U]~w~ / ~y~[O]~w~ kickflip left / right · ~y~[Y]~w~ suction fan · hold ~y~[G]~w~ rocket boost.', 7); }
    } else car.boosting = false;
  }
  controls(dt) {
    const inp = this.input; const p = this.player;
    if (inp.hit('Escape')) { this.pause('map'); return; }
    if (inp.hit('KeyP')) { this.phone.open(); return; }
    if (inp.hit('KeyM')) { this.pause('map'); return; }
    if (inp.hit('KeyV')) this.rig.view++;
    // testing: hold I and C together for $200,000
    if (inp.down('KeyI') && inp.down('KeyC') && inp.hit('KeyI', 'KeyC')) { this.addCash(200000); this.hud.help('~g~+$200,000~w~ test money (I + C).', 2.5); this.audio.chime && this.audio.chime(true); this.saveGame(); }
    if (this.settings.showFps) this.hud.fpsEl.textContent = `${Math.round(this.fps || 0)} fps · ${this.cars.length} cars · ${this.peds.list.length} peds`;
    if (this.playerCar) {
      const car = this.playerCar;
      // Shift+A: the roadster's autopilot menu (or switch it off)
      const cab = this.autopilot && this.autopilot.taxi && this.autopilot.car === car;
      if (cab) {
        if (car.dead) { this.stopAutopilot(); }
        else { this.autopilot.update(dt); if (this.autopilot.arrived) { this.phone.endRide(true); return; } if (inp.hit('Space') && this.lockControls <= 0) { this.phone.skipRide(); return; } }
        if (inp.hit('KeyF', 'KeyE') && this.lockControls <= 0) { this.exitCar(); return; }
        if (inp.hit('KeyQ')) this.hud.radio(this.audio.nextStation());
        return;
      }
      if (((inp.hit('KeyA') && inp.down('ShiftLeft', 'ShiftRight')) || inp.hit('TapAuto')) && !car.flying && !car.isHeli) { this.autopilotMenu(car); return; }
      if (this.autopilot && (this.autopilot.car !== car || car.dead)) this.stopAutopilot();
      if (this.autopilot) {
        const shift = inp.down('ShiftLeft', 'ShiftRight'), takeOver = Math.abs(inp.moveY) > 0.25 || (!shift && Math.abs(inp.moveX) > 0.25) || inp.down('Space');
        if (takeOver) this.stopAutopilot('You took the wheel. ~y~Autopilot off.');
        else { this.autopilot.update(dt); if (this.autopilot.arrived) { this.stopAutopilot('~g~You have arrived.~w~ Autopilot off.'); this.hud.waypoint = null; car.ctrl.brake = 1; car.ctrl.throttle = 0; } }
      }
      if (!this.autopilot) p.driveInput(dt, inp, car);
      this.carMods.controls(dt, inp, car); if (this.state !== 'play') return;
      if (inp.hit('KeyF', 'KeyE') && this.lockControls <= 0) { this.exitCar(); return; }
      if (inp.hit('KeyQ')) this.hud.radio(this.audio.nextStation());
      if (inp.hit('KeyH') && car.type.lightbar) { car.siren = !car.siren; car.sirenT = 0; this.audio.beep(); if (car.siren && !this._sirenTold) { this._sirenTold = true; this.hud.help('Lights and siren on. Traffic pulls over for you. Tap [H] again to switch them off, hold it for the horn.', 4); } }
      this.hornT = inp.down('KeyH') ? (this.hornT || 0) + dt : 0;
      if (inp.hit('Comma')) car.setSignal('L'); if (inp.hit('Period')) car.setSignal('R'); if (inp.hit('Slash')) car.hazard = !car.hazard;
      if (inp.hit('KeyR') && !car.isHeli) { if (car.dead && car.personal) this.dealer.repairWreck(car); else if (car.up.y < 0.6 || car.speed < 3) car.flip(); }
      this.specialControls(dt, car);
      if (car.dead && car.personal) this.hud.help(`Totaled. ${this.touch ? 'Tap ~y~REPAIR~w~' : 'Press [R]'} to repair it for ~g~$200~w~.`, 0.3);
      else if (car.upsideT > 1.5) this.hud.help(this.touch ? 'Tap [FLIP] to put your car back on its wheels.' : 'Press [R] to flip your car back over.', 0.3);
      if (inp.down('KeyH')) for (const h of this.peds.list) if (h.state === 'walk' && Math.hypot(h.pos.x - car.pos.x, h.pos.z - car.pos.z) < 14 && Math.random() < 0.02) { if (Math.random() < 0.5) h.wave = 1.2; else h.panic = 1.2; }
    } else if (this.metro.job || this.metro.ride) { /* on a train: Metro.drive / Metro.rideUpdate read the controls */ }
    else p.updateFoot(dt, inp);
    // tutorial hints
    this.tutT -= dt;
    if (this.tutorial < 99 && this.tutT <= 0) {
      const T = this.touch;
      if (this.tutorial === 0) { this.hud.help(`Welcome to ~y~Lost Angels~w~. That red ~y~${this.starter ? this.starter.type.name : 'car'}~w~ looks lonely. ${T ? 'Walk up to it with the left stick and tap [F]' : 'Walk up to it and press [F]'} to steal it.`, 7); this.tutorial = 1; this.tutT = 14; }
      else if (this.tutorial === 1) { if (!this.playerCar) { this.hud.help(T ? 'Tap [F] next to any car to steal it.' : 'Press [F] next to any car to steal it.', 4); this.tutT = 14; } }
      else if (this.tutorial <= 6) {
        const tips = T ? ['Hold ~g~GAS~w~ and ~r~BRAKE~w~ on the right, steer with the arrows on the left. Slide your thumb between them. ~y~DRIFT~w~ slides the car.',
          'Hit ~y~ramps~w~ and pull long ~b~drifts~w~ for cash. Cause trouble and a witness might ~y~call the cops~w~. Knock them out before they finish the call!',
          'Drive into a glowing marker to start a mission: ~y~R~w~ races, ~g~S~w~ stunt jumps, ~r~G~w~ getaways. Tap [❚❚] for the map.',
          'On foot: left stick to move (push to the edge to sprint), drag the right side to look. ~r~FIRE~w~ punches or shoots, ~y~AIM~w~ zooms in. Guns are sold at ~y~Blast Barn~w~ stores.',
          'Buy your own ride at ~y~Big Deal Autos~w~ (~y~$~w~ on the map), or join the ~b~police~w~ at the station front desk (~b~P~w~).']
          : ['[W] [S] drive and reverse, [A] [D] steer, hold [Space] to drift. [H] horn, [V] camera, [Q] radio.',
          'Hit ~y~ramps~w~ and pull long ~b~drifts~w~ for cash. Cause trouble and a witness might ~y~call the cops~w~. Knock them out before they finish the call!',
          'Drive into a glowing marker to start a mission: ~y~R~w~ races, ~g~S~w~ stunt jumps, ~r~G~w~ getaways. Press [M] for the map.',
          'Need firepower? Walk into a ~y~Blast Barn~w~ gun store (orange ~y~A~w~ on the map). Left click punches or shoots, right click aims.',
          'Buy your own ride at ~y~Big Deal Autos~w~ (~y~$~w~ on the map), or join the ~b~police~w~ at the station front desk (~b~P~w~).'];
        this.hud.help(tips[this.tutorial - 2], 7); this.tutorial++; this.tutT = 9;
      } else { this.tutorial = 99; this.save.tutDone = true; this.saveGame(); }
    }
  }
  frame(now) {
    requestAnimationFrame((t) => this.frame(t));
    // frame-rate cap (battery): skip display refreshes until it's time for the next frame; menus over a still scene barely redraw
    const still = this.state === 'paused' || (this.state === 'shop' && this.shopKind !== 'mods');
    const cap = still ? 10 : this.fpsCap(); if (cap && this.lastDraw != null && now - this.lastDraw < 1000 / cap - 3 && now >= this.lastDraw) return; this.lastDraw = now;
    let dt = Math.min(0.05, (now - this.last) / 1000); this.last = now; if (!(dt > 0)) dt = 1 / 60;
    this.fps = damp(this.fps || 60, 1 / dt, 3, dt); this.frameN++;
    const inplay = this.state === 'play'; if (inplay !== this._inplay) { this._inplay = inplay; document.body.classList.toggle('inplay', inplay); if (!inplay) this.releaseTouches(); }
    try {
      if (this.state !== 'paused' && this.state !== 'loading' && this.state !== 'shop') {
        const sdt = dt * this.timeScale; this.sim(sdt);
        this.rig.update(dt, this.state === 'play' ? this.input : null, this.settings);
        if (this.state === 'play' || this.state === 'busted' || this.state === 'ko') this.hud.update(dt);
      } else if (this.state === 'paused' && this.frameN % 30 === 0) this.ui.header();
      else if (this.state === 'shop' && this.shopKind === 'mods') { this.rig.update(dt, null, this.settings); this.carMods.update(0); }
      this.camera.updateMatrixWorld(); this.projM.multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse); this.frustum.setFromProjectionMatrix(this.projM);
      // grading: desaturate when busted / knocked out
      const busted = this.cinematic === 'busted' || this.cinematic === 'ko';
      this.grade.uniforms.uDesat.value = damp(this.grade.uniforms.uDesat.value, busted ? 0.85 : 0, 3, dt);
      this.fade = Math.min(1, (this.fade ?? 1) + dt * 2.2); this.grade.uniforms.uFade.value = this.fade * this.fade;
      this.grade.uniforms.uTint.value.set(this.cinematic === 'ko' ? 1.15 : 0.85, this.cinematic === 'ko' ? 0.8 : 0.95, this.cinematic === 'ko' ? 0.8 : 1.15);
      this.grade.uniforms.uVig.value = this.state === 'menu' ? 1.3 : 0.9;
      if (this.state !== 'loading') { if (this.state !== 'paused' && this.state !== 'shop' && !this.indoor) this.env.probeStep(this.focus); this.composer.render(); } // one reflection-probe face per rendered frame
      this.saveT += dt; if (this.saveT > 15 && this.state === 'play') { this.saveT = 0; this.saveGame(); }
    } catch (e) { console.error(e); if (!this.errShown) { this.errShown = true; console.warn('frame error', e); } }
    this.input.endFrame();
  }
}

const game = new Game();
game.boot().catch((e) => { console.error(e); const f = $('#fatal'); f.classList.remove('hidden'); f.textContent = 'Big Steal Car could not start: ' + (e && e.message ? e.message : e) + '. Try a browser with WebGL2 enabled.'; });
void CITY;
