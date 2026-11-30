# The Word offline integration plan

## Radio readings and the Shape Lab

The app preview and Android web bundle can import rtl_433-style JSON, simulate readings, group exact repeated observations, and export the graph alongside the original readings. This feature runs locally and works without a radio. Readings with missing sensor identity or time stay separate. An exact repeat is a grouping rule, and the export retains which input rows support each event.

The Radio Lab graph is a deterministic output. The independent Shape Lab exercise should give The Word the original specimens without access to the expected answers. Score reconstruction and interpretation separately. Repeat with semantic labels removed. Test usefulness by comparing The Word's proposed timeline or diagnostic against known cases and a baseline.

## Next integration steps

| Phase | Work | Acceptance |
|---|---|---|
| Android diagnostics | Record calculator command, intent dispatch, return and interrupted-run checkpoints locally. Adapt the app's report flow to the existing opt-in tester endpoint. | Distinguish dispatch failure, successful handoff and an interrupted run on a Galaxy A17 and Cricket Ion. Treat intent dispatch as evidence of a handoff attempt. |
| Optional radio bridge | Accept an exported file first, then add a local MQTT reader for an independently running rtl_433 instance if hardware is available. Evaluate Meshtastic and MeshCore as separate transports. | Replay a recorded fixture without hardware. On owned hardware, verify source selection, reconnect and repeated readings. |
| Local voice | Prototype Wyoming for voice transport and evaluate selected OVOS components. Verify the engine and model licenses separately before bundling a voice. | Complete a local voice command with internet disconnected and measure response time on target devices. |
| Authorized device control | Try Home Assistant MCP with a narrow set of user-authorized entities, starting with state reads. Evaluate native Android BLE or Bleak according to where the bridge runs. | Confirm unapproved devices are inaccessible and user-authorized actions can be audited. |
| Distribution | Pin source versions and record licenses, notices, model terms and firmware terms before shipping. Evaluate 01, GPL Piper, rtl_433 and radio firmware individually before redistributing any code or binaries. | Review the exact APK and any companion packages against the applicable terms. |

Dependencies and documentation: [OVOS Core](https://github.com/OpenVoiceOS/ovos-core), [Wyoming](https://github.com/OHF-Voice/wyoming), [Home Assistant MCP](https://www.home-assistant.io/integrations/mcp_server/), [rtl_433](https://github.com/merbanan/rtl_433), [Meshtastic firmware](https://github.com/meshtastic/firmware), [MeshCore](https://github.com/meshcore-dev/MeshCore), [Piper licensing](https://github.com/OHF-Voice/piper1-gpl/blob/main/docs/LICENSING.md), [01](https://github.com/OpenInterpreter/01), [Bleak](https://github.com/hbldh/bleak).

Start on the devices already available. Review a hardware purchase separately if the simulated and recorded-reading tests establish a use for it.
