import { VisibilityState, type World } from '@iwsdk/core';
import {
  BoxGeometry, BufferGeometry, ExtrudeGeometry, Group, Line, LineBasicMaterial,
  Mesh, MeshBasicMaterial, MeshStandardMaterial, Shape, Vector3,
} from 'three';
import type { GuitarController } from './GuitarController.js';

/** Procedural six-string guitar prop and Quest hand-tracking interaction surface. */
export class GuitarSpatialAdapter {
  private readonly root = new Group();
  private readonly pads: Mesh[] = [];
  private readonly stringMaterials: LineBasicMaterial[] = [];
  private readonly activeStringUntil = new Array<number>(6).fill(0);
  private readonly ownedMaterials: Array<MeshBasicMaterial | MeshStandardMaterial | LineBasicMaterial> = [];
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
    addBox(0.105, 0.72, 0.045, 0, 0.47, 0.018, darkWood); // neck
    addBox(0.145, 0.09, 0.055, 0, 0.86, 0.018, wood); // headstock
    addBox(0.18, 0.025, 0.025, 0, -0.12, 0.055, trim); // bridge
    addBox(0.13, 0.025, 0.025, 0, 0.79, 0.052, trim); // nut
    addBox(0.2, 0.16, 0.012, 0, 0.02, 0.047, darkWood); // pickguard

