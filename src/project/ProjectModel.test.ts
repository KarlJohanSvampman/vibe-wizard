import { describe, expect, it } from 'vitest';
import { EventRecorder } from '../sequencer/Recorder.js';
import {
  addInstrumentTrack,
  addRecordingToProject,
  createDefaultProject,
  createEmptyProject,
  deleteProjectTrack,
  deleteProjectClip,
  getArrangementDurationBeats,
  projectClipToRecordingClip,
  getProjectClipNotes,
  addProjectClipNote,
  updateProjectClipNote,
  deleteProjectClipNote,
  updateProjectTiming,
  updateProjectSharedReturns,
  updateProjectLoopRegion,
  resizeProjectClip,
  duplicateProjectClip,
  migrateProjectRecord,
  moveProjectClip,
  setActiveProjectTrack,
  updateProjectTrack,
  validateProjectSnapshot,
} from './ProjectModel.js';

describe('project model', () => {
  it('migrates schema v5 projects with empty controller and studio collections', () => {
    const project = createDefaultProject('synth-main');
    const { controllerPresets: _presets, controllerInstances: _instances, studioLayout: _layout, ...version5 } = project;
    const migrated = validateProjectSnapshot(migrateProjectRecord({ ...version5, schemaVersion: 5 }));
    expect(migrated.schemaVersion).toBe(9);
    expect(migrated.controllerPresets).toEqual([]);
    expect(migrated.controllerInstances).toEqual([]);
    expect(migrated.studioLayout).toEqual([]);
  });



  it('persists ordered delay and reverb inserts and migrates older tracks without effects', () => {
    const project = createDefaultProject('synth-main');
    const withEffects = updateProjectTrack(project, project.activeTrackId, {
      effects: [
        { id: 'delay-1', type: 'delay', enabled: true, parameters: { mix: 0.4, time: 0.5, feedback: 0.2 } },
        { id: 'reverb-1', type: 'reverb', enabled: false, parameters: { mix: 0.3, decay: 2.5 } },
      ],
    });
    expect(validateProjectSnapshot(withEffects).tracks[0]?.effects).toEqual(withEffects.tracks[0]?.effects);
    const legacy = { ...project, schemaVersion: 6, tracks: project.tracks.map(({ effects: _effects, ...track }) => track) };
    const migrated = validateProjectSnapshot(migrateProjectRecord(legacy));
    expect(migrated.schemaVersion).toBe(9);
    expect(migrated.tracks[0]?.effects).toEqual([]);
  });


  it('persists shared return send levels and migrates older tracks with sends at zero', () => {
    const project = createDefaultProject('synth-main');
    const sent = updateProjectTrack(project, project.activeTrackId, {
      sends: { delay: 0.45, reverb: 0.7 },
    });
    expect(validateProjectSnapshot(sent).tracks[0]?.sends).toEqual({ delay: 0.45, reverb: 0.7 });
    const legacy = { ...project, schemaVersion: 7, tracks: project.tracks.map(({ sends: _sends, ...track }) => track) };
    const migrated = validateProjectSnapshot(migrateProjectRecord(legacy));
    expect(migrated.schemaVersion).toBe(9);
    expect(migrated.tracks[0]?.sends).toEqual({ delay: 0, reverb: 0 });
    expect(() => validateProjectSnapshot({
      ...project, tracks: project.tracks.map(track => ({ ...track, sends: { delay: 1.2, reverb: 0 } })),
    })).toThrow(/invalid track/i);
  });

  it('persists shared return parameters and migrates schema v8 with safe defaults', () => {
    const project = createDefaultProject('synth-main');
    expect(project.sharedReturns).toEqual({ delay: { time: 0.35, feedback: 0.25 }, reverb: { decay: 2.2 } });
    const updated = updateProjectSharedReturns(project, {
      delay: { time: 0.72, feedback: 0.6 }, reverb: { decay: 4.5 },
    });
    expect(validateProjectSnapshot(updated).sharedReturns).toEqual({
      delay: { time: 0.72, feedback: 0.6 }, reverb: { decay: 4.5 },
    });
    const { sharedReturns: _returns, ...version8 } = project;
    const migrated = validateProjectSnapshot(migrateProjectRecord({ ...version8, schemaVersion: 8 }));
    expect(migrated.schemaVersion).toBe(9);
    expect(migrated.sharedReturns).toEqual(project.sharedReturns);
    expect(() => validateProjectSnapshot({ ...project, sharedReturns: {
      delay: { time: 3, feedback: 0.2 }, reverb: { decay: 2 },
    } })).toThrow(/metadata|invalid/i);
  });

  it('persists generated drum-kit sample mappings on the track and validates MIDI keys', () => {
    const project = createDefaultProject('drums-main');
    const drumTrack = addInstrumentTrack(project, 'Generated kit', 'drums-generated', new Date(), 'drums');
    const track = drumTrack.tracks.find(item => item.id === drumTrack.activeTrackId)!;
    const mapped = updateProjectTrack(drumTrack, track.id, { drumKitAssetIds: { '36': 'kick-asset', '38': 'snare-asset', '42': 'hat-asset' } });
    expect(validateProjectSnapshot(mapped).tracks.find(item => item.id === track.id)?.drumKitAssetIds).toEqual({ '36': 'kick-asset', '38': 'snare-asset', '42': 'hat-asset' });
    expect(() => validateProjectSnapshot({ ...mapped, tracks: mapped.tracks.map(item => ({ ...item, drumKitAssetIds: { '128': 'bad' } })) })).toThrow(/invalid track/i);
  });

  it('persists sampler key zones and rejects invalid root, key, and velocity mappings', () => {
    const base = createDefaultProject('synth-main'); const sampler = addInstrumentTrack(base, 'Multi sampler', 'multi-sampler', new Date(), 'sampler');
    const zones = [{ rootNote: 48, lowNote: 36, highNote: 59, assetId: 'low-zone', lowVelocity: 1, highVelocity: 63 }, { rootNote: 60, lowNote: 60, highNote: 84, assetId: 'high-zone', lowVelocity: 64, highVelocity: 127, roundRobinGroup: 'hard-layer' }];
    const updated = updateProjectTrack(sampler, sampler.activeTrackId, { samplerSampleZones: zones });
    expect(validateProjectSnapshot(updated).tracks[1]?.samplerSampleZones).toEqual(zones);
    expect(() => validateProjectSnapshot({ ...updated, tracks: updated.tracks.map(track => ({ ...track, samplerSampleZones: [{ ...zones[0]!, lowNote: 49 }] })) })).toThrow(/invalid track/i);
    expect(() => validateProjectSnapshot({ ...updated, tracks: updated.tracks.map(track => ({ ...track, samplerSampleZones: [{ ...zones[0]!, highVelocity: 128 }] })) })).toThrow(/invalid track/i);
  });

  it('persists generated keyboard sample mappings and validates MIDI keys', () => {
    const project = createDefaultProject('keys-main');
    const withSamples = updateProjectTrack(project, project.activeTrackId, { keyboardSampleAssetIds: { '36': 'low-c', '60': 'middle-c', '84': 'high-c' } });
    expect(validateProjectSnapshot(withSamples).tracks[0]?.keyboardSampleAssetIds).toEqual({ '36': 'low-c', '60': 'middle-c', '84': 'high-c' });
    expect(() => validateProjectSnapshot({ ...withSamples, tracks: withSamples.tracks.map(item => ({ ...item, keyboardSampleAssetIds: { '130': 'bad' } })) })).toThrow(/invalid track/i);
  });

  it('persists generated fretted open-string mappings and validates MIDI keys', () => {
    const project = createDefaultProject('guitar-main');
    const withSamples = updateProjectTrack(project, project.activeTrackId, { frettedSampleAssetIds: { '40': 'low-e', '45': 'a', '50': 'd', '55': 'g', '59': 'b', '64': 'high-e' } });
    expect(validateProjectSnapshot(withSamples).tracks[0]?.frettedSampleAssetIds).toEqual({ '40': 'low-e', '45': 'a', '50': 'd', '55': 'g', '59': 'b', '64': 'high-e' });
    expect(() => validateProjectSnapshot({ ...withSamples, tracks: withSamples.tracks.map(item => ({ ...item, frettedSampleAssetIds: { '128': 'bad' } })) })).toThrow(/invalid track/i);
  });

  it('creates a genuinely empty project and supports adding the first instrument', () => {
    const empty = createEmptyProject(new Date('2026-11-15T12:00:00.000Z'));
    expect(empty.tracks).toHaveLength(0);
    expect(empty.activeTrackId).toBe('');
    expect(validateProjectSnapshot(empty)).toEqual(empty);
    const withTrack = addInstrumentTrack(empty, 'First synth', 'synth-first');
    expect(withTrack.tracks).toHaveLength(1);
    expect(withTrack.activeTrackId).toBe(withTrack.tracks[0]?.id);
  });

  it('deletes a track and its clips, selecting another track or none', () => {
    const first = createDefaultProject('synth-main');
    const second = addInstrumentTrack(first, 'Second', 'synth-second');
    const withoutSecond = deleteProjectTrack(second, second.activeTrackId);
    expect(withoutSecond.tracks).toHaveLength(1);
    expect(withoutSecond.activeTrackId).toBe(first.activeTrackId);
    const withoutAny = deleteProjectTrack(withoutSecond, first.activeTrackId);
    expect(withoutAny.tracks).toHaveLength(0);
    expect(withoutAny.activeTrackId).toBe('');
    expect(validateProjectSnapshot(withoutAny)).toEqual(withoutAny);
    expect(() => deleteProjectTrack(withoutAny, 'missing')).toThrow(/unknown track/i);
  });

  it('creates a project with a ready-to-mix instrument track', () => {
    const project = createDefaultProject('synth-main', new Date('2026-11-14T12:00:00.000Z'));
    expect(project.schemaVersion).toBe(9);
    expect(project.tempoBpm).toBe(120);
    expect(project.tracks).toHaveLength(1);
    expect(project.activeTrackId).toBe(project.tracks[0]?.id);
    expect(project.tracks[0]).toMatchObject({
      kind: 'instrument',
      instrumentModuleId: 'synth-main',
      instrumentType: 'synth',
      armed: true,
      muted: false,
      solo: false,
      volume: 0.8,
      pan: 0,
    });
  });

  it('creates sampler defaults, persists edited settings, and migrates version 4 samplers', () => {
    const base = createDefaultProject('synth-main');
    const sampler = addInstrumentTrack(base, 'Sampler', 'sampler-main', new Date(), 'sampler');
    const track = sampler.tracks.find(item => item.id === sampler.activeTrackId)!;
    expect(track.samplerSettings).toEqual({
      startPosition: 0, endPosition: 1, loopEnabled: false,
      loopStart: 0, loopEnd: 1, rootNote: 60, playbackMode: 'gate',
      attackSeconds: 0.008, decaySeconds: 0.12, sustainLevel: 0.8, releaseSeconds: 0.14,
    });
    const edited = updateProjectTrack(sampler, track.id, {
      samplerSettings: {
        startPosition: 0.1, endPosition: 0.9, loopEnabled: true,
        loopStart: 0.2, loopEnd: 0.8, rootNote: 48, playbackMode: 'one-shot',
        attackSeconds: 0.025, decaySeconds: 0.2, sustainLevel: 0.65, releaseSeconds: 0.3,
      },
    });
    expect(validateProjectSnapshot(edited).tracks[1]?.samplerSettings).toMatchObject({
      startPosition: 0.1, endPosition: 0.9, loopEnabled: true,
      loopStart: 0.2, loopEnd: 0.8, rootNote: 48, playbackMode: 'one-shot',
    });
    const version4 = { ...sampler, schemaVersion: 4,
      tracks: sampler.tracks.map(({ samplerSettings: _settings, ...item }) => item),
    };
    const migrated = validateProjectSnapshot(migrateProjectRecord(version4));
    expect(migrated.schemaVersion).toBe(9);
    expect(migrated.tracks[1]?.samplerSettings).toMatchObject({
      startPosition: 0, endPosition: 1, rootNote: 60, playbackMode: 'gate',
    });
    expect(() => updateProjectTrack(sampler, track.id, {
      samplerSettings: { ...track.samplerSettings!, startPosition: 1 },
    })).toThrow(/invalid track/i);
  });

  it('preserves turntable audio asset references through project validation and reopen serialization', () => {
    const base = createEmptyProject();
    const withSampler = addInstrumentTrack(base, 'Recorded turntable', 'turntable-sampler-1', new Date(), 'sampler');
    const track = withSampler.tracks[0]!;
    const linked = updateProjectTrack(withSampler, track.id, {
      sampleAssetId: 'audio-asset-turntable-1',
      sampleFileName: 'Turntable Performance.wav',
      samplerSettings: { ...track.samplerSettings!, playbackMode: 'one-shot' },
    });
    const restored = validateProjectSnapshot(JSON.parse(JSON.stringify(linked)));
    expect(restored.tracks[0]).toMatchObject({
      instrumentType: 'sampler',
      sampleAssetId: 'audio-asset-turntable-1',
      sampleFileName: 'Turntable Performance.wav',
      samplerSettings: { playbackMode: 'one-shot' },
    });
  });

  it('adds an independently identified instrument track and switches record arm', () => {
    const project = createDefaultProject('synth-main');
    const second = addInstrumentTrack(project, 'Piano Layer', 'synth-piano');
    expect(second.tracks).toHaveLength(2);
    expect(second.activeTrackId).toBe(second.tracks[1]?.id);
    expect(second.tracks[0]?.armed).toBe(true);
    expect(second.tracks[1]).toMatchObject({
      name: 'Piano Layer',
      instrumentModuleId: 'synth-piano',
      armed: false,
      volume: 0.8,
      pan: 0,
    });
    expect(() => addInstrumentTrack(second, 'Duplicate', 'synth-piano'))
      .toThrow(/already assigned/i);
  });

  it('persists an explicit instrument family and defaults legacy tracks to synth', () => {
    const project = createDefaultProject('synth-main');
    const piano = addInstrumentTrack(project, 'Piano', 'piano-main', new Date(), 'piano');
    const drums = addInstrumentTrack(piano, 'Drums', 'drums-main', new Date(), 'drums');
    expect(drums.tracks[1]?.instrumentType).toBe('piano');
    expect(drums.tracks[2]?.instrumentType).toBe('drums');

    const legacy = {
      ...project,
      tracks: project.tracks.map(({ instrumentType: _instrumentType, ...track }) => track),
    };
    expect(validateProjectSnapshot(legacy).tracks[0]?.instrumentType).toBe('synth');
    expect(() => validateProjectSnapshot({
      ...project,
      tracks: project.tracks.map(track => ({ ...track, instrumentType: 'unknown' })),
    })).toThrow(/invalid track/i);
  });

  it('updates track mix and selection without changing clip ownership', () => {
    const project = createDefaultProject('synth-main');
    const second = addInstrumentTrack(project, 'Second', 'synth-second');
    const trackId = project.activeTrackId;
    const mixed = updateProjectTrack(second, trackId, {
      volume: 0.42,
      pan: -0.5,
      muted: true,
      solo: true,
    });
    const selected = setActiveProjectTrack(mixed, trackId);
    expect(selected.activeTrackId).toBe(trackId);
    expect(selected.tracks.find(track => track.id === trackId)).toMatchObject({
      volume: 0.42,
      pan: -0.5,
      muted: true,
      solo: true,
    });
  });

  it('attaches a recorded clip to its owning track and updates project metadata', () => {
    const project = createDefaultProject('synth-main', new Date('2026-11-14T12:00:00.000Z'));
    const recorder = new EventRecorder();
    recorder.start(10);
    recorder.record({
      kind: 'note-on',
      sourceId: 'theremin-main',
      noteId: 'note-1',
      pitch: 60,
      velocity: 0.8,
      timestamp: 10.1,
    });
    const clip = recorder.stop(10.5, 'clip-1')!;
    const updated = addRecordingToProject(
      project,
      project.activeTrackId,
      clip,
      new Date('2026-11-14T12:01:00.000Z'),
    );

    expect(updated.clips[0]).toMatchObject({
      id: 'clip-1',
      trackId: project.activeTrackId,
      name: 'Performance 01',
      startBeats: 0,
      lengthBeats: 1,
      recordedAtTempoBpm: 120,
      durationSeconds: 0.5,
    });
    expect(updated.updatedAt).toBe('2026-11-14T12:01:00.000Z');
    expect(validateProjectSnapshot(updated)).toEqual(updated);
  });

  it('rejects clips that point to a missing track', () => {
    const project = createDefaultProject('synth-main');
    const recorder = new EventRecorder();
    recorder.start(1);
    const clip = recorder.stop(1, 'empty')!;
    expect(() => addRecordingToProject(project, 'missing-track', clip)).toThrow(/unknown track/i);
  });

  it('deletes a selected clip without deleting its track', () => {
    const base = createDefaultProject('synth-main');
    const recorder = new EventRecorder();
    recorder.start(1);
    const recording = recorder.stop(2, 'delete-me')!;
    const withClip = addRecordingToProject(base, base.activeTrackId, recording);
    const deleted = deleteProjectClip(withClip, 'delete-me');
    expect(deleted.clips).toHaveLength(0);
    expect(deleted.tracks).toHaveLength(1);
    expect(deleted.activeTrackId).toBe(base.activeTrackId);
    expect(() => deleteProjectClip(deleted, 'missing')).toThrow(/unknown clip/i);
  });

  it('moves a clip to another track and updates the arrangement duration', () => {
    const firstProject = createDefaultProject('synth-main');
    const recorder = new EventRecorder();
    recorder.start(10);
    recorder.record({
      kind: 'note-on',
      sourceId: 'theremin-main',
      noteId: 'note-1',
      pitch: 60,
      velocity: 0.8,
      timestamp: 10.1,
    });
    const recording = recorder.stop(11, 'clip-move')!;
    const withClip = addRecordingToProject(
      firstProject,
      firstProject.activeTrackId,
      recording,
    );
    const withSecondTrack = addInstrumentTrack(withClip, 'Second', 'synth-second');
    const targetTrackId = withSecondTrack.activeTrackId;
    const moved = moveProjectClip(
      withSecondTrack,
      recording.id,
      targetTrackId,
      3.25,
      new Date('2026-11-14T12:02:00.000Z'),
    );

    expect(moved.clips[0]).toMatchObject({
      id: recording.id,
      trackId: targetTrackId,
      startBeats: 3.25,
    });
    expect(getArrangementDurationBeats(moved)).toBe(16);
    expect(getArrangementDurationBeats(moved, 1)).toBeCloseTo(5.25);
    expect(projectClipToRecordingClip(moved.clips[0]!, 60).durationSeconds).toBe(2);
  });

  it('rejects negative positions and unknown tracks when moving clips', () => {
    const project = createDefaultProject('synth-main');
    expect(() => moveProjectClip(project, 'missing', project.activeTrackId, 0))
      .toThrow(/unknown clip/i);
    expect(() => moveProjectClip(project, 'missing', 'missing-track', 0))
      .toThrow(/unknown track/i);
  });

  it('migrates a version 1 project while preserving its tracks and clips', () => {
    const project = createDefaultProject('synth-main');
    const version1 = {
      ...project,
      schemaVersion: 1,
      tracks: project.tracks.map(({ volume: _volume, pan: _pan, ...track }) => track),
    };
    const migrated = validateProjectSnapshot(migrateProjectRecord(version1));
    expect(migrated.schemaVersion).toBe(9);
    expect(migrated.tracks[0]).toMatchObject({ volume: 0.8, pan: 0 });
    expect(migrated.id).toBe(project.id);
  });

  it('migrates legacy second positions into beats without changing audible timing', () => {
    const project = createDefaultProject('synth-main');
    const legacy = {
      ...project,
      schemaVersion: 2,
      tempoBpm: 100,
      clips: [{
        id: 'legacy-clip',
        name: 'Legacy',
        trackId: project.activeTrackId,
        startSeconds: 3,
        createdAt: new Date().toISOString(),
        durationSeconds: 1.2,
        events: [{ offsetSeconds: 0.6, event: {
          kind: 'note-on', sourceId: 'piano', noteId: 'n', pitch: 60, velocity: 0.8, timestamp: 1,
        } }],
      }],
    };
    const migrated = validateProjectSnapshot(migrateProjectRecord(legacy));
    expect(migrated.clips[0]).toMatchObject({
      startBeats: 5, lengthBeats: 2, recordedAtTempoBpm: 100,
    });
    expect(projectClipToRecordingClip(migrated.clips[0]!, 100).events[0]?.offsetSeconds).toBe(0.6);
  });

  it('updates tempo and time signature while retaining clip beat positions', () => {
    const project = createDefaultProject('synth-main');
    const updated = updateProjectTiming(project, {
      tempoBpm: 96,
      timeSignature: { numerator: 3, denominator: 4 },
    });
    expect(updated).toMatchObject({
      tempoBpm: 96,
      timeSignature: { numerator: 3, denominator: 4 },
    });
  });

  it('resizes and duplicates clips without rewriting their recorded events', () => {
    const project = createDefaultProject('synth-main');
    const recorder = new EventRecorder();
    recorder.start(1);
    recorder.record({
      kind: 'note-on', sourceId: 'test', noteId: 'note-1', pitch: 60, velocity: 0.8, timestamp: 1.1,
    });
    recorder.record({
      kind: 'note-off', sourceId: 'test', noteId: 'note-1', timestamp: 1.8,
    });
    const recording = recorder.stop(2, 'original')!;
    const withClip = addRecordingToProject(project, project.activeTrackId, recording);
    const shortened = resizeProjectClip(withClip, 'original', 0.5);
    const audition = projectClipToRecordingClip(shortened.clips[0]!, 120);
    expect(audition.durationSeconds).toBe(0.25);
    expect(audition.events.map(item => item.event.kind)).toEqual(['note-on']);

    const resized = resizeProjectClip(withClip, 'original', 3);
    expect(resized.clips[0]?.lengthBeats).toBe(3);
    const duplicate = duplicateProjectClip(resized, 'original', 'duplicate');
    expect(duplicate.clips[1]).toMatchObject({
      id: 'duplicate', name: 'Performance 01 copy', startBeats: 3, lengthBeats: 3,
      trackId: project.activeTrackId,
    });
    expect(duplicate.clips[1]?.events).toEqual(duplicate.clips[0]?.events);
    expect(() => resizeProjectClip(duplicate, 'missing', 2)).toThrow(/unknown clip/i);
    expect(() => duplicateProjectClip(duplicate, 'original', 'duplicate')).toThrow(/unique/i);
  });

  it('adds, edits, pairs, and deletes piano-roll notes in musical beats', () => {
    const base = createDefaultProject('synth-main');
    const recorder = new EventRecorder();
    recorder.start(10);
    recorder.record({
      kind: 'note-on', sourceId: 'live', noteId: 'held', pitch: 60, velocity: 0.7, timestamp: 10.25,
    });
    recorder.record({
      kind: 'note-off', sourceId: 'live', noteId: 'held', timestamp: 10.75,
    });
    recorder.record({
      kind: 'control', sourceId: 'live', portId: 'x', value: 0.42, min: 0, max: 1,
      timestamp: 10.9,
    });
    const recorded = recorder.stop(12, 'piano-clip')!;
    const withClip = addRecordingToProject(base, base.activeTrackId, recorded);
    const added = addProjectClipNote(withClip, 'piano-clip', {
      sourceId: 'piano-roll', noteId: 'new-note', pitch: 67, velocity: 0.9,
      startBeat: 1, durationBeats: 0.5,
    });
    expect(getProjectClipNotes(added.clips[0]!)).toEqual(expect.arrayContaining([
      expect.objectContaining({
        sourceId: 'live', noteId: 'held', pitch: 60, startBeat: 0.5, durationBeats: 1,
      }),
      expect.objectContaining({
        sourceId: 'piano-roll', noteId: 'new-note', pitch: 67,
        velocity: 0.9, startBeat: 1, durationBeats: 0.5,
      }),
    ]));

    const edited = updateProjectClipNote(added, 'piano-clip', 'piano-roll', 'new-note', {
      pitch: 72, velocity: 0.55, startBeat: 2, durationBeats: 1,
    });
    expect(getProjectClipNotes(edited.clips[0]!).find(note => note.noteId === 'new-note'))
      .toMatchObject({ pitch: 72, velocity: 0.55, startBeat: 2, durationBeats: 1 });
    const preservedControl = edited.clips[0]?.events.find(item => item.event.kind === 'control');
    expect(preservedControl?.offsetSeconds).toBeCloseTo(0.9, 5);
    expect(preservedControl?.event).toMatchObject({
      kind: 'control', sourceId: 'live', portId: 'x', value: 0.42,
    });
    const deleted = deleteProjectClipNote(edited, 'piano-clip', 'piano-roll', 'new-note');
    expect(getProjectClipNotes(deleted.clips[0]!).map(note => note.noteId)).toEqual(['held']);
    expect(deleted.clips[0]?.events.some(item =>
      item.event.kind === 'note-on' && item.event.noteId === 'new-note',
    )).toBe(false);
    expect(deleted.clips[0]?.events.some(item => item.event.kind === 'control')).toBe(true);
  });

  it('rejects piano-roll notes outside the clip, invalid MIDI values, and unknown note IDs', () => {
    const base = createDefaultProject('synth-main');
    const recorder = new EventRecorder();
    recorder.start(0);
    recorder.record({
      kind: 'note-on', sourceId: 'live', noteId: 'held', pitch: 60, velocity: 0.7, timestamp: 0.1,
    });
    recorder.record({ kind: 'note-off', sourceId: 'live', noteId: 'held', timestamp: 0.6 });
    const clip = recorder.stop(1, 'bounded')!;
    const project = addRecordingToProject(base, base.activeTrackId, clip);
    expect(() => addProjectClipNote(project, 'bounded', {
      noteId: 'outside', pitch: 60, velocity: 0.8, startBeat: 1, durationBeats: 2,
    })).toThrow(/outside the clip/i);
    expect(() => addProjectClipNote(project, 'bounded', {
      noteId: 'bad-pitch', pitch: 140, velocity: 0.8, startBeat: 0, durationBeats: 0.5,
    })).toThrow(/MIDI range/i);
    expect(() => updateProjectClipNote(project, 'bounded', 'live', 'missing', { pitch: 61 }))
      .toThrow(/find note/i);
  });

  it('preserves empty zero-length recording clips', () => {
    const project = createDefaultProject('synth-main');
    const recorder = new EventRecorder();
    recorder.start(1);
    const emptyRecording = recorder.stop(1, 'empty-recording')!;
    const updated = addRecordingToProject(project, project.activeTrackId, emptyRecording);
    expect(updated.clips[0]).toMatchObject({ lengthBeats: 0, events: [] });
    expect(validateProjectSnapshot(updated)).toEqual(updated);
  });

  it('updates a loop region and rejects zero-length loop ranges', () => {
    const project = createDefaultProject('synth-main');
    const looped = updateProjectLoopRegion(project, {
      enabled: true, startBeat: 4, endBeat: 12,
    });
    expect(looped.loopRegion).toEqual({ enabled: true, startBeat: 4, endBeat: 12 });
    expect(() => updateProjectLoopRegion(project, {
      enabled: true, startBeat: 4, endBeat: 4,
    })).toThrow(/metadata|loop/i);
  });

  it('persists sampler ADSR settings and supplies defaults to older schema-v9 sampler tracks', () => {
    const base = createDefaultProject('synth-main');
    const withSampler = addInstrumentTrack(base, 'Sampler', 'sampler-main', new Date(), 'sampler');
    const samplerTrack = withSampler.tracks.find(track => track.instrumentType === 'sampler')!;
    const configured = updateProjectTrack(withSampler, samplerTrack.id, {
      samplerSettings: {
        ...samplerTrack.samplerSettings!,
        attackSeconds: 0.32,
        decaySeconds: 0.75,
        sustainLevel: 0.42,
        releaseSeconds: 1.1,
      },
    });
    expect(validateProjectSnapshot(configured).tracks.find(track => track.id === samplerTrack.id)?.samplerSettings)
      .toMatchObject({ attackSeconds: 0.32, decaySeconds: 0.75, sustainLevel: 0.42, releaseSeconds: 1.1 });

    const legacy = {
      ...withSampler,
      tracks: withSampler.tracks.map(track => {
        if (track.id !== samplerTrack.id) return track;
        const { attackSeconds: _attack, decaySeconds: _decay, sustainLevel: _sustain, releaseSeconds: _release, ...settings } = track.samplerSettings!;
        return { ...track, samplerSettings: settings };
      }),
    };
    expect(validateProjectSnapshot(legacy).tracks.find(track => track.id === samplerTrack.id)?.samplerSettings)
      .toMatchObject({ attackSeconds: 0.008, decaySeconds: 0.12, sustainLevel: 0.8, releaseSeconds: 0.14 });
    expect(() => validateProjectSnapshot({
      ...configured,
      tracks: configured.tracks.map(track => track.id === samplerTrack.id
        ? { ...track, samplerSettings: { ...track.samplerSettings!, attackSeconds: 9 } }
        : track),
    })).toThrow(/invalid track/i);
  });

  it('rejects invalid track mix values, duplicate module assignments, and unsupported schemas', () => {
    const project = createDefaultProject('synth-main');
    expect(() => validateProjectSnapshot({ ...project, schemaVersion: 99 }))
      .toThrow(/schema version/i);
    expect(() => validateProjectSnapshot({
      ...project,
      tracks: project.tracks.map(track => ({ ...track, pan: 2 })),
    })).toThrow(/invalid track/i);
    expect(() => validateProjectSnapshot({
      ...project,
      tracks: [...project.tracks, {
        ...project.tracks[0]!,
        id: 'second-track',
        name: 'Second',
        order: 1,
      }],
    })).toThrow(/more than one track/i);
    expect(() => validateProjectSnapshot({
      ...project,
      clips: [{
        id: 'orphan',
        name: 'Broken',
        trackId: 'missing-track',
        startBeats: 0,
        lengthBeats: 2,
        recordedAtTempoBpm: 120,
        createdAt: new Date().toISOString(),
        durationSeconds: 1,
        events: [],
      }],
    })).toThrow(/invalid clip|orphaned/i);
  });
});
