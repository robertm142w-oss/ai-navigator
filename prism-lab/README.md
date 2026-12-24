# PRISM Toy Universe — Stage One

**Status:** implemented in an isolated development branch; automated verification pending.

Stage One establishes a small, inspectable, reproducible baseline before any experimental Causal-Light rules are introduced.

## Model included

- Newtonian N-body gravity in two spatial dimensions.
- Units: astronomical units (AU), solar masses, and Julian years.
- Gravitational constant: (G = 4\pi^2\) AU³/(solar mass · year²).
- Velocity-Verlet (kick-drift-kick) integration.
- Finite-speed light signals at (c = 299,792,458\) m/s, expressed in AU/year, as straight-line tracers.
- Diagnostics for kinetic energy, potential energy, total energy, and linear momentum.
- JSON export of the complete simulation state.

## Scientific boundary

This is a deliberately small Newtonian teaching/research sandbox, not a full model of the universe. Stage One does **not** claim to simulate general relativity, gravitational lensing, cosmological expansion, quantum mechanics, or the origin of spacetime. Light tracers are not deflected by gravity in this first version. These limitations are explicit so the model can be validated honestly.

## Reproducibility and checks

The Node test suite checks a Sun–Earth-like circular orbit, energy drift, momentum, finite-speed light travel over one AU, deterministic/immutable stepping, invalid-input rejection, and JSON round-tripping.

Run:

```bash
node --test tests/toy-universe-stage-one.test.mjs
```

## Next Stage One deliverable

A lightweight visual interface will expose initial conditions, pause/step/reset controls, model assumptions, live diagnostics, and export. The visual interface must remain a view/controller over this engine; it must not contain separate physics formulas.
