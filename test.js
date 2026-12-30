import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { Dents } from './dentkit.js';

const box = () => new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2, 20, 20, 20));
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const far = (a, b, i) => Math.hypot(a[i] - b[i], a[i + 1] - b[i + 1], a[i + 2] - b[i + 2]);

test('a hit pushes the surface in, and only near the hit', () => {
  const mesh = box(), before = mesh.geometry.attributes.position.array.slice();
  const dents = new Dents(mesh, { crumple: 0 });
  assert.ok(dents.hit(V(0, 0, 1), V(0, 0, -1), 0.2, 0.5) > 0);
  const now = mesh.geometry.attributes.position.array;
  for (let i = 0; i < now.length; i += 3) {
    const near = Math.hypot(before[i], before[i + 1], before[i + 2] - 1);
    if (near >= 0.5) assert.equal(far(now, before, i), 0);
    if (near < 1e-6) assert.ok(Math.abs(now[i + 2] - 0.8) < 1e-5);
  }
});

test('a miss does nothing', () => {
  const dents = new Dents(box());
  assert.equal(dents.hit(V(9, 9, 9), V(0, 0, -1)), 0);
  assert.equal(dents.damage, 0);
  assert.equal(dents.save().length, 0);
});

test('nothing moves further than maxDepth, however many hits it takes', () => {
  const mesh = box(), before = mesh.geometry.attributes.position.array.slice();
  const dents = new Dents(mesh, { maxDepth: 0.3, crumple: 1 });
  for (let i = 0; i < 60; i++) dents.hit(V(0, 0, 1), V(0, 0, -1), 0.2, 0.9);
  const now = mesh.geometry.attributes.position.array;
  for (let i = 0; i < now.length; i += 3) assert.ok(far(now, before, i) <= 0.3 + 1e-5);
  assert.ok(dents.damage > 0 && dents.damage <= 1);
});

test('repair puts every point and normal back exactly', () => {
  const mesh = box(), a = mesh.geometry.attributes, p = a.position.array.slice(), n = a.normal.array.slice();
  const dents = new Dents(mesh);
  dents.hit(V(1, 1, 1), V(-1, -1, -1), 0.3, 1);
  dents.repair();
  assert.deepEqual(mesh.geometry.attributes.position.array, p);
  assert.deepEqual(mesh.geometry.attributes.normal.array, n);
  assert.equal(dents.damage, 0);
});

test('seams stay closed on a rough dent across an edge', () => {
  const mesh = box(), before = mesh.geometry.attributes.position.array.slice();
  new Dents(mesh, { crumple: 1 }).hit(V(1, 1, 0), V(-1, -1, 0), 0.3, 0.8);
  const now = mesh.geometry.attributes.position.array, seen = new Map();
  for (let i = 0; i < now.length; i += 3) {
    const k = [0, 1, 2].map((j) => before[i + j].toFixed(4)).join();
    if (seen.has(k)) assert.ok(far(now, now.slice(seen.get(k), seen.get(k) + 3).reduce((o, v, j) => ((o[i + j] = v), o), {}), i) < 1e-5);
    else seen.set(k, i);
  }
});

test('save and load give the same dents, even after the object moves', () => {
  const a = box(), b = box();
  a.rotation.y = 0.7; a.position.set(3, 1, 2); a.scale.setScalar(1.5);
  a.updateMatrixWorld(true);
  const one = new Dents(a);
  one.hit(a.localToWorld(V(0, 0.2, 1)), V(-0.4, 0, -1), 0.25, 0.9);
  one.hit(a.localToWorld(V(1, 0, 0)), V(-1, 0.2, 0.3), 0.15, 0.7);
  b.scale.setScalar(1.5); b.position.set(-8, 0, 4); b.rotation.x = 1.1;
  const two = new Dents(b);
  two.load(JSON.parse(JSON.stringify(one.save())));
  const p = a.geometry.attributes.position.array, q = b.geometry.attributes.position.array;
  for (let i = 0; i < p.length; i++) assert.ok(Math.abs(p[i] - q[i]) < 1e-3);
});

test('objects that share a geometry are not dented together', () => {
  const g = new THREE.BoxGeometry(2, 2, 2, 8, 8, 8), a = new THREE.Mesh(g), b = new THREE.Mesh(g), before = g.attributes.position.array.slice();
  new Dents(a).hit(V(0, 0, 1), V(0, 0, -1), 0.3, 1);
  assert.deepEqual(b.geometry.attributes.position.array, before);
});

test('groups work, and excluded parts are left alone', () => {
  const car = new THREE.Group(), body = box(), glass = box();
  glass.name = 'glass'; glass.position.x = 0.2; car.add(body, glass);
  const before = glass.geometry.attributes.position.array.slice();
  const dents = new Dents(car, { exclude: (m) => m.name === 'glass' });
  assert.ok(dents.hit(V(0, 0, 1), V(0, 0, -1), 0.3, 1) > 0);
  assert.deepEqual(glass.geometry.attributes.position.array, before);
});

test('dent size is in world units, whatever the scale', () => {
  const mesh = box(); mesh.scale.setScalar(10);
  new Dents(mesh, { crumple: 0, maxDepth: 5 }).hit(V(0, 0, 10), V(0, 0, -3), 2, 4);
  let lowest = 99; const p = mesh.geometry.attributes.position;
  for (let i = 0; i < p.count; i++) if (Math.abs(p.getX(i)) < 1e-6 && Math.abs(p.getY(i)) < 1e-6 && p.getZ(i) > 0) lowest = Math.min(lowest, p.getZ(i));
  assert.ok(Math.abs(lowest - 0.8) < 1e-5);
});

test('bad input gives a clear error', () => {
  assert.throws(() => new Dents({}), /DentKit/);
  assert.throws(() => new Dents(new THREE.Group()), /DentKit/);
  assert.throws(() => new Dents(box()).hit(V(NaN, 0, 0), V(0, 0, 1)), /DentKit/);
  assert.throws(() => new Dents(box()).load([[1, 2]]), /DentKit/);
});
