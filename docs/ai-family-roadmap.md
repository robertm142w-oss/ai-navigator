# AI family roadmap
Priority: reusable AI core first; zero spending. Preserve The Word and AI Navigator as independent apps sharing versioned core code, not private memory by default.

Research candidates: A2A https://a2a-protocol.org/v1.0.0/ (open agent interoperability, JS and Java SDKs); Android Nearby Connections https://developers.google.com/nearby/connections/overview (offline transport, proprietary Google API dependency and device compatibility to assess); native Bluetooth/Wi-Fi Direct and Android IPC alternatives; CrewAI, AutoGen, CAMEL and LangGraph as reference frameworks; GTFS transit data and pedestrian pathways.

Design: capability discovery, authenticated opt-in peer exchange, local independent operation, deduplicated tasks and provenance-tagged knowledge, no automatic trust of peer instructions or private data sharing. Possibility Engine proposes alternatives, tests in isolated environments, compares accuracy, resource cost and reliability against baseline, preserves failed hypotheses and rollback; require approval before production modifications. Shared verified knowledge is distinct from model retraining.

Navigator: persistent transit context, sensor fusion and explicit boarding location instructions; see transit-transfer-awareness.md. Branding: original spinning arrow, optional sensor-responsive home screen widget subject to OS/battery restrictions; separate from core priorities.

Acceptance: two independent clients exchange a capability request and verified result; offline reconnect and deduplication; spoofed peer rejected; experiment rollback; no paid dependencies. Status: research roadmap only; A2A and Nearby documentation reviewed, compatibility and integration untested.