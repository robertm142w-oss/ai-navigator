const test = require('node:test');
const assert = require('node:assert/strict');

const {
  MODEL_ID, SPEED_OF_LIGHT_AU_PER_YEAR, createUniverse, stepUniverse,
  launchLightSignal, measureUniverse, exportUniverse
} = await import('../prism-lab/engine.js');

function sunEarth() {
  return createUniverse({ bodies: [
    { id: 'sun', name: 'Sun', mass: 1, x: 0, y: 0, vx: 0, vy: 0 },
    { id: 'earth', name: 'Earth', mass: 3.003e-6, x: 1, y: 0, vx: 0, vy: 2 * Math.PI }
  ]});
}

test('baseline declares its model and physical unit system', () => {
  const universe = sunEarth();
  assert.equal(universe.model, MODEL_ID);
  assert.deepEqual(universe.units, { distance: 'AU', mass: 'solar mass', time: 'Julian year' });
  assert.equal(universe.bodies.length, 2);
});

test('velocity-Verlet keeps the Sun-Earth orbit bounded and energy drift small', () => {
  let universe = sunEarth();
  const initial = measureUniverse(universe);
  for (let i = 0; i < 365; i++) universe = stepUniverse(universe, 1 / 365);
  const final = measureUniverse(universe);
  const relativeEnergyDrift = Math.abs(final.totalEnergy - initial.totalEnergy) / Math.abs(initial.totalEnergy);
  const earth = universe.bodies.find(body => body.id === 'earth');
  assert.ok(Math.hypot(earth.x, earth.y) > 0.98 && Math.hypot(earth.x, earth.y) < 1.02);
  assert.ok(relativeEnergyDrift < 0.01, 'relative energy drift was ' + relativeEnergyDrift);
  assert.equal(final.stepCount, 365);
  assert.ok(Math.abs(final.momentumX - initial.momentumX) < 1e-8);
  assert.ok(Math.abs(final.momentumY - initial.momentumY) < 1e-8);
});

test('light tracer travels at the defined speed and reaches a target one AU away', () => {
  let universe = createUniverse({ bodies: [{ id: 'sun', mass: 1, x: 0, y: 0 }] });
  universe = launchLightSignal(universe, { x: 0, y: 0, targetX: 1, targetY: 0 });
  const travelYears = 1 / SPEED_OF_LIGHT_AU_PER_YEAR;
  const oneSecondYears = 1 / 31557600;
  const steps = Math.ceil(travelYears / oneSecondYears);
  for (let i = 0; i < steps; i++) universe = stepUniverse(universe, oneSecondYears);
  const signal = universe.lightSignals[0];
  assert.equal(signal.arrived, true);
  assert.ok(Math.abs(signal.x - 1) < 1e-9);
  assert.ok(Math.abs(signal.elapsedYears - travelYears) <= oneSecondYears);
});

test('state updates are immutable and repeatable', () => {
  const original = sunEarth();
  const first = stepUniverse(original, 1 / 365);
  const second = stepUniverse(original, 1 / 365);
  assert.notEqual(first, original);
  assert.deepEqual(first, second);
  assert.equal(original.stepCount, 0);
});

test('invalid bodies, duplicate ids, and invalid timesteps are rejected', () => {
  assert.throws(() => createUniverse({ bodies: [{ id: 'bad', mass: 0, x: 0, y: 0 }] }), /greater than zero/);
  assert.throws(() => createUniverse({ bodies: [
    { id: 'same', mass: 1, x: 0, y: 0 }, { id: 'same', mass: 1, x: 1, y: 0 }
  ]}), /unique/);
  assert.throws(() => stepUniverse(sunEarth(), 0), /greater than zero/);
});

test('export is valid JSON and preserves diagnostics-relevant state', () => {
  const universe = stepUniverse(sunEarth(), 1 / 365);
  const restored = JSON.parse(exportUniverse(universe));
  assert.equal(restored.model, MODEL_ID);
  assert.equal(restored.stepCount, 1);
  assert.equal(restored.bodies.length, 2);
});
