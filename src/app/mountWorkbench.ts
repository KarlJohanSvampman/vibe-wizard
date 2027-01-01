import { VisibilityState, type World } from '@iwsdk/core';
import type { MusicalEvent, NoteOffEvent, NoteOnEvent } from '../audio/events.js';
import { AudioRuntime } from '../audio/AudioRuntime.js';
import { AudioEngine } from '../audio/AudioEngine.js';
import { findSampleZoneOverlaps } from '../audio/SampleZoneDiagnostics.js';
import { createAutoMappedSampleZones } from '../audio/SamplerAutoMapping.js';
import { MasterAudioBus } from '../audio/MasterAudioBus.js';
import { DelayEffect } from '../audio/effects/DelayEffect.js';
import { ReverbEffect } from '../audio/effects/ReverbEffect.js';
import { AudioEffectChain } from '../rack/AudioEffectChain.js';
import { SharedSendReturn } from '../rack/SharedSendReturn.js';
import { createAudioAssetStore } from '../audio/AudioAssetStore.js';
import { createInstrumentLibrary } from '../audio/InstrumentLibrary.js';
import { exportInstrumentArchive, importInstrumentArchive } from '../audio/InstrumentLibraryArchive.js';
import { calculateInstrumentSampleCoverage, findMissingInstrumentAssets } from '../audio/InstrumentTemplate.js';
import { regenerateInstrumentSample } from '../audio/InstrumentSampleRegeneration.js';
import { generateDrumKit } from '../audio/DrumKitGeneration.js';
import { generateBeatPattern, type BeatStyle } from '../audio/BeatPatternGeneration.js';
import { createEditableDrumClip } from '../audio/AIGeneratedBeat.js';
import { generateKeyboardInstrument } from '../audio/KeyboardInstrumentGeneration.js';
import { generateFrettedInstrument } from '../audio/FrettedInstrumentGeneration.js';
import { generateWorkshopInstrument, type WorkshopInstrumentFamily } from '../audio/InstrumentWorkshop.js';
import { DEFAULT_DRUM_PADS } from '../audio/DrumKitPreset.js';
import { getInstrumentLabel, isInstrumentType } from '../audio/InstrumentTypes.js';
import type { InstrumentType } from '../audio/InstrumentTypes.js';
import { HttpAudioGenerationProvider } from '../ai/AudioGenerationProvider.js';
import { HttpAudioTransformationProvider } from '../ai/AudioTransformationProvider.js';
import { HttpStemSeparationProvider } from '../ai/StemSeparationProvider.js';
import { detectDrumHits, encodeMonoWav } from '../ai/DrumHitExtraction.js';
import { analyzeVocalGuide, type VocalAnalysisResult } from '../ai/VocalGuideAnalysis.js';
import { Rack } from '../rack/Rack.js';
import { ParameterBus } from '../rack/ParameterBus.js';
import { TrackAudioBus } from '../rack/TrackAudioBus.js';
import { ThereminController } from '../controllers/theremin/ThereminController.js';
import { ControllerRuntime } from '../controllers/ControllerRuntime.js';
import { StudioSpatialAdapter } from '../controllers/StudioSpatialAdapter.js';
import { createControllerPreset, createControllerInstance, validateControllerPreset, type ControllerComponentDefinition, type ControllerPreset, type ControllerInstance } from '../controllers/ControllerModel.js';
import { GuitarController } from '../controllers/guitar/GuitarController.js';
import { loadGuitarChordAssignments, saveGuitarChordAssignments } from '../controllers/guitar/GuitarChordAssignments.js';
import { GuitarSpatialAdapter } from '../controllers/guitar/GuitarSpatialAdapter.js';
import { TurntableDeck } from '../controllers/turntable/TurntableDeck.js';
import { ThereminSpatialAdapter } from '../controllers/theremin/ThereminSpatialAdapter.js';
import { EventRecorder, type RecordingClip } from '../sequencer/Recorder.js';
import { ArrangementTransport } from '../sequencer/ArrangementTransport.js';
import { createSequencerTransport, type TransportState } from '../sequencer/SequencerTransport.js';
import { ProjectHistory } from '../project/ProjectHistory.js';
import {
  addInstrumentTrack,
  addRecordingToProject,
  addProjectClipNote,
  createEmptyProject,
  deleteProjectTrack,
  deleteProjectClip,
  deleteProjectClipNote,
  duplicateProjectClip,
  getArrangementDurationBeats,
  getClipDurationBeats,
  getProjectClipNotes,
  moveProjectClip,
  projectClipToRecordingClip,
  resizeProjectClip,
  setActiveProjectTrack,
  updateProjectClipNote,
  type ProjectClipNote,
  updateProjectTrack,
  updateProjectTiming,
  DEFAULT_SAMPLER_SETTINGS,
  updateProjectSharedReturns,
  type SharedReturnSettings,
  type SamplerSettings,
  updateProjectLoopRegion,
  saveControllerPreset,
  addControllerInstance,
  updateControllerInstance,
  updateStudioLayout,
  type ProjectClip,
  type ProjectSnapshot,
  type ProjectTrack,
  type ProjectTrackEffect,
} from '../project/ProjectModel.js';
import {
  createProjectRepository,
  MemoryProjectRepository,
  type ProjectRepository,
} from '../project/ProjectRepository.js';

export function mountWorkbench(root: HTMLElement, world: World): void {
  const rack = new Rack();
  const audioRuntime = new AudioRuntime();
  const masterBus = rack.add(new MasterAudioBus('master-output', audioRuntime));
  const sharedDelayEffect = rack.add(new DelayEffect('shared-delay-return-effect', audioRuntime));
  const sharedReverbEffect = rack.add(new ReverbEffect('shared-reverb-return-effect', audioRuntime));
  let sharedDelayReturn: SharedSendReturn | undefined;
  let sharedReverbReturn: SharedSendReturn | undefined;
  const sampleAssets = createAudioAssetStore();
  const instrumentLibrary = createInstrumentLibrary(sampleAssets);
  let spatialSampleAssets: Array<{ id: string; name: string; origin: string }> = [];
  let spatialSampleIndex = 0;
  const parameterBus = new ParameterBus();
  parameterBus.registerTarget(masterBus);
  const theremin = rack.add(new ThereminController('theremin-main', parameterBus));
  const recorder = new EventRecorder();
  const arrangementTransport = new ArrangementTransport(audioRuntime, parameterBus);
  const synthEditorSettings = new Map<string, { waveform: OscillatorType; cutoff: number; resonance: number }>();
  const trackResources = new Map<string, {
    instrument: AudioEngine;
    bus: TrackAudioBus;
    transport: ReturnType<typeof createSequencerTransport>;
    unsubscribeTransport: () => void;
    effectChain?: AudioEffectChain;
    effects: Map<string, DelayEffect | ReverbEffect>;
    delaySend?: GainNode;
    reverbSend?: GainNode;
  }>();
  const noteOwners = new Map<string, AudioEngine>();
  let project: ProjectSnapshot = createEmptyProject();
  const projectHistory = new ProjectHistory();
  let selectedClipId: string | undefined;
  let selectedClip: ProjectClip | undefined;
  let selectedPianoNote: Pick<ProjectClipNote, 'sourceId' | 'noteId'> | undefined;
  let pianoDrag: {
    readonly pointerId: number;
    readonly pointerStartX: number;
    readonly pointerStartY: number;
    readonly mode: 'move' | 'resize';
    readonly original: ProjectClipNote;
    preview: ProjectClipNote;
  } | undefined;
  let repository: ProjectRepository = createProjectRepository();
  let persistenceReady = false;
  let audioReady = false;
  let audioActivationPending = false;
  let isDesktopPlaying = false;
  let recordingTrackId: string | undefined;
  let spatialNoteId: string | undefined;
  let spatialNoteCounter = 0;
  let saveQueue: Promise<void> = Promise.resolve();
  let generationAbortController: AbortController | undefined;
  let isCreatingNewProject = false;
  let savedProjects: ProjectSnapshot[] = [];
  const desktopNoteId = 'theremin-desktop-note';

  const activeTrack = (): ProjectTrack | undefined =>
    project.tracks.find(track => track.id === project.activeTrackId) ?? project.tracks[0];

  const resourceFor = (trackId: string) => trackResources.get(trackId);

  const disposeProjectTrackResources = async (): Promise<void> => {
    for (const [trackId, resources] of [...trackResources.entries()]) {
      resources.transport.dispose();
      resources.unsubscribeTransport();
      parameterBus.unregisterTarget(resources.instrument.id);
      parameterBus.unregisterTarget(resources.bus.id);
      await resources.effectChain?.dispose(false);
      resources.delaySend?.disconnect(); resources.reverbSend?.disconnect();
      for (const effect of resources.effects.values()) await rack.remove(effect.id);
      resources.effects.clear();
      await rack.remove(resources.instrument.id);
      await rack.remove(resources.bus.id);
      trackResources.delete(trackId);
    }
    noteOwners.clear();
  };

  const ensureTrackRuntime = (track: ProjectTrack, autoStartAudio = true) => {
    const existing = trackResources.get(track.id);
    if (existing) return existing;

    const instrument = rack.add(new AudioEngine(track.instrumentModuleId, audioRuntime, track.instrumentType));
    if (track.instrumentType === 'sampler') {
      instrument.setSamplerSettings(track.samplerSettings ?? DEFAULT_SAMPLER_SETTINGS);
    }
    instrument.setInstrumentEnvelope(track.instrumentEnvelope);
    const bus = rack.add(new TrackAudioBus('track-bus-' + track.id, audioRuntime));
    parameterBus.registerTarget(instrument);
    parameterBus.registerTarget(bus);
    if (track.instrumentType !== 'drums') {
      parameterBus.addMapping({
        id: 'theremin-x-to-' + instrument.id,
        sourceModuleId: theremin.id,
        sourcePortId: 'x',
        targetModuleId: instrument.id,
        targetParameterId: 'pitch',
        inputRange: [0, 1],
        outputRange: [48, 84],
        curve: 'linear',
        invert: false,
        deadZone: 0,
        smoothingMs: 10,
      });
    }
    parameterBus.addMapping({
      id: 'theremin-y-to-' + instrument.id,
      sourceModuleId: theremin.id,
      sourcePortId: 'y',
      targetModuleId: instrument.id,
      targetParameterId: 'volume',
      inputRange: [0, 1],
      outputRange: [0.025, 0.65],
      curve: 'linear',
      invert: false,
      deadZone: 0,
      smoothingMs: 14,
    });

    const transport = createSequencerTransport(instrument, parameterBus, instrument.id);
    const unsubscribeTransport = transport.subscribe((state) =>
      handleTransportState(track.id, state),
    );
    const resources = { instrument, bus, transport, unsubscribeTransport, effects: new Map<string, DelayEffect | ReverbEffect>() };
    trackResources.set(track.id, resources);
    if (audioReady && autoStartAudio) void ensureTrackAudioReady(track.id);
    return resources;
  };

  const ensureTrackAudioReady = async (trackId: string): Promise<void> => {
    const track = project.tracks.find(item => item.id === trackId);
    const resources = track ? resourceFor(trackId) : undefined;
    if (!track || !resources) return;
    const instrumentStart = resources.instrument.start();
    const busStart = resources.bus.start(undefined, true);
    // Prepare both nodes before connecting the track's serial insert path.
    resources.instrument.connectOutput(resources.bus.inputNode);
    await Promise.all([instrumentStart, busStart]);
    await syncTrackEffects(track);
    if (track.instrumentType === 'piano' && (track.keyboardSampleZones?.length || track.keyboardSampleAssetIds) && !resources.instrument.hasKeyboardSamples) {
      const zones = track.keyboardSampleZones ?? Object.entries(track.keyboardSampleAssetIds ?? {}).map(([rootNote, assetId]) => ({ rootNote: Number(rootNote), assetId, lowVelocity: 1, highVelocity: 127 }));
      const mapped = await Promise.all(zones.map(async zone => {
        const asset = await sampleAssets.load(zone.assetId);
        if (!asset) throw new Error('Missing keyboard sample asset for MIDI note ' + zone.rootNote + '.');
        return { rootNote: zone.rootNote, lowNote: (zone as typeof zone & { lowNote?: number }).lowNote, highNote: (zone as typeof zone & { highNote?: number }).highNote, lowVelocity: zone.lowVelocity, highVelocity: zone.highVelocity, loopStartSeconds: (zone as typeof zone & { loopStartSeconds?: number }).loopStartSeconds, loopEndSeconds: (zone as typeof zone & { loopEndSeconds?: number }).loopEndSeconds, articulation: (zone as typeof zone & { articulation?: 'attack' | 'sustain' }).articulation === 'attack' ? 'attack' as const : 'sustain' as const, roundRobinGroup: (zone as typeof zone & { roundRobinGroup?: string }).roundRobinGroup, data: asset.data };
      }));
      await resources.instrument.loadKeyboardSamples(mapped);
    }
    if ((track.frettedSampleZones?.length || track.frettedSampleAssetIds) && !resources.instrument.hasFrettedSamples) {
      const zones = track.frettedSampleZones ?? Object.entries(track.frettedSampleAssetIds ?? {}).map(([rootNote, assetId]) => ({ rootNote: Number(rootNote), assetId, lowVelocity: 1, highVelocity: 127, roundRobinGroup: undefined as string | undefined }));
      const mapped = await Promise.all(zones.map(async zone => {
        const asset = await sampleAssets.load(zone.assetId);
        if (!asset) throw new Error('Missing fretted sample asset for MIDI note ' + zone.rootNote + '.');
        return { rootNote: zone.rootNote, lowNote: (zone as typeof zone & { lowNote?: number }).lowNote, highNote: (zone as typeof zone & { highNote?: number }).highNote, lowVelocity: zone.lowVelocity, highVelocity: zone.highVelocity, roundRobinGroup: zone.roundRobinGroup, data: asset.data };
      }));
      await resources.instrument.loadFrettedSamples(mapped);
    }
    if (track.instrumentType === 'drums' && (track.drumKitSampleZones?.length || track.drumKitAssetIds) && !resources.instrument.hasDrumKitSamples) {
      const zones: NonNullable<ProjectTrack['drumKitSampleZones']> = track.drumKitSampleZones ?? Object.entries(track.drumKitAssetIds ?? {}).map(([pitch, assetId]) => ({ pitch: Number(pitch), assetId, lowVelocity: 1, highVelocity: 127 }));
      const mapped = await Promise.all(zones.map(async zone => {
        const asset = await sampleAssets.load(zone.assetId);
        if (!asset) throw new Error('Missing drum sample asset for MIDI note ' + zone.pitch + '.');
        return { pitch: zone.pitch, lowVelocity: zone.lowVelocity, highVelocity: zone.highVelocity, roundRobinGroup: zone.roundRobinGroup, data: asset.data };
      }));
      await resources.instrument.loadDrumKitSamples(mapped);
    }
    if (track.instrumentType === 'sampler' && !resources.instrument.hasSample) {
      if (track.samplerSampleZones?.length) {
        const mapped = await Promise.all(track.samplerSampleZones.map(async zone => {
          const asset = await sampleAssets.load(zone.assetId);
          if (!asset) throw new Error('Missing sampler zone asset for MIDI root ' + zone.rootNote + '.');
          return { rootNote: zone.rootNote, lowNote: zone.lowNote, highNote: zone.highNote, lowVelocity: zone.lowVelocity, highVelocity: zone.highVelocity, roundRobinGroup: zone.roundRobinGroup, loopStartSeconds: zone.loopStartSeconds, loopEndSeconds: zone.loopEndSeconds, data: asset.data };
        }));
        await resources.instrument.loadSamplerSamples(mapped);
      } else if (track.sampleAssetId) {
        const asset = await sampleAssets.load(track.sampleAssetId);
        if (asset) await resources.instrument.loadSample(asset.data);
        else console.warn('Missing audio asset "' + track.sampleAssetId + '" for sampler track "' + track.name + '".');
      }
    }
    applyTrackMix();
  };

  const syncTrackEffects = async (track: ProjectTrack): Promise<void> => {
    const resources = resourceFor(track.id);
    if (!resources) return;
    for (const config of track.effects) {
      let effect = resources.effects.get(config.id);
      if (!effect) {
        effect = config.type === 'delay'
          ? rack.add(new DelayEffect(config.id, audioRuntime))
          : rack.add(new ReverbEffect(config.id, audioRuntime));
        resources.effects.set(config.id, effect);
        for (const [parameter, value] of Object.entries(config.parameters)) effect.setParameter(parameter, value, performance.now() / 1000);
        await effect.start();
      } else {
        for (const [parameter, value] of Object.entries(config.parameters)) effect.setParameter(parameter, value, performance.now() / 1000);
      }
    }
    const retained = new Set(track.effects.map(effect => effect.id));
    for (const [id] of [...resources.effects]) {
      if (retained.has(id)) continue;
      await rack.remove(id);
      resources.effects.delete(id);
    }
    resources.effectChain ??= new AudioEffectChain(audioRuntime.requireContext(), resources.bus.outputNode, masterBus.inputNode);
    resources.effectChain.setEffects(track.effects.map(config => ({ effect: resources.effects.get(config.id)!, enabled: config.enabled })));
    if (sharedDelayReturn && !resources.delaySend) { resources.delaySend = audioRuntime.requireContext().createGain(); resources.bus.outputNode.connect(resources.delaySend); resources.delaySend.connect(sharedDelayReturn.inputNode); }
    if (sharedReverbReturn && !resources.reverbSend) { resources.reverbSend = audioRuntime.requireContext().createGain(); resources.bus.outputNode.connect(resources.reverbSend); resources.reverbSend.connect(sharedReverbReturn.inputNode); }
  };

  const applySharedReturnSettings = (): void => {
    const timestamp = performance.now() / 1000;
    sharedDelayEffect.setParameter('time', project.sharedReturns.delay.time, timestamp);
    sharedDelayEffect.setParameter('feedback', project.sharedReturns.delay.feedback, timestamp);
    sharedReverbEffect.setParameter('decay', project.sharedReturns.reverb.decay, timestamp);
  };

  const applyTrackMix = (): void => {
    if (!audioReady) return;
    const anySolo = project.tracks.some(track => track.solo);
    const timestamp = performance.now() / 1000;
    for (const track of project.tracks) {
      const resources = resourceFor(track.id);
      if (!resources) continue;
      const isAudible = !track.muted && (!anySolo || track.solo);
      resources.bus.setParameter('volume', isAudible ? track.volume : 0, timestamp);
      resources.bus.setParameter('pan', track.pan, timestamp);
      if (resources.delaySend) resources.delaySend.gain.setTargetAtTime(track.sends.delay, audioRuntime.toAudioTime(timestamp), 0.02);
      if (resources.reverbSend) resources.reverbSend.gain.setTargetAtTime(track.sends.reverb, audioRuntime.toAudioTime(timestamp), 0.02);
    }
  };

  const recordEvent = (event: MusicalEvent): void => {
    recorder.record(event);
  };

  const noteKey = (sourceId: string, noteId: string): string => sourceId + ':' + noteId;

  const startNote = (
    sourceId: string,
    noteId: string,
    pitch: number,
    velocity: number,
    timestamp = performance.now() / 1000,
  ): void => {
    const resources = resourceFor(project.activeTrackId);
    if (!resources) return;
    const event: NoteOnEvent = {
      kind: 'note-on',
      sourceId,
      noteId,
      pitch,
      velocity,
      timestamp,
    };
    noteOwners.set(noteKey(sourceId, noteId), resources.instrument);
    resources.instrument.noteOn(event);
    recordEvent(event);
  };

  const stopNote = (
    sourceId: string,
    noteId: string,
    timestamp = performance.now() / 1000,
  ): void => {
    const event: NoteOffEvent = {
      kind: 'note-off',
      sourceId,
      noteId,
      timestamp,
    };
    const key = noteKey(sourceId, noteId);
    const owner = noteOwners.get(key) ?? resourceFor(project.activeTrackId)?.instrument;
    owner?.noteOff(event);
    noteOwners.delete(key);
    recordEvent(event);
  };

  const controllerRuntime = new ControllerRuntime({
    parameterBus,
    resolveTarget: (instance, component) => {
      const trackId = component.binding.targetScope === 'project-track'
        ? component.binding.targetTrackId
        : instance.targetTrackId || project.activeTrackId;
      if (component.binding.targetScope === 'master') return undefined;
      return trackId ? resourceFor(trackId)?.instrument : undefined;
    },
    onMusicalEvent: event => {
      if (event.kind === 'note-on') startNote(event.sourceId, event.noteId, event.pitch, event.velocity, event.timestamp);
      else if (event.kind === 'note-off') stopNote(event.sourceId, event.noteId, event.timestamp);
      else recordEvent(event);
    },
  });
  const syncControllerRoutes = (): void => {
    for (const instance of project.controllerInstances) {
      const preset = project.controllerPresets.find(item => item.id === instance.presetId);
      if (preset) controllerRuntime.connect(preset, instance);
    }
  };
  const guitar = new GuitarController({
    sourceId: 'virtual-guitar',
    emit: event => {
      if (event.kind === 'note-on') startNote(event.sourceId, event.noteId, event.pitch, event.velocity, event.timestamp);
      else if (event.kind === 'note-off') stopNote(event.sourceId, event.noteId, event.timestamp);
    },
  });
  const guitarAssignmentStorageKey = 'vibe-wizard:guitar-chords:v1:' + project.id;
  loadGuitarChordAssignments(guitar, guitarAssignmentStorageKey);
  const turntable = new TurntableDeck(audioRuntime);
  // The workbench markup is mounted later in this function, so bind this after composition.
  let assetFilterSelect: HTMLSelectElement | null = null;
  const guitarSpatialAdapter = new GuitarSpatialAdapter(world, guitar);
  const studioSpatialAdapter = new StudioSpatialAdapter(world, placements => {
    project = updateStudioLayout(project, placements);
    void persistProject().catch(error => { if (projectStatus) projectStatus.textContent = error instanceof Error ? error.message : 'Could not save VR studio placement.'; });
  }, normalizedPosition => {
    if (turntable.isLoaded) turntable.scratch(normalizedPosition * turntable.duration);
  }, () => turntable.isPlaying ? turntable.currentPosition() : undefined, () => activeTrack()?.id, (trackId, _sourceId, noteId, pitch, velocity, timestamp) => {
    const track = project.tracks.find(item => item.id === trackId);
    if (!track) return;
    const event: NoteOnEvent = { kind: 'note-on', sourceId: track.instrumentModuleId, noteId, pitch, velocity, timestamp };
    // MIDI capture remains available before the user enables the AudioContext.
    const resources = audioReady ? resourceFor(trackId) : undefined;
    if (resources) {
      noteOwners.set(noteKey(track.instrumentModuleId, noteId), resources.instrument);
      resources.instrument.noteOn(event);
    }
    recordEvent(event);
  }, (trackId, _sourceId, noteId, timestamp) => {
    const track = project.tracks.find(item => item.id === trackId);
    if (!track) return;
    const event: NoteOffEvent = { kind: 'note-off', sourceId: track.instrumentModuleId, noteId, timestamp };
    const key = noteKey(track.instrumentModuleId, noteId);
    const owner = noteOwners.get(key) ?? (audioReady ? resourceFor(trackId)?.instrument : undefined);
    owner?.noteOff(event);
    noteOwners.delete(key);
    recordEvent(event);
  }, () => [
    ...project.tracks.map(track => ({ id: track.id, name: track.name, instrumentType: track.instrumentType, objectType: 'instrument-track' as const })),
    ...project.controllerInstances.map(instance => ({ id: instance.id, name: instance.name, instrumentType: 'controller', objectType: 'controller-instance' as const })),
  ], action => {
    if (action === 'play') {
      void startArrangementPlayback().catch((error: unknown) => {
        if (captureStatus) captureStatus.textContent = error instanceof Error ? error.message : 'Could not play the arrangement.';
      });
    } else if (action === 'stop') {
      panicAllAudio();
    } else if (action === 'record') {
      if (recorder.isRecording) stopRecording();
      else startRecording();
    }
  }, () => {
    const tracks = [...project.tracks].sort((a, b) => a.order - b.order);
    const selected = tracks.find(track => track.id === project.activeTrackId) ?? tracks[0];
    return selected ? { name: selected.name, index: tracks.findIndex(track => track.id === selected.id) + 1, count: tracks.length, volume: selected.volume, pan: selected.pan, muted: selected.muted, solo: selected.solo } : undefined;
  }, action => {
    if (recorder.isRecording || project.tracks.length === 0) return;
    const tracks = [...project.tracks].sort((a, b) => a.order - b.order);
    const currentIndex = Math.max(0, tracks.findIndex(track => track.id === project.activeTrackId));
    const selected = tracks[currentIndex];
    if (!selected) return;
    if (action === 'previous' || action === 'next') {
      const next = tracks[(currentIndex + (action === 'next' ? 1 : -1) + tracks.length) % tracks.length]!;
      project = setActiveProjectTrack(project, next.id);
    } else {
      const beforeEdit = project;
      if (action === 'volume-down' || action === 'volume-up') {
        project = updateProjectTrack(project, selected.id, { volume: Math.max(0, Math.min(1, Math.round((selected.volume + (action === 'volume-up' ? 0.05 : -0.05)) * 100) / 100)) });
      } else if (action === 'pan-left' || action === 'pan-right') {
        project = updateProjectTrack(project, selected.id, { pan: Math.max(-1, Math.min(1, Math.round((selected.pan + (action === 'pan-right' ? 0.1 : -0.1)) * 10) / 10)) });
      } else if (action === 'mute') {
        project = updateProjectTrack(project, selected.id, { muted: !selected.muted });
      } else if (action === 'solo') {
        project = updateProjectTrack(project, selected.id, { solo: !selected.solo });
      }
      projectHistory.commit(beforeEdit, project);
      applyTrackMix();
    }
    updateProjectUi();
    void persistProject().catch((error: unknown) => { if (projectStatus) projectStatus.textContent = error instanceof Error ? error.message : 'Could not save mixer changes.'; });
  }, () => {
    const track = activeTrack();
    if (!track) return undefined;
    const settings = synthEditorSettings.get(track.id) ?? { waveform: 'sawtooth' as OscillatorType, cutoff: 12000, resonance: 0.7 };
    return { name: track.name, instrumentType: track.instrumentType, waveform: settings.waveform, cutoff: settings.cutoff, resonance: settings.resonance };
  }, action => {
    if (recorder.isRecording) return;
    const track = activeTrack();
    if (!track || track.instrumentType !== 'synth') return;
    const current = synthEditorSettings.get(track.id) ?? { waveform: 'sawtooth' as OscillatorType, cutoff: 12000, resonance: 0.7 };
    const waveforms: OscillatorType[] = ['sawtooth', 'square', 'triangle', 'sine'];
    const next = { ...current };
    if (action === 'waveform-next') next.waveform = waveforms[(waveforms.indexOf(current.waveform) + 1) % waveforms.length]!;
    else if (action === 'waveform-previous') next.waveform = waveforms[(waveforms.indexOf(current.waveform) + waveforms.length - 1) % waveforms.length]!;
    else if (action === 'cutoff-down') next.cutoff = Math.max(80, Math.round((current.cutoff - 500) / 10) * 10);
    else if (action === 'cutoff-up') next.cutoff = Math.min(18000, Math.round((current.cutoff + 500) / 10) * 10);
    else if (action === 'resonance-down') next.resonance = Math.max(0.1, Math.round((current.resonance - 0.1) * 10) / 10);
    else if (action === 'resonance-up') next.resonance = Math.min(18, Math.round((current.resonance + 0.1) * 10) / 10);
    synthEditorSettings.set(track.id, next);
    resourceFor(track.id)?.instrument.setSynthSettings(next);
    updateProjectUi();
  }, () => {
    const asset = spatialSampleAssets[spatialSampleIndex];
    const pageStart = Math.floor(spatialSampleIndex / 4) * 4;
    const track = activeTrack();
    return {
      name: asset?.name ?? '',
      index: spatialSampleIndex + 1,
      count: spatialSampleAssets.length,
      origin: asset?.origin ?? '',
      filterLabel: ({ all: 'ALL', 'ai-generated': 'AI GEN', 'ai-transformed': 'AI EDIT', 'user-import': 'IMPORTED' } as Record<string, string>)[assetFilterSelect?.value ?? 'all'] ?? 'ALL',
      samplerName: track?.instrumentType === 'sampler' ? track.name : undefined,
      canAssign: Boolean(asset && track?.instrumentType === 'sampler' && !recorder.isRecording && !anyTransportPlaying()),
      audioReady,
      items: spatialSampleAssets.slice(pageStart, pageStart + 4).map((item, slot) => ({ name: item.name, origin: item.origin, selected: pageStart + slot === spatialSampleIndex })),
    };
  }, (action, selectedSlot) => {
    if (action === 'previous' || action === 'next') {
      const pageCount = Math.max(1, Math.ceil(spatialSampleAssets.length / 4));
      const currentPage = Math.floor(spatialSampleIndex / 4);
      const nextPage = (currentPage + (action === 'next' ? 1 : -1) + pageCount) % pageCount;
      spatialSampleIndex = Math.min(nextPage * 4, Math.max(0, spatialSampleAssets.length - 1));
      return;
    }
    if (action === 'select') {
      const pageStart = Math.floor(spatialSampleIndex / 4) * 4;
      const selected = pageStart + (selectedSlot ?? -1);
      if (selected >= pageStart && selected < Math.min(pageStart + 4, spatialSampleAssets.length)) spatialSampleIndex = selected;
      return;
    }
    if (action === 'filter-next') {
      const filters = ['all', 'user-import', 'ai-generated', 'ai-transformed'];
      if (!assetFilterSelect) return;
      const current = filters.indexOf(assetFilterSelect.value);
      assetFilterSelect.value = filters[(current + 1 + filters.length) % filters.length]!;
      spatialSampleIndex = 0;
      void refreshAssetBrowser().then(() => studioSpatialAdapter.refreshSampleBrowser());
      return;
    }
    if (action === 'stop-preview') {
      if (activeAssetPreview) { activeAssetPreview.pause(); activeAssetPreview.currentTime = 0; }
      return;
    }
    const selectedAsset = spatialSampleAssets[spatialSampleIndex];
    if (!selectedAsset) return;
    if (action === 'preview') {
      void sampleAssets.load(selectedAsset.id).then(asset => {
        if (!asset) throw new Error('This sound is no longer available.');
        if (activeAssetPreview) activeAssetPreview.pause();
        if (activeAssetPreviewUrl) URL.revokeObjectURL(activeAssetPreviewUrl);
        activeAssetPreviewUrl = URL.createObjectURL(new Blob([asset.data], { type: asset.mimeType || 'audio/mpeg' }));
        activeAssetPreview = new Audio(activeAssetPreviewUrl);
        return activeAssetPreview.play();
      }).catch(error => { if (sampleStatus) sampleStatus.textContent = error instanceof Error ? error.message : 'Sample preview is unavailable.'; });
      return;
    }
    const track = activeTrack();
    if (!track || track.instrumentType !== 'sampler') { if (sampleStatus) sampleStatus.textContent = 'Select a Sampler track before assigning a sound.'; return; }
    if (recorder.isRecording || anyTransportPlaying()) { if (sampleStatus) sampleStatus.textContent = 'Stop recording and playback before replacing a sample.'; return; }
    void (async () => {
      ensureTrackRuntime(track);
      if (audioReady) await ensureTrackAudioReady(track.id);
      const resources = resourceFor(track.id);
      if (!resources) throw new Error('Selected sampler is not ready.');
      const loaded = await sampleAssets.load(selectedAsset.id);
      if (!loaded) throw new Error('This sound is no longer available.');
      const rootNote = Number(samplerZoneRootInput?.value ?? 60), lowNote = Number(samplerZoneLowInput?.value ?? 0), highNote = Number(samplerZoneHighInput?.value ?? 127);
      const lowVelocity = Number(samplerZoneLowVelocityInput?.value ?? 1), highVelocity = Number(samplerZoneHighVelocityInput?.value ?? 127);
      if (![rootNote, lowNote, highNote].every(Number.isInteger) || rootNote < 0 || rootNote > 127 || lowNote < 0 || highNote > 127 || lowNote > rootNote || rootNote > highNote || ![lowVelocity, highVelocity].every(Number.isInteger) || lowVelocity < 1 || highVelocity > 127 || lowVelocity > highVelocity) throw new Error('Sampler mapping must have ordered MIDI key and velocity ranges.');
      const previousZones = track.samplerSampleZones ?? [];
      const samplerSampleZones = [...previousZones.filter(zone => !(zone.rootNote === rootNote && zone.lowVelocity === lowVelocity && zone.highVelocity === highVelocity)), { rootNote, lowNote, highNote, assetId: loaded.id, lowVelocity, highVelocity }];
      project = updateProjectTrack(project, track.id, { sampleAssetId: loaded.id, sampleFileName: loaded.name, samplerSampleZones, samplerSettings: { ...(track.samplerSettings ?? DEFAULT_SAMPLER_SETTINGS), rootNote } });
      if (audioReady) { const mapped = await Promise.all(samplerSampleZones.map(async zone => { const asset = await sampleAssets.load(zone.assetId); if (!asset) throw new Error('Could not reload sampler zone asset: ' + zone.assetId); return { rootNote: zone.rootNote, lowNote: zone.lowNote, highNote: zone.highNote, lowVelocity: zone.lowVelocity, highVelocity: zone.highVelocity, data: asset.data }; })); await resources.instrument.loadSamplerSamples(mapped); }
      await persistProject();
      updateProjectUi();
      await refreshAssetBrowser();
      if (sampleStatus) sampleStatus.textContent = audioReady ? 'Loaded from VR browser: ' + loaded.name : 'Assigned from VR browser: ' + loaded.name + ' · enable audio to decode';
    })().catch(error => { if (sampleStatus) sampleStatus.textContent = error instanceof Error ? error.message : 'Could not assign this sound.'; });
  });

  const spatialAdapter = new ThereminSpatialAdapter(world, theremin, {
    handedness: 'right',
    onActiveChange: (active, point, time) => {
      if (active && point) {
        spatialNoteCounter += 1;
        spatialNoteId = 'spatial-note-' + spatialNoteCounter;
        startNote(theremin.id, spatialNoteId, 48 + point.x * 36, 0.85, time);
      } else if (spatialNoteId) {
        stopNote(theremin.id, spatialNoteId, time);
        spatialNoteId = undefined;
      }
    },
  });

  const unsubscribeController = theremin.subscribe(recordEvent);

  root.innerHTML = [
    '<section class="workbench-card">',
    '  <header class="workbench-header">',
    '    <div><p class="eyebrow">IMMERSIVE MUSIC WORKSTATION</p><h1>Vibe-Wizard</h1>',
    '    <p class="subtitle">Create instruments. Shape sounds. Make music.</p></div>',
    '    <span class="prototype-tag">PROTOTYPE 05</span>',
    '  </header>',
    '  <div class="signal-row">',
    '    <span class="signal-dot" id="audio-status-dot"></span>',
    '    <span id="audio-status" role="status">Audio is stopped</span>',
    '    <button class="action-button" id="enable-audio" type="button">Audio starts on first interaction</button>',
    '    <button class="action-button enter-vr-button" id="enter-vr" type="button" disabled>Enter VR</button>',
    '  </div>',
    '  <div class="project-toolbar">',
    '    <label class="project-name-field" for="project-name"><span>PROJECT</span>',
    '      <input id="project-name" type="text" maxlength="80" value="Untitled Session" /></label>',
    '    <label class="saved-project-field" for="saved-projects"><span>OPEN A SAVED PROJECT</span>',
    '      <select id="saved-projects" disabled><option value="">Loading projects…</option></select></label>',
    '    <button class="transport-button" id="project-open" type="button" disabled>Open project</button>',
    '    <button class="transport-button" id="project-new" type="button" disabled>＋ New project</button>',
    '    <button class="transport-button" id="project-save" type="button" disabled>Save project</button>',
    '    <span class="project-status" id="project-status" role="status">Loading local project…</span>',
    '  </div>',
    '  <div class="controller-panel">',
    '    <div class="section-heading"><div><p class="eyebrow">LIVE CONTROLLER</p><h2>Virtual theremin</h2></div>',
    '    <span class="module-chip">THEREMIN · 2 AXIS</span></div>',
    '    <label class="control-row" for="theremin-x"><span><strong>X · Pitch</strong><small>Low notes ← → High notes</small></span>',
    '      <input id="theremin-x" type="range" min="0" max="1" value="0.5" step="0.001" /></label>',
    '    <label class="control-row" for="theremin-y"><span><strong>Y · Volume</strong><small>Quiet at bottom · Loud at top</small></span>',
    '      <input id="theremin-y" type="range" min="0" max="1" value="0.55" step="0.001" /></label>',
    '    <div class="controller-readout"><span>X <strong id="x-value">0.500</strong></span>',
    '      <span>Y <strong id="y-value">0.550</strong></span><span>Pitch <strong id="pitch-value">66.0</strong></span></div>',
    '    <button class="play-button" id="play-theremin" type="button" disabled><span class="play-symbol">▶</span>',
    '      <span><strong>Play theremin</strong><small>Press and hold to sustain a tone on desktop</small></span></button>',
    '    <p class="spatial-hint">The theremin is a global controller, not an instrument. It remains available when you switch tracks and sends pitch and volume to the currently selected instrument. In VR, move your right index fingertip into the floating field to play.</p>',
    '  </div>',
    '  <div class="controller-panel sequencer-panel">',
    '    <div class="section-heading"><div><p class="eyebrow">ARRANGEMENT · TRACKS</p><h2 id="active-track-name">Theremin Synth</h2></div>',
    '      <span class="module-chip" id="clip-summary">NO CLIP</span></div>',
    '    <div class="arrangement-toolbar">',
    '      <span class="arrangement-label">MULTI-TRACK ARRANGEMENT</span>',
    '      <button class="transport-button" id="arrangement-play" type="button" disabled>▶ Play arrangement</button>',
    '      <button class="transport-button" id="arrangement-stop" type="button" disabled>■ Stop arrangement</button>',
    '      <span class="arrangement-hint">Click a clip to select it. Drag to move; drag its right edge to resize. Positions snap to the grid.</span>',
    '    </div>',
    '    <div class="timing-toolbar">',
    '      <label for="tempo-bpm"><span>TEMPO · BPM</span><input id="tempo-bpm" type="number" min="20" max="300" step="1" value="120" /></label>',
    '      <label for="time-signature"><span>TIME SIGNATURE</span><select id="time-signature"><option value="4/4">4/4</option><option value="3/4">3/4</option><option value="2/4">2/4</option><option value="5/4">5/4</option><option value="6/8">6/8</option><option value="7/8">7/8</option><option value="9/8">9/8</option><option value="12/8">12/8</option></select></label>',
    '      <label for="grid-snap"><span>SNAP TO</span><select id="grid-snap"><option value="1">Quarter note</option><option value="0.5">Eighth note</option><option value="0.25" selected>Sixteenth note</option><option value="0.125">Thirty-second</option><option value="0">Off</option></select></label>',
    '    </div>',
    '    <div class="loop-toolbar">',
    '      <label class="loop-toggle" for="loop-enabled"><input id="loop-enabled" type="checkbox" /> <span>Loop arrangement</span></label>',
    '      <label for="loop-start-bar"><span>LOOP IN · BAR</span><input id="loop-start-bar" type="number" min="1" step="1" value="1" /></label>',
    '      <label for="loop-end-bar"><span>LOOP OUT · BAR</span><input id="loop-end-bar" type="number" min="2" step="1" value="5" /></label>',
    '      <span class="arrangement-hint">Enabled loops repeat between the selected bar boundaries.</span>',
    '    </div>',
    '    <div class="arrangement-wrap"><canvas id="arrangement-timeline" width="1000" height="220" aria-label="Multi-track arrangement. Drag clips to reposition or move them to another instrument track."></canvas></div>',
    '    <div class="track-list" id="track-list" role="list" aria-label="Project tracks"></div>',
    '    <div class="track-toolbar">',
    '      <label class="legacy-track-select" for="track-select"><span>SELECTED TRACK</span><select id="track-select"></select></label>',
    '      <label for="new-instrument-type"><span>NEW TRACK INSTRUMENT</span><select id="new-instrument-type"><option value="synth">Analog Synth</option><option value="piano">Piano</option><option value="drums">Drum Kit</option><option value="sampler">Sampler</option></select></label>',
    '      <button class="transport-button" id="add-track" type="button">＋ Add track</button>',
    '      <button class="transport-button danger-button" id="delete-track" type="button" disabled>Delete track</button>',
    '      <button class="transport-button" id="arm-track" type="button" disabled>Arm for recording</button>',
    '      <button class="transport-button" id="mute-track" type="button" disabled>Mute</button>',
    '      <button class="transport-button" id="solo-track" type="button" disabled>Solo</button>',
    '    </div>',
    '    <div class="instrument-asset-row" id="sample-import-row" hidden>',
    '      <label for="sample-file"><span>SAMPLER AUDIO FILE</span><input id="sample-file" type="file" accept="audio/*" /></label>',
    '      <span id="sample-status">Choose a Sampler track to import audio.</span>',
    '    </div>',
    '    <section class="sampler-editor" id="sampler-editor" hidden>',
    '      <div class="section-heading"><div><p class="eyebrow">SAMPLE EDITOR</p><h3>Sampler settings</h3></div><span id="sample-duration">No sample loaded</span></div>',
    '      <div class="sampler-actions"><button class="transport-button" id="sample-audition" type="button" disabled>▶ Audition</button><button class="transport-button" id="sample-audition-stop" type="button" disabled>■ Stop</button>',
    '        <label for="sampler-playback-mode"><span>PLAYBACK</span><select id="sampler-playback-mode"><option value="gate">Gate · hold to play</option><option value="one-shot">One-shot · play through</option></select></label></div>',
    '      <label class="control-row" for="sampler-start"><span><strong>Sample start</strong><small id="sampler-start-time">0.00 s</small></span><input id="sampler-start" type="range" min="0" max="0.999" step="0.001" value="0" /></label>',
    '      <label class="control-row" for="sampler-end"><span><strong>Sample end</strong><small id="sampler-end-time">100%</small></span><input id="sampler-end" type="range" min="0.001" max="1" step="0.001" value="1" /></label>',
    '      <label class="loop-toggle" for="sampler-loop"><input id="sampler-loop" type="checkbox" /> <span>Enable sample loop</span></label>',
    '      <label class="control-row" for="sampler-loop-start"><span><strong>Loop start</strong><small id="sampler-loop-start-time">0.00 s</small></span><input id="sampler-loop-start" type="range" min="0" max="0.999" step="0.001" value="0" /></label>',
    '      <label class="control-row" for="sampler-loop-end"><span><strong>Loop end</strong><small id="sampler-loop-end-time">100%</small></span><input id="sampler-loop-end" type="range" min="0.001" max="1" step="0.001" value="1" /></label>',
    '      <label for="sampler-root-note"><span>ROOT NOTE · MIDI</span><input id="sampler-root-note" type="number" min="0" max="127" step="1" value="60" /></label>',
    '      <div class="sampler-zone-mapping"><p class="eyebrow">MULTISAMPLE ZONE MAPPING</p><p class="sampler-hint">Each imported sample becomes a zone. Set its root note and playable key range before importing.</p>',
    '        <div class="sampler-batch-import"><label for="sampler-batch-files"><span>IMPORT NOTE-LABELLED SET · MULTIPLE FILES</span><input id="sampler-batch-files" type="file" accept="audio/*" multiple /></label><button class="transport-button" id="sampler-batch-import" type="button" disabled>Prepare auto-map preview</button><p class="sampler-hint">Name files with a note such as Piano_C3.wav, Piano_F#3.wav or Bass_Bb2.wav. Review detected roots and key ranges before replacing the current map.</p><label for="sampler-library-batch"><span>OR BUILD FROM EXISTING LOCAL LIBRARY SAMPLES</span><select id="sampler-library-batch" multiple size="5"><option value="">Focus to load your sample library…</option></select></label><button class="transport-button" id="sampler-library-batch-prepare" type="button" disabled>Preview selected library samples</button><div id="sampler-batch-preview" class="sampler-hint" hidden></div><div class="sampler-batch-actions"><button class="transport-button" id="sampler-batch-confirm" type="button" disabled hidden>Confirm & replace zone map</button><button class="transport-button" id="sampler-batch-cancel" type="button" hidden>Cancel preview</button></div></div>',
    '        <label for="sampler-zone-root"><span>NEW ZONE ROOT · MIDI</span><input id="sampler-zone-root" type="number" min="0" max="127" step="1" value="60" /></label>',
    '        <label for="sampler-zone-low"><span>LOW KEY · MIDI</span><input id="sampler-zone-low" type="number" min="0" max="127" step="1" value="0" /></label>',
    '        <label for="sampler-zone-high"><span>HIGH KEY · MIDI</span><input id="sampler-zone-high" type="number" min="0" max="127" step="1" value="127" /></label>',
    '        <label for="sampler-zone-low-velocity"><span>MIN VELOCITY · 1–127</span><input id="sampler-zone-low-velocity" type="number" min="1" max="127" step="1" value="1" /></label>',
    '        <label for="sampler-zone-high-velocity"><span>MAX VELOCITY · 1–127</span><input id="sampler-zone-high-velocity" type="number" min="1" max="127" step="1" value="127" /></label>',
    '        <p id="sampler-zone-summary" class="sampler-hint">No mapped zones · legacy single-sample projects are supported.</p>',
    '        <div id="sampler-zone-map" class="sampler-zone-map" role="group" aria-label="Sampler key and velocity zone map"></div>',
    '        <div class="sampler-zone-editor"><label for="sampler-zone-select"><span>EDIT MAPPED ZONE</span><select id="sampler-zone-select"><option value="">No zones</option></select></label>',
    '          <label for="sampler-edit-root"><span>ROOT NOTE · MIDI</span><input id="sampler-edit-root" type="number" min="0" max="127" step="1" value="60" /></label>',
    '          <label for="sampler-edit-low"><span>LOW KEY · MIDI</span><input id="sampler-edit-low" type="number" min="0" max="127" step="1" value="0" /></label>',
    '          <label for="sampler-edit-high"><span>HIGH KEY · MIDI</span><input id="sampler-edit-high" type="number" min="0" max="127" step="1" value="127" /></label>',
    '          <label for="sampler-edit-low-velocity"><span>MIN VELOCITY · 1–127</span><input id="sampler-edit-low-velocity" type="number" min="1" max="127" step="1" value="1" /></label>',
    '          <label for="sampler-edit-high-velocity"><span>MAX VELOCITY · 1–127</span><input id="sampler-edit-high-velocity" type="number" min="1" max="127" step="1" value="127" /></label>',
    '          <label for="sampler-edit-round-robin"><span>ROUND-ROBIN GROUP · OPTIONAL</span><input id="sampler-edit-round-robin" type="text" maxlength="64" placeholder="e.g. soft-attack" /></label>',
    '          <label class="loop-toggle" for="sampler-edit-loop"><input id="sampler-edit-loop" type="checkbox" /> <span>Enable this zone loop</span></label>',
    '          <label for="sampler-edit-loop-start"><span>ZONE LOOP START · SECONDS</span><input id="sampler-edit-loop-start" type="number" min="0" step="0.001" value="0" /></label>',
    '          <label for="sampler-edit-loop-end"><span>ZONE LOOP END · SECONDS</span><input id="sampler-edit-loop-end" type="number" min="0.001" step="0.001" value="1" /></label>',
    '          <div class="sampler-zone-asset-picker"><label for="sampler-zone-asset"><span>SAMPLE LIBRARY</span><select id="sampler-zone-asset"><option value="">Choose an existing sample…</option></select></label><button class="transport-button" id="sampler-zone-assign-asset" type="button" disabled>Replace selected sample</button><button class="transport-button" id="sampler-zone-add-asset" type="button" disabled>Add as new zone</button></div>',
    '          <div class="sampler-actions"><button class="transport-button" id="sampler-zone-preview" type="button">Preview selected zone</button><label for="sampler-audition-velocity"><span>AUDITION VELOCITY · 1–127</span><input id="sampler-audition-velocity" type="number" min="1" max="127" step="1" value="96" /></label><button class="transport-button" id="sampler-audition-velocity-button" type="button">Audition mapped velocity</button><button class="transport-button" id="sampler-zone-apply" type="button">Apply zone changes</button><button class="transport-button" id="sampler-zone-duplicate" type="button">Duplicate zone</button><button class="transport-button" id="sampler-zone-split" type="button">Split velocity layer</button><button class="transport-button" id="sampler-zone-key-split" type="button">Split key range</button><button class="transport-button" id="sampler-zone-delete" type="button">Delete zone</button></div>',
    '          <p id="sampler-zone-edit-status" class="sampler-hint" aria-live="polite">Select a zone to edit its mapping.</p></div></div>',
    '      <div class="sampler-envelope"><p class="eyebrow">AMPLITUDE ENVELOPE · GATE MODE</p>',
    '        <label for="sampler-attack"><span>Attack · seconds</span><input id="sampler-attack" type="number" min="0.001" max="2" step="0.001" value="0.008" /></label>',
    '        <label for="sampler-decay"><span>Decay · seconds</span><input id="sampler-decay" type="number" min="0.001" max="5" step="0.01" value="0.12" /></label>',
    '        <label for="sampler-sustain"><span>Sustain · level</span><input id="sampler-sustain" type="number" min="0.01" max="1" step="0.01" value="0.8" /></label>',
    '        <label for="sampler-release"><span>Release · seconds</span><input id="sampler-release" type="number" min="0.01" max="5" step="0.01" value="0.14" /></label>',
    '      </div>',
    '      <p class="sampler-hint">Each zone plays from its own root note and is selected by key range. Notes are transposed within the selected zone. ADSR shapes held notes; one-shots play through independently.</p>',
    '      <section class="sampler-transform-panel">',
    '        <div class="section-heading"><div><p class="eyebrow">AI SOUND TRANSFORMATION</p><h3>Create a variation</h3></div><span class="module-chip">AUDIO REFERENCE</span></div>',
    '        <label for="sampler-transform-prompt"><span>HOW SHOULD IT CHANGE?</span><textarea id="sampler-transform-prompt" rows="2" maxlength="4000" placeholder="Turn this into a dark ambient texture with deeper low end, evolving granular layers, and a slow cinematic atmosphere."></textarea></label>',
    '        <div class="sampler-transform-controls">',
    '          <label for="sampler-transform-duration"><span>OUTPUT · SECONDS</span><input id="sampler-transform-duration" type="number" min="3" max="30" step="1" value="8" /></label>',
    '          <label for="sampler-transform-strength"><span>SOURCE INFLUENCE</span><select id="sampler-transform-strength"><option value="high">High · stay close</option><option value="medium">Medium · balanced</option><option value="low">Low · explore</option><option value="xhigh">Very high · strongest match</option></select></label>',
    '        </div>',
    '        <button class="transport-button" id="sampler-transform" type="button" disabled>✧ Transform selected sample</button>',
    '        <p class="ai-generation-status" id="sampler-transform-status" role="status">Enable audio and select a Sampler track with a loaded sample. Requires Eleven Music API access. Upload and generation may both consume credits. Source audio is uploaded to ElevenLabs; only use audio you have rights to use.</p>',
    '      </section>',
    '    </section>',
    '    <section class="vocal-beat-studio">',
    '      <div class="section-heading"><div><p class="eyebrow">VOCAL → MUSIC</p><h3>Vocal-to-Beat Studio</h3></div><span class="module-chip">VB-1 · VOCAL GUIDE</span></div>',
    '      <p class="vocal-studio-intro">Start with your voice. Analyse its phrasing, find a useful tempo, then build an instrumental around the performance.</p>',
    '      <label for="vocal-guide-file"><span>LEAD VOCAL · AUDIO FILE</span><input id="vocal-guide-file" type="file" accept="audio/*" /></label>',
    '      <canvas id="vocal-guide-waveform" width="960" height="150" aria-label="Vocal waveform and detected phrases"></canvas>',
    '      <div class="vocal-guide-controls">',
    '        <label for="vocal-guide-bpm"><span>PROJECT TEMPO · BPM</span><input id="vocal-guide-bpm" type="number" min="40" max="240" step="1" value="120" /></label>',
    '        <button class="transport-button" id="vocal-guide-analyze" type="button" disabled>Analyse vocal</button>',
    '        <button class="transport-button" id="vocal-guide-preview" type="button" disabled>▶ Preview vocal</button>',
    '        <button class="transport-button" id="vocal-guide-stop" type="button" disabled>Stop</button>',
    '        <button class="transport-button" id="vocal-guide-add-track" type="button" disabled>＋ Add vocal track</button>',
    '      </div>',
    '      <div class="vocal-guide-readout" id="vocal-guide-readout" role="status" aria-live="polite">Import a lead vocal to begin. Analysis runs locally in your browser.</div>',
    '      <label for="vocal-backing-prompt"><span>BACKING STYLE / ARRANGEMENT</span><textarea id="vocal-backing-prompt" rows="2" maxlength="4000" placeholder="Modern punchy hip-hop beat, deep bass, tight kick and snare, crisp hi-hats. Leave space for the lead vocal."></textarea></label>',
    '      <div class="vocal-guide-controls"><label for="vocal-backing-duration"><span>BACKING · SECONDS</span><input id="vocal-backing-duration" type="number" min="3" max="30" step="1" value="15" /></label><button class="transport-button" id="vocal-backing-generate" type="button" disabled>✦ Generate backing (experimental)</button></div>',
    '      <div class="vocal-guide-controls"><label for="vocal-stem-variation"><span>STEM SEPARATION</span><select id="vocal-stem-variation"><option value="six_stems_v1">Six stems · vocals, drums, bass, guitar, keys, other</option><option value="two_stems_v1">Two stems · vocals and instrumental</option></select></label><button class="transport-button" id="vocal-stem-separate" type="button" disabled>Separate latest backing into tracks</button></div>',
    '      <p class="vocal-guide-note">Generating backing uploads the selected vocal to ElevenLabs Music. Stem separation uploads the generated backing to ElevenLabs and imports each returned stem as its own Sampler track. Six-stem separation does not split drums into individual hits. Only upload audio you have rights to use; provider usage may consume credits.</p>',
    '    </section>',
    '    <section class="ai-sample-studio">',
    '      <div class="section-heading"><div><p class="eyebrow">AI SOUND GENERATION</p><h3>Generate a single sample</h3></div><span class="module-chip">ASYNC · LOCAL ASSETS</span></div>',
    '      <p class="ai-generation-purpose">This creates one sound asset and a new Sampler track. For a multisampled instrument on your selected track, open Instrument in the lower dock. Piano, Drum Kit and Guitar have track-specific sample builders there.</p>',
    '      <label for="ai-service-url"><span>AI SERVICE URL</span><input id="ai-service-url" type="text" placeholder="/api (same-origin gateway)" autocomplete="url" /></label>',
    '      <label for="ai-sample-prompt"><span>SOUND PROMPT</span><textarea id="ai-sample-prompt" rows="3" maxlength="4000" placeholder="A warm, evolving analog bass with a soft attack, subtle tape saturation, and a clean low end."></textarea></label>',
    '      <div class="ai-generation-actions">',
    '        <label for="ai-sample-duration"><span>DURATION · SECONDS</span><input id="ai-sample-duration" type="number" min="1" max="30" step="1" value="3" /></label>',
    '        <button class="transport-button" id="ai-generate-sample" type="button">✦ Generate sampler</button>',
    '        <button class="transport-button" id="ai-cancel-generation" type="button" disabled>Stop waiting</button>',
    '      </div>',
    '      <p class="ai-generation-status" id="ai-generation-status" role="status">ElevenLabs currently lists 40 credits per second when a duration is specified. Check your account pricing before generating. The API key stays on the local server, never in this browser.</p>',
    '    </section>',
    '    <section class="asset-browser-panel">',
    '      <div class="section-heading"><div><p class="eyebrow">LOCAL SOUND LIBRARY</p><h3>Audio assets</h3></div><button class="transport-button" id="asset-refresh" type="button">↻ Refresh</button></div>',
    '      <div class="asset-browser-toolbar"><input id="asset-search" type="search" placeholder="Search sounds…" aria-label="Search audio assets" /><select id="asset-filter" aria-label="Filter audio assets"><option value="all">All sounds</option><option value="ai-generated">AI generated</option><option value="ai-transformed">AI transformed</option><option value="user-import">Imported</option></select></div>',
    '      <div id="asset-browser-list" class="asset-browser-list" role="list" aria-live="polite"><p class="asset-empty">Loading local audio assets…</p></div>',
    '      <p class="asset-browser-hint">Audio assets are stored in this browser on this device, separately from projects. They remain available across projects in this browser.</p>',
    '    </section>',
    '    <div class="track-mixer-controls">',
    '      <label for="track-volume"><span>TRACK LEVEL</span><input id="track-volume" type="range" min="0" max="1" step="0.01" value="0.8" /></label>',
    '      <label for="track-pan"><span>STEREO PAN</span><input id="track-pan" type="range" min="-1" max="1" step="0.01" value="0" /></label>',
    '    </div>',
    '    <section class="track-effects-panel"><div class="section-heading"><div><p class="eyebrow">INSERT EFFECTS</p><h3>Track effects</h3></div><div><button class="transport-button" id="add-delay-effect" type="button">＋ Delay</button><button class="transport-button" id="add-reverb-effect" type="button">＋ Reverb</button></div></div><div id="track-effect-list" class="track-effect-list"></div></section>',
    '    <div class="clip-library-row">',
    '      <label for="saved-clips"><span>CLIPS ON THIS TRACK</span>',
    '        <select id="saved-clips" disabled><option value="">No saved clips</option></select></label>',
    '    </div>',
    '    <div class="transport-controls">',
    '      <button class="transport-button record-control" id="record-start" type="button" disabled>● Record</button>',
    '      <button class="transport-button" id="record-stop" type="button" disabled>Stop recording</button>',
    '      <button class="transport-button" id="clip-play" type="button" disabled>▶ Play clip</button>',
    '      <button class="transport-button" id="clip-duplicate" type="button" disabled>Duplicate clip</button>',
    '      <button class="transport-button danger-button" id="clip-delete" type="button" disabled>Delete clip</button>',
    '      <button class="transport-button" id="clip-stop" type="button" disabled>■ Stop playback</button>',
    '    </div>',
    '    <div class="timeline-wrap"><canvas id="clip-timeline" width="1000" height="210" aria-label="Recorded notes and theremin automation timeline"></canvas></div>',
    '    <p class="timeline-legend"><span class="legend-x">X · Pitch movement</span><span class="legend-y">Y · Volume movement</span><span class="legend-note">Notes · Held duration</span></p>',
    '    <div class="piano-roll-heading">',
    '      <div><p class="eyebrow">NOTE EDITOR</p><h3 id="piano-note-label">PIANO ROLL · SELECT A CLIP</h3></div>',
    '      <div class="piano-roll-actions">',
    '        <button class="transport-button" id="piano-undo" type="button" disabled>↶ Undo</button>',
    '        <button class="transport-button" id="piano-redo" type="button" disabled>↷ Redo</button>',
    '        <button class="transport-button" id="piano-delete" type="button" disabled>Delete note</button>',
    '      </div>',
    '    </div>',
    '    <div class="piano-roll-toolbar">',
    '      <label for="piano-velocity"><span>SELECTED NOTE VELOCITY</span><input id="piano-velocity" type="range" min="0.01" max="1" step="0.01" value="0.8" disabled /></label>',
    '      <span class="piano-roll-hint">Click an empty cell to add a note. Drag a note to move it; drag its right edge to resize. Delete removes the selected note.</span>',
    '    </div>',
    '    <div class="piano-roll-wrap" id="piano-roll-wrap"><canvas id="piano-roll" width="1000" height="420" tabindex="0" aria-label="Piano roll editor. Click to add notes and drag notes to edit pitch, timing, and duration."></canvas></div>',
    '    <p class="capture-hint" id="capture-status">Recording: select a track → Arm for recording → Record → perform → Stop. Use the theremin sliders on desktop or hand tracking in VR. The new clip appears on the selected track.</p>',
    '  </div>',
    '  <footer class="workbench-footer"><span>GLOBAL RACK</span><span>TRACK → CLIPS → TRANSPORT</span><span>LOCAL AUDIO</span></footer>',
    '</section>',
  ].join('');

  let refreshRackView: () => void = () => undefined;

  // Recompose the existing functional controls into a DAW-style workstation.
  // Moving nodes (rather than cloning them) preserves their event handlers and IDs.
  const studioCard = root.querySelector<HTMLElement>('.workbench-card');
  const sequencerPanel = root.querySelector<HTMLElement>('.sequencer-panel');
  const workbenchHeader = studioCard?.querySelector<HTMLElement>('.workbench-header');
  const signalRow = studioCard?.querySelector<HTMLElement>('.signal-row');
  const projectToolbar = studioCard?.querySelector<HTMLElement>('.project-toolbar');
  const controllerPanel = studioCard?.querySelector<HTMLElement>('.controller-panel:not(.sequencer-panel)');
  if (studioCard && sequencerPanel && workbenchHeader && signalRow && projectToolbar && controllerPanel) {
    const makePanel = (className: string, title: string): HTMLElement => {
      const panel = document.createElement('section');
      panel.className = className;
      if (title) {
        const heading = document.createElement('div');
        heading.className = 'studio-panel-heading';
        heading.textContent = title;
        panel.append(heading);
      }
      return panel;
    };
    const take = <T extends HTMLElement>(selector: string, target: HTMLElement): T | null => {
      const node = sequencerPanel.querySelector<T>(selector);
      if (node) target.append(node);
      return node;
    };

    const topbar = document.createElement('header');
    topbar.className = 'studio-topbar';
    topbar.append(workbenchHeader, projectToolbar, signalRow);
    const workspace = document.createElement('div');
    workspace.className = 'studio-workspace';
    const trackSidebar = makePanel('studio-track-sidebar', 'TRACKS');
    const arrangementPanel = makePanel('studio-arrangement', 'ARRANGEMENT');
    const browserPanel = document.createElement('aside');
    browserPanel.className = 'studio-browser';

    // These two labels used to stay inside the legacy sequencer panel. That
    // panel is removed during workstation composition, so move them explicitly.
    const arrangementHeading = document.createElement('div');
    arrangementHeading.className = 'section-heading';
    const activeTrackHeading = take<HTMLElement>('#active-track-name', arrangementHeading);
    const clipSummaryBadge = take<HTMLElement>('#clip-summary', arrangementHeading);
    if (activeTrackHeading || clipSummaryBadge) arrangementPanel.append(arrangementHeading);

    const trackList = take<HTMLElement>('#track-list', trackSidebar);
    const trackToolbar = take<HTMLElement>('.track-toolbar', trackSidebar);
    const arrangementToolbar = take<HTMLElement>('.arrangement-toolbar', arrangementPanel);
    const timingToolbar = take<HTMLElement>('.timing-toolbar', arrangementPanel);
    const loopToolbar = take<HTMLElement>('.loop-toolbar', arrangementPanel);
    const arrangementWrap = take<HTMLElement>('.arrangement-wrap', arrangementPanel);
    const assetBrowser = take<HTMLElement>('.asset-browser-panel', browserPanel);
    const aiStudio = take<HTMLElement>('.ai-sample-studio', browserPanel);
    const vocalStudio = take<HTMLElement>('.vocal-beat-studio', browserPanel);

    const browserTabs = document.createElement('div');
    browserTabs.className = 'studio-tabs studio-browser-tabs';
    const assetsTab = document.createElement('button');
    assetsTab.type = 'button';
    assetsTab.className = 'studio-tab is-active';
    assetsTab.textContent = 'Assets';
    const aiTab = document.createElement('button');
    aiTab.type = 'button';
    aiTab.className = 'studio-tab';
    aiTab.textContent = '✧ AI sampler';
    const vocalTab = document.createElement('button');
    vocalTab.type = 'button';
    vocalTab.className = 'studio-tab';
    vocalTab.textContent = 'Vocal → Beat';
    browserTabs.append(assetsTab, aiTab, vocalTab);
    browserPanel.prepend(browserTabs);
    const setBrowserTab = (tab: 'assets' | 'ai' | 'vocal') => {
      if (assetBrowser) assetBrowser.hidden = tab !== 'assets';
      if (aiStudio) aiStudio.hidden = tab !== 'ai';
      if (vocalStudio) vocalStudio.hidden = tab !== 'vocal';
      assetsTab.classList.toggle('is-active', tab === 'assets');
      aiTab.classList.toggle('is-active', tab === 'ai');
      vocalTab.classList.toggle('is-active', tab === 'vocal');
    };
    assetsTab.addEventListener('click', () => setBrowserTab('assets'));
    aiTab.addEventListener('click', () => setBrowserTab('ai'));
    vocalTab.addEventListener('click', () => setBrowserTab('vocal'));
    setBrowserTab('assets');

    const dock = document.createElement('section');
    dock.className = 'studio-dock';
    const dockTabs = document.createElement('nav');
    dockTabs.className = 'studio-tabs studio-dock-tabs';
    const dockContent = document.createElement('div');
    dockContent.className = 'studio-dock-content';
    const instrumentPane = makePanel('studio-dock-pane', '');
    const rackPane = makePanel('studio-dock-pane', '');
    const mixerPane = makePanel('studio-dock-pane', '');
    const controllersPane = makePanel('studio-dock-pane', '');
    const guitarPane = makePanel('studio-dock-pane', '');
    const editorPane = makePanel('studio-dock-pane', '');
    const dockDefinitions = [
      ['Instrument', instrumentPane],
      ['Rack', rackPane],
      ['Mixer', mixerPane],
      ['Controllers', controllersPane],
      ['Guitar', guitarPane],
      ['Editor', editorPane],
    ] as const;
    const setDockTab = (name: string) => {
      for (const [label, pane] of dockDefinitions) {
        pane.hidden = label !== name;
        dockTabs.querySelectorAll<HTMLButtonElement>('button').forEach(button =>
          button.classList.toggle('is-active', button.dataset.dockTab === name && button.textContent === label),
        );
      }
    };
    for (const [label, pane] of dockDefinitions) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'studio-tab';
      button.textContent = label;
      button.dataset.dockTab = label;
      button.addEventListener('click', () => setDockTab(label));
      dockTabs.append(button);
      dockContent.append(pane);
    }
    const rackInventory = document.createElement('div');
    rackInventory.className = 'rack-module-list';
    rackInventory.setAttribute('role', 'list');
    rackInventory.setAttribute('aria-label', 'Global rack modules');
    const rackSummary = document.createElement('p');
    rackSummary.className = 'controller-status';
    rackSummary.textContent = 'The global rack is shared by every project track. Select an instrument module to open its track editor.';
    rackPane.append(rackSummary, rackInventory);
    refreshRackView = () => {
      const modules = rack.list();
      rackSummary.textContent = modules.length + ' modules · ' +
        modules.filter(module => module.kind === 'instrument').length + ' instruments · ' +
        modules.filter(module => module.kind === 'effect').length + ' effects · ' +
        modules.filter(module => module.kind === 'controller').length + ' controllers · ' +
        modules.filter(module => module.kind === 'utility').length + ' utilities. All tracks share one AudioContext.';
      rackInventory.replaceChildren();
      for (const module of modules) {
        const track = project.tracks.find(item => item.instrumentModuleId === module.id);
        const effectTrack = project.tracks.find(item => item.effects.some(effect => effect.id === module.id));
        const row = document.createElement(track ? 'button' : 'article');
        row.className = 'rack-module-card' + (track?.id === project.activeTrackId ? ' is-selected' : '');
        row.setAttribute('role', 'listitem');
        const heading = document.createElement('strong');
        heading.textContent = track?.name ?? (effectTrack
          ? (module.kind === 'effect' ? 'Insert · ' + effectTrack.name : module.id)
          : module.id === masterBus.id ? 'Master output'
            : module.id === sharedDelayEffect.id ? 'Shared delay return'
              : module.id === sharedReverbEffect.id ? 'Shared reverb return'
                : module.id === theremin.id ? 'Main theremin controller'
                  : module.id.startsWith('track-bus-') ? 'Track output bus'
                    : module.id);
        const detail = document.createElement('small');
        detail.textContent = module.kind.toUpperCase() + ' · ' + module.id;
        row.append(heading, detail);
        if (track && row instanceof HTMLButtonElement) {
          row.type = 'button';
          row.addEventListener('click', () => {
            if (recorder.isRecording || track.id === project.activeTrackId) return;
            project = setActiveProjectTrack(project, track.id);
            selectedClipId = undefined; selectedClip = undefined; selectedPianoNote = undefined;
            updateProjectUi(); void persistProject(); setDockTab('Instrument');
          });
        }
        rackInventory.append(row);
      }
    };
    refreshRackView();
    take<HTMLElement>('#sample-import-row', instrumentPane);
    const instrumentEditor = document.createElement('section');
    instrumentEditor.id = 'instrument-editor';
    instrumentEditor.className = 'instrument-editor';
    instrumentPane.prepend(instrumentEditor);

    // Persistent library manager: browse and maintain instruments independently of the current project.
    const libraryManager = document.createElement('section');
    libraryManager.className = 'instrument-library-manager';
    libraryManager.innerHTML = `
      <div class="section-heading"><div><p class="eyebrow">PERSONAL SOUND LIBRARY</p><h3>Saved instruments</h3></div><span class="module-chip">LOCAL · REUSABLE</span></div>
      <p class="controller-status">Generated instruments and their sample mappings live here, independently of projects.</p>
      <div class="instrument-library-toolbar">
        <input class="instrument-library-search" type="search" aria-label="Search saved instruments" placeholder="Search name, prompt or tag…">
        <select class="instrument-library-family" aria-label="Filter by instrument family">
          <option value="">All families</option><option value="keyboard">Keyboard</option><option value="drum-pad">Drum kits</option><option value="fretted">Fretted</option><option value="wind">Wind</option><option value="bowed-string">Bowed strings</option>
        </select>
        <select class="instrument-library-collection" aria-label="Filter by collection"><option value="">All collections</option></select>
        <select class="instrument-library-sort" aria-label="Sort saved instruments">
          <option value="name">Name · A–Z</option><option value="newest">Recently added</option><option value="updated">Recently updated</option><option value="family">Instrument family</option>
        </select>
        <button class="transport-button instrument-library-import" type="button">Import instrument</button>
        <button class="transport-button instrument-library-manage-collections" type="button">Manage collections</button>
        <button class="transport-button instrument-library-stop" type="button" disabled>■ Stop audition</button>
        <button class="transport-button instrument-library-refresh" type="button">Refresh</button>
      </div>
      <div class="instrument-library-list" role="list" aria-label="Saved instruments"></div>
      <p class="instrument-library-status" role="status" aria-live="polite">Loading saved instruments…</p>
    `;
    instrumentPane.append(libraryManager);
    const librarySearch = libraryManager.querySelector<HTMLInputElement>('.instrument-library-search')!;
    const libraryFamily = libraryManager.querySelector<HTMLSelectElement>('.instrument-library-family')!;
    const libraryCollection = libraryManager.querySelector<HTMLSelectElement>('.instrument-library-collection')!;
    const librarySort = libraryManager.querySelector<HTMLSelectElement>('.instrument-library-sort')!;
    const libraryList = libraryManager.querySelector<HTMLDivElement>('.instrument-library-list')!;
    const libraryStatus = libraryManager.querySelector<HTMLParagraphElement>('.instrument-library-status')!;
    const importArchiveButton = libraryManager.querySelector<HTMLButtonElement>('.instrument-library-import')!;
    const importArchiveInput = document.createElement('input');
    importArchiveInput.type = 'file';
    importArchiveInput.accept = '.json,application/json';
    importArchiveInput.hidden = true;
    importArchiveInput.setAttribute('aria-label', 'Choose a Vibe-Wizard instrument archive');
    libraryManager.append(importArchiveInput);
    importArchiveButton.addEventListener('click', () => importArchiveInput.click());
    importArchiveInput.addEventListener('change', () => { void (async () => {
      const file = importArchiveInput.files?.[0];
      if (!file) return;
      importArchiveButton.disabled = true;
      libraryStatus.textContent = 'Validating and importing ' + file.name + '…';
      try {
        if (file.size > 225 * 1024 * 1024) throw new Error('Instrument archive exceeds the supported import size.');
        const imported = await importInstrumentArchive(await file.text(), sampleAssets, instrumentLibrary);
        await refreshInstrumentLibrary();
        libraryStatus.textContent = 'Imported ' + imported.saved.instrument.name + ' · ' + imported.importedAssetCount + ' audio sample(s). Existing instruments were left unchanged.';
      } catch (error) {
        libraryStatus.textContent = error instanceof Error ? error.message : 'Could not import instrument archive.';
      } finally {
        importArchiveInput.value = '';
        importArchiveButton.disabled = false;
      }
    })(); });
    const exportSavedInstrument = async (entry: Awaited<ReturnType<typeof instrumentLibrary.list>>[number]): Promise<void> => {
      try {
        libraryStatus.textContent = 'Preparing archive · ' + entry.instrument.name + '…';
        const saved = await instrumentLibrary.load(entry.instrument.id);
        if (!saved) throw new Error('Saved instrument was not found.');
        const archive = await exportInstrumentArchive(saved, sampleAssets);
        const url = URL.createObjectURL(new Blob([archive], { type: 'application/json' }));
        const link = document.createElement('a');
        const safeName = saved.instrument.name.trim().replace(/[^a-z0-9._-]+/gi, '-').replace(/^-+|-+$/g, '') || 'instrument';
        link.href = url;
        link.download = safeName + '.vibe-instrument.json';
        document.body.append(link);
        link.click();
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
        libraryStatus.textContent = 'Exported ' + saved.instrument.name + ' with its referenced audio samples.';
      } catch (error) {
        libraryStatus.textContent = error instanceof Error ? error.message : 'Could not export instrument archive.';
      }
    };
    let libraryEntries: Awaited<ReturnType<typeof instrumentLibrary.list>> = [];
    let libraryPreview: AudioBufferSourceNode | undefined;
    let libraryPreviewRequest = 0;
    const stopLibraryPreview = (announce = true) => {
      libraryPreviewRequest += 1;
      const source = libraryPreview;
      libraryPreview = undefined;
      if (source) {
        try { source.stop(); } catch { /* The source may already have ended. */ }
        source.disconnect();
      }
      libraryManager.querySelector<HTMLButtonElement>('.instrument-library-stop')!.disabled = true;
      if (announce) libraryStatus.textContent = 'Audition stopped.';
    };
    libraryManager.querySelector<HTMLButtonElement>('.instrument-library-stop')!.addEventListener('click', () => stopLibraryPreview());
    const playLibrarySample = async (entry: Awaited<ReturnType<typeof instrumentLibrary.list>>[number], zone: typeof entry.instrument.zones[number], label: string) => {
      const request = ++libraryPreviewRequest;
      const previous = libraryPreview;
      libraryPreview = undefined;
      if (previous) {
        try { previous.stop(); } catch { /* The source may already have ended. */ }
        previous.disconnect();
      }
      libraryManager.querySelector<HTMLButtonElement>('.instrument-library-stop')!.disabled = true;
      try {
        if (!audioReady) throw new Error('Enable audio before previewing instruments.');
        libraryStatus.textContent = 'Loading preview · ' + entry.instrument.name + '…';
        const asset = await sampleAssets.load(zone.assetId);
        if (request !== libraryPreviewRequest) return;
        if (!asset) throw new Error('A sample used by this instrument is missing.');
        const context = audioRuntime.requireContext();
        const buffer = await context.decodeAudioData(asset.data.slice(0));
        if (request !== libraryPreviewRequest) return;
        const source = context.createBufferSource(); source.buffer = buffer; source.connect(masterBus.inputNode);
        source.onended = () => {
          if (libraryPreview === source) {
            libraryPreview = undefined;
            libraryManager.querySelector<HTMLButtonElement>('.instrument-library-stop')!.disabled = true;
            libraryStatus.textContent = 'Audition finished.';
          }
        };
        libraryPreview = source;
        source.start();
        libraryManager.querySelector<HTMLButtonElement>('.instrument-library-stop')!.disabled = false;
        libraryStatus.textContent = 'Previewing ' + entry.instrument.name + ' · ' + label + '.';
      } catch (error) {
        if (request === libraryPreviewRequest) {
          libraryStatus.textContent = error instanceof Error ? error.message : 'Could not preview sample.';
        }
      }
    };
    const refreshInstrumentLibrary = async () => {
      try {
        libraryEntries = await instrumentLibrary.list(libraryFamily.value as Parameters<typeof instrumentLibrary.list>[0] || undefined);
        const collectionNames = [...new Set(libraryEntries.flatMap(entry => entry.collections ?? []))].sort((a, b) => a.localeCompare(b));
        const previousCollection = libraryCollection.value;
        libraryCollection.replaceChildren(new Option('All collections', ''));
        for (const name of collectionNames) libraryCollection.add(new Option(name, name));
        if (collectionNames.includes(previousCollection)) libraryCollection.value = previousCollection;
        const selectedCollection = libraryCollection.value;
        const query = librarySearch.value.trim().toLocaleLowerCase();
        const sorted = [...libraryEntries].sort((a, b) => {
          if (librarySort.value === 'newest') return b.savedAt.localeCompare(a.savedAt) || a.instrument.name.localeCompare(b.instrument.name);
          if (librarySort.value === 'updated') return b.updatedAt.localeCompare(a.updatedAt) || a.instrument.name.localeCompare(b.instrument.name);
          if (librarySort.value === 'family') return a.instrument.family.localeCompare(b.instrument.family) || a.instrument.name.localeCompare(b.instrument.name);
          return a.instrument.name.localeCompare(b.instrument.name);
        });
        const filtered = sorted.filter(entry =>
          (!selectedCollection || (entry.collections ?? []).includes(selectedCollection)) &&
          (!query ||
            entry.instrument.name.toLocaleLowerCase().includes(query) ||
            entry.instrument.prompt.toLocaleLowerCase().includes(query) ||
            entry.tags.some(tag => tag.toLocaleLowerCase().includes(query)) ||
            (entry.collections ?? []).some(name => name.toLocaleLowerCase().includes(query))));
        libraryList.replaceChildren();
        for (const entry of filtered) {
          const card = document.createElement('article');
          card.className = 'instrument-library-card';
          card.setAttribute('role', 'listitem');
          const info = document.createElement('div');
          info.className = 'instrument-library-info';
          const title = document.createElement('strong'); title.textContent = entry.instrument.name;
          const detail = document.createElement('small');
          detail.textContent = entry.instrument.family + ' · ' + entry.instrument.zones.length + ' samples · ' + entry.tags.join(', ');
          const prompt = document.createElement('p'); prompt.className = 'instrument-library-prompt'; prompt.textContent = entry.instrument.prompt;
          info.append(title, detail, prompt);
          if (entry.collections?.length) {
            const collectionLine = document.createElement('small'); collectionLine.className = 'instrument-library-collection-label';
            collectionLine.textContent = 'Collections: ' + entry.collections.join(' · '); info.append(collectionLine);
          }
          const sampleDetails = document.createElement('details'); sampleDetails.className = 'instrument-library-details';
          const sampleSummary = document.createElement('summary');
          const coverage = entry.template ? calculateInstrumentSampleCoverage(entry.template, entry.instrument) : undefined;
          const missingAssetZones = await findMissingInstrumentAssets(entry.instrument, sampleAssets);
          const missingAssetIds = new Set(missingAssetZones.map(zone => zone.id));
          sampleSummary.textContent = 'Instrument details · ' + entry.instrument.noteMin + '–' + entry.instrument.noteMax + ' MIDI · ' + entry.instrument.velocityLayers + ' velocity layer(s)' +
            (coverage ? ' · ' + coverage.coveredTargets + '/' + coverage.totalTargets + ' targets (' + coverage.coveragePercent + '%)' : ' · legacy template unavailable') +
            (missingAssetZones.length ? ' · ' + missingAssetZones.length + ' missing audio file(s)' : '');
          const sampleList = document.createElement('div'); sampleList.className = 'instrument-library-samples';
          for (const [index, zone] of entry.instrument.zones.entries()) {
            const sampleRow = document.createElement('div'); sampleRow.className = 'instrument-library-sample';
            const sampleLabel = document.createElement('span');
            const assetMissing = missingAssetIds.has(zone.id);
            sampleLabel.textContent = 'Sample ' + (index + 1) + ' · MIDI ' + zone.rootNote + ' · ' + zone.articulation + ' · notes ' + zone.lowNote + '–' + zone.highNote + ' · velocity ' + zone.lowVelocity + '–' + zone.highVelocity +
              (assetMissing ? ' · AUDIO FILE MISSING' : '');
            const audition = document.createElement('button'); audition.type = 'button'; audition.className = 'transport-button'; audition.textContent = '▶';
            audition.disabled = assetMissing;
            audition.title = assetMissing ? 'The stored audio asset is missing; regenerate this sample to repair it.' : 'Audition this sample.';
            audition.setAttribute('aria-label', 'Audition sample ' + (index + 1));
            audition.addEventListener('click', () => { void playLibrarySample(entry, zone, 'sample ' + (index + 1)); });
            const editMapping = document.createElement('button'); editMapping.type = 'button'; editMapping.className = 'transport-button'; editMapping.textContent = 'Edit mapping';
            editMapping.setAttribute('aria-label', 'Edit sample mapping ' + (index + 1));
            editMapping.addEventListener('click', () => {
              const existingEditor = sampleList.querySelector<HTMLElement>('[data-zone-editor="' + index + '"]');
              if (existingEditor) { existingEditor.remove(); editMapping.textContent = 'Edit mapping'; return; }
              sampleList.querySelectorAll('[data-zone-editor]').forEach(editor => editor.remove());
              const editor = document.createElement('div'); editor.className = 'instrument-zone-editor'; editor.dataset.zoneEditor = String(index);
              const fields = [
                { key: 'rootNote', label: 'Root MIDI', value: zone.rootNote, min: 0, max: 127 },
                { key: 'lowNote', label: 'Lowest MIDI', value: zone.lowNote, min: entry.instrument.noteMin, max: 127 },
                { key: 'highNote', label: 'Highest MIDI', value: zone.highNote, min: 0, max: entry.instrument.noteMax },
                { key: 'lowVelocity', label: 'Min velocity', value: zone.lowVelocity, min: 1, max: 127 },
                { key: 'highVelocity', label: 'Max velocity', value: zone.highVelocity, min: 1, max: 127 },
              ] as const;
              const inputs = new Map<string, HTMLInputElement>();
              for (const field of fields) {
                const label = document.createElement('label'); label.textContent = field.label;
                const input = document.createElement('input'); input.type = 'number'; input.step = '1';
                input.min = String(field.min); input.max = String(field.max); input.value = String(field.value);
                input.setAttribute('aria-label', field.label); inputs.set(field.key, input); label.append(input); editor.append(label);
              }
              const saveMapping = document.createElement('button'); saveMapping.type = 'button'; saveMapping.className = 'transport-button'; saveMapping.textContent = 'Save mapping';
              saveMapping.addEventListener('click', () => { void (async () => {
                const values = Object.fromEntries([...inputs].map(([key, input]) => [key, Number(input.value)]));
                const { rootNote, lowNote, highNote, lowVelocity, highVelocity } = values;
                if (Object.values(values).some(value => !Number.isInteger(value)) ||
                    lowNote < entry.instrument.noteMin || highNote > entry.instrument.noteMax ||
                    lowNote > rootNote || rootNote > highNote || lowVelocity < 1 ||
                    highVelocity > 127 || lowVelocity > highVelocity) {
                  libraryStatus.textContent = 'Invalid mapping: root note must be inside the note range, and velocity bounds must be ordered from 1 to 127.';
                  return;
                }
                saveMapping.disabled = true;
                try {
                  const zones = entry.instrument.zones.map((item, itemIndex) => itemIndex === index
                    ? { ...item, rootNote, lowNote, highNote, lowVelocity, highVelocity }
                    : item);
                  await instrumentLibrary.save({ ...entry.instrument, zones }, entry.tags, entry.collections ?? []);
                  await refreshInstrumentLibrary();
                  libraryStatus.textContent = 'Updated sample mapping for ' + entry.instrument.name + '.';
                } catch (error) {
                  libraryStatus.textContent = error instanceof Error ? error.message : 'Could not update sample mapping.';
                  saveMapping.disabled = false;
                }
              })(); });
              editor.append(saveMapping); sampleList.append(editor); editMapping.textContent = 'Close editor';
            });
            const regenerate = document.createElement('button'); regenerate.type = 'button'; regenerate.className = 'transport-button'; regenerate.textContent = assetMissing ? '↻ Repair' : '↻ Regenerate';
            regenerate.setAttribute('aria-label', (assetMissing ? 'Repair' : 'Regenerate') + ' sample ' + (index + 1));
            const target = entry.template?.targets.find(item => item.id === zone.id);
            regenerate.disabled = !target || !aiServiceUrlInput?.value.trim() || Boolean(generationAbortController) || recorder.isRecording || anyTransportPlaying();
            regenerate.title = !target ? 'This instrument has no saved regeneration target for this sample.' :
              !aiServiceUrlInput?.value.trim() ? 'Set the AI audio service URL in the AI Sampler panel first.' :
              assetMissing ? 'Restore the missing audio file by regenerating this sample; other sample mappings are preserved.' :
                'Generate a replacement for this sample only; all other mappings and the previous asset are preserved.';
            regenerate.addEventListener('click', () => { void (async () => {
              if (!target || !aiServiceUrlInput?.value.trim()) return;
              if (recorder.isRecording || anyTransportPlaying() || generationAbortController) {
                libraryStatus.textContent = 'Stop recording, playback or other generation first.';
                return;
              }
              const controller = new AbortController();
              generationAbortController = controller;
              regenerate.disabled = true;
              libraryStatus.textContent = 'Regenerating ' + entry.instrument.name + ' · ' + target.id + '…';
              try {
                const result = await regenerateInstrumentSample(
                  new HttpAudioGenerationProvider(aiServiceUrlInput?.value.trim() ?? ''),
                  sampleAssets, instrumentLibrary, entry.instrument.id, target.id,
                  { signal: controller.signal },
                );
                libraryStatus.textContent = 'Regenerated ' + result.asset.name + '. Other samples and the previous asset were preserved.';
                await refreshInstrumentLibrary();
              } catch (error) {
                libraryStatus.textContent = error instanceof Error ? error.message : 'Could not regenerate sample.';
              } finally {
                generationAbortController = undefined;
                updateProjectUi();
                await refreshInstrumentLibrary();
              }
            })(); });
            sampleRow.append(sampleLabel, audition, editMapping, regenerate); sampleList.append(sampleRow);
          }
          if (coverage?.missingTargets.length) {
            for (const missing of coverage.missingTargets) {
              const missingRow = document.createElement('div'); missingRow.className = 'instrument-library-sample is-missing';
              const missingLabel = document.createElement('span');
              missingLabel.textContent = 'Missing sample · MIDI ' + missing.rootNote + ' · ' + missing.articulation + ' · velocity ' + missing.lowVelocity + '–' + missing.highVelocity;
              const fill = document.createElement('button'); fill.type = 'button'; fill.className = 'transport-button'; fill.textContent = '＋ Generate';
              fill.disabled = !aiServiceUrlInput?.value.trim() || Boolean(generationAbortController) || recorder.isRecording || anyTransportPlaying();
              fill.title = !aiServiceUrlInput?.value.trim() ? 'Set the AI audio service URL in the AI Sampler panel first.' : 'Generate this missing sample target without rebuilding the instrument.';
              fill.addEventListener('click', () => { void (async () => {
                if (!entry.template || !aiServiceUrlInput?.value.trim()) return;
                if (recorder.isRecording || anyTransportPlaying() || generationAbortController) { libraryStatus.textContent = 'Stop recording, playback or other generation first.'; return; }
                const controller = new AbortController(); generationAbortController = controller; fill.disabled = true;
                libraryStatus.textContent = 'Generating missing sample · ' + missing.id + '…';
                try {
                  const result = await regenerateInstrumentSample(new HttpAudioGenerationProvider(aiServiceUrlInput?.value.trim() ?? ''), sampleAssets, instrumentLibrary, entry.instrument.id, missing.id, { signal: controller.signal });
                  libraryStatus.textContent = 'Added missing sample: ' + result.asset.name + '.';
                } catch (error) { libraryStatus.textContent = error instanceof Error ? error.message : 'Could not generate missing sample.'; }
                finally { generationAbortController = undefined; updateProjectUi(); await refreshInstrumentLibrary(); }
              })(); });
              missingRow.append(missingLabel, fill); sampleList.append(missingRow);
            }
          }
          sampleDetails.append(sampleSummary, sampleList); info.append(sampleDetails);
          const actions = document.createElement('div'); actions.className = 'instrument-library-actions';
          const preview = document.createElement('button'); preview.type = 'button'; preview.className = 'transport-button'; preview.textContent = '▶ Preview';
          preview.addEventListener('click', () => { void playLibrarySample(entry, entry.instrument.zones[0], 'first mapped sample'); });
          const rename = document.createElement('button'); rename.type = 'button'; rename.className = 'transport-button'; rename.textContent = 'Rename';
          rename.addEventListener('click', () => {
            const name = window.prompt('New instrument name', entry.instrument.name);
            if (name === null) return;
            void instrumentLibrary.rename(entry.instrument.id, name).then(() => refreshInstrumentLibrary())
              .catch(error => { libraryStatus.textContent = error instanceof Error ? error.message : 'Could not rename instrument.'; });
          });
          const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'transport-button danger-button'; remove.textContent = 'Delete';
          remove.addEventListener('click', () => {
            if (!window.confirm('Delete "' + entry.instrument.name + '" from the instrument library? Its audio samples will be kept.')) return;
            void instrumentLibrary.delete(entry.instrument.id).then(() => refreshInstrumentLibrary())
              .catch(error => { libraryStatus.textContent = error instanceof Error ? error.message : 'Could not delete instrument.'; });
          });
          const assign = document.createElement('button'); assign.type = 'button'; assign.className = 'transport-button'; assign.textContent = '＋ Assign to track';
          const selected = activeTrack();
          const compatible = Boolean(selected && (
            (entry.instrument.family === 'keyboard' && selected.instrumentType === 'piano') ||
            (entry.instrument.family === 'drum-pad' && selected.instrumentType === 'drums') ||
            entry.instrument.family === 'fretted'
          ));
          assign.disabled = !compatible || recorder.isRecording || anyTransportPlaying() || Boolean(generationAbortController);
          assign.title = !selected ? 'Add or select an instrument track first.' :
            entry.instrument.family === 'keyboard' && selected.instrumentType !== 'piano' ? 'Select a Piano track to assign this keyboard.' :
            entry.instrument.family === 'drum-pad' && selected.instrumentType !== 'drums' ? 'Select a Drum Kit track to assign this kit.' :
            'Assign this saved instrument to the currently selected track.';
          assign.addEventListener('click', () => { void (async () => {
            try {
              const target = activeTrack();
              if (!target) throw new Error('Select an instrument track first.');
              if (recorder.isRecording || anyTransportPlaying()) throw new Error('Stop playback and recording before changing an instrument.');
              const saved = await instrumentLibrary.load(entry.instrument.id);
              if (!saved) throw new Error('Saved instrument was not found.');
              if (saved.instrument.family === 'keyboard' && target.instrumentType !== 'piano') throw new Error('Keyboard instruments require a Piano track.');
              if (saved.instrument.family === 'drum-pad' && target.instrumentType !== 'drums') throw new Error('Drum kits require a Drum Kit track.');
              const mapping: Record<string, string> = {};
              for (const zone of saved.instrument.zones) mapping[String(zone.rootNote)] = zone.assetId;
              const patch = saved.instrument.family === 'keyboard' ? {
                keyboardSampleAssetIds: mapping,
                keyboardSampleZones: saved.instrument.zones.map(zone => ({
                  rootNote: zone.rootNote, lowNote: zone.lowNote, highNote: zone.highNote, assetId: zone.assetId,
                  lowVelocity: zone.lowVelocity, highVelocity: zone.highVelocity, loopStartSeconds: zone.loopStartSeconds, loopEndSeconds: zone.loopEndSeconds, articulation: zone.articulation === 'attack' ? 'attack' as const : 'sustain' as const, roundRobinGroup: zone.roundRobinGroup,
                })),
                instrumentEnvelope: saved.instrument.envelope,
              } : saved.instrument.family === 'drum-pad' ? { drumKitAssetIds: mapping, drumKitSampleZones: saved.instrument.zones.map(zone => ({ pitch: zone.rootNote, assetId: zone.assetId, lowVelocity: zone.lowVelocity, highVelocity: zone.highVelocity, roundRobinGroup: zone.roundRobinGroup })) } : { frettedSampleAssetIds: mapping, frettedSampleZones: saved.instrument.zones.map(zone => ({ rootNote: zone.rootNote, lowNote: zone.lowNote, highNote: zone.highNote, assetId: zone.assetId, lowVelocity: zone.lowVelocity, highVelocity: zone.highVelocity, roundRobinGroup: zone.roundRobinGroup })), instrumentEnvelope: saved.instrument.envelope };
              const beforeEdit = project;
              project = updateProjectTrack(project, target.id, patch);
              projectHistory.commit(beforeEdit, project);
              const updatedTrack = project.tracks.find(track => track.id === target.id);
              if (!updatedTrack) throw new Error('Selected track could not be found.');
              const resources = ensureTrackRuntime(updatedTrack, false); resources.instrument.setInstrumentEnvelope(saved.instrument.envelope);
              if (audioReady) {
                const mapped = await Promise.all(saved.instrument.zones.map(async zone => {
                  const asset = await sampleAssets.load(zone.assetId);
                  if (!asset) throw new Error('Missing saved sample: ' + zone.assetId);
                  return saved.instrument.family === 'drum-pad'
                    ? { pitch: zone.rootNote, data: asset.data }
                    : { rootNote: zone.rootNote, lowNote: zone.lowNote, highNote: zone.highNote, lowVelocity: zone.lowVelocity, highVelocity: zone.highVelocity, loopStartSeconds: zone.loopStartSeconds, loopEndSeconds: zone.loopEndSeconds, articulation: zone.articulation, roundRobinGroup: zone.roundRobinGroup, data: asset.data };
                }));
                if (saved.instrument.family === 'keyboard') await resources.instrument.loadKeyboardSamples(mapped as Array<{rootNote:number;lowVelocity:number;highVelocity:number;data:ArrayBuffer}>);
                else if (saved.instrument.family === 'drum-pad') await resources.instrument.loadDrumKitSamples(mapped as Array<{pitch:number;data:ArrayBuffer}>);
                else await resources.instrument.loadFrettedSamples(mapped as Array<{rootNote:number;lowVelocity:number;highVelocity:number;roundRobinGroup?:string;data:ArrayBuffer}>);
              }
              await persistProject();
              libraryStatus.textContent = 'Assigned ' + saved.instrument.name + ' to ' + updatedTrack.name + '.';
              updateProjectUi();
              await refreshInstrumentLibrary();
            } catch (error) {
              libraryStatus.textContent = error instanceof Error ? error.message : 'Could not assign saved instrument.';
            }
          })(); });
          const editTags = document.createElement('button'); editTags.type = 'button'; editTags.className = 'transport-button'; editTags.textContent = 'Edit tags';
          editTags.addEventListener('click', () => {
            const value = window.prompt('Comma-separated tags', entry.tags.join(', '));
            if (value === null) return;
            void instrumentLibrary.save(entry.instrument, value.split(',')).then(() => refreshInstrumentLibrary())
              .catch(error => { libraryStatus.textContent = error instanceof Error ? error.message : 'Could not update tags.'; });
          });
          const editCollections = document.createElement('button'); editCollections.type = 'button'; editCollections.className = 'transport-button'; editCollections.textContent = 'Collections';
          editCollections.addEventListener('click', () => {
            const value = window.prompt('Comma-separated collection names (e.g. Ambient, Cinematic, Favorites)', (entry.collections ?? []).join(', '));
            if (value === null) return;
            void instrumentLibrary.save(entry.instrument, entry.tags, value.split(',')).then(() => refreshInstrumentLibrary())
              .catch(error => { libraryStatus.textContent = error instanceof Error ? error.message : 'Could not update collections.'; });
          });
          const editEnvelope = document.createElement('button'); editEnvelope.type = 'button'; editEnvelope.className = 'transport-button'; editEnvelope.textContent = 'ADSR envelope';
          editEnvelope.title = 'Set attack, decay, sustain and release for this instrument.';
          editEnvelope.addEventListener('click', () => {
            const current = entry.instrument.envelope ?? { attackSeconds: 0.01, decaySeconds: 0.18, sustainLevel: 0.78, releaseSeconds: 0.22 };
            const value = window.prompt('Enter attack, decay, sustain (0–1), release in seconds, separated by commas:', [current.attackSeconds, current.decaySeconds, current.sustainLevel, current.releaseSeconds].join(', '));
            if (value === null) return;
            const values = value.split(',').map(part => Number(part.trim()));
            if (values.length !== 4 || values.some(number => !Number.isFinite(number))) { libraryStatus.textContent = 'Enter exactly four numeric ADSR values.'; return; }
            const [attackSeconds, decaySeconds, sustainLevel, releaseSeconds] = values;
            void instrumentLibrary.save({ ...entry.instrument, envelope: { attackSeconds: attackSeconds!, decaySeconds: decaySeconds!, sustainLevel: sustainLevel!, releaseSeconds: releaseSeconds! } }, entry.tags, entry.collections ?? [])
              .then(() => { libraryStatus.textContent = 'Updated ADSR envelope for ' + entry.instrument.name + '.'; return refreshInstrumentLibrary(); })
              .catch(error => { libraryStatus.textContent = error instanceof Error ? error.message : 'Could not update ADSR envelope.'; });
          });
          const duplicate = document.createElement('button'); duplicate.type = 'button'; duplicate.className = 'transport-button'; duplicate.textContent = 'Duplicate';
          duplicate.addEventListener('click', () => { void (async () => {
            try {
              const copy = { ...entry.instrument, id: crypto.randomUUID(), name: entry.instrument.name + ' Copy', createdAt: new Date().toISOString() };
              await instrumentLibrary.save(copy, entry.tags, entry.collections ?? []);
              libraryStatus.textContent = 'Created a reusable copy of ' + entry.instrument.name + '.';
              await refreshInstrumentLibrary();
            } catch (error) { libraryStatus.textContent = error instanceof Error ? error.message : 'Could not duplicate instrument.'; }
          })(); });
          const exportArchive = document.createElement('button'); exportArchive.type = 'button'; exportArchive.className = 'transport-button'; exportArchive.textContent = '↓ Export';
          exportArchive.title = 'Download this instrument with all of its referenced audio samples.';
          exportArchive.addEventListener('click', () => { void exportSavedInstrument(entry); });
          actions.append(assign, preview, exportArchive, editTags, editCollections, editEnvelope, duplicate, rename, remove); card.append(info, actions); libraryList.append(card);
        }
        libraryStatus.textContent = filtered.length + ' saved instrument' + (filtered.length === 1 ? '' : 's') + (query ? ' matching your search.' : '.');
      } catch (error) { libraryStatus.textContent = error instanceof Error ? error.message : 'Could not load instrument library.'; }
    };
    librarySearch.addEventListener('input', () => { void refreshInstrumentLibrary(); });
    libraryFamily.addEventListener('change', () => { void refreshInstrumentLibrary(); });
    libraryCollection.addEventListener('change', () => { void refreshInstrumentLibrary(); });
    librarySort.addEventListener('change', () => { void refreshInstrumentLibrary(); });
    libraryManager.querySelector<HTMLButtonElement>('.instrument-library-manage-collections')!.addEventListener('click', () => {
      void (async () => {
        try {
          const allEntries = await instrumentLibrary.list();
          const names = [...new Set(allEntries.flatMap(entry => entry.collections ?? []))].sort((a, b) => a.localeCompare(b));
          if (!names.length) {
            libraryStatus.textContent = 'No collections yet. Use the Collections button on an instrument to add one.';
            return;
          }
          const action = window.prompt('Manage collections: enter R to rename or D to delete.\n\n' + names.map(name => '• ' + name).join('\n'), 'R');
          if (action === null) return;
          const normalizedAction = action.trim().toLocaleLowerCase();
          if (normalizedAction !== 'r' && normalizedAction !== 'd') {
            libraryStatus.textContent = 'Choose R to rename or D to delete a collection.';
            return;
          }
          const selected = window.prompt('Enter the exact collection name:\n\n' + names.join('\n'));
          if (selected === null) return;
          const oldName = names.find(name => name.toLocaleLowerCase() === selected.trim().toLocaleLowerCase());
          if (!oldName) {
            libraryStatus.textContent = 'Collection not found.';
            return;
          }
          const members = allEntries.filter(entry => (entry.collections ?? []).includes(oldName));
          if (normalizedAction === 'r') {
            const nextName = window.prompt('Rename "' + oldName + '" to:', oldName);
            if (nextName === null) return;
            const cleanName = nextName.trim();
            if (!cleanName || cleanName.length > 60) throw new Error('Collection names must contain 1–60 characters.');
            if (names.some(name => name.toLocaleLowerCase() === cleanName.toLocaleLowerCase() && name !== oldName)) {
              throw new Error('A collection with that name already exists.');
            }
            await Promise.all(members.map(entry => instrumentLibrary.save(
              entry.instrument, entry.tags,
              (entry.collections ?? []).map(name => name === oldName ? cleanName : name),
            )));
            libraryStatus.textContent = 'Renamed collection "' + oldName + '" to "' + cleanName + '".';
          } else {
            if (!window.confirm('Remove collection "' + oldName + '" from ' + members.length + ' instrument(s)? The instruments and their samples will be kept.')) return;
            await Promise.all(members.map(entry => instrumentLibrary.save(
              entry.instrument, entry.tags,
              (entry.collections ?? []).filter(name => name !== oldName),
            )));
            libraryStatus.textContent = 'Deleted collection "' + oldName + '". Instruments and samples were kept.';
          }
          await refreshInstrumentLibrary();
        } catch (error) {
          libraryStatus.textContent = error instanceof Error ? error.message : 'Could not manage collections.';
        }
      })();
    });
    libraryManager.querySelector('.instrument-library-refresh')!.addEventListener('click', () => { void refreshInstrumentLibrary(); });
    void refreshInstrumentLibrary();
    take<HTMLElement>('#sampler-editor', instrumentPane);
    take<HTMLElement>('.track-mixer-controls', mixerPane);
    take<HTMLElement>('.track-effects-panel', mixerPane);
    const masterOutputControls = document.createElement('section');
    masterOutputControls.className = 'master-output-controls';
    masterOutputControls.innerHTML = '<div class="section-heading"><div><p class="eyebrow">PROJECT OUTPUT</p><h3>Master</h3></div><span class="module-chip">SAFETY LIMITER</span></div><label for="master-volume"><span>MASTER LEVEL</span><input id="master-volume" type="range" min="0" max="1" step="0.01" value="0.8"></label><div class="master-meter-row"><label for="master-peak-meter">OUTPUT PEAK</label><meter id="master-peak-meter" min="0" max="1" low="0.5" high="0.85" optimum="0.65" value="0"></meter><output id="master-peak-label">−∞ dBFS</output><output id="master-limiter-label">Limiter idle</output></div><p class="controller-status">A safety limiter catches short output spikes. Keep the master meter below full scale; the limiter is not a substitute for sensible track levels.</p>';
    mixerPane.append(masterOutputControls);
    controllersPane.append(controllerPanel);
    const controllerStudio = document.createElement('section');
    controllerStudio.className = 'controller-studio';
    controllerStudio.innerHTML = `
      <div class="section-heading"><div><p class="eyebrow">UNIVERSAL CONTROLLER DESIGNER</p><h3>Build a control surface</h3></div><span class="module-chip">REUSABLE PRESETS</span></div>
      <div class="controller-designer-toolbar"><input id="controller-preset-name" aria-label="Controller preset name" value="My Controller" maxlength="60"><button id="controller-new-preset" class="transport-button" type="button">＋ New preset</button><select id="controller-preset-select" aria-label="Controller preset"></select><button id="controller-add-instance" class="transport-button" type="button">＋ Add to studio</button></div>
      <div class="controller-component-tools"><button type="button" data-add-component="knob">＋ Knob</button><button type="button" data-add-component="slider">＋ Slider</button><button type="button" data-add-component="button">＋ Button</button><button type="button" data-add-component="toggle">＋ Toggle</button><button type="button" data-add-component="xy-pad">＋ XY pad</button><button type="button" data-add-component="keyboard">＋ Keyboard</button><button type="button" data-add-component="drum-pad">＋ Drum pad</button><button type="button" data-add-component="guitar-fret">＋ Guitar fret</button><button type="button" data-add-component="turntable">＋ Turntable</button></div>
      <div id="controller-board" class="controller-board" aria-label="Controller layout"></div><p id="controller-status" class="controller-status" role="status">Create a preset, add controls, then assign each control to a track parameter.</p>
      <div class="section-heading"><div><p class="eyebrow">GUITAR HERO INSTRUMENT</p><h3>Virtual chord guitar</h3></div><span class="module-chip">LEFT HAND · CHORDS / RIGHT HAND · STRUM</span></div>
      <div id="guitar-chords" class="guitar-chords"></div><div class="guitar-neck-wrap"><div class="guitar-neck-heading"><span>STRING / FRETBOARD VIEW</span><span id="guitar-neck-chord">OPEN TUNING</span></div><div id="guitar-neck" class="guitar-neck" aria-label="Six-string guitar chord fingering"></div><p class="guitar-neck-help">The highlighted fret shows the selected chord tone on each string. Tap a string marker to pluck it; muted strings are marked ×.</p></div><div id="guitar-strum" class="guitar-strum" role="button" tabindex="0" aria-label="Swipe here to strum guitar">Swipe across the strings to strum</div><p id="guitar-status" class="controller-status">Choose a chord, then swipe down or up across the strings. Six chord slots include an open/no-fret chord.</p>
      <div class="section-heading"><div><p class="eyebrow">TURNTABLE DECK</p><h3>Scratch and manipulate a sample</h3></div><span class="module-chip">PITCH · SPEED · SCRATCH</span></div>
      <div class="turntable-controls"><select id="turntable-asset" aria-label="Turntable audio asset"><option value="">Choose a local audio asset…</option></select><button id="turntable-load" class="transport-button" type="button">Load deck</button><button id="turntable-play" class="transport-button" type="button" disabled>▶ Play</button><button id="turntable-stop" class="transport-button" type="button" disabled>■ Stop</button><button id="turntable-record" class="transport-button" type="button" disabled>● Record take</button><button id="turntable-finish-recording" class="transport-button" type="button" disabled>Finish take</button><label>Speed <input id="turntable-speed" type="range" min="-2" max="2" step="0.01" value="1"></label><output id="turntable-speed-value">1.00×</output></div>
      <div id="turntable-platter" class="turntable-platter" role="slider" tabindex="0" aria-label="Scratch platter"><span>VINYL</span><small>Drag horizontally to scratch</small></div>
      <div class="section-heading"><div><p class="eyebrow">SPATIAL STUDIO EDITOR</p><h3>Arrange your VR room</h3></div><span class="module-chip">POSITION · ROTATION · SCALE</span></div>
      <div class="studio-editor-toolbar"><select id="studio-object-select" aria-label="Studio object"></select><label>X <input id="studio-x" type="number" step="0.1" value="0"></label><label>Y <input id="studio-y" type="number" step="0.1" value="0"></label><label>Z <input id="studio-z" type="number" step="0.1" value="0"></label><label>Yaw <input id="studio-yaw" type="number" step="5" value="0"></label><label>Scale <input id="studio-scale" type="number" min="0.1" max="20" step="0.1" value="1"></label><button id="studio-save-placement" class="transport-button" type="button">Save placement</button></div>
      <div id="studio-room" class="studio-room" aria-label="Spatial studio layout editor"><div class="studio-room-floor"></div></div><p id="studio-status" class="controller-status">Drag objects around the room preview, then save their spatial transforms. These placements are stored in the project.</p>
    `;
    const controllerParts = Array.from(controllerStudio.children);
    const makeControllerSection = (className: string, parts: Element[]): HTMLElement => {
      const section = document.createElement('section');
      section.className = className;
      section.append(...parts);
      return section;
    };
    const controllerDesigner = makeControllerSection('controller-studio controller-studio-section', controllerParts.slice(0, 5));
    const guitarSurface = makeControllerSection('controller-studio controller-studio-section guitar-performance-panel', controllerParts.slice(5, 10));
    const turntablePanel = makeControllerSection('controller-studio controller-studio-section', controllerParts.slice(10, 13));
    const spatialStudioPanel = makeControllerSection('controller-studio controller-studio-section', controllerParts.slice(13));
    const controllerRoutingHint = document.createElement('p');
    controllerRoutingHint.className = 'controller-routing-hint';
    controllerRoutingHint.textContent = 'Controllers are independent of instrument type. The Theremin and Guitar play into the currently selected track; switch tracks in the left-hand list to change their destination.';
    controllersPane.append(controllerPanel, controllerRoutingHint, controllerDesigner, turntablePanel, spatialStudioPanel);
    guitarPane.append(guitarSurface);
    take<HTMLElement>('.clip-library-row', editorPane);
    take<HTMLElement>('.transport-controls', editorPane);
    take<HTMLElement>('.timeline-wrap', editorPane);
    take<HTMLElement>('.timeline-legend', editorPane);
    take<HTMLElement>('.piano-roll-heading', editorPane);
    take<HTMLElement>('.piano-roll-toolbar', editorPane);
    take<HTMLElement>('.piano-roll-wrap', editorPane);
    take<HTMLElement>('#capture-status', editorPane);
    dock.append(dockTabs, dockContent);
    setDockTab('Instrument');

    const recordingGuide = document.createElement('div');
    recordingGuide.className = 'recording-guide';
    recordingGuide.innerHTML = '<span>RECORDING</span><b>1 Add a track</b><i>›</i><b>2 Select it</b><i>›</i><b>3 Arm it</b><i>›</i><b>4 Press Record</b><i>›</i><b>5 Perform</b><i>›</i><b>6 Press Stop</b>';

    workspace.append(trackSidebar, arrangementPanel, browserPanel);
    const footer = studioCard.querySelector<HTMLElement>('.workbench-footer');
    studioCard.replaceChildren(topbar, recordingGuide, workspace, dock);
    if (footer) studioCard.append(footer);

    const addDialog = document.createElement('dialog');
    addDialog.className = 'add-track-dialog';
    addDialog.innerHTML = [
      '<div class="add-track-dialog-heading"><div><h2>Add a track</h2><p>Choose the instrument this track will host.</p></div><button type="button" class="dialog-close" aria-label="Close">×</button></div>',
      '<div class="instrument-choice-grid">',
      '<button type="button" data-instrument="sampler"><strong>〰 Sampler</strong><span>Play any sound from your asset browser, or generate a new one.</span></button>',
      '<button type="button" data-instrument="synth"><strong>∿ Synth</strong><span>Oscillators, filter and envelope. Shape a sound from scratch.</span></button>',
      '<button type="button" data-instrument="piano"><strong>▤ Piano</strong><span>Keyboard instrument, ready for MIDI, desktop keys or VR hands.</span></button>',
      '<button type="button" data-instrument="drums"><strong>▦ Drum kit</strong><span>A pad grid for beats. Swap in AI-made hits.</span></button>',
      '</div><p class="dialog-footnote">The Theremin and VR hands are controllers. Route them to a track in Controllers.</p>',
    ].join('');
    studioCard.append(addDialog);
    addDialog.querySelector('.dialog-close')?.addEventListener('click', () => addDialog.close());
    addDialog.addEventListener('click', event => {
      if (event.target === addDialog) addDialog.close();
    });
    addDialog.querySelectorAll<HTMLButtonElement>('[data-instrument]').forEach(button => {
      button.addEventListener('click', () => {
        const select = root.querySelector<HTMLSelectElement>('#new-instrument-type');
        const addButton = root.querySelector<HTMLButtonElement>('#add-track');
        if (!select || !addButton) return;
        select.value = button.dataset.instrument ?? 'synth';
        addDialog.close();
        addButton.dataset.confirmed = 'true';
        addButton.click();
      });
    });
  }

  // The asset filter is part of the composed browser panel; querying it before root.innerHTML
  // and the panel composition ran returned null and tripped the startup guard with no selector.
  assetFilterSelect = root.querySelector<HTMLSelectElement>('#asset-filter');

  const get = <T extends HTMLElement>(selector: string): T | null =>
    root.querySelector<T>(selector);
  const enableButton = get<HTMLButtonElement>('#enable-audio');
  const enterVrButton = get<HTMLButtonElement>('#enter-vr');
  const playButton = get<HTMLButtonElement>('#play-theremin');
  const xInput = get<HTMLInputElement>('#theremin-x');
  const yInput = get<HTMLInputElement>('#theremin-y');
  const status = get<HTMLElement>('#audio-status');
  const statusDot = get<HTMLElement>('#audio-status-dot');
  const xValue = get<HTMLElement>('#x-value');
  const yValue = get<HTMLElement>('#y-value');
  const pitchValue = get<HTMLElement>('#pitch-value');
  const projectNameInput = get<HTMLInputElement>('#project-name');
  const savedProjectsSelect = get<HTMLSelectElement>('#saved-projects');
  const openProjectButton = get<HTMLButtonElement>('#project-open');
  const newProjectButton = get<HTMLButtonElement>('#project-new');
  const projectSaveButton = get<HTMLButtonElement>('#project-save');
  const projectStatus = get<HTMLElement>('#project-status');
  const trackName = get<HTMLElement>('#active-track-name');
  const trackSelect = get<HTMLSelectElement>('#track-select');
  const trackList = get<HTMLElement>('#track-list');
  const deleteTrackButton = get<HTMLButtonElement>('#delete-track');
  const newInstrumentTypeSelect = get<HTMLSelectElement>('#new-instrument-type');
  const sampleImportRow = get<HTMLElement>('#sample-import-row');
  const sampleFileInput = get<HTMLInputElement>('#sample-file');
  const sampleStatus = get<HTMLElement>('#sample-status');
  const samplerEditor = get<HTMLElement>('#sampler-editor');
  const sampleDurationLabel = get<HTMLElement>('#sample-duration');
  const sampleAuditionButton = get<HTMLButtonElement>('#sample-audition');
  const sampleAuditionStopButton = get<HTMLButtonElement>('#sample-audition-stop');
  const samplerPlaybackMode = get<HTMLSelectElement>('#sampler-playback-mode');
  const samplerStartInput = get<HTMLInputElement>('#sampler-start');
  const samplerEndInput = get<HTMLInputElement>('#sampler-end');
  const samplerLoopInput = get<HTMLInputElement>('#sampler-loop');
  const samplerLoopStartInput = get<HTMLInputElement>('#sampler-loop-start');
  const samplerLoopEndInput = get<HTMLInputElement>('#sampler-loop-end');
  const samplerRootNoteInput = get<HTMLInputElement>('#sampler-root-note')!;
  const samplerBatchFilesInput = get<HTMLInputElement>('#sampler-batch-files')!;
  const samplerBatchImportButton = get<HTMLButtonElement>('#sampler-batch-import')!;
  const samplerBatchPreview = get<HTMLElement>('#sampler-batch-preview')!;
  const samplerBatchConfirmButton = get<HTMLButtonElement>('#sampler-batch-confirm')!;
  const samplerBatchCancelButton = get<HTMLButtonElement>('#sampler-batch-cancel')!;
  const samplerLibraryBatchSelect = get<HTMLSelectElement>('#sampler-library-batch')!;
  const samplerLibraryBatchPrepare = get<HTMLButtonElement>('#sampler-library-batch-prepare')!;
  let pendingSamplerBatch: { trackId: string; zones: NonNullable<ProjectTrack['samplerSampleZones']>; names: string[] } | undefined;
  const samplerZoneRootInput = get<HTMLInputElement>('#sampler-zone-root')!;
  const samplerZoneLowInput = get<HTMLInputElement>('#sampler-zone-low')!;
  const samplerZoneHighInput = get<HTMLInputElement>('#sampler-zone-high')!;
  const samplerZoneLowVelocityInput = get<HTMLInputElement>('#sampler-zone-low-velocity')!;
  const samplerZoneHighVelocityInput = get<HTMLInputElement>('#sampler-zone-high-velocity')!;
  const samplerZoneSummary = get<HTMLElement>('#sampler-zone-summary')!;
  const samplerZoneMap = get<HTMLElement>('#sampler-zone-map')!;
  const samplerZoneSelect = get<HTMLSelectElement>('#sampler-zone-select')!;
  const samplerEditRoot = get<HTMLInputElement>('#sampler-edit-root')!;
  const samplerEditLow = get<HTMLInputElement>('#sampler-edit-low')!;
  const samplerEditHigh = get<HTMLInputElement>('#sampler-edit-high')!;
  const samplerEditLowVelocity = get<HTMLInputElement>('#sampler-edit-low-velocity')!;
  const samplerEditHighVelocity = get<HTMLInputElement>('#sampler-edit-high-velocity')!;
  const samplerEditRoundRobin = get<HTMLInputElement>('#sampler-edit-round-robin')!;
  const samplerEditLoop = get<HTMLInputElement>('#sampler-edit-loop')!;
  const samplerEditLoopStart = get<HTMLInputElement>('#sampler-edit-loop-start')!;
  const samplerEditLoopEnd = get<HTMLInputElement>('#sampler-edit-loop-end')!;
  const samplerZoneAssetSelect = get<HTMLSelectElement>('#sampler-zone-asset')!;
  const samplerZoneAssignAsset = get<HTMLButtonElement>('#sampler-zone-assign-asset')!;
  const samplerZoneAddAsset = get<HTMLButtonElement>('#sampler-zone-add-asset')!;
  const samplerZoneApply = get<HTMLButtonElement>('#sampler-zone-apply')!;
  const samplerZonePreview = get<HTMLButtonElement>('#sampler-zone-preview')!;
  const samplerAuditionVelocityInput = get<HTMLInputElement>('#sampler-audition-velocity')!;
  const samplerAuditionVelocityButton = get<HTMLButtonElement>('#sampler-audition-velocity-button')!;
  const samplerZoneDuplicate = get<HTMLButtonElement>('#sampler-zone-duplicate')!;
  const samplerZoneSplit = get<HTMLButtonElement>('#sampler-zone-split')!;
  const samplerZoneKeySplit = get<HTMLButtonElement>('#sampler-zone-key-split')!;
  const samplerZoneDelete = get<HTMLButtonElement>('#sampler-zone-delete')!;
  const samplerZoneEditStatus = get<HTMLElement>('#sampler-zone-edit-status')!;
  let selectedSamplerZoneIndex = 0;
  const samplerAttackInput = get<HTMLInputElement>('#sampler-attack');
  const samplerDecayInput = get<HTMLInputElement>('#sampler-decay');
  const samplerSustainInput = get<HTMLInputElement>('#sampler-sustain');
  const samplerReleaseInput = get<HTMLInputElement>('#sampler-release');
  const samplerStartTime = get<HTMLElement>('#sampler-start-time');
  const samplerEndTime = get<HTMLElement>('#sampler-end-time');
  const samplerLoopStartTime = get<HTMLElement>('#sampler-loop-start-time');
  const samplerLoopEndTime = get<HTMLElement>('#sampler-loop-end-time');
  const vocalGuideFileInput = get<HTMLInputElement>('#vocal-guide-file');
  const vocalGuideCanvas = get<HTMLCanvasElement>('#vocal-guide-waveform');
  const vocalGuideBpmInput = get<HTMLInputElement>('#vocal-guide-bpm');
  const vocalGuideAnalyzeButton = get<HTMLButtonElement>('#vocal-guide-analyze');
  const vocalGuidePreviewButton = get<HTMLButtonElement>('#vocal-guide-preview');
  const vocalGuideStopButton = get<HTMLButtonElement>('#vocal-guide-stop');
  const vocalGuideAddTrackButton = get<HTMLButtonElement>('#vocal-guide-add-track');
  const vocalGuideReadout = get<HTMLElement>('#vocal-guide-readout');
  const vocalBackingPromptInput = get<HTMLTextAreaElement>('#vocal-backing-prompt');
  const vocalBackingDurationInput = get<HTMLInputElement>('#vocal-backing-duration');
  const vocalBackingGenerateButton = get<HTMLButtonElement>('#vocal-backing-generate');
  const vocalStemVariation = get<HTMLSelectElement>('#vocal-stem-variation');
  const vocalStemSeparateButton = get<HTMLButtonElement>('#vocal-stem-separate');
  let vocalGuideFile: File | undefined;
  let latestVocalBackingFile: File | undefined;
  let vocalGuideData: ArrayBuffer | undefined;
  let vocalGuideAnalysis: VocalAnalysisResult | undefined;
  let vocalGuideBuffer: AudioBuffer | undefined;
  let vocalGuideSource: AudioBufferSourceNode | undefined;
  const aiServiceUrlInput = get<HTMLInputElement>('#ai-service-url');
  const aiSamplePromptInput = get<HTMLTextAreaElement>('#ai-sample-prompt');
  const aiSampleDurationInput = get<HTMLInputElement>('#ai-sample-duration');
  const aiGenerateButton = get<HTMLButtonElement>('#ai-generate-sample');
  const aiCancelButton = get<HTMLButtonElement>('#ai-cancel-generation');
  const aiGenerationStatus = get<HTMLElement>('#ai-generation-status');
  const assetRefreshButton = get<HTMLButtonElement>('#asset-refresh');
  const assetSearchInput = get<HTMLInputElement>('#asset-search');

  const assetBrowserList = get<HTMLElement>('#asset-browser-list');
  const samplerTransformPrompt = get<HTMLTextAreaElement>('#sampler-transform-prompt');
  const samplerTransformDuration = get<HTMLInputElement>('#sampler-transform-duration');
  const samplerTransformStrength = get<HTMLSelectElement>('#sampler-transform-strength');
  const samplerTransformButton = get<HTMLButtonElement>('#sampler-transform');
  const samplerTransformStatus = get<HTMLElement>('#sampler-transform-status');
  const instrumentEditor = get<HTMLElement>('#instrument-editor');
  const addTrackButton = get<HTMLButtonElement>('#add-track');
  const armTrackButton = get<HTMLButtonElement>('#arm-track');
  const muteTrackButton = get<HTMLButtonElement>('#mute-track');
  const soloTrackButton = get<HTMLButtonElement>('#solo-track');
  const trackVolumeInput = get<HTMLInputElement>('#track-volume');
  const trackPanInput = get<HTMLInputElement>('#track-pan');
  const trackEffectList = get<HTMLElement>('#track-effect-list');
  const addDelayEffectButton = get<HTMLButtonElement>('#add-delay-effect');
  const addReverbEffectButton = get<HTMLButtonElement>('#add-reverb-effect');
  const masterVolumeInput = get<HTMLInputElement>('#master-volume');
  const masterPeakMeter = get<HTMLMeterElement>('#master-peak-meter');
  const masterPeakLabel = get<HTMLOutputElement>('#master-peak-label');
  const masterLimiterLabel = get<HTMLOutputElement>('#master-limiter-label');
  const clipSelect = get<HTMLSelectElement>('#saved-clips');
  const recordStartButton = get<HTMLButtonElement>('#record-start');
  const recordStopButton = get<HTMLButtonElement>('#record-stop');
  const clipPlayButton = get<HTMLButtonElement>('#clip-play');
  const clipStopButton = get<HTMLButtonElement>('#clip-stop');
  const clipDuplicateButton = get<HTMLButtonElement>('#clip-duplicate');
  const clipDeleteButton = get<HTMLButtonElement>('#clip-delete');
  const clipSummary = get<HTMLElement>('#clip-summary');
  const pianoRollWrap = get<HTMLElement>('#piano-roll-wrap');
  const pianoRoll = get<HTMLCanvasElement>('#piano-roll');
  const pianoNoteLabel = get<HTMLElement>('#piano-note-label');
  const pianoVelocityInput = get<HTMLInputElement>('#piano-velocity');
  const pianoUndoButton = get<HTMLButtonElement>('#piano-undo');
  const pianoRedoButton = get<HTMLButtonElement>('#piano-redo');
  const pianoDeleteButton = get<HTMLButtonElement>('#piano-delete');
  const arrangementPlayButton = get<HTMLButtonElement>('#arrangement-play');
  const arrangementStopButton = get<HTMLButtonElement>('#arrangement-stop');
  const tempoInput = get<HTMLInputElement>('#tempo-bpm');
  const timeSignatureSelect = get<HTMLSelectElement>('#time-signature');
  const gridSnapSelect = get<HTMLSelectElement>('#grid-snap');
  const loopEnabledInput = get<HTMLInputElement>('#loop-enabled');
  const loopStartBarInput = get<HTMLInputElement>('#loop-start-bar');
  const loopEndBarInput = get<HTMLInputElement>('#loop-end-bar');
  const arrangementTimeline = get<HTMLCanvasElement>('#arrangement-timeline');
  const captureStatus = get<HTMLElement>('#capture-status');
  const timeline = get<HTMLCanvasElement>('#clip-timeline');

  if (
    !enableButton || !enterVrButton || !playButton || !xInput || !yInput ||
    !status || !statusDot || !xValue || !yValue || !pitchValue ||
    !projectNameInput || !savedProjectsSelect || !openProjectButton || !newProjectButton ||
    !projectSaveButton || !projectStatus || !trackName ||
    !trackSelect || !trackList || !deleteTrackButton || !newInstrumentTypeSelect || !sampleImportRow || !sampleFileInput ||
    !sampleStatus || !samplerEditor || !sampleDurationLabel || !sampleAuditionButton || !sampleAuditionStopButton ||
    !samplerPlaybackMode || !samplerStartInput || !samplerEndInput || !samplerLoopInput ||
    !samplerLoopStartInput || !samplerLoopEndInput || !samplerRootNoteInput || !samplerZoneRootInput || !samplerZoneLowInput || !samplerZoneHighInput || !samplerZoneLowVelocityInput || !samplerZoneHighVelocityInput || !samplerZoneSummary || !samplerAttackInput || !samplerDecayInput || !samplerSustainInput || !samplerReleaseInput ||
    !samplerStartTime || !samplerEndTime || !samplerLoopStartTime || !samplerLoopEndTime || !aiServiceUrlInput || !aiSamplePromptInput || !aiSampleDurationInput ||
    !aiGenerateButton || !aiCancelButton || !aiGenerationStatus ||
    !assetRefreshButton || !assetSearchInput || !assetFilterSelect || !assetBrowserList ||
    !samplerTransformPrompt || !samplerTransformDuration || !samplerTransformStrength ||
    !samplerTransformButton || !samplerTransformStatus ||
    !addTrackButton || !armTrackButton || !muteTrackButton ||
    !soloTrackButton || !trackVolumeInput || !trackPanInput || !trackEffectList || !addDelayEffectButton || !addReverbEffectButton || !masterVolumeInput || !masterPeakMeter || !masterPeakLabel || !masterLimiterLabel ||
    !clipSelect || !recordStartButton || !recordStopButton || !clipPlayButton ||
    !clipStopButton || !clipDuplicateButton || !clipDeleteButton || !clipSummary || !arrangementPlayButton ||
    !pianoRollWrap || !pianoRoll || !pianoNoteLabel || !pianoVelocityInput ||
    !pianoUndoButton || !pianoRedoButton || !pianoDeleteButton ||
    !arrangementStopButton || !tempoInput || !timeSignatureSelect || !gridSnapSelect ||
    !loopEnabledInput || !loopStartBarInput || !loopEndBarInput ||
    !arrangementTimeline || !captureStatus || !timeline
  ) {
    arrangementTransport.dispose();
    spatialAdapter.dispose();
    guitarSpatialAdapter.dispose();
    studioSpatialAdapter.dispose();
    controllerRuntime.dispose();
    turntable.dispose();
    unsubscribeController();
    const requiredControls = [
      '#enable-audio', '#enter-vr', '#play-theremin', '#theremin-x', '#theremin-y',
      '#audio-status', '#audio-status-dot', '#x-value', '#y-value', '#pitch-value',
      '#project-name', '#saved-projects', '#project-open', '#project-new', '#project-save', '#project-status',
      '#active-track-name', '#track-select', '#track-list', '#delete-track', '#new-instrument-type',
      '#sample-import-row', '#sample-file', '#sample-status', '#sampler-editor', '#sample-duration',
      '#sample-audition', '#sample-audition-stop', '#sampler-playback-mode', '#sampler-start', '#sampler-end',
      '#sampler-loop', '#sampler-loop-start', '#sampler-loop-end', '#sampler-root-note',
      '#sampler-zone-root', '#sampler-zone-low', '#sampler-zone-high', '#sampler-zone-low-velocity',
      '#sampler-zone-high-velocity', '#sampler-zone-summary', '#sampler-attack', '#sampler-decay',
      '#sampler-batch-files', '#sampler-batch-import', '#sampler-batch-preview', '#sampler-batch-confirm', '#sampler-batch-cancel', '#sampler-library-batch', '#sampler-library-batch-prepare',
      '#sampler-zone-map', '#sampler-zone-select',
      '#sampler-edit-root', '#sampler-edit-low', '#sampler-edit-high', '#sampler-edit-low-velocity', '#sampler-edit-high-velocity', '#sampler-edit-round-robin', '#sampler-edit-loop', '#sampler-edit-loop-start', '#sampler-edit-loop-end',
      '#sampler-zone-asset', '#sampler-zone-assign-asset', '#sampler-zone-add-asset', '#sampler-zone-preview', '#sampler-audition-velocity', '#sampler-audition-velocity-button', '#sampler-zone-apply', '#sampler-zone-duplicate', '#sampler-zone-split', '#sampler-zone-key-split', '#sampler-zone-delete', '#sampler-zone-edit-status',
      '#sampler-sustain', '#sampler-release',
      '#sampler-start-time', '#sampler-end-time', '#sampler-loop-start-time', '#sampler-loop-end-time',
      '#vocal-guide-file', '#vocal-guide-waveform', '#vocal-guide-bpm', '#vocal-guide-analyze', '#vocal-guide-preview', '#vocal-guide-stop', '#vocal-guide-add-track', '#vocal-guide-readout',
      '#vocal-backing-prompt', '#vocal-backing-duration', '#vocal-backing-generate',
      '#ai-service-url', '#ai-sample-prompt', '#ai-sample-duration', '#ai-generate-sample', '#ai-cancel-generation',
      '#ai-generation-status', '#asset-refresh', '#asset-search', '#asset-filter', '#asset-browser-list',
      '#sampler-transform-prompt', '#sampler-transform-duration', '#sampler-transform-strength',
      '#sampler-transform', '#sampler-transform-status', '#instrument-editor', '#add-track', '#arm-track',
      '#mute-track', '#solo-track', '#track-volume', '#track-pan', '#track-effect-list', '#add-delay-effect',
      '#add-reverb-effect', '#master-volume', '#master-peak-meter', '#master-peak-label', '#master-limiter-label',
      '#saved-clips', '#record-start', '#record-stop', '#clip-play', '#clip-stop', '#clip-duplicate',
      '#clip-delete', '#clip-summary', '#arrangement-play', '#piano-roll-wrap', '#piano-roll', '#piano-note-label',
      '#piano-velocity', '#piano-undo', '#piano-redo', '#piano-delete', '#arrangement-stop', '#tempo-bpm',
      '#time-signature', '#grid-snap', '#loop-enabled', '#loop-start-bar', '#loop-end-bar',
      '#arrangement-timeline', '#capture-status', '#clip-timeline',
    ];
    const missingControls = requiredControls.filter(selector => !get(selector));
    throw new Error('The workbench UI is missing required controls: ' + missingControls.join(', '));
  }

  const aiEndpointStorageKey = 'vibe-wizard.ai-service-url';
  try {
    aiServiceUrlInput.value = globalThis.localStorage?.getItem(aiEndpointStorageKey) ?? '/api';
  } catch {
    aiServiceUrlInput.value = '';
  }
  aiServiceUrlInput.addEventListener('change', () => {
    try { globalThis.localStorage?.setItem(aiEndpointStorageKey, aiServiceUrlInput.value.trim()); }
    catch { /* Endpoint can still be entered for this session. */ }
  });

  type ArrangementHitRegion = {
    readonly clipId: string;
    readonly trackId: string;
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  };
  type ArrangementPreview = {
    readonly clipId: string;
    readonly trackId: string;
    readonly startBeats: number;
    readonly lengthBeats: number;
  };
  type ArrangementDragMode = 'move' | 'resize';

  let arrangementHitRegions: ArrangementHitRegion[] = [];
  let arrangementDrag: {
    readonly clipId: string;
    readonly pointerId: number;
    readonly pointerStartX: number;
    readonly mode: ArrangementDragMode;
    readonly originalProject: ProjectSnapshot;
    readonly originalStartBeats: number;
    readonly originalLengthBeats: number;
    readonly originalTrackId: string;
    readonly originalActiveTrackId: string;
    previewTrackId: string;
    previewStartBeats: number;
    previewLengthBeats: number;
  } | undefined;

  const getArrangementMetrics = () => {
    const tracks = [...project.tracks].sort((a, b) => a.order - b.order);
    const width = Math.max(320, arrangementTimeline.clientWidth || 900);
    const left = 142;
    const right = 14;
    const top = 34;
    const rowHeight = 46;
    const durationBeats = Math.max(
      getArrangementDurationBeats(project),
      project.loopRegion.endBeat,
    );
    return {
      tracks,
      width,
      height: top + tracks.length * rowHeight + 12,
      left,
      right,
      top,
      rowHeight,
      durationBeats,
      pixelsPerBeat: (width - left - right) / durationBeats,
    };
  };

  const drawArrangement = (preview?: ArrangementPreview): void => {
    const context = arrangementTimeline.getContext('2d');
    if (!context) return;

    const metrics = getArrangementMetrics();
    const dpr = Math.max(1, window.devicePixelRatio || 1);
    arrangementTimeline.style.height = metrics.height + 'px';
    arrangementTimeline.width = Math.round(metrics.width * dpr);
    arrangementTimeline.height = Math.round(metrics.height * dpr);
    context.setTransform(dpr, 0, 0, dpr, 0, 0);
    context.clearRect(0, 0, metrics.width, metrics.height);
    context.fillStyle = '#100f18';
    context.fillRect(0, 0, metrics.width, metrics.height);
    context.font = '10px Inter, system-ui, sans-serif';

    const plotRight = metrics.width - metrics.right;
    const beatsPerBar = project.timeSignature.numerator * 4 / project.timeSignature.denominator;
    const barWidth = beatsPerBar * metrics.pixelsPerBeat;
    const barsPerLabel = barWidth < 44 ? Math.ceil(44 / barWidth) : 1;
    const beatStep = metrics.durationBeats > 128 ? 4 : metrics.durationBeats > 64 ? 2 : 1;
    context.fillStyle = '#8b8499';
    context.strokeStyle = 'rgba(180, 164, 209, 0.12)';
    for (let beat = 0; beat <= metrics.durationBeats; beat += beatStep) {
      const x = metrics.left + beat * metrics.pixelsPerBeat;
      const isBar = Math.abs(beat / beatsPerBar - Math.round(beat / beatsPerBar)) < 0.0001;
      if (isBar) continue;
      context.beginPath();
      context.moveTo(x, 22);
      context.lineTo(x, metrics.height - 8);
      context.stroke();
    }
    context.strokeStyle = 'rgba(190, 169, 225, 0.34)';
    context.fillStyle = '#b7a8d2';
    for (let bar = 0; bar * beatsPerBar <= metrics.durationBeats + 0.0001; bar += barsPerLabel) {
      const x = metrics.left + bar * beatsPerBar * metrics.pixelsPerBeat;
      context.beginPath();
      context.moveTo(x, 22);
      context.lineTo(x, metrics.height - 8);
      context.stroke();
      context.fillText('Bar ' + (bar + 1), x + 3, 15);
    }

    arrangementHitRegions = [];
    metrics.tracks.forEach((track, index) => {
      const y = metrics.top + index * metrics.rowHeight;
      context.fillStyle = track.id === project.activeTrackId
        ? 'rgba(132, 97, 188, 0.16)'
        : 'rgba(255, 255, 255, 0.025)';
      context.fillRect(0, y, metrics.width, metrics.rowHeight - 2);
      context.fillStyle = track.id === project.activeTrackId ? '#e5d6ff' : '#a39aae';
      context.fillText(track.name.slice(0, 19), 10, y + 19);
      context.fillStyle = '#716b80';
      context.fillText(track.muted ? 'MUTED' : track.solo ? 'SOLO' : track.armed ? 'ARMED' : 'READY', 10, y + 33);

      context.strokeStyle = 'rgba(180, 164, 209, 0.12)';
      context.beginPath();
      context.moveTo(metrics.left, y + metrics.rowHeight - 2);
      context.lineTo(plotRight, y + metrics.rowHeight - 2);
      context.stroke();
    });

    const previewClip = preview
      ? project.clips.find(clip => clip.id === preview.clipId)
      : undefined;
    for (const clip of project.clips) {
      const isPreview = Boolean(preview && previewClip?.id === clip.id);
      const trackId = isPreview ? preview!.trackId : clip.trackId;
      const startBeats = isPreview ? preview!.startBeats : clip.startBeats;
      const lengthBeats = isPreview ? preview!.lengthBeats : getClipDurationBeats(clip);
      const trackIndex = metrics.tracks.findIndex(track => track.id === trackId);
      if (trackIndex < 0) continue;

      const x = metrics.left + startBeats * metrics.pixelsPerBeat;
      const y = metrics.top + trackIndex * metrics.rowHeight + 8;
      const width = Math.max(24, lengthBeats * metrics.pixelsPerBeat);
      const height = 27;
      const selected = clip.id === selectedClipId;
      context.fillStyle = isPreview
        ? 'rgba(183, 151, 238, 0.85)'
        : selected
          ? 'rgba(155, 115, 220, 0.92)'
          : 'rgba(75, 135, 143, 0.78)';
      context.fillRect(x, y, width, height);
      context.strokeStyle = selected ? '#e9d8ff' : 'rgba(220, 210, 240, 0.28)';
      context.strokeRect(x + 0.5, y + 0.5, Math.max(1, width - 1), height - 1);
      context.fillStyle = '#fff';
      if (width > 42) context.fillText(clip.name.slice(0, Math.max(4, Math.floor(width / 7))), x + 6, y + 17);
      context.fillStyle = selected ? '#f4eaff' : 'rgba(220, 210, 240, 0.55)';
      context.fillRect(x + Math.max(0, width - 5), y + 3, 3, height - 6);

      if (!isPreview) {
        arrangementHitRegions.push({
          clipId: clip.id,
          trackId: clip.trackId,
          x,
          y,
          width,
          height,
        });
      }
    }

    if (project.clips.length === 0) {
      context.fillStyle = '#777184';
      context.fillText('Record a performance to create a clip, then drag it onto this timeline.', metrics.left + 10, metrics.top + 24);
    }

    const loop = project.loopRegion;
    if (loop.enabled) {
      context.fillStyle = 'rgba(99, 220, 165, 0.85)';
      const loopX1 = metrics.left + loop.startBeat * metrics.pixelsPerBeat;
      const loopX2 = metrics.left + loop.endBeat * metrics.pixelsPerBeat;
      context.fillRect(loopX1, 20, Math.max(1, loopX2 - loopX1), 2);
      context.fillRect(loopX1, 20, 2, metrics.height - 28);
      context.fillRect(loopX2, 20, 2, metrics.height - 28);
    }

    const playheadBeat = arrangementTransport.currentBeat;
    if (playheadBeat !== undefined) {
      const playheadX = metrics.left + playheadBeat * metrics.pixelsPerBeat;
      context.strokeStyle = '#ffcf6e';
      context.lineWidth = 1.5;
      context.beginPath();
      context.moveTo(playheadX, 20);
      context.lineTo(playheadX, metrics.height - 8);
      context.stroke();
    }
  };

  const drawTimeline = (clip: RecordingClip | undefined): void => {
    const context = timeline.getContext('2d');
    if (!context) return;

    const dpr = Math.max(1, window.devicePixelRatio || 1);
    const width = Math.max(320, timeline.clientWidth || 900);
    const height = 210;
    timeline.width = Math.round(width * dpr);
    timeline.height = Math.round(height * dpr);
    context.setTransform(dpr, 0, 0, dpr, 0, 0);
    context.clearRect(0, 0, width, height);
    context.fillStyle = '#100f18';
    context.fillRect(0, 0, width, height);

    const left = 46;
    const right = 14;
    const plotWidth = width - left - right;
    const duration = Math.max(clip?.durationSeconds ?? 0, 1);
    const toX = (seconds: number): number => left + (seconds / duration) * plotWidth;

    context.font = '10px Inter, system-ui, sans-serif';
    context.fillStyle = '#8b8499';
    context.strokeStyle = 'rgba(180, 164, 209, 0.15)';
    context.lineWidth = 1;

    for (let tick = 0; tick <= Math.ceil(duration); tick += 1) {
      const x = toX(tick);
      context.beginPath();
      context.moveTo(x, 12);
      context.lineTo(x, 194);
      context.stroke();
      context.fillText(tick + 's', x + 3, 205);
    }

    const lanes = [
      { top: 18, bottom: 67, label: 'X' },
      { top: 82, bottom: 131, label: 'Y' },
      { top: 146, bottom: 194, label: 'NOTES' },
    ];
    for (const lane of lanes) {
      context.fillStyle = '#938ba2';
      context.fillText(lane.label, 8, lane.top + 12);
      context.strokeStyle = 'rgba(180, 164, 209, 0.18)';
      context.beginPath();
      context.moveTo(left, lane.bottom);
      context.lineTo(width - right, lane.bottom);
      context.stroke();
    }

    if (!clip) {
      context.fillStyle = '#777184';
      context.fillText('Select a saved clip or record a new performance.', left + 10, 111);
      return;
    }

    const controls = clip.events.flatMap(item =>
      item.event.kind === 'control'
        ? [{ time: item.offsetSeconds, port: item.event.portId, value: item.event.value }]
        : [],
    );

    const drawAutomation = (port: string, top: number, bottom: number, color: string): void => {
      const values = controls.filter(item => item.port === port);
      if (values.length === 0) return;
      context.strokeStyle = color;
      context.lineWidth = 2;
      context.beginPath();
      values.forEach((item, index) => {
        const x = toX(item.time);
        const y = bottom - item.value * (bottom - top);
        if (index === 0) context.moveTo(x, y);
        else context.lineTo(x, y);
      });
      context.stroke();
    };

    drawAutomation('x', 20, 65, '#b58aff');
    drawAutomation('y', 84, 129, '#53c9c4');

    const noteStarts = new Map<string, { time: number; pitch: number }>();
    for (const item of clip.events) {
      if (item.event.kind === 'note-on') {
        noteStarts.set(item.event.sourceId + ':' + item.event.noteId, {
          time: item.offsetSeconds,
          pitch: item.event.pitch,
        });
      } else if (item.event.kind === 'note-off') {
        const key = item.event.sourceId + ':' + item.event.noteId;
        const start = noteStarts.get(key);
        if (!start) continue;
        noteStarts.delete(key);
        const x = toX(start.time);
        const endX = toX(item.offsetSeconds);
        const y = 188 - ((start.pitch - 48) / 36) * 34;
        context.fillStyle = '#e6b86a';
        context.fillRect(x, y - 3, Math.max(3, endX - x), 6);
      }
    }

    for (const start of noteStarts.values()) {
      const x = toX(start.time);
      const y = 188 - ((start.pitch - 48) / 36) * 34;
      context.fillStyle = '#e6b86a';
      context.fillRect(x, y - 3, Math.max(3, toX(clip.durationSeconds) - x), 6);
    }
  };

  type PianoRollPreview = {
    readonly sourceId: string;
    readonly noteId: string;
    readonly pitch: number;
    readonly startBeat: number;
    readonly durationBeats: number;
  };
  type PianoRollHitRegion = {
    readonly sourceId: string;
    readonly noteId: string;
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  };
  let pianoRollHitRegions: PianoRollHitRegion[] = [];
  let pianoRollMetrics = {
    left: 48,
    top: 28,
    rowHeight: 8,
    pixelsPerBeat: 56,
    pitchLow: 36,
    pitchHigh: 83,
    durationBeats: 4,
  };

  const midiNoteName = (pitch: number): string => {
    const names = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
    return names[pitch % 12]! + (Math.floor(pitch / 12) - 1);
  };

  const drawPianoRoll = (preview?: PianoRollPreview): void => {
    const context = pianoRoll.getContext('2d');
    if (!context) return;

    const clip = selectedClip;
    const notes = clip ? getProjectClipNotes(clip) : [];
    const displayedPitches = notes.map(note => note.pitch);
    if (preview) displayedPitches.push(preview.pitch);
    const lowest = displayedPitches.length > 0 ? Math.min(...displayedPitches) : 60;
    const highest = displayedPitches.length > 0 ? Math.max(...displayedPitches) : 72;
    const rowCount = Math.min(128, Math.max(48, Math.ceil((highest - lowest + 13) / 12) * 12));
    const pitchLow = Math.max(0, Math.min(128 - rowCount, Math.floor((lowest - 6) / 12) * 12));
    const pitchHigh = Math.min(127, pitchLow + rowCount - 1);
    const left = 48;
    const top = 28;
    const rowHeight = 8;
    const right = 16;
    const durationBeats = Math.max(4, clip?.lengthBeats ?? 4);
    const pixelsPerBeat = 56;
    const viewportWidth = Math.max(320, pianoRollWrap.clientWidth || 900);
    const width = Math.max(viewportWidth, left + durationBeats * pixelsPerBeat + right);
    const height = top + rowCount * rowHeight + 10;
    const dpr = Math.max(1, window.devicePixelRatio || 1);

    pianoRoll.style.width = width + 'px';
    pianoRoll.style.height = height + 'px';
    pianoRoll.width = Math.round(width * dpr);
    pianoRoll.height = Math.round(height * dpr);
    context.setTransform(dpr, 0, 0, dpr, 0, 0);
    context.clearRect(0, 0, width, height);
    context.fillStyle = '#100f18';
    context.fillRect(0, 0, width, height);

    pianoRollMetrics = { left, top, rowHeight, pixelsPerBeat, pitchLow, pitchHigh, durationBeats };
    pianoRollHitRegions = [];

    context.font = '9px Inter, system-ui, sans-serif';
    context.fillStyle = '#b9aecb';
    context.fillText('BAR', 8, 17);
    const beatsPerBar = project.timeSignature.numerator * 4 / project.timeSignature.denominator;
    const snap = Number(gridSnapSelect.value);
    const gridStep = snap > 0 ? Math.min(snap, 1) : 0.5;
    context.textAlign = 'left';
    context.strokeStyle = 'rgba(190, 171, 226, .13)';
    context.fillStyle = '#92899f';
    for (let beat = 0; beat <= durationBeats + 0.0001; beat += gridStep) {
      const x = left + beat * pixelsPerBeat;
      const isBar = Math.abs(beat / beatsPerBar - Math.round(beat / beatsPerBar)) < 0.0001;
      context.strokeStyle = isBar
        ? 'rgba(190, 171, 226, .42)'
        : Math.abs(beat - Math.round(beat)) < 0.0001
          ? 'rgba(190, 171, 226, .22)'
          : 'rgba(190, 171, 226, .09)';
      context.beginPath();
      context.moveTo(x, top);
      context.lineTo(x, height - 8);
      context.stroke();
      if (isBar) context.fillText(String(Math.round(beat / beatsPerBar) + 1), x + 3, 17);
    }

    const blackPitchClasses = new Set([1, 3, 6, 8, 10]);
    for (let pitch = pitchLow; pitch <= pitchHigh; pitch++) {
      const y = top + (pitchHigh - pitch) * rowHeight;
      const isBlack = blackPitchClasses.has(pitch % 12);
      context.fillStyle = isBlack ? '#181622' : '#211e2b';
      context.fillRect(0, y, left - 1, rowHeight);
      context.fillStyle = isBlack ? '#181521' : '#14121c';
      context.fillRect(left, y, width - left, rowHeight);
      context.strokeStyle = 'rgba(190, 171, 226, .07)';
      context.beginPath();
      context.moveTo(left, y + rowHeight);
      context.lineTo(width, y + rowHeight);
      context.stroke();
      if (pitch % 12 === 0) {
        context.fillStyle = '#c4b8d8';
        context.fillText(midiNoteName(pitch), 5, y + rowHeight - 1);
      }
    }

    if (!clip) {
      context.fillStyle = '#777184';
      context.font = '11px Inter, system-ui, sans-serif';
      context.fillText('Select a saved clip or record a performance to edit its notes.', left + 12, top + 25);
      return;
    }

    const selectedKey = selectedPianoNote
      ? selectedPianoNote.sourceId + ':' + selectedPianoNote.noteId
      : undefined;
    for (const note of notes) {
      const isPreview = preview?.sourceId === note.sourceId && preview.noteId === note.noteId;
      const pitch = isPreview ? preview!.pitch : note.pitch;
      const startBeat = isPreview ? preview!.startBeat : note.startBeat;
      const duration = isPreview ? preview!.durationBeats : note.durationBeats;
      if (pitch < pitchLow || pitch > pitchHigh) continue;
      const visibleDuration = Math.min(
        duration,
        Math.max(0, clip.lengthBeats - startBeat),
      );
      if (visibleDuration <= 0) continue;
      const x = left + startBeat * pixelsPerBeat + 1;
      const y = top + (pitchHigh - pitch) * rowHeight + 1;
      const w = Math.max(12, visibleDuration * pixelsPerBeat - 2);
      const h = rowHeight - 2;
      const selected = note.sourceId + ':' + note.noteId === selectedKey;
      const alpha = 0.4 + note.velocity * 0.5;
      context.fillStyle = isPreview
        ? 'rgba(207, 181, 255, .95)'
        : selected
          ? 'rgba(218, 184, 255, .98)'
          : 'rgba(92, 177, 194, ' + alpha.toFixed(2) + ')';
      context.fillRect(x, y, w, h);
      context.strokeStyle = selected ? '#f0dcff' : 'rgba(220, 245, 250, .42)';
      context.strokeRect(x + 0.5, y + 0.5, Math.max(1, w - 1), h - 1);
      context.fillStyle = selected ? '#251a36' : '#102128';
      if (w > 28) context.fillText(midiNoteName(pitch), x + 4, y + h - 2);
      context.fillStyle = selected ? '#fff1ff' : 'rgba(255,255,255,.7)';
      context.fillRect(x + Math.max(0, w - 5), y + 1, 3, h - 2);
      if (!isPreview) {
        pianoRollHitRegions.push({
          sourceId: note.sourceId,
          noteId: note.noteId,
          x,
          y,
          width: w,
          height: h,
        });
      }
    }

    if (clip.lengthBeats <= 0) {
      context.fillStyle = '#777184';
      context.fillText('Extend this clip in the arrangement before adding notes.', left + 10, top + 18);
    }
  };

  const anyTransportPlaying = (): boolean =>
    arrangementTransport.currentState === 'playing' ||
    [...trackResources.values()].some(resources => resources.transport.currentState === 'playing');

  const updateClipUi = (): void => {
    const auditionClip = selectedClip
      ? projectClipToRecordingClip(selectedClip, project.tempoBpm)
      : undefined;
    const hasClip = Boolean(auditionClip && auditionClip.events.length > 0);
    clipPlayButton.disabled = !hasClip || !audioReady || recorder.isRecording || anyTransportPlaying();
    clipDuplicateButton.disabled = !selectedClip || recorder.isRecording || anyTransportPlaying();
    clipDeleteButton.disabled = !selectedClip || recorder.isRecording || anyTransportPlaying();
    clipStopButton.disabled = !anyTransportPlaying();
    arrangementPlayButton.disabled = !audioReady || recorder.isRecording ||
      project.clips.length === 0 || anyTransportPlaying();
    arrangementStopButton.disabled = arrangementTransport.currentState !== 'playing';
    const timingControlsDisabled = recorder.isRecording || anyTransportPlaying();
    tempoInput.disabled = timingControlsDisabled;
    timeSignatureSelect.disabled = timingControlsDisabled;
    loopEnabledInput.disabled = timingControlsDisabled;
    loopStartBarInput.disabled = timingControlsDisabled;
    loopEndBarInput.disabled = timingControlsDisabled;
    clipSummary.textContent = selectedClip
      ? selectedClip.name.toUpperCase() + ' · ' + getClipDurationBeats(selectedClip).toFixed(1) + ' BEATS'
      : 'NO CLIP';
    const currentClip = selectedClip;
    const selectedNote = currentClip && selectedPianoNote
      ? getProjectClipNotes(currentClip).find(note =>
        note.sourceId === selectedPianoNote!.sourceId &&
        note.noteId === selectedPianoNote!.noteId &&
        note.startBeat < currentClip.lengthBeats,
      )
      : undefined;
    if (!selectedNote) selectedPianoNote = undefined;
    pianoNoteLabel.textContent = selectedNote
      ? midiNoteName(selectedNote.pitch) + ' · BEAT ' + (selectedNote.startBeat + 1).toFixed(2) +
        ' · ' + selectedNote.durationBeats.toFixed(2) + ' BEATS'
      : selectedClip ? 'PIANO ROLL · CLICK TO ADD A NOTE' : 'PIANO ROLL · SELECT A CLIP';
    pianoVelocityInput.disabled = !selectedNote || recorder.isRecording || anyTransportPlaying();
    if (selectedNote) pianoVelocityInput.value = String(selectedNote.velocity);
    pianoDeleteButton.disabled = !selectedNote || recorder.isRecording || anyTransportPlaying();
    pianoUndoButton.disabled = !projectHistory.canUndo || recorder.isRecording || anyTransportPlaying();
    pianoRedoButton.disabled = !projectHistory.canRedo || recorder.isRecording || anyTransportPlaying();
    drawTimeline(auditionClip);
    drawPianoRoll();
  };

  const refreshClipList = (): void => {
    const trackClips = project.clips.filter(clip => clip.trackId === project.activeTrackId);
    clipSelect.replaceChildren();
    if (trackClips.length === 0) {
      const option = document.createElement('option');
      option.value = '';
      option.textContent = 'No saved clips';
      clipSelect.append(option);
      clipSelect.disabled = true;
      selectedClipId = undefined;
      selectedClip = undefined;
    } else {
      for (const clip of trackClips) {
        const option = document.createElement('option');
        option.value = clip.id;
        option.textContent = clip.name + ' · ' + getClipDurationBeats(clip).toFixed(1) + ' beats';
        clipSelect.append(option);
      }
      if (!trackClips.some(clip => clip.id === selectedClipId)) {
        selectedClipId = trackClips[trackClips.length - 1]?.id;
      }
      clipSelect.value = selectedClipId ?? '';
      clipSelect.disabled = false;
      selectedClip = project.clips.find(clip => clip.id === selectedClipId);
    }
    updateClipUi();
  };

  const updateProjectUi = (): void => {
    projectNameInput.value = project.name;
    newProjectButton.disabled = !persistenceReady || recorder.isRecording ||
      anyTransportPlaying() || generationAbortController !== undefined || isCreatingNewProject;
    updateProjectBrowserControls();
    tempoInput.value = String(project.tempoBpm);
    const signature = project.timeSignature.numerator + '/' + project.timeSignature.denominator;
    if (![...timeSignatureSelect.options].some(option => option.value === signature)) {
      const option = document.createElement('option');
      option.value = signature;
      option.textContent = signature;
      timeSignatureSelect.append(option);
    }
    timeSignatureSelect.value = signature;
    const beatsPerBar = project.timeSignature.numerator * 4 / project.timeSignature.denominator;
    loopEnabledInput.checked = project.loopRegion.enabled;
    loopStartBarInput.value = String(Math.floor(project.loopRegion.startBeat / beatsPerBar) + 1);
    loopEndBarInput.value = String(Math.max(
      Number(loopStartBarInput.value) + 1,
      Math.ceil(project.loopRegion.endBeat / beatsPerBar) + 1,
    ));
    const timingControlsDisabled = recorder.isRecording || anyTransportPlaying();
    tempoInput.disabled = timingControlsDisabled;
    timeSignatureSelect.disabled = timingControlsDisabled;
    loopEnabledInput.disabled = timingControlsDisabled;
    loopStartBarInput.disabled = timingControlsDisabled;
    loopEndBarInput.disabled = timingControlsDisabled;
    const selectedTrack = activeTrack();
    if (instrumentEditor) {
      instrumentEditor.replaceChildren();
      if (selectedTrack) {
        const workshop = document.createElement('section');
        workshop.className = 'drum-kit-builder instrument-workshop';
        const workshopHeading = document.createElement('h3');
        workshopHeading.textContent = '✦ AI Instrument Workshop';
        const workshopIntro = document.createElement('p');
        workshopIntro.textContent = 'Generate a complete playable sample instrument and assign it to the selected track. Samples are saved in your local sound library; the instrument is also saved for reuse.';
        const familyLabel = document.createElement('label');
        familyLabel.className = 'instrument-control';
        const familyCaption = document.createElement('span'); familyCaption.textContent = 'INSTRUMENT FAMILY';
        const familySelect = document.createElement('select'); familySelect.setAttribute('aria-label', 'Generated instrument family');
        const availableFamilies: { value: WorkshopInstrumentFamily; label: string }[] = [];
        if (selectedTrack.instrumentType === 'piano') availableFamilies.push({ value: 'keyboard', label: 'Sampled keyboard / piano' });
        if (selectedTrack.instrumentType === 'drums') availableFamilies.push({ value: 'drum-pad', label: 'Drum kit' });
        availableFamilies.push({ value: 'fretted', label: 'Sampled guitar / fretted strings' });
        for (const family of availableFamilies) {
          const option = document.createElement('option'); option.value = family.value; option.textContent = family.label; familySelect.append(option);
        }
        familyLabel.append(familyCaption, familySelect);
        const nameLabel = document.createElement('label'); nameLabel.className = 'instrument-control';
        const nameCaption = document.createElement('span'); nameCaption.textContent = 'INSTRUMENT NAME';
        const nameInput = document.createElement('input'); nameInput.type = 'text'; nameInput.maxLength = 120; nameInput.value = selectedTrack.name + ' Custom';
        nameLabel.append(nameCaption, nameInput);
        const promptLabel = document.createElement('label'); promptLabel.className = 'instrument-control';
        const promptCaption = document.createElement('span'); promptCaption.textContent = 'SOUND / INSTRUMENT DESCRIPTION';
        const promptInput = document.createElement('textarea'); promptInput.rows = 3; promptInput.maxLength = 2000;
        promptInput.value = selectedTrack.instrumentType === 'drums'
          ? 'Punchy modern drum kit, tight kick, crisp snare, bright hats, studio-recorded, dry and clean'
          : selectedTrack.instrumentType === 'piano'
            ? 'Warm felt grand piano, intimate close-miked recording, soft hammer attack, rich natural sustain'
            : 'Warm expressive electric guitar, natural pick attack, clear string identity, dry studio recording';
        promptLabel.append(promptCaption, promptInput);
        const settingsRow = document.createElement('div'); settingsRow.className = 'instrument-library-picker';
        const durationLabel = document.createElement('label'); durationLabel.className = 'instrument-control';
        const durationCaption = document.createElement('span'); durationCaption.textContent = 'SAMPLE DURATION · SECONDS';
        const durationInput = document.createElement('input'); durationInput.type = 'number'; durationInput.min = '1'; durationInput.max = '20'; durationInput.step = '1'; durationInput.value = selectedTrack.instrumentType === 'drums' ? '2' : '5';
        durationLabel.append(durationCaption, durationInput);
        const velocityLabel = document.createElement('label'); velocityLabel.className = 'instrument-control';
        const velocityCaption = document.createElement('span'); velocityCaption.textContent = 'VELOCITY LAYERS';
        const velocitySelect = document.createElement('select');
        for (const count of [1, 2, 3]) { const option = document.createElement('option'); option.value = String(count); option.textContent = String(count); if (count === 3) option.selected = true; velocitySelect.append(option); }
        velocityLabel.append(velocityCaption, velocitySelect);
        const variationsLabel = document.createElement('label'); variationsLabel.className = 'instrument-control';
        const variationsCaption = document.createElement('span'); variationsCaption.textContent = 'ALTERNATE TAKES';
        const variationsSelect = document.createElement('select');
        for (const count of [1, 2, 3, 4]) { const option = document.createElement('option'); option.value = String(count); option.textContent = String(count); if (count === 2) option.selected = true; variationsSelect.append(option); }
        variationsLabel.append(variationsCaption, variationsSelect);
        settingsRow.append(durationLabel, velocityLabel, variationsLabel);
        const generateButton = document.createElement('button'); generateButton.type = 'button'; generateButton.className = 'transport-button'; generateButton.textContent = '✦ Generate instrument';
        let pending: Awaited<ReturnType<typeof generateWorkshopInstrument>> | undefined;
        let pendingFamily: WorkshopInstrumentFamily | undefined;
        let previewZoneIndex = 0;
        let playablePreviewEngine: AudioEngine | undefined;
        let playablePreviewLoading: Promise<AudioEngine> | undefined;
        const playablePreviewControls = document.createElement('div');
        playablePreviewControls.className = 'instrument-library-picker';
        playablePreviewControls.hidden = true;
        const previewNotes = document.createElement('div');
        previewNotes.className = 'instrument-library-picker';
        const noteName = (midi: number): string => ['C','C♯','D','D♯','E','F','F♯','G','G♯','A','A♯','B'][midi % 12] + (Math.floor(midi / 12) - 1);
        const releasePreviewNote = (button: HTMLButtonElement): void => {
          const engine = playablePreviewEngine;
          const noteId = button.dataset.previewNoteId;
          if (!engine || !noteId || engine.instrumentType === 'drums') return;
          engine.noteOff({ kind: 'note-off', sourceId: engine.id, noteId, timestamp: performance.now() / 1000 });
          delete button.dataset.previewNoteId;
        };
        const preparePlayablePreview = async (): Promise<AudioEngine> => {
          if (!pending || !pendingFamily) throw new Error('Generate an instrument before playing it.');
          if (playablePreviewEngine) return playablePreviewEngine;
          if (playablePreviewLoading) return playablePreviewLoading;
          playablePreviewLoading = (async () => {
            const family = pendingFamily!;
            const generated = pending!;
            const type: InstrumentType = family === 'drum-pad' ? 'drums' : 'piano';
            const engine = new AudioEngine('workshop-preview-' + generated.instrument.id, audioRuntime, type);
            try {
              await engine.start();
              engine.setInstrumentEnvelope(generated.instrument.envelope);
              if (family === 'keyboard') {
                await engine.loadKeyboardSamples(generated.instrument.zones.map(zone => ({ rootNote: zone.rootNote, lowNote: zone.lowNote, highNote: zone.highNote, lowVelocity: zone.lowVelocity, highVelocity: zone.highVelocity, articulation: zone.articulation === 'attack' ? 'attack' as const : 'sustain' as const, roundRobinGroup: zone.roundRobinGroup, loopStartSeconds: zone.loopStartSeconds, loopEndSeconds: zone.loopEndSeconds, data: generated.assets.find(asset => asset.id === zone.assetId)!.data })));
              } else if (family === 'drum-pad') {
                await engine.loadDrumKitSamples(generated.instrument.zones.map(zone => ({ pitch: zone.rootNote, lowVelocity: zone.lowVelocity, highVelocity: zone.highVelocity, roundRobinGroup: zone.roundRobinGroup, data: generated.assets.find(asset => asset.id === zone.assetId)!.data })));
              } else {
                await engine.loadFrettedSamples(generated.instrument.zones.map(zone => ({ rootNote: zone.rootNote, lowNote: zone.lowNote, highNote: zone.highNote, lowVelocity: zone.lowVelocity, highVelocity: zone.highVelocity, roundRobinGroup: zone.roundRobinGroup, data: generated.assets.find(asset => asset.id === zone.assetId)!.data })));
              }
              playablePreviewEngine = engine;
              return engine;
            } catch (error) {
              await engine.dispose();
              throw error;
            } finally {
              playablePreviewLoading = undefined;
            }
          })();
          return playablePreviewLoading;
        };
        const playPreviewPitch = (button: HTMLButtonElement, pitch: number, label: string): void => {
          void preparePlayablePreview().then(engine => {
            const noteId = 'preview-' + pitch + '-' + label;
            if (pendingFamily === 'drum-pad') {
              engine.noteOn({ kind: 'note-on', sourceId: engine.id, noteId: noteId + '-' + performance.now(), pitch, velocity: 0.85, timestamp: performance.now() / 1000 });
            } else {
              button.dataset.previewNoteId = noteId;
              engine.noteOn({ kind: 'note-on', sourceId: engine.id, noteId, pitch, velocity: 0.85, timestamp: performance.now() / 1000 });
            }
            workshopStatus.textContent = 'Playing ' + label + ' · MIDI ' + pitch + '.';
          }).catch(error => { workshopStatus.textContent = error instanceof Error ? error.message : 'Could not start playable preview.'; });
        };
        const makePreviewKey = (pitch: number, label: string, className = 'instrument-preview-key'): HTMLButtonElement => {
          const key = document.createElement('button');
          key.type = 'button'; key.className = className; key.textContent = label;
          key.setAttribute('aria-label', label + ', MIDI ' + pitch);
          key.addEventListener('pointerdown', event => { event.preventDefault(); playPreviewPitch(key, pitch, label); });
          key.addEventListener('pointerup', () => releasePreviewNote(key));
          key.addEventListener('pointercancel', () => releasePreviewNote(key));
          key.addEventListener('pointerleave', () => releasePreviewNote(key));
          return key;
        };
        const renderPlayablePreview = (): void => {
          previewNotes.replaceChildren();
          if (!pending || !pendingFamily) return;
          const previewInstrument = pending.instrument;
          if (pendingFamily === 'fretted') {
            previewNotes.className = 'instrument-preview-fretboard';
            const roots = [40, 45, 50, 55, 59, 64];
            const names = ['E', 'A', 'D', 'G', 'B', 'e'];
            roots.forEach((root, stringIndex) => {
              const row = document.createElement('div'); row.className = 'instrument-preview-string';
              const name = document.createElement('span'); name.className = 'instrument-preview-string-name'; name.textContent = names[stringIndex]!;
              row.append(name);
              for (let fret = 0; fret <= 12; fret += 1) {
                const pitch = root + fret;
                if (pitch < previewInstrument.noteMin || pitch > previewInstrument.noteMax) continue;
                row.append(makePreviewKey(pitch, fret === 0 ? '○' : String(fret), 'instrument-preview-fret'));
              }
              previewNotes.append(row);
            });
          } else if (pendingFamily === 'keyboard') {
            previewNotes.className = 'instrument-preview-keyboard';
            const low = previewInstrument.noteMin;
            const high = previewInstrument.noteMax;
            const first = Math.max(low, Math.min(48, high - 24));
            for (let pitch = first; pitch <= Math.min(high, first + 24); pitch += 1) {
              const pitchClass = pitch % 12;
              const black = [1, 3, 6, 8, 10].includes(pitchClass);
              const key = makePreviewKey(pitch, noteName(pitch), black ? 'instrument-preview-piano-key is-black' : 'instrument-preview-piano-key');
              previewNotes.append(key);
            }
          } else {
            previewNotes.className = 'instrument-preview-pads';
            const pitches = [...new Set(previewInstrument.zones.map(zone => zone.rootNote))];
            pitches.forEach((pitch, index) => previewNotes.append(makePreviewKey(pitch, 'Pad ' + (index + 1), 'instrument-preview-pad')));
          }
        };
        playablePreviewControls.append(previewNotes);
        const previousPreviewButton = document.createElement('button'); previousPreviewButton.type = 'button'; previousPreviewButton.className = 'transport-button'; previousPreviewButton.textContent = '◀ Previous sample'; previousPreviewButton.hidden = true;
        const previewButton = document.createElement('button'); previewButton.type = 'button'; previewButton.className = 'transport-button'; previewButton.textContent = '▶ Next sample'; previewButton.hidden = true;
        const assignButton = document.createElement('button'); assignButton.type = 'button'; assignButton.className = 'transport-button'; assignButton.textContent = 'Assign to selected track'; assignButton.hidden = true;
        previousPreviewButton.addEventListener('click', () => {
          if (!pending) return;
          const count = pending.instrument.zones.filter(item => item.articulation !== 'attack').length || pending.instrument.zones.length;
          previewZoneIndex = (previewZoneIndex - 2 + count) % count;
          previewButton.click();
        });
        previewButton.addEventListener('click', () => {
          if (!pending) return;
          const zones = pending.instrument.zones.filter(item => item.articulation !== 'attack');
          const previewZones = zones.length ? zones : pending.instrument.zones;
          const zone = previewZones[previewZoneIndex % previewZones.length];
          previewZoneIndex = (previewZoneIndex + 1) % previewZones.length;
          const asset = zone ? pending.assets.find(item => item.id === zone.assetId) : undefined;
          if (!asset || !zone) { workshopStatus.textContent = 'Preview sample could not be found.'; return; }
          void (async () => {
            let context: AudioContext | undefined;
            try {
              context = new AudioContext();
              await context.resume();
              const buffer = await context.decodeAudioData(asset.data.slice(0));
              const source = context.createBufferSource();
              const gain = context.createGain();
              source.buffer = buffer;
              gain.gain.value = 0.8;
              source.connect(gain); gain.connect(context.destination);
              source.onended = () => { void context?.close(); };
              source.start();
              workshopStatus.textContent = 'Previewing mapped sample ' + previewZoneIndex + '/' + previewZones.length + ' · MIDI note ' + zone.rootNote + '. Press again to audition the next zone.';
            } catch (error) {
              await context?.close().catch(() => undefined);
              workshopStatus.textContent = error instanceof Error ? error.message : 'Could not preview generated sample.';
            }
          })();
        });
        assignButton.addEventListener('click', () => {
          if (!pending || !pendingFamily) return;
          const family = pendingFamily;
          const instrument = pending.instrument;
          const generatedAssets = pending.assets;
          void (async () => {
            try {
                            const tags = ['generated', family, 'workshop'];
              await instrumentLibrary.save(instrument, tags);
              const beforeEdit = project;
              let patch: Parameters<typeof updateProjectTrack>[2];
              if (family === 'keyboard') {
                const keyboardSampleAssetIds: Record<string, string> = {};
                for (const zone of instrument.zones) if (!keyboardSampleAssetIds[String(zone.rootNote)] || zone.lowVelocity <= 1) keyboardSampleAssetIds[String(zone.rootNote)] = zone.assetId;
                const keyboardSampleZones = instrument.zones.map(zone => ({ rootNote: zone.rootNote, lowNote: zone.lowNote, highNote: zone.highNote, assetId: zone.assetId, lowVelocity: zone.lowVelocity, highVelocity: zone.highVelocity, articulation: zone.articulation === 'attack' ? 'attack' as const : 'sustain' as const, roundRobinGroup: zone.roundRobinGroup, loopStartSeconds: zone.loopStartSeconds, loopEndSeconds: zone.loopEndSeconds }));
                patch = { keyboardSampleAssetIds, keyboardSampleZones, instrumentEnvelope: instrument.envelope };
              } else if (family === 'drum-pad') {
                const drumKitAssetIds: Record<string, string> = {};
                for (const zone of instrument.zones) drumKitAssetIds[String(zone.rootNote)] = zone.assetId;
                const drumKitSampleZones = instrument.zones.map(zone => ({ pitch: zone.rootNote, assetId: zone.assetId, lowVelocity: zone.lowVelocity, highVelocity: zone.highVelocity, roundRobinGroup: zone.roundRobinGroup }));
                patch = { drumKitAssetIds, drumKitSampleZones, instrumentEnvelope: instrument.envelope };
              } else {
                const frettedSampleAssetIds: Record<string, string> = {};
                for (const zone of instrument.zones) if (!frettedSampleAssetIds[String(zone.rootNote)] || zone.lowVelocity <= 1) frettedSampleAssetIds[String(zone.rootNote)] = zone.assetId;
                const frettedSampleZones = instrument.zones.map(zone => ({ rootNote: zone.rootNote, lowNote: zone.lowNote, highNote: zone.highNote, assetId: zone.assetId, lowVelocity: zone.lowVelocity, highVelocity: zone.highVelocity, roundRobinGroup: zone.roundRobinGroup }));
                patch = { frettedSampleAssetIds, frettedSampleZones, instrumentEnvelope: instrument.envelope };
              }
              project = updateProjectTrack(project, selectedTrack.id, patch);
              projectHistory.commit(beforeEdit, project);
              const updatedTrack = project.tracks.find(track => track.id === selectedTrack.id);
              if (!updatedTrack) throw new Error('The target track no longer exists.');
              const resources = ensureTrackRuntime(updatedTrack, false);
              if (audioReady) {
                if (family === 'keyboard') await resources.instrument.loadKeyboardSamples(instrument.zones.map(zone => ({ rootNote: zone.rootNote, lowNote: zone.lowNote, highNote: zone.highNote, lowVelocity: zone.lowVelocity, highVelocity: zone.highVelocity, articulation: zone.articulation === 'attack' ? 'attack' as const : 'sustain' as const, roundRobinGroup: zone.roundRobinGroup, loopStartSeconds: zone.loopStartSeconds, loopEndSeconds: zone.loopEndSeconds, data: generatedAssets.find(asset => asset.id === zone.assetId)!.data })));
                else if (family === 'drum-pad') await resources.instrument.loadDrumKitSamples(instrument.zones.map(zone => ({ pitch: zone.rootNote, lowVelocity: zone.lowVelocity, highVelocity: zone.highVelocity, roundRobinGroup: zone.roundRobinGroup, data: generatedAssets.find(asset => asset.id === zone.assetId)!.data })));
                else await resources.instrument.loadFrettedSamples(instrument.zones.map(zone => ({ rootNote: zone.rootNote, lowNote: zone.lowNote, highNote: zone.highNote, lowVelocity: zone.lowVelocity, highVelocity: zone.highVelocity, roundRobinGroup: zone.roundRobinGroup, data: generatedAssets.find(asset => asset.id === zone.assetId)!.data })));
              }
              await persistProject(); await refreshAssetBrowser();
              workshopStatus.textContent = 'Ready: ' + instrument.name + ' · ' + instrument.zones.length + ' mapped sample zones assigned to ' + updatedTrack.name + ' and saved in your instrument library.';
              updateProjectUi();

            } catch (error) {
              workshopStatus.textContent = error instanceof Error ? error.message : 'Could not assign generated instrument.';
            }
          })();
        });
        const workshopStatus = document.createElement('p'); workshopStatus.className = 'ai-generation-status'; workshopStatus.setAttribute('role', 'status'); workshopStatus.setAttribute('aria-live', 'polite');
        workshopStatus.textContent = 'Target track: ' + selectedTrack.name + '. ' + (selectedTrack.instrumentType === 'piano' ? 'Keyboard generation is available, plus fretted-string samples.' : selectedTrack.instrumentType === 'drums' ? 'Drum-kit generation is available, plus fretted-string samples.' : 'Fretted-string samples can be assigned to this track.');
        familySelect.addEventListener('change', () => {
          const family = familySelect.value as WorkshopInstrumentFamily;
          promptInput.value = family === 'drum-pad'
            ? 'Punchy modern drum kit, tight kick, crisp snare, bright hats, studio-recorded, dry and clean'
            : family === 'keyboard'
              ? 'Warm felt grand piano, intimate close-miked recording, soft hammer attack, rich natural sustain'
              : 'Warm expressive electric guitar, natural pick attack, clear string identity, dry studio recording';
          durationInput.value = family === 'drum-pad' ? '2' : family === 'fretted' ? '4' : '5';
        });
        generateButton.addEventListener('click', () => {
          const endpoint = aiServiceUrlInput.value.trim();
          const family = familySelect.value as WorkshopInstrumentFamily;
          const prompt = promptInput.value.trim();
          const name = nameInput.value.trim();
          const durationSeconds = Number(durationInput.value);
          if (!endpoint) { workshopStatus.textContent = 'Set the AI audio service URL in the AI Sampler panel first.'; return; }
          if (!name || !prompt) { workshopStatus.textContent = 'Enter an instrument name and sound description.'; return; }
          if (!Number.isFinite(durationSeconds) || durationSeconds < 1 || durationSeconds > (family === 'keyboard' ? 20 : family === 'fretted' ? 15 : 30)) { workshopStatus.textContent = 'Sample duration is outside the supported range for this instrument family.'; return; }
          if (recorder.isRecording || anyTransportPlaying() || generationAbortController) { workshopStatus.textContent = 'Stop recording, playback or other generation first.'; return; }
          const controller = new AbortController(); generationAbortController = controller; generateButton.disabled = true;
          void (async () => {
            try {
              workshopStatus.textContent = 'Preparing instrument generation…';
              const generated = await generateWorkshopInstrument(new HttpAudioGenerationProvider(endpoint), sampleAssets, {
                id: family + '-' + (globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36)),
                name, prompt, family, durationSeconds,
                velocityLayers: Number(velocitySelect.value),
                attackVariations: Number(variationsSelect.value),
                roundRobinTakes: Number(variationsSelect.value),
              }, progress => {
                workshopStatus.textContent = progress.message + ' · ' + progress.completed + '/' + progress.total;
              }, controller.signal);
              pending = generated;
              pendingFamily = family;
              renderPlayablePreview();
              if (playablePreviewEngine) { playablePreviewEngine.panic(); void playablePreviewEngine.dispose(); playablePreviewEngine = undefined; }
              previewZoneIndex = 0;
              playablePreviewControls.hidden = false;
              generateButton.disabled = false;
              previewButton.hidden = false;
              previousPreviewButton.hidden = false;
              assignButton.hidden = false;
              workshopStatus.textContent = 'Generated ' + generated.instrument.name + ' · ' + generated.instrument.zones.length + ' sample zones. Preview it, then assign it to ' + selectedTrack.name + '.';
            } catch (error) {
              workshopStatus.textContent = error instanceof Error ? error.message : 'Instrument generation failed.';
            } finally {
              generationAbortController = undefined; generateButton.disabled = false;
            }
          })();
        });
        const previewControls = document.createElement('div'); previewControls.className = 'instrument-library-picker'; previewControls.append(previousPreviewButton, previewButton);
        workshop.append(workshopHeading, workshopIntro, familyLabel, nameLabel, promptLabel, settingsRow, generateButton, previewControls, playablePreviewControls, assignButton, workshopStatus);
        instrumentEditor.append(workshop);
      }
      if (!selectedTrack) {
        instrumentEditor.textContent = 'Add a track to open its instrument.';
      } else if (selectedTrack.instrumentType === 'synth') {
        const title = document.createElement('h3'); title.textContent = 'Synth patch';
        const description = document.createElement('p'); description.textContent = 'Shape the sound played by this track. Changes affect new notes and active filter voices.';
        const makeSelect = (label: string, id: string, options: string[]) => {
          const wrap = document.createElement('label'); wrap.className = 'instrument-control';
          const caption = document.createElement('span'); caption.textContent = label;
          const select = document.createElement('select'); select.id = id;
          for (const value of options) { const option = document.createElement('option'); option.value = value; option.textContent = value[0]!.toUpperCase() + value.slice(1); select.append(option); }
          wrap.append(caption, select); return { wrap, select };
        };
        const makeRange = (label: string, id: string, min: number, max: number, value: number, step: number, suffix: string) => {
          const wrap = document.createElement('label'); wrap.className = 'instrument-control';
          const caption = document.createElement('span'); caption.textContent = label;
          const input = document.createElement('input'); input.type = 'range'; input.id = id; input.min = String(min); input.max = String(max); input.step = String(step); input.value = String(value);
          const readout = document.createElement('output'); readout.textContent = String(value) + suffix;
          input.addEventListener('input', () => { readout.textContent = Number(input.value).toFixed(0) + suffix; });
          wrap.append(caption, input, readout); return { wrap, input };
        };
        const settings = synthEditorSettings.get(selectedTrack.id) ?? { waveform: 'sawtooth' as OscillatorType, cutoff: 12000, resonance: 0.7 };
        const waveform = makeSelect('OSCILLATOR', 'synth-waveform', ['sawtooth', 'square', 'triangle', 'sine']);
        waveform.select.value = settings.waveform;
        const cutoff = makeRange('FILTER CUTOFF', 'synth-cutoff', 80, 18000, settings.cutoff, 10, ' Hz');
        const resonance = makeRange('RESONANCE', 'synth-resonance', 0.1, 18, settings.resonance, 0.1, '');
        const apply = () => {
          const next = { waveform: waveform.select.value as OscillatorType, cutoff: Number(cutoff.input.value), resonance: Number(resonance.input.value) };
          synthEditorSettings.set(selectedTrack.id, next);
          resourceFor(selectedTrack.id)?.instrument.setSynthSettings(next);
        };
        waveform.select.addEventListener('change', apply);
        cutoff.input.addEventListener('input', apply);
        resonance.input.addEventListener('input', apply);
        instrumentEditor.append(title, description, waveform.wrap, cutoff.wrap, resonance.wrap);
      } else if (selectedTrack.instrumentType === 'piano' || selectedTrack.instrumentType === 'drums') {
        const title = document.createElement('h3'); title.textContent = selectedTrack.instrumentType === 'piano' ? 'Playable keyboard' : 'Drum pads';
        const description = document.createElement('p'); description.textContent = selectedTrack.instrumentType === 'piano' ? 'Click a key to audition a note. Hold and release to play expressively.' : 'Click a pad to trigger a one-shot drum sound.';
        const grid = document.createElement('div'); grid.className = selectedTrack.instrumentType === 'piano' ? 'instrument-keyboard' : 'instrument-pad-grid';
        const notes = selectedTrack.instrumentType === 'piano'
          ? Array.from({ length: 25 }, (_, index) => ({ pitch: 60 + index, label: ['C','C♯','D','D♯','E','F','F♯','G','G♯','A','A♯','B'][index % 12]! }))
          : DEFAULT_DRUM_PADS.map(pad => ({ pitch: pad.midiNote, label: pad.label }));
        for (const note of notes) {
          const pad = document.createElement('button'); pad.type = 'button'; pad.className = 'instrument-pad';
          pad.textContent = note.label; pad.title = 'MIDI note ' + note.pitch;
          let noteId = '';
          const start = async () => {
            const resources = resourceFor(selectedTrack.id);
            if (!resources || !audioReady) return;
            await ensureTrackAudioReady(selectedTrack.id);
            noteId = 'editor-' + selectedTrack.id + '-' + note.pitch;
            resources.instrument.noteOn({ kind: 'note-on', sourceId: selectedTrack.instrumentModuleId, noteId, pitch: note.pitch, velocity: 0.8, timestamp: performance.now() / 1000 });
            pad.classList.add('is-playing');
          };
          const stop = () => {
            if (!noteId) return;
            resourceFor(selectedTrack.id)?.instrument.noteOff({ kind: 'note-off', sourceId: selectedTrack.instrumentModuleId, noteId, timestamp: performance.now() / 1000 });
            noteId = ''; pad.classList.remove('is-playing');
          };
          pad.addEventListener('click', () => {
            void start().then(() => window.setTimeout(stop, selectedTrack.instrumentType === 'drums' ? 220 : 320));
          });
          grid.append(pad);
        }
        instrumentEditor.append(title, description, grid);
        if (selectedTrack.instrumentType === 'drums') {
          const builder = document.createElement('section');
          builder.className = 'drum-kit-builder';
          const builderTitle = document.createElement('h4'); builderTitle.textContent = '✧ Generate a complete kit';
          const groovePanel = document.createElement('div');
          groovePanel.className = 'drum-groove-generator';
          const grooveTitle = document.createElement('h4'); grooveTitle.textContent = '✦ Generate an AI drum groove';
          const aiGroovePrompt = document.createElement('textarea'); aiGroovePrompt.rows = 2; aiGroovePrompt.maxLength = 2000;
          aiGroovePrompt.setAttribute('aria-label', 'AI drum groove prompt');
          aiGroovePrompt.value = 'A tight, syncopated modern hip-hop drum groove with punchy kick, crisp snare and detailed hi-hat variations. Drums only, no melody or vocals, clean studio production.';
          const aiGrooveControls = document.createElement('div'); aiGrooveControls.className = 'instrument-library-picker';
          const aiGrooveBars = document.createElement('select'); aiGrooveBars.setAttribute('aria-label', 'AI groove length');
          for (const bars of [1, 2, 4, 8]) { const option = document.createElement('option'); option.value = String(bars); option.textContent = bars + (bars === 1 ? ' bar' : ' bars'); if (bars === 4) option.selected = true; aiGrooveBars.append(option); }
          const aiGrooveQuantize = document.createElement('select'); aiGrooveQuantize.setAttribute('aria-label', 'AI drum hit quantization');
          for (const [value, label] of [['off', 'Keep detected timing'], ['quarter', 'Quarter notes'], ['eighth', 'Eighth notes'], ['sixteenth', 'Sixteenth notes'], ['thirty-second', 'Thirty-second notes']] as const) {
            const option = document.createElement('option'); option.value = value; option.textContent = label; if (value === 'sixteenth') option.selected = true; aiGrooveQuantize.append(option);
          }
          const aiGrooveGenerate = document.createElement('button'); aiGrooveGenerate.type = 'button'; aiGrooveGenerate.className = 'transport-button'; aiGrooveGenerate.textContent = 'Generate with AI';
          const aiGrooveStatus = document.createElement('p'); aiGrooveStatus.className = 'ai-generation-status'; aiGrooveStatus.setAttribute('role', 'status');
          aiGrooveStatus.textContent = 'Generates an audio loop, keeps the original in the sample library, and transcribes detected hits into editable piano-roll notes. Transcription is approximate.';
          aiGrooveGenerate.addEventListener('click', () => {
            const endpoint = aiServiceUrlInput.value.trim();
            const promptText = aiGroovePrompt.value.trim();
            if (!endpoint) { aiGrooveStatus.textContent = 'Set the AI audio service URL in the AI Sampler panel first.'; return; }
            if (!promptText) { aiGrooveStatus.textContent = 'Describe the drum groove first.'; return; }
            if (recorder.isRecording || anyTransportPlaying() || generationAbortController) { aiGrooveStatus.textContent = 'Stop recording, playback or other generation first.'; return; }
            const bars = Number(aiGrooveBars.value);
            const bpm = project.tempoBpm;
            const durationSeconds = bars * 240 / bpm;
            if (durationSeconds < 1 || durationSeconds > 30) { aiGrooveStatus.textContent = 'This length at the current tempo must be between 1 and 30 seconds. Choose a different bar count or adjust the tempo.'; return; }
            const controller = new AbortController();
            generationAbortController = controller;
            aiGrooveGenerate.disabled = true;
            void (async () => {
              let audioContext: AudioContext | undefined;
              try {
                const generated = await new HttpAudioGenerationProvider(endpoint).generateSample(
                  { prompt: promptText + ' Instrumental drum loop only. No speech, vocals, melodic instruments or ambience. Consistent tempo at ' + bpm + ' BPM.', durationSeconds },
                  progress => { aiGrooveStatus.textContent = (progress.message || 'Generating drum loop') + (progress.progress === undefined ? '' : ' · ' + progress.progress + '%'); },
                  controller.signal,
                );
                aiGrooveStatus.textContent = 'Analyzing generated loop and detecting drum hits…';
                audioContext = new AudioContext();
                const decoded = await audioContext.decodeAudioData(generated.data.slice(0));
                const pcm = new Float32Array(decoded.length);
                for (let channel = 0; channel < decoded.numberOfChannels; channel += 1) {
                  const samples = decoded.getChannelData(channel);
                  for (let index = 0; index < samples.length; index += 1) pcm[index] += samples[index]! / decoded.numberOfChannels;
                }
                const clipId = 'ai-beat-' + (globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36));
                const transcribed = createEditableDrumClip({
                  id: clipId, sourceId: selectedTrack.instrumentModuleId, bpm,
                  durationSeconds: Math.min(durationSeconds, decoded.duration),
                  sampleRate: decoded.sampleRate, pcm,
                  quantize: aiGrooveQuantize.value as 'off' | 'quarter' | 'eighth' | 'sixteenth' | 'thirty-second',
                });
                const assetId = globalThis.crypto?.randomUUID?.() ?? 'ai-loop-' + Date.now().toString(36);
                const now = new Date().toISOString();
                await sampleAssets.save({
                  id: assetId, name: selectedTrack.name + ' AI drum loop ' + now.slice(0, 10),
                  mimeType: generated.mimeType, data: generated.data.slice(0), updatedAt: now,
                  origin: { kind: 'ai-generated', providerId: generated.providerId, jobId: generated.jobId, prompt: promptText, createdAt: now },
                });
                const beforeEdit = project;
                project = addRecordingToProject(project, selectedTrack.id, transcribed.clip);
                projectHistory.commit(beforeEdit, project);
                await persistProject();
                await refreshAssetBrowser();
                const counts = transcribed.classifiedHits;
                aiGrooveStatus.textContent = 'Created ' + transcribed.hitCount + ' editable hits (' + counts.kick + ' kick, ' + counts.snare + ' snare, ' + counts['hi-hat'] + ' hi-hat, ' + (counts.percussion + counts.unknown) + ' other). Timing: ' + (aiGrooveQuantize.value === 'off' ? 'detected timing' : aiGrooveQuantize.options[aiGrooveQuantize.selectedIndex]?.textContent) + '. Original AI loop saved in the sample library. Review the piano roll: hit classification is approximate.';
                updateProjectUi();
              } catch (error) {
                aiGrooveStatus.textContent = error instanceof Error ? error.message : 'AI groove generation failed.';
              } finally {
                await audioContext?.close().catch(() => undefined);
                generationAbortController = undefined;
                aiGrooveGenerate.disabled = false;
              }
            })();
          });
          const grooveControls = document.createElement('div'); grooveControls.className = 'instrument-library-picker';
          const grooveStyle = document.createElement('select'); grooveStyle.setAttribute('aria-label', 'Beat style');
          for (const [value, label] of [['hip-hop', 'Hip-hop'], ['house', 'House'], ['techno', 'Techno'], ['breakbeat', 'Breakbeat'], ['funk', 'Funk']] as const) {
            const option = document.createElement('option'); option.value = value; option.textContent = label; grooveStyle.append(option);
          }
          const grooveBars = document.createElement('select'); grooveBars.setAttribute('aria-label', 'Beat length');
          for (const bars of [1, 2, 4, 8]) { const option = document.createElement('option'); option.value = String(bars); option.textContent = bars + (bars === 1 ? ' bar' : ' bars'); if (bars === 4) option.selected = true; grooveBars.append(option); }
          const grooveComplexity = document.createElement('select'); grooveComplexity.setAttribute('aria-label', 'Beat complexity');
          for (const [value, label] of [['0', 'Sparse'], ['1', 'Balanced'], ['2', 'Busy + fills']] as const) { const option = document.createElement('option'); option.value = value; option.textContent = label; if (value === '1') option.selected = true; grooveComplexity.append(option); }
          const grooveSwing = document.createElement('select'); grooveSwing.setAttribute('aria-label', 'Beat swing');
          for (const [value, label] of [['0', 'Straight'], ['0.2', 'Light swing'], ['0.4', 'Shuffle']] as const) { const option = document.createElement('option'); option.value = value; option.textContent = label; grooveSwing.append(option); }
          const grooveGenerate = document.createElement('button'); grooveGenerate.type = 'button'; grooveGenerate.className = 'transport-button'; grooveGenerate.textContent = 'Generate groove';
          const grooveStatus = document.createElement('p'); grooveStatus.className = 'ai-generation-status'; grooveStatus.setAttribute('role', 'status');
          grooveStatus.textContent = 'Creates a MIDI-style drum clip on this track. Every kick, snare and hat remains individually editable in the piano roll.';
          grooveGenerate.addEventListener('click', () => {
            if (recorder.isRecording || anyTransportPlaying() || generationAbortController) { grooveStatus.textContent = 'Stop recording, playback or generation before creating a groove.'; return; }
            try {
              const beforeEdit = project;
              const generated = generateBeatPattern({
                id: 'beat-' + (globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36)),
                sourceId: selectedTrack.instrumentModuleId,
                bpm: project.tempoBpm,
                bars: Number(grooveBars.value),
                style: grooveStyle.value as BeatStyle,
                complexity: Number(grooveComplexity.value) as 0 | 1 | 2,
                swing: Number(grooveSwing.value),
                seed: Math.floor(Math.random() * 0x7fffffff),
              });
              project = addRecordingToProject(project, selectedTrack.id, generated.clip);
              projectHistory.commit(beforeEdit, project);
              void persistProject().then(() => {
                updateProjectUi();
                grooveStatus.textContent = 'Created ' + generated.steps.length + ' editable drum hits across ' + grooveBars.value + ' bars at ' + project.tempoBpm + ' BPM. Open the piano roll to edit individual hits.';
              }).catch(error => { grooveStatus.textContent = error instanceof Error ? error.message : 'Could not save generated groove.'; });
            } catch (error) {
              grooveStatus.textContent = error instanceof Error ? error.message : 'Could not generate groove.';
            }
          });
          grooveControls.append(grooveStyle, grooveBars, grooveComplexity, grooveSwing, grooveGenerate);
          aiGrooveControls.append(aiGrooveBars, aiGrooveQuantize, aiGrooveGenerate);
          groovePanel.append(grooveTitle, aiGroovePrompt, aiGrooveControls, aiGrooveStatus, grooveControls, grooveStatus);
          const promptLabel = document.createElement('label');
          promptLabel.className = 'instrument-control';
          const promptCaption = document.createElement('span'); promptCaption.textContent = 'KIT STYLE';
          const prompt = document.createElement('textarea'); prompt.rows = 2; prompt.maxLength = 2000;
          prompt.value = 'Punchy modern hip-hop drum kit, tight kick, crisp snare, bright hats, studio-recorded, dry and clean';
          promptLabel.append(promptCaption, prompt);
          const generate = document.createElement('button'); generate.type = 'button'; generate.className = 'transport-button';
          generate.textContent = selectedTrack.drumKitAssetIds ? 'Regenerate kit samples' : 'Generate 16-pad kit';
          const status = document.createElement('p'); status.className = 'ai-generation-status'; status.setAttribute('role', 'status');
          status.textContent = selectedTrack.drumKitAssetIds ? 'A generated kit is linked to this track and will reload with the project.' : 'Generate each pad as its own sample. Uses your configured audio-generation service.';
          generate.addEventListener('click', () => {
            const endpoint = aiServiceUrlInput.value.trim();
            const stylePrompt = prompt.value.trim();
            if (!endpoint) { status.textContent = 'Set the AI audio service URL in the AI Sampler panel first.'; return; }
            if (!stylePrompt) { status.textContent = 'Enter a kit style prompt first.'; return; }
            if (recorder.isRecording || anyTransportPlaying() || generationAbortController) return;
            const controller = new AbortController();
            generationAbortController = controller;
            generate.disabled = true;
            void (async () => {
              try {
                const kitId = 'drum-kit-' + (globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36));
                const existing = await instrumentLibrary.findExact('drum-pad', stylePrompt);
                if (existing) { status.textContent = 'An exact prompt match is already saved as “' + existing.instrument.name + '”. Choose it from Load saved drum kit instead of generating it again.'; return; }
                const generated = await generateDrumKit(
                  new HttpAudioGenerationProvider(endpoint), sampleAssets,
                  { id: kitId, kitName: selectedTrack.name + ' Kit', stylePrompt, pads: DEFAULT_DRUM_PADS, concurrency: 2 },
                  progress => { status.textContent = progress.message + ' · ' + progress.completedPads + '/' + progress.totalPads; },
                  controller.signal,
                );
                await instrumentLibrary.save(generated.instrument, ['generated', 'drum-kit']);
                const drumKitAssetIds: Record<string, string> = {};
                for (const zone of generated.instrument.zones) drumKitAssetIds[String(zone.rootNote)] = zone.assetId;
                const drumKitSampleZones = generated.instrument.zones.map(zone => ({ pitch: zone.rootNote, assetId: zone.assetId, lowVelocity: zone.lowVelocity, highVelocity: zone.highVelocity, roundRobinGroup: zone.roundRobinGroup }));
                const beforeEdit = project;
                project = updateProjectTrack(project, selectedTrack.id, { drumKitAssetIds, drumKitSampleZones });
                projectHistory.commit(beforeEdit, project);
                const track = project.tracks.find(item => item.id === selectedTrack.id);
                if (!track) throw new Error('Drum track disappeared while the kit was generating.');
                const resources = ensureTrackRuntime(track, false); resources.instrument.setInstrumentEnvelope(generated.instrument.envelope);
                if (audioReady) {
                  await resources.instrument.loadDrumKitSamples(generated.instrument.zones.map(zone => ({
                    pitch: zone.rootNote,
                    data: generated.assets.find(asset => asset.id === zone.assetId)!.data,
                  })));
                }
                await persistProject();
                await refreshAssetBrowser();
                status.textContent = 'Kit ready: ' + generated.instrument.zones.length + ' individually mapped drum samples. Try the pads above.';
                updateProjectUi();
              } catch (error) {
                status.textContent = error instanceof Error ? error.message : 'Drum kit generation failed.';
              } finally {
                generationAbortController = undefined;
                generate.disabled = false;
                updateProjectUi();
              }
            })();
          });
                    const libraryRow = document.createElement('div'); libraryRow.className = 'instrument-library-picker';
          const librarySelect = document.createElement('select'); librarySelect.setAttribute('aria-label', 'Saved drum kits');
          const libraryPlaceholder = document.createElement('option'); libraryPlaceholder.value = ''; libraryPlaceholder.textContent = 'Load saved drum kit…'; librarySelect.append(libraryPlaceholder);
          const libraryLoad = document.createElement('button'); libraryLoad.type = 'button'; libraryLoad.className = 'transport-button'; libraryLoad.textContent = 'Load'; libraryLoad.disabled = true;
          void instrumentLibrary.list('drum-pad').then(entries => { for (const entry of entries) { const option = document.createElement('option'); option.value = entry.instrument.id; option.textContent = entry.instrument.name; librarySelect.append(option); } libraryLoad.disabled = entries.length === 0; }).catch(error => { status.textContent = error instanceof Error ? error.message : 'Could not read instrument library.'; });
          librarySelect.addEventListener('change', () => { libraryLoad.disabled = !librarySelect.value; });
          libraryLoad.addEventListener('click', () => { void (async () => { try {
            const entry = await instrumentLibrary.load(librarySelect.value); if (!entry) throw new Error('Saved drum kit was not found.');
            const drumKitAssetIds: Record<string, string> = {}; for (const zone of entry.instrument.zones) drumKitAssetIds[String(zone.rootNote)] = zone.assetId;
            const beforeEdit = project; project = updateProjectTrack(project, selectedTrack.id, { drumKitAssetIds, instrumentEnvelope: entry.instrument.envelope }); projectHistory.commit(beforeEdit, project);
            const track = project.tracks.find(item => item.id === selectedTrack.id); if (!track) throw new Error('Drum track disappeared.');
            const resources = ensureTrackRuntime(track, false);
            if (audioReady) { const mapped = await Promise.all(entry.instrument.zones.map(async zone => { const asset = await sampleAssets.load(zone.assetId); if (!asset) throw new Error('Missing saved sample: ' + zone.assetId); return { pitch: zone.rootNote, data: asset.data }; })); await resources.instrument.loadDrumKitSamples(mapped); }
            await persistProject(); status.textContent = 'Loaded saved drum kit: ' + entry.instrument.name; updateProjectUi();
          } catch (error) { status.textContent = error instanceof Error ? error.message : 'Could not load saved drum kit.'; } })(); });
          libraryRow.append(librarySelect, libraryLoad);
builder.append(builderTitle, groovePanel, promptLabel, generate, libraryRow, status);
          instrumentEditor.append(builder);
        }
        if (selectedTrack.instrumentType === 'piano') {
          const builder = document.createElement('section'); builder.className = 'drum-kit-builder keyboard-instrument-builder';
          const heading = document.createElement('h4'); heading.textContent = '✧ Generate a sampled keyboard instrument';
          const nameInput = document.createElement('input'); nameInput.type = 'text'; nameInput.maxLength = 120; nameInput.value = selectedTrack.name + ' Custom'; nameInput.placeholder = 'Instrument name';
          const prompt = document.createElement('textarea'); prompt.rows = 2; prompt.maxLength = 2000;
          prompt.value = 'Warm felt grand piano, intimate close-miked recording, soft hammer attack, rich natural sustain, realistic acoustic character';
          const generate = document.createElement('button'); generate.type = 'button'; generate.className = 'transport-button';
          generate.textContent = selectedTrack.keyboardSampleAssetIds ? 'Regenerate keyboard samples' : 'Generate sampled instrument';
          const status = document.createElement('p'); status.className = 'ai-generation-status'; status.setAttribute('role', 'status');
          status.textContent = selectedTrack.keyboardSampleAssetIds ? 'Generated keyboard samples are linked to this project track.' : 'Creates ten closely spaced notes with three velocity layers for more consistent tone across the keyboard.';
          generate.addEventListener('click', () => {
            const endpoint = aiServiceUrlInput.value.trim();
            if (!prompt.value.trim()) { status.textContent = 'Enter an instrument prompt.'; return; }
            if (recorder.isRecording || anyTransportPlaying() || generationAbortController) return;
            const controller = new AbortController(); generationAbortController = controller; generate.disabled = true;
            void (async () => {
              try {
                const existing = await instrumentLibrary.findExact('keyboard', prompt.value.trim());
                if (existing) {
                  const instrument = existing.instrument;
                  const keyboardSampleAssetIds: Record<string, string> = {};
                  for (const zone of instrument.zones) if (!keyboardSampleAssetIds[String(zone.rootNote)] || zone.lowVelocity <= 1) keyboardSampleAssetIds[String(zone.rootNote)] = zone.assetId;
                  const keyboardSampleZones = instrument.zones.map(zone => ({ rootNote: zone.rootNote, lowNote: zone.lowNote, highNote: zone.highNote, assetId: zone.assetId, lowVelocity: zone.lowVelocity, highVelocity: zone.highVelocity, articulation: zone.articulation === 'attack' ? 'attack' as const : 'sustain' as const, roundRobinGroup: zone.roundRobinGroup, loopStartSeconds: zone.loopStartSeconds, loopEndSeconds: zone.loopEndSeconds }));
                  const beforeEdit = project; project = updateProjectTrack(project, selectedTrack.id, { keyboardSampleAssetIds, keyboardSampleZones, instrumentEnvelope: instrument.envelope }); projectHistory.commit(beforeEdit, project);
                  const track = project.tracks.find(item => item.id === selectedTrack.id); if (!track) throw new Error('Keyboard track disappeared.');
                  const resources = ensureTrackRuntime(track, false);
                  if (audioReady) {
                    const mapped = await Promise.all(instrument.zones.map(async zone => { const asset = await sampleAssets.load(zone.assetId); if (!asset) throw new Error('Missing saved sample: ' + zone.assetId); return { rootNote: zone.rootNote, lowNote: zone.lowNote, highNote: zone.highNote, loopStartSeconds: zone.loopStartSeconds, loopEndSeconds: zone.loopEndSeconds, lowVelocity: zone.lowVelocity, highVelocity: zone.highVelocity, articulation: zone.articulation === 'attack' ? 'attack' as const : 'sustain' as const, roundRobinGroup: zone.roundRobinGroup, data: asset.data }; }));
                    await resources.instrument.loadKeyboardSamples(mapped);
                  }
                  await persistProject(); status.textContent = 'Reused saved keyboard “' + instrument.name + '” — no samples regenerated.'; updateProjectUi(); return;
                }
                if (!endpoint || !nameInput.value.trim()) throw new Error('Set the AI audio service URL and enter an instrument name to generate new samples.');
                const generated = await generateKeyboardInstrument(new HttpAudioGenerationProvider(endpoint), sampleAssets,
                  { id: 'keyboard-' + (globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36)), name: nameInput.value.trim(), prompt: prompt.value.trim(), velocityLayers: 3 },
                  progress => { status.textContent = progress.message + ' · ' + progress.completed + '/' + progress.total; }, controller.signal);
                await instrumentLibrary.save(generated.instrument, ['generated', 'keyboard']);
                const keyboardSampleAssetIds: Record<string, string> = {};
                for (const zone of generated.instrument.zones) if (!keyboardSampleAssetIds[String(zone.rootNote)] || zone.lowVelocity <= 1) keyboardSampleAssetIds[String(zone.rootNote)] = zone.assetId;
                const keyboardSampleZones = generated.instrument.zones.map(zone => ({ rootNote: zone.rootNote, lowNote: zone.lowNote, highNote: zone.highNote, assetId: zone.assetId, lowVelocity: zone.lowVelocity, highVelocity: zone.highVelocity, articulation: zone.articulation === 'attack' ? 'attack' as const : 'sustain' as const, roundRobinGroup: zone.roundRobinGroup, loopStartSeconds: zone.loopStartSeconds, loopEndSeconds: zone.loopEndSeconds }));
                const beforeEdit = project; project = updateProjectTrack(project, selectedTrack.id, { keyboardSampleAssetIds, keyboardSampleZones, instrumentEnvelope: generated.instrument.envelope }); projectHistory.commit(beforeEdit, project);
                const track = project.tracks.find(item => item.id === selectedTrack.id); if (!track) throw new Error('Keyboard track disappeared while samples were generating.');
                const resources = ensureTrackRuntime(track, false);
                if (audioReady) await resources.instrument.loadKeyboardSamples(generated.instrument.zones.map(zone => ({ rootNote: zone.rootNote, lowNote: zone.lowNote, highNote: zone.highNote, loopStartSeconds: zone.loopStartSeconds, loopEndSeconds: zone.loopEndSeconds, lowVelocity: zone.lowVelocity, highVelocity: zone.highVelocity, articulation: zone.articulation === 'attack' ? 'attack' as const : 'sustain' as const, roundRobinGroup: zone.roundRobinGroup, data: generated.assets.find(asset => asset.id === zone.assetId)!.data })));
                await persistProject(); await refreshAssetBrowser();
                status.textContent = 'Instrument ready: ten sampled pitches with three velocity layers mapped across the keyboard.'; updateProjectUi();
              } catch (error) { status.textContent = error instanceof Error ? error.message : 'Keyboard instrument generation failed.'; }
              finally { generationAbortController = undefined; generate.disabled = false; updateProjectUi(); }
            })();
          });
                    const libraryRow = document.createElement('div'); libraryRow.className = 'instrument-library-picker';
          const librarySelect = document.createElement('select'); librarySelect.setAttribute('aria-label', 'Saved keyboard instruments');
          const libraryPlaceholder = document.createElement('option'); libraryPlaceholder.value = ''; libraryPlaceholder.textContent = 'Load saved keyboard…'; librarySelect.append(libraryPlaceholder);
          const libraryLoad = document.createElement('button'); libraryLoad.type = 'button'; libraryLoad.className = 'transport-button'; libraryLoad.textContent = 'Load'; libraryLoad.disabled = true;
          void instrumentLibrary.list('keyboard').then(entries => { for (const entry of entries) { const option = document.createElement('option'); option.value = entry.instrument.id; option.textContent = entry.instrument.name; librarySelect.append(option); } libraryLoad.disabled = entries.length === 0; }).catch(error => { status.textContent = error instanceof Error ? error.message : 'Could not read instrument library.'; });
          librarySelect.addEventListener('change', () => { libraryLoad.disabled = !librarySelect.value; });
          libraryLoad.addEventListener('click', () => { void (async () => { try {
            const entry = await instrumentLibrary.load(librarySelect.value); if (!entry) throw new Error('Saved keyboard instrument was not found.');
            const keyboardSampleAssetIds: Record<string, string> = {}; for (const zone of entry.instrument.zones) if (!keyboardSampleAssetIds[String(zone.rootNote)] || zone.lowVelocity <= 1) keyboardSampleAssetIds[String(zone.rootNote)] = zone.assetId;
            const keyboardSampleZones = entry.instrument.zones.map(zone => ({ rootNote: zone.rootNote, assetId: zone.assetId, lowVelocity: zone.lowVelocity, highVelocity: zone.highVelocity, articulation: zone.articulation === 'attack' ? 'attack' as const : 'sustain' as const, roundRobinGroup: zone.roundRobinGroup }));
            const beforeEdit = project; project = updateProjectTrack(project, selectedTrack.id, { keyboardSampleAssetIds, keyboardSampleZones }); projectHistory.commit(beforeEdit, project);
            const track = project.tracks.find(item => item.id === selectedTrack.id); if (!track) throw new Error('Keyboard track disappeared.');
            const resources = ensureTrackRuntime(track, false);
            if (audioReady) { const mapped = await Promise.all(entry.instrument.zones.map(async zone => { const asset = await sampleAssets.load(zone.assetId); if (!asset) throw new Error('Missing saved sample: ' + zone.assetId); return { rootNote: zone.rootNote, lowVelocity: zone.lowVelocity, highVelocity: zone.highVelocity, articulation: zone.articulation === 'attack' ? 'attack' as const : 'sustain' as const, roundRobinGroup: zone.roundRobinGroup, data: asset.data }; })); await resources.instrument.loadKeyboardSamples(mapped); }
            await persistProject(); status.textContent = 'Loaded saved keyboard: ' + entry.instrument.name; updateProjectUi();
          } catch (error) { status.textContent = error instanceof Error ? error.message : 'Could not load saved keyboard.'; } })(); });
          libraryRow.append(librarySelect, libraryLoad);

          builder.append(heading, nameInput, prompt, generate, libraryRow, status); instrumentEditor.append(builder);
        }

      } else {
        const title = document.createElement('h3'); title.textContent = 'Sampler instrument';
        const description = document.createElement('p'); description.textContent = selectedTrack.sampleFileName ? 'Sample loaded: ' + selectedTrack.sampleFileName : 'Choose a sound from Assets or generate one with AI sampler.';
        instrumentEditor.append(title, description);
      }
      if (selectedTrack) {
          const builder = document.createElement('section'); builder.className = 'drum-kit-builder keyboard-instrument-builder';
          const heading = document.createElement('h4'); heading.textContent = '✧ Generate sampled guitar strings for this track';
          const nameInput = document.createElement('input'); nameInput.type = 'text'; nameInput.maxLength = 120; nameInput.value = selectedTrack.name + ' Guitar'; nameInput.placeholder = 'Instrument name';
          const prompt = document.createElement('textarea'); prompt.rows = 2; prompt.maxLength = 2000;
          prompt.value = 'Warm, expressive electric guitar, natural pick attack, clear string identity, dry studio recording';
          const generate = document.createElement('button'); generate.type = 'button'; generate.className = 'transport-button';
          generate.textContent = selectedTrack.frettedSampleAssetIds ? 'Regenerate guitar strings for this track' : 'Generate guitar strings for this track';
          const status = document.createElement('p'); status.className = 'ai-generation-status'; status.setAttribute('role', 'status');
          status.textContent = selectedTrack.frettedSampleAssetIds ? 'A sampled guitar string bank is assigned to ' + selectedTrack.name + '. Select this track before playing the Guitar controller.' : 'Creates a velocity-sensitive, round-robin six-string sample bank and assigns it to ' + selectedTrack.name + '. Play it from the Guitar tab.';
          generate.addEventListener('click', () => {
            const endpoint = aiServiceUrlInput.value.trim();
            if (!prompt.value.trim()) { status.textContent = 'Enter an instrument prompt.'; return; }
            if (recorder.isRecording || anyTransportPlaying() || generationAbortController) return;
            const controller = new AbortController(); generationAbortController = controller; generate.disabled = true;
            void (async () => {
              try {
                const existing = await instrumentLibrary.findExact('fretted', prompt.value.trim());
                if (existing) {
                  const instrument = existing.instrument;
                  const frettedSampleAssetIds: Record<string, string> = {};
                  for (const zone of instrument.zones) if (!frettedSampleAssetIds[String(zone.rootNote)] || zone.lowVelocity <= 1) frettedSampleAssetIds[String(zone.rootNote)] = zone.assetId;
                  const frettedSampleZones = instrument.zones.map(zone => ({ rootNote: zone.rootNote, lowNote: zone.lowNote, highNote: zone.highNote, assetId: zone.assetId, lowVelocity: zone.lowVelocity, highVelocity: zone.highVelocity, roundRobinGroup: zone.roundRobinGroup }));
                  const beforeEdit = project; project = updateProjectTrack(project, selectedTrack.id, { frettedSampleAssetIds, frettedSampleZones, instrumentEnvelope: instrument.envelope }); projectHistory.commit(beforeEdit, project);
                  const track = project.tracks.find(item => item.id === selectedTrack.id); if (!track) throw new Error('Guitar track disappeared.');
                  const resources = ensureTrackRuntime(track, false);
                  if (audioReady) {
                    const mapped = await Promise.all(instrument.zones.map(async zone => { const asset = await sampleAssets.load(zone.assetId); if (!asset) throw new Error('Missing saved sample: ' + zone.assetId); return { rootNote: zone.rootNote, lowNote: zone.lowNote, highNote: zone.highNote, lowVelocity: zone.lowVelocity, highVelocity: zone.highVelocity, roundRobinGroup: zone.roundRobinGroup, data: asset.data }; }));
                    await resources.instrument.loadFrettedSamples(mapped);
                  }
                  await persistProject(); status.textContent = 'Reused saved guitar “' + instrument.name + '” — no samples regenerated.'; updateProjectUi(); return;
                }
                if (!endpoint || !nameInput.value.trim()) throw new Error('Set the AI audio service URL and enter an instrument name to generate new samples.');
                const generated = await generateFrettedInstrument(new HttpAudioGenerationProvider(endpoint), sampleAssets,
                  { id: 'fretted-' + (globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36)), name: nameInput.value.trim(), prompt: prompt.value.trim() },
                  progress => { status.textContent = progress.message + ' · ' + progress.completed + '/' + progress.total; }, controller.signal);
                await instrumentLibrary.save(generated.instrument, ['generated', 'fretted']);
                const frettedSampleAssetIds: Record<string, string> = {};
                for (const zone of generated.instrument.zones) if (!frettedSampleAssetIds[String(zone.rootNote)] || zone.lowVelocity <= 1) frettedSampleAssetIds[String(zone.rootNote)] = zone.assetId;
                const frettedSampleZones = generated.instrument.zones.map(zone => ({ rootNote: zone.rootNote, lowNote: zone.lowNote, highNote: zone.highNote, assetId: zone.assetId, lowVelocity: zone.lowVelocity, highVelocity: zone.highVelocity, roundRobinGroup: zone.roundRobinGroup }));
                const beforeEdit = project; project = updateProjectTrack(project, selectedTrack.id, { frettedSampleAssetIds, frettedSampleZones, instrumentEnvelope: generated.instrument.envelope }); projectHistory.commit(beforeEdit, project);
                const track = project.tracks.find(item => item.id === selectedTrack.id); if (!track) throw new Error('Guitar track disappeared while samples were generating.');
                const resources = ensureTrackRuntime(track, false);
                if (audioReady) await resources.instrument.loadFrettedSamples(generated.instrument.zones.map(zone => ({ rootNote: zone.rootNote, lowNote: zone.lowNote, highNote: zone.highNote, lowVelocity: zone.lowVelocity, highVelocity: zone.highVelocity, roundRobinGroup: zone.roundRobinGroup, data: generated.assets.find(asset => asset.id === zone.assetId)!.data })));
                await persistProject(); await refreshAssetBrowser();
                status.textContent = 'Guitar ready: six open strings mapped across the fretboard.'; updateProjectUi();
              } catch (error) { status.textContent = error instanceof Error ? error.message : 'Fretted instrument generation failed.'; }
              finally { generationAbortController = undefined; generate.disabled = false; updateProjectUi(); }
            })();
          });
          const libraryRow = document.createElement('div'); libraryRow.className = 'instrument-library-picker';
          const librarySelect = document.createElement('select'); librarySelect.setAttribute('aria-label', 'Saved guitars');
          const libraryPlaceholder = document.createElement('option'); libraryPlaceholder.value = ''; libraryPlaceholder.textContent = 'Load saved guitar…'; librarySelect.append(libraryPlaceholder);
          const libraryLoad = document.createElement('button'); libraryLoad.type = 'button'; libraryLoad.className = 'transport-button'; libraryLoad.textContent = 'Load'; libraryLoad.disabled = true;
          void instrumentLibrary.list('fretted').then(entries => { for (const entry of entries) { const option = document.createElement('option'); option.value = entry.instrument.id; option.textContent = entry.instrument.name; librarySelect.append(option); } libraryLoad.disabled = entries.length === 0; }).catch(error => { status.textContent = error instanceof Error ? error.message : 'Could not read instrument library.'; });
          librarySelect.addEventListener('change', () => { libraryLoad.disabled = !librarySelect.value; });
          libraryLoad.addEventListener('click', () => { void (async () => { try {
            const entry = await instrumentLibrary.load(librarySelect.value); if (!entry) throw new Error('Saved guitar was not found.');
            const frettedSampleAssetIds: Record<string, string> = {}; for (const zone of entry.instrument.zones) if (!frettedSampleAssetIds[String(zone.rootNote)] || zone.lowVelocity <= 1) frettedSampleAssetIds[String(zone.rootNote)] = zone.assetId;
            const frettedSampleZones = entry.instrument.zones.map(zone => ({ rootNote: zone.rootNote, assetId: zone.assetId, lowVelocity: zone.lowVelocity, highVelocity: zone.highVelocity, roundRobinGroup: zone.roundRobinGroup }));
            const beforeEdit = project; project = updateProjectTrack(project, selectedTrack.id, { frettedSampleAssetIds, frettedSampleZones, instrumentEnvelope: entry.instrument.envelope }); projectHistory.commit(beforeEdit, project);
            const track = project.tracks.find(item => item.id === selectedTrack.id); if (!track) throw new Error('Guitar track disappeared.');
            const resources = ensureTrackRuntime(track, false);
            if (audioReady) { const mapped = await Promise.all(entry.instrument.zones.map(async zone => { const asset = await sampleAssets.load(zone.assetId); if (!asset) throw new Error('Missing saved sample: ' + zone.assetId); return { rootNote: zone.rootNote, lowVelocity: zone.lowVelocity, highVelocity: zone.highVelocity, roundRobinGroup: zone.roundRobinGroup, data: asset.data }; })); await resources.instrument.loadFrettedSamples(mapped); }
            await persistProject(); status.textContent = 'Loaded saved guitar: ' + entry.instrument.name; updateProjectUi();
          } catch (error) { status.textContent = error instanceof Error ? error.message : 'Could not load saved guitar.'; } })(); });
          libraryRow.append(librarySelect, libraryLoad);
          builder.append(heading, nameInput, prompt, generate, libraryRow, status); instrumentEditor.append(builder);
      }
    }
    playButton.disabled = !selectedTrack;
    trackName.textContent = selectedTrack
      ? selectedTrack.name + ' · ' + getInstrumentLabel(selectedTrack.instrumentType)
      : 'No instrument track selected';

    trackSelect.replaceChildren();
    for (const track of [...project.tracks].sort((a, b) => a.order - b.order)) {
      const option = document.createElement('option');
      option.value = track.id;
      option.textContent = track.name + ' · ' + getInstrumentLabel(track.instrumentType);
      trackSelect.append(option);
    }
    trackSelect.value = selectedTrack?.id ?? '';
    trackList.replaceChildren();
    for (const track of [...project.tracks].sort((a, b) => a.order - b.order)) {
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'track-row' + (track.id === project.activeTrackId ? ' is-selected' : '');
      row.setAttribute('role', 'listitem');
      row.setAttribute('aria-pressed', String(track.id === project.activeTrackId));
      const main = document.createElement('span'); main.className = 'track-row-main';
      const name = document.createElement('strong'); name.textContent = track.name;
      const type = document.createElement('small'); type.textContent = getInstrumentLabel(track.instrumentType);
      main.append(name, type);
      const state = document.createElement('span'); state.className = 'track-row-state';
      state.textContent = track.armed ? '● REC ARMED' : track.muted ? 'MUTED' : track.solo ? 'SOLO' : 'READY';
      row.append(main, state);
      row.disabled = recorder.isRecording;
      row.addEventListener('click', () => {
        if (recorder.isRecording || track.id === project.activeTrackId) return;
        resourceFor(project.activeTrackId)?.instrument.stopAudition();
        project = setActiveProjectTrack(project, track.id);
        selectedClipId = undefined; selectedClip = undefined; selectedPianoNote = undefined;
        updateProjectUi(); void persistProject();
      });
      trackList.append(row);
    }
    const hasTrack = Boolean(selectedTrack);
    recordStartButton.disabled = !persistenceReady || !selectedTrack?.armed || recorder.isRecording;
    deleteTrackButton.disabled = !hasTrack || recorder.isRecording || anyTransportPlaying();
    trackSelect.disabled = recorder.isRecording || !hasTrack;
    armTrackButton.textContent = selectedTrack?.armed ? '● Record armed' : 'Arm for recording';
    muteTrackButton.textContent = selectedTrack?.muted ? 'Unmute' : 'Mute';
    soloTrackButton.textContent = selectedTrack?.solo ? 'Unsolo' : 'Solo';
    trackVolumeInput.value = String(selectedTrack?.volume ?? 0.8);
    trackPanInput.value = String(selectedTrack?.pan ?? 0);
    trackEffectList.replaceChildren();
    addDelayEffectButton.disabled = !selectedTrack || recorder.isRecording;
    addReverbEffectButton.disabled = !selectedTrack || recorder.isRecording;
    if (selectedTrack) selectedTrack.effects.forEach((config, index) => {
      const card = document.createElement('div'); card.className = 'track-effect-card';
      const heading = document.createElement('div'); heading.className = 'track-effect-heading';
      const title = document.createElement('strong'); title.textContent = config.type === 'delay' ? 'Stereo Delay' : 'Algorithmic Reverb';
      const enabled = document.createElement('input'); enabled.type = 'checkbox'; enabled.checked = config.enabled; enabled.setAttribute('aria-label', 'Enable effect');
      enabled.addEventListener('change', () => {
        const current = activeTrack(); if (!current) return;
        project = updateProjectTrack(project, current.id, { effects: current.effects.map(item => item.id === config.id ? { ...item, enabled: enabled.checked } : item) });
        void syncTrackEffects(activeTrack()!).then(() => persistProject()); updateProjectUi();
      });
      const move = (delta: number) => {
        const current = activeTrack(); if (!current) return;
        const list = [...current.effects]; const target = index + delta;
        [list[index], list[target]] = [list[target]!, list[index]!];
        project = updateProjectTrack(project, current.id, { effects: list });
        void syncTrackEffects(activeTrack()!).then(() => persistProject()); updateProjectUi();
      };
      const up = document.createElement('button'); up.type = 'button'; up.className = 'transport-button'; up.textContent = '↑'; up.disabled = index === 0; up.addEventListener('click', () => move(-1));
      const down = document.createElement('button'); down.type = 'button'; down.className = 'transport-button'; down.textContent = '↓'; down.disabled = index === selectedTrack.effects.length - 1; down.addEventListener('click', () => move(1));
      const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'transport-button'; remove.textContent = 'Remove';
      remove.addEventListener('click', () => {
        const current = activeTrack(); if (!current) return;
        project = updateProjectTrack(project, current.id, { effects: current.effects.filter(item => item.id !== config.id) });
        void syncTrackEffects(activeTrack()!).then(() => persistProject()); updateProjectUi();
      });
      heading.append(title, enabled, up, down, remove); card.append(heading);
      const defaults: Record<string, number> = config.type === 'delay' ? { mix: 0.3, time: 0.35, feedback: 0.25 } : { mix: 0.25, decay: 2.2 };
      const params = config.type === 'delay'
        ? [{ id: 'mix', label: 'Wet mix', min: 0, max: 1, step: 0.01 }, { id: 'time', label: 'Time', min: 0.01, max: 2, step: 0.01 }, { id: 'feedback', label: 'Feedback', min: 0, max: 0.85, step: 0.01 }]
        : [{ id: 'mix', label: 'Wet mix', min: 0, max: 1, step: 0.01 }, { id: 'decay', label: 'Decay', min: 0.1, max: 8, step: 0.1 }];
      for (const param of params) {
        const label = document.createElement('label'); label.className = 'effect-parameter';
        const caption = document.createElement('span'); caption.textContent = param.label;
        const input = document.createElement('input'); input.type = 'range'; input.min = String(param.min); input.max = String(param.max); input.step = String(param.step); input.value = String(config.parameters[param.id] ?? defaults[param.id]);
        input.addEventListener('input', () => {
          const current = activeTrack(); if (!current) return;
          const effects = current.effects.map(item => item.id === config.id ? { ...item, parameters: { ...item.parameters, [param.id]: Number(input.value) } } : item);
          project = updateProjectTrack(project, current.id, { effects });
          resourceFor(current.id)?.effects.get(config.id)?.setParameter(param.id, Number(input.value), performance.now() / 1000);
        });
        input.addEventListener('change', () => { void persistProject(); });
        label.append(caption, input); card.append(label);
      }
      trackEffectList.append(card);
    });
    {
      const returns = document.createElement('section'); returns.className = 'shared-send-controls';
      const heading = document.createElement('strong'); heading.textContent = 'SHARED RETURN EFFECTS · PROJECT';
      returns.append(heading);
      const parameters = [
        { id: 'delay-time', label: 'Delay time', min: 0.01, max: 2, step: 0.01, value: project.sharedReturns.delay.time },
        { id: 'delay-feedback', label: 'Delay feedback', min: 0, max: 0.85, step: 0.01, value: project.sharedReturns.delay.feedback },
        { id: 'reverb-decay', label: 'Reverb decay', min: 0.1, max: 8, step: 0.1, value: project.sharedReturns.reverb.decay },
      ] as const;
      for (const parameter of parameters) {
        const label = document.createElement('label'); label.className = 'effect-parameter';
        const caption = document.createElement('span'); caption.textContent = parameter.label;
        const input = document.createElement('input'); input.type = 'range';
        input.min = String(parameter.min); input.max = String(parameter.max); input.step = String(parameter.step); input.value = String(parameter.value);
        input.addEventListener('input', () => {
          const next: SharedReturnSettings = {
            delay: {
              time: parameter.id === 'delay-time' ? Number(input.value) : project.sharedReturns.delay.time,
              feedback: parameter.id === 'delay-feedback' ? Number(input.value) : project.sharedReturns.delay.feedback,
            },
            reverb: { decay: parameter.id === 'reverb-decay' ? Number(input.value) : project.sharedReturns.reverb.decay },
          };
          project = updateProjectSharedReturns(project, next);
          applySharedReturnSettings();
        });
        input.addEventListener('change', () => { void persistProject(); });
        label.append(caption, input); returns.append(label);
      }
      trackEffectList.append(returns);
    }
    if (selectedTrack) {
      const sends = document.createElement('section'); sends.className = 'shared-send-controls';
      const heading = document.createElement('strong'); heading.textContent = 'SHARED SENDS · POST-TRACK';
      sends.append(heading);
      for (const send of [{ id: 'delay', label: 'Shared delay' }, { id: 'reverb', label: 'Shared reverb' }] as const) {
        const label = document.createElement('label'); label.className = 'effect-parameter';
        const caption = document.createElement('span'); caption.textContent = send.label;
        const input = document.createElement('input'); input.type = 'range'; input.min = '0'; input.max = '1'; input.step = '0.01'; input.value = String(selectedTrack.sends[send.id]);
        input.addEventListener('input', () => {
          const current = activeTrack(); if (!current) return;
          project = updateProjectTrack(project, current.id, { sends: { ...current.sends, [send.id]: Number(input.value) } });
          applyTrackMix();
        });
        input.addEventListener('change', () => { void persistProject(); });
        label.append(caption, input); sends.append(label);
      }
      trackEffectList.append(sends);
    }
    armTrackButton.disabled = !hasTrack || recorder.isRecording;
    muteTrackButton.disabled = !hasTrack || recorder.isRecording;
    soloTrackButton.disabled = !hasTrack || recorder.isRecording;
    trackVolumeInput.disabled = !hasTrack || recorder.isRecording;
    trackPanInput.disabled = !hasTrack || recorder.isRecording;
    trackSelect.disabled = recorder.isRecording || !hasTrack;
    newInstrumentTypeSelect.disabled = recorder.isRecording;
    sampleImportRow.hidden = selectedTrack?.instrumentType !== 'sampler';
    samplerEditor.hidden = selectedTrack?.instrumentType !== 'sampler';
    const samplerSettings = selectedTrack?.samplerSettings ?? DEFAULT_SAMPLER_SETTINGS;
    const samplerResources = selectedTrack ? resourceFor(selectedTrack.id) : undefined;
    const samplerLoaded = samplerResources?.instrument.hasSample === true;
    const mappedZones = selectedTrack?.samplerSampleZones ?? [];
    const zoneOverlaps = findSampleZoneOverlaps(mappedZones);
    const zoneSummary = mappedZones.length
      ? mappedZones.length + ' mapped zone(s) · ' + mappedZones.map(zone => 'root ' + zone.rootNote + ' [' + (zone.lowNote ?? 0) + '–' + (zone.highNote ?? 127) + '] vel ' + zone.lowVelocity + '–' + zone.highVelocity).join(' · ')
      : 'No mapped zones · legacy single-sample projects are supported.';
    samplerZoneSummary.textContent = zoneOverlaps.length
      ? zoneSummary + ' · ⚠ ' + zoneOverlaps.length + ' overlapping mapping pair(s): ' + zoneOverlaps.slice(0, 3).map(overlap => 'zones ' + (overlap.firstIndex + 1) + '/' + (overlap.secondIndex + 1) + ' keys ' + overlap.keyRange[0] + '–' + overlap.keyRange[1] + ', vel ' + overlap.velocityRange[0] + '–' + overlap.velocityRange[1]).join(' · ') + (zoneOverlaps.length > 3 ? ' · +' + (zoneOverlaps.length - 3) + ' more' : '')
      : zoneSummary;
    samplerZoneMap.replaceChildren();
    if (mappedZones.length) {
      const chart = document.createElement('div');
      chart.className = 'sampler-zone-map-chart';
      const keyRuler = document.createElement('div');
      keyRuler.className = 'sampler-zone-map-ruler';
      for (const mark of [0, 24, 48, 72, 96, 120, 127]) {
        const tick = document.createElement('span');
        tick.textContent = String(mark);
        tick.style.left = (mark / 127 * 100) + '%';
        keyRuler.append(tick);
      }
      const velocityAxis = document.createElement('div');
      velocityAxis.className = 'sampler-zone-map-velocity-axis';
      for (const mark of [127, 96, 64, 32, 1]) {
        const tick = document.createElement('span');
        tick.textContent = String(mark);
        tick.style.top = ((127 - mark) / 127 * 100) + '%';
        velocityAxis.append(tick);
      }
      const plot = document.createElement('div');
      plot.className = 'sampler-zone-map-plot';
      plot.setAttribute('aria-label', 'Horizontal axis is MIDI key 0 to 127; vertical axis is velocity 1 to 127.');
      mappedZones.forEach((zone, index) => {
        const low = zone.lowNote ?? 0, high = zone.highNote ?? 127;
        const lowVelocity = zone.lowVelocity ?? 1, highVelocity = zone.highVelocity ?? 127;
        const rect = document.createElement('button');
        rect.type = 'button';
        rect.className = 'sampler-zone-map-zone' + (index === selectedSamplerZoneIndex ? ' is-selected' : '');
        rect.style.left = (low / 128 * 100) + '%';
        rect.style.width = ((high - low + 1) / 128 * 100) + '%';
        rect.style.top = ((127 - highVelocity) / 127 * 100) + '%';
        rect.style.height = ((highVelocity - lowVelocity + 1) / 127 * 100) + '%';
        rect.setAttribute('aria-label', 'Select zone ' + (index + 1) + ', MIDI keys ' + low + ' to ' + high + ', velocity ' + lowVelocity + ' to ' + highVelocity + ', root ' + zone.rootNote);
        rect.setAttribute('aria-pressed', String(index === selectedSamplerZoneIndex));
        rect.title = 'Zone ' + (index + 1) + ' · keys ' + low + '–' + high + ' · velocity ' + lowVelocity + '–' + highVelocity;
        rect.addEventListener('click', () => {
          if (selectedSamplerZoneIndex === index) return;
          selectedSamplerZoneIndex = index;
          updateProjectUi();
        });
        if (index === selectedSamplerZoneIndex) {
          let dragEdge: 'left' | 'right' | 'top' | 'bottom' | undefined;
          const addBoundaryHandle = (edge: 'left' | 'right' | 'top' | 'bottom') => {
            const handle = document.createElement('span');
            handle.className = 'sampler-zone-map-handle is-' + edge;
            handle.setAttribute('aria-hidden', 'true');
            handle.addEventListener('pointerdown', event => {
              event.preventDefault();
              event.stopPropagation();
              dragEdge = edge;
              rect.setPointerCapture(event.pointerId);
              rect.classList.add('is-dragging');
            });
            rect.append(handle);
          };
          addBoundaryHandle('left');
          addBoundaryHandle('right');
          addBoundaryHandle('top');
          addBoundaryHandle('bottom');
          rect.addEventListener('pointermove', event => {
            if (!dragEdge || !rect.hasPointerCapture(event.pointerId)) return;
            const bounds = plot.getBoundingClientRect();
            const key = Math.max(0, Math.min(127, Math.round((event.clientX - bounds.left) / bounds.width * 128)));
            const velocity = Math.max(1, Math.min(127, Math.round(127 - (event.clientY - bounds.top) / bounds.height * 127)));
            let nextLow = Number(samplerEditLow.value), nextHigh = Number(samplerEditHigh.value);
            let nextLowVelocity = Number(samplerEditLowVelocity.value), nextHighVelocity = Number(samplerEditHighVelocity.value);
            if (dragEdge === 'left') nextLow = Math.min(key, nextHigh, Number(samplerEditRoot.value));
            if (dragEdge === 'right') nextHigh = Math.max(key, nextLow, Number(samplerEditRoot.value));
            if (dragEdge === 'bottom') nextLowVelocity = Math.min(velocity, nextHighVelocity);
            if (dragEdge === 'top') nextHighVelocity = Math.max(velocity, nextLowVelocity);
            samplerEditLow.value = String(nextLow);
            samplerEditHigh.value = String(nextHigh);
            samplerEditLowVelocity.value = String(nextLowVelocity);
            samplerEditHighVelocity.value = String(nextHighVelocity);
            rect.style.left = (nextLow / 128 * 100) + '%';
            rect.style.width = ((nextHigh - nextLow + 1) / 128 * 100) + '%';
            rect.style.top = ((127 - nextHighVelocity) / 127 * 100) + '%';
            rect.style.height = ((nextHighVelocity - nextLowVelocity + 1) / 127 * 100) + '%';
            rect.setAttribute('aria-label', 'Zone ' + (index + 1) + ', MIDI keys ' + nextLow + ' to ' + nextHigh + ', velocity ' + nextLowVelocity + ' to ' + nextHighVelocity + ', root ' + zone.rootNote);
          });
          const finishBoundaryDrag = (event: PointerEvent) => {
            if (!dragEdge) return;
            dragEdge = undefined;
            rect.classList.remove('is-dragging');
            if (rect.hasPointerCapture(event.pointerId)) rect.releasePointerCapture(event.pointerId);
            samplerZoneApply.click();
          };
          rect.addEventListener('pointerup', finishBoundaryDrag);
          rect.addEventListener('pointercancel', finishBoundaryDrag);
        }
        const label = document.createElement('span');
        label.className = 'sampler-zone-map-zone-label';
        label.textContent = 'Z' + (index + 1);
        const root = document.createElement('span');
        root.className = 'sampler-zone-map-root';
        root.style.left = ((zone.rootNote - low + 0.5) / (high - low + 1) * 100) + '%';
        rect.append(label, root);
        plot.append(rect);
      });
      chart.append(keyRuler, velocityAxis, plot);
      samplerZoneMap.append(chart);
      const caption = document.createElement('p');
      caption.className = 'sampler-zone-map-caption';
      caption.textContent = 'MIDI key →   ·   Velocity 1 (bottom) to 127 (top)   ·   White line marks each zone root note';
      samplerZoneMap.append(caption);
    } else {
      const empty = document.createElement('p');
      empty.className = 'sampler-hint';
      empty.textContent = 'Import mapped samples to see their key and velocity ranges.';
      samplerZoneMap.append(empty);
    }
    if (selectedSamplerZoneIndex >= mappedZones.length) selectedSamplerZoneIndex = Math.max(0, mappedZones.length - 1);
    samplerZoneSelect.replaceChildren();
    mappedZones.forEach((zone, index) => {
      const option = document.createElement('option');
      option.value = String(index);
      option.textContent = 'Zone ' + (index + 1) + ' · root ' + zone.rootNote + ' · keys ' + (zone.lowNote ?? 0) + '–' + (zone.highNote ?? 127) + ' · vel ' + zone.lowVelocity + '–' + zone.highVelocity;
      samplerZoneSelect.append(option);
    });
    samplerZoneSelect.disabled = mappedZones.length === 0 || recorder.isRecording;
    samplerZoneSelect.value = mappedZones.length ? String(selectedSamplerZoneIndex) : '';
    const selectedZone = mappedZones[selectedSamplerZoneIndex];
    samplerZoneDuplicate.disabled = !selectedZone || recorder.isRecording;
    samplerZoneSplit.disabled = !selectedZone || recorder.isRecording || (selectedZone.highVelocity - selectedZone.lowVelocity < 1);
    samplerZoneKeySplit.disabled = !selectedZone || recorder.isRecording || ((selectedZone.highNote ?? 127) - (selectedZone.lowNote ?? 0) < 1);
    samplerEditRoot.value = String(selectedZone?.rootNote ?? 60);
    samplerEditLow.value = String(selectedZone?.lowNote ?? 0);
    samplerEditHigh.value = String(selectedZone?.highNote ?? 127);
    samplerEditLowVelocity.value = String(selectedZone?.lowVelocity ?? 1);
    samplerEditHighVelocity.value = String(selectedZone?.highVelocity ?? 127);
    samplerEditRoundRobin.value = selectedZone?.roundRobinGroup ?? '';
    samplerEditLoop.checked = selectedZone?.loopStartSeconds !== undefined && selectedZone?.loopEndSeconds !== undefined;
    samplerEditLoopStart.value = String(selectedZone?.loopStartSeconds ?? 0);
    samplerEditLoopEnd.value = String(selectedZone?.loopEndSeconds ?? 1);
    samplerEditLoop.disabled = !selectedZone || recorder.isRecording;
    samplerEditLoopStart.disabled = !selectedZone || recorder.isRecording || !samplerEditLoop.checked;
    samplerEditLoopEnd.disabled = !selectedZone || recorder.isRecording || !samplerEditLoop.checked;
    samplerBatchFilesInput.disabled = selectedTrack?.instrumentType !== 'sampler' || recorder.isRecording || anyTransportPlaying();
    samplerBatchImportButton.disabled = !samplerBatchFilesInput.files?.length || selectedTrack?.instrumentType !== 'sampler' || recorder.isRecording || anyTransportPlaying();
    samplerBatchConfirmButton.disabled = !pendingSamplerBatch || selectedTrack?.id !== pendingSamplerBatch.trackId || recorder.isRecording || anyTransportPlaying();
    samplerLibraryBatchSelect.disabled = selectedTrack?.instrumentType !== 'sampler' || recorder.isRecording || anyTransportPlaying();
    samplerLibraryBatchPrepare.disabled = samplerLibraryBatchSelect.selectedOptions.length === 0 || selectedTrack?.instrumentType !== 'sampler' || recorder.isRecording || anyTransportPlaying();
    samplerZonePreview.disabled = !selectedZone || !audioReady || recorder.isRecording || anyTransportPlaying();
    samplerZoneAssignAsset.disabled = !selectedZone || !samplerZoneAssetSelect.value || recorder.isRecording || anyTransportPlaying();
    samplerZoneAddAsset.disabled = !samplerZoneAssetSelect.value || recorder.isRecording || anyTransportPlaying();
    samplerZoneAssetSelect.disabled = recorder.isRecording || anyTransportPlaying();
    for (const control of [samplerEditRoot, samplerEditLow, samplerEditHigh, samplerEditLowVelocity, samplerEditHighVelocity, samplerEditRoundRobin, samplerZoneApply, samplerZoneDelete]) control!.disabled = !selectedZone || recorder.isRecording;
    samplerZoneRootInput.value = String(selectedTrack?.samplerSettings?.rootNote ?? DEFAULT_SAMPLER_SETTINGS.rootNote);
    samplerResources?.instrument.setSamplerSettings(samplerSettings);
    const sampleDuration = samplerResources?.instrument.sampleDuration ?? 0;
    sampleDurationLabel.textContent = sampleDuration > 0 ? sampleDuration.toFixed(2) + ' s' : 'No sample loaded';
    sampleAuditionButton.disabled = !audioReady || !samplerLoaded || recorder.isRecording || anyTransportPlaying();
    sampleAuditionStopButton.disabled = !samplerLoaded;
    samplerPlaybackMode.value = samplerSettings.playbackMode;
    samplerStartInput.value = String(samplerSettings.startPosition);
    samplerEndInput.value = String(samplerSettings.endPosition);
    samplerLoopInput.checked = samplerSettings.loopEnabled;
    samplerLoopStartInput.value = String(samplerSettings.loopStart);
    samplerLoopEndInput.value = String(samplerSettings.loopEnd);
    samplerRootNoteInput.value = String(samplerSettings.rootNote);
    samplerAttackInput.value = String(samplerSettings.attackSeconds);
    samplerDecayInput.value = String(samplerSettings.decaySeconds);
    samplerSustainInput.value = String(samplerSettings.sustainLevel);
    samplerReleaseInput.value = String(samplerSettings.releaseSeconds);
    samplerLoopStartInput.disabled = !samplerSettings.loopEnabled || !samplerLoaded;
    samplerLoopEndInput.disabled = !samplerSettings.loopEnabled || !samplerLoaded;
    samplerStartInput.disabled = !samplerLoaded;
    samplerEndInput.disabled = !samplerLoaded;
    samplerLoopInput.disabled = !samplerLoaded;
    samplerPlaybackMode.disabled = !samplerLoaded;
    samplerRootNoteInput.disabled = !samplerLoaded;
    samplerAttackInput.disabled = !samplerLoaded;
    samplerDecayInput.disabled = !samplerLoaded;
    samplerSustainInput.disabled = !samplerLoaded;
    samplerReleaseInput.disabled = !samplerLoaded;
    samplerTransformButton.disabled = !selectedTrack?.sampleAssetId || !audioReady ||
      recorder.isRecording || anyTransportPlaying() || generationAbortController !== undefined;
    samplerTransformPrompt.disabled = samplerTransformButton.disabled;
    samplerTransformDuration.disabled = samplerTransformButton.disabled;
    samplerTransformStrength.disabled = samplerTransformButton.disabled;
    const seconds = (position: number) => (position * sampleDuration).toFixed(2) + ' s';
    samplerStartTime.textContent = seconds(samplerSettings.startPosition);
    samplerEndTime.textContent = seconds(samplerSettings.endPosition);
    samplerLoopStartTime.textContent = seconds(samplerSettings.loopStart);
    samplerLoopEndTime.textContent = seconds(samplerSettings.loopEnd);
    sampleFileInput.disabled = recorder.isRecording;
    sampleStatus.textContent = selectedTrack?.instrumentType !== 'sampler'
      ? 'Choose a Sampler track to import audio.'
      : selectedTrack?.sampleFileName
        ? (resourceFor(selectedTrack.id)?.instrument.hasSample
          ? 'Loaded: ' + selectedTrack.sampleFileName
          : 'Stored: ' + selectedTrack.sampleFileName + ' · click Enable audio to load')
        : 'Choose an audio file. It will be stored locally with the project reference.';
    aiGenerateButton.disabled = recorder.isRecording || anyTransportPlaying() || generationAbortController !== undefined;
    aiCancelButton.disabled = generationAbortController === undefined;
    aiServiceUrlInput.disabled = recorder.isRecording || generationAbortController !== undefined;
    aiSamplePromptInput.disabled = recorder.isRecording || generationAbortController !== undefined;
    aiSampleDurationInput.disabled = recorder.isRecording || generationAbortController !== undefined;
    addTrackButton.disabled = recorder.isRecording;
    armTrackButton.disabled = recorder.isRecording;
    muteTrackButton.disabled = recorder.isRecording;
    soloTrackButton.disabled = recorder.isRecording;
    trackVolumeInput.disabled = recorder.isRecording;
    trackPanInput.disabled = recorder.isRecording;
    refreshClipList();
    drawArrangement();
    applyTrackMix();
    refreshRackView();
    syncControllerRoutes();
    refreshControllerDesigner();
    refreshStudioRoom();
  };

  const updateController = (): void => {
    const x = Number(xInput.value);
    const y = Number(yInput.value);
    theremin.move(x, y);
    xValue.textContent = x.toFixed(3);
    yValue.textContent = y.toFixed(3);
    pitchValue.textContent = (48 + x * 36).toFixed(1);
  };

  const controllerElement = <T extends HTMLElement>(selector: string): T => {
    const element = root.querySelector<T>(selector);
    if (!element) throw new Error('Missing controller UI element: ' + selector);
    return element;
  };
  const presetNameInput = controllerElement<HTMLInputElement>('#controller-preset-name');
  const presetSelect = controllerElement<HTMLSelectElement>('#controller-preset-select');
  const controllerBoard = controllerElement<HTMLElement>('#controller-board');
  const controllerStatus = controllerElement<HTMLElement>('#controller-status');
  const guitarChordPanel = controllerElement<HTMLElement>('#guitar-chords');
  const guitarStrumSurface = controllerElement<HTMLElement>('#guitar-strum');
  const guitarStatus = controllerElement<HTMLElement>('#guitar-status');
  const guitarNeck = controllerElement<HTMLElement>('#guitar-neck');
  const guitarNeckChord = controllerElement<HTMLElement>('#guitar-neck-chord');
  const turntableAssetSelect = controllerElement<HTMLSelectElement>('#turntable-asset');
  const turntableLoadButton = controllerElement<HTMLButtonElement>('#turntable-load');
  const turntablePlayButton = controllerElement<HTMLButtonElement>('#turntable-play');
  const turntableStopButton = controllerElement<HTMLButtonElement>('#turntable-stop');
  const turntableRecordButton = controllerElement<HTMLButtonElement>('#turntable-record');
  const turntableFinishRecordingButton = controllerElement<HTMLButtonElement>('#turntable-finish-recording');
  const turntableSpeedInput = controllerElement<HTMLInputElement>('#turntable-speed');
  const turntableSpeedValue = controllerElement<HTMLOutputElement>('#turntable-speed-value');
  const turntablePlatter = controllerElement<HTMLElement>('#turntable-platter');
  const studioObjectSelect = controllerElement<HTMLSelectElement>('#studio-object-select');
  const studioRoom = controllerElement<HTMLElement>('#studio-room');
  const studioStatus = controllerElement<HTMLElement>('#studio-status');
  let selectedControllerPresetId = '';
  let studioDraftPlacements: import('../controllers/ControllerModel.js').StudioObjectPlacement[] = [];
  let studioDrag: { id: string; pointerId: number; x: number; y: number; startX: number; startZ: number } | undefined;

  const refreshControllerDesigner = (): void => {
    const presets = project.controllerPresets;
    presetSelect.replaceChildren();
    for (const item of presets) { const option = document.createElement('option'); option.value = item.id; option.textContent = item.name; presetSelect.append(option); }
    if (!presets.some(item => item.id === selectedControllerPresetId)) selectedControllerPresetId = presets[0]?.id ?? '';
    presetSelect.value = selectedControllerPresetId;
    const preset = presets.find(item => item.id === selectedControllerPresetId);
    if (!preset) { controllerBoard.textContent = 'No controller preset yet. Create one to begin.'; return; }
    presetNameInput.value = preset.name;
    controllerBoard.replaceChildren();
    controllerBoard.style.display = 'grid';
    controllerBoard.style.gridTemplateColumns = 'repeat(' + preset.board.columns + ', minmax(58px, 1fr))';
    controllerBoard.style.gridTemplateRows = 'repeat(' + preset.board.rows + ', 100px)';
    controllerBoard.style.position = 'relative';
    const saveComponent = (id: string, patch: Partial<ControllerComponentDefinition>): void => {
      const current = project.controllerPresets.find(item => item.id === preset.id);
      if (!current) return;
      const candidate = current.components.map(item => item.id === id ? { ...item, ...patch } : item);
      const changed = candidate.find(item => item.id === id);
      if (!changed) return;
      const overlaps = candidate.some(item => item.id !== id &&
        changed.x < item.x + item.width && changed.x + changed.width > item.x &&
        changed.y < item.y + item.height && changed.y + changed.height > item.y);
      if (overlaps) {
        refreshControllerDesigner();
        controllerStatus.textContent = 'That position is occupied. Controls cannot overlap; choose an empty area.';
        return;
      }
      try {
        const next = validateControllerPreset({ ...current, updatedAt: new Date().toISOString(), version: current.version + 1, components: candidate });
        project = saveControllerPreset(project, next); syncControllerRoutes(); void persistProject(); refreshControllerDesigner();
      } catch (error) {
        refreshControllerDesigner();
        controllerStatus.textContent = error instanceof Error ? error.message : 'Could not update controller layout.';
      }
    };
    for (const component of preset.components) {
      const card = document.createElement('article'); card.className = 'controller-component'; card.tabIndex = 0;
      card.style.gridColumn = (component.x + 1) + ' / span ' + component.width;
      card.style.gridRow = (component.y + 1) + ' / span ' + component.height;
      card.style.position = 'relative'; card.style.minWidth = '0'; card.dataset.componentId = component.id;
      const title = document.createElement('strong'); title.textContent = component.label;
      const type = document.createElement('small'); type.textContent = component.kind.toUpperCase();
      const parameter = document.createElement('select'); parameter.setAttribute('aria-label', 'Target parameter for ' + component.label);
      for (const [id, label] of [['volume','Track volume'],['pan','Track pan'],['pitch','Pitch']] as const) { const option = document.createElement('option'); option.value = id; option.textContent = label; parameter.append(option); }
      parameter.value = component.binding.targetParameterId ?? 'volume';
      parameter.addEventListener('change', () => saveComponent(component.id, { binding: { ...component.binding, targetParameterId: parameter.value } }));
      let control: HTMLElement;
      if (component.kind === 'button' || component.kind === 'toggle' || component.kind === 'guitar-fret' || component.kind === 'drum-pad') {
        const button = document.createElement('button'); button.type = 'button'; button.textContent = component.kind === 'toggle' ? 'Toggle' : 'Press';
        let active = false;
        const down = () => { const instance = project.controllerInstances.find(i => i.presetId === preset.id); if (!instance) { controllerStatus.textContent = 'Add this controller to the studio before playing it.'; return; } active = true; button.classList.add('is-playing'); controllerRuntime.setGate(instance, component, true); };
        const up = () => { if (!active) return; active = false; button.classList.remove('is-playing'); const instance = project.controllerInstances.find(i => i.presetId === preset.id); if (instance) controllerRuntime.setGate(instance, component, false); };
        button.addEventListener('pointerdown', down); button.addEventListener('pointerup', up); button.addEventListener('pointerleave', up); control = button;
      } else {
        const input = document.createElement('input'); input.type = 'range'; input.min = String(component.min); input.max = String(component.max); input.step = '0.001'; input.value = String(component.defaultValue);
        input.addEventListener('input', () => { const instance = project.controllerInstances.find(i => i.presetId === preset.id); if (instance) controllerRuntime.setValue(instance, component, Number(input.value)); });
        control = input;
      }
      const actions = document.createElement('div'); actions.className = 'controller-layout-actions';
      const move = (dx: number, dy: number): void => saveComponent(component.id, { x: Math.max(0, Math.min(preset.board.columns - component.width, component.x + dx)), y: Math.max(0, Math.min(preset.board.rows - component.height, component.y + dy)) });
      const resize = (dw: number, dh: number): void => saveComponent(component.id, { width: Math.max(1, Math.min(preset.board.columns - component.x, component.width + dw)), height: Math.max(1, Math.min(preset.board.rows - component.y, component.height + dh)) });
      for (const [label, dx, dy] of [['←',-1,0],['→',1,0],['↑',0,-1],['↓',0,1]] as const) {
        const button = document.createElement('button'); button.type = 'button'; button.textContent = label; button.title = 'Move ' + component.label + ' ' + label; button.addEventListener('click', () => move(dx,dy)); actions.append(button);
      }
      for (const [label,dw,dh] of [['W+',1,0],['W−',-1,0],['H+',0,1],['H−',0,-1]] as const) {
        const button = document.createElement('button'); button.type = 'button'; button.textContent = label; button.title = 'Resize ' + component.label; button.addEventListener('click', () => resize(dw,dh)); actions.append(button);
      }
      const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'controller-remove'; remove.textContent = '×'; remove.title = 'Remove component';
      remove.addEventListener('click', () => { project = saveControllerPreset(project, { ...preset, components: preset.components.filter(item => item.id !== component.id) }); syncControllerRoutes(); refreshControllerDesigner(); void persistProject(); });
      const dragHandle = document.createElement('button'); dragHandle.type = 'button'; dragHandle.className = 'controller-drag-handle'; dragHandle.textContent = 'Move'; dragHandle.title = 'Drag to reposition this control';
      dragHandle.addEventListener('pointerdown', event => {
        event.preventDefault(); dragHandle.setPointerCapture(event.pointerId);
        const rect = controllerBoard.getBoundingClientRect();
        const cellW = rect.width / preset.board.columns;
        const cellH = rect.height / preset.board.rows;
        const startX = event.clientX, startY = event.clientY;
        const onMove = (moveEvent: PointerEvent): void => {
          const dx = Math.round((moveEvent.clientX - startX) / cellW);
          const dy = Math.round((moveEvent.clientY - startY) / cellH);
          card.style.transform = 'translate(' + ((moveEvent.clientX-startX)) + 'px,' + ((moveEvent.clientY-startY)) + 'px)';
          card.dataset.pendingX = String(Math.max(0, Math.min(preset.board.columns-component.width, component.x+dx)));
          card.dataset.pendingY = String(Math.max(0, Math.min(preset.board.rows-component.height, component.y+dy)));
        };
        const cleanup = (): void => {
          dragHandle.removeEventListener('pointermove', onMove);
          dragHandle.removeEventListener('pointerup', onUp);
          dragHandle.removeEventListener('pointercancel', onCancel);
        };
        const onUp = (): void => {
          cleanup();
          const x = Number(card.dataset.pendingX ?? component.x), y = Number(card.dataset.pendingY ?? component.y);
          card.style.transform = '';
          saveComponent(component.id, { x, y });
        };
        const onCancel = (): void => { cleanup(); card.style.transform = ''; delete card.dataset.pendingX; delete card.dataset.pendingY; };
        dragHandle.addEventListener('pointermove', onMove); dragHandle.addEventListener('pointerup', onUp); dragHandle.addEventListener('pointercancel', onCancel);
      });
      const resizeHandle = document.createElement('button'); resizeHandle.type = 'button'; resizeHandle.className = 'controller-resize-handle'; resizeHandle.textContent = '↘'; resizeHandle.title = 'Drag to resize this control';
      resizeHandle.addEventListener('pointerdown', event => {
        event.preventDefault(); resizeHandle.setPointerCapture(event.pointerId);
        const rect = controllerBoard.getBoundingClientRect(); const cellW = rect.width/preset.board.columns, cellH = rect.height/preset.board.rows;
        const startX=event.clientX,startY=event.clientY;
        const onMove=(moveEvent:PointerEvent):void=>{ const width=Math.max(1,Math.min(preset.board.columns-component.x,component.width+Math.round((moveEvent.clientX-startX)/cellW))); const height=Math.max(1,Math.min(preset.board.rows-component.y,component.height+Math.round((moveEvent.clientY-startY)/cellH))); card.dataset.pendingWidth=String(width);card.dataset.pendingHeight=String(height);card.style.gridColumn=(component.x+1)+' / span '+width;card.style.gridRow=(component.y+1)+' / span '+height; };
        const cleanup=():void=>{resizeHandle.removeEventListener('pointermove',onMove);resizeHandle.removeEventListener('pointerup',onUp);resizeHandle.removeEventListener('pointercancel',onCancel);};
        const onUp=():void=>{cleanup();saveComponent(component.id,{width:Number(card.dataset.pendingWidth??component.width),height:Number(card.dataset.pendingHeight??component.height)});};
        const onCancel=():void=>{cleanup();card.style.gridColumn=(component.x+1)+' / span '+component.width;card.style.gridRow=(component.y+1)+' / span '+component.height;delete card.dataset.pendingWidth;delete card.dataset.pendingHeight;};
        resizeHandle.addEventListener('pointermove',onMove);resizeHandle.addEventListener('pointerup',onUp);resizeHandle.addEventListener('pointercancel',onCancel);
      });
      card.append(dragHandle,title,type,parameter,control,actions,remove,resizeHandle); controllerBoard.append(card);
    }
    controllerStatus.textContent = preset.components.length + ' controls · drag Move to position, drag ↘ to resize, or use arrow/size buttons. ' + project.controllerInstances.filter(item => item.presetId === preset.id).length + ' live instances.';
  };

  controllerElement<HTMLButtonElement>('#controller-new-preset').addEventListener('click', () => {
    const preset = createControllerPreset(presetNameInput.value || 'My Controller');
    project = saveControllerPreset(project, preset); selectedControllerPresetId = preset.id;
    refreshControllerDesigner(); void persistProject();
  });
  presetSelect.addEventListener('change', () => { selectedControllerPresetId = presetSelect.value; refreshControllerDesigner(); });
  controllerElement<HTMLButtonElement>('#controller-add-instance').addEventListener('click', () => {
    const preset = project.controllerPresets.find(item => item.id === selectedControllerPresetId);
    if (!preset) { controllerStatus.textContent = 'Create a controller preset first.'; return; }
    const instance = createControllerInstance(preset.id, preset.name + ' · ' + (project.controllerInstances.length + 1));
    const track = activeTrack();
    const targeted = { ...instance, ...(track ? { targetTrackId: track.id } : {}) };
    project = addControllerInstance(project, targeted);
    syncControllerRoutes(); refreshStudioRoom(); refreshControllerDesigner(); void persistProject();
  });
  controllerElement<HTMLElement>('.controller-component-tools').addEventListener('click', event => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-add-component]');
    if (!button) return;
    let preset = project.controllerPresets.find(item => item.id === selectedControllerPresetId);
    if (!preset) {
      preset = createControllerPreset(presetNameInput.value || 'My Controller');
      project = saveControllerPreset(project, preset); selectedControllerPresetId = preset.id;
    }
    const kind = button.dataset.addComponent as ControllerComponentDefinition['kind'];
    const id = 'control-' + (globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36));
    const index = preset.components.length;
    const component: ControllerComponentDefinition = {
      id, kind, label: kind === 'guitar-fret' ? 'Chord ' + (index + 1) : kind[0]!.toUpperCase() + kind.slice(1),
      x: index % preset.board.columns, y: Math.floor(index / preset.board.columns) % preset.board.rows,
      width: 1, height: 1, min: 0, max: 1, defaultValue: 0.5,
      binding: { action: kind === 'button' || kind === 'toggle' || kind === 'guitar-fret' || kind === 'drum-pad' ? 'gate' : 'parameter',
        targetScope: 'instance-track', targetParameterId: 'volume', outputRange: [0, 1], curve: 'linear', invert: false, smoothingMs: 12 },
    };
    if (index >= preset.board.columns * preset.board.rows) { controllerStatus.textContent = 'Controller board is full. Increase its size before adding more controls.'; return; }
    project = saveControllerPreset(project, { ...preset, components: [...preset.components, component] });
    syncControllerRoutes(); refreshControllerDesigner(); void persistProject();
  });

  const heldFretCells = new Map<number, HTMLButtonElement>();
  const heldFretPointers = new Map<number, number>();
  const releaseAllHeldFretNotes = (): void => {
    for (const [stringIndex] of heldFretPointers) guitar.releaseFrettedString(stringIndex);
    for (const cell of heldFretCells.values()) cell.classList.remove('is-held');
    heldFretCells.clear();
    heldFretPointers.clear();
  };
  const refreshGuitar = (): void => {
    guitarChordPanel.replaceChildren();
    guitar.chords.forEach((chord, index) => {
      const slot = document.createElement('div'); slot.className = 'guitar-chord-slot';
      const select = document.createElement('select'); select.setAttribute('aria-label', 'Assign chord to guitar button ' + (index + 1));
      for (const optionChord of guitar.chordLibrary) { const option = document.createElement('option'); option.value = optionChord.id; option.textContent = optionChord.name; select.append(option); }
      select.value = chord.id;
      select.addEventListener('change', () => { guitar.assignChord(index, select.value); saveGuitarChordAssignments(guitar, guitarAssignmentStorageKey); refreshGuitar(); });
      const button = document.createElement('button'); button.type = 'button'; button.textContent = String(index + 1) + ' · ' + chord.name;
      button.classList.toggle('is-active', guitar.selectedChord.id === chord.id);
      button.setAttribute('aria-pressed', String(guitar.selectedChord.id === chord.id));
      button.addEventListener('click', () => { guitar.holdFret(index); refreshGuitar(); guitarStatus.textContent = 'Holding fret ' + (index + 1) + ' · ' + chord.name + ' · ' + chord.midiNotes.length + ' active strings.'; });
      slot.append(button, select); guitarChordPanel.append(slot);
    });
    const selected = guitar.selectedChord;
    guitarNeckChord.textContent = selected.name.toUpperCase();
    guitarNeck.replaceChildren();
    const openNotes = [40, 45, 50, 55, 59, 64];
    const stringNames = ['E₂', 'A₂', 'D₃', 'G₃', 'B₃', 'E₄'];
    selected.stringNotes.forEach((pitch, stringIndex) => {
      const row = document.createElement('div'); row.className = 'guitar-neck-string-row';
      const label = document.createElement('span'); label.className = 'guitar-neck-string-label'; label.textContent = stringNames[stringIndex]!;
      const rail = document.createElement('div'); rail.className = 'guitar-neck-frets';
      for (let fret = 0; fret <= 12; fret++) {
        const cell = document.createElement('button'); cell.type = 'button'; cell.className = 'guitar-neck-fret';
        cell.dataset.stringIndex = String(stringIndex); cell.dataset.fret = String(fret);
        cell.setAttribute('aria-label', 'Play ' + stringNames[stringIndex] + ' string at fret ' + fret + ' · MIDI ' + guitar.noteAt(stringIndex, fret) + '. Press and hold to sustain.');
        cell.setAttribute('aria-pressed', String(guitar.getFret(stringIndex) === fret));
        if (guitar.getFret(stringIndex) === fret) cell.classList.add('is-selected');
        if (fret === 0 || fret === 3 || fret === 5 || fret === 7 || fret === 9 || fret === 12) cell.dataset.marker = String(fret);
        let suppressPointerClick = false;
        cell.addEventListener('pointerdown', event => {
          if (event.button !== 0) return;
          event.preventDefault();
          suppressPointerClick = true;
          heldFretCells.get(stringIndex)?.classList.remove('is-held');
          const playedPitch = guitar.holdFrettedNote(stringIndex, fret, 0.78);
          heldFretCells.set(stringIndex, cell);
          heldFretPointers.set(stringIndex, event.pointerId);
          cell.classList.add('is-held');
          cell.setPointerCapture(event.pointerId);
          guitarStatus.textContent = 'Sustaining ' + stringNames[stringIndex] + ' · fret ' + fret + ' · MIDI ' + playedPitch;
        });
        cell.addEventListener('pointermove', event => {
          if (heldFretPointers.get(stringIndex) !== event.pointerId) return;
          const hit = document.elementFromPoint(event.clientX, event.clientY);
          const targetCell = hit?.closest<HTMLButtonElement>('.guitar-neck-fret');
          if (!targetCell || !guitarNeck.contains(targetCell) || Number(targetCell.dataset.stringIndex) !== stringIndex) return;
          const targetFret = Number(targetCell.dataset.fret);
          const activeCell = heldFretCells.get(stringIndex);
          const activeFret = Number(activeCell?.dataset.fret);
          if (!Number.isInteger(targetFret) || targetFret === activeFret) return;
          const playedPitch = targetFret > activeFret
            ? guitar.hammerOn(stringIndex, targetFret, 0.62)
            : guitar.pullOff(stringIndex, targetFret, 0.56);
          if (playedPitch === undefined) return;
          activeCell?.classList.remove('is-held');
          targetCell.classList.add('is-held');
          heldFretCells.set(stringIndex, targetCell);
          guitarStatus.textContent = (targetFret > activeFret ? 'Hammer-on' : 'Pull-off') + ' · ' + stringNames[stringIndex] + ' · fret ' + targetFret + ' · MIDI ' + playedPitch;
        });
        const releaseHeldNote = (event: PointerEvent): void => {
          if (heldFretPointers.get(stringIndex) !== event.pointerId) return;
          guitar.releaseFrettedString(stringIndex);
          heldFretCells.get(stringIndex)?.classList.remove('is-held');
          heldFretCells.delete(stringIndex);
          heldFretPointers.delete(stringIndex);
          guitarStatus.textContent = 'Released ' + stringNames[stringIndex] + ' string';
        };
        cell.addEventListener('pointerup', releaseHeldNote);
        cell.addEventListener('pointercancel', releaseHeldNote);
        cell.addEventListener('lostpointercapture', releaseHeldNote);
        cell.addEventListener('click', () => {
          if (suppressPointerClick) { suppressPointerClick = false; return; }
          const playedPitch = guitar.pluckFret(stringIndex, fret, 0.78);
          refreshGuitar();
          guitarStatus.textContent = 'Played ' + stringNames[stringIndex] + ' string · fret ' + fret + ' · MIDI ' + playedPitch;
        });
        rail.append(cell);
      }
      if (pitch === null) {
        row.classList.add('is-muted');
        const mute = document.createElement('span'); mute.className = 'guitar-neck-note is-muted-note'; mute.textContent = '×'; mute.setAttribute('aria-label', stringNames[stringIndex] + ' muted'); rail.append(mute);
      } else {
        const fret = Math.max(0, Math.min(12, pitch - openNotes[stringIndex]!));
        const marker = document.createElement('button'); marker.type = 'button'; marker.className = 'guitar-neck-note';
        marker.style.left = ((fret + 0.5) / 13 * 100) + '%';
        marker.textContent = String(fret);
        marker.title = 'Pluck ' + stringNames[stringIndex] + ' · fret ' + fret + ' · MIDI ' + pitch;
        marker.setAttribute('aria-label', 'Pluck ' + stringNames[stringIndex] + ' chord note at fret ' + fret);
        marker.addEventListener('click', () => {
          guitar.pluckString(stringIndex, 0.78);
          guitarStatus.textContent = 'Plucked ' + stringNames[stringIndex] + ' · ' + selected.name + ' · MIDI ' + pitch;
        });
        rail.append(marker);
      }
      row.append(label, rail); guitarNeck.append(row);
    });
  };
  refreshGuitar();
  let guitarPointer: number | undefined;
  guitarStrumSurface.addEventListener('pointerdown', event => {
    guitarPointer = event.pointerId; guitarStrumSurface.setPointerCapture(event.pointerId);
    const rect = guitarStrumSurface.getBoundingClientRect(); guitar.beginStrum((event.clientX - rect.left) / rect.width, (event.clientY - rect.top) / rect.height);
    event.preventDefault();
  });
  guitarStrumSurface.addEventListener('pointerup', event => {
    if (guitarPointer !== event.pointerId) return; guitarPointer = undefined;
    const rect = guitarStrumSurface.getBoundingClientRect();
    const result = guitar.endStrum((event.clientX - rect.left) / rect.width, (event.clientY - rect.top) / rect.height);
    guitarStatus.textContent = result ? result.direction + ' strum · ' + result.chord.name + ' · intensity ' + Math.round(result.intensity * 100) + '%' : 'Swipe farther across the strings to strum.';
  });
  guitarStrumSurface.addEventListener('pointercancel', () => { guitarPointer = undefined; });

  const refreshTurntableAssets = async (): Promise<void> => {
    const assets = await sampleAssets.list(); const current = turntableAssetSelect.value;
    turntableAssetSelect.replaceChildren();
    for (const asset of assets) { const option = document.createElement('option'); option.value = asset.id; option.textContent = asset.name; turntableAssetSelect.append(option); }
    if (assets.some(item => item.id === current)) turntableAssetSelect.value = current;
  };
  void refreshTurntableAssets();
  turntableLoadButton.addEventListener('click', () => {
    const assetId = turntableAssetSelect.value;
    if (!assetId) return;
    void sampleAssets.load(assetId).then(async asset => {
      if (!asset) throw new Error('Audio asset no longer exists.');
      const context = audioRuntime.prepareContext();
      const decoded = await context.decodeAudioData(asset.data.slice(0));
      turntable.load(decoded); turntablePlayButton.disabled = false; turntableStopButton.disabled = false; turntableRecordButton.disabled = false;
      studioStatus.textContent = 'Turntable loaded: ' + asset.name + ' · ' + decoded.duration.toFixed(2) + ' seconds.';
    }).catch(error => { studioStatus.textContent = error instanceof Error ? error.message : 'Could not load turntable sample.'; });
  });
  turntablePlayButton.addEventListener('click', () => {
    const track = activeTrack();
    if (!track) { studioStatus.textContent = 'Add an instrument track before playing the turntable.'; return; }
    const resources = ensureTrackRuntime(track);
    void ensureTrackAudioReady(track.id).then(() => {
      turntable.connectOutput(resources.bus.inputNode);
      turntable.play();
      studioStatus.textContent = 'Turntable playing through ' + track.name + '.';
    }).catch(error => { studioStatus.textContent = error instanceof Error ? error.message : 'Could not play deck.'; });
  });
  turntableStopButton.addEventListener('click', () => {
    if (turntable.isCapturing) {
      studioStatus.textContent = 'Finish or discard the active take before stopping the deck.';
      return;
    }
    turntable.stop();
  });
  turntableRecordButton.addEventListener('click', () => {
    try {
      turntable.startCapture();
      turntableRecordButton.disabled = true;
      turntableFinishRecordingButton.disabled = false;
      studioStatus.textContent = 'Recording turntable output. Scratch, reverse and change speed; finish the take when ready.';
    } catch (error) {
      studioStatus.textContent = error instanceof Error ? error.message : 'Could not start turntable recording.';
    }
  });
  turntableFinishRecordingButton.addEventListener('click', () => {
    try {
      const captured = turntable.stopCapture();
      const id = globalThis.crypto?.randomUUID?.() ?? 'turntable-' + Date.now().toString(36);
      const asset = {
        id,
        name: 'Turntable Performance ' + new Date().toLocaleString(),
        mimeType: 'audio/wav',
        data: captured.data,
        updatedAt: new Date().toISOString(),
        origin: { kind: 'user-import' as const, createdAt: new Date().toISOString() },
      };
      void sampleAssets.save(asset).then(async () => {
        const beforeEdit = project;
        const moduleId = 'turntable-sampler-' + id;
        project = addInstrumentTrack(project, 'Turntable Performance', moduleId, new Date(), 'sampler');
        const track = project.tracks.find(item => item.instrumentModuleId === moduleId)!;
        project = updateProjectTrack(project, track.id, {
          sampleAssetId: id,
          sampleFileName: asset.name + '.wav',
          samplerSettings: { ...DEFAULT_SAMPLER_SETTINGS, playbackMode: 'one-shot' },
        });
        const duration = captured.durationSeconds;
        const noteId = 'turntable-audio-' + id;
        const recording: RecordingClip = {
          id: 'clip-' + id,
          durationSeconds: duration,
          events: [
            { offsetSeconds: 0, event: { kind: 'note-on', sourceId: moduleId, noteId, pitch: 60, velocity: 1, timestamp: 0 } },
            { offsetSeconds: duration, event: { kind: 'note-off', sourceId: moduleId, noteId, timestamp: duration } },
          ],
        };
        project = addRecordingToProject(project, track.id, recording);
        const clip = project.clips.find(item => item.id === recording.id)!;
        project = { ...project, clips: project.clips.map(item => item.id === clip.id
          ? { ...item, startBeats: getArrangementDurationBeats(beforeEdit, 0) }
          : item) };
        ensureTrackRuntime(track);
        if (audioReady) await ensureTrackAudioReady(track.id);
        projectHistory.commit(beforeEdit, project);
        selectedClipId = recording.id;
        await persistProject();
        await refreshTurntableAssets();
        await refreshAssetBrowser();
        updateProjectUi();
        updateClipUi();
        studioStatus.textContent = 'Saved ' + duration.toFixed(2) + ' seconds as an audio asset and arrangement clip on a new sampler track.';
      }).catch(error => {
        studioStatus.textContent = error instanceof Error ? error.message : 'Could not save turntable performance.';
      });
      turntableRecordButton.disabled = !turntable.isLoaded;
      turntableFinishRecordingButton.disabled = true;
    } catch (error) {
      studioStatus.textContent = error instanceof Error ? error.message : 'Could not finish turntable recording.';
    }
  });
  turntableSpeedInput.addEventListener('input', () => { const speed = Number(turntableSpeedInput.value); turntable.setSpeed(speed); turntableSpeedValue.textContent = speed.toFixed(2) + '×'; });
  let platterPointer: number | undefined;
  turntablePlatter.addEventListener('pointerdown', event => { platterPointer = event.pointerId; turntablePlatter.setPointerCapture(event.pointerId); });
  turntablePlatter.addEventListener('pointermove', event => {
    if (platterPointer !== event.pointerId || !turntable.isLoaded) return;
    const rect = turntablePlatter.getBoundingClientRect();
    const position = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
    turntable.scratch(position * turntable.duration);
  });
  turntablePlatter.addEventListener('pointerup', () => { platterPointer = undefined; });
  turntablePlatter.addEventListener('pointercancel', () => { platterPointer = undefined; });

  const refreshStudioRoom = (): void => {
    const existing = project.studioLayout;
    const refs = [
      ...project.tracks.map((track, index) => ({ id: 'track:' + track.id, objectType: 'instrument-track' as const, objectRefId: track.id, instrumentType: track.instrumentType, label: track.name, index })),
      ...project.controllerInstances.map((instance, index) => ({ id: 'controller:' + instance.id, objectType: 'controller-instance' as const, objectRefId: instance.id, label: instance.name, index })),
      ...existing.filter(item => item.objectType === 'furniture').map((item, index) => ({ id: item.id, objectType: 'furniture' as const, objectRefId: item.objectRefId, label: item.objectRefId.split(':')[0] + ' · ' + item.objectRefId.split(':').slice(1).join(':'), index: project.tracks.length + project.controllerInstances.length + index })),
    ];
    studioDraftPlacements = refs.map(ref => ({ ...(existing.find(item => item.id === ref.id) ?? {
      id: ref.id, objectType: ref.objectType, objectRefId: ref.objectRefId,
      position: { x: (ref.index % 4) * 1.5 - 2.25, y: -0.45, z: -1 - Math.floor(ref.index / 4) * 1.2 },
      rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 },
    }), position: { ...(existing.find(item => item.id === ref.id)?.position ?? { x: (ref.index % 4) * 1.5 - 2.25, y: -0.45, z: -1 - Math.floor(ref.index / 4) * 1.2 }), y: Math.min(existing.find(item => item.id === ref.id)?.position.y ?? -0.45, -0.45) }, ...(ref.objectType === 'instrument-track' ? { instrumentType: ref.instrumentType } : {}) }));
    // Only explicitly saved dock assignments are rendered in the headset; the desktop layout editor can still list every track.
    studioSpatialAdapter.setLayout(studioDraftPlacements.filter(item => existing.some(saved => saved.id === item.id)));
    studioObjectSelect.replaceChildren();
    refs.forEach(ref => { const option = document.createElement('option'); option.value = ref.id; option.textContent = ref.label; studioObjectSelect.append(option); });
    studioRoom.querySelectorAll('.studio-object').forEach(node => node.remove());
    for (const ref of refs) {
      const placement = studioDraftPlacements.find(item => item.id === ref.id)!;
      const node = document.createElement('button'); node.type = 'button'; node.className = 'studio-object';
      node.dataset.objectId = ref.id; node.textContent = ref.label;
      node.style.left = (50 + placement.position.x * 9) + '%';
      node.style.top = (50 + placement.position.z * 9) + '%';
      node.style.transform = 'translate(-50%,-50%) rotate(' + placement.rotation.y + 'rad) scale(' + placement.scale.x + ')';
      node.addEventListener('click', () => { studioObjectSelect.value = ref.id; loadStudioFields(); });
      node.addEventListener('pointerdown', event => { studioDrag = { id: ref.id, pointerId: event.pointerId, x: event.clientX, y: event.clientY, startX: placement.position.x, startZ: placement.position.z }; node.setPointerCapture(event.pointerId); });
      node.addEventListener('pointermove', event => {
        if (!studioDrag || studioDrag.pointerId !== event.pointerId) return;
        const next = { ...placement, position: { ...placement.position, x: studioDrag.startX + (event.clientX - studioDrag.x) / 36, z: studioDrag.startZ + (event.clientY - studioDrag.y) / 36 } };
        studioDraftPlacements = studioDraftPlacements.map(item => item.id === ref.id ? next : item);
        node.style.left = (50 + next.position.x * 9) + '%'; node.style.top = (50 + next.position.z * 9) + '%';
        studioObjectSelect.value = ref.id; loadStudioFields();
      });
      node.addEventListener('pointerup', () => { studioDrag = undefined; });
      studioRoom.append(node);
    }
    if (refs.length) { studioObjectSelect.value = refs[0]!.id; loadStudioFields(); }
  };
  const studioField = (id: string) => controllerElement<HTMLInputElement>('#studio-' + id);
  const loadStudioFields = (): void => {
    const item = studioDraftPlacements.find(placement => placement.id === studioObjectSelect.value);
    if (!item) return;
    studioField('x').value = String(item.position.x); studioField('y').value = String(item.position.y); studioField('z').value = String(item.position.z);
    studioField('yaw').value = String(item.rotation.y * 180 / Math.PI); studioField('scale').value = String(item.scale.x);
    studioRoom.querySelectorAll<HTMLElement>('.studio-object').forEach(node => node.classList.toggle('is-selected', node.dataset.objectId === item.id));
  };
  studioObjectSelect.addEventListener('change', loadStudioFields);
  controllerElement<HTMLButtonElement>('#studio-save-placement').addEventListener('click', () => {
    const id = studioObjectSelect.value;
    const next = studioDraftPlacements.map(item => item.id !== id ? item : {
      ...item,
      position: { x: Number(studioField('x').value), y: Number(studioField('y').value), z: Number(studioField('z').value) },
      rotation: { ...item.rotation, y: Number(studioField('yaw').value) * Math.PI / 180 },
      scale: { x: Number(studioField('scale').value), y: Number(studioField('scale').value), z: Number(studioField('scale').value) },
    });
    try {
      project = updateStudioLayout(project, next);
      studioDraftPlacements = [...project.studioLayout];
      updateProjectUi(); void persistProject();
      studioStatus.textContent = 'Studio placement saved in this project.';
    } catch (error) { studioStatus.textContent = error instanceof Error ? error.message : 'Invalid studio placement.'; }
  });
  refreshStudioRoom();

  const updateStatus = (message: string): void => { status.textContent = message; };

  const updateProjectBrowserControls = (): void => {
    const blocked = !persistenceReady || recorder.isRecording ||
      anyTransportPlaying() || generationAbortController !== undefined || isCreatingNewProject;
    savedProjectsSelect.disabled = blocked || savedProjects.length === 0;
    openProjectButton.disabled = blocked || !savedProjectsSelect.value ||
      savedProjectsSelect.value === project.id;
  };

  const refreshSavedProjects = async (): Promise<void> => {
    try {
      savedProjects = await repository.list();
      savedProjectsSelect.replaceChildren();
      if (savedProjects.length === 0) {
        const option = document.createElement('option');
        option.value = '';
        option.textContent = 'No saved projects yet';
        savedProjectsSelect.append(option);
      } else {
        for (const saved of savedProjects) {
          const option = document.createElement('option');
          option.value = saved.id;
          const date = new Date(saved.updatedAt);
          const savedAt = Number.isNaN(date.getTime()) ? saved.updatedAt : date.toLocaleString();
          option.textContent = saved.name + ' · ' + saved.tracks.length + ' tracks · ' +
            saved.clips.length + ' clips · ' + savedAt;
          savedProjectsSelect.append(option);
        }
        savedProjectsSelect.value = savedProjects.some(item => item.id === project.id)
          ? project.id
          : savedProjects[0]!.id;
      }
      updateProjectBrowserControls();
    } catch (error) {
      savedProjects = [];
      savedProjectsSelect.replaceChildren();
      const option = document.createElement('option');
      option.value = '';
      option.textContent = 'Could not read saved projects';
      savedProjectsSelect.append(option);
      updateProjectBrowserControls();
      projectStatus.textContent = error instanceof Error
        ? 'Project list unavailable: ' + error.message
        : 'Project list unavailable.';
    }
  };

  savedProjectsSelect.addEventListener('change', updateProjectBrowserControls);

  let activeAssetPreview: HTMLAudioElement | undefined;
  let activeAssetPreviewUrl: string | undefined;

  const refreshAssetBrowser = async (): Promise<void> => {
    assetBrowserList.replaceChildren();
    try {
      const assets = await sampleAssets.list();
      void refreshTurntableAssets();
      const query = assetSearchInput.value.trim().toLowerCase();
      const filter = assetFilterSelect.value;
      const visible = assets.filter(asset => {
        const origin = asset.origin?.kind ?? 'user-import';
        return (filter === 'all' || origin === filter) &&
          (!query || asset.name.toLowerCase().includes(query) || (asset.origin?.prompt ?? '').toLowerCase().includes(query));
      }).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      spatialSampleAssets = visible.map(asset => ({ id: asset.id, name: asset.name, origin: asset.origin?.kind === 'ai-generated' ? 'AI GENERATED' : asset.origin?.kind === 'ai-transformed' ? 'AI TRANSFORMED' : 'IMPORTED' }));
      spatialSampleIndex = Math.max(0, Math.min(spatialSampleIndex, spatialSampleAssets.length - 1));
      if (visible.length === 0) {
        const empty = document.createElement('p'); empty.className = 'asset-empty';
        empty.textContent = assets.length ? 'No sounds match this search.' : 'No sounds saved yet. Generate or import audio to build your library.';
        assetBrowserList.append(empty); return;
      }
      const referencedIds = new Set<string>();
      for (const saved of savedProjects) for (const track of saved.tracks) if (track.sampleAssetId) referencedIds.add(track.sampleAssetId);
      for (const asset of visible) {
        const card = document.createElement('article'); card.className = 'asset-card'; card.setAttribute('role', 'listitem');
        const heading = document.createElement('div'); heading.className = 'asset-card-heading';
        const title = document.createElement('strong'); title.textContent = asset.name;
        const origin = document.createElement('span'); origin.textContent = asset.origin?.kind === 'ai-generated' ? 'AI GENERATED' : asset.origin?.kind === 'ai-transformed' ? 'AI TRANSFORMED' : 'IMPORTED';
        heading.append(title, origin);
        const meta = document.createElement('p'); meta.className = 'asset-meta';
        meta.textContent = (asset.data.byteLength / 1024 / 1024).toFixed(2) + ' MB · ' + new Date(asset.updatedAt).toLocaleString();
        const diagnostics = document.createElement('p'); diagnostics.className = 'asset-diagnostics'; diagnostics.textContent = 'Analysing signal…';
        const actions = document.createElement('div'); actions.className = 'asset-card-actions';
        const preview = document.createElement('button'); preview.type = 'button'; preview.className = 'transport-button'; preview.textContent = '▶ Preview';
        preview.addEventListener('click', () => {
          if (activeAssetPreview) activeAssetPreview.pause();
          if (activeAssetPreviewUrl) URL.revokeObjectURL(activeAssetPreviewUrl);
          activeAssetPreviewUrl = URL.createObjectURL(new Blob([asset.data], { type: asset.mimeType || 'audio/mpeg' }));
          activeAssetPreview = new Audio(activeAssetPreviewUrl);
          void activeAssetPreview.play().catch(() => { diagnostics.textContent = 'Preview playback is unavailable.'; });
        });
        const load = document.createElement('button'); load.type = 'button'; load.className = 'transport-button'; load.textContent = 'Load into selected sampler';
        const selected = activeTrack(); const canLoad = selected?.instrumentType === 'sampler' && !recorder.isRecording && !anyTransportPlaying();
        load.disabled = recorder.isRecording || anyTransportPlaying(); load.title = canLoad ? 'Replace the selected sampler source with this sound' : 'Select a Sampler track first';
        load.addEventListener('click', () => {
          void (async () => {
            const track = activeTrack();
            if (!track || track.instrumentType !== 'sampler') { sampleStatus.textContent = 'Add and select a Sampler track before loading a library sound.'; return; }
            if (recorder.isRecording || anyTransportPlaying()) return;
            ensureTrackRuntime(track); if (audioReady) await ensureTrackAudioReady(track.id);
            const resources = resourceFor(track.id); if (!resources) throw new Error('Selected sampler is not ready.');
            const loaded = await sampleAssets.load(asset.id); if (!loaded) throw new Error('This sound is no longer available.');
            if (audioReady) await resources.instrument.loadSample(loaded.data);
            project = updateProjectTrack(project, track.id, { sampleAssetId: loaded.id, sampleFileName: loaded.name });
            await persistProject(); updateProjectUi(); await refreshAssetBrowser();
            sampleStatus.textContent = audioReady ? 'Loaded from library: ' + loaded.name : 'Assigned from library: ' + loaded.name + ' · enable audio to decode';
          })().catch((error: unknown) => { sampleStatus.textContent = error instanceof Error ? error.message : 'Could not load this sound.'; });
        });
        const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'transport-button danger-button'; remove.textContent = 'Delete';
        remove.disabled = referencedIds.has(asset.id); remove.title = remove.disabled ? 'Used by a saved project; remove its sampler reference first.' : 'Delete from this browser';
        remove.addEventListener('click', () => {
          if (referencedIds.has(asset.id) || !window.confirm('Delete "' + asset.name + '" from the local sound library?')) return;
          void sampleAssets.delete(asset.id).then(refreshAssetBrowser);
        });
        actions.append(preview, load, remove); card.append(heading, meta, diagnostics, actions); assetBrowserList.append(card);
        void (async () => {
          try {
            const decoded = await audioRuntime.prepareContext().decodeAudioData(asset.data.slice(0));
            let peak = 0; let sumSquares = 0; let count = 0;
            for (let channel = 0; channel < decoded.numberOfChannels; channel += 1) {
              const samples = decoded.getChannelData(channel);
              for (let i = 0; i < samples.length; i += 1) { const value = samples[i] ?? 0; peak = Math.max(peak, Math.abs(value)); sumSquares += value * value; count += 1; }
            }
            const rms = count ? Math.sqrt(sumSquares / count) : 0;
            const db = (value: number) => value > 0 ? (20 * Math.log10(value)).toFixed(1) + ' dBFS' : '−∞ dBFS';
            const warning = peak < 0.001 ? ' · ⚠ Nearly silent' : peak < 0.03 ? ' · ⚠ Very quiet source' : peak > 0.999 ? ' · ⚠ Near full scale / possible clipping' : ' · Signal level looks normal';
            diagnostics.textContent = decoded.duration.toFixed(2) + ' s · Peak ' + db(peak) + ' · RMS ' + db(rms) + warning;
            diagnostics.classList.toggle('has-warning', peak < 0.03 || peak > 0.999);
          } catch { diagnostics.textContent = 'Could not decode this file for level analysis.'; }
        })();
      }
    } catch (error) {
      const message = document.createElement('p'); message.className = 'asset-empty';
      message.textContent = error instanceof Error ? 'Sound library unavailable: ' + error.message : 'Sound library unavailable.'; assetBrowserList.append(message);
    }
  };

  assetRefreshButton.addEventListener('click', () => { void refreshAssetBrowser(); void refreshTurntableAssets(); });
  assetSearchInput.addEventListener('input', () => void refreshAssetBrowser());
  assetFilterSelect.addEventListener('change', () => void refreshAssetBrowser());


  const persistProject = (): Promise<void> => {
    const name = projectNameInput.value.trim();
    const nextName = name || 'Untitled Session';
    if (nextName !== project.name) {
      projectHistory.clear();
      pianoUndoButton.disabled = true;
      pianoRedoButton.disabled = true;
    }
    project = {
      ...project,
      name: nextName,
      updatedAt: new Date().toISOString(),
    };
    const snapshot = project;
    const operation = saveQueue.then(() => repository.save(snapshot));
    saveQueue = operation.catch(() => undefined);
    return operation.then(() => refreshSavedProjects());
  };

  const commitPianoEdit = (
    nextProject: ProjectSnapshot,
    selected?: Pick<ProjectClipNote, 'sourceId' | 'noteId'>,
  ): void => {
    if (nextProject === project) return;
    projectHistory.commit(project, nextProject);
    project = nextProject;
    selectedPianoNote = selected;
    updateProjectUi();
    void persistProject().catch((error: unknown) => {
      projectStatus.textContent = error instanceof Error
        ? error.message
        : 'Could not save the piano-roll edit.';
    });
  };

  const undoProjectEdit = (): void => {
    if (recorder.isRecording || anyTransportPlaying()) return;
    const previous = projectHistory.undo(project);
    if (!previous) return;
    project = previous;
    updateProjectUi();
    void persistProject().catch((error: unknown) => {
      projectStatus.textContent = error instanceof Error ? error.message : 'Could not save undo.';
    });
  };

  const redoProjectEdit = (): void => {
    if (recorder.isRecording || anyTransportPlaying()) return;
    const next = projectHistory.redo(project);
    if (!next) return;
    project = next;
    updateProjectUi();
    void persistProject().catch((error: unknown) => {
      projectStatus.textContent = error instanceof Error ? error.message : 'Could not save redo.';
    });
  };

  const deleteSelectedPianoNote = (): void => {
    if (!selectedClip || !selectedPianoNote || recorder.isRecording || anyTransportPlaying()) return;
    try {
      const next = deleteProjectClipNote(
        project,
        selectedClip.id,
        selectedPianoNote.sourceId,
        selectedPianoNote.noteId,
      );
      commitPianoEdit(next);
    } catch (error) {
      captureStatus.textContent = error instanceof Error ? error.message : 'Could not delete note.';
    }
  };

  const refreshMasterMeter = (): void => {
    if (!root.isConnected) return;
    const peak = masterBus.peakLevel;
    masterPeakMeter.value = peak;
    masterPeakLabel.textContent = peak > 0.00001 ? masterBus.peakDb.toFixed(1) + ' dBFS' : '−∞ dBFS';
    const reduction = masterBus.gainReductionDb;
    masterLimiterLabel.textContent = reduction < -0.5 ? 'Limiting ' + reduction.toFixed(1) + ' dB' : 'Limiter idle';
    masterLimiterLabel.classList.toggle('is-limiting', reduction < -0.5);
    window.requestAnimationFrame(refreshMasterMeter);
  };

  const enableAudio = async (): Promise<void> => {
    try {
      await Promise.all([masterBus.start(), audioRuntime.start()]);
      const context = audioRuntime.requireContext();
      sharedDelayEffect.setParameter('mix', 1, performance.now() / 1000);
      sharedReverbEffect.setParameter('mix', 1, performance.now() / 1000);
      applySharedReturnSettings();
      sharedDelayReturn = new SharedSendReturn('shared-delay-return', context, sharedDelayEffect, masterBus.inputNode);
      sharedReverbReturn = new SharedSendReturn('shared-reverb-return', context, sharedReverbEffect, masterBus.inputNode);
      await Promise.all([sharedDelayReturn.start(), sharedReverbReturn.start()]);
      audioReady = true;
      const trackStarts = project.tracks.map(async track => {
        ensureTrackRuntime(track);
        await ensureTrackAudioReady(track.id);
      });
      await Promise.all(trackStarts);
      updateStatus('Audio engine running');
      statusDot.classList.add('is-live');
      enableButton.textContent = 'Audio enabled';
      enableButton.disabled = true;
      applyTrackMix();
      masterBus.setParameter('volume', Number(masterVolumeInput.value), performance.now() / 1000);
      refreshMasterMeter();
      // Refresh sampler asset status after deferred audio decoding completes.
      updateProjectUi();
    } catch (error) {
      updateStatus(error instanceof Error ? error.message : 'Could not start audio');
      throw error;
    }
  };

  const startDesktopTone = async (): Promise<void> => {
    if (!audioReady) {
      try { await enableAudio(); } catch { return; }
    }
    if (!activeTrack()) { updateStatus('Add and select an instrument track before playing the theremin.'); return; }
    if (!audioReady || isDesktopPlaying) return;
    await ensureTrackAudioReady(project.activeTrackId);
    startNote(theremin.id, desktopNoteId, 48 + Number(xInput.value) * 36, 0.55);
    isDesktopPlaying = true;
    playButton.classList.add('is-playing');
    updateController();
  };

  const stopDesktopTone = (): void => {
    if (!isDesktopPlaying) return;
    stopNote(theremin.id, desktopNoteId);
    isDesktopPlaying = false;
    playButton.classList.remove('is-playing');
  };

  /** Stop sequenced playback and immediately silence live and one-shot voices. */
  const panicAllAudio = (): void => {
    stopDesktopTone();
    if (spatialNoteId) {
      stopNote(theremin.id, spatialNoteId);
      spatialNoteId = undefined;
    }
    arrangementTransport.stop();
    for (const resources of trackResources.values()) {
      resources.transport.stop();
      resources.instrument.panic();
    }
    noteOwners.clear();
  };

  const startRecording = (): void => {
    if (!persistenceReady || recorder.isRecording) return;
    if (anyTransportPlaying()) {
      arrangementTransport.stop();
      for (const resources of trackResources.values()) resources.transport.stop();
    }
    selectedClipId = undefined;
    selectedClip = undefined;
    selectedPianoNote = undefined;
    const track = activeTrack();
    if (!track) { captureStatus.textContent = 'Add an instrument track before recording.'; return; }
    if (!track.armed) {
      captureStatus.textContent = 'Arm this track before recording.';
      return;
    }
    recordingTrackId = track.id;
    recorder.start(performance.now() / 1000);
    recordStartButton.disabled = true;
    recordStopButton.disabled = false;
    trackSelect.disabled = true;
    addTrackButton.disabled = true;
    armTrackButton.disabled = true;
    muteTrackButton.disabled = true;
    soloTrackButton.disabled = true;
    trackVolumeInput.disabled = true;
    trackPanInput.disabled = true;
    captureStatus.textContent = 'Recording notes and X/Y controller movement…';
    updateClipUi();
  };

  const stopRecording = (): void => {
    if (!recorder.isRecording) return;
    const recording = recorder.stop(performance.now() / 1000);
    const beforeEdit = project;
    const destinationTrackId = recordingTrackId ?? project.activeTrackId;
    recordStartButton.disabled = !persistenceReady;
    recordStopButton.disabled = true;
    recordingTrackId = undefined;
    if (!recording) {
      updateProjectUi();
      updateClipUi();
      return;
    }

    project = {
      ...project,
      name: projectNameInput.value.trim() || project.name,
    };
    project = addRecordingToProject(project, destinationTrackId, recording);
    projectHistory.commit(beforeEdit, project);
    selectedClipId = recording.id;
    captureStatus.textContent = 'Captured ' + recording.events.length + ' events over ' +
      recording.durationSeconds.toFixed(2) + ' seconds. Saving to this device…';
    updateProjectUi();
    void persistProject().then(() => {
      projectStatus.textContent = repository.durability === 'persistent'
        ? 'Saved on this device'
        : 'Session only · browser storage unavailable';
      captureStatus.textContent = 'Recording saved to project "' + project.name + '".';
    }).catch((error: unknown) => {
      projectStatus.textContent = 'Save failed';
      captureStatus.textContent = error instanceof Error
        ? 'Recording is in memory, but could not be saved: ' + error.message
        : 'Recording is in memory, but could not be saved.';
    });
  };

  const initializeProject = async (): Promise<void> => {
    try {
      const saved = await repository.loadLatest();
      if (saved) project = saved;
      projectHistory.clear();
      if (!saved) await repository.save(project);
    } catch (error) {
      repository = new MemoryProjectRepository();
      project = createEmptyProject();
      projectStatus.textContent = 'Session only · local storage unavailable';
      captureStatus.textContent = error instanceof Error
        ? 'Could not open saved projects: ' + error.message
        : 'Could not open saved projects. This session will be temporary.';
    }

    persistenceReady = true;
    recordStartButton.disabled = !activeTrack()?.armed;
    projectSaveButton.disabled = false;
    if (repository.durability === 'persistent') {
      projectStatus.textContent = 'Local project storage ready';
    } else if (!projectStatus.textContent.startsWith('Session only')) {
      projectStatus.textContent = 'Session only · browser storage unavailable';
    }
    for (const track of project.tracks) ensureTrackRuntime(track);
    await refreshSavedProjects();
    await refreshAssetBrowser();
    enableButton.disabled = false;
    enterVrButton.disabled = false;
    playButton.disabled = !activeTrack();
    updateProjectUi();
  };

  arrangementTimeline.addEventListener('pointerdown', (event) => {
    if (recorder.isRecording || anyTransportPlaying()) return;
    const rect = arrangementTimeline.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;
    const hit = [...arrangementHitRegions].reverse().find(region =>
      x >= region.x && x <= region.x + region.width &&
      y >= region.y && y <= region.y + region.height,
    );
    if (!hit) return;

    const clip = project.clips.find(item => item.id === hit.clipId);
    if (!clip) return;
    const originalProject = project;
    const originalActiveTrackId = project.activeTrackId;
    resourceFor(originalActiveTrackId)?.instrument.stopAudition();
    project = setActiveProjectTrack(project, hit.trackId);
    selectedClipId = clip.id;
    selectedClip = clip;
    const isResizeHandle = hit.x + hit.width - x <= 12;
    arrangementDrag = {
      clipId: clip.id,
      pointerId: event.pointerId,
      pointerStartX: event.clientX,
      mode: isResizeHandle ? 'resize' : 'move',
      originalProject,
      originalStartBeats: clip.startBeats,
      originalLengthBeats: getClipDurationBeats(clip),
      originalTrackId: clip.trackId,
      originalActiveTrackId,
      previewTrackId: clip.trackId,
      previewStartBeats: clip.startBeats,
      previewLengthBeats: getClipDurationBeats(clip),
    };
    arrangementTimeline.setPointerCapture(event.pointerId);
    updateProjectUi();
    event.preventDefault();
  });

  arrangementTimeline.addEventListener('pointermove', (event) => {
    if (!arrangementDrag || arrangementDrag.pointerId !== event.pointerId) return;
    const metrics = getArrangementMetrics();
    const rect = arrangementTimeline.getBoundingClientRect();
    const deltaBeats = (event.clientX - arrangementDrag.pointerStartX) / metrics.pixelsPerBeat;
    const snapBeats = Number(gridSnapSelect.value);
    if (arrangementDrag.mode === 'resize') {
      const rawLength = Math.max(0.125, arrangementDrag.originalLengthBeats + deltaBeats);
      const snappedLength = snapBeats > 0
        ? Math.round(rawLength / snapBeats) * snapBeats
        : rawLength;
      arrangementDrag.previewLengthBeats = Math.max(0.125, snappedLength);
    } else {
      const localY = event.clientY - rect.top;
      const rowIndex = Math.floor((localY - metrics.top) / metrics.rowHeight);
      const boundedRow = Math.max(0, Math.min(metrics.tracks.length - 1, rowIndex));
      const targetTrack = metrics.tracks[boundedRow];
      const rawStart = Math.max(0, arrangementDrag.originalStartBeats + deltaBeats);
      const snappedStart = snapBeats > 0
        ? Math.round(rawStart / snapBeats) * snapBeats
        : rawStart;
      arrangementDrag.previewStartBeats = Math.max(0, snappedStart);
      if (targetTrack) arrangementDrag.previewTrackId = targetTrack.id;
    }
    drawArrangement({
      clipId: arrangementDrag.clipId,
      trackId: arrangementDrag.previewTrackId,
      startBeats: arrangementDrag.previewStartBeats,
      lengthBeats: arrangementDrag.previewLengthBeats,
    });
    event.preventDefault();
  });

  const finishArrangementDrag = (event: PointerEvent): void => {
    if (!arrangementDrag || arrangementDrag.pointerId !== event.pointerId) return;
    const drag = arrangementDrag;
    arrangementDrag = undefined;
    const clipMoved = drag.mode === 'move' && (
      drag.previewStartBeats !== drag.originalStartBeats ||
      drag.previewTrackId !== drag.originalTrackId
    );
    const clipResized = drag.mode === 'resize' &&
      drag.previewLengthBeats !== drag.originalLengthBeats;
    const activeTrackChanged = drag.originalActiveTrackId !== drag.previewTrackId;
    if (clipResized) {
      project = resizeProjectClip(project, drag.clipId, drag.previewLengthBeats);
    }
    if (clipMoved) {
      project = moveProjectClip(
        project,
        drag.clipId,
        drag.previewTrackId,
        drag.previewStartBeats,
      );
      project = setActiveProjectTrack(project, drag.previewTrackId);
    }
    if (clipMoved || clipResized || activeTrackChanged) {
      projectHistory.commit(drag.originalProject, project);
    }
    selectedClipId = drag.clipId;
    selectedClip = project.clips.find(clip => clip.id === selectedClipId);
    updateProjectUi();
    if (clipMoved || clipResized || activeTrackChanged) {
      void persistProject().catch((error: unknown) => {
        projectStatus.textContent = error instanceof Error
          ? error.message
          : 'Could not save the clip edit.';
      });
    }
    event.preventDefault();
  };

  arrangementTimeline.addEventListener('pointerup', finishArrangementDrag);
  arrangementTimeline.addEventListener('pointercancel', (event) => {
    if (!arrangementDrag || arrangementDrag.pointerId !== event.pointerId) return;
    const originalActiveTrackId = arrangementDrag.originalActiveTrackId;
    arrangementDrag = undefined;
    project = setActiveProjectTrack(project, originalActiveTrackId);
    selectedClip = project.clips.find(clip => clip.id === selectedClipId);
    updateProjectUi();
  });

  const commitTimingChange = (patch: { tempoBpm?: number; timeSignature?: { numerator: number; denominator: number } }): void => {
    try {
      const beforeEdit = project;
      project = updateProjectTiming(project, patch);
      projectHistory.commit(beforeEdit, project);
      updateProjectUi();
      void persistProject().catch((error: unknown) => {
        projectStatus.textContent = error instanceof Error ? error.message : 'Could not save project timing.';
      });
    } catch (error) {
      updateProjectUi();
      captureStatus.textContent = error instanceof Error ? error.message : 'Invalid musical timing.';
    }
  };

  tempoInput.addEventListener('change', () => {
    const tempo = Number(tempoInput.value);
    if (!Number.isFinite(tempo) || tempo < 20 || tempo > 300) {
      tempoInput.value = String(project.tempoBpm);
      return;
    }
    commitTimingChange({ tempoBpm: tempo });
  });

  timeSignatureSelect.addEventListener('change', () => {
    const [numeratorText, denominatorText] = timeSignatureSelect.value.split('/');
    const numerator = Number(numeratorText);
    const denominator = Number(denominatorText);
    if (!Number.isInteger(numerator) || !Number.isInteger(denominator)) {
      timeSignatureSelect.value = project.timeSignature.numerator + '/' + project.timeSignature.denominator;
      return;
    }
    commitTimingChange({ timeSignature: { numerator, denominator } });
  });

  const commitLoopRegion = (): void => {
    const startBar = Number(loopStartBarInput.value);
    const endBar = Number(loopEndBarInput.value);
    if (!Number.isInteger(startBar) || !Number.isInteger(endBar) ||
        startBar < 1 || endBar <= startBar) {
      captureStatus.textContent = 'Loop out must be a later bar than loop in.';
      updateProjectUi();
      return;
    }
    const beforeEdit = project;
    const beatsPerBar = project.timeSignature.numerator * 4 / project.timeSignature.denominator;
    project = updateProjectLoopRegion(project, {
      enabled: loopEnabledInput.checked,
      startBeat: (startBar - 1) * beatsPerBar,
      endBeat: (endBar - 1) * beatsPerBar,
    });
    projectHistory.commit(beforeEdit, project);
    updateProjectUi();
    void persistProject().catch((error: unknown) => {
      projectStatus.textContent = error instanceof Error ? error.message : 'Could not save loop region.';
    });
  };
  loopEnabledInput.addEventListener('change', commitLoopRegion);
  loopStartBarInput.addEventListener('change', commitLoopRegion);
  loopEndBarInput.addEventListener('change', commitLoopRegion);

  deleteTrackButton.addEventListener('click', () => {
    const selected = activeTrack();
    if (!selected || recorder.isRecording || anyTransportPlaying()) return;
    if (!window.confirm('Delete track "' + selected.name + '" and all clips on it? This cannot be undone.')) return;
    void (async () => {
      const resources = resourceFor(selected.id);
      if (resources) {
        resources.transport.dispose(); resources.unsubscribeTransport();
        parameterBus.unregisterTarget(resources.instrument.id); parameterBus.unregisterTarget(resources.bus.id);
        await rack.remove(resources.instrument.id); await rack.remove(resources.bus.id);
        trackResources.delete(selected.id);
      }
      project = deleteProjectTrack(project, selected.id);
      projectHistory.clear(); selectedClipId = undefined; selectedClip = undefined; selectedPianoNote = undefined;
      updateProjectUi(); await persistProject();
      captureStatus.textContent = 'Deleted ' + selected.name + ' and its clips.';
    })().catch((error: unknown) => { projectStatus.textContent = error instanceof Error ? error.message : 'Could not delete track.'; });
  });

  trackSelect.addEventListener('change', () => {
    if (recorder.isRecording) return;
    const beforeEdit = project;
    resourceFor(project.activeTrackId)?.instrument.stopAudition();
    project = setActiveProjectTrack(project, trackSelect.value);
    projectHistory.commit(beforeEdit, project);
    selectedClipId = undefined;
    selectedClip = undefined;
    selectedPianoNote = undefined;
    updateProjectUi();
    void persistProject().catch((error: unknown) => {
      projectStatus.textContent = error instanceof Error ? error.message : 'Could not save active track';
    });
  });

  addTrackButton.addEventListener('click', () => {
    if (recorder.isRecording) return;
    if (addTrackButton.dataset.confirmed !== 'true') {
      get<HTMLDialogElement>('.add-track-dialog')?.showModal();
      return;
    }
    delete addTrackButton.dataset.confirmed;
    const count = project.tracks.length + 1;
    const instrumentType = newInstrumentTypeSelect.value;
    if (!isInstrumentType(instrumentType)) return;
    const moduleId = instrumentType + '-' + (globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36));
    const trackName = getInstrumentLabel(instrumentType) + ' ' + String(count).padStart(2, '0');
    const beforeEdit = project;
    project = addInstrumentTrack(project, trackName, moduleId, new Date(), instrumentType);
    projectHistory.commit(beforeEdit, project);
    const track = activeTrack();
    if (!track) return;
    ensureTrackRuntime(track);
    selectedClipId = undefined;
    selectedClip = undefined;
    updateProjectUi();
    void persistProject().catch((error: unknown) => {
      projectStatus.textContent = error instanceof Error ? error.message : 'Could not save new track';
    });
  });

  sampleFileInput.addEventListener('change', () => {
    const file = sampleFileInput.files?.[0];
    const track = activeTrack();
    if (!file) return;
    if (!track) { sampleStatus.textContent = 'Add a Sampler track before importing audio.'; sampleFileInput.value = ''; return; }
    if (recorder.isRecording || anyTransportPlaying()) {
      sampleStatus.textContent = 'Stop recording and playback before replacing a sample.';
      sampleFileInput.value = '';
      return;
    }
    if (track.instrumentType !== 'sampler') {
      sampleStatus.textContent = 'Select a Sampler track before importing audio.';
      sampleFileInput.value = '';
      return;
    }
    if (file.size > 25 * 1024 * 1024) {
      sampleStatus.textContent = 'Sample files must be 25 MB or smaller.';
      sampleFileInput.value = '';
      return;
    }

    sampleStatus.textContent = 'Importing ' + file.name + '…';
    void (async () => {
      const data = await file.arrayBuffer();
      const assetId = 'sample-' + (globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36));
      await sampleAssets.save({
        id: assetId,
        name: file.name,
        mimeType: file.type || 'application/octet-stream',
        data,
        updatedAt: new Date().toISOString(),
      });
      await refreshAssetBrowser();
      const rootNote = Number(samplerZoneRootInput?.value ?? 60), lowNote = Number(samplerZoneLowInput?.value ?? 0), highNote = Number(samplerZoneHighInput?.value ?? 127);
      const lowVelocity = Number(samplerZoneLowVelocityInput?.value ?? 1), highVelocity = Number(samplerZoneHighVelocityInput?.value ?? 127);
      if (![rootNote, lowNote, highNote].every(Number.isInteger) || rootNote < 0 || rootNote > 127 || lowNote < 0 || highNote > 127 || lowNote > rootNote || rootNote > highNote || ![lowVelocity, highVelocity].every(Number.isInteger) || lowVelocity < 1 || highVelocity > 127 || lowVelocity > highVelocity) throw new Error('Sampler mapping must have ordered MIDI key and velocity ranges.');
      const beforeEdit = project; const previousZones = track.samplerSampleZones ?? [];
      const nextZone = { rootNote, lowNote, highNote, assetId, lowVelocity, highVelocity };
      const samplerSampleZones = [...previousZones.filter(zone => !(zone.rootNote === rootNote && zone.lowVelocity === lowVelocity && zone.highVelocity === highVelocity)), nextZone];
      project = updateProjectTrack(project, track.id, { sampleAssetId: assetId, sampleFileName: file.name, samplerSampleZones, samplerSettings: { ...(track.samplerSettings ?? DEFAULT_SAMPLER_SETTINGS), rootNote } });
      projectHistory.commit(beforeEdit, project); const resources = resourceFor(track.id); resources?.instrument.clearSample();
      if (audioReady && resources) {
        const mapped = await Promise.all(samplerSampleZones.map(async zone => { const saved = await sampleAssets.load(zone.assetId); if (!saved) throw new Error('Could not reload sampler zone asset: ' + zone.assetId); return { rootNote: zone.rootNote, lowNote: zone.lowNote, highNote: zone.highNote, lowVelocity: zone.lowVelocity, highVelocity: zone.highVelocity, data: saved.data }; }));
        await resources.instrument.loadSamplerSamples(mapped);
      }
      sampleStatus.textContent = audioReady ? 'Added zone: ' + file.name + ' · root MIDI ' + rootNote + ' · keys ' + lowNote + '–' + highNote + ' · velocity ' + lowVelocity + '–' + highVelocity : 'Stored zone: ' + file.name + ' · root MIDI ' + rootNote + ' · enable audio to decode';
      updateProjectUi();
      await persistProject();
      await refreshAssetBrowser();
    })().catch((error: unknown) => {
      sampleStatus.textContent = error instanceof Error
        ? 'Sample import failed: ' + error.message
        : 'Sample import failed.';
    });
    sampleFileInput.value = '';
  });

  const saveSamplerSettings = (patch: Partial<SamplerSettings>): void => {
    const track = activeTrack();
    if (!track || track.instrumentType !== 'sampler') return;
    const current = track.samplerSettings ?? DEFAULT_SAMPLER_SETTINGS;
    const next: SamplerSettings = {
      ...current,
      ...patch,
    };
    const startPosition = Math.max(0, Math.min(0.998, next.startPosition));
    const endPosition = Math.max(startPosition + 0.001, Math.min(1, next.endPosition));
    const loopStart = Math.max(startPosition, Math.min(endPosition - 0.001, next.loopStart));
    const loopEnd = Math.max(loopStart + 0.001, Math.min(endPosition, next.loopEnd));
    const normalized: SamplerSettings = {
      ...next, startPosition, endPosition, loopStart, loopEnd,
      rootNote: Math.max(0, Math.min(127, Math.round(next.rootNote))),
      attackSeconds: Math.max(0.001, Math.min(2, next.attackSeconds)),
      decaySeconds: Math.max(0.001, Math.min(5, next.decaySeconds)),
      sustainLevel: Math.max(0.01, Math.min(1, next.sustainLevel)),
      releaseSeconds: Math.max(0.01, Math.min(5, next.releaseSeconds)),
    };
    const beforeEdit = project;
    project = updateProjectTrack(project, track.id, { samplerSettings: normalized });
    projectHistory.commit(beforeEdit, project);
    resourceFor(track.id)?.instrument.setSamplerSettings(normalized);
    updateProjectUi();
    void persistProject().catch((error: unknown) => {
      sampleStatus.textContent = error instanceof Error ? error.message : 'Could not save sampler settings.';
    });
  };

  samplerBatchFilesInput.addEventListener('change', () => {
    pendingSamplerBatch = undefined;
    samplerBatchPreview.hidden = true;
    samplerBatchPreview.replaceChildren();
    samplerBatchConfirmButton.hidden = true;
    samplerBatchCancelButton.hidden = true;
    samplerBatchImportButton.disabled = !samplerBatchFilesInput.files?.length || recorder.isRecording || anyTransportPlaying();
  });

  samplerLibraryBatchSelect.addEventListener('focus', () => {
    const selectedIds = new Set(Array.from(samplerLibraryBatchSelect.selectedOptions, option => option.value));
    void sampleAssets.list().then(assets => {
      samplerLibraryBatchSelect.replaceChildren();
      for (const asset of assets.sort((a, b) => a.name.localeCompare(b.name))) {
        const option = document.createElement('option');
        option.value = asset.id;
        option.textContent = asset.name;
        option.selected = selectedIds.has(asset.id);
        samplerLibraryBatchSelect.append(option);
      }
      samplerLibraryBatchPrepare.disabled = samplerLibraryBatchSelect.selectedOptions.length === 0 || recorder.isRecording || anyTransportPlaying();
      if (assets.length === 0) {
        const empty = document.createElement('option');
        empty.value = '';
        empty.textContent = 'No samples in the local library';
        samplerLibraryBatchSelect.append(empty);
      }
    }).catch(error => {
      samplerZoneEditStatus.textContent = error instanceof Error ? error.message : 'Could not list local audio samples.';
    });
  });
  samplerLibraryBatchSelect.addEventListener('change', () => {
    samplerLibraryBatchPrepare.disabled = samplerLibraryBatchSelect.selectedOptions.length === 0 || recorder.isRecording || anyTransportPlaying();
  });
  samplerLibraryBatchPrepare.addEventListener('click', () => {
    const track = activeTrack();
    const assetIds = Array.from(samplerLibraryBatchSelect.selectedOptions, option => option.value).filter(Boolean);
    if (!track || track.instrumentType !== 'sampler' || assetIds.length === 0 || recorder.isRecording || anyTransportPlaying()) return;
    samplerLibraryBatchPrepare.disabled = true;
    void (async () => {
      const assets = await Promise.all(assetIds.map(async id => {
        const asset = await sampleAssets.load(id);
        if (!asset) throw new Error('A selected library sample is no longer available.');
        return asset;
      }));
      const zones = createAutoMappedSampleZones(assets.map(asset => ({ assetId: asset.id, name: asset.name })));
      pendingSamplerBatch = { trackId: track.id, zones, names: assets.map(asset => asset.name) };
      samplerBatchPreview.replaceChildren();
      const heading = document.createElement('strong');
      heading.textContent = zones.length + ' existing library samples · full velocity range 1–127';
      samplerBatchPreview.append(heading);
      const list = document.createElement('ul');
      for (const zone of zones) {
        const item = document.createElement('li');
        item.textContent = assets.find(asset => asset.id === zone.assetId)?.name + ' · root MIDI ' + zone.rootNote + ' · keys ' + zone.lowNote + '–' + zone.highNote + ' · velocity ' + zone.lowVelocity + '–' + zone.highVelocity;
        list.append(item);
      }
      samplerBatchPreview.append(list);
      samplerBatchPreview.hidden = false;
      samplerBatchConfirmButton.hidden = false;
      samplerBatchCancelButton.hidden = false;
      samplerBatchConfirmButton.disabled = false;
      sampleStatus.textContent = 'Library preview ready. No files were duplicated and your current zone map is unchanged.';
    })().catch(error => {
      sampleStatus.textContent = error instanceof Error ? 'Library auto-map failed: ' + error.message : 'Library auto-map failed.';
    }).finally(() => {
      samplerLibraryBatchPrepare.disabled = samplerLibraryBatchSelect.selectedOptions.length === 0 || recorder.isRecording || anyTransportPlaying();
    });
  });

  samplerZoneSelect.addEventListener('change', () => {
    selectedSamplerZoneIndex = Number(samplerZoneSelect.value) || 0;
    updateProjectUi();
  });
  samplerZoneAssetSelect.addEventListener('focus', () => {
    const selectedAssetId = samplerZoneAssetSelect.value;
    void sampleAssets.list().then(assets => {
      samplerZoneAssetSelect.replaceChildren();
      const placeholder = document.createElement('option');
      placeholder.value = '';
      placeholder.textContent = assets.length ? 'Choose an existing sample…' : 'No samples in the local library';
      samplerZoneAssetSelect.append(placeholder);
      for (const asset of assets.sort((a, b) => a.name.localeCompare(b.name))) {
        const option = document.createElement('option');
        option.value = asset.id;
        option.textContent = asset.name;
        samplerZoneAssetSelect.append(option);
      }
      if (assets.some(asset => asset.id === selectedAssetId)) samplerZoneAssetSelect.value = selectedAssetId;
      samplerZoneAssignAsset.disabled = !samplerZoneAssetSelect.value || recorder.isRecording || anyTransportPlaying();
      samplerZoneAddAsset.disabled = !samplerZoneAssetSelect.value || recorder.isRecording || anyTransportPlaying();
    }).catch(error => {
      samplerZoneEditStatus.textContent = error instanceof Error ? error.message : 'Could not list local audio samples.';
    });
  });
  samplerZoneAssetSelect.addEventListener('change', () => {
    samplerZoneAssignAsset.disabled = !samplerZoneAssetSelect.value || recorder.isRecording || anyTransportPlaying();
    samplerZoneAddAsset.disabled = !samplerZoneAssetSelect.value || recorder.isRecording || anyTransportPlaying();
  });
  samplerEditLoop.addEventListener('change', () => {
    samplerEditLoopStart.disabled = !samplerEditLoop.checked || recorder.isRecording;
    samplerEditLoopEnd.disabled = !samplerEditLoop.checked || recorder.isRecording;
  });
  samplerZoneApply.addEventListener('click', () => {
    const track = activeTrack();
    const zones = track?.samplerSampleZones ?? [];
    const current = zones[selectedSamplerZoneIndex];
    if (!track || !current) return;
    const rootNote = Number(samplerEditRoot.value), lowNote = Number(samplerEditLow.value), highNote = Number(samplerEditHigh.value);
    const lowVelocity = Number(samplerEditLowVelocity.value), highVelocity = Number(samplerEditHighVelocity.value);
    const roundRobinGroup = samplerEditRoundRobin.value.trim();
    const loopStartSeconds = Number(samplerEditLoopStart.value);
    const loopEndSeconds = Number(samplerEditLoopEnd.value);
    if (samplerEditLoop.checked && (!Number.isFinite(loopStartSeconds) || !Number.isFinite(loopEndSeconds) || loopStartSeconds < 0 || loopEndSeconds <= loopStartSeconds)) {
      samplerZoneEditStatus.textContent = 'Zone loop end must be greater than its non-negative start.';
      return;
    }
    if (![rootNote, lowNote, highNote].every(Number.isInteger) || rootNote < 0 || rootNote > 127 || lowNote < 0 || highNote > 127 || lowNote > rootNote || rootNote > highNote || ![lowVelocity, highVelocity].every(Number.isInteger) || lowVelocity < 1 || highVelocity > 127 || lowVelocity > highVelocity) {
      samplerZoneEditStatus.textContent = 'Use a root inside the key range and ordered MIDI/velocity values.';
      return;
    }
    const nextZone = {
      ...current, rootNote, lowNote, highNote, lowVelocity, highVelocity,
      ...(roundRobinGroup ? { roundRobinGroup } : { roundRobinGroup: undefined }),
      ...(samplerEditLoop.checked ? { loopStartSeconds, loopEndSeconds } : { loopStartSeconds: undefined, loopEndSeconds: undefined }),
    };
    const nextZones = zones.map((zone, index) => index === selectedSamplerZoneIndex ? nextZone : zone);
    const beforeEdit = project;
    project = updateProjectTrack(project, track.id, { samplerSampleZones: nextZones });
    const resources = resourceFor(track.id);
    void (async () => {
      if (audioReady && resources) {
        const mapped = await Promise.all(nextZones.map(async zone => {
          const asset = await sampleAssets.load(zone.assetId);
          if (!asset) throw new Error('Could not reload sampler zone asset: ' + zone.assetId);
          return { rootNote: zone.rootNote, lowNote: zone.lowNote, highNote: zone.highNote, lowVelocity: zone.lowVelocity, highVelocity: zone.highVelocity, roundRobinGroup: zone.roundRobinGroup, loopStartSeconds: zone.loopStartSeconds, loopEndSeconds: zone.loopEndSeconds, data: asset.data };
        }));
        await resources.instrument.loadSamplerSamples(mapped);
      }
      projectHistory.commit(beforeEdit, project);
      samplerZoneEditStatus.textContent = 'Zone mapping updated.';
      updateProjectUi();
      await persistProject();
    })().catch(error => {
      project = beforeEdit;
      samplerZoneEditStatus.textContent = error instanceof Error ? error.message : 'Could not update zone.';
      updateProjectUi();
    });
  });
  const replaceSamplerZones = (
    track: ProjectTrack,
    nextZones: NonNullable<ProjectTrack['samplerSampleZones']>,
    nextSelectedIndex: number,
    status: string,
  ): void => {
    const beforeEdit = project;
    project = updateProjectTrack(project, track.id, { samplerSampleZones: nextZones });
    const resources = resourceFor(track.id);
    void (async () => {
      if (audioReady && resources) {
        const mapped = await Promise.all(nextZones.map(async zone => {
          const asset = await sampleAssets.load(zone.assetId);
          if (!asset) throw new Error('Could not reload sampler zone asset: ' + zone.assetId);
          return {
            rootNote: zone.rootNote, lowNote: zone.lowNote, highNote: zone.highNote,
            lowVelocity: zone.lowVelocity, highVelocity: zone.highVelocity,
            roundRobinGroup: zone.roundRobinGroup,
            loopStartSeconds: zone.loopStartSeconds, loopEndSeconds: zone.loopEndSeconds,
            data: asset.data,
          };
        }));
        await resources.instrument.loadSamplerSamples(mapped);
      }
      projectHistory.commit(beforeEdit, project);
      selectedSamplerZoneIndex = nextSelectedIndex;
      samplerZoneEditStatus.textContent = status;
      updateProjectUi();
      await persistProject();
    })().catch(error => {
      project = beforeEdit;
      samplerZoneEditStatus.textContent = error instanceof Error ? error.message : 'Could not update sampler zones.';
      updateProjectUi();
    });
  };

  samplerZoneAssignAsset.addEventListener('click', () => {
    const track = activeTrack(), zones = track?.samplerSampleZones ?? [];
    const current = zones[selectedSamplerZoneIndex];
    const assetId = samplerZoneAssetSelect.value;
    if (!track || !current || !assetId || recorder.isRecording || anyTransportPlaying()) return;
    void (async () => {
      const asset = await sampleAssets.load(assetId);
      if (!asset) throw new Error('The selected library sample is no longer available.');
      const nextZones = zones.map((zone, index) => index === selectedSamplerZoneIndex ? { ...zone, assetId } : zone);
      replaceSamplerZones(track, nextZones, selectedSamplerZoneIndex, 'Zone sample replaced with “' + asset.name + '”. All key, velocity, round-robin and loop settings were preserved.');
      samplerZoneAssetSelect.value = '';
    })().catch(error => {
      samplerZoneEditStatus.textContent = error instanceof Error ? error.message : 'Could not assign the library sample.';
    });
  });

  samplerBatchImportButton.addEventListener('click', () => {
    const track = activeTrack();
    const files = Array.from(samplerBatchFilesInput.files ?? []);
    if (!track || track.instrumentType !== 'sampler' || files.length === 0) return;
    if (recorder.isRecording || anyTransportPlaying()) {
      sampleStatus.textContent = 'Stop recording and playback before importing a sample set.';
      return;
    }
    if (files.some(file => file.size > 25 * 1024 * 1024)) {
      sampleStatus.textContent = 'Each sample file must be 25 MB or smaller.';
      return;
    }
    samplerBatchImportButton.disabled = true;
    sampleStatus.textContent = 'Preparing ' + files.length + ' samples and calculating key ranges…';
    void (async () => {
      const saved = await Promise.all(files.map(async file => {
        const asset = {
          id: 'sample-' + (globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36) + Math.random().toString(36).slice(2)),
          name: file.name,
          mimeType: file.type || 'application/octet-stream',
          data: await file.arrayBuffer(),
          updatedAt: new Date().toISOString(),
        };
        await sampleAssets.save(asset);
        return asset;
      }));
      const zones = createAutoMappedSampleZones(saved.map(asset => ({ assetId: asset.id, name: asset.name })));
      await refreshAssetBrowser();
      pendingSamplerBatch = { trackId: track.id, zones, names: saved.map(asset => asset.name) };
      samplerBatchPreview.replaceChildren();
      const heading = document.createElement('strong');
      heading.textContent = zones.length + ' samples · full velocity range 1–127';
      samplerBatchPreview.append(heading);
      const list = document.createElement('ul');
      for (let index = 0; index < zones.length; index += 1) {
        const zone = zones[index]!;
        const item = document.createElement('li');
        item.textContent = saved.find(asset => asset.id === zone.assetId)?.name + ' · root MIDI ' + zone.rootNote + ' · keys ' + zone.lowNote + '–' + zone.highNote + ' · velocity ' + zone.lowVelocity + '–' + zone.highVelocity;
        list.append(item);
      }
      samplerBatchPreview.append(list);
      samplerBatchPreview.hidden = false;
      samplerBatchConfirmButton.hidden = false;
      samplerBatchCancelButton.hidden = false;
      samplerBatchConfirmButton.disabled = false;
      sampleStatus.textContent = 'Preview ready. Your existing sampler map has not been changed.';
    })().catch(error => {
      sampleStatus.textContent = error instanceof Error ? 'Batch import failed: ' + error.message : 'Batch import failed.';
    }).finally(() => {
      samplerBatchImportButton.disabled = !samplerBatchFilesInput.files?.length || recorder.isRecording || anyTransportPlaying();
    });
  });

  samplerBatchConfirmButton.addEventListener('click', () => {
    const pending = pendingSamplerBatch;
    const track = activeTrack();
    if (!pending || !track || track.id !== pending.trackId || track.instrumentType !== 'sampler' ||
      recorder.isRecording || anyTransportPlaying()) return;
    pendingSamplerBatch = undefined;
    replaceSamplerZones(track, pending.zones, 0,
      'Auto-mapped ' + pending.zones.length + ' samples across MIDI keys 0–127. Each root note came from its filename.');
    samplerBatchFilesInput.value = '';
    samplerBatchPreview.hidden = true;
    samplerBatchPreview.replaceChildren();
    samplerBatchConfirmButton.hidden = true;
    samplerBatchCancelButton.hidden = true;
    samplerBatchImportButton.disabled = true;
    sampleStatus.textContent = 'Applied the reviewed sampler zone map.';
  });

  samplerBatchCancelButton.addEventListener('click', () => {
    pendingSamplerBatch = undefined;
    samplerBatchPreview.hidden = true;
    samplerBatchPreview.replaceChildren();
    samplerBatchConfirmButton.hidden = true;
    samplerBatchCancelButton.hidden = true;
    sampleStatus.textContent = 'Auto-map preview cancelled. Your existing zone map is unchanged.';
  });

  samplerZoneAddAsset.addEventListener('click', () => {
    const track = activeTrack(), zones = track?.samplerSampleZones ?? [];
    const assetId = samplerZoneAssetSelect.value;
    if (!track || !assetId || recorder.isRecording || anyTransportPlaying()) return;
    const rootNote = Number(samplerZoneRootInput.value);
    const lowNote = Number(samplerZoneLowInput.value);
    const highNote = Number(samplerZoneHighInput.value);
    const lowVelocity = Number(samplerZoneLowVelocityInput.value);
    const highVelocity = Number(samplerZoneHighVelocityInput.value);
    if (![rootNote, lowNote, highNote].every(Number.isInteger) || rootNote < 0 || rootNote > 127 || lowNote < 0 || highNote > 127 || lowNote > rootNote || rootNote > highNote || ![lowVelocity, highVelocity].every(Number.isInteger) || lowVelocity < 1 || highVelocity > 127 || lowVelocity > highVelocity) {
      samplerZoneEditStatus.textContent = 'Set a valid root note, key range and velocity range in the new-zone fields first.';
      return;
    }
    void (async () => {
      const asset = await sampleAssets.load(assetId);
      if (!asset) throw new Error('The selected library sample is no longer available.');
      const nextZones = [...zones.filter(zone => !(zone.rootNote === rootNote && zone.lowVelocity === lowVelocity && zone.highVelocity === highVelocity)), { rootNote, lowNote, highNote, assetId, lowVelocity, highVelocity }];
      replaceSamplerZones(track, nextZones, nextZones.length - 1, 'Added “' + asset.name + '” as a new zone · root ' + rootNote + ' · keys ' + lowNote + '–' + highNote + ' · velocity ' + lowVelocity + '–' + highVelocity + '.');
      samplerZoneAssetSelect.value = '';
    })().catch(error => {
      samplerZoneEditStatus.textContent = error instanceof Error ? error.message : 'Could not add the library sample as a zone.';
    });
  });

  samplerZoneDuplicate.addEventListener('click', () => {
    const track = activeTrack(), zones = track?.samplerSampleZones ?? [];
    const current = zones[selectedSamplerZoneIndex];
    if (!track || !current) return;
    const nextZones: NonNullable<ProjectTrack['samplerSampleZones']> = [...zones, { ...current }];
    replaceSamplerZones(track, nextZones, nextZones.length - 1, 'Zone duplicated. Adjust its key or velocity range to create a new layer.');
  });

  samplerZoneSplit.addEventListener('click', () => {
    const track = activeTrack(), zones = track?.samplerSampleZones ?? [];
    const current = zones[selectedSamplerZoneIndex];
    if (!track || !current) return;
    const lowVelocity = current.lowVelocity ?? 1;
    const highVelocity = current.highVelocity ?? 127;
    if (highVelocity - lowVelocity < 1) {
      samplerZoneEditStatus.textContent = 'This zone needs at least two velocity values to split.';
      return;
    }
    const splitVelocity = Math.floor((lowVelocity + highVelocity) / 2);
    const lower = { ...current, lowVelocity, highVelocity: splitVelocity };
    const upper = { ...current, lowVelocity: splitVelocity + 1, highVelocity };
    const nextZones: NonNullable<ProjectTrack['samplerSampleZones']> = [
      ...zones.slice(0, selectedSamplerZoneIndex),
      lower,
      upper,
      ...zones.slice(selectedSamplerZoneIndex + 1),
    ];
    replaceSamplerZones(
      track,
      nextZones,
      selectedSamplerZoneIndex + 1,
      'Zone split into velocity ' + lowVelocity + '–' + splitVelocity + ' and ' + (splitVelocity + 1) + '–' + highVelocity + '.',
    );
  });

  samplerZoneKeySplit.addEventListener('click', () => {
    const track = activeTrack(), zones = track?.samplerSampleZones ?? [];
    const current = zones[selectedSamplerZoneIndex];
    if (!track || !current) return;
    const lowNote = current.lowNote ?? 0;
    const highNote = current.highNote ?? 127;
    if (highNote - lowNote < 1) {
      samplerZoneEditStatus.textContent = 'This zone needs at least two MIDI keys to split.';
      return;
    }
    const splitNote = Math.floor((lowNote + highNote) / 2);
    const lower = {
      ...current,
      lowNote,
      highNote: splitNote,
      rootNote: Math.max(lowNote, Math.min(splitNote, current.rootNote)),
    };
    const upper = {
      ...current,
      lowNote: splitNote + 1,
      highNote,
      rootNote: Math.max(splitNote + 1, Math.min(highNote, current.rootNote)),
    };
    const nextZones: NonNullable<ProjectTrack['samplerSampleZones']> = [
      ...zones.slice(0, selectedSamplerZoneIndex),
      lower,
      upper,
      ...zones.slice(selectedSamplerZoneIndex + 1),
    ];
    replaceSamplerZones(
      track,
      nextZones,
      selectedSamplerZoneIndex + 1,
      'Zone split into keys ' + lowNote + '–' + splitNote + ' and ' + (splitNote + 1) + '–' + highNote + '. Root notes were adjusted to remain inside each range.',
    );
  });

  samplerAuditionVelocityButton.addEventListener('click', () => {
    const track = activeTrack(), zones = track?.samplerSampleZones ?? [];
    const zone = zones[selectedSamplerZoneIndex];
    const resources = track ? resourceFor(track.id) : undefined;
    const velocity = Number(samplerAuditionVelocityInput.value);
    if (!audioReady || !zone || !resources || !Number.isInteger(velocity) || velocity < 1 || velocity > 127) {
      samplerZoneEditStatus.textContent = 'Enable audio, select a mapped zone, and enter a velocity from 1 to 127.';
      return;
    }
    resources.instrument.auditionSamplerVelocity(zone.rootNote, velocity);
    samplerZoneEditStatus.textContent = 'Auditioning the mapped response at MIDI velocity ' + velocity + ' for root note ' + zone.rootNote + '.';
  });

  samplerZonePreview.addEventListener('click', () => {
    const track = activeTrack(), zone = track?.samplerSampleZones?.[selectedSamplerZoneIndex];
    const resources = track ? resourceFor(track.id) : undefined;
    if (!audioReady || !zone || !resources) {
      samplerZoneEditStatus.textContent = 'Enable audio and select a mapped zone before previewing.';
      return;
    }
    const zonesWithSameRoot = (track?.samplerSampleZones ?? []).filter(item => item.rootNote === zone.rootNote);
    const indexWithinRoot = zonesWithSameRoot.indexOf(zone);
    resources.instrument.auditionSampleZone(zone.rootNote, indexWithinRoot);
    samplerZoneEditStatus.textContent = 'Previewing zone ' + (selectedSamplerZoneIndex + 1) + ' at its root note.';
  });
  samplerZoneDelete.addEventListener('click', () => {
    const track = activeTrack(), zones = track?.samplerSampleZones ?? [];
    if (!track || !zones[selectedSamplerZoneIndex]) return;
    if (zones.length === 1) {
      samplerZoneEditStatus.textContent = 'Keep at least one zone; remove or replace the sampler track to clear its sample.';
      return;
    }
    const beforeEdit = project, nextZones = zones.filter((_, index) => index !== selectedSamplerZoneIndex);
    project = updateProjectTrack(project, track.id, { samplerSampleZones: nextZones });
    const resources = resourceFor(track.id);
    void (async () => {
      if (audioReady && resources) {
        const mapped = await Promise.all(nextZones.map(async zone => {
          const asset = await sampleAssets.load(zone.assetId);
          if (!asset) throw new Error('Could not reload sampler zone asset: ' + zone.assetId);
          return { rootNote: zone.rootNote, lowNote: zone.lowNote, highNote: zone.highNote, lowVelocity: zone.lowVelocity, highVelocity: zone.highVelocity, roundRobinGroup: zone.roundRobinGroup, loopStartSeconds: zone.loopStartSeconds, loopEndSeconds: zone.loopEndSeconds, data: asset.data };
        }));
        await resources.instrument.loadSamplerSamples(mapped);
      }
      projectHistory.commit(beforeEdit, project);
      selectedSamplerZoneIndex = Math.min(selectedSamplerZoneIndex, nextZones.length - 1);
      samplerZoneEditStatus.textContent = 'Zone removed. The audio asset remains in the library.';
      updateProjectUi();
      await persistProject();
    })().catch(error => {
      project = beforeEdit;
      samplerZoneEditStatus.textContent = error instanceof Error ? error.message : 'Could not delete zone.';
      updateProjectUi();
    });
  });

  sampleAuditionButton.addEventListener('click', () => {
    const selected = activeTrack();
    const resources = selected ? resourceFor(selected.id) : undefined;
    if (!audioReady || !resources?.instrument.hasSample) {
      sampleStatus.textContent = 'Enable audio and load a sample before auditioning.';
      return;
    }
    resources.instrument.auditionSample();
    sampleAuditionStopButton.disabled = false;
  });
  sampleAuditionStopButton.addEventListener('click', () => { const selected = activeTrack(); if (selected) resourceFor(selected.id)?.instrument.stopAudition(); });
  samplerPlaybackMode.addEventListener('change', () =>
    saveSamplerSettings({ playbackMode: samplerPlaybackMode.value as SamplerSettings['playbackMode'] }));
  samplerStartInput.addEventListener('input', () =>
    saveSamplerSettings({ startPosition: Number(samplerStartInput.value) }));
  samplerEndInput.addEventListener('input', () =>
    saveSamplerSettings({ endPosition: Number(samplerEndInput.value) }));
  samplerLoopInput.addEventListener('change', () =>
    saveSamplerSettings({ loopEnabled: samplerLoopInput.checked }));
  samplerLoopStartInput.addEventListener('input', () =>
    saveSamplerSettings({ loopStart: Number(samplerLoopStartInput.value) }));
  samplerLoopEndInput.addEventListener('input', () =>
    saveSamplerSettings({ loopEnd: Number(samplerLoopEndInput.value) }));
  samplerRootNoteInput.addEventListener('change', () =>
    saveSamplerSettings({ rootNote: Number(samplerRootNoteInput.value) }));
  samplerAttackInput.addEventListener('change', () =>
    saveSamplerSettings({ attackSeconds: Number(samplerAttackInput.value) }));
  samplerDecayInput.addEventListener('change', () =>
    saveSamplerSettings({ decaySeconds: Number(samplerDecayInput.value) }));
  samplerSustainInput.addEventListener('change', () =>
    saveSamplerSettings({ sustainLevel: Number(samplerSustainInput.value) }));
  samplerReleaseInput.addEventListener('change', () =>
    saveSamplerSettings({ releaseSeconds: Number(samplerReleaseInput.value) }));

  if (!vocalGuideFileInput || !vocalGuideCanvas || !vocalGuideBpmInput || !vocalGuideAnalyzeButton || !vocalGuidePreviewButton || !vocalGuideStopButton || !vocalGuideAddTrackButton || !vocalGuideReadout || !vocalBackingPromptInput || !vocalBackingDurationInput || !vocalBackingGenerateButton || !vocalStemVariation || !vocalStemSeparateButton) return;

  const drawVocalWaveform = (buffer: AudioBuffer, phrases: VocalAnalysisResult['phrases'] = []): void => {
    const canvas = vocalGuideCanvas;
    const context = canvas.getContext('2d');
    if (!context) return;
    const width = canvas.width; const height = canvas.height;
    context.clearRect(0, 0, width, height);
    context.fillStyle = '#100f18'; context.fillRect(0, 0, width, height);
    const samples = buffer.getChannelData(0);
    const columns = width;
    const stride = Math.max(1, Math.floor(samples.length / columns));
    context.strokeStyle = 'rgba(145, 132, 174, .5)'; context.lineWidth = 1;
    for (let x = 0; x < columns; x += 1) {
      let peak = 0;
      const start = x * stride;
      for (let i = start; i < Math.min(samples.length, start + stride); i += 1) peak = Math.max(peak, Math.abs(samples[i] ?? 0));
      const bar = Math.max(1, peak * (height * 0.82));
      context.beginPath(); context.moveTo(x + 0.5, (height - bar) / 2); context.lineTo(x + 0.5, (height + bar) / 2); context.stroke();
    }
    context.fillStyle = 'rgba(65, 205, 145, .12)';
    for (const phrase of phrases) {
      const x = phrase.startSeconds / buffer.duration * width;
      const w = (phrase.endSeconds - phrase.startSeconds) / buffer.duration * width;
      context.fillRect(x, 0, w, height);
    }
    context.strokeStyle = 'rgba(99, 220, 165, .9)'; context.lineWidth = 1;
    for (const phrase of phrases) {
      const x = phrase.startSeconds / buffer.duration * width;
      const end = phrase.endSeconds / buffer.duration * width;
      context.beginPath(); context.moveTo(x, 0); context.lineTo(x, height); context.moveTo(end, 0); context.lineTo(end, height); context.stroke();
    }
  };

  vocalGuideFileInput.addEventListener('change', () => {
    const file = vocalGuideFileInput.files?.[0];
    vocalGuideFile = undefined; vocalGuideData = undefined; vocalGuideBuffer = undefined;
    vocalGuideAnalysis = undefined;
    vocalGuideAnalyzeButton.disabled = true; vocalGuidePreviewButton.disabled = true;
    vocalGuideAddTrackButton.disabled = true;
    vocalGuideReadout.textContent = '';
    if (!file) return;
    if (!file.type.toLowerCase().startsWith('audio/')) {
      vocalGuideReadout.textContent = 'Choose an audio file.';
      vocalGuideFileInput.value = ''; return;
    }
    if (file.size > 25 * 1024 * 1024) {
      vocalGuideReadout.textContent = 'Vocal files must be 25 MB or smaller.';
      vocalGuideFileInput.value = ''; return;
    }
    vocalGuideFile = file;
    latestVocalBackingFile = undefined;
    vocalStemSeparateButton.disabled = true;
    vocalGuideReadout.textContent = 'Ready to analyse ' + file.name + ' · ' + (file.size / 1024 / 1024).toFixed(2) + ' MB.';
    vocalGuideAnalyzeButton.disabled = false;
    void file.arrayBuffer().then(data => { if (vocalGuideFile === file) vocalGuideData = data; })
      .catch(error => { vocalGuideReadout.textContent = error instanceof Error ? error.message : 'Could not read vocal file.'; });
  });

  vocalGuideAnalyzeButton.addEventListener('click', () => {
    if (!vocalGuideFile || !vocalGuideData) {
      vocalGuideReadout.textContent = 'Wait for the vocal file to finish loading.'; return;
    }
    try {
      const context = audioRuntime.prepareContext();
      void context.decodeAudioData(vocalGuideData.slice(0)).then(buffer => {
        if (!vocalGuideFile) return;
        const mono = new Float32Array(buffer.length);
        for (let channel = 0; channel < buffer.numberOfChannels; channel += 1) {
          const data = buffer.getChannelData(channel);
          for (let i = 0; i < data.length; i += 1) mono[i] = (mono[i] ?? 0) + (data[i] ?? 0) / buffer.numberOfChannels;
        }
        vocalGuideBuffer = buffer;
        vocalGuideAnalysis = analyzeVocalGuide(mono, buffer.sampleRate);
        if (vocalGuideAnalysis.suggestedBpm) vocalGuideBpmInput.value = String(vocalGuideAnalysis.suggestedBpm);
        drawVocalWaveform(buffer, vocalGuideAnalysis.phrases);
        const candidates = vocalGuideAnalysis.tempoCandidates.map(item => item.bpm + ' BPM (' + Math.round(item.confidence * 100) + '%)').join(' · ');
        vocalGuideReadout.textContent = buffer.duration.toFixed(1) + ' s · ' + buffer.numberOfChannels + ' channel(s) · ' +
          vocalGuideAnalysis.phrases.length + ' phrase region(s) · Tempo suggestions: ' + (candidates || 'not confident — set BPM manually') + '.';
        vocalGuidePreviewButton.disabled = false;
        vocalGuideAddTrackButton.disabled = false;
        vocalBackingGenerateButton.disabled = false;
      }).catch(error => { vocalGuideReadout.textContent = error instanceof Error ? 'Analysis failed: ' + error.message : 'Analysis failed.'; });
    } catch (error) {
      vocalGuideReadout.textContent = error instanceof Error ? error.message : 'Could not prepare audio analysis.';
    }
  });

  vocalGuidePreviewButton.addEventListener('click', () => {
    if (!vocalGuideBuffer) return;
    try {
      const context = audioRuntime.prepareContext();
      if (context.state === 'suspended') void context.resume();
      vocalGuideSource?.stop();
      const source = context.createBufferSource();
      source.buffer = vocalGuideBuffer;
      source.connect(context.destination);
      source.onended = () => { if (vocalGuideSource === source) { vocalGuideSource = undefined; vocalGuideStopButton.disabled = true; } };
      vocalGuideSource = source; source.start();
      vocalGuideStopButton.disabled = false;
    } catch (error) { vocalGuideReadout.textContent = error instanceof Error ? error.message : 'Could not preview vocal.'; }
  });
  vocalBackingGenerateButton.addEventListener('click', () => {
    if (!vocalGuideFile || !vocalGuideAnalysis) return;
    if (recorder.isRecording || anyTransportPlaying() || generationAbortController) { vocalGuideReadout.textContent = 'Stop playback and other AI jobs first.'; return; }
    const endpoint = aiServiceUrlInput.value.trim();
    const prompt = vocalBackingPromptInput.value.trim();
    const durationSeconds = Number(vocalBackingDurationInput.value);
    if (!endpoint || !prompt || !Number.isInteger(durationSeconds) || durationSeconds < 3 || durationSeconds > 30) { vocalGuideReadout.textContent = 'Set the AI service URL, describe the backing, and choose 3–30 seconds.'; return; }
    const controller = new AbortController(); generationAbortController = controller; vocalBackingGenerateButton.disabled = true;
    vocalGuideReadout.textContent = 'Uploading vocal to ElevenLabs Music…';
    void (async () => {
      const provider = new HttpAudioTransformationProvider(endpoint);
      const result = await provider.transformSample({ prompt: '[Instrumental backing only; no lead vocals.] ' + prompt + '. Aim for ' + Math.round(Number(vocalGuideBpmInput.value)) + ' BPM.', durationSeconds, referenceStartMs: 0, referenceEndMs: Math.min(30000, Math.max(50, Math.round(vocalGuideAnalysis!.durationSeconds * 1000))), conditionStrength: 'high' }, vocalGuideFile!, progress => { vocalGuideReadout.textContent = (progress.message || 'Generating backing ' + progress.status) + (progress.progress === undefined ? '' : ' · ' + Math.round(progress.progress) + '%'); }, controller.signal);
      // Preserve the generated bytes as a File so the next stem-separation step
      // can upload exactly this backing rather than the original vocal.
      latestVocalBackingFile = new File([result.data], result.fileName, { type: result.mimeType });
      vocalStemSeparateButton.disabled = false;
      const id = 'vocal-backing-' + (globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36)); const now = new Date().toISOString();
      await sampleAssets.save({ id, name: result.fileName, mimeType: result.mimeType, data: result.data, updatedAt: now, origin: { kind: 'ai-transformed', providerId: result.providerId, jobId: result.jobId, prompt, createdAt: now } });
      const before = project; const moduleId = 'sampler-' + (globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36));
      project = addInstrumentTrack(project, 'AI Vocal Backing', moduleId, new Date(), 'sampler'); const track = activeTrack();
      if (!track) throw new Error('Could not create backing track.');
      project = updateProjectTrack(project, track.id, { sampleAssetId: id, sampleFileName: result.fileName, samplerSettings: { ...DEFAULT_SAMPLER_SETTINGS, playbackMode: 'one-shot' } });
      projectHistory.commit(before, project); ensureTrackRuntime(track, false); if (audioReady) await ensureTrackAudioReady(track.id);
      await persistProject(); updateProjectUi(); await refreshAssetBrowser();
      vocalGuideReadout.textContent = 'Backing generated as a separate Sampler track. Stem separation is now available. This is a new vocal-conditioned variation, not a guaranteed exact accompaniment; check timing and phrasing against your vocal.';
    })().catch(error => { vocalGuideReadout.textContent = error instanceof Error ? error.message : 'Backing generation failed.'; }).finally(() => { if (generationAbortController === controller) generationAbortController = undefined; vocalBackingGenerateButton.disabled = !vocalGuideAnalysis; updateProjectUi(); });
  });
  vocalStemSeparateButton.addEventListener('click', () => {
    if (!latestVocalBackingFile) return;
    if (recorder.isRecording || anyTransportPlaying() || generationAbortController) { vocalGuideReadout.textContent = 'Stop playback and other AI jobs before separating stems.'; return; }
    const controller = new AbortController(); generationAbortController = controller; vocalStemSeparateButton.disabled = true;
    vocalGuideReadout.textContent = 'Uploading generated backing for stem separation…';
    void (async () => {
      const provider = new HttpStemSeparationProvider(aiServiceUrlInput.value.trim());
      const result = await provider.separate(latestVocalBackingFile!, vocalStemVariation.value as 'two_stems_v1' | 'six_stems_v1', progress => {
        vocalGuideReadout.textContent = (progress.message || 'Separating stems ' + progress.status) + (progress.progress === undefined ? '' : ' · ' + Math.round(progress.progress) + '%');
      }, controller.signal);
      const before = project; const createdTracks: string[] = [];
      for (const stem of result.stems) {
        const assetId = 'separated-stem-' + (globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36));
        const now = new Date().toISOString();
        await sampleAssets.save({ id: assetId, name: stem.name, mimeType: stem.mimeType, data: stem.data, updatedAt: now, origin: { kind: 'ai-transformed', providerId: provider.id, jobId: result.jobId, prompt: 'Stem separation: ' + stem.name, createdAt: now } });
        const moduleId = 'sampler-' + (globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36));
        project = addInstrumentTrack(project, stem.name.replace(/\\.[^.]+$/, ''), moduleId, new Date(), 'sampler');
        const track = activeTrack();
        if (!track) throw new Error('Could not create a Sampler track for ' + stem.name + '.');
        project = updateProjectTrack(project, track.id, { sampleAssetId: assetId, sampleFileName: stem.name, samplerSettings: { ...DEFAULT_SAMPLER_SETTINGS, playbackMode: 'one-shot' } });
        ensureTrackRuntime(track, false);
        if (audioReady) await ensureTrackAudioReady(track.id);
        createdTracks.push(track.name);
        if (/drum/i.test(stem.name) && stem.mimeType.startsWith('audio/')) {
          const decoded = await audioRuntime.prepareContext().decodeAudioData(stem.data.slice(0));
          const mono = new Float32Array(decoded.length);
          for (let channel = 0; channel < decoded.numberOfChannels; channel += 1) {
            const samples = decoded.getChannelData(channel);
            for (let i = 0; i < samples.length; i += 1) mono[i] = (mono[i] ?? 0) + (samples[i] ?? 0) / decoded.numberOfChannels;
          }
          const hits = detectDrumHits(mono, decoded.sampleRate, { maxHits: 32, minGapMs: 85, tailMs: 420 });
          for (let hitIndex = 0; hitIndex < hits.length; hitIndex += 1) {
            const hit = hits[hitIndex]!;
            const hitData = encodeMonoWav(mono.slice(hit.startSample, hit.endSample), decoded.sampleRate);
            const hitName = 'Drum Hit ' + String(hitIndex + 1).padStart(2, '0') + '.wav';
            const hitAssetId = 'drum-hit-' + (globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36));
            const createdAt = new Date().toISOString();
            await sampleAssets.save({ id: hitAssetId, name: hitName, mimeType: 'audio/wav', data: hitData, updatedAt: createdAt, origin: { kind: 'ai-transformed', sourceAssetId: assetId, providerId: 'local-drum-transient-slicer', jobId: result.jobId, prompt: 'Transient slice ' + (hitIndex + 1) + ' from ' + stem.name, createdAt } });
            const hitModuleId = 'sampler-' + (globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36));
            project = addInstrumentTrack(project, hitName.replace(/\\.wav$/i, ''), hitModuleId, new Date(), 'sampler');
            const hitTrack = activeTrack();
            if (!hitTrack) throw new Error('Could not create a Sampler track for ' + hitName + '.');
            project = updateProjectTrack(project, hitTrack.id, { sampleAssetId: hitAssetId, sampleFileName: hitName, samplerSettings: { ...DEFAULT_SAMPLER_SETTINGS, playbackMode: 'one-shot' } });
            ensureTrackRuntime(hitTrack, false);
            if (audioReady) await ensureTrackAudioReady(hitTrack.id);
            createdTracks.push(hitTrack.name);
          }
          vocalGuideReadout.textContent = hits.length
            ? 'Detected ' + hits.length + ' drum transients and added them as individual sample tracks…'
            : 'Drum stem imported; no clear transients detected for slicing.';
        }
      }
      projectHistory.commit(before, project); await persistProject(); updateProjectUi(); await refreshAssetBrowser();
      vocalGuideReadout.textContent = 'Imported ' + createdTracks.length + ' Sampler tracks, including any detected drum-hit slices: ' + createdTracks.join(', ') + '.';
    })().catch(error => { vocalGuideReadout.textContent = error instanceof Error ? error.message : 'Stem separation failed.'; })
      .finally(() => { if (generationAbortController === controller) generationAbortController = undefined; vocalStemSeparateButton.disabled = !latestVocalBackingFile; updateProjectUi(); });
  });

  vocalGuideBpmInput.addEventListener('change', () => {
    const bpm = Number(vocalGuideBpmInput.value);
    if (!Number.isFinite(bpm) || bpm < 40 || bpm > 240) {
      vocalGuideBpmInput.value = String(project.tempoBpm);
      vocalGuideReadout.textContent = 'Choose a tempo between 40 and 240 BPM.';
      return;
    }
    commitTimingChange({ tempoBpm: bpm });
    vocalGuideReadout.textContent = 'Project tempo set to ' + bpm + ' BPM. The vocal remains unchanged.';
  });

  vocalGuideStopButton.addEventListener('click', () => {
    try { vocalGuideSource?.stop(); } catch { /* Already stopped. */ }
    vocalGuideSource = undefined; vocalGuideStopButton.disabled = true;
  });

  vocalGuideAddTrackButton.addEventListener('click', () => {
    if (!vocalGuideFile || !vocalGuideData || !vocalGuideAnalysis) return;
    if (recorder.isRecording || anyTransportPlaying()) {
      vocalGuideReadout.textContent = 'Stop recording and playback before adding the vocal track.'; return;
    }
    void (async () => {
      const assetId = 'vocal-guide-' + (globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36));
      const createdAt = new Date().toISOString();
      await sampleAssets.save({
        id: assetId, name: vocalGuideFile!.name, mimeType: vocalGuideFile!.type || 'application/octet-stream',
        data: vocalGuideData!.slice(0), updatedAt: createdAt,
        origin: { kind: 'user-import', createdAt },
      });
      const beforeEdit = project;
      const moduleId = 'sampler-' + (globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36));
      project = addInstrumentTrack(project, 'Lead Vocal', moduleId, new Date(), 'sampler');
      const track = activeTrack();
      if (!track) throw new Error('Could not create the vocal track.');
      project = updateProjectTrack(project, track.id, {
        sampleAssetId: assetId, sampleFileName: vocalGuideFile!.name,
        samplerSettings: { ...DEFAULT_SAMPLER_SETTINGS, playbackMode: 'one-shot' },
      });
      projectHistory.commit(beforeEdit, project);
      ensureTrackRuntime(track, false);
      if (audioReady) await ensureTrackAudioReady(track.id);
      await persistProject(); updateProjectUi(); await refreshAssetBrowser();
      vocalGuideReadout.textContent = 'Added "' + track.name + '" to the project. BPM is ' +
        Math.round(Number(vocalGuideBpmInput.value)) + ' — adjust the project tempo separately when ready for the backing track.';
    })().catch(error => { vocalGuideReadout.textContent = error instanceof Error ? error.message : 'Could not add vocal track.'; });
  });

  aiCancelButton.addEventListener('click', () => {
    generationAbortController?.abort();
    aiGenerationStatus.textContent = 'Stopping browser polling. The provider may continue its current generation.';
  });

  aiGenerateButton.addEventListener('click', () => {
    if (recorder.isRecording || anyTransportPlaying() || generationAbortController) return;
    const endpoint = aiServiceUrlInput.value.trim();
    const prompt = aiSamplePromptInput.value.trim();
    const durationSeconds = Number(aiSampleDurationInput.value);
    if (!endpoint) {
      aiGenerationStatus.textContent = 'Enter the base URL of an audio-generation service first.';
      aiServiceUrlInput.focus();
      return;
    }
    if (!prompt || prompt.length > 4000) {
      aiGenerationStatus.textContent = 'Enter a sound prompt between 1 and 4000 characters.';
      aiSamplePromptInput.focus();
      return;
    }
    if (!Number.isFinite(durationSeconds) || durationSeconds < 1 || durationSeconds > 30) {
      aiGenerationStatus.textContent = 'Choose a duration between 1 and 30 seconds for the current provider.';
      aiSampleDurationInput.focus();
      return;
    }

    const controller = new AbortController();
    generationAbortController = controller;
    updateProjectUi();
    aiGenerationStatus.textContent = 'Submitting your prompt to the AI service…';
    void (async () => {
      const provider = new HttpAudioGenerationProvider(endpoint);
      const generated = await provider.generateSample(
        { prompt, durationSeconds },
        progress => {
          const percent = progress.progress === undefined ? '' : ' · ' + Math.round(progress.progress) + '%';
          aiGenerationStatus.textContent = (progress.message || 'AI generation ' + progress.status) + percent;
        },
        controller.signal,
      );

      const assetId = 'ai-sample-' + (globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36));
      const createdAt = new Date().toISOString();
      await sampleAssets.save({
        id: assetId,
        name: generated.fileName,
        mimeType: generated.mimeType,
        data: generated.data,
        updatedAt: createdAt,
        origin: {
          kind: 'ai-generated',
          providerId: generated.providerId,
          jobId: generated.jobId,
          prompt,
          createdAt,
        },
      });

      await refreshAssetBrowser();
      const beforeEdit = project;
      const trackNumber = project.tracks.length + 1;
      const moduleId = 'sampler-' + (globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36));
      project = addInstrumentTrack(
        project,
        'AI Sample ' + String(trackNumber).padStart(2, '0'),
        moduleId,
        new Date(),
        'sampler',
      );
      const generatedTrack = activeTrack();
      if (!generatedTrack) throw new Error('Generated sampler track could not be created.');
      project = updateProjectTrack(project, generatedTrack.id, {
        sampleAssetId: assetId,
        sampleFileName: generated.fileName,
        samplerSettings: { ...DEFAULT_SAMPLER_SETTINGS },
      });
      projectHistory.commit(beforeEdit, project);
      ensureTrackRuntime(generatedTrack, false);
      if (audioReady) await ensureTrackAudioReady(generatedTrack.id);
      await persistProject();
      updateProjectUi();
      await refreshAssetBrowser();
      const sampleLoaded = resourceFor(generatedTrack.id)?.instrument.hasSample === true;
      aiGenerationStatus.textContent = sampleLoaded
        ? 'Created ' + generated.fileName + ' on ' + generatedTrack.name + '. The sample is loaded and ready to play.'
        : 'Created ' + generated.fileName + ' on ' + generatedTrack.name + '. It is stored locally; click Enable audio to load it into the Sampler.';
    })().catch((error: unknown) => {
      aiGenerationStatus.textContent = controller.signal.aborted
        ? 'Stopped waiting. No track was added; the provider job may still finish remotely.'
        : error instanceof Error ? 'AI generation failed: ' + error.message : 'AI generation failed.';
    }).finally(() => {
      if (generationAbortController === controller) generationAbortController = undefined;
      updateProjectUi();
    });
  });


  samplerTransformButton.addEventListener('click', () => {
    const sourceTrack = activeTrack();
    if (
      !sourceTrack || sourceTrack.instrumentType !== 'sampler' || !sourceTrack.sampleAssetId ||
      !audioReady || recorder.isRecording || anyTransportPlaying() || generationAbortController
    ) return;

    const endpoint = aiServiceUrlInput.value.trim();
    const prompt = samplerTransformPrompt.value.trim();
    const durationSeconds = Number(samplerTransformDuration.value);
    const conditionStrength = samplerTransformStrength.value as 'low' | 'medium' | 'high' | 'xhigh';
    if (!endpoint) {
      samplerTransformStatus.textContent = 'Enter the AI service URL in the AI Sound Generation panel first.';
      aiServiceUrlInput.focus();
      return;
    }
    if (!prompt || prompt.length > 4000) {
      samplerTransformStatus.textContent = 'Describe the transformation in 1–4000 characters.';
      samplerTransformPrompt.focus();
      return;
    }
    if (!Number.isInteger(durationSeconds) || durationSeconds < 3 || durationSeconds > 30) {
      samplerTransformStatus.textContent = 'Choose an output duration between 3 and 30 seconds.';
      samplerTransformDuration.focus();
      return;
    }

    const controller = new AbortController();
    generationAbortController = controller;
    updateProjectUi();
    samplerTransformStatus.textContent = 'Preparing the selected sample as an audio reference…';
    void (async () => {
      const asset = await sampleAssets.load(sourceTrack.sampleAssetId!);
      if (!asset) throw new Error('The selected sample could not be found in local audio storage.');
      const context = audioRuntime.requireContext();
      const decoded = await context.decodeAudioData(asset.data.slice(0));
      const settings = sourceTrack.samplerSettings ?? DEFAULT_SAMPLER_SETTINGS;
      const regionStartSeconds = Math.max(0, Math.min(decoded.duration, settings.startPosition * decoded.duration));
      const regionEndSeconds = Math.max(regionStartSeconds, Math.min(decoded.duration, settings.endPosition * decoded.duration));
      const referenceEndSeconds = Math.min(regionEndSeconds, regionStartSeconds + 30);
      const referenceStartMs = Math.round(regionStartSeconds * 1000);
      const referenceEndMs = Math.round(referenceEndSeconds * 1000);
      if (referenceEndMs - referenceStartMs < 50) {
        throw new Error('The selected sample region must be at least 50 ms long.');
      }
      if (referenceEndMs > 600000) {
        throw new Error('The selected reference region must start within the first 10 minutes of the source file.');
      }

      const sourceFile = new File([asset.data], asset.name, { type: asset.mimeType || 'audio/mpeg' });
      const provider = new HttpAudioTransformationProvider(endpoint);
      samplerTransformStatus.textContent = 'Uploading the selected sample to Eleven Music…';
      const transformed = await provider.transformSample({
        prompt,
        durationSeconds,
        referenceStartMs,
        referenceEndMs,
        conditionStrength,
      }, sourceFile, progress => {
        const percent = progress.progress === undefined ? '' : ' · ' + Math.round(progress.progress) + '%';
        samplerTransformStatus.textContent = (progress.message || 'Transforming sample ' + progress.status) + percent;
      }, controller.signal);

      const assetId = 'ai-transform-' + (globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36));
      const createdAt = new Date().toISOString();
      await sampleAssets.save({
        id: assetId,
        name: transformed.fileName,
        mimeType: transformed.mimeType,
        data: transformed.data,
        updatedAt: createdAt,
        origin: {
          kind: 'ai-transformed',
          providerId: transformed.providerId,
          jobId: transformed.jobId,
          prompt,
          sourceAssetId: asset.id,
          createdAt,
        },
      });

      const beforeEdit = project;
      const trackNumber = project.tracks.length + 1;
      const moduleId = 'sampler-' + (globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36));
      project = addInstrumentTrack(
        project,
        'AI Variation ' + String(trackNumber).padStart(2, '0'),
        moduleId,
        new Date(),
        'sampler',
      );
      const generatedTrack = activeTrack();
      if (!generatedTrack) throw new Error('Variation sampler track could not be created.');
      project = updateProjectTrack(project, generatedTrack.id, {
        sampleAssetId: assetId,
        sampleFileName: transformed.fileName,
        samplerSettings: { ...DEFAULT_SAMPLER_SETTINGS },
      });
      projectHistory.commit(beforeEdit, project);
      ensureTrackRuntime(generatedTrack, false);
      if (audioReady) await ensureTrackAudioReady(generatedTrack.id);
      await persistProject();
      updateProjectUi();
      await refreshAssetBrowser();
      samplerTransformStatus.textContent = 'Created ' + transformed.fileName + ' on ' + generatedTrack.name +
        '. Your original sample remains unchanged; the variation is saved as a new Sampler track.';
    })().catch((error: unknown) => {
      samplerTransformStatus.textContent = controller.signal.aborted
        ? 'Stopped waiting. The provider job may still finish remotely.'
        : error instanceof Error ? 'Transformation failed: ' + error.message : 'Transformation failed.';
    }).finally(() => {
      if (generationAbortController === controller) generationAbortController = undefined;
      updateProjectUi();
    });
  });

  armTrackButton.addEventListener('click', () => {
    if (recorder.isRecording) return;
    const beforeEdit = project;
    const trackId = project.activeTrackId;
    const selected = activeTrack();
    if (!selected) return;
    const shouldArm = !selected.armed;
    for (const track of project.tracks) {
      project = updateProjectTrack(project, track.id, { armed: track.id === trackId && shouldArm });
    }
    projectHistory.commit(beforeEdit, project);
    updateProjectUi();
    void persistProject();
  });

  muteTrackButton.addEventListener('click', () => {
    if (recorder.isRecording) return;
    const beforeEdit = project;
    const selected = activeTrack(); if (!selected) return;
    project = updateProjectTrack(project, selected.id, { muted: !selected.muted });
    projectHistory.commit(beforeEdit, project);
    updateProjectUi();
    void persistProject();
  });

  soloTrackButton.addEventListener('click', () => {
    if (recorder.isRecording) return;
    const beforeEdit = project;
    const selected = activeTrack(); if (!selected) return;
    project = updateProjectTrack(project, selected.id, { solo: !selected.solo });
    projectHistory.commit(beforeEdit, project);
    updateProjectUi();
    void persistProject();
  });

  masterVolumeInput.addEventListener('input', () => {
    masterBus.setParameter('volume', Number(masterVolumeInput.value), performance.now() / 1000);
  });

  const addTrackEffect = (type: 'delay' | 'reverb'): void => {
    const selected = activeTrack(); if (!selected || recorder.isRecording) return;
    const id = 'effect-' + (globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36) + Math.random().toString(36).slice(2));
    const config: ProjectTrackEffect = { id, type, enabled: true, parameters: type === 'delay' ? { mix: 0.3, time: 0.35, feedback: 0.25 } : { mix: 0.25, decay: 2.2 } };
    project = updateProjectTrack(project, selected.id, { effects: [...selected.effects, config] });
    void syncTrackEffects(activeTrack()!).then(() => persistProject()).catch(error => { projectStatus.textContent = error instanceof Error ? error.message : 'Could not initialize track effect.'; });
    updateProjectUi();
  };
  addDelayEffectButton.addEventListener('click', () => addTrackEffect('delay'));
  addReverbEffectButton.addEventListener('click', () => addTrackEffect('reverb'));

  trackVolumeInput.addEventListener('input', () => {
    projectHistory.clear();
    pianoUndoButton.disabled = true;
    pianoRedoButton.disabled = true;
    project = updateProjectTrack(project, project.activeTrackId, { volume: Number(trackVolumeInput.value) });
    applyTrackMix();
  });
  trackVolumeInput.addEventListener('change', () => { void persistProject(); });

  trackPanInput.addEventListener('input', () => {
    projectHistory.clear();
    pianoUndoButton.disabled = true;
    pianoRedoButton.disabled = true;
    project = updateProjectTrack(project, project.activeTrackId, { pan: Number(trackPanInput.value) });
    applyTrackMix();
  });
  trackPanInput.addEventListener('change', () => { void persistProject(); });

  recordStartButton.addEventListener('click', startRecording);
  recordStopButton.addEventListener('click', stopRecording);

  clipSelect.addEventListener('change', () => {
    selectedClipId = clipSelect.value || undefined;
    selectedClip = project.clips.find(clip => clip.id === selectedClipId);
    selectedPianoNote = undefined;
    updateClipUi();
  });

  pianoRoll.addEventListener('pointerdown', (event) => {
    if (!selectedClip || recorder.isRecording || anyTransportPlaying()) return;
    const rect = pianoRoll.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;
    const metrics = pianoRollMetrics;
    const hit = [...pianoRollHitRegions].reverse().find(region =>
      x >= region.x && x <= region.x + region.width &&
      y >= region.y && y <= region.y + region.height,
    );

    if (hit) {
      const note = getProjectClipNotes(selectedClip).find(item =>
        item.sourceId === hit.sourceId && item.noteId === hit.noteId,
      );
      if (!note) return;
      selectedPianoNote = { sourceId: note.sourceId, noteId: note.noteId };
      pianoDrag = {
        pointerId: event.pointerId,
        pointerStartX: event.clientX,
        pointerStartY: event.clientY,
        mode: hit.x + hit.width - x <= 6 ? 'resize' : 'move',
        original: note,
        preview: note,
      };
      pianoRoll.setPointerCapture(event.pointerId);
      updateClipUi();
      event.preventDefault();
      return;
    }

    if (x < metrics.left || y < metrics.top) return;
    const pitch = metrics.pitchHigh - Math.floor((y - metrics.top) / metrics.rowHeight);
    if (pitch < metrics.pitchLow || pitch > metrics.pitchHigh) return;
    const snap = Number(gridSnapSelect.value);
    const rawBeat = Math.max(0, (x - metrics.left) / metrics.pixelsPerBeat);
    if (rawBeat > selectedClip.lengthBeats + 0.0001) return;
    const snappedBeat = snap > 0 ? Math.round(rawBeat / snap) * snap : rawBeat;
    const startBeat = Math.max(
      0,
      Math.min(selectedClip.lengthBeats - 0.0625, snappedBeat),
    );
    const safeDuration = Math.min(1, selectedClip.lengthBeats - startBeat);
    if (safeDuration <= 0) return;

    const noteId = 'piano-' + (
      globalThis.crypto?.randomUUID?.() ??
      Date.now().toString(36) + '-' + Math.random().toString(36).slice(2)
    );
    try {
      const next = addProjectClipNote(project, selectedClip.id, {
        sourceId: 'piano-roll',
        noteId,
        pitch,
        velocity: 0.8,
        startBeat,
        durationBeats: safeDuration,
      });
      pianoRoll.focus();
      commitPianoEdit(next, { sourceId: 'piano-roll', noteId });
    } catch (error) {
      captureStatus.textContent = error instanceof Error ? error.message : 'Could not add note.';
    }
    event.preventDefault();
  });

  pianoRoll.addEventListener('pointermove', (event) => {
    if (!pianoDrag || pianoDrag.pointerId !== event.pointerId || !selectedClip) return;
    const metrics = pianoRollMetrics;
    const deltaBeats = (event.clientX - pianoDrag.pointerStartX) / metrics.pixelsPerBeat;
    const snap = Number(gridSnapSelect.value);
    let preview: ProjectClipNote;

    if (pianoDrag.mode === 'resize') {
      const maxDuration = selectedClip.lengthBeats - pianoDrag.original.startBeat;
      const minimumDuration = Math.min(0.0625, maxDuration);
      const rawDuration = Math.max(minimumDuration, pianoDrag.original.durationBeats + deltaBeats);
      const snappedDuration = snap > 0 ? Math.round(rawDuration / snap) * snap : rawDuration;
      preview = {
        ...pianoDrag.original,
        durationBeats: Math.max(minimumDuration, Math.min(maxDuration, snappedDuration)),
      };
    } else {
      const rawStart = pianoDrag.original.startBeat + deltaBeats;
      const snappedStart = snap > 0 ? Math.round(rawStart / snap) * snap : rawStart;
      const startBeat = Math.max(
        0,
        Math.min(selectedClip.lengthBeats - pianoDrag.original.durationBeats, snappedStart),
      );
      const deltaPitch = Math.round((pianoDrag.pointerStartY - event.clientY) / metrics.rowHeight);
      preview = {
        ...pianoDrag.original,
        startBeat,
        pitch: Math.max(0, Math.min(127, pianoDrag.original.pitch + deltaPitch)),
      };
    }

    pianoDrag.preview = preview;
    drawPianoRoll({
      sourceId: preview.sourceId,
      noteId: preview.noteId,
      pitch: preview.pitch,
      startBeat: preview.startBeat,
      durationBeats: preview.durationBeats,
    });
    event.preventDefault();
  });

  const finishPianoDrag = (event: PointerEvent): void => {
    if (!pianoDrag || pianoDrag.pointerId !== event.pointerId || !selectedClip) return;
    const drag = pianoDrag;
    pianoDrag = undefined;
    const changed = drag.preview.pitch !== drag.original.pitch ||
      drag.preview.startBeat !== drag.original.startBeat ||
      drag.preview.durationBeats !== drag.original.durationBeats;
    if (changed) {
      try {
        const next = updateProjectClipNote(
          project,
          selectedClip.id,
          drag.original.sourceId,
          drag.original.noteId,
          {
            pitch: drag.preview.pitch,
            startBeat: drag.preview.startBeat,
            durationBeats: drag.preview.durationBeats,
          },
        );
        commitPianoEdit(next, {
          sourceId: drag.original.sourceId,
          noteId: drag.original.noteId,
        });
      } catch (error) {
        captureStatus.textContent = error instanceof Error ? error.message : 'Could not edit note.';
        drawPianoRoll();
      }
    } else {
      drawPianoRoll();
    }
    event.preventDefault();
  };
  pianoRoll.addEventListener('pointerup', finishPianoDrag);
  pianoRoll.addEventListener('pointercancel', (event) => {
    if (!pianoDrag || pianoDrag.pointerId !== event.pointerId) return;
    pianoDrag = undefined;
    drawPianoRoll();
  });

  pianoVelocityInput.addEventListener('change', () => {
    if (!selectedClip || !selectedPianoNote || recorder.isRecording || anyTransportPlaying()) return;
    try {
      const next = updateProjectClipNote(
        project,
        selectedClip.id,
        selectedPianoNote.sourceId,
        selectedPianoNote.noteId,
        { velocity: Number(pianoVelocityInput.value) },
      );
      commitPianoEdit(next, selectedPianoNote);
    } catch (error) {
      captureStatus.textContent = error instanceof Error ? error.message : 'Could not change velocity.';
    }
  });
  pianoDeleteButton.addEventListener('click', deleteSelectedPianoNote);
  pianoUndoButton.addEventListener('click', undoProjectEdit);
  pianoRedoButton.addEventListener('click', redoProjectEdit);
  pianoRoll.addEventListener('keydown', (event) => {
    if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      deleteSelectedPianoNote();
    }
  });
  window.addEventListener('keydown', (event) => {
    const target = event.target;
    const isEditable = target instanceof HTMLElement &&
      (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));
    if (isEditable || !(event.ctrlKey || event.metaKey)) return;
    if (event.key.toLowerCase() === 'z') {
      event.preventDefault();
      if (event.shiftKey) redoProjectEdit();
      else undoProjectEdit();
    } else if (event.key.toLowerCase() === 'y') {
      event.preventDefault();
      redoProjectEdit();
    }
  });
  gridSnapSelect.addEventListener('change', () => drawPianoRoll());

  clipPlayButton.addEventListener('click', () => {
    if (!selectedClip || !audioReady) return;
    const clip = selectedClip;
    void (async () => {
      arrangementTransport.stop();
      for (const resources of trackResources.values()) resources.transport.stop();
      const track = project.tracks.find(item => item.id === clip.trackId);
      if (!track) throw new Error('The clip track no longer exists.');
      const resources = ensureTrackRuntime(track);
      await ensureTrackAudioReady(track.id);
      if (track.instrumentType === 'sampler' && track.sampleAssetId && !resources.instrument.hasSample) {
        throw new Error('The sample for "' + track.name + '" is missing. Re-import it before playback.');
      }
      resources.transport.play(projectClipToRecordingClip(clip, project.tempoBpm));
    })().catch(error => {
      captureStatus.textContent = error instanceof Error ? error.message : 'Could not play clip';
    });
  });
  clipDeleteButton.addEventListener('click', () => {
    if (!selectedClip || recorder.isRecording || anyTransportPlaying()) return;
    const clip = selectedClip;
    if (!window.confirm('Delete clip "' + clip.name + '"? This cannot be undone.')) return;
    const beforeEdit = project;
    project = deleteProjectClip(project, clip.id);
    projectHistory.commit(beforeEdit, project);
    selectedClipId = undefined; selectedClip = undefined; selectedPianoNote = undefined;
    updateProjectUi();
    void persistProject().catch((error: unknown) => {
      projectStatus.textContent = error instanceof Error ? error.message : 'Could not delete clip.';
    });
  });

  clipDuplicateButton.addEventListener('click', () => {
    if (!selectedClip || recorder.isRecording || anyTransportPlaying()) return;
    try {
      const beforeEdit = project;
      project = duplicateProjectClip(project, selectedClip.id);
      projectHistory.commit(beforeEdit, project);
      selectedClipId = project.clips[project.clips.length - 1]?.id;
      selectedClip = project.clips.find(clip => clip.id === selectedClipId);
      updateProjectUi();
      void persistProject().catch((error: unknown) => {
        projectStatus.textContent = error instanceof Error ? error.message : 'Could not save duplicate clip.';
      });
    } catch (error) {
      captureStatus.textContent = error instanceof Error ? error.message : 'Could not duplicate clip.';
    }
  });

  clipStopButton.addEventListener('click', panicAllAudio);

  const startArrangementPlayback = async (): Promise<void> => {
    if (!audioReady) throw new Error('Enable audio before playing the arrangement.');
    arrangementTransport.stop();
    for (const resources of trackResources.values()) resources.transport.stop();
    await Promise.all(project.tracks.map(async track => {
      ensureTrackRuntime(track);
      await ensureTrackAudioReady(track.id);
    }));
    const missingSampleTrack = project.tracks.find(track =>
      track.instrumentType === 'sampler' && track.sampleAssetId &&
      project.clips.some(clip => clip.trackId === track.id) &&
      !resourceFor(track.id)?.instrument.hasSample,
    );
    if (missingSampleTrack) {
      throw new Error('Missing audio asset "' + (missingSampleTrack.sampleFileName ?? missingSampleTrack.sampleAssetId) +
        '" for sampler track "' + missingSampleTrack.name + '". Re-import the sample before playback.');
    }
    const sinks = new Map(
      project.tracks.map(track => [track.id, resourceFor(track.id)!.instrument] as const),
    );
    arrangementTransport.play(project, sinks);
    updateClipUi();
  };

  arrangementPlayButton.addEventListener('click', () => {
    void startArrangementPlayback().catch((error: unknown) => {
      captureStatus.textContent = error instanceof Error
        ? error.message
        : 'Could not play the arrangement.';
    });
  });
  arrangementStopButton.addEventListener('click', panicAllAudio);

  projectSaveButton.addEventListener('click', () => {
    projectSaveButton.disabled = true;
    void persistProject().then(() => {
      projectStatus.textContent = repository.durability === 'persistent'
        ? 'Project saved on this device'
        : 'Session only · browser storage unavailable';
    }).catch((error: unknown) => {
      projectStatus.textContent = error instanceof Error ? error.message : 'Could not save project';
    }).finally(() => {
      projectSaveButton.disabled = false;
    });
  });

  const startNewProject = async (): Promise<void> => {
    if (
      !persistenceReady || recorder.isRecording || anyTransportPlaying() ||
      generationAbortController !== undefined || isCreatingNewProject
    ) return;

    const accepted = window.confirm(
      'Start a new project?\n\n' +
      '"' + project.name + '" will be saved on this device. ' +
      'A fresh, empty project will open. Your previous project will be kept.',
    );
    if (!accepted) return;

    isCreatingNewProject = true;
    newProjectButton.disabled = true;
    projectSaveButton.disabled = true;
    try {
      // Flush any queued edits and preserve the current session before switching.
      await persistProject();
      const previousProjectName = project.name;

      stopDesktopTone();
      if (spatialNoteId) {
        stopNote(theremin.id, spatialNoteId);
        spatialNoteId = undefined;
      }
      arrangementTransport.stop();

      // Release the previous project's instruments, buses, schedulers and mappings.
      await disposeProjectTrackResources();

      const previousUpdatedAt = Date.parse(project.updatedAt);
      const nextTimestamp = new Date(Number.isFinite(previousUpdatedAt)
        ? Math.max(Date.now(), previousUpdatedAt + 1)
        : Date.now());
      const existingProjectIds = new Set(savedProjects.map(saved => saved.id));
      let freshProject = createEmptyProject(nextTimestamp);
      // New-project creation is insert-only. Guard against even an unexpected ID collision.
      while (existingProjectIds.has(freshProject.id)) {
        const uniqueId = globalThis.crypto?.randomUUID?.() ??
          'project-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
        freshProject = { ...freshProject, id: uniqueId };
      }
      project = freshProject;
      projectHistory.clear();
      selectedClipId = undefined;
      selectedClip = undefined;
      selectedPianoNote = undefined;
      pianoDrag = undefined;
      recordingTrackId = undefined;

      projectNameInput.value = project.name;
      // Empty projects do not instantiate an instrument until the user adds a track.
      updateProjectUi();
      const newSnapshot = project;
      const createOperation = saveQueue.then(() => repository.saveAsNew(newSnapshot));
      saveQueue = createOperation.catch(() => undefined);
      await createOperation;
      await refreshSavedProjects();

      projectStatus.textContent = repository.durability === 'persistent'
        ? 'New project saved · previous project kept on this device'
        : 'New session created · browser storage unavailable';
      captureStatus.textContent = 'Started a fresh project. "' + previousProjectName +
        '" was saved separately on this device.';
    } catch (error) {
      projectStatus.textContent = error instanceof Error
        ? 'Could not finish creating the new project: ' + error.message
        : 'Could not finish creating the new project.';
    } finally {
      isCreatingNewProject = false;
      newProjectButton.disabled = !persistenceReady || recorder.isRecording ||
        anyTransportPlaying() || generationAbortController !== undefined;
      projectSaveButton.disabled = false;
      updateProjectUi();
    }
  };

  newProjectButton.addEventListener('click', () => {
    void startNewProject();
  });

  const openSelectedProject = async (): Promise<void> => {
    if (
      !persistenceReady || recorder.isRecording || anyTransportPlaying() ||
      generationAbortController !== undefined || isCreatingNewProject
    ) return;

    const target = savedProjects.find(item => item.id === savedProjectsSelect.value);
    if (!target || target.id === project.id) return;

    const accepted = window.confirm(
      'Open "' + target.name + '"?\n\n' +
      'Your current project will be saved first. You can reopen it later.',
    );
    if (!accepted) return;

    isCreatingNewProject = true;
    updateProjectBrowserControls();
    newProjectButton.disabled = true;
    projectSaveButton.disabled = true;
    try {
      // Save the current project before changing the active snapshot.
      await persistProject();

      stopDesktopTone();
      if (spatialNoteId) {
        stopNote(theremin.id, spatialNoteId);
        spatialNoteId = undefined;
      }
      arrangementTransport.stop();
      await disposeProjectTrackResources();

      project = target;
      projectHistory.clear();
      selectedClipId = undefined;
      selectedClip = undefined;
      selectedPianoNote = undefined;
      pianoDrag = undefined;
      recordingTrackId = undefined;

      for (const track of project.tracks) ensureTrackRuntime(track, false);
      if (audioReady) {
        await Promise.all(project.tracks.map(track => ensureTrackAudioReady(track.id)));
      }
      updateProjectUi();
      await refreshSavedProjects();

      projectStatus.textContent = repository.durability === 'persistent'
        ? 'Opened "' + project.name + '" · saved on this device'
        : 'Opened "' + project.name + '" · session only';
      captureStatus.textContent = 'Project "' + project.name + '" is ready.';
    } catch (error) {
      projectStatus.textContent = error instanceof Error
        ? 'Could not open project: ' + error.message
        : 'Could not open the selected project.';
    } finally {
      isCreatingNewProject = false;
      updateProjectUi();
    }
  };

  openProjectButton.addEventListener('click', () => {
    void openSelectedProject();
  });

  function handleTransportState(trackId: string, state: TransportState): void {
    updateClipUi();
    if (state === 'playing') {
      captureStatus!.textContent = 'Playing clip on ' +
        (project.tracks.find(track => track.id === trackId)?.name ?? 'track') + '…';
      updateStatus('Sequencer playing');
    } else if (state === 'completed' && !anyTransportPlaying()) {
      captureStatus!.textContent = 'Playback complete.';
      updateStatus(audioReady ? 'Audio engine running' : 'Audio is stopped');
    } else if (state === 'stopped' && !anyTransportPlaying() && !recorder.isRecording) {
      updateStatus(audioReady ? 'Audio engine running' : 'Audio is stopped');
    }
  }

  enableButton.addEventListener('click', () => void enableAudio().catch(() => undefined));

  // Browsers require a user gesture before an AudioContext can be resumed.
  // Treat the first ordinary interaction with the workbench as that gesture,
  // so users do not need a separate "Enable audio" step.
  const activateAudioFromGesture = (): void => {
    if (audioReady || audioActivationPending) return;
    audioActivationPending = true;
    void enableAudio().then(() => {
      window.removeEventListener('pointerdown', activateAudioFromGesture, true);
      window.removeEventListener('keydown', activateAudioFromGesture, true);
      enableButton.textContent = 'Audio enabled';
    }).catch(() => {
      audioActivationPending = false;
      enableButton.textContent = 'Retry audio';
      enableButton.disabled = false;
    });
  };
  window.addEventListener('pointerdown', activateAudioFromGesture, true);
  window.addEventListener('keydown', activateAudioFromGesture, true);
  enterVrButton.addEventListener('click', () => {
    stopDesktopTone();
    const audioStart = enableAudio();
    const xrStart = world.launchXR();
    void Promise.all([audioStart, xrStart]).then(() => {
      statusDot.classList.add('is-live');
      enableButton.textContent = 'Audio enabled';
      enableButton.disabled = true;
      enterVrButton.textContent = 'VR active';
      enterVrButton.disabled = true;
      updateClipUi();
      updateStatus('VR ready · move your right index fingertip into the field');
    }).catch((error: unknown) => {
      updateStatus(error instanceof Error ? error.message : 'Could not enter VR');
      enterVrButton.disabled = false;
    });
  });

  world.visibilityState.subscribe((state) => {
    const immersive = state !== VisibilityState.NonImmersive;
    document.body.classList.toggle('vr-immersive-ui', immersive);
    enterVrButton.disabled = !persistenceReady || immersive;
    enterVrButton.textContent = immersive ? 'VR active' : 'Enter VR';
    if (!immersive && audioReady) updateStatus('Audio engine running');
  });

  xInput.addEventListener('input', updateController);
  yInput.addEventListener('input', updateController);
  playButton.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    playButton.setPointerCapture(event.pointerId);
    void startDesktopTone();
  });
  playButton.addEventListener('pointerup', stopDesktopTone);
  playButton.addEventListener('pointercancel', stopDesktopTone);
  playButton.addEventListener('lostpointercapture', stopDesktopTone);
  window.addEventListener('blur', () => { stopDesktopTone(); releaseAllHeldFretNotes(); });
  const resizeHandler = (): void => {
    drawTimeline(selectedClip);
    drawArrangement();
    drawPianoRoll();
  };
  window.addEventListener('resize', resizeHandler);

  root.addEventListener('vibe-wizard-dispose', () => {
    stopDesktopTone();
    releaseAllHeldFretNotes();
    if (recorder.isRecording) stopRecording();
    arrangementTransport.dispose();
    if (arrangementAnimationFrame !== undefined) {
      cancelAnimationFrame(arrangementAnimationFrame);
      arrangementAnimationFrame = undefined;
    }
    for (const resources of trackResources.values()) {
      resources.transport.dispose();
      resources.unsubscribeTransport();
    }
    unsubscribeArrangementTransport();
    unsubscribeController();
    spatialAdapter.dispose();
    window.removeEventListener('resize', resizeHandler);
    if (activeAssetPreview) { activeAssetPreview.pause(); activeAssetPreview = undefined; }
    if (activeAssetPreviewUrl) { URL.revokeObjectURL(activeAssetPreviewUrl); activeAssetPreviewUrl = undefined; }
    void Promise.all([sharedDelayReturn?.dispose(), sharedReverbReturn?.dispose()]).then(() => rack.dispose()).then(() => audioRuntime.dispose());
  }, { once: true });

  let arrangementAnimationFrame: number | undefined;
  const animateArrangementPlayhead = (): void => {
    if (arrangementTransport.currentState !== 'playing') {
      arrangementAnimationFrame = undefined;
      drawArrangement();
      return;
    }
    drawArrangement();
    arrangementAnimationFrame = requestAnimationFrame(animateArrangementPlayhead);
  };

  const unsubscribeArrangementTransport = arrangementTransport.subscribe((state) => {
    updateClipUi();
    if (state === 'playing') {
      captureStatus.textContent = 'Playing the multi-track arrangement…';
      updateStatus('Arrangement playing');
      if (arrangementAnimationFrame === undefined) {
        arrangementAnimationFrame = requestAnimationFrame(animateArrangementPlayhead);
      }
    } else {
      if (arrangementAnimationFrame !== undefined) {
        cancelAnimationFrame(arrangementAnimationFrame);
        arrangementAnimationFrame = undefined;
      }
      drawArrangement();
      if (state === 'completed' && ![...trackResources.values()].some(
        resources => resources.transport.currentState === 'playing',
      )) {
        captureStatus.textContent = 'Arrangement playback complete.';
        updateStatus(audioReady ? 'Audio engine running' : 'Audio is stopped');
      } else if (state === 'stopped') {
        captureStatus.textContent = 'Arrangement stopped.';
        updateStatus(audioReady ? 'Audio engine running' : 'Audio is stopped');
      }
    }
  });

  // Audio activation is independent of IndexedDB/project-list refreshes.
  // Enable it as soon as the workbench controls are mounted.
  enableButton.disabled = false;
  updateController();
  drawTimeline(undefined);
  drawArrangement();
  drawPianoRoll();
  void initializeProject();
}
