// Big Steal Car — sun rays (crepuscular rays / "god rays").
// The open sky around the sun (and the gaps between clouds) is picked out of the frame using its depth, then smeared
// toward the sun's position on screen, so buildings, trees, bridges and cars cut dark shafts through the light.
// Quarter resolution, three cheap passes, then added onto the frame before bloom.
import * as THREE from 'three';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

const VERT = `varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4( position.xy, 0.0, 1.0 ); }`;

// 1. what can shine: sky only, brightest round the sun, capped so the sun disc doesn't swamp it
const MASK = `
uniform sampler2D tColor, tDepth; uniform vec2 uSun; uniform float uAspect; varying vec2 vUv;
void main() {
  float sky = step( 0.99999, texture2D( tDepth, vUv ).x );
  vec2 d = ( vUv - uSun ) * vec2( uAspect, 1.0 ); float r = length( d );
  float glow = pow( max( 0.0, 1.0 - r / 0.5 ), 3.0 ) + 1.2 * exp( -r * r * 140.0 ); // (mostly the sun and its halo: the shafts come from what cuts across it)
  vec3 c = min( texture2D( tColor, vUv ).rgb, vec3( 4.0 ) );
  float lum = dot( c, vec3( 0.2126, 0.7152, 0.0722 ) );
  gl_FragColor = vec4( c * sky * glow * smoothstep( 0.5, 1.8, lum ), 1.0 );
}`;

// 2. and 3. smear it toward the sun (the second, shorter pass fills in between the first one's samples)
const BLUR = `
uniform sampler2D tIn; uniform vec2 uSun; uniform float uLen, uDecay; varying vec2 vUv;
void main() {
  vec2 delta = ( vUv - uSun ) * uLen / float( N );
  float j = fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) ); // (jitter: no rings)
  vec2 uv = vUv - delta * j; vec3 sum = vec3( 0.0 ); float w = 1.0, tot = 0.0;
  for ( int i = 0; i < N; i++ ) { sum += texture2D( tIn, uv ).rgb * w; tot += w; w *= uDecay; uv -= delta; }
  gl_FragColor = vec4( sum / tot, 1.0 );
}`;

// 4. added onto the frame
const ADD = `
uniform sampler2D tIn, tDepth; uniform vec3 uTint; uniform float uAmt; varying vec2 vUv;
void main() {
  float sky = step( 0.99999, texture2D( tDepth, vUv ).x ); // (the sky round the sun is bright already: the shafts show against what's in front of it)
  vec3 r = texture2D( tIn, vUv ).rgb; r = r * r / ( r + 0.45 ); // (a soft knee: the even haze drops away, the bright shafts keep their punch)
  gl_FragColor = vec4( r * uTint * uAmt * mix( 1.0, 0.25, sky ), 1.0 );
}`;

