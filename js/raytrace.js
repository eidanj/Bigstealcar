// Big Steal Car — "ray tracing": screen-space ray-traced reflections and ambient occlusion.
// Browsers have no hardware ray tracing, so the rays are marched through the depth of the frame that was just drawn:
// glossy paint, glass and polished stone (and the black ice) reflect whatever is on screen, and corners, kerbs,
// under-car and wall bases pick up soft contact shadows. Anything the camera can't see falls back to the
// reflection probe that was already there, so turning it off just loses the extra detail.
import * as THREE from 'three';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

// every opaque standard material writes how glossy it is into the alpha of the scene target (1 - gloss), so the
// trace knows what should reflect without a second geometry pass. (Nothing else reads that alpha: the canvas is opaque.)
let patched = false;
export function patchGloss() {
  if (patched) return; patched = true;
  THREE.ShaderChunk.opaque_fragment += `
#if defined( STANDARD ) && defined( OPAQUE )
  { float bscG = ( 1.0 - material.roughness ) * ( 1.0 - material.roughness ) * 0.8;
    #ifdef USE_CLEARCOAT
      bscG = max( bscG, material.clearcoat * ( 1.0 - material.clearcoatRoughness ) * ( 1.0 - material.clearcoatRoughness ) * 0.55 );
    #endif
    gl_FragColor.a = 1.0 - clamp( bscG, 0.0, 0.95 ); }
#endif`;
}

const VERT = `varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4( position.xy, 0.0, 1.0 ); }`;

const COMMON = `
uniform sampler2D tDepth; uniform mat4 uProj, uInvProj; uniform vec2 uTexel;
varying vec2 vUv;
vec3 viewPos( vec2 uv, float d ) { vec4 p = uInvProj * vec4( uv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0 ); return p.xyz / p.w; }
float linZ( vec2 uv ) { float d = texture2D( tDepth, uv ).x; return -uProj[3][2] / ( d * 2.0 - 1.0 + uProj[2][2] ); }
vec2 toUV( vec3 v ) { vec4 c = uProj * vec4( v, 1.0 ); return c.xy / c.w * 0.5 + 0.5; }
// normal from the depth buffer: on each axis take the neighbour on the same surface (the smaller depth step)
vec3 viewNormal( vec2 uv, vec3 P, vec2 tx ) {
  vec2 ox = vec2( tx.x, 0.0 ), oy = vec2( 0.0, tx.y );
  vec3 pl = viewPos( uv - ox, texture2D( tDepth, uv - ox ).x ), pr = viewPos( uv + ox, texture2D( tDepth, uv + ox ).x );
  vec3 pd = viewPos( uv - oy, texture2D( tDepth, uv - oy ).x ), pu = viewPos( uv + oy, texture2D( tDepth, uv + oy ).x );
  vec3 dx = abs( pr.z - P.z ) < abs( P.z - pl.z ) ? pr - P : P - pl;
  vec3 dy = abs( pu.z - P.z ) < abs( P.z - pd.z ) ? pu - P : P - pd;
  return normalize( cross( dx, dy ) );
}`;

// ---------- ambient occlusion: 8 rays into the hemisphere above each pixel, at half resolution ----------
const AO_FRAG = COMMON + `
uniform float uRadius;
const vec3 K[8] = vec3[8]( vec3( 0.53, 0.18, 0.32 ), vec3( -0.31, 0.47, 0.22 ), vec3( -0.42, -0.36, 0.41 ), vec3( 0.2, -0.55, 0.35 ),
  vec3( 0.71, -0.2, 0.52 ), vec3( -0.12, 0.83, 0.47 ), vec3( -0.86, 0.07, 0.36 ), vec3( 0.12, -0.1, 0.95 ) );
void main() {
  vec2 uv0 = ( floor( vUv / uTexel ) + 0.5 ) * uTexel; // (on a full-res texel centre, or the position and the depth disagree and flat ground stripes)
  float d = texture2D( tDepth, uv0 ).x; if ( d >= 1.0 ) { gl_FragColor = vec4( 1.0 ); return; }
  vec3 P = viewPos( uv0, d ); vec3 N = viewNormal( uv0, P, uTexel );
  float a = fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) ) * 6.2831853;
  vec3 T = normalize( cross( N, abs( N.y ) < 0.9 ? vec3( 0.0, 1.0, 0.0 ) : vec3( 1.0, 0.0, 0.0 ) ) ), B = cross( N, T );
  vec3 T2 = T * cos( a ) + B * sin( a ), B2 = cross( N, T2 );
  float r = uRadius * clamp( -P.z / 12.0, 0.35, 1.0 ); // (a smaller reach right under your nose)
  P += N * 0.03; float occ = 0.0;
  for ( int i = 0; i < 8; i++ ) {
    vec3 S = P + ( T2 * K[i].x + B2 * K[i].y + N * K[i].z ) * r;
    vec2 uv = toUV( S ); if ( uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0 ) continue;
    float sz = linZ( uv ); float range = smoothstep( 0.0, 1.0, r / max( abs( P.z - sz ), 1e-3 ) );
    occ += step( S.z + 0.04, sz ) * range;
  }
  float ao = 1.0 - occ / 8.0; gl_FragColor = vec4( ao, ao, ao, 1.0 );
}`;

