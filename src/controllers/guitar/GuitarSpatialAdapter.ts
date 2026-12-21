import { VisibilityState, type World } from '@iwsdk/core';
import {
  BoxGeometry, BufferGeometry, ExtrudeGeometry, Group, Line, LineBasicMaterial, SphereGeometry,
  Mesh, MeshBasicMaterial, MeshStandardMaterial, Shape, Sprite, SpriteMaterial, CanvasTexture, Vector3,
} from 'three';
import type { GuitarController } from './GuitarController.js';
import { GUITAR_FRET_COUNT, GUITAR_FRET_MARKERS, guitarFretCenter, guitarFretMarkerCenter, mapGuitarFretboardPosition } from './GuitarFretboardMapping.js';
import { detectGuitarSpatialGesture } from './GuitarSpatialGesture.js';

/** Procedural six-string guitar prop and Quest hand-tracking interaction surface. */
export class GuitarSpatialAdapter {
  private readonly root = new Group();
  private readonly pads: Mesh[] = [];
  private readonly padLabels: Sprite[] = [];
  private readonly labelCanvases: HTMLCanvasElement[] = [];
  private readonly labelTextures: CanvasTexture[] = [];
  private readonly labelNames: string[] = [];
  private readonly stringMaterials: LineBasicMaterial[] = [];
  private readonly fretWireMaterials: MeshStandardMaterial[] = [];
  private frettingMarker!: Mesh;
  private readonly activeStringUntil = new Array<number>(6).fill(0);
  private readonly ownedMaterials: Array<MeshBasicMaterial | MeshStandardMaterial | LineBasicMaterial | SpriteMaterial> = [];
  private readonly ownedGeometries: Array<BoxGeometry | BufferGeometry | ExtrudeGeometry> = [];
  private readonly head = new Vector3();
  private readonly forward = new Vector3();
  private readonly leftWorld = new Vector3();
  private readonly rightWorld = new Vector3();
  private previousRight?: Vector3;
  private previousTime = 0;
  private lastChordIndex = -1;
  private activeFrettedString?: number;
  private activeFret?: number;
  private readonly stopFrame: () => void;
  private readonly stopVisibility: () => void;

  constructor(private readonly world: World, private readonly guitar: GuitarController, private readonly onStrum?: (message: string) => void) {
    this.root.name = 'vibe-wizard-vr-guitar';
    this.root.visible = world.visibilityState.value !== VisibilityState.NonImmersive;
    this.buildGuitar();
    world.scene.add(this.root);
    this.stopVisibility = world.visibilityState.subscribe(state => { this.root.visible = state !== VisibilityState.NonImmersive; });
    this.stopFrame = world.onXRFrame((frame, _delta, renderTime) => this.update(frame, renderTime / 1000));
  }

  dispose(): void {
    this.stopFrame(); this.stopVisibility();
    if (this.activeFrettedString !== undefined) this.guitar.releaseFrettedString(this.activeFrettedString);
    this.world.scene.remove(this.root);
    for (const geometry of this.ownedGeometries) geometry.dispose();
    for (const material of this.ownedMaterials) material.dispose();
    for (const texture of this.labelTextures) texture.dispose();
    this.ownedGeometries.length = 0; this.ownedMaterials.length = 0;
  }

