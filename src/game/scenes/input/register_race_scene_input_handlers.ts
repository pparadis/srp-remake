import type Phaser from 'phaser';
import { validateMoveAttempt } from '../../systems/move_validation_system';
import type { TargetInfo } from '../../systems/movement_system';
import type { Car } from '../../types/car';
import type { TrackCell } from '../../types/track';
import { resolvePlayerDragDrop } from '../turns/resolve_player_drag_drop';
import { easeAngle, spriteRotation } from '../rendering/heading';
import { onKeyDown } from './on_key_down';

/** How far a pointer may travel between press and release and still count as a tap, in screen pixels. */
const TAP_SLOP_PX = 10;

/** The share of the gap a dragged car turns toward the road each drag event (#110): smooth through a bend. */
const DRAG_TURN = 0.33;

interface RegisterRaceSceneInputHandlersParams {
  scene: Phaser.Scene;
  isRaceFinished: () => boolean;
  /** Any modal that takes the board's input: the setup menu (grid and pit stop). */
  pitModal: { isActive: () => boolean };
  getActiveToken: () => Phaser.GameObjects.Container | null;
  getActiveCar: () => Car;
  getDragOrigin: () => { x: number; y: number } | null;
  setDragOrigin: (origin: { x: number; y: number } | null) => void;
  cellMap: Map<string, TrackCell>;
  getValidTargets: () => Map<string, TargetInfo>;
  activeHalos: Map<number, Phaser.GameObjects.Ellipse>;
  findNearestCell: (x: number, y: number, maxDist: number) => TrackCell | null;
  recomputeTargets: () => void;
  drawTargets: () => void;
  setHoverCell: (cell: TrackCell | null) => void;
  copyCellId: (cellId: string) => void;
  /** A press and release on the board without a drag, in world coordinates, and the car whose token is under it. */
  onTap?: (x: number, y: number, carId: number | null) => void;
  carIdOfToken?: (obj: Phaser.GameObjects.GameObject) => number | null;
  toggleForwardIndexOverlay: () => void;
  openPitModal: (cell: TrackCell, origin: { x: number; y: number }) => void;
  onMove: (targetCellId: string) => void;
  /** A drop that is not a move: the board glides the car back to its own cell (a jump when moves are instant). */
  onReturn: () => void;
  canControlActiveCar?: () => boolean;
  onUnauthorizedControlAttempt?: () => void;
  // Sandbox edit mode: the sandbox handlers own dragging, the rules-checked drag below stands aside.
  isSuspended?: () => boolean;
  hoverMaxDist: number;
  dragSnapDist: number;
}

export function registerRaceSceneInputHandlers(params: RegisterRaceSceneInputHandlersParams): void {
  const {
    scene,
    isRaceFinished,
    pitModal,
    getActiveToken,
    getActiveCar,
    getDragOrigin,
    setDragOrigin,
    cellMap,
    getValidTargets,
    activeHalos,
    findNearestCell,
    recomputeTargets,
    drawTargets,
    setHoverCell,
    copyCellId,
    onTap,
    carIdOfToken,
    toggleForwardIndexOverlay,
    openPitModal,
    onMove,
    onReturn,
    canControlActiveCar,
    onUnauthorizedControlAttempt,
    isSuspended,
    hoverMaxDist,
    dragSnapDist
  } = params;

  scene.input.on(
    'dragstart',
    (_pointer: Phaser.Input.Pointer, obj: Phaser.GameObjects.GameObject) => {
      if (isSuspended?.()) return;
      if (isRaceFinished()) return;
      if (pitModal.isActive()) return;
      const token = getActiveToken();
      if (!token || obj !== token) return;
      if (canControlActiveCar && !canControlActiveCar()) {
        onUnauthorizedControlAttempt?.();
        return;
      }
      recomputeTargets();
      drawTargets();
      setDragOrigin({ x: token.x, y: token.y });
    }
  );

  scene.input.on(
    'drag',
    (_pointer: Phaser.Input.Pointer, obj: Phaser.GameObjects.GameObject, x: number, y: number) => {
      if (isSuspended?.()) return;
      if (isRaceFinished()) return;
      if (pitModal.isActive()) return;
      const token = getActiveToken();
      if (!token || obj !== token) return;
      if (canControlActiveCar && !canControlActiveCar()) return;
      token.setPosition(x, y);
      const activeCar = getActiveCar();
      const halo = activeHalos.get(activeCar.carId);
      if (halo) halo.setPosition(x, y);
      // Turn with the road under the finger, the direction of travel whichever way it is dragged; off the track the car
      // keeps its rotation.
      const road = findNearestCell(x, y, hoverMaxDist);
      const body = token.first as Phaser.GameObjects.Image;
      if (road && body) {
        body.setRotation(easeAngle(body.rotation, spriteRotation(road, cellMap), DRAG_TURN));
      }
    }
  );

  scene.input.on(
    'dragend',
    (_pointer: Phaser.Input.Pointer, obj: Phaser.GameObjects.GameObject) => {
      if (isSuspended?.()) return;
      if (isRaceFinished()) return;
      if (pitModal.isActive()) return;
      const token = getActiveToken();
      if (!token || obj !== token) return;
      if (canControlActiveCar && !canControlActiveCar()) {
        onUnauthorizedControlAttempt?.();
        const activeCar = getActiveCar();
        if (cellMap.get(activeCar.cellId)) onReturn();
        setDragOrigin(null);
        return;
      }
      const origin = getDragOrigin() ?? { x: token.x, y: token.y };
      const nearestCell = findNearestCell(token.x, token.y, dragSnapDist);
      const activeCar = getActiveCar();
      const fromCell = cellMap.get(activeCar.cellId) ?? null;
      const validation = validateMoveAttempt(
        activeCar,
        fromCell,
        nearestCell,
        getValidTargets(),
        obj === token
      );
      resolvePlayerDragDrop({
        activeCar,
        token,
        origin,
        nearestCell,
        validation,
        cellMap,
        activeHalo: activeHalos.get(activeCar.carId) ?? null,
        onOpenPitModal: openPitModal,
        onMove,
        onReturn,
        // the board glides the car from where it was dropped onto the cell (#110)
        glideMove: true
      });
      setDragOrigin(null);
    }
  );

  scene.input.on('pointermove', (pointer: Phaser.Input.Pointer) => {
    const cell = findNearestCell(pointer.worldX, pointer.worldY, hoverMaxDist);
    setHoverCell(cell);
  });

  scene.input.on('pointerdown', (pointer: Phaser.Input.Pointer) => {
    const cell = findNearestCell(pointer.worldX, pointer.worldY, hoverMaxDist);
    if (!cell) return;
    copyCellId(cell.id);
    recomputeTargets();
    drawTargets();
  });

  // A tap (no drag between press and release) picks a target to confirm, the way to move on a touchscreen, or
  // follows the car tapped (after the finish too: there is nothing left to move, but the race can be looked back on).
  scene.input.on('pointerup', (pointer: Phaser.Input.Pointer) => {
    if (!onTap || pointer.getDistance() > TAP_SLOP_PX) return;
    if (isSuspended?.() || pitModal.isActive()) return;
    const top = scene.input.hitTestPointer(pointer)[0];
    onTap(pointer.worldX, pointer.worldY, top && carIdOfToken ? carIdOfToken(top) : null);
  });

  onKeyDown(scene, 'F', () => {
    toggleForwardIndexOverlay();
  });
}
