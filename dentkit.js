/*!
 * DentKit 1.0.0 - crash dents for three.js
 * MIT License. No dependencies. Works with any mesh that uses BufferGeometry.
 */

const DEFAULTS = {
  maxDepth: 0.35, // the furthest any point can be pushed from where it started (world units)
  crumple: 0.4,   // 0 = smooth round dents, 1 = rough, crumpled metal
  exclude: null,  // (mesh) => true for parts that should never dent, such as glass or wheels
  onHit: null,    // ({ point, moved, damage }) => {} after every hit
};

// A repeatable random number from -1 to 1 for a whole-number spot in space.
function random(x, y, z) {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 2147483647);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 2147483648 - 1;
}

// Smooth noise: nearby points get nearby values, so metal folds instead of shattering.
// It only depends on where a point started, so the same hit always makes the same dent.
function noise(x, y, z) {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  const ease = (t) => t * t * (3 - 2 * t);
  const mix = (a, b, t) => a + (b - a) * t;
  const u = ease(x - ix), v = ease(y - iy), w = ease(z - iz);
  const row = (j, k) => mix(random(ix, iy + j, iz + k), random(ix + 1, iy + j, iz + k), u);
  return mix(mix(row(0, 0), row(1, 0), v), mix(row(0, 1), row(1, 1), v), w);
}

// Sharp creases with soft panels between them, from about -1 to 1.
const creases = (x, y, z) => 1 - 3 * Math.abs(noise(x, y, z));

const isNumber = (n) => typeof n === 'number' && Number.isFinite(n);

export class Dents {
  /**
   * @param {THREE.Object3D} target A mesh, or a group of meshes such as a whole car.
   * @param {object} [options] See DEFAULTS above.
   */
  constructor(target, options = {}) {
    if (!target || !target.isObject3D) throw new Error('DentKit: the first argument must be a three.js object');
    this.target = target;
    this.options = { ...DEFAULTS, ...options };
    this.hits = [];
    this.parts = [];
    target.updateWorldMatrix(true, true);
    target.traverse((mesh) => {
      // Skinned and instanced meshes move their points on the graphics card, so they are left alone.
      if (!mesh.isMesh || mesh.isSkinnedMesh || mesh.isInstancedMesh) return;
      if (!mesh.geometry?.attributes?.position) return;
      if (this.options.exclude && this.options.exclude(mesh)) return;
      this.parts.push(makePart(mesh));
    });
    if (!this.parts.length) throw new Error('DentKit: no meshes found that can be dented');
  }

  /**
   * Dent the target.
   * @param {THREE.Vector3} point     Where it was hit, in world space.
   * @param {THREE.Vector3} direction Which way the hit pushes, in world space. Any length.
   * @param {number} depth            How far the middle of the dent goes in (world units).
   * @param {number} radius           How wide the dent is (world units).
   * @returns {number} How many points moved. 0 means the hit missed.
   */
  hit(point, direction, depth = 0.15, radius = 0.6) {
    const ok = [point?.x, point?.y, point?.z, direction?.x, direction?.y, direction?.z, depth, radius].every(isNumber);
    if (!ok) throw new Error('DentKit: hit() needs a point, a direction, a depth and a radius');
    if (direction.lengthSq() === 0 || depth <= 0 || radius <= 0) return 0;
    this.target.updateWorldMatrix(true, true);
    // Hits are kept in the target's own space, so they still fit after the target moves or turns.
    const p = this.target.worldToLocal(point.clone());
    const d = this.target.worldToLocal(point.clone().add(direction.clone().normalize())).sub(p);
    const record = [p.x, p.y, p.z, d.x, d.y, d.z, depth, radius].map((n) => Math.round(n * 1e4) / 1e4);
    const moved = this._apply(record, point);
    if (moved) {
      this.hits.push(record);
      this.options.onHit?.({ point, moved, damage: this.damage });
    }
    return moved;
  }

  /** How beaten up the target is, from 0 (perfect) to 1 (every point pushed as far as it can go). */
  get damage() {
    let sum = 0;
    let count = 0;
    for (const part of this.parts) {
      const now = part.position.array;
      for (let i = 0; i < now.length; i += 3) {
        sum += Math.hypot(now[i] - part.start[i], now[i + 1] - part.start[i + 1], now[i + 2] - part.start[i + 2]) / part.unit;
        count++;
      }
    }
    return Math.min(1, sum / count / this.options.maxDepth);
  }

  /** Put everything back to how it started. */
  repair() {
    for (const part of this.parts) {
      part.position.array.set(part.start);
      part.normal.array.set(part.startNormal);
      finish(part);
    }
    this.hits = [];
  }

  /** Every hit so far as a small list of numbers. Good for save files and multiplayer. */
  save() {
    return this.hits.map((h) => h.slice());
  }

  /** Repair, then replay a list that came from save(). */
  load(hits) {
    const good = Array.isArray(hits) && hits.every((h) => Array.isArray(h) && h.length === 8 && h.every(isNumber));
    if (!good) throw new Error('DentKit: load() needs a list that came from save()');
    this.repair();
    this.target.updateWorldMatrix(true, true);
    for (const h of hits) if (this._apply(h)) this.hits.push(h.slice());
  }

