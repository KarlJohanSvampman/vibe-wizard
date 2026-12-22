# Sampler Zone Editor — Implementation Specification

## Goal

Turn the multisample mapping added in PR #109 into an editable instrument rather than an import-only workflow. The editor must work in the desktop workbench and remain usable in the shared Quest interface.

This document defines the first UI increment. It does not claim that the editor is implemented.

## User workflow

1. Select a Sampler track and open its Sample Editor.
2. See every mapped zone in a compact list. Each row identifies the source asset, root key, key range, velocity range, and loop state.
3. Select a zone to edit its mapping without re-importing the audio.
4. Add another sample as a new zone using the existing import controls.
5. Audition the selected zone at its root note and audition the whole instrument across its mapped ranges.
6. Delete a zone, with a clear warning when deleting the final zone would leave the sampler empty.

## Zone properties

The selected-zone editor exposes:

- Root note (MIDI 0–127).
- Low and high key (MIDI 0–127); the root must remain inside the key range.
- Low and high velocity (MIDI 1–127).
- Optional round-robin group. Zones in the same group and matching key/velocity region are alternates, not competing velocity layers.
- Optional loop enabled state and loop start/end in seconds.

Loop values are stored on the zone as `loopStartSeconds` and `loopEndSeconds`. A disabled loop should clear both values rather than persist stale points. Loop points must be finite, ordered, non-negative, and no later than the decoded sample duration.

## Editing semantics

- Selecting a zone must not change the currently selected track or the global sampler playback settings.
- Editing fields should update a draft; Apply commits one project-history entry and persists once. Cancel restores the saved zone values.
- Replacing a zone's mapping must preserve its `assetId` and source filename.
- Editing a zone must reload the full zone set into the audio engine atomically, so playback never sees a partially updated map.
- Deleting a zone must remove only its project mapping. Asset deletion is deliberately out of scope until reference counting exists, because the same asset may be used by another zone or track.
- Importing a sample continues to create a zone using the new-zone defaults and should not silently overwrite an existing zone. If a mapping collision is detected, ask the user to replace or keep both only when the mappings can be distinguished safely.

## Validation and edge cases

- Reject key ranges that do not contain the root note.
- Reject invalid velocity ranges and empty round-robin group names.
- Reject loop points outside the decoded audio duration.
- Detect overlapping key/velocity zones that are not in the same round-robin group and show a non-blocking warning; do not silently rewrite the user's mapping.
- Keep legacy tracks that only use `sampleAssetId` editable. Their first imported zone should be created from the legacy sample and the current root-note setting without losing the original asset.
- Keep existing project snapshots valid; the feature should not require a schema bump unless the data shape changes.

## Quest and accessibility requirements

- Use large, clearly separated controls and avoid dense multi-column forms in immersive mode.
- Provide text labels and numeric values; do not rely on color alone to communicate key or velocity ranges.
- Keep the zone list navigable with the existing pointer/hand interaction patterns.
- Do not require drag gestures for precise MIDI or loop-point editing in the first increment.

## Test plan

### Project model
- Persist edits to every zone field and round-trip them through snapshot validation.
- Reject invalid root/key/velocity ranges, malformed loop pairs, and blank round-robin groups.
- Verify deleting a zone leaves unrelated track and asset references unchanged.

### Audio engine
- Reload edited zones atomically and preserve playback after a failed decode.
- Verify per-zone loop points are applied only to the selected zone.
- Verify velocity layers and round-robin alternates remain deterministic after editing and reload.

### Workbench
- Selecting, applying, cancelling, and deleting zones create the expected project-history behavior.
- Importing a second sample preserves existing zones.
- Legacy single-sample projects remain playable and can be upgraded without data loss.
- Verify disabled controls during recording/transport match the existing sampler editor policy.

## Scope boundary

Do not combine this work with sample trimming, time-stretching, global asset deletion, or waveform drawing. Those should remain separate increments so the zone editor can ship with a small and testable surface.