  private buildGuitar(): void {
    const wood = new MeshStandardMaterial({ color: 0x9a552b, roughness: 0.48, metalness: 0.04 });
    const darkWood = new MeshStandardMaterial({ color: 0x30251f, roughness: 0.62 });
    const trim = new MeshStandardMaterial({ color: 0xd7b77b, roughness: 0.35, metalness: 0.25 });
    const stringMaterial = new LineBasicMaterial({ color: 0xe4e0d5 });
    const padMaterial = new MeshBasicMaterial({ color: 0x66558a });
    this.ownedMaterials.push(wood, darkWood, trim, stringMaterial, padMaterial);

    const bodyShape = new Shape();
    bodyShape.moveTo(-0.13, -0.18);
    bodyShape.bezierCurveTo(-0.32, -0.08, -0.33, 0.12, -0.19, 0.2);
    bodyShape.bezierCurveTo(-0.11, 0.25, -0.08, 0.31, 0, 0.31);
    bodyShape.bezierCurveTo(0.08, 0.31, 0.11, 0.25, 0.19, 0.2);
    bodyShape.bezierCurveTo(0.33, 0.12, 0.32, -0.08, 0.13, -0.18);
    bodyShape.lineTo(0.08, -0.27); bodyShape.lineTo(-0.08, -0.27); bodyShape.closePath();
    const bodyGeometry = new ExtrudeGeometry(bodyShape, { depth: 0.065, bevelEnabled: true, bevelSegments: 2, steps: 1, bevelSize: 0.012, bevelThickness: 0.012 });
    const body = new Mesh(bodyGeometry, wood); body.position.z = -0.035; this.root.add(body); this.ownedGeometries.push(bodyGeometry);

    const addBox = (width: number, height: number, depth: number, x: number, y: number, z: number, material: MeshStandardMaterial | MeshBasicMaterial) => {
      const geometry = new BoxGeometry(width, height, depth); const mesh = new Mesh(geometry, material);
      mesh.position.set(x, y, z); this.root.add(mesh); this.ownedGeometries.push(geometry); return mesh;
    };
    addBox(0.105, 0.72, 0.045, 0, 0.47, 0.018, darkWood);
    addBox(0.145, 0.09, 0.055, 0, 0.86, 0.018, wood);
    addBox(0.18, 0.025, 0.025, 0, -0.12, 0.055, trim);
    addBox(0.13, 0.025, 0.025, 0, 0.79, 0.052, trim);
    addBox(0.2, 0.16, 0.012, 0, 0.02, 0.047, darkWood);

    // Six visible strings run continuously from the bridge across the fretboard.
    for (let string = 0; string < 6; string++) {
      const x = (string - 2.5) * 0.018;
      const geometry = new BufferGeometry().setFromPoints([new Vector3(x, -0.12, 0.072), new Vector3(x, 0.79, 0.052)]);
      const material = new LineBasicMaterial({ color: 0xe4e0d5 });
      const line = new Line(geometry, material); this.root.add(line); this.ownedGeometries.push(geometry);
      this.ownedMaterials.push(material); this.stringMaterials.push(material);
    }

    // Fret wires and position inlays share the interaction mapping's coordinates.
    for (let fret = 1; fret <= GUITAR_FRET_COUNT; fret++) {
      const y = guitarFretCenter(fret);
      const fretMaterial = new MeshStandardMaterial({ color: 0xd7b77b, roughness: 0.35, metalness: 0.25 });
      this.ownedMaterials.push(fretMaterial);
      this.fretWireMaterials.push(fretMaterial);
      addBox(0.108, 0.006, 0.008, 0, y, 0.048, fretMaterial);
    }
    // Subtle amber contact point for the currently resolved VR fret.
    const markerGeometry = new SphereGeometry(0.007, 12, 8);
    const markerMaterial = new MeshBasicMaterial({ color: 0xffc15a, transparent: true, opacity: 0.9, depthWrite: false });
    this.ownedGeometries.push(markerGeometry);
    this.ownedMaterials.push(markerMaterial);
    this.frettingMarker = new Mesh(markerGeometry, markerMaterial);
    this.frettingMarker.visible = false;
    this.root.add(this.frettingMarker);

    const inlayMaterial = new MeshBasicMaterial({ color: 0xe8dfc9 });
    this.ownedMaterials.push(inlayMaterial);
    for (const fret of GUITAR_FRET_MARKERS) {
      const y = guitarFretMarkerCenter(fret);
      const positions = fret === 12 ? [-0.027, 0.027] : [0];
      for (const x of positions) {
        const geometry = new BoxGeometry(0.012, 0.012, 0.002);
        const inlay = new Mesh(geometry, inlayMaterial);
        inlay.position.set(x, y, 0.043);
        this.root.add(inlay);
        this.ownedGeometries.push(geometry);
      }
    }

    // Chord selectors sit above the neck; the open chord is the leftmost pad.
    for (let index = 0; index < 6; index++) {
      const material = new MeshBasicMaterial({ color: index === 0 ? 0xffb347 : 0x66558a });
      this.ownedMaterials.push(material);
      const geometry = new BoxGeometry(0.12, 0.055, 0.035);
      const pad = new Mesh(geometry, material);
      pad.position.set((index - 2.5) * 0.14, 1.02, 0.04);
      this.root.add(pad); this.pads.push(pad); this.ownedGeometries.push(geometry);

      const canvas = document.createElement('canvas');
      canvas.width = 256; canvas.height = 96;
      const context = canvas.getContext('2d');
      if (context) {
        context.clearRect(0, 0, canvas.width, canvas.height);
        context.fillStyle = '#ffffff';
        context.font = 'bold 42px sans-serif';
        context.textAlign = 'center';
        context.textBaseline = 'middle';
        context.fillText(this.guitar.chords[index]!.name, canvas.width / 2, canvas.height / 2, 244);
      }
      const texture = new CanvasTexture(canvas);
      texture.needsUpdate = true;
      const labelMaterial = new SpriteMaterial({ map: texture, transparent: true, depthTest: false });
      const label = new Sprite(labelMaterial);
      label.position.set(pad.position.x, pad.position.y, 0.085);
      label.scale.set(0.15, 0.056, 1);
      label.renderOrder = 3;
      this.root.add(label);
      this.padLabels.push(label);
      this.labelCanvases.push(canvas);
      this.labelTextures.push(texture);
      this.labelNames.push(this.guitar.chords[index]!.name);
      this.ownedMaterials.push(labelMaterial);
    }
    addBox(0.34, 0.018, 0.012, 0, 0.055, 0.09, trim).name = 'guitar-strum-zone';
  }

