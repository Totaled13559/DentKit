# DentKit

Crash dents for [three.js](https://threejs.org). Hit any 3D object, and the metal bends where you hit it.

- One small file, no dependencies
- Works on a single mesh or a whole car
- Dents never rip open at the seams
- Repair everything with one line
- Save the damage as a short list of numbers, for save files or multiplayer

## Get it

Copy `dentkit.js` into your project. That's it.

## Use it

```js
import * as THREE from 'three';
import { Dents } from './dentkit.js';

const dents = new Dents(car);

// where it was hit, which way the hit pushes, how deep, how wide
dents.hit(new THREE.Vector3(0, 1, 2), new THREE.Vector3(0, 0, -1), 0.2, 0.6);

dents.damage;   // 0 is perfect, 1 is wrecked
dents.repair(); // good as new
```

With a physics engine, call `hit()` when two things collide. Use the contact point, the direction of the push, and a depth that grows with the speed:

```js
if (speed > 3) dents.hit(contactPoint, pushDirection, Math.min(speed * 0.02, 0.4), 0.7);
```

## Options

```js
new Dents(car, {
  maxDepth: 0.35,                          // furthest any point can be pushed
  crumple: 0.4,                            // 0 = smooth dents, 1 = rough, crumpled metal
  exclude: (mesh) => mesh.name === 'glass', // parts that should never dent
  onHit: ({ point, moved, damage }) => {}, // play a sound, add sparks...
});
```

## Save and load

```js
const list = dents.save();  // [[x, y, z, dx, dy, dz, depth, radius], ...]
dents.load(list);           // the same dents again, on the same model
```

For multiplayer, send each new hit to the other players and they will see the same dent.

## Good to know

- **Dents need points to move.** A plain box has 8 corners, so nothing bends in the middle. Use a model with plenty of detail, or give the box more segments: `new THREE.BoxGeometry(2, 1, 4, 20, 10, 40)`.
- Sizes are in world units, whatever the scale of your model.
- Each object gets its own copy of its geometry, so identical cars don't share dents.
- Characters with bones (`SkinnedMesh`) and `InstancedMesh` are skipped.
- It changes how things look, not how they collide. Your physics shapes stay the same.

## Run the tests

```
npm install
npm test
```

## Help out

Found a bug or have an idea? Open an issue. Pull requests are welcome. Please run the tests first.

## License

MIT. Use it in anything, including games you sell.