// ---------- reflections, traced at full resolution, then composited with the AO ----------
const RT_FRAG = COMMON + `
uniform sampler2D tColor, tAO; uniform samplerCube tProbe; uniform float uProbe; uniform vec2 uAOTexel; uniform float uAO, uSSR, uMaxDist; uniform mat4 uCamWorld;
uniform vec4 uIceA[12]; uniform vec4 uIceB[12]; uniform int uIceN;
void main() {
  vec4 base = texture2D( tColor, vUv ); vec3 col = base.rgb;
  float d = texture2D( tDepth, vUv ).x;
  if ( d >= 1.0 ) { gl_FragColor = vec4( col, 1.0 ); return; }
  vec3 P = viewPos( vUv, d );
  #ifdef USE_AO
  { vec2 o = uAOTexel * 0.75; // (a little blur hides the noise of only 8 rays)
    float ao = ( texture2D( tAO, vUv + vec2( o.x, o.y ) ).r + texture2D( tAO, vUv + vec2( -o.x, o.y ) ).r + texture2D( tAO, vUv + vec2( o.x, -o.y ) ).r + texture2D( tAO, vUv - o ).r ) * 0.25;
    col *= mix( 1.0, ao, uAO * smoothstep( 140.0, 50.0, -P.z ) ); }
  #endif
  float refl = 1.0 - base.a;
  vec3 N = viewNormal( vUv, P, uTexel );
  // black ice: a sheet of glass on the road
  if ( uIceN > 0 ) { vec3 Nw = mat3( uCamWorld ) * N;
    if ( Nw.y > 0.85 ) { vec3 Wp = ( uCamWorld * vec4( P, 1.0 ) ).xyz;
      for ( int i = 0; i < 12; i++ ) { if ( i >= uIceN ) break; vec2 q = Wp.xz - uIceA[i].xy;
        float u = dot( q, uIceA[i].zw ) / uIceB[i].x, v = dot( q, vec2( -uIceA[i].w, uIceA[i].z ) ) / uIceB[i].y;
        refl = max( refl, ( 1.0 - smoothstep( 0.6, 1.0, length( vec2( u, v ) ) ) ) * 0.5 ); } } }
  if ( refl > 0.02 && uSSR > 0.0 ) {
    vec3 V = normalize( P ), R = reflect( V, N );
    float fres = pow( 1.0 - clamp( dot( -V, N ), 0.0, 1.0 ), 5.0 ), w0 = refl * ( 0.1 + 0.9 * fres ) * uSSR; // (glancing angles mirror, head-on barely: Fresnel)
    float camFace = 1.0 - smoothstep( 0.15, 0.6, R.z ); // (rays coming back at the camera leave the screen at once)
    float conf = 0.0; vec3 hc = vec3( 0.0 );
    if ( camFace > 0.0 ) {
      vec3 O = P + N * ( 0.02 - P.z * 0.002 ); float maxD = min( uMaxDist, 25.0 - P.z * 1.2 );
      float tPrev = 0.0, tHit = 0.0, hit = 0.0; vec2 hitUV = vUv;
      for ( int i = 1; i <= STEPS; i++ ) {
        float f = float( i ) / float( STEPS ), t = maxD * f * f; // (dense near the surface, long strides further out)
        vec3 Q = O + R * t; if ( Q.z > -0.25 ) break;
        vec2 uv = toUV( Q ); if ( uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0 ) break;
        float sz = linZ( uv ), diff = sz - Q.z;
        if ( diff > 0.0 && diff < 0.35 + t * 0.06 - Q.z * 0.012 ) {
          float a = tPrev, b = t;
          for ( int k = 0; k < 5; k++ ) { float m = ( a + b ) * 0.5; vec3 M = O + R * m; if ( linZ( toUV( M ) ) - M.z > 0.0 ) b = m; else a = m; }
          tHit = b; hitUV = toUV( O + R * b ); hit = 1.0; break;
        }
        tPrev = t;
      }
      if ( hit > 0.0 && texture2D( tDepth, hitUV ).x < 1.0 ) {
        vec2 e = min( hitUV, 1.0 - hitUV );
        conf = smoothstep( 0.0, 0.07, min( e.x, e.y ) ) * camFace * ( 1.0 - smoothstep( 0.65, 1.0, tHit / maxD ) );
        // rougher surfaces get a blurrier reflection
        float rough = clamp( 1.0 - sqrt( refl / 0.8 ), 0.0, 1.0 ), rad = rough * 0.012 * clamp( tHit / 8.0, 0.3, 2.0 );
        hc = texture2D( tColor, hitUV ).rgb;
        if ( rad > 0.0015 ) hc = ( hc + texture2D( tColor, hitUV + vec2( rad, 0.0 ) ).rgb + texture2D( tColor, hitUV - vec2( rad, 0.0 ) ).rgb + texture2D( tColor, hitUV + vec2( 0.0, rad ) ).rgb + texture2D( tColor, hitUV - vec2( 0.0, rad ) ).rgb ) * 0.2;
      }
    }
    // where the ray leaves the screen (or comes back at the camera) the city probe around you stands in for it
    vec3 env = col; float envW = 0.0;
    if ( uProbe > 0.5 ) { env = textureCube( tProbe, mat3( uCamWorld ) * R ).rgb; envW = 0.7; }
    col = mix( col, mix( env, hc, conf ), clamp( w0 * mix( envW, 1.0, conf ), 0.0, 0.9 ) );
  }
  gl_FragColor = vec4( col, 1.0 );
}`;