  /**
   * The left index finger acts as a fretting hand on the neck. Moving toward
   * the guitar body raises the fret (hammer-on); moving toward the nut lowers
   * it (pull-off). Leaving the neck releases the sustained note.
   */
  private updateLegatoGesture(local: Vector3, time: number): void {
    const mapped = mapGuitarFretboardPosition(local.x, local.y, local.z, this.activeFrettedString, this.activeFret);
    if (!mapped) { this.releaseLegatoGesture(time); return; }
    const { stringIndex, fret } = mapped;
    this.frettingMarker.position.set((stringIndex - 2.5) * 0.018, guitarFretCenter(fret), 0.085);
    this.frettingMarker.visible = true;
    if (this.activeFrettedString !== stringIndex || this.activeFret === undefined) {
      this.releaseLegatoGesture(time);
      // Re-show the marker after releasing the previous string, since release
      // also hides it when the fretting hand changes strings.
      this.frettingMarker.position.set((stringIndex - 2.5) * 0.018, guitarFretCenter(fret), 0.085);
      this.frettingMarker.visible = true;
      const pitch = this.guitar.holdFrettedNote(stringIndex, fret, 0.68, time);
      this.activeFrettedString = stringIndex;
      this.activeFret = fret;
      this.activeStringUntil[stringIndex] = time + 0.14;
      this.onStrum?.('Fretted string ' + (stringIndex + 1) + ' · fret ' + fret + ' · MIDI ' + pitch);
      return;
    }
    if (fret === this.activeFret) return;
    const pitch = fret > this.activeFret
      ? this.guitar.hammerOn(stringIndex, fret, 0.62, time)
      : this.guitar.pullOff(stringIndex, fret, 0.56, time);
    if (pitch !== undefined) {
      const articulation = fret > this.activeFret ? 'Hammer-on' : 'Pull-off';
      this.activeFret = fret;
      this.activeStringUntil[stringIndex] = time + 0.14;
      this.onStrum?.(articulation + ' · fret ' + fret + ' · MIDI ' + pitch);
    }
  }

  private releaseLegatoGesture(time = performance.now() / 1000): void {
    this.frettingMarker.visible = false;
    if (this.activeFrettedString === undefined) return;
    this.guitar.releaseFrettedString(this.activeFrettedString, time);
    this.activeFrettedString = undefined;
    this.activeFret = undefined;
  }

