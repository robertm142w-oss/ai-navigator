"""Offline desktop check against the shipped Toy Universe integrator."""
from pathlib import Path
import json
import subprocess
import numpy as np
from scipy.integrate import solve_ivp

source = (Path(__file__).resolve().parents[2] / "www/tools/prism-lab/index.html").read_text()
core = source[source.index("export const MODEL_ID"):source.index("const $=id")]
bodies = source[source.index("const originalBodies="):source.index("const secPerYear=")]
exercise = """
const start=createUniverse({bodies:originalBodies});
function evolve(n){
 let state=start;
 for(let i=0;i<n;i++) state=stepUniverse(state,1/n);
 return state.bodies;
}
console.log(JSON.stringify([start,evolve(365),evolve(730)]));
"""
initial, coarse, fine = json.loads(subprocess.run(
    ["node", "--input-type=module"], input=core+bodies+exercise,
    text=True, capture_output=True, check=True, timeout=15).stdout)
def relative(pair):
    return np.array([pair[1][k]-pair[0][k] for k in ("x","y","vx","vy")])
mu = 4*np.pi**2*sum(body["mass"] for body in initial["bodies"])
def derivative(t, state):
    pos = state[:2]
    return np.r_[state[2:], -mu*pos/(pos@pos+initial["softeningAU"]**2)**1.5]
ref=solve_ivp(derivative,(0,1),relative(initial["bodies"]),method="DOP853",
              rtol=1e-12,atol=1e-14)
if not ref.success:
    raise RuntimeError(ref.message)
errors=[float(np.linalg.norm(relative(pair)[:2]-ref.y[:2,-1])) for pair in (coarse,fine)]
print(json.dumps(dict(steps=[365,730],relative_position_error_au=errors)))
if not (errors[0]<0.001 and errors[1]<errors[0]*0.3):
    raise SystemExit("Orbit convergence check failed")