export class SunRaysPass extends Pass {
  constructor(g, quality) {
    super();
    this.g = g; this.needsSwap = false;
    const n = quality === 'ultra' ? 56 : quality === 'high' ? 44 : 32;
    const rt = () => new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false, stencilBuffer: false });
    this.a = rt(); this.b = rt();
    this.maskMat = new THREE.ShaderMaterial({ uniforms: { tColor: { value: null }, tDepth: { value: null }, uSun: { value: new THREE.Vector2() }, uAspect: { value: 1 } }, vertexShader: VERT, fragmentShader: MASK, depthTest: false, depthWrite: false });
    const blur = (len, decay, N) => new THREE.ShaderMaterial({ defines: { N }, uniforms: { tIn: { value: null }, uSun: { value: new THREE.Vector2() }, uLen: { value: len }, uDecay: { value: decay } }, vertexShader: VERT, fragmentShader: BLUR, depthTest: false, depthWrite: false });
    this.blur1 = blur(0.92, 0.975, n); this.blur2 = blur(0.16, 1.0, 10);
    this.addMat = new THREE.ShaderMaterial({ uniforms: { tIn: { value: null }, tDepth: { value: null }, uTint: { value: new THREE.Color() }, uAmt: { value: 0 } }, vertexShader: VERT, fragmentShader: ADD, depthTest: false, depthWrite: false, transparent: true, blending: THREE.AdditiveBlending });
    this.quad = new FullScreenQuad(this.maskMat);
    this._v = new THREE.Vector3(); this.amt = 0;
  }
  setSize(w, h) { const qw = Math.max(1, Math.ceil(w / 4)), qh = Math.max(1, Math.ceil(h / 4)); this.a.setSize(qw, qh); this.b.setSize(qw, qh); this.maskMat.uniforms.uAspect.value = w / h; }
  // how strong, and where the sun is on screen (null: none to draw)
  sunOnScreen(dt) {
    const g = this.g, E = g.env, cam = g.camera; if (!E || g.indoor) return null;
    const up = E.sunDir.y; const day = THREE.MathUtils.smoothstep(up, -0.04, 0.08); if (day <= 0) return null;
    const p = this._v.copy(cam.position).addScaledVector(E.sunDir, 4000).project(cam);
    const facing = cam.getWorldDirection(new THREE.Vector3()).dot(E.sunDir); if (facing <= 0.05 || p.z > 1) return null;
    const off = Math.max(Math.abs(p.x), Math.abs(p.y)); const onScr = 1 - THREE.MathUtils.smoothstep(off, 1.0, 1.9);
    // strongest with the sun low, softer at noon, and a fresh snowfall scatters it about a bit
    const low = 1 - 0.6 * THREE.MathUtils.smoothstep(up, 0.3, 0.85); const snow = g.season && g.season.on ? 1 - 0.35 * g.season.snowing : 1;
    const want = day * onScr * low * snow * THREE.MathUtils.smoothstep(facing, 0.05, 0.4);
    return { x: p.x * 0.5 + 0.5, y: p.y * 0.5 + 0.5, amt: want };
  }
  render(renderer, writeBuffer, readBuffer) {
    const s = this.sunOnScreen(); const depth = this.g.sceneTarget && this.g.sceneTarget.depthTexture;
    if (!s || s.amt < 0.01 || !depth) return;
    const q = this.quad;
    this.maskMat.uniforms.tColor.value = readBuffer.texture; this.maskMat.uniforms.tDepth.value = depth; this.maskMat.uniforms.uSun.value.set(s.x, s.y);
    q.material = this.maskMat; renderer.setRenderTarget(this.a); q.render(renderer);
    this.blur1.uniforms.tIn.value = this.a.texture; this.blur1.uniforms.uSun.value.set(s.x, s.y); q.material = this.blur1; renderer.setRenderTarget(this.b); q.render(renderer);
    this.blur2.uniforms.tIn.value = this.b.texture; this.blur2.uniforms.uSun.value.set(s.x, s.y); q.material = this.blur2; renderer.setRenderTarget(this.a); q.render(renderer);
    const E = this.g.env; this.addMat.uniforms.tIn.value = this.a.texture; this.addMat.uniforms.tDepth.value = depth; this.addMat.uniforms.uAmt.value = s.amt * 0.75;
    // warm, and warmer as the sun gets low
    this.addMat.uniforms.uTint.value.setRGB(1.0, 0.86 + 0.1 * Math.min(1, E.sunDir.y * 2), 0.66 + 0.24 * Math.min(1, E.sunDir.y * 2));
    const ac = renderer.autoClear; renderer.autoClear = false; // (added on top: don't wipe the frame first)
    q.material = this.addMat; renderer.setRenderTarget(readBuffer); q.render(renderer); renderer.autoClear = ac;
  }
  dispose() { this.a.dispose(); this.b.dispose(); for (const m of [this.maskMat, this.blur1, this.blur2, this.addMat]) m.dispose(); this.quad.dispose(); }
}
