# VR Interaction Design

## Interaction principles

- Make spatial instruments understandable through persistent visual feedback.
- Use the same domain commands for desktop and VR; only the interaction adapter differs.
- Keep audio timing independent from tracking/render frame rate.
- Calibrate and visualize interaction volume rather than relying on hidden coordinate assumptions.

## Theremin spatial controller — prototype 02

The spatial adapter uses IWSDK's managed XR input stack and a per-frame \`World.onXRFrame\` callback. IWSDK updates tracked input before invoking userland XR-frame callbacks.

The default right-hand index fingertip is sampled from the current \`XRFrame\` using the \`index-finger-tip\` joint. The pose is transformed through the player rig into world space, then into the local coordinates of the floating theremin volume. This uses a real tracked joint pose, not the rendered hand mesh or a controller grip approximation.

The volume follows the viewer's horizontal facing direction and sits approximately 0.72 m in front of the head, 0.36 m below head height. Its default dimensions are 0.72 m wide, 0.48 m high, and 0.24 m deep.

- X maps left-to-right to pitch (MIDI 48–84).
- Y maps bottom-to-top to volume.
- Depth is a tolerance slab, not a third musical axis.
- When the index fingertip enters the volume, the spatial adapter starts a note.
- When the fingertip leaves the volume or tracking is lost, it releases that note and mutes the controller.
- The glowing cursor shows the current fingertip position.
- The grid shows chromatic semitone divisions across the initial three-octave range.

The theremin controller itself remains platform-neutral. The adapter is responsible for reading XR tracking, coordinate conversion, visuals, and entry/exit behavior.

## Input adapters

Create a platform-neutral controller model. Desktop pointer/slider input is useful for development and accessibility. IWSDK hand/controller input adapters translate tracked poses and gestures into normalized controller output. Do not place XR-specific types into the audio or sequencer domain.

## Virtual piano

For hand-tracked keys, use fingertip-to-key surface distance and hysteresis:
- Note-on when crossing the press threshold.
- Note-off when leaving the release threshold.
- Estimate velocity from approach speed, with filtering and sensible caps.
- Track note-instance identity per hand/key to avoid stuck notes.

## Spatial UI

Use IWSDK's supported spatial UI and interaction systems where they fit. Prefer standard DOM/desktop views for dense precision editing such as piano roll and mixer, with VR-friendly spatial controls for performance and rack manipulation.

## Comfort and robustness

- Provide calibration/reset.
- Avoid requiring extreme reach or continuous arm elevation.
- Handle hand tracking loss by releasing active gates/notes safely.
- Expose visual and audio feedback.
- Validate actual Quest hand tracking behavior and browser feature support on hardware.

## Quest validation checklist

1. Serve the development session using HTTPS and open its network URL in Meta Quest Browser.
2. Press **Enter VR** from a user gesture; this also resumes the local audio context.
3. Enable hand tracking on the headset and use the right hand.
4. Move the right index fingertip into the floating rectangular field.
5. Sweep left/right and verify pitch changes continuously.
6. Sweep bottom/top and verify volume changes continuously.
7. Move the fingertip outside the depth/edge bounds and verify the note releases.
8. Hide the hand from tracking and verify the note releases rather than sticking.
9. Repeat for a sustained session and monitor audio glitches, controller drift, and tracking reacquisition.

The repository implementation is not a substitute for this physical-device validation. Record the actual headset/browser result before treating Quest behavior as verified.


## Workstation UI in immersive mode

The existing DOM workstation remains the primary editing surface in VR. When the world enters an immersive visibility state, the page switches to an expanded scrollable layout: the root can scroll vertically, and the dock, browser, track list, and arrangement retain independent scroll regions. Scroll containers use touch/overscroll settings intended for headset pointer and touch interaction. Validate actual Quest Browser DOM-overlay scrolling with both hand and controller input; browser/OS-level scroll gesture behavior can vary by runtime.

## Playable spatial piano and drums

Instrument-track placements carry their instrument family. Piano tracks render a full-width keyboard; drum tracks render an electronic tabletop kit with six pads and two cymbals.

- Both index fingertips can play instruments independently. Piano keys send gated note-on/note-off events; drum pads and cymbals send one-shot hits.
- A controller trigger ray can also play the key or pad it intersects.
- Piano strike velocity is estimated from downward fingertip speed, with a quiet but audible minimum and a capped maximum. Sideways hand movement does not increase velocity.
- Pressed piano keys depress and glow blue. Drum pads compress and flash amber. Feedback returns to the material's original appearance on release.
- Contact is evaluated against each key or pad's local hit region. A lost fingertip releases its held piano notes; adapter disposal and XR reference-space loss also release held notes.
- The VR adapter sends the same timestamped musical note events into the track's instrument and recorder path as other live input. To capture a performance, select the target track, arm it, press Record, play the spatial instrument, then Stop. The recorded take follows the existing clip/arrangement workflow.

The contact thresholds, hand ergonomics, controller ray alignment, and audio timing still require validation on a physical Quest headset. Desktop/browser CI cannot establish headset behavior.

## Fixed studio slots

The immersive studio now uses six fixed docking bays arranged in a shallow arc in front of the player. Green transparent outlines indicate the available slot volumes. Instruments are no longer grabbed or repositioned by either hand: this avoids accidental movement while playing piano keys or drum pads.

The left index fingertip is used to hover a slot. Pinch the left thumb and index finger together while remaining inside a slot for approximately three seconds to trigger its dwell confirmation. The slot gives a stronger green visual confirmation. This is the first interaction layer for the slot workflow; track/representation selection in a contextual menu is the next interaction increment and is not yet wired.

The right-hand pinch is reserved for scratching the turntable record. It does not move studio objects. Fingertip contact with piano keys and drum pads remains independent of slot interaction.

The studio adds hemisphere, ambient, and directional lighting, and the piano chassis/key materials have been brightened for better contrast. Validate lighting, slot reach, hand-tracking thresholds, and dwell timing on the target Quest headset; desktop/browser tests cannot establish headset ergonomics.


## Selectable VR workspace panels — prototype 01

A compact floating toolbar follows the studio anchor in front of the player. It can be activated with either a controller trigger ray or a left-hand index/thumb pinch. The launcher exposes four panel slots: Transport, Track Mixer, Instrument Controls, and Sample Browser. Transport is visible by default; the other panels can be opened and closed independently.

The first increment establishes spatial panel placement, visibility state, and input routing without replacing the existing desktop DOM workstation. The current panel surfaces are labelled spatial placeholders, not yet live controls: transport actions, mixer faders, instrument parameters, and sample-browser selection still need to be connected to the existing workbench domain actions. Panel dragging, resizing, and saved workspace presets are also future increments.

The launcher is anchored to the studio root rather than the wrist, leaving both hands available for instruments. The controller ray and left-hand pinch are the supported launcher inputs in this increment. Validate reach, target size, hand/controller switching, and occlusion on a physical Quest headset; no headset validation is implied by desktop builds.


## VR Transport panel — prototype 02

The Transport panel now exposes Play, Stop, and Record hit targets. Both controller trigger-ray selection and left-hand index/thumb pinch route those actions into the existing workbench transport and recorder callbacks. Play starts the full arrangement through the same audio preparation and missing-sample checks as the desktop Play control. Stop uses the existing panic/stop path. Record toggles the existing recorder start/stop flow, including its track-arm and persistence checks.

This does not create a second audio engine or a VR-specific recording format. The panel remains spatially anchored and currently uses fixed placement. The Mixer, Instrument, and Samples panels were subsequently connected in their own increments. Validate target reach, action feedback, and pinch/controller interaction on Quest hardware.


## VR Track Mixer — prototype 03

The spatial Track Mixer panel now controls the selected project track through the same project model and track audio-bus mix path as the desktop workstation. Previous/Next changes the selected track. Volume changes in 5% steps, pan changes in 10% steps, and Mute/Solo toggle the selected track's existing flags. The panel displays the selected track name, position in the track list, volume, pan, and mute/solo state.

Both controller trigger-ray selection and left-hand index/thumb pinch activate the spatial hit targets. Track selection and mix changes refresh the workstation UI and persist through the existing project repository. Changes are disabled while recording to avoid modifying the mix during an active take.

This first mixer increment uses deliberate step controls rather than continuous draggable faders; finer direct manipulation and per-track multi-strip layouts can follow after the basic Quest interaction is validated. The panel does not create a second mixer or audio path. Verify controller-ray alignment, pinch target reach, state feedback, and audible level/pan/mute/solo behavior on a physical Quest headset.


## VR Instrument Controls — prototype 04

The spatial Instrument Controls panel is connected to the selected track's existing synth editor settings. For synth tracks it shows the oscillator waveform, filter cutoff, and resonance. Previous/Next cycles through the existing oscillator choices (sawtooth, square, triangle, sine); cutoff changes in 500 Hz steps within the desktop editor's 80–18,000 Hz range; resonance changes in 0.1 steps within its 0.1–18 range.

Controller trigger-ray and left-hand index/thumb pinch activate the controls. The adapter calls the same AudioEngine synth-settings method used by the desktop synth editor. The panel reflects the selected track's current settings. Controls are disabled while recording. For non-synth instrument families, the panel identifies the selected instrument and directs the user to its dedicated workstation editor; family-specific spatial controls are a later increment.

Validate parameter feedback, hit-target alignment, and audible oscillator/filter changes on a physical Quest headset. This prototype does not claim headset validation.


## VR Sample Browser

The floating Sample Browser panel pages through the filtered local audio library, including imported, AI-generated, and AI-transformed assets. Previous/Next changes the selected asset; Preview uses the existing browser audio preview path; Assign replaces the source on the currently selected Sampler track through the existing AudioAssetStore and instrument-loading path.

The panel displays the selected asset, origin, position in the list, and whether a Sampler track is available as the target. Assignment is blocked while recording or arrangement playback is active. The panel uses fixed hit targets rather than a scrolling DOM list so it remains usable in headset mode. Physical Meta Quest validation is still required.


## VR Sample Browser — prototype 05

The spatial Sample Browser reads the existing browser-local audio asset library, including imported, AI-generated, and AI-transformed sounds. It presents one asset at a time with its origin and position in the current filtered library. Previous/Next changes the selected asset; Preview uses the existing browser audio-asset data and object-URL playback pattern; Assign loads the selected asset into the active Sampler track.

Assignment reuses the existing AudioAssetStore, AudioEngine sampler loading, project track sampleAssetId/sampleFileName fields, and project persistence. It is blocked while recording or arrangement playback is active and requires a Sampler track to be selected. Audio decoding/loading follows the existing audio-ready behavior; the asset can still be assigned to the project before audio is enabled.

Controller trigger-ray and left-hand index/thumb pinch activate Previous, Preview, Assign, and Next. The panel intentionally shows a single item at a time rather than requiring a scrollable DOM list in the headset. Validate asset browsing, preview audio, sampler assignment, and target reach on a physical Quest headset; this prototype has not been hardware-validated.


## VR Sample Browser controls — prototype 06

The Sample Browser now includes a headset filter cycle for All, Imported, AI Generated, and AI Transformed assets, using the same filter values as the desktop asset browser. Changing the filter resets selection to the first matching asset. A dedicated Stop control halts the current preview and rewinds it; starting another preview continues to replace the previous preview as before.

The filter refreshes the same asset-browser query and does not create a second library. Validate filter contents against the desktop browser, preview stop/restart behavior, and controller/pinch hit targets on a physical Quest headset.


## VR guitar performance controller

The spatial guitar uses the platform-neutral `GuitarController` chord voicings. The left index fingertip selects one of six assignable chord pads above the neck; selection remains active after the hand leaves the pad, so the right hand can strum without having to keep both hands in a narrow pose. The selected pad remains highlighted.

The right index fingertip plays across the string plane:
- A swipe across the string axis (local X) triggers a strum. Low-E-to-high-E travel is a downstroke; the reverse is an upstroke.
- A short movement toward/away from the string plane near one string plucks that string from the selected chord voicing.
- Strings with a `null` pitch in the selected voicing are muted and are not triggered.
- Played strings briefly highlight. Visual feedback follows the same chord data as the audio, so muted strings remain visually inactive.

Leaving the selector area or losing left-hand tracking resets pad-edge detection, allowing the same chord pad to be selected again. Losing right-hand tracking or leaving the play area resets gesture history so reacquisition cannot create a false long swipe. The Quest implementation still requires physical-device validation for gesture thresholds, tracking stability, and comfort.
