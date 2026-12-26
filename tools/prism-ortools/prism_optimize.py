"""Optional desktop PRISM optimization provider. No networking or native device access."""
import json
import re
import sys

VERSION = "prism.assignment.v1"
MAX_BYTES = 65536
ID = re.compile(r"^[A-Za-z0-9_-]{1,48}$")

def require(condition, message):
    if not condition:
        raise ValueError(message)

def exact_keys(obj, keys):
    return isinstance(obj, dict) and set(obj) == set(keys)

def valid_id(value):
    return isinstance(value, str) and ID.fullmatch(value) is not None

def bounded_int(value, low, high):
    return type(value) is int and low <= value <= high

def validate(request):
    require(exact_keys(request, ("version", "workers", "jobs")), "Invalid request fields.")
    require(request["version"] == VERSION, "Unsupported contract version.")
    workers, jobs = request["workers"], request["jobs"]
    require(isinstance(workers,list) and 1 <= len(workers) <= 24, "Require 1–24 workers.")
    require(isinstance(jobs,list) and 1 <= len(jobs) <= 60, "Require 1–60 jobs.")
    capacities = {}
    for worker in workers:
        require(exact_keys(worker, ("id", "capacity")), "Invalid worker fields.")
        key, cap = worker["id"], worker["capacity"]
        require(valid_id(key) and key not in capacities, "Invalid or duplicate worker id.")
        require(bounded_int(cap, 0, 1000), "Invalid worker capacity.")
        capacities[key] = cap
    seen = set()
    for job in jobs:
        require(exact_keys(job, ("id", "slot", "units", "options")), "Invalid job fields.")
        key = job["id"]
        require(valid_id(key) and key not in seen, "Invalid or duplicate job id.")
        seen.add(key)
        require(valid_id(job["slot"]), "Invalid slot.")
        require(bounded_int(job["units"], 1, 1000), "Invalid job units.")
        options = job["options"]
        require(isinstance(options, dict) and 1 <= len(options) <= len(capacities), "Invalid options.")
        for worker, cost in options.items():
            require(worker in capacities and bounded_int(cost, 0, 100000), "Invalid worker or cost.")
    return capacities, jobs

def solve(request):
    try:
        capacities, jobs = validate(request)
    except (ValueError, TypeError) as exc:
        return {"version": VERSION, "status": "invalid", "message": str(exc)}
    try:
        from ortools.sat.python import cp_model
    except ImportError:
        return {"version":VERSION, "status":"unavailable", "message":"Optional OR-Tools provider is not installed."}
    model = cp_model.CpModel()
    variables = {}
    for job in jobs:
        key = job["id"]
        for worker in sorted(job["options"]):
            variables[key,worker] = model.new_bool_var(f"{key}_{worker}")
        model.add_exactly_one(variables[key,w] for w in sorted(job["options"]))
    for worker, cap in sorted(capacities.items()):
        model.add(sum(j["units"]*variables[j["id"],worker] for j in jobs if (j["id"],worker) in variables) <= cap)
        for slot in sorted({j["slot"] for j in jobs}):
            model.add_at_most_one(variables[j["id"],worker] for j in jobs if j["slot"] == slot and (j["id"],worker) in variables)
    model.minimize(sum(cost*variables[j["id"],w] for j in jobs for w,cost in j["options"].items()))
    solver = cp_model.CpSolver()
    solver.parameters.max_time_in_seconds = 3
    solver.parameters.num_search_workers = 1
    solver.parameters.random_seed = 0
    result = solver.solve(model)
    status = solver.status_name(result).lower()
    out = {"version":VERSION, "status":status, "provider":"ortools-cp-sat"}
    if result in (cp_model.OPTIMAL, cp_model.FEASIBLE):
        assignments = [{"job":j["id"],"worker":w,"slot":j["slot"],"units":j["units"],"cost":cost}
                        for j in jobs for w,cost in sorted(j["options"].items())
                        if solver.value(variables[j["id"],w])]
        out.update(assignments=assignments, objective=sum(a["cost"] for a in assignments),
                   best_bound=solver.best_objective_bound)
    return out

def main():
    try:
        data = sys.stdin.buffer.read(MAX_BYTES+1)
        require(len(data)<=MAX_BYTES, "Request exceeds 64 KiB.")
        def unique_object(pairs):
            result = {}
            for k,v in pairs:
                require(k not in result, "Duplicate JSON field.")
                result[k]=v
            return result
        request = json.loads(data, object_pairs_hook=unique_object)
        out = solve(request)
    except (ValueError, TypeError, RecursionError) as exc:
        out = {"version":VERSION,"status":"invalid","message":str(exc)}
    print(json.dumps(out,separators=(",",":")))
    return 0 if out["status"] in ("optimal","feasible","infeasible","unknown") else 2

if __name__=="__main__":
    raise SystemExit(main())
