# PRISM optional OR-Tools provider

PRISM remains the permanent reasoning, validation and orchestration layer. This is an optional local desktop CP-SAT solver, not a PRISM replacement. It accepts bounded, versioned assignment requests and reports exact solver status. Workloads run in a one-shot child process and are not loaded on Android at startup.

## Run (Linux/macOS, Python 3.12; Windows use .venv\Scripts\python.exe)
```sh
python -m venv .venv
.venv/bin/python -m pip install --only-binary=:all: -r requirements.lock.txt
.venv/bin/python -m unittest -v
node --test provider.test.cjs
.venv/bin/python prism_optimize.py < example.json
```
The package is not copied to Android; it is approximately 249 MiB installed in the tested Linux virtual environment, and the small test process peaked at about 103 MiB RSS. The Node client uses no shell and kills a request after 10 seconds; the solver itself has a three-second limit and one search worker. No external services or paid solvers required.

The input uses discrete nonoverlapping slot identifiers (not arbitrary time intervals), integer capacities and costs. Each job must be assigned to an eligible worker; a worker may handle at most one job in any given slot. It minimizes the supplied total cost. A realistic schedule must use correctly modeled slots, costs and constraints; no legal or staffing guarantees are inferred.

## Shared libraries / no static build
The installed official OR-Tools 9.15.6755 Python wheel was tested on Linux x86_64. The extension's ELF DT_NEEDED includes libortools.so.9, libprotobuf.so.33.1.0 and additional shared libraries; ldd resolves them. The OR-Tools library is 33,175,344 bytes. This proves dynamic linking of the installed extension, not that every upstream object is dynamically linked. No need to rebuild a working package just to obtain shared linking.

If a lean native C++ source build is later required, upstream v9.15 (commit 551ad10d94835c99e5e1e684500d3db398c0e345) exposes BUILD_SHARED_LIBS. Illustrative CMake recipe, not built here:
```sh
cmake -S /path/to/or-tools-v9.15 -B build-shared \
  -DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=ON -DBUILD_CXX=ON \
  -DBUILD_DEPS=ON -DBUILD_PYTHON=OFF -DBUILD_JAVA=OFF -DBUILD_DOTNET=OFF \
  -DBUILD_SAMPLES=OFF -DBUILD_EXAMPLES=OFF -DBUILD_TESTING=OFF \
  -DUSE_GUROBI=OFF -DUSE_CPLEX=OFF -DUSE_SCIP=OFF -DUSE_HIGHS=OFF
cmake --build build-shared --parallel 2
```
Turning BUILD_PYTHON off avoids Python stub generation entirely for the C++ build; it does **not** produce the Python wrapper used above. If building a Python wrapper from source without stubs, implement and validate the separate typing-generation CMake option; do not disable runtime protobuf generation. BUILD_SHARED_LIBS only changes the default for targets without an explicit library type, so inspect actual build artifacts and dependencies. No source build or Android ABI validation was performed.

## Dynamic UI
`provider.cjs` is a one-shot Node caller for PRISM. `openui_result.cjs` converts feasible output to a bounded read-only ResultTable document. The Word can display validated OpenUI responses to explicit visual requests through the sandboxed renderer. Ordinary replies are unchanged. The desktop result-to-UI handoff was exercised in a Chromium workspace fixture, not through a live mobile model or deployed server. Live desktop-to-phone transport requires an authorized local connection and remains unimplemented.

## Evidence
- 4 Python tests: optimal matches exhaustive oracle, infeasibility, invalid inputs, capacity.
- 4 Node tests: real solver, absent provider, oversized input, generated ResultTable.
- Example objective 6 with verified optimal status and best bound 6.
- Real Chromium mobile-width fixture: dynamic table rendered through official OpenUI; rejected Query; no external requests or JS errors; closed and preserved host input.
- pip check: no broken requirements; shared libraries resolve. Not a vulnerability audit.
- Production keys, app ID, build workflows, existing PRISM math and data untouched; A17 and full app regression tests pending.

## License
OR-Tools is Apache-2.0 (https://github.com/google/or-tools/blob/v9.15/LICENSE). No upstream binaries are committed here. Install official wheels locally; preserve their license/notice files and review transitive dependency terms before distribution. See https://cmake.org/cmake/help/latest/variable/BUILD_SHARED_LIBS.html for shared-library behavior.