  private update(frame: XRFrame, time: number): void {
    this.world.player.head.getWorldPosition(this.head);
    this.world.player.head.getWorldDirection(this.forward); this.forward.y = 0;
    if (this.forward.lengthSq() < 0.0001) this.forward.set(0, 0, -1); else this.forward.normalize();
    this.root.position.copy(this.head).addScaledVector(this.forward, 0.65); this.root.position.y -= 0.32;
    this.root.rotation.set(0, Math.atan2(-this.forward.x, -this.forward.z), 0);
    this.root.updateMatrixWorld(true);

    const leftSource = this.world.input.xr.getPrimaryInputSource('left');
    const rightSource = this.world.input.xr.getPrimaryInputSource('right');
    const left = leftSource?.hand?.get('index-finger-tip');
    const right = rightSource?.hand?.get('index-finger-tip');
    const reference = this.world.xrReferenceSpace;

    let leftPoseFound = false;
    if (left && reference) {
      const pose = frame.getPose(left, reference);
      if (pose) {
        leftPoseFound = true;
        this.leftWorld.set(pose.transform.position.x, pose.transform.position.y, pose.transform.position.z);
        this.world.player.updateMatrixWorld(true); this.world.player.localToWorld(this.leftWorld);
        const local = this.root.worldToLocal(this.leftWorld.clone());
        let nearest = -1, distance = 0.105;
        this.pads.forEach((pad, index) => {
          const d = pad.position.distanceTo(local);
          if (d < distance) { distance = d; nearest = index; }
        });
        if (nearest >= 0) {
          this.releaseLegatoGesture();
          if (nearest !== this.lastChordIndex) {
            this.lastChordIndex = nearest;
            this.guitar.holdFret(nearest);
            this.onStrum?.('Selected ' + this.guitar.selectedChord.name);
          }
        } else {
          this.lastChordIndex = -1;
          this.updateLegatoGesture(local, time);
        }
      }
    }
    if (!leftPoseFound) { this.lastChordIndex = -1; this.releaseLegatoGesture(time); }

    // Apply feedback after processing this frame's hand pose so visual state
    // reflects the current fret and string without an extra XR-frame delay.
    for (let index = 0; index < 6; index += 1) {
      this.stringMaterials[index]!.color.setHex(this.activeFrettedString === index || time < this.activeStringUntil[index]! ? 0xffc15a : 0xe4e0d5);
    }
    for (let index = 0; index < this.fretWireMaterials.length; index += 1) {
      this.fretWireMaterials[index]!.color.setHex(this.activeFret === index + 1 ? 0xffc15a : 0xd7b77b);
      this.fretWireMaterials[index]!.emissive.setHex(this.activeFret === index + 1 ? 0x6b2d00 : 0x000000);
    }
    this.pads.forEach((pad, index) => {
      (pad.material as MeshBasicMaterial).color.setHex(index === this.guitar.selectedButton ? 0xffb347 : 0x66558a);
      pad.scale.set(1, index === this.guitar.selectedButton ? 1.22 : 1, 1);
      const chordName = this.guitar.chords[index]!.name;
      if (chordName !== this.labelNames[index]) {
        const canvas = this.labelCanvases[index]!;
        const context = canvas.getContext('2d');
        if (context) {
          context.clearRect(0, 0, canvas.width, canvas.height);
          context.fillStyle = '#ffffff';
          context.font = 'bold 42px sans-serif';
          context.textAlign = 'center';
          context.textBaseline = 'middle';
          context.fillText(chordName, canvas.width / 2, canvas.height / 2, 244);
          this.labelTextures[index]!.needsUpdate = true;
          this.labelNames[index] = chordName;
        }
      }
      this.padLabels[index]!.position.y = pad.position.y + (index === this.guitar.selectedButton ? 0.008 : 0);
    });

    if (!right || !reference) { this.previousRight = undefined; return; }
    const pose = frame.getPose(right, reference);
    if (!pose) { this.previousRight = undefined; return; }
    this.rightWorld.set(pose.transform.position.x, pose.transform.position.y, pose.transform.position.z);
    this.world.player.updateMatrixWorld(true); this.world.player.localToWorld(this.rightWorld);
    const local = this.root.worldToLocal(this.rightWorld.clone());
    const inPlayArea = Math.abs(local.x) < 0.27 && local.y > -0.16 && local.y < 0.88 && local.z > -0.015 && local.z < 0.30;
    if (!inPlayArea) { this.previousRight = undefined; return; }

    if (!this.previousRight) {
      this.previousRight = local.clone();
      this.previousTime = time;
      return;
    }
    const gesture = detectGuitarSpatialGesture(this.previousRight, local, time - this.previousTime);
    if (gesture?.type === 'strum') {
      const played = this.guitar.strum(this.guitar.selectedChord, gesture.velocity, time, gesture.direction);
      const chord = this.guitar.selectedChord;
      for (let index = 0; index < 6; index += 1) {
        if (chord.stringNotes[index] !== null) this.activeStringUntil[index] = time + 0.16;
      }
      this.onStrum?.((gesture.direction === 'down' ? 'Down' : 'Up') + ' strum · ' + chord.name + ' · ' + played.length + ' strings');
      this.previousRight = undefined;
    } else if (gesture?.type === 'pluck') {
      const pitch = this.guitar.pluckString(gesture.stringIndex, gesture.velocity, time);
      if (pitch !== undefined) {
        this.activeStringUntil[gesture.stringIndex] = time + 0.16;
        this.onStrum?.('Plucked string ' + (gesture.stringIndex + 1) + ' · MIDI ' + pitch);
      }
      this.previousRight = undefined;
    } else {
      this.previousRight.copy(local);
      this.previousTime = time;
    }
  }
}
