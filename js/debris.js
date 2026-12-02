// Car parts that came off in a crash: a bumper keeps the shape it was bent into, tumbles away,
// lands, and can be kicked down the road by the next car that runs into it.
import * as THREE from 'three';

const V3 = THREE.Vector3;
const MAX = 18, LIFE = 70;
const UP = new V3(0, 1, 0);
const _a = new V3(), _b = new V3(), _c = new V3(), _q = new THREE.Quaternion(), _s = new V3(), _m = new THREE.Matrix4();

export class Debris {
  constructor(game) { this.g = game; this.list = []; }

  // a bumper that has taken enough: unclip it from the car and send it flying
  bumper(car, mesh, end) {
    const g = this.g; if (!mesh || !mesh.visible) return;
    mesh.updateWorldMatrix(true, false);
    const geo = mesh.geometry.clone(); geo.computeBoundingBox();
    const c = geo.boundingBox.getCenter(new V3()); geo.translate(-c.x, -c.y, -c.z); geo.computeBoundingBox(); geo.computeBoundingSphere();
    const m = new THREE.Mesh(geo, mesh.material); m.castShadow = true; m.receiveShadow = true;
    mesh.matrixWorld.decompose(_a, _q, _s); m.quaternion.copy(_q); m.position.copy(c).applyMatrix4(mesh.matrixWorld);
    mesh.visible = false; g.scene.add(m);
    const dir = end ? -1 : 1, sp = car.vel.length();
    const v = car.vel.clone().multiplyScalar(0.75).addScaledVector(car.fwd, dir * (1.2 + Math.random() * 1.6)).addScaledVector(car.left, (Math.random() - 0.5) * 3);
    v.y += 1.6 + Math.random() * 1.8 + Math.min(3, sp * 0.08);
    const w = new V3((Math.random() - 0.5) * 7, (Math.random() - 0.5) * 5, (Math.random() - 0.5) * 7);
    const bb = geo.boundingBox; const corners = [];
    for (const x of [bb.min.x, bb.max.x]) for (const y of [bb.min.y, bb.max.y]) for (const z of [bb.min.z, bb.max.z]) corners.push(new V3(x, y, z));
    this.add({ m, v, w, corners, t: 0, rest: false, ignore: car, ignoreT: 0.7, kickT: 0, settle: null });
    g.effects.sparksAt(m.position, 10, null, 4 + sp * 0.15, 1);
    g.effects.debris(m.position, 8, car.color, null, 3 + sp * 0.1);
    g.audio.thud(m.position, 1.1);
  }

  add(d) {
    if (this.list.length >= MAX) this.drop(0);
    this.list.push(d);
  }
  drop(i) { const d = this.list[i]; this.g.scene.remove(d.m); d.m.geometry.dispose(); this.list.splice(i, 1); }

  update(dt) {
    const g = this.g, W = g.world;
    for (let i = this.list.length - 1; i >= 0; i--) {
      const d = this.list[i], m = d.m; d.t += dt; d.ignoreT -= dt; d.kickT -= dt;
      if (d.t > LIFE + 3 || m.position.y < -25) { this.drop(i); continue; }
      if (d.t > LIFE) { m.position.y -= dt * 0.25; continue; } // sink out of sight before it goes
      // other cars run into it and knock it along
      if (d.kickT <= 0) for (const car of g.cars) {
        if (car === d.ignore && d.ignoreT > 0) continue;
        const sp = car.speed; if (sp < 2.5) continue;
        const dx = car.pos.x - m.position.x, dz = car.pos.z - m.position.z, r = car.ex + 0.9;
        if (dx * dx + dz * dz > r * r || Math.abs(car.pos.y - m.position.y) > 2) continue;
        d.v.copy(car.vel).multiplyScalar(0.85 + Math.random() * 0.25); d.v.y = 1.2 + sp * 0.12;
        d.w.set((Math.random() - 0.5) * 9, (Math.random() - 0.5) * 7, (Math.random() - 0.5) * 9);
        d.rest = false; d.settle = null; d.kickT = 0.45;
        if (sp > 6) g.effects.sparksAt(m.position, 4, null, 3, 0.8);
        g.audio.thud(m.position, Math.min(1, sp / 18));
        break;
      }
      if (d.rest) continue;
      d.v.y -= 12 * dt; m.position.addScaledVector(d.v, dt);
      const wl = d.w.length(); if (wl > 1e-3) { _q.setFromAxisAngle(_a.copy(d.w).multiplyScalar(1 / wl), wl * dt); m.quaternion.premultiply(_q); }
      // the lowest corner rests on the ground
      const gy = W.ground(m.position.x, m.position.z);
      if (gy < -1.5 && m.position.y < 0) { d.v.multiplyScalar(0.9); d.v.y = Math.max(d.v.y, -1.2); d.w.multiplyScalar(0.95); if (m.position.y < gy + 0.3) { d.rest = true; } continue; } // into the sea
      _m.compose(m.position, m.quaternion, _s.set(1, 1, 1)); let low = Infinity;
      for (const k of d.corners) { _b.copy(k).applyMatrix4(_m); if (_b.y < low) low = _b.y; }
      if (low < gy) {
        m.position.y += gy - low;
        if (d.v.y < 0) d.v.y = d.v.y < -2 ? -d.v.y * 0.28 : 0;
        d.v.x *= 0.72; d.v.z *= 0.72; d.w.multiplyScalar(0.62);
        if (d.v.y < 0.6 && Math.hypot(d.v.x, d.v.z) < 1.2) {
          // lie down on whichever flat side is closest to facing up
          if (!d.settle) {
            const ay = _a.set(0, 1, 0).applyQuaternion(m.quaternion), az = _c.set(0, 0, 1).applyQuaternion(m.quaternion);
            const ax = Math.abs(ay.y) > Math.abs(az.y) ? ay : az; _q.setFromUnitVectors(ax.clone(), _b.copy(UP).multiplyScalar(Math.sign(ax.y) || 1));
            d.settle = _q.clone().multiply(m.quaternion); d.settleT = 0;
          }
          d.w.set(0, 0, 0); d.v.x *= 0.5; d.v.z *= 0.5; d.settleT += dt;
          m.quaternion.slerp(d.settle, Math.min(1, dt * 8));
          if (d.settleT > 0.5) { m.quaternion.copy(d.settle); d.rest = true; d.v.set(0, 0, 0);
            _m.compose(m.position, m.quaternion, _s.set(1, 1, 1)); low = Infinity; for (const k of d.corners) { _b.copy(k).applyMatrix4(_m); if (_b.y < low) low = _b.y; } m.position.y += gy - low + 0.005; }
        }
      }
    }
  }

  clear() { while (this.list.length) this.drop(0); }
}