export class RayTracePass extends Pass {
  constructor(g, mode, quality) {
    super();
    this.g = g; this.mode = mode; this.needsSwap = true;
    const steps = { low: 16, medium: 20, high: 28, ultra: 36 }[quality] || 24;
    const common = () => ({ tDepth: { value: null }, uProj: { value: new THREE.Matrix4() }, uInvProj: { value: new THREE.Matrix4() }, uTexel: { value: new THREE.Vector2() } });
    this.ao = mode === 'full';
    if (this.ao) {
      this.aoRT = new THREE.WebGLRenderTarget(1, 1, { type: THREE.UnsignedByteType, depthBuffer: false, stencilBuffer: false });
      this.aoMat = new THREE.ShaderMaterial({ uniforms: { ...common(), uRadius: { value: 1.1 } }, vertexShader: VERT, fragmentShader: AO_FRAG, depthTest: false, depthWrite: false });
      this.aoQuad = new FullScreenQuad(this.aoMat);
    }
    const iceA = [], iceB = []; for (let i = 0; i < 12; i++) { iceA.push(new THREE.Vector4()); iceB.push(new THREE.Vector4()); }
    this.mat = new THREE.ShaderMaterial({
      defines: { STEPS: steps, ...(this.ao ? { USE_AO: '' } : {}) },
      uniforms: { ...common(), tColor: { value: null }, tAO: { value: null }, uAOTexel: { value: new THREE.Vector2() }, uAO: { value: 0.85 }, uSSR: { value: 1 }, uMaxDist: { value: 90 },
        tProbe: { value: null }, uProbe: { value: 0 }, uCamWorld: { value: new THREE.Matrix4() }, uIceA: { value: iceA }, uIceB: { value: iceB }, uIceN: { value: 0 } },
      vertexShader: VERT, fragmentShader: RT_FRAG, depthTest: false, depthWrite: false,
    });
    this.quad = new FullScreenQuad(this.mat);
  }
  setSize(w, h) {
    this.mat.uniforms.uTexel.value.set(1 / w, 1 / h);
    if (this.ao) { const aw = Math.max(1, Math.ceil(w / 2)), ah = Math.max(1, Math.ceil(h / 2)); this.aoRT.setSize(aw, ah); this.aoMat.uniforms.uTexel.value.set(1 / w, 1 / h); this.mat.uniforms.uAOTexel.value.set(1 / aw, 1 / ah); }
  }
  // the 12 ice patches nearest the camera
  iceUniforms(U) {
    const S = this.g.season; if (!S || !S.on || !S.ice || !S.ice.length) { U.uIceN.value = 0; return; }
    const c = this.g.camera.position; const near = S.ice.map((p) => [(p.x - c.x) ** 2 + (p.z - c.z) ** 2, p]).sort((a, b) => a[0] - b[0]);
    let n = 0; for (const [d2, p] of near) { if (n >= 12 || d2 > 220 * 220) break; U.uIceA.value[n].set(p.x, p.z, p.ux, p.uz); U.uIceB.value[n].set(p.a, p.b, 0, 0); n++; }
    U.uIceN.value = n;
  }
  render(renderer, writeBuffer, readBuffer) {
    const cam = this.g.camera, depth = readBuffer.depthTexture; const U = this.mat.uniforms;
    for (const u of this.ao ? [U, this.aoMat.uniforms] : [U]) { u.tDepth.value = depth; u.uProj.value.copy(cam.projectionMatrix); u.uInvProj.value.copy(cam.projectionMatrixInverse); }
    U.uCamWorld.value.copy(cam.matrixWorld); this.iceT = (this.iceT || 0) - 1; if (this.iceT <= 0) { this.iceT = 15; this.iceUniforms(U); }
    if (this.ao) { renderer.setRenderTarget(this.aoRT); this.aoQuad.render(renderer); U.tAO.value = this.aoRT.texture; }
    const E = this.g.env, pr = E && E.useProbe && E.probeReady && E.probeRT; U.tProbe.value = pr ? pr.texture : null; U.uProbe.value = pr ? 1 : 0;
    U.tColor.value = readBuffer.texture;
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer); this.quad.render(renderer);
  }
  dispose() { this.mat.dispose(); this.quad.dispose(); if (this.ao) { this.aoMat.dispose(); this.aoQuad.dispose(); this.aoRT.dispose(); } }
}
