# Transit transfer awareness

Goal: tell riders where to stand and whether to stay aboard, rather than relying on overlapping map lines. Zero-cost development; investigate TriMet GTFS and realtime, GTFS pathways and OpenStreetMap pedestrian crossings.

Requirements:
- Persist active trip, route, direction, boarding stop and intended transfer locally with opt-in; allow resume and deletion.
- Resolve boarding stop IDs, platform codes, direction and current service alerts; distinguish station from platform.
- Explicit instructions: stay aboard, stay at stop, move to named platform, or cross at verified pedestrian crossing. Never infer a safe crossing from straight-line geometry.
- When GPS accuracy overlaps candidate stops, request confirmation using vehicle headsign, stop ID or landmarks; do not guess. Missing or conflicting data must be disclosed.
- Voice and optional vibration cues; no continuous location collection without permission.

Acceptance tests: restart while aboard; opposite-side bus stops with overlapping accuracy circles; same-platform transfer; center-platform transfer; missing signs; unverified crossing; changed platform; offline/stale feed. Use Gateway transfer as a test scenario, not a hardcoded live platform assignment.

Status: requirements only; feed availability, integration and physical tests pending.