# Manual Android verification checklist: full-screen orb and Spatial Gesture Engine

**Type of test: physical device.** None of these has been run yet. Fill in the result column on the phone.
Primary device: Samsung Galaxy A17. Also try one older supported phone if you have one.

Before starting: install the APK from GitHub → Releases → draft **The Word N**, open the app, and wait for the opening animation to finish.

| # | Check | How | Expected | Result |
|---|---|---|---|---|
| 1 | Full screen, no square | Hold the orb, drag it to each corner | Orb moves anywhere. No box, border or clipped edge around it. Background stays visible. | |
| 2 | Past every edge | Drag it halfway off the left, right, top and bottom | Part of the orb is cut off only by the screen edge. It stays there when released. | |
| 3 | Throw through an edge | Hold, then flick hard toward an edge and let go | It leaves the screen, comes back from the opposite side, and settles | |
| 4 | Roaming | Leave the app untouched about 30–60 s with nothing open | The orb hops or glances, wanders off an edge, and returns from another edge to the same spot | |
| 5 | Depth: far | Pinch on the orb | Orb shrinks, caption says “… · Far”, short vibration | |
| 6 | Depth: near | Spread on the orb | Orb grows, caption says “… · Near” | |
| 7 | Nine regions | Move the orb through all 9 areas | Caption names each: Upper left … Lower right | |
| 8 | Hysteresis | Park the orb right on a region border and nudge it slightly | Zone does not flicker back and forth | |
| 9 | Clockwise vs counterclockwise | Center · Middle: draw a clockwise circle, then a counterclockwise one | Clockwise opens the text box. Counterclockwise says “Nothing assigned here”. | |
| 10 | Same gesture, different place | Clockwise circle at Lower center, then Upper center | Saved lessons open, then Navigation + Earth | |
| 11 | Unavailable shown honestly | Clockwise circle at Center · Far | “Knowledge and memory search is not available yet”. Nothing else happens. | |
| 12 | No accidental commands | Watch the orb float and roam for 2 minutes without touching | No command runs, no caption saying a command ran | |
| 13 | Wiggle is not a spin | Wiggle the orb side to side | Help card appears. No command runs. | |
| 14 | Cooldown | Draw two clockwise circles quickly at Center · Middle | Only one command runs | |
| 15 | Classic gestures | Tap, hold, swipe up/down/left/right, flick up, two-finger tap | Same results as before this update | |
| 16 | Rotation | Two-finger twist; two fingers moving together | Orb rolls, or turns in 3D, then eases back to face you | |
| 17 | Haptics | Pick up the orb, change zone, run a command | Short vibrations. Turn off “Vibrate when …” and repeat: no vibration. | |
| 18 | Corner icon | Look at the bottom-right corner; move the orb around; tap the icon | Small icon that never moves. Tapping it opens Permissions & controls. Easy to hit. | |
| 19 | Controls sections | Scroll the menu | AI processing, Voice interaction, Learning and memory, Navigation assistance, Local data processing, Gesture controls, Automatic function selection, Spatial command customization, Animation and performance, Reset to defaults | |
| 20 | Customize | Spatial commands → Upper right, Near, Counterclockwise → Show diagnostics → Assign. Move the orb there and draw a counterclockwise circle. | Diagnostics shown | |
| 21 | Demonstrate gesture | Draw a circle on the editor's pad | Gesture field switches to the matching direction | |
| 22 | Assignments persist | Force-stop the app (Settings → Apps → The Word → Force stop) and reopen | The new assignment is still there, and the orb is where you left it | |
| 23 | Preferences persist | Turn off Living movement and Vibrate, force-stop, reopen | Both still off | |
| 24 | Persist across update | Install the next APK build over this one | Assignments and settings are kept | |
| 25 | Confirm mode | Turn off “Run a spatial command as soon as it is recognized”, then spin at Center · Middle | Caption asks for a tap. Tapping the orb runs it. Waiting more than 4 s cancels it. | |
| 26 | Reset | Reset to defaults | Assignments back to defaults, orb back to the center. Saved lessons still there. | |
| 27 | Denied microphone | Deny the microphone in Android settings, then spin at Center · Near | Clear message. No crash. | |
| 28 | Denied camera | Deny the camera, then spin at Right · Near | Android asks or the app explains. No crash. | |
| 29 | Denied location | Deny location, then start navigation | Clear message. No crash. | |
| 30 | Orientation | Rotate to landscape and back with the orb in Upper right | Orb stays in the same zone. No stretching. | |
| 31 | Background pause | Open the app, press Home for 1 minute, come back | Orb resumes. Battery usage while in the background ≈ 0. | |
| 32 | Performance | Use the app 10 minutes: move, spin, roam | Smooth. Phone not hot. If it stutters, Rendering → Battery saver. | |
| 33 | Memory | Settings → Developer options → Running services (or Android Studio Profiler): note memory after 1 and after 10 minutes | No steady growth | |
| 34 | Reduced motion | Android Settings → Accessibility → Remove animations, then reopen the app | No roaming or hops. Orb can still be moved by hand. | |
| 35 | Voice and transcription | Tap the orb and speak | Listening animation, waveform and transcript as before | |
| 36 | Navigation arrow | Swipe left, enter coordinates, start | Arrow shows and points as before | |
