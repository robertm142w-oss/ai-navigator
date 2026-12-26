import copy
import itertools
import json
import unittest
from pathlib import Path
from prism_optimize import solve, VERSION
EXAMPLE=json.loads(Path(__file__).with_name("example.json").read_text())
class TestOptimizer(unittest.TestCase):
    def test_real_solver_matches_exhaustive_optimum(self):
        a=solve(EXAMPLE)
        self.assertEqual(a["status"],"optimal")
        valid=[]
        for ws in itertools.product(*(j["options"] for j in EXAMPLE["jobs"])):
            occupancy=set();loads={w["id"]:0 for w in EXAMPLE["workers"]};cost=0
            for w,j in zip(ws,EXAMPLE["jobs"]):
                if (w,j["slot"]) in occupancy:break
                occupancy.add((w,j["slot"]))
                loads[w]+=j["units"];cost+=j["options"][w]
            else:
                if all(loads[w["id"]]<=w["capacity"] for w in EXAMPLE["workers"]):valid.append(cost)
        self.assertEqual(a["objective"],min(valid))
        self.assertEqual(len(a["assignments"]),len(EXAMPLE["jobs"]))
        self.assertEqual(len({(x["worker"],x["slot"]) for x in a["assignments"]}),len(a["assignments"]))
    def test_infeasible_not_false_success(self):
        r=copy.deepcopy(EXAMPLE)
        for job in r["jobs"]:job["options"]={"worker_a":1}
        self.assertEqual(solve(r)["status"],"infeasible")
    def test_invalid_requests(self):
        for r in [None,{},{"version":VERSION,"workers":[],"jobs":[]}, {**EXAMPLE,"extra":True}]:
            self.assertEqual(solve(r)["status"],"invalid")
        r=copy.deepcopy(EXAMPLE);r["jobs"][0]["units"]=True
        self.assertEqual(solve(r)["status"],"invalid")
    def test_capacity_constraint(self):
        r=copy.deepcopy(EXAMPLE)
        for worker in r["workers"]:worker["capacity"]=0
        self.assertEqual(solve(r)["status"],"infeasible")
if __name__=="__main__": unittest.main()