    // Six visible strings run continuously from the bridge across the fretboard.
    for (let string = 0; string < 6; string++) {
      const x = (string - 2.5) * 0.018;
      const geometry = new BufferGeometry().setFromPoints([new Vector3(x, -0.12, 0.072), new Vector3(x, 0.79, 0.052)]);
      const material = new LineBasicMaterial({ color: 0xe4e0d5 });
      const line = new Line(geometry, material); this.root.add(line); this.ownedGeometries.push(geometry);
      this.ownedMaterials.push(material); this.stringMaterials.push(material);
    }
    // Fret wires.
    for (let fret = 1; fret <= 8; fret++) {
      const y = 0.79 - 0.72 * (1 - Math.pow(2, -fret / 12)) / (1 - Math.pow(2, -8 / 12));
      addBox(0.108, 0.006, 0.008, 0, y, 0.048, trim);
    }
    // Chord selectors sit above the neck; the open chord is the leftmost pad.
    for (let index = 0; index < 6; index++) {
      const material = new MeshBasicMaterial({ color: index === 0 ? 0xffb347 : 0x66558a });
      this.ownedMaterials.push(material);
      const geometry = new BoxGeometry(0.12, 0.055, 0.035);
      const pad = new Mesh(geometry, material);
      pad.position.set((index - 2.5) * 0.14, 1.02, 0.04);
      this.root.add(pad); this.pads.push(pad); this.ownedGeometries.push(geometry);
    }
    // A subtle strum target sits over the sound hole.
    const strumGuide = addBox(0.34, 0.018, 0.012, 0, 0.055, 0.09, trim);
    strumGuide.name = 'guitar-strum-zone';
  }

  /**
   * The left index finger acts as a fretting hand on the neck. Moving toward
   * the guitar body raises the fret (hammer-on); moving toward the nut lowers
   * it (pull-off). Leaving the neck releases the sustained note.
   */
  private updateLegatoGesture(local: Vector3, time: number): void {
    const onNeck = Math.abs(local.x) < 0.066 && local.y >= 0.055 && local.y <= 0.82
      && local.z >= 0.015 && local.z <= 0.16;
    if (!onNeck) { this.releaseLegatoGesture(time); return; }

    const stringIndex = Math.max(0, Math.min(5, Math.round(local.x / 0.018 + 2.5)));
    const stringX = (stringIndex - 2.5) * 0.018;
    if (Math.abs(local.x - stringX) > 0.012) { this.releaseLegatoGesture(time); return; }

    const fretCenters = [0.79];
    for (let fret = 1; fret <= 8; fret += 1) {
      fretCenters.push(0.79 - 0.72 * (1 - Math.pow(2, -fret / 12)) / (1 - Math.pow(2, -8 / 12)));
    }
    let fret = 0;
    for (let index = 1; index < fretCenters.length; index += 1) {
      if (Math.abs(local.y - fretCenters[index]!) < Math.abs(local.y - fretCenters[fret]!)) fret = index;
    }
    if (Math.abs(local.y - fretCenters[fret]!) > 0.075) { this.releaseLegatoGesture(time); return; }

    if (this.activeFrettedString !== stringIndex || this.activeFret === undefined) {
      this.releaseLegatoGesture(time);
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

    // Keep visual feedback alive only briefly so a missed tracking frame cannot
    // leave a string looking permanently active.
    for (let index = 0; index < 6; index += 1) {
      this.stringMaterials[index]!.color.setHex(time < this.activeStringUntil[index]! ? 0xffc15a : 0xe4e0d5);
    }

    const leftSource = this.world.input.xr.getPrimaryInputSource('left');
    const rightSource = this.world.input.xr.getPrimaryInputSource('right');
    const left = leftSource?.hand?.get('index-finger-tip');
    const right = rightSource?.hand?.get('index-finger-tip');
    const reference = this.world.xrReferenceSpace;

    // Left index finger selects one of the six chord pads. Reset the debounce
    // when it leaves the pad area, allowing the same chord to be selected again.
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
    this.pads.forEach((pad, index) => {
      (pad.material as MeshBasicMaterial).color.setHex(index === this.guitar.selectedButton ? 0xffb347 : 0x66558a);
      pad.scale.set(1, index === this.guitar.selectedButton ? 1.22 : 1, 1);
    });

    // Right hand strums across the six-string axis (local X). A downstroke
    // travels from the low-E side to the high-E side; an upstroke reverses it.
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

    const delta = local.distanceTo(this.previousRight);
    const elapsed = time - this.previousTime;
    const dx = local.x - this.previousRight.x;
    const dy = local.y - this.previousRight.y;
    const dz = local.z - this.previousRight.z;
    const handSpeed = elapsed > 0 ? delta / elapsed : 0;
    const velocity = Math.min(1, Math.max(0.08, handSpeed / 1.8));

    if (elapsed > 0 && elapsed < 0.22 && delta > 0.035 && Math.abs(dx) > Math.max(0.025, Math.abs(dy) * 0.7) && Math.abs(dx) > Math.abs(dz) * 0.7) {
      const direction = dx >= 0 ? 'down' : 'up';
      const played = this.guitar.strum(this.guitar.selectedChord, velocity, time, direction);
      // Highlight only strings that actually sound; muted strings stay dim.
      const chord = this.guitar.selectedChord;
      for (let index = 0; index < 6; index += 1) {
        if (chord.stringNotes[index] !== null) this.activeStringUntil[index] = time + 0.16;
      }
      this.onStrum?.((direction === 'down' ? 'Down' : 'Up') + ' strum · ' + chord.name + ' · ' + played.length + ' strings');
      this.previousRight = undefined;
    } else if (elapsed > 0 && elapsed < 0.22 && Math.abs(dz) > 0.025 && Math.abs(dx) < 0.025 && Math.abs(dy) < 0.08 && local.y > -0.12 && local.y < 0.79) {
      const stringIndex = Math.max(0, Math.min(5, Math.round(local.x / 0.018 + 2.5)));
      // Require the fingertip to be close to the actual string line.
      const stringX = (stringIndex - 2.5) * 0.018;
      if (Math.abs(local.x - stringX) < 0.014) {
        const pitch = this.guitar.pluckString(stringIndex, velocity, time);
        if (pitch !== undefined) {
          this.activeStringUntil[stringIndex] = time + 0.16;
          this.onStrum?.('Plucked string ' + (stringIndex + 1) + ' · MIDI ' + pitch);
        }
      }
      this.previousRight = undefined;
    } else {
      this.previousRight.copy(local);
      this.previousTime = time;
    }
  }
}