  _apply(record) {
    const [px, py, pz, dx, dy, dz, depth, radius] = record;
    const Vector = this.target.position.constructor; // three's own Vector3, so there is nothing to import
    const point = this.target.localToWorld(new Vector(px, py, pz));
    const end = this.target.localToWorld(new Vector(px + dx, py + dy, pz + dz));
    let moved = 0;
    for (const part of this.parts) {
      const p = part.mesh.worldToLocal(point.clone());
      const dir = part.mesh.worldToLocal(end.clone()).sub(p);
      moved += dentPart(part, p, dir, depth, radius, this.options);
    }
    return moved;
  }
}

function makePart(mesh) {
  // Copy the geometry: otherwise every object sharing it would be dented too.
  mesh.geometry = mesh.geometry.clone();
  const geometry = mesh.geometry;
  if (!geometry.attributes.normal) geometry.computeVertexNormals();
  const { position, normal } = geometry.attributes;
  const e = mesh.matrixWorld.elements;
  const world = (Math.hypot(e[0], e[1], e[2]) + Math.hypot(e[4], e[5], e[6]) + Math.hypot(e[8], e[9], e[10])) / 3;

  // Find the points that share a place and a direction, so shading stays smooth across texture seams.
  const corners = new Map();
  const corner = new Uint32Array(position.count);
  const key = (...n) => n.map((v) => Math.round(v * 1e4)).join();
  for (let i = 0; i < position.count; i++) {
    const at = key(position.getX(i), position.getY(i), position.getZ(i));
    const facing = at + '|' + key(normal.getX(i), normal.getY(i), normal.getZ(i));
    if (!corners.has(facing)) corners.set(facing, corners.size);
    corner[i] = corners.get(facing);
  }
  return {
    mesh, geometry, position, normal, corner,
    corners: corners.size,
    unit: 1 / (world || 1), // how long one world unit is inside this mesh
    start: position.array.slice(),
    startNormal: normal.array.slice(),
  };
}

function dentPart(part, p, dir, depth, radius, { maxDepth, crumple }) {
  const { position, start, unit } = part;
  const now = position.array;
  const r = radius * unit;
  const max = maxDepth * unit;
  const length = dir.length() || 1;
  const nx = dir.x / length, ny = dir.y / length, nz = dir.z / length;
  const fold = 1 / (r * 0.42); // bigger hits make bigger folds
  let moved = 0;
  for (let i = 0; i < now.length; i += 3) {
    const x = now[i] - p.x, y = now[i + 1] - p.y, z = now[i + 2] - p.z;
    const far = (x * x + y * y + z * z) / (r * r);
    if (far >= 1) continue;
    const fall = (1 - far) * (1 - far);
    // Both sides of a seam started in the same place, so they get the same folds and stay joined.
    const a = start[i] * fold, b = start[i + 1] * fold, c = start[i + 2] * fold;
    const folds = creases(a, b, c) * 0.7 + creases(a * 2.1 + 7, b * 2.1, c * 2.1) * 0.3;
    const push = depth * unit * fall * (1 + crumple * folds);
    const pull = depth * unit * fall * crumple * 0.5;
    let ox = now[i] + nx * push + noise(a + 31, b, c) * pull - start[i];
    let oy = now[i + 1] + ny * push + noise(a, b + 57, c) * pull - start[i + 1];
    let oz = now[i + 2] + nz * push + noise(a, b, c + 83) * pull - start[i + 2];
    const gone = Math.hypot(ox, oy, oz);
    if (gone > max) { const k = max / gone; ox *= k; oy *= k; oz *= k; }
    now[i] = start[i] + ox;
    now[i + 1] = start[i + 1] + oy;
    now[i + 2] = start[i + 2] + oz;
    moved++;
  }
  if (moved) {
    part.geometry.computeVertexNormals();
    smoothSeams(part);
    finish(part);
  }
  return moved;
}

// computeVertexNormals() leaves a visible line wherever a texture seam splits a smooth surface.
// Points that started out facing the same way share one normal again, so only real edges stay sharp.
function smoothSeams({ normal, corner, corners }) {
  const sum = new Float32Array(corners * 3);
  const n = normal.array;
  for (let v = 0, i = 0; i < n.length; v++, i += 3) {
    const c = corner[v] * 3;
    sum[c] += n[i]; sum[c + 1] += n[i + 1]; sum[c + 2] += n[i + 2];
  }
  for (let v = 0, i = 0; i < n.length; v++, i += 3) {
    const c = corner[v] * 3;
    const l = Math.hypot(sum[c], sum[c + 1], sum[c + 2]) || 1;
    n[i] = sum[c] / l; n[i + 1] = sum[c + 1] / l; n[i + 2] = sum[c + 2] / l;
  }
}

function finish({ geometry, position, normal }) {
  position.needsUpdate = true;
  normal.needsUpdate = true;
  geometry.computeBoundingSphere();
  if (geometry.boundingBox) geometry.computeBoundingBox();
}

export default Dents;
