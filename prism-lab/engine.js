/**
 * PRISM Toy Universe — Stage One scientific baseline.
 *
 * Model: Newtonian N-body gravity in AU, solar masses, and Julian years.
 * G = 4π² AU³ / (solar mass · year²). Light signals propagate at c in AU/year
 * as straight, constant-speed tracers. Stage One intentionally does not model
 * general relativity, gravitational lensing, expansion, or quantum effects.
 */
export const MODEL_ID = "newtonian-nbody-light-tracer-v1";
export const GRAVITATIONAL_CONSTANT = 4 * Math.PI * Math.PI;
export const SPEED_OF_LIGHT_AU_PER_YEAR = 63241.07708426628;
export const DEFAULT_SOFTENING_AU = 1e-4;

function finite(value, name) {
  if (!Number.isFinite(value)) throw new TypeError(name + " must be a finite number");
  return value;
}

function positive(value, name) {
  finite(value, name);
  if (value <= 0) throw new RangeError(name + " must be greater than zero");
  return value;
}

function normalizeBody(body, index) {
  if (!body || typeof body !== "object") throw new TypeError("Each body must be an object");
  const id = String(body.id ?? "body-" + index);
  if (!id.trim()) throw new TypeError("Body id cannot be empty");
  const mass = positive(body.mass, "body mass");
  const x = finite(body.x, "body x");
  const y = finite(body.y, "body y");
  const vx = finite(body.vx ?? 0, "body vx");
  const vy = finite(body.vy ?? 0, "body vy");
  return { id, name: String(body.name ?? id), mass, x, y, vx, vy };
}

export function createUniverse(options = {}) {
  const source = Array.isArray(options.bodies) ? options.bodies : [];
  if (source.length < 1 || source.length > 128) {
    throw new RangeError("A universe must contain between 1 and 128 bodies");
  }
  const bodies = source.map(normalizeBody);
  if (new Set(bodies.map(body => body.id)).size !== bodies.length) {
    throw new RangeError("Body ids must be unique");
  }
  const softening = options.softeningAU ?? DEFAULT_SOFTENING_AU;
  positive(softening, "softeningAU");
  return {
    model: MODEL_ID,
    units: { distance: "AU", mass: "solar mass", time: "Julian year" },
    timeYears: 0,
    stepCount: 0,
    softeningAU: softening,
    bodies,
    lightSignals: []
  };
}

function accelerations(bodies, softeningAU) {
  const eps2 = softeningAU * softeningAU;
  return bodies.map((body, i) => {
    let ax = 0, ay = 0;
    for (let j = 0; j < bodies.length; j++) {
      if (i === j) continue;
      const other = bodies[j];
      const dx = other.x - body.x;
      const dy = other.y - body.y;
      const r2 = dx * dx + dy * dy + eps2;
      const invR3 = 1 / (r2 * Math.sqrt(r2));
      const scale = GRAVITATIONAL_CONSTANT * other.mass * invR3;
      ax += dx * scale;
      ay += dy * scale;
    }
    return { ax, ay };
  });
}

/** One velocity-Verlet (kick-drift-kick) integration step. Returns a new state. */
export function stepUniverse(universe, dtYears) {
  positive(dtYears, "dtYears");
  if (!universe || universe.model !== MODEL_ID || !Array.isArray(universe.bodies)) {
    throw new TypeError("A compatible PRISM toy-universe state is required");
  }
  const oldBodies = universe.bodies;
  const a0 = accelerations(oldBodies, universe.softeningAU);
  const half = oldBodies.map((body, i) => ({
    ...body,
    vx: body.vx + 0.5 * a0[i].ax * dtYears,
    vy: body.vy + 0.5 * a0[i].ay * dtYears
  }));
  const drifted = half.map(body => ({
    ...body,
    x: body.x + body.vx * dtYears,
    y: body.y + body.vy * dtYears
  }));
  const a1 = accelerations(drifted, universe.softeningAU);
  const bodies = drifted.map((body, i) => ({
    ...body,
    vx: body.vx + 0.5 * a1[i].ax * dtYears,
    vy: body.vy + 0.5 * a1[i].ay * dtYears
  }));
  const lightSignals = universe.lightSignals.map(signal => {
    if (signal.arrived) return { ...signal };
    const remaining = Math.max(0, signal.distanceRemainingAU - SPEED_OF_LIGHT_AU_PER_YEAR * dtYears);
    const travelled = signal.distanceRemainingAU - remaining;
    return {
      ...signal,
      x: signal.x + signal.directionX * travelled,
      y: signal.y + signal.directionY * travelled,
      distanceRemainingAU: remaining,
      elapsedYears: signal.elapsedYears + dtYears,
      arrived: remaining <= 1e-12
    };
  });
  return {
    ...universe,
    timeYears: universe.timeYears + dtYears,
    stepCount: universe.stepCount + 1,
    bodies,
    lightSignals
  };
}

/** Launch a straight-line light tracer from (x,y) toward (targetX,targetY). */
export function launchLightSignal(universe, { x, y, targetX, targetY, id } = {}) {
  if (!universe || universe.model !== MODEL_ID) throw new TypeError("Compatible universe required");
  [x, y, targetX, targetY].forEach((v, i) => finite(v, ["x", "y", "targetX", "targetY"][i]));
  const dx = targetX - x, dy = targetY - y;
  const distance = Math.hypot(dx, dy);
  if (distance === 0) throw new RangeError("Light signal target must differ from its origin");
  const signal = {
    id: String(id ?? "light-" + (universe.lightSignals.length + 1)),
    x, y,
    directionX: dx / distance,
    directionY: dy / distance,
    distanceRemainingAU: distance,
    totalDistanceAU: distance,
    elapsedYears: 0,
    arrived: false
  };
  if (universe.lightSignals.some(item => item.id === signal.id)) {
    throw new RangeError("Light signal ids must be unique");
  }
  return { ...universe, lightSignals: [...universe.lightSignals, signal] };
}

export function measureUniverse(universe) {
  if (!universe || universe.model !== MODEL_ID) throw new TypeError("Compatible universe required");
  let kineticEnergy = 0, potentialEnergy = 0, momentumX = 0, momentumY = 0;
  const bodies = universe.bodies;
  for (let i = 0; i < bodies.length; i++) {
    const a = bodies[i];
    kineticEnergy += 0.5 * a.mass * (a.vx * a.vx + a.vy * a.vy);
    momentumX += a.mass * a.vx;
    momentumY += a.mass * a.vy;
    for (let j = i + 1; j < bodies.length; j++) {
      const b = bodies[j];
      const distance = Math.sqrt((b.x - a.x) ** 2 + (b.y - a.y) ** 2 + universe.softeningAU ** 2);
      potentialEnergy -= GRAVITATIONAL_CONSTANT * a.mass * b.mass / distance;
    }
  }
  return {
    timeYears: universe.timeYears,
    stepCount: universe.stepCount,
    kineticEnergy,
    potentialEnergy,
    totalEnergy: kineticEnergy + potentialEnergy,
    momentumX,
    momentumY,
    bodyCount: bodies.length,
    lightSignalCount: universe.lightSignals.length,
    arrivedLightSignals: universe.lightSignals.filter(signal => signal.arrived).length
  };
}

export function exportUniverse(universe) {
  measureUniverse(universe); // Validate the state before exporting.
  return JSON.stringify(universe, null, 2);
}
