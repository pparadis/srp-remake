import { renderScale, textResolution } from '../hidpi';
import { UI_FONT } from '../ui_font';
import { paint, PALETTE } from '../palette';
import { FrameGovernor, isFrameLimit } from '../frame_governor';
import { must } from '../must';
import Phaser from 'phaser';
import type { RaceOption } from '../rules/race_options';
import type { TrackData, TrackCell } from '../types/track';
import type { BotLevel, Car } from '../types/car';
import { trackSchema } from '../../validation/track_schema';
import {
  REG_ANIMATE,
  REG_RACE_BEGINS,
  REG_BOT_CARS,
  REG_BOT_LEVEL,
  REG_RACE_OPTIONS,
  REG_HUMAN_CARS,
  REG_POSITION,
  REG_RACE_LAPS,
  REG_SANDBOX,
  REG_SEASON_CARS,
  REG_SEED,
  REG_TOTAL_CARS,
  type Compound
} from '../constants';
import type { TargetInfo } from '../systems/movement_system';
import type { FeelEvent } from '../systems/feel_events';
import { play, playAirGun, playMove } from '../../ui/sound';
import { Confetti } from './ui/confetti';
import { carSprite } from '../systems/spawn_system';
import type { RaceAction } from '../race/race_engine';
import {
  RaceSession,
  SERVER_WAIT_MS,
  type MovePreview,
  type SeasonCars,
  type RaceSessionSetup
} from '../race/race_session';
import { positionAsTest, type CarEdit } from '../race/sandbox';
import type { SandboxCommand } from '../../ui/sandbox_panel';
import { validateTrack } from '../../validation/track_validation';
import { SetupPanel, type SetupPanelOptions } from '../../ui/setup_panel';
import { showStartLights } from '../../ui/start_lights';
import { applyCarsMovesVisibility } from './ui/cars_moves_visibility';
import { TargetMarkers, type TargetMarker } from './ui/target_markers';
import {
  ACTIVE_CAR_SCALE,
  bakeFactor,
  carBodyTexture,
  carFrameTexture,
  numberTexture
} from './rendering/baked_textures';
import { trackBakeScale } from './rendering/track_bake';
import { pitBoxViews, type PitBoxView } from './rendering/pit_boxes';
import { drawTrack as drawTrackGraphics } from './rendering/track_renderer';
import { easeAngle, headingOf, spriteRotation } from './rendering/heading';
import { GLIDE, glideCap, glideDuration } from './rendering/glide';
import { paintTireMark, type PaintedMark } from './rendering/tire_marks';
import { dropTires } from './rendering/pit_tires';
import { infieldBox, KERB_WIDTH, pitArea } from './rendering/pit_area';
import { roadPath } from './rendering/road_path';
import {
  centerOn,
  FITTED,
  fitTrack,
  panBy,
  pinchTo,
  trackBottom,
  viewOf,
  wheelTo,
  type Fit,
  type UserView
} from './rendering/camera_view';
import { registerCameraGestures } from './input/register_camera_gestures';
import { carColor } from '../systems/spawn_system';
import { registerRaceSceneInputHandlers } from './input/register_race_scene_input_handlers';
import { registerSandboxInputHandlers } from './input/register_sandbox_input_handlers';
import { hudGutters, isCompactHud, placeInfieldPanel } from '../../ui/layout';
import type { HudCommand } from '../../ui/hud';
import { validateMoveAttempt } from '../systems/move_validation_system';
import { resolvePlayerDragDrop } from './turns/resolve_player_drag_drop';
import type { buildGameDebugSnapshot } from './debug/game_debug_snapshot';
import type {
  AppliedTurnSummary,
  BackendTurnAction,
  PublicLobby,
  TurnSource
} from '../../net/backend_api';

declare global {
  interface Window {
    __srp?: {
      state: () => ReturnType<typeof buildGameDebugSnapshot>;
      cellScreenPos: (cellId: string) => { x: number; y: number } | null;
      /** Where a car token is drawn right now (page coordinates), mid-tween included. */
      tokenScreenPos: (carId: number) => { x: number; y: number } | null;
      /** The rotation of a car's body in radians (Phaser's: 0 = pointing up), mid-drag and mid-glide included. */
      tokenRotation: (carId: number) => number | null;
      /** What Phaser's own hit test finds under the pointer: a drag needs the active car's token on top and draggable. */
      pointerProbe: () => {
        topCarId: number | null;
        hits: number;
        draggableCarIds: number[];
        activeCarId: number;
        /**
         * Where Phaser thinks the canvas is vs where the browser draws it: a gap offsets every pointer hit. Phaser
         * re-checks this every 500 ms, so a gap that lasts points at something else holding the bounds.
         */
        canvas: { phaser: number[]; dom: number[] };
        /** Where Phaser last saw the mouse (canvas pixels, then world): a press elsewhere hits nothing. */
        pointer: number[];
        /** The active car's token: world position, hit area size, visible, input enabled. */
        token: { at: number[]; hitArea: number[]; visible: boolean; enabled: boolean } | null;
      };
      /** Stops the looping halo pulse so screenshots are deterministic. */
      freezeAnimations: () => void;
      /** The path being previewed (picked or hovered target), and the trails on the board: cells, as drawn. */
      overlays: () => {
        preview: MovePreview | null;
        trails: Array<{ carId: number; cells: string[]; alpha: number }>;
      };
      /** The camera: the player's zoom (1 = fitted), the camera's own zoom and whether the Fit button shows. */
      view: () => { userZoom: number; zoom: number };
      status: () => {
        raceLaps: number;
        winnerCarId: number | null;
        canControl: boolean;
        /** The grid setup panel is about to open by itself (a tick after the turn starts) and would cut a drag short. */
        setupPending: boolean;
        activeOwnerId: string;
      };
    };
  }
}

type CellMap = Map<string, TrackCell>;

export class RaceScene extends Phaser.Scene {
  private static readonly HUD = {
    hoverMaxDist: 18,
    // tap to move: a fingertip's reach in world units (cells are 24 apart; the nearest target in reach wins)
    tapMaxDist: 22
  };
  private track!: TrackData;
  private cellMap!: CellMap;
  // The race, its rules, the turn loop and the HUD data live in the session; the scene only draws them.
  private session!: RaceSession;

  private gTrack!: Phaser.GameObjects.Graphics;
  private trackImage?: Phaser.GameObjects.Image;
  /** Texture pixels per world unit of `trackImage`. */
  private trackBakedAt = 0;
  private targetMarkers!: TargetMarkers;
  private hoverCell: TrackCell | null = null;
  private showForwardIndex = false;
  private forwardIndexLabels: Phaser.GameObjects.Text[] = [];
  private readonly carTokens: Map<number, Phaser.GameObjects.Container> = new Map();
  private readonly activeHalos: Map<number, Phaser.GameObjects.Image> = new Map();
  private activeHaloTween: Phaser.Tweens.Tween | null = null;
  private dragOrigin: { x: number; y: number } | null = null;
  // The pit stop being chosen in the menu: whose car, so a later server state cannot act on another.
  private pendingPit: {
    carId: number;
    cell: TrackCell;
    origin: { x: number; y: number };
  } | null = null;
  /** The server's turn counter, from its last state (0 solo). The session's own index is the place in the round. */
  private serverTurn = 0;
  /** `serverTurn` when the setup menu opened: what it offers is for that turn only. */
  private menuTurn = 0;
  /** The grid setup menu opened before the player's car was on turn: it stays while the others play. */
  private menuOffTurn = false;
  private setupPanel!: SetupPanel;
  private showCarsAndMoves = true;
  private confetti: Confetti | null = null;
  // Set by the e2e hook: no celebration may run over a screenshot.
  private animationsFrozen = false;
  private sawFlag = false;
  /** The board shows a saved race's states (the board replay). */
  private replaying = false;
  private stopStartLights: (() => void) | null = null;
  /** Cars whose grid setup panel has opened by itself, so Cancel does not bring it back. */
  private readonly offeredSetup = new Set<number>();
  // The cell each car token stands on, or glides to (the board draws from what the session already knows).
  private readonly tokenCell = new Map<number, string>();
  // The camera: what the fit leaves (set by centerTrack), and the player's zoom and pan on top of it.
  private fit: Fit | null = null;
  private userView: UserView = FITTED;
  private viewTween: Phaser.Tweens.Tween | null = null;
  /** The HUD was last told that the player has zoomed in (its Fit button shows). */
  private fitShown = false;
  /** The top of the HUD's texts and buttons on the page while they stand at the bottom of the board. */
  private panelAt: number | null = null;
  // The preview of the move the player is about to make, and the last move of each car (docs/strategy-and-feel.md).
  private gPreview!: Phaser.GameObjects.Graphics;
  private gTow!: Phaser.GameObjects.Graphics;
  private pitBoxLabels: Phaser.GameObjects.Image[] = [];
  /** What the pit boxes were last drawn for: they only change with the field or the player's car. */
  private pitBoxesDrawn = '';
  /** The followed car's last lap (#135): above the track, under the target markers, the tows and the trails. */
  private gFollowed!: Phaser.GameObjects.Graphics;
  /** Kept to be painted again when the track's picture is redrawn. */
  private tireMarks: PaintedMark[] = [];
  /** The fresh tires of a pit stop still on screen, by car. */
  private readonly pitTires = new Map<number, Phaser.GameObjects.Container>();
  private previewShown: MovePreview | null = null;
  private readonly trails = new Map<number, Phaser.GameObjects.Graphics>();
  // Gliding cars: stop() jumps the token to the end of its glide. `then` are the glides waiting for this one to end.
  private readonly glides = new Map<number, { stop: () => void; then: Array<() => void> }>();
  private get cars(): Car[] {
    return this.session.cars;
  }
  private get raceFinished(): boolean {
    return this.session.finished;
  }
  private get activeCar(): Car {
    return this.session.activeCar;
  }
  private get validTargets(): Map<string, TargetInfo> {
    return this.session.validTargets;
  }
  // Sandbox (`?sandbox`, solo): in edit mode every car can be dragged anywhere and the bots wait.
  private get sandbox(): boolean {
    return this.session.sandbox;
  }
  private get editing(): boolean {
    return this.session.editing;
  }
  private readonly onExternalToggleCarsMoves = () => {
    this.showCarsAndMoves = !this.showCarsAndMoves;
    this.updateExternalToggleLabel();
    this.applyCarsAndMovesVisibility();
  };
  private readonly onHudCommand = (event: Event) => {
    const command = (event as CustomEvent<HudCommand>).detail;
    switch (command.type) {
      case 'confirm-move':
        this.confirmSelectedTarget();
        break;
      case 'cancel-move':
        this.session.clearSelection();
        this.drawTargets();
        this.emitHud();
        break;
      case 'follow-car':
        this.session.followCar(command.carId);
        this.drawFollowedCar();
        this.emitHud();
        break;
      case 'skip':
        this.skipTurn();
        break;
      case 'setup':
        this.openGridSetup();
        break;
      case 'fit':
        this.resetView();
        break;
      case 'copy-debug':
        void this.copyDebug(this.session.debugSnapshot(), 'debug');
        break;
      case 'copy-bot-debug':
        void this.copyDebug(this.session.botDecisionSnapshot(), 'bot debug');
        break;
      case 'copy-bot-debug-short':
        void this.copyDebug(this.session.botDecisionSnapshot(true), 'bot debug (short)');
        break;
      default:
        command satisfies never;
    }
  };
  private readonly onSandboxCommand = (event: Event) =>
    this.runSandboxCommand((event as CustomEvent<SandboxCommand>).detail);
  private readonly onBackendLobbyState = (event: Event) => {
    const custom = event as CustomEvent<{
      lobby?: PublicLobby;
      localPlayerId?: string;
      source?: string;
    }>;
    const lobby = custom.detail?.lobby;
    if (!lobby) return;
    this.replaying = custom.detail.source === 'replay';
    // the board replay has no marks: those of the race just driven would lie on its first lap
    if (this.replaying) this.clearTireMarks();
    const localPlayerId =
      typeof custom.detail?.localPlayerId === 'string' ? custom.detail.localPlayerId : null;
    this.applyBackendLobbyState(lobby, localPlayerId);
  };
  private readonly onBackendTurnApplied = (event: Event) => {
    const custom = event as CustomEvent<{
      lobbyId?: string;
      playerId?: string;
      applied?: AppliedTurnSummary;
      source?: TurnSource;
    }>;
    const detail = custom.detail;
    if (
      !detail ||
      typeof detail.lobbyId !== 'string' ||
      typeof detail.playerId !== 'string' ||
      !detail.applied
    ) {
      return;
    }
    this.session.applyTurnApplied(detail.lobbyId, detail.playerId, detail.applied, detail.source);
    this.emitHud();
  };

  constructor() {
    super('RaceScene');
  }

  create() {
    this.replaying = false;
    const raw = this.cache.json.get('track');
    const parsed = trackSchema.safeParse(raw);

    if (!parsed.success) {
      const msg = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('\\n');
      throw new Error(`Invalid track JSON:\\n${msg}`);
    }

    this.track = parsed.data as TrackData;
    const validationErrors = validateTrack(this.track);
    if (validationErrors.length > 0) {
      throw new Error(`Invalid track data:\\n${validationErrors.map((e) => `- ${e}`).join('\\n')}`);
    }
    this.session = new RaceSession(this.track, {
      totalCars: this.registry.get(REG_TOTAL_CARS),
      humanCars: this.registry.get(REG_HUMAN_CARS),
      botCars: this.registry.get(REG_BOT_CARS),
      raceLaps: this.registry.get(REG_RACE_LAPS),
      botLevel: (this.registry.get(REG_BOT_LEVEL) as BotLevel | undefined) ?? 'normal',
      options: this.registry.get(REG_RACE_OPTIONS) as RaceOption[] | undefined,
      seed: (this.registry.get(REG_SEED) as number | undefined) ?? 0,
      ...((this.registry.get(REG_SEASON_CARS) as SeasonCars | null | undefined) ?? {}),
      sandbox: this.registry.get(REG_SANDBOX) === true,
      // no lights, no holding and today's setup panel in the e2e build (without `?anim`), as for glides
      raceBegins:
        import.meta.env.MODE === 'test' && this.registry.get(REG_ANIMATE) !== true
          ? undefined
          : (this.registry.get(REG_RACE_BEGINS) as RaceSessionSetup['raceBegins'])
    });
    this.cellMap = this.session.cellMap;

    // The grass is the CSS background of #app behind this transparent canvas (style.css): a 4000x3000 tileSprite
    // was redrawn every frame and took Firefox down to 9 fps (issue #79).
    this.gTrack = this.add.graphics();
    this.gFollowed = this.add.graphics();
    this.targetMarkers = new TargetMarkers(this);
    // above the track and the trails; under the target markers and the cars
    this.gPreview = this.add.graphics().setDepth(8);
    this.gTow = this.add.graphics().setDepth(3); // under the trails, the preview, the target markers and the cars
    this.tireMarks = []; // a new race starts clean
    this.drawTrack();
    this.centerTrack(false); // the HUD is empty: this fit is not one to sharpen the track for
    this.scale.on('resize', () => this.centerTrack());
    // the position first: the tokens are made where the cars are (nothing moves them before the first turn)
    this.loadStartPosition();
    this.spawnCarTokens();
    this.session.holdBots(); // solo bots ahead of the player wait for the green light
    this.initTurn();
    this.recomputeTargets();
    this.drawTargets();
    this.createSetupPanel();
    this.queueGridSetupOffer();
    // the last race's low panel is not this one's (`placeInfieldPanel`)
    delete document.getElementById('hud')?.dataset.lowAt;
    this.emitHud();
    this.centerTrack(); // the HUD has its content now: fit the track to the space it really leaves
    this.applyCarsAndMovesVisibility();
    this.updateExternalToggleLabel();
    this.reactToRace(); // seeds the feel memory: nothing fires for the state we start in
    // game.destroy() emits DESTROY, not SHUTDOWN: without both, a dead scene keeps
    // reacting to lobby events (the next online race would hit its destroyed sprites).
    const removeWindowListeners = () => {
      window.removeEventListener('srp:toggle-cars-moves', this.onExternalToggleCarsMoves);
      window.removeEventListener('srp:hud-command', this.onHudCommand);
      window.removeEventListener('srp:hud-resized', this.onHudResized);
      window.removeEventListener('srp:backend-lobby-state', this.onBackendLobbyState);
      window.removeEventListener('srp:backend-turn-applied', this.onBackendTurnApplied);
      window.removeEventListener('srp:sandbox-command', this.onSandboxCommand);
    };
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, removeWindowListeners);
    this.events.once(Phaser.Scenes.Events.DESTROY, removeWindowListeners);
    // Idle frame rate (#82): full speed while a glide, the camera or confetti moves, or the player acts.
    const loop = this.game.loop;
    if (!isFrameLimit(loop)) throw new Error('Phaser loop has no _limitRate (#82).');
    const governor = new FrameGovernor(loop);
    const stopWatching = governor.watch(window);
    const onUpdate = () => {
      governor.tick(this.isAnimating());
      if (this.session.carsMoving() && this.glides.size === 0) this.settleBoard();
      this.maybeShowStartLights();
    };
    this.events.on(Phaser.Scenes.Events.UPDATE, onUpdate);
    const stopGoverning = () => {
      stopWatching();
      this.events.off(Phaser.Scenes.Events.UPDATE, onUpdate);
    };
    const endStartLights = () => this.stopStartLights?.();
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, endStartLights);
    this.events.once(Phaser.Scenes.Events.DESTROY, endStartLights);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, stopGoverning);
    this.events.once(Phaser.Scenes.Events.DESTROY, stopGoverning);
    window.addEventListener('srp:toggle-cars-moves', this.onExternalToggleCarsMoves);
    window.addEventListener('srp:hud-command', this.onHudCommand);
    window.addEventListener('srp:hud-resized', this.onHudResized);
    window.addEventListener('srp:backend-lobby-state', this.onBackendLobbyState);
    window.addEventListener('srp:backend-turn-applied', this.onBackendTurnApplied);
    if (this.sandbox) window.addEventListener('srp:sandbox-command', this.onSandboxCommand);

    registerRaceSceneInputHandlers({
      scene: this,
      isRaceFinished: () => this.raceFinished,
      pitModal: { isActive: () => this.modalActive() },
      getActiveToken: () => this.getActiveToken(),
      getActiveCar: () => this.activeCar,
      getDragOrigin: () => this.dragOrigin,
      setDragOrigin: (origin) => {
        this.dragOrigin = origin;
      },
      cellMap: this.cellMap,
      getValidTargets: () => this.validTargets,
      findNearestCell: (x, y, maxDist) => this.findNearestCell(x, y, maxDist),
      recomputeTargets: () => this.recomputeTargets(),
      drawTargets: () => this.drawTargets(),
      setHoverCell: (cell) => this.setHoverCell(cell),
      copyCellId: (cellId) => {
        // a developer aid: with the F overlay on (on a phone every tap would copy and log otherwise)
        if (this.showForwardIndex) void this.copyCellId(cellId);
      },
      onTap: (x, y, carId) => this.tapBoard(x, y, carId),
      carIdOfToken: (obj) => this.carIdOfToken(obj),
      toggleForwardIndexOverlay: () => this.toggleForwardIndexOverlay(),
      openPitModal: (cell, origin) => this.openPitModal(cell, origin),
      onMove: (targetCellId) => {
        this.applyLocalAction({ type: 'move', targetCellId });
      },
      onReturn: () => this.glideTo(this.activeCar.carId, this.activeCar.cellId),
      canControlActiveCar: () => this.canLocalControlActiveCar(),
      onUnauthorizedControlAttempt: () => {
        this.addLog('Not your turn/car.');
      },
      isSuspended: () => this.editing,
      hoverMaxDist: RaceScene.HUD.hoverMaxDist,
      dragSnapDist: 18
    });
    // Zoom and pan: pinch, a drag on the empty board, the wheel, a double tap to fit again (camera_view.ts).
    registerCameraGestures({
      scene: this,
      enabled: () => !this.editing && !this.modalActive(),
      onPan: (dx, dy) => {
        this.viewTween?.stop();
        if (this.fit) this.setUserView(panBy(this.fit, this.userView, dx, dy));
      },
      onPinch: (last, now) => {
        this.viewTween?.stop();
        if (this.fit) this.setUserView(pinchTo(this.fit, this.userView, last, now));
      },
      onWheel: (x, y, deltaY) => {
        this.viewTween?.stop();
        if (this.fit) this.setUserView(wheelTo(this.fit, this.userView, x, y, deltaY));
      },
      onDoubleTap: () => {
        if (this.userView.zoom > 1) this.resetView();
      }
    });
    // iOS Safari pinches the whole page with its own gesture events even under touch-action: none; the board owns them
    const stopPageZoom = (event: Event) => event.preventDefault();
    document.addEventListener('gesturestart', stopPageZoom);
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () =>
      document.removeEventListener('gesturestart', stopPageZoom)
    );
    this.events.once(Phaser.Scenes.Events.DESTROY, () =>
      document.removeEventListener('gesturestart', stopPageZoom)
    );
    if (this.sandbox) {
      registerSandboxInputHandlers({
        scene: this,
        isEditing: () => this.editing,
        carIdOfToken: (obj) => this.carIdOfToken(obj),
        moveToken: (carId, x, y) => {
          this.carTokens.get(carId)?.setPosition(x, y);
        },
        findNearestCell: (x, y, maxDist) => this.findNearestCell(x, y, maxDist),
        onSelect: (carId) => this.sandboxSelect(carId),
        onDrop: (carId, cell) => this.sandboxDrop(carId, cell),
        onToggleEditing: () => this.setEditing(!this.editing),
        snapDist: 18
      });
    }

    if (import.meta.env.DEV || import.meta.env.MODE === 'test') {
      // e2e hook: read-only state + cell -> page coordinates for real mouse drags
      window.__srp = {
        state: () => this.session.debugSnapshot(),
        status: () => ({
          raceLaps: this.session.raceLaps,
          winnerCarId: this.session.winnerCarId,
          canControl: this.canLocalControlActiveCar() && !this.raceFinished,
          setupPending: this.gridSetupPending(),
          activeOwnerId: this.activeCar.ownerId
        }),
        view: () => ({
          userZoom: this.userView.zoom,
          zoom: this.cameras.main.zoom
        }),
        overlays: () => ({
          preview: this.previewShown,
          trails: [...this.trails].map(([carId, g]) => ({
            carId,
            cells: this.session.lastMovePath(carId),
            alpha: g.alpha
          }))
        }),
        freezeAnimations: () => {
          this.activeHaloTween?.stop();
          this.activeHaloTween = null;
          for (const halo of this.activeHalos.values()) halo.setScale(1 / bakeFactor()).setAlpha(1);
          this.confetti?.stop();
          this.confetti = null;
          this.animationsFrozen = true;
          this.stopStartLights?.();
          this.releaseBots();
          for (const carId of [...this.glides.keys()]) this.finishGlide(carId);
        },
        cellScreenPos: (cellId) => this.cellScreenPos(cellId),
        pointerProbe: () => {
          const pointer = this.input.activePointer;
          const hits = this.input.hitTestPointer(pointer);
          const token = this.carTokens.get(this.activeCar.carId);
          const bounds = this.scale.canvasBounds;
          const dom = this.game.canvas.getBoundingClientRect();
          return {
            topCarId: hits[0] ? this.carIdOfToken(hits[0]) : null,
            hits: hits.length,
            draggableCarIds: [...this.carTokens]
              .filter(([, token]) => token.input?.draggable)
              .map(([id]) => id),
            activeCarId: this.activeCar.carId,
            canvas: {
              phaser: [bounds.x, bounds.y, bounds.width, bounds.height].map(Math.round),
              dom: [dom.x, dom.y, dom.width, dom.height].map(Math.round)
            },
            pointer: [pointer.x, pointer.y, pointer.worldX, pointer.worldY].map(Math.round),
            token: token
              ? {
                  at: [token.x, token.y].map(Math.round),
                  hitArea: [token.input?.hitArea?.width ?? -1, token.input?.hitArea?.height ?? -1],
                  visible: token.visible,
                  enabled: token.input?.enabled ?? false
                }
              : null
          };
        },
        tokenScreenPos: (carId) => {
          const token = this.carTokens.get(carId);
          return token ? this.worldToScreen(token.x, token.y) : null;
        },
        tokenRotation: (carId) => {
          const token = this.carTokens.get(carId);
          return token ? (token.first as Phaser.GameObjects.Container).rotation : null;
        }
      };
    }
    // main.ts replays the latest lobby state now that the scene listens for it.
    window.dispatchEvent(new Event('srp:scene-ready'));
  }

  private posOf(cellId: string) {
    return must(this.cellMap.get(cellId), 'cell to draw').pos;
  }

  private carIdOfToken(obj: Phaser.GameObjects.GameObject): number | null {
    return [...this.carTokens].find(([, token]) => token === obj)?.[0] ?? null;
  }

  private spawnCarTokens() {
    this.cars.forEach((car, i) => this.spawnCarToken(car, carSprite(i)));
  }

  private clearCarVisuals() {
    for (const carId of [...this.glides.keys()]) this.finishGlide(carId);
    this.tokenCell.clear();
    this.clearTireMarks();
    for (const trail of this.trails.values()) trail.destroy();
    this.trails.clear();
    for (const tires of this.pitTires.values()) tires.destroy();
    this.pitTires.clear();
    this.drawFollowedCar();
    for (const token of this.carTokens.values()) {
      token.destroy();
    }
    this.carTokens.clear();
    this.activeHalos.clear(); // destroyed with their tokens
  }

  private canLocalControlActiveCar(): boolean {
    return this.session.canControlActiveCar();
  }

  // Multiplayer: the server owns the race. The session takes its snapshot; redraw from it.
  private applyBackendLobbyState(lobby: PublicLobby, localPlayerId: string | null) {
    const { respawned, applied } = this.session.applyServerState(lobby, localPlayerId);
    if (respawned) {
      this.clearCarVisuals();
      this.spawnCarTokens();
      this.updateActiveCarVisuals();
      this.queueGridSetupOffer();
      this.drawTargets();
      this.emitHud();
    }
    if (!applied) return;
    this.serverTurn = lobby.raceState?.turnIndex ?? 0;
    this.dropStaleMenu(lobby);
    if (this.carTokens.size !== this.cars.length) {
      this.clearCarVisuals();
      this.spawnCarTokens();
    }
    this.refreshAfterTurn();
  }

  private spawnCarToken(car: Car, spriteKey: string) {
    const cell = this.cellMap.get(car.cellId);
    if (!cell) return;
    // The pictures are baked once (baked_textures.ts): nothing is rescaled or rasterised per frame.
    const scale = 1 / bakeFactor();
    const halo = this.add
      .image(0, 0, carFrameTexture(this, 'turn'))
      .setScale(scale)
      .setVisible(false);
    this.activeHalos.set(car.carId, halo);
    const picture = this.add.image(0, 0, carBodyTexture(this, spriteKey)).setScale(scale);
    // Kenney cars point up; the car and its frame turn with the road, the number stays upright.
    const body = this.add.container(0, 0, [halo, picture]);
    body.setRotation(spriteRotation(cell, this.cellMap));
    const number = this.add.image(0, 0, numberTexture(this, car.carId)).setScale(scale);

    const token = this.add.container(cell.pos.x, cell.pos.y, [body, number]);
    token.setDepth(50);
    // a finger needs a bigger target than the sprite; the drawing stays the same
    const coarse =
      typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
    token.setSize(coarse ? 40 : 36, coarse ? 30 : 20);
    token.setInteractive({ useHandCursor: true });
    this.carTokens.set(car.carId, token);
    this.tokenCell.set(car.carId, car.cellId);
  }

  private initTurn() {
    this.followedCell = this.session.localCar()?.cellId ?? null;
    this.updateActiveCarVisuals();
    this.processBotsUntilHuman();
  }

  // Applies the active car's action through the session (solo: the engine, which rejects anything invalid and
  // leaves the state untouched; online: the server, whose race.state redraws the board). Either way, re-render.
  private applyLocalAction(action: RaceAction): boolean {
    const ok = this.session.applyLocal(action);
    if (this.session.online) {
      this.scheduleServerWaitRelease();
      this.emitLocalTurnAction(action);
      this.faceDroppedCell(action);
    }
    this.refreshAfterTurn();
    return ok;
  }

  // Unlocks input by itself if the server never answers.
  private scheduleServerWaitRelease() {
    this.time.delayedCall(SERVER_WAIT_MS, () => {
      if (this.session.releaseServerWait()) this.refreshAfterTurn();
    });
  }

  // The last car has arrived: whoever is on turn may act now (markers, halo, banner, the "your turn" chime).
  private settleBoard() {
    this.session.setCarsMoving(false);
    this.recomputeTargets();
    this.updateActiveCarVisuals();
    this.drawTargets();
    this.queueGridSetupOffer();
    this.emitHud();
    this.reactToRace();
    this.announceFinish();
  }

  private refreshAfterTurn() {
    this.processBotsUntilHuman();
    this.syncTokens();
    this.updateActiveCarVisuals();
    this.recomputeTargets();
    this.drawTargets();
    this.queueGridSetupOffer();
    this.emitHud();
    this.reactToRace();
    this.maybeFollowMyCar();
    this.announceFinish();
    const planned = this.session.takePlannedSetup();
    if (planned) this.applyLocalAction({ type: 'setup', setup: planned });
  }

  // The results open once the last car is on the board (#388); no flag moment for a race that was already over.
  private announceFinish() {
    if (this.session.carsMoving() || !this.session.takeFinish()) return;
    window.dispatchEvent(
      new CustomEvent('srp:race-finished', {
        detail: {
          winnerCarId: this.session.winnerCarId,
          recap: this.session.recapInfo(),
          moment: this.sawFlag && !this.instantMoves()
        }
      })
    );
  }

  // Toasts, confetti and sounds for what changed since the last render (nothing on the first one).
  private reactToRace() {
    for (const event of this.session.drainFeel()) this.reactTo(event);
  }

  private reactTo(event: FeelEvent) {
    switch (event.type) {
      case 'lap': {
        const text = event.final ? 'Final lap' : `Lap ${event.lap} / ${event.laps}`;
        window.dispatchEvent(
          new CustomEvent('srp:toast', { detail: { text, kind: event.final ? 'final' : 'lap' } })
        );
        play('lap');
        break;
      }
      case 'slingshot':
        window.dispatchEvent(
          new CustomEvent('srp:toast', { detail: { text: 'Slingshot!', kind: 'slingshot' } })
        );
        play('slingshot');
        break;
      case 'lockup':
        // the squeal is the move's own (playMoveOf)
        window.dispatchEvent(
          new CustomEvent('srp:toast', { detail: { text: 'Locked up!', kind: 'worn' } })
        );
        break;
      case 'draft':
        window.dispatchEvent(
          new CustomEvent('srp:toast', { detail: { text: 'In the tow: less wear', kind: 'draft' } })
        );
        play('draft');
        break;
      case 'slingshotReady':
        window.dispatchEvent(
          new CustomEvent('srp:toast', { detail: { text: 'Slingshot ready', kind: 'slingshot' } })
        );
        play('ready');
        break;
      case 'worn':
        window.dispatchEvent(
          new CustomEvent('srp:toast', {
            detail: { text: `Worn tires: max ${event.cap} a move`, kind: 'worn' }
          })
        );
        play('low');
        break;
      case 'finish':
        this.sawFlag = true;
        if (!this.animationsFrozen) this.confetti = new Confetti(this);
        play('finish');
        break;
      case 'move':
        break; // each car's engine sounds as its glide sets off (syncTokens)
      default:
        play(event.type);
    }
  }

  // Online, the server moves the car: until it answers, the car we just dropped (or tapped) keeps the place and heading
  // of its target cell instead of sliding back to the old one; a tapped car glides there at once.
  private faceDroppedCell(action: RaceAction) {
    if (action.type === 'skip' || action.type === 'setup') return;
    // a push may lock up short of the target (#271): the car waits for the server to say where it stopped
    if (this.validTargets.get(action.targetCellId)?.push) return;
    this.glideTo(this.activeCar.carId, action.targetCellId);
  }

  private releaseBots() {
    if (this.session.releaseBots()) this.refreshAfterTurn();
  }

  // The race does not wait for it, only solo bots ahead of the player, until the green. None in the e2e build (without `?anim`), as for glides.
  private maybeShowStartLights() {
    const panel = {
      offered: this.offeredSetup.has(this.session.setupCar().carId),
      open: this.modalActive()
    };
    if (!this.session.takeStart(panel)) return;
    if (this.animationsFrozen) {
      this.releaseBots();
      return;
    }
    const hud = must(document.getElementById('hud'), 'race HUD');
    this.stopStartLights = showStartLights(hud, this.stillMotion(), () => this.releaseBots());
  }

  // Cars move at once in the e2e build (specs read where they are), under reduced motion, and in a frozen screenshot.
  private instantMoves(): boolean {
    if (this.animationsFrozen) return true;
    if (import.meta.env.MODE === 'test' && this.registry.get(REG_ANIMATE) !== true) return true;
    return this.stillMotion();
  }

  /** The player asks their device for less motion. */
  private stillMotion(): boolean {
    return (
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    );
  }

  // Ends a glide now: the car stands on the cell it was gliding to.
  private finishGlide(carId: number) {
    this.glides.get(carId)?.stop();
    this.glides.delete(carId);
  }

  /**
   * Moves a car's token to a cell: along the way it drove (RaceSession.glidePath: round the cars, or straight through the ones
   * it pushed past), turning with the road, once the glide of `afterCarId` (if it is still going) has ended or been stopped.
   * Chaining on the end of the one before, not on a summed delay, keeps the glides one after another whatever the frame
   * times (a tween's delay and its first frame are counted apart, so summed delays overlapped by about a frame).
   * Nothing glides when the token is already there or the move is instant. The token's cell is recorded at once, so a
   * second sync does not glide it again.
   */
  private glideTo(
    carId: number,
    toCellId: string,
    afterCarId: number | null = null,
    capMs: number = GLIDE.maxMs,
    onSetOff?: () => void,
    // the car locked up (#271): it spins once where it stopped
    spin = false
  ) {
    const token = this.carTokens.get(carId);
    const cell = this.cellMap.get(toCellId);
    if (!token || !cell) return;
    this.finishGlide(carId);
    const body = token.first as Phaser.GameObjects.Container;
    const arrive = () => {
      token.setPosition(cell.pos.x, cell.pos.y);
      body.setRotation(spriteRotation(cell, this.cellMap));
      this.carArrived(carId);
    };
    const fromId = this.tokenCell.get(carId);
    this.tokenCell.set(carId, toCellId);
    const there = token.x === cell.pos.x && token.y === cell.pos.y;
    if (there || this.instantMoves()) {
      arrive();
      if (!there) this.showTrail(carId); // an instant move (reduced motion) still leaves its trail
      return;
    }

    this.pitTires.get(carId)?.destroy(); // the car is off again
    // From the cell the token stands on; a token moved by hand (a drag, the sandbox) goes straight from where it is.
    const fromCell = fromId ? this.cellMap.get(fromId) : undefined;
    const onCell = !!fromCell && token.x === fromCell.pos.x && token.y === fromCell.pos.y;
    const ids = onCell && fromId ? this.session.glidePath(carId, fromId, toCellId) : [];
    const points =
      ids.length >= 2
        ? ids.map((id) => this.posOf(id))
        : [
            { x: token.x, y: token.y },
            { x: cell.pos.x, y: cell.pos.y }
          ];
    const path = roadPath(points);

    const here = new Phaser.Math.Vector2();
    const ahead = new Phaser.Math.Vector2();
    const duration = glideDuration(Math.max(1, points.length - 1), capMs);
    // A token put down by hand (a dropped drag, a refused one going back) has no road under it: it turns from the way it
    // faces to the cell's heading as it settles, instead of facing along the short straight line (#110).
    const handMoved = ids.length < 2;
    const startRotation = body.rotation;
    const endRotation = spriteRotation(cell, this.cellMap);
    const before = afterCarId === null ? undefined : this.glides.get(afterCarId);
    const tween = this.tweens.addCounter({
      from: 0,
      to: 1,
      duration,
      paused: before !== undefined, // starts when the glide before it ends (see below)
      ease: 'Sine.easeInOut',
      // the trail shows when the car sets off, not while it waits for the cars before it
      onStart: () => {
        this.showTrail(carId);
        onSetOff?.();
      },
      onUpdate: (counter: Phaser.Tweens.Tween) => {
        const t = counter.getValue() ?? 0;
        path.getPoint(t, here);
        token.setPosition(here.x, here.y);
        if (handMoved) {
          body.setRotation(easeAngle(startRotation, endRotation, t));
          return;
        }
        // face along the road: the point a little further on (a little back at the very end)
        const a = Math.min(t, 0.97);
        path.getPoint(a, here);
        path.getPoint(a + 0.03, ahead);
        body.setRotation(Math.atan2(ahead.y - here.y, ahead.x - here.x) + Math.PI / 2);
      },
      onComplete: () => {
        this.glides.delete(carId);
        arrive();
        if (spin) {
          this.tweens.add({ targets: body, rotation: body.rotation + 2 * Math.PI, duration: 350 });
        }
        this.drawTow(); // the tows were hidden while cars glided
        startNext();
      }
    });
    const startNext = () => {
      for (const start of entry.then.splice(0)) start();
    };
    const entry = {
      stop: () => {
        tween.stop();
        arrive();
        startNext(); // a stopped glide must not leave the one after it waiting for good
      },
      then: [] as Array<() => void>
    };
    this.glides.set(carId, entry);
    // only if this glide is still the car's own when the one before ends (a stop replaces or removes it)
    before?.then.push(() => this.glides.get(carId) === entry && tween.resume());
  }

  // The board now shows this car's move: the tower's plates trade places, with my overtake's sound and flash (#388).
  private carArrived(carId: number) {
    const arrived = this.session.carArrived(carId);
    if (!arrived) return;
    // none in the e2e build (without `?anim`), as for trails, or in the board replay
    const noMarks =
      this.replaying ||
      (import.meta.env.MODE === 'test' && this.registry.get(REG_ANIMATE) !== true);
    const marks = noMarks
      ? []
      : arrived.marks.map(({ cells, kind }) => ({
          points: cells.map((id) => this.posOf(id)),
          kind
        }));
    this.tireMarks.push(...marks);
    this.paintTireMarks(marks);
    // not while a sync is still placing cars: its own emitHud follows
    if (this.session.carsMoving()) this.emitHud();
    const mine = this.session.localCar();
    if (arrived.pit) this.showPitStop(carId, arrived.pit);
    if (!arrived.pass || !mine) return;
    play(arrived.pass);
    if (this.instantMoves()) return;
    const detail = { carId: mine.carId, gained: arrived.pass === 'overtake' };
    window.dispatchEvent(new CustomEvent('srp:pass', { detail }));
  }

  // The car is in its box: the air gun for my own stop, and the new tires go on (#388).
  private showPitStop(carId: number, compound: Compound) {
    if (carId === this.session.localCar()?.carId) playAirGun();
    const car = this.cars.find((c) => c.carId === carId);
    const cell = car && this.cellMap.get(car.cellId);
    if (!cell || this.replaying || this.instantMoves()) return;
    const rotation = spriteRotation(cell, this.cellMap);
    this.pitTires.set(carId, dropTires(this, cell.pos, rotation, compound));
  }

  private playMoveOf(carId: number) {
    const move = this.session.moveSoundOf(carId);
    if (move) playMove(move.points, move.tire, move.mine, move.lockup);
  }

  // Puts every token where its car is: cars that moved glide there one after another, in the order they moved.
  private syncTokens() {
    const held = this.session.heldCarId();
    const order = this.session.drainMoves();
    const moving: Car[] = [];
    for (const car of this.cars) {
      const cell = this.cellMap.get(car.cellId);
      const token = this.carTokens.get(car.carId);
      if (!cell || !token || car.carId === held) continue;
      if (token.x === cell.pos.x && token.y === cell.pos.y) {
        // already there (a drag-drop, a sandbox edit): nothing to animate
        this.tokenCell.set(car.carId, car.cellId);
        if (!this.glides.has(car.carId)) {
          this.carArrived(car.carId);
          (token.first as Phaser.GameObjects.Container).setRotation(
            spriteRotation(cell, this.cellMap)
          );
        }
      } else if (this.tokenCell.get(car.carId) !== car.cellId) {
        moving.push(car);
      }
    }
    const rank = (carId: number) => {
      const at = order.indexOf(carId);
      return at < 0 ? order.length : at;
    };
    moving.sort((a, b) => rank(a.carId) - rank(b.carId));
    const cap = glideCap(moving.length);
    let after: number | null = null;
    for (const car of moving) {
      const sound = order.includes(car.carId) ? () => this.playMoveOf(car.carId) : undefined;
      const spin = order.includes(car.carId) && this.session.moveSoundOf(car.carId)?.lockup;
      this.glideTo(car.carId, car.cellId, after, cap, sound, spin);
      if (this.glides.has(car.carId)) after = car.carId;
    }
    // The race is already ahead of the board: nobody acts until the last car has arrived (see settleBoard).
    if (this.glides.size > 0) this.session.setCarsMoving(true);
    // a car that moved but did not glide (a drop is its own motion; instant moves) still leaves its trail
    for (const carId of order) {
      if (!moving.some((car) => car.carId === carId)) this.showTrail(carId);
    }
    // Moves with no glide to sound with (a drop, a tap the server had yet to answer, reduced motion): one sound, mine first.
    const still = order.filter(
      (carId) => !(this.glides.has(carId) && moving.some((car) => car.carId === carId))
    );
    const heard = still.find((carId) => this.session.moveSoundOf(carId)?.mine) ?? still.at(-1);
    if (heard !== undefined) this.playMoveOf(heard);
    this.drawFollowedCar();
  }

  // The followed car's last lap (#135): the road it drove as a faint white line (a car colour can be as dark as the
  // asphalt), a dot in its colour where each move ended (a yellow ring at a pit stop), and a ring round the car.
  private drawFollowedCar() {
    const g = this.gFollowed;
    g.clear();
    const carId = this.session.followed;
    const car = this.cars.find((c) => c.carId === carId);
    if (!car || !this.showCarsAndMoves) return;
    const moves = this.session.followedMoves();
    g.lineStyle(3, 0xffffff, 0.35);
    for (const move of moves) {
      if (move.path.length >= 2) roadPath(move.path.map((id) => this.posOf(id))).draw(g, 64);
    }
    const color = Phaser.Display.Color.HexStringToColor(carColor(this.cars.indexOf(car))).color;
    for (const move of moves) {
      const end = this.posOf(must(move.path.at(-1), 'last cell of a move'));
      g.fillStyle(color, 0.9);
      g.fillCircle(end.x, end.y, 3.5);
      g.lineStyle(move.pit ? 2 : 1, paint(move.pit ? 'amber' : 'navy'), 0.9);
      g.strokeCircle(end.x, end.y, move.pit ? 6 : 3.5);
    }
    const at = this.posOf(car.cellId);
    g.lineStyle(2, 0xffffff, 0.8);
    g.strokeCircle(at.x, at.y, 24);
  }

  private processBotsUntilHuman() {
    // Whoever is active now (human or bot) must be rendered as such, also when this
    // ran from recomputeTargets() after the turn-end refresh.
    if (this.session.runBots() > 0) {
      this.syncTokens();
      this.updateActiveCarVisuals();
    }
  }

  private updateActiveCarVisuals() {
    if (this.activeHaloTween) {
      this.activeHaloTween.stop();
      this.activeHaloTween = null;
    }

    if (!this.showCarsAndMoves) {
      for (const token of this.carTokens.values()) {
        token.setVisible(false);
        this.input.setDraggable(token, false);
      }
      for (const halo of this.activeHalos.values()) {
        halo.setVisible(false);
      }
      return;
    }

    const canControlActive = this.session.controlsActive();
    for (const [carId, token] of this.carTokens.entries()) {
      token.setVisible(true);
      const active = carId === this.activeCar.carId;
      // the car the player may drag is on top: a neighbour's grab area (36x20, not turned) reaches over it
      token
        .setScale(active && canControlActive ? ACTIVE_CAR_SCALE : 1)
        .setDepth(active && canControlActive ? 51 : 50);
      this.input.setDraggable(token, this.editing || (active && canControlActive));
      const frame = this.session.frameOf(carId);
      const halo = this.activeHalos.get(carId);
      halo
        ?.setVisible(frame !== null)
        .setScale(1 / bakeFactor())
        .setAlpha(1);
      if (frame) halo?.setTexture(carFrameTexture(this, frame));
    }

    const activeHalo = this.activeHalos.get(this.activeCar.carId);
    if (activeHalo && this.session.framePulses(this.activeCar.carId, this.stillMotion())) {
      const scale = 1 / bakeFactor();
      this.activeHaloTween = this.tweens.add({
        targets: activeHalo,
        scale: { from: scale, to: scale * 1.12 },
        alpha: { from: 1, to: 0.6 },
        duration: 520,
        yoyo: true,
        repeat: -1,
        ease: 'Sine.easeInOut'
      });
    }
  }

  private recomputeTargets() {
    if (this.session.recomputeTargets() > 0) {
      this.syncTokens();
      this.updateActiveCarVisuals();
    }
    this.queueGridSetupOffer();
  }

  private drawTargets() {
    this.drawPreview();
    this.drawTow();
    if (!this.showCarsAndMoves || this.session.carsMoving()) return this.targetMarkers.clear();
    const markers: TargetMarker[] = [];
    // tap to move: the picked target, waiting for Move here
    const picked = this.session.selectedTarget()?.cellId;
    for (const [cellId, info] of this.validTargets) {
      const cell = this.cellMap.get(cellId);
      if (!cell) continue;
      const heading = headingOf(cell, this.cellMap);
      markers.push({
        x: cell.pos.x,
        y: cell.pos.y,
        angle: Math.atan2(heading.y, heading.x),
        ...this.session.markerOf(cell, info),
        picked: cellId === picked,
        cost: String(this.session.moveSpendOf(info, cell.laneIndex))
      });
    }
    const cells = this.track.cells;
    const middle = {
      x: cells.reduce((sum, c) => sum + c.pos.x, 0) / cells.length,
      y: cells.reduce((sum, c) => sum + c.pos.y, 0) / cells.length
    };
    this.targetMarkers.show(
      markers,
      this.cars.map((car) => this.posOf(car.cellId)),
      middle
    );
  }

  // The tows: a few faint streaks from each car whose last move ended tucked in behind a car, along its lane for as far
  // as that car, while it is still there: blue while it counts, gold when the slingshot is open. Every car's, not only
  // the player's. Redrawn on a turn change; hidden while cars glide.
  private drawTow() {
    this.gTow.clear();
    if (!this.showCarsAndMoves || this.glides.size > 0) return;
    for (const link of this.session.draftLinks()) {
      const car = this.cars.find((c) => c.carId === link.carId);
      const start = car && this.cellMap.get(car.cellId);
      if (!start) continue;
      const points = [start.pos];
      for (let cur = start, i = 0; i < link.gap; i += 1) {
        const next = cur.next
          .map((id) => this.cellMap.get(id))
          .find((c) => c && c.laneIndex === cur.laneIndex);
        if (!next) break;
        points.push(next.pos);
        cur = next;
      }
      if (points.length < 2) continue;
      const heading = headingOf(start, this.cellMap);
      this.gTow.lineStyle(2, paint(link.ready ? 'amber' : 'sky'), 0.6);
      for (const offset of [-4, 0, 4]) {
        const line = points.map((p) => ({
          x: p.x - heading.y * offset,
          y: p.y + heading.x * offset
        }));
        roadPath(line).draw(this.gTow, 24);
      }
    }
  }

  // The path of the move about to be made (the picked target, else the one under the pointer or the dragged car), as a
  // blue line along the road, under the markers. Redrawn when the target or the hover changes, never per frame.
  private drawPreview() {
    this.gPreview.clear();
    this.previewShown = null;
    if (!this.showCarsAndMoves) return;
    const preview = this.session.previewFor(this.hoverCell?.id ?? null);
    if (!preview || preview.cells.length < 2) return;
    this.previewShown = preview;
    const path = roadPath(preview.cells.map((id) => this.posOf(id)));
    this.gPreview.lineStyle(8, paint('navy'), 0.35); // a dark edge, so it reads on the asphalt and on the kerbs
    path.draw(this.gPreview, 64);
    this.gPreview.lineStyle(5, paint('sky'), 1);
    path.draw(this.gPreview, 64);
  }

  // The last move of a car as a thin line in its colour: drawn when it sets off, then fading to a faint line that stays
  // until the car moves again ("what happened while I was waiting"). Not in the e2e build (screenshots); under reduced
  // motion it is drawn faint and does not fade.
  /**
   * Something on the canvas is moving that needs full frame rate. The active car's halo pulse and a trail's slow fade
   * run all the time (or for seconds), so they do not count: they just look a little stepped at the idle rate.
   */
  private isAnimating(): boolean {
    const ambient = new Set<unknown>([this.activeHaloTween, ...this.trails.values()]);
    // a killed tween is destroyed (targets null) but stays listed until the manager's next preUpdate
    const moving = this.tweens
      .getTweens()
      .some(
        (tween) =>
          !tween.isDestroyed() &&
          tween !== this.activeHaloTween &&
          !tween.targets.some((t) => ambient.has(t))
      );
    return moving || this.confetti?.active === true;
  }

  private showTrail(carId: number) {
    if (import.meta.env.MODE === 'test' && this.registry.get(REG_ANIMATE) !== true) return;
    const cells = this.session.lastMovePath(carId);
    if (cells.length < 2) return;
    let trail = this.trails.get(carId);
    if (!trail) {
      trail = this.add.graphics().setDepth(4);
      this.trails.set(carId, trail);
    }
    this.tweens.killTweensOf(trail);
    const index = Math.max(
      0,
      this.cars.findIndex((car) => car.carId === carId)
    );
    trail.clear();
    trail.lineStyle(3, Phaser.Display.Color.HexStringToColor(carColor(index)).color, 1);
    roadPath(cells.map((id) => this.posOf(id))).draw(trail, 64);
    trail.setVisible(this.showCarsAndMoves);
    if (this.stillMotion() || this.animationsFrozen) {
      trail.setAlpha(0.35);
      return;
    }
    trail.setAlpha(0.75);
    this.tweens.add({ targets: trail, alpha: 0.22, duration: 4500, ease: 'Quad.easeOut' });
  }

  /**
   * A tap on the board (a press and release without a drag) picks the nearest target in reach, or drops the pick. With
   * no target in reach, a tap on a car follows it, or stops following it (#135): not the car the player may drag now.
   */
  private tapBoard(x: number, y: number, tappedCarId: number | null) {
    if (this.editing || this.modalActive() || !this.showCarsAndMoves) return;
    const canMove = this.session.localCanControl();
    let best: { id: string; d: number } | null = null;
    for (const cellId of canMove ? this.validTargets.keys() : []) {
      const cell = this.cellMap.get(cellId);
      if (!cell) continue;
      const d = Math.hypot(cell.pos.x - x, cell.pos.y - y);
      if (d <= RaceScene.HUD.tapMaxDist && (!best || d < best.d)) best = { id: cellId, d };
    }
    if (best) this.session.selectTarget(best.id);
    else {
      this.session.clearSelection();
      if (tappedCarId !== null && !(canMove && tappedCarId === this.activeCar.carId)) {
        this.session.followCar(tappedCarId);
        this.drawFollowedCar();
      }
    }
    this.drawTargets();
    this.emitHud();
  }

  /** Move here: the picked target goes through the same path as a drop (validation, pit menu, engine or server). */
  private confirmSelectedTarget() {
    const selected = this.session.selectedTarget();
    const cell = selected ? this.cellMap.get(selected.cellId) : undefined;
    const token = this.getActiveToken();
    this.session.clearSelection();
    if (!cell || !token || this.modalActive()) {
      this.drawTargets();
      this.emitHud();
      return;
    }
    const activeCar = this.activeCar;
    resolvePlayerDragDrop({
      activeCar,
      token,
      origin: { x: token.x, y: token.y },
      nearestCell: cell,
      validation: validateMoveAttempt(
        activeCar,
        this.cellMap.get(activeCar.cellId) ?? null,
        cell,
        this.validTargets,
        this.session.localCanControl()
      ),
      cellMap: this.cellMap,
      onOpenPitModal: (pitCell, origin) => this.openPitModal(pitCell, origin),
      onMove: (targetCellId) => this.applyLocalAction({ type: 'move', targetCellId }),
      glideMove: true
    });
    this.drawTargets();
    this.emitHud();
  }

  // Fit the track between the DOM HUD panels (columns on a desktop, a top bar on a phone) and above the bottom buttons;
  // the player's zoom and pan (pinch, drag on the empty board, wheel) sit on top of that fit (camera_view.ts).
  private centerTrack(sharpen = true) {
    const xs = this.track.cells.map((c) => c.pos.x);
    const ys = this.track.cells.map((c) => c.pos.y);
    if (xs.length === 0 || ys.length === 0) return;
    const pad = 20; // curbs
    const box = {
      minX: Math.min(...xs) - pad,
      maxX: Math.max(...xs) + pad,
      minY: Math.min(...ys) - pad,
      maxY: Math.max(...ys) + pad
    };
    // The canvas has `s` pixels per CSS pixel (hidpi.ts): sizes in CSS pixels are multiplied by it, and the camera
    // zoom is in canvas pixels per world unit.
    const s = renderScale();
    const canvas = { w: this.scale.width, h: this.scale.height, scale: s };
    const hud = document.getElementById('hud');
    const page = this.game.canvas.getBoundingClientRect();
    const css = hud
      ? hudGutters(hud, page, isCompactHud() ? 4 : 10)
      : { left: 0, right: 0, top: 0, bottom: 0 };
    const fitWith = (bottom: number) =>
      fitTrack(box, canvas, {
        left: css.left * s,
        right: css.right * s,
        top: css.top * s,
        bottom: bottom * s
      });
    this.fit = fitWith(css.bottom);
    if (hud) {
      this.writeInfield(hud, this.fit);
      placeInfieldPanel(hud);
      this.panelAt = this.lowPanelTop(hud);
      // the panel stands at the bottom of the board: the track makes room when it would lie on it
      if (this.panelAt !== null && trackBottom(this.fit) / s > this.panelAt - page.top) {
        this.fit = fitWith(page.bottom - this.panelAt + 5);
        // a panel that costs the track room does not stay: the next texts may fit in the infield again
        delete hud.dataset.lowAt;
      }
    }
    this.applyView();
    // a fit above the baked size would be soft
    if (sharpen && this.bakeScaleOfTrack() !== this.trackBakedAt) this.drawTrack();
  }

  // Tells the HUD where the infield of the fitted track is on the page: "Your turn" and the buttons stand there (#348).
  private writeInfield(hud: HTMLElement, fit: Fit) {
    const view = viewOf(fit, FITTED);
    const box = infieldBox(pitArea(this.track));
    const place = {
      x: (box.x - view.cx) * view.zoom + fit.w / 2,
      y: (box.y - view.cy) * view.zoom + fit.h / 2,
      w: box.w * view.zoom,
      h: box.h * view.zoom,
      kerb: KERB_WIDTH * view.zoom
    };
    for (const [name, value] of Object.entries(place)) {
      hud.style.setProperty(`--infield-${name}`, `${Math.round(value / fit.scale)}px`);
    }
  }

  // The top of the texts and buttons when they do not fit in the infield and stand at the bottom of the board, else null.
  private lowPanelTop(hud: HTMLElement): number | null {
    if (!hud.classList.contains('is-low')) return null;
    const panel = hud.querySelector('.hud-infield');
    return panel ? Math.round(panel.getBoundingClientRect().top) : null;
  }

  // Other texts or buttons may have moved the panel between the infield and the bottom of the board.
  private readonly refitForPanel = () => {
    const hud = document.getElementById('hud');
    if (this.fit && hud && this.lowPanelTop(hud) !== this.panelAt) this.centerTrack();
  };

  // The turn timer came or went (main.ts), which no snapshot of the race says.
  private readonly onHudResized = () => {
    const hud = document.getElementById('hud');
    if (hud) placeInfieldPanel(hud);
    this.refitForPanel();
  };

  // The camera for the fit and the player's view; the HUD shows its Fit button once the player has zoomed in.
  private applyView() {
    if (!this.fit) return;
    const view = viewOf(this.fit, this.userView);
    this.userView = view.user;
    const cam = this.cameras.main;
    cam.setZoom(view.zoom);
    cam.centerOn(view.cx, view.cy);
    // The camera's matrix and world view are rebuilt before the next render; pointer.worldX and cellScreenPos read them
    // now (a tap right after a pinch), so bring them up to date.
    cam.preRender();
    // a move's card stands beside its cell: it goes along when the board moves (a pan, the browser's bars)
    const cardShown = this.hoverCell !== null || this.session.selectedTarget() !== null;
    if (cardShown || this.zoomedIn() !== this.fitShown) this.emitHud();
  }

  private setUserView(user: UserView) {
    this.userView = user;
    this.applyView();
  }

  // Back to the fitted track, easing there (instantly when motion is not wanted).
  private resetView() {
    this.viewTween?.stop();
    this.viewTween = null;
    if (this.instantMoves() || !this.fit) {
      this.setUserView(FITTED);
      return;
    }
    const from = { ...this.userView };
    this.viewTween = this.tweens.addCounter({
      from: 0,
      to: 1,
      duration: 260,
      ease: 'Sine.easeInOut',
      onUpdate: (counter: Phaser.Tweens.Tween) => {
        const t = counter.getValue() ?? 1;
        this.setUserView({
          zoom: from.zoom + (1 - from.zoom) * t,
          px: from.px * (1 - t),
          py: from.py * (1 - t)
        });
      },
      onComplete: () => this.setUserView(FITTED)
    });
  }

  // Solo has no "turn becomes yours" moment (the bots play inside the refresh): the player's car is on turn again after
  // it has moved, so follow it when it is on turn and its cell is not the one it was last centred on.
  private followedCell: string | null = null;
  private maybeFollowMyCar() {
    const car = this.session.localCar();
    if (
      !car ||
      this.raceFinished ||
      !this.session.localCanControl() ||
      car.cellId === this.followedCell
    ) {
      return;
    }
    this.followedCell = car.cellId;
    this.followMyCar();
  }

  // When it is the player's turn again and they have zoomed in, bring their car to the middle of the free area.
  private followMyCar() {
    if (!this.fit || this.userView.zoom <= 1) return;
    const car = this.session.localCar();
    const cell = car ? this.cellMap.get(car.cellId) : undefined;
    if (!cell) return;
    this.viewTween?.stop();
    const target = centerOn(this.fit, this.userView, cell.pos.x, cell.pos.y);
    const from = { ...this.userView };
    if (this.instantMoves()) {
      this.setUserView(target);
      return;
    }
    this.viewTween = this.tweens.addCounter({
      from: 0,
      to: 1,
      duration: 320,
      ease: 'Sine.easeInOut',
      onUpdate: (counter: Phaser.Tweens.Tween) => {
        const t = counter.getValue() ?? 1;
        this.setUserView({
          zoom: from.zoom,
          px: from.px + (target.px - from.px) * t,
          py: from.py + (target.py - from.py) * t
        });
      }
    });
  }

  private zoomedIn(): boolean {
    return this.userView.zoom > 1.01;
  }

  private addLog(line: string) {
    this.session.addLog(line);
    this.emitHud();
  }

  private toggleForwardIndexOverlay() {
    this.showForwardIndex = !this.showForwardIndex;
    this.renderForwardIndexOverlay();
    this.emitHud();
  }

  private renderForwardIndexOverlay() {
    for (const label of this.forwardIndexLabels) {
      label.destroy();
    }
    this.forwardIndexLabels = [];
    if (!this.showForwardIndex) return;
    for (const cell of this.track.cells) {
      const label = this.add.text(cell.pos.x + 8, cell.pos.y + 6, String(cell.forwardIndex), {
        fontFamily: UI_FONT,
        resolution: textResolution(),
        fontSize: '10px',
        color: PALETTE.wall
      });
      label.setDepth(20);
      this.forwardIndexLabels.push(label);
    }
  }

  // The car setup menu (grid and pit stop) is DOM (#159), over the HUD and scrolling on a short screen.
  private createSetupPanel() {
    this.setupPanel = new SetupPanel(document.body);
    const dispose = () => this.setupPanel.destroy();
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, dispose);
    this.events.once(Phaser.Scenes.Events.DESTROY, dispose);
  }

  /** A modal that takes the board's input is open: the setup menu. */
  private modalActive(): boolean {
    return this.setupPanel?.isActive() === true;
  }

  // Before a car's first turn: compound and wing, once and free (the car keeps the turn).
  private openGridSetup() {
    if (!this.session.canSetup() || this.modalActive()) return;
    this.openSetupPanel({
      title: 'Grid setup',
      onConfirm: (setup) => {
        this.setupPanel.close();
        if (this.session.planSetup(setup)) this.emitHud();
        else this.applyLocalAction({ type: 'setup', setup });
      },
      onCancel: () => this.setupPanel.close()
    });
  }

  private openSetupPanel(
    options: Pick<SetupPanelOptions, 'title' | 'note' | 'onConfirm' | 'onCancel'>
  ) {
    this.menuTurn = this.serverTurn;
    this.menuOffTurn = this.session.setupCar().carId !== this.activeCar.carId;
    this.setupPanel.open({
      ...options,
      setup: this.session.setupCar().setup,
      stints: (setup) => this.session.pitStints(setup),
      pace: (setup) => this.session.paceOf(setup),
      fuelNote: (setup) => this.session.fuelNote(setup),
      suggest: () => this.session.suggestedSetup()
    });
  }

  private updateExternalToggleLabel() {
    const button = document.getElementById('toggleCarsMovesBtn') as HTMLButtonElement | null;
    if (!button) return;
    button.textContent = this.showCarsAndMoves ? 'Cars+moves: ON' : 'Cars+moves: OFF';
  }

  private applyCarsAndMovesVisibility() {
    for (const trail of this.trails.values()) trail.setVisible(this.showCarsAndMoves);
    this.drawFollowedCar();
    applyCarsMovesVisibility({
      showCarsAndMoves: this.showCarsAndMoves,
      activeHaloTween: this.activeHaloTween,
      setActiveHaloTween: (tween) => {
        this.activeHaloTween = tween;
      },
      clearTargets: () => this.targetMarkers.clear(),
      carTokens: this.carTokens,
      activeHalos: this.activeHalos,
      setDraggable: (token, isDraggable) => this.input.setDraggable(token, isDraggable),
      updateActiveCarVisuals: () => this.updateActiveCarVisuals(),
      drawTargets: () => this.drawTargets()
    });
  }

  // a tick later: this runs while the scene is still being made, before the panel has been laid out
  private queueGridSetupOffer() {
    this.time.delayedCall(0, () => this.offerGridSetup());
  }

  // The setup is a real decision (compound, fuel), so the panel opens by itself on the player's first turn,
  // once per car, prefilled; Cancel keeps the dealt setup and the Setup button stays.
  private offerGridSetup() {
    if (!this.setupPanel || !this.gridSetupPending() || this.modalActive()) return;
    this.offeredSetup.add(this.session.setupCar().carId);
    this.openGridSetup();
  }

  private gridSetupPending(): boolean {
    return this.session.canSetup() && !this.offeredSetup.has(this.session.setupCar().carId);
  }

  // From the race menu. The toast says it: on a phone the race feed is in the closed drawer.
  private async copyDebug(snapshot: object, what: string) {
    const copied = await this.copyText(JSON.stringify(snapshot, null, 2), `Copied ${what}.`);
    window.dispatchEvent(
      new CustomEvent('srp:toast', {
        detail: { text: copied ? `Copied ${what}` : 'Copy failed: see the console', kind: 'info' }
      })
    );
  }

  private async copyCellId(cellId: string) {
    try {
      await navigator.clipboard.writeText(cellId);
      this.addLog(`Copied cell id: ${cellId}`);
    } catch {
      this.addLog(`Clipboard failed for cell id: ${cellId}`);
      console.log('Cell id:', cellId);
    }
  }

  private skipTurn() {
    if (this.raceFinished) return;
    if (!this.canLocalControlActiveCar()) {
      this.addLog('Not your turn/car.');
      return;
    }
    if (!this.session.canSkip()) return;
    this.applyLocalAction({ type: 'skip' });
  }

  private openPitModal(cell: TrackCell, origin: { x: number; y: number }) {
    this.pendingPit = { carId: this.activeCar.carId, cell, origin };
    const token = this.getActiveToken();
    if (token) token.disableInteractive();
    this.openSetupPanel({
      title: 'Pit stop',
      note: `Your pit box: ${cell.box ?? cell.id}. Setup will be applied. Fresh tires; fuel topped up to the load. Pit penalty: lose 1 turn.`,
      onConfirm: (setup) => {
        if (!this.pendingPit) return;
        const targetCellId = this.pendingPit.cell.id;
        this.closePitModal(false); // the car stays where it was dropped and moves on from there
        this.applyLocalAction({ type: 'pit', targetCellId, setup });
      },
      onCancel: () => {
        if (!this.pendingPit) return;
        this.closePitModal(true);
        this.recomputeTargets();
        this.drawTargets();
      }
    });
  }

  /** `putBack`: the stop is not taken, so its car goes back where it was picked from. */
  private closePitModal(putBack: boolean) {
    const pit = this.pendingPit;
    if (!pit) return;
    this.pendingPit = null;
    this.setupPanel.close();
    const token = this.carTokens.get(pit.carId);
    if (putBack) token?.setPosition(pit.origin.x, pit.origin.y);
    token?.setInteractive({ useHandCursor: true });
  }

  // Online, the turn can end (timer, host skip) or the race finish under the open menu: what it offers is gone.
  private dropStaleMenu(lobby: PublicLobby) {
    if (!this.modalActive()) return;
    const finished = lobby.status === 'FINISHED' || this.session.finished;
    if (!finished && this.serverTurn === this.menuTurn) return;
    // a grid setup opened before the player's first turn stays until that turn is played
    if (!finished && this.menuOffTurn && this.session.setupStillOpen()) return;
    const what = this.pendingPit ? 'pit menu' : 'setup menu';
    // the refresh that follows moves a pit stop's car to where the server says
    if (this.pendingPit) this.closePitModal(true);
    else this.setupPanel.close();
    if (finished) return;
    window.dispatchEvent(
      new CustomEvent('srp:toast', {
        detail: { text: `Turn over: ${what} closed`, kind: 'info' }
      })
    );
  }

  private emitLocalTurnAction(action: BackendTurnAction) {
    window.dispatchEvent(
      new CustomEvent<BackendTurnAction>('srp:local-turn-action', { detail: action })
    );
  }

  private getActiveToken(): Phaser.GameObjects.Container | null {
    return this.carTokens.get(this.activeCar.carId) ?? null;
  }

  private trackSize(): { w: number; h: number } {
    const xs = this.track.cells.map((c) => c.pos.x);
    const ys = this.track.cells.map((c) => c.pos.y);
    const w = Math.ceil(Math.max(...xs) + 100);
    const h = Math.ceil(Math.max(...ys) + 100);
    return { w, h };
  }

  private bakeScaleOfTrack(): number {
    // A bigger track at 3x would pass a texture limit (iOS's 16M px, WebGL's size per side): less sharp, not blank.
    const renderer = this.game.renderer;
    return trackBakeScale({
      ...this.trackSize(),
      renderScale: renderScale(),
      zoom: this.fit?.zoom ?? 0,
      maxTextureSize:
        renderer instanceof Phaser.Renderer.WebGL.WebGLRenderer
          ? renderer.getMaxTextureSize()
          : undefined
    });
  }

  private drawTrack() {
    const { w, h } = this.trackSize();
    const k = this.bakeScaleOfTrack();
    this.trackBakedAt = k;
    this.targetMarkers.sharpen(k);
    drawTrackGraphics({
      graphics: this.gTrack,
      track: this.track,
      cellMap: this.cellMap,
      boxes: this.labelPitBoxes(),
      corners: this.session.race.options?.includes('corners')
        ? this.session.ctx.trackIndex.corners
        : [],
      showForwardIndex: this.showForwardIndex,
      renderForwardIndexOverlay: () => this.renderForwardIndexOverlay(),
      scale: k
    });
    // Bake into a texture: a Graphics object is re-tessellated every frame, the static track is not worth that.
    // At `k` texture pixels per unit and shown at 1 / k, so `?hidpi` and a track bigger than its size are sharp.
    const key = 'track-baked';
    this.trackImage?.destroy();
    if (this.textures.exists(key)) this.textures.remove(key);
    this.gTrack.generateTexture(key, Math.ceil(w * k), Math.ceil(h * k));
    this.gTrack.clear();
    this.paintTireMarks(this.tireMarks);
    this.trackImage = this.add
      .image(0, 0, key)
      .setOrigin(0, 0)
      .setDepth(-5)
      .setScale(1 / k);
  }

  // Into the baked track picture: one upload per move that marks, nothing per frame.
  private paintTireMarks(marks: readonly PaintedMark[]) {
    if (marks.length === 0) return;
    const texture = this.textures.get('track-baked') as Phaser.Textures.CanvasTexture;
    const ctx = texture.getContext();
    ctx.save();
    ctx.setTransform(this.trackBakedAt, 0, 0, this.trackBakedAt, 0, 0);
    for (const mark of marks) paintTireMark(ctx, mark);
    ctx.restore();
    texture.refresh();
  }

  private clearTireMarks() {
    if (this.tireMarks.length === 0) return;
    this.tireMarks = [];
    this.drawTrack();
  }

  private pitBoxOwners(): string {
    return `${this.cars.length}|${this.session.localCar()?.carId}`;
  }

  /** The pit boxes to bake into the track picture (#332), with the number of each in it, as it is on its car. */
  private labelPitBoxes(): PitBoxView[] {
    this.pitBoxesDrawn = this.pitBoxOwners();
    for (const label of this.pitBoxLabels) label.destroy();
    const mine = this.session.localCar()?.carId ?? null;
    const boxes = pitBoxViews(this.track, this.cars.length, mine);
    this.pitBoxLabels = boxes.map((box) =>
      this.add
        .image(box.label.x, box.label.y, numberTexture(this, box.carId))
        .setScale(1 / bakeFactor())
        .setAlpha(box.used ? 1 : 0.35)
        .setDepth(1)
    );
    return boxes;
  }

  private findNearestCell(x: number, y: number, maxDist: number): TrackCell | null {
    let best: TrackCell | null = null;
    let bestD2 = maxDist * maxDist;

    for (const c of this.track.cells) {
      const dx = c.pos.x - x;
      const dy = c.pos.y - y;
      const d2 = dx * dx + dy * dy;
      if (d2 < bestD2) {
        bestD2 = d2;
        best = c;
      }
    }
    return best;
  }

  // Page coordinates of a cell, for the e2e hook and the DOM tooltip.
  private cellScreenPos(cellId: string): { x: number; y: number } | null {
    const cell = this.cellMap.get(cellId);
    return cell ? this.worldToScreen(cell.pos.x, cell.pos.y) : null;
  }

  private worldToScreen(wx: number, wy: number): { x: number; y: number } {
    const cam = this.cameras.main;
    const rect = this.game.canvas.getBoundingClientRect();
    const sx = rect.width / this.scale.width;
    const sy = rect.height / this.scale.height;
    return {
      x: rect.left + (wx - cam.worldView.x) * cam.zoom * sx,
      y: rect.top + (wy - cam.worldView.y) * cam.zoom * sy
    };
  }

  private setHoverCell(cell: TrackCell | null) {
    if (cell?.id === this.hoverCell?.id) return;
    this.hoverCell = cell;
    this.drawPreview();
    this.emitHud();
  }

  // One plain snapshot for the DOM HUD (src/ui/hud.ts); sent after every change it shows.
  private emitHud() {
    this.fitShown = this.zoomedIn();
    const snapshot = this.session.hudSnapshot({
      hoverCell: this.hoverCell,
      zoomedIn: this.fitShown,
      still: this.replaying || this.sandbox || this.instantMoves(),
      showCarsAndMoves: this.showCarsAndMoves,
      showForwardIndex: this.showForwardIndex,
      cellScreenPos: (cellId) => this.cellScreenPos(cellId)
    });
    if (!snapshot) return;
    if (this.pitBoxesDrawn !== this.pitBoxOwners()) this.drawTrack();
    window.dispatchEvent(new CustomEvent('srp:hud', { detail: snapshot }));
    this.refitForPanel();
    if (this.sandbox) {
      window.dispatchEvent(
        new CustomEvent('srp:sandbox', { detail: this.session.sandboxSnapshot() })
      );
    }
  }

  // ---- sandbox (`?sandbox`) ------------------------------------------------------------------------------------

  private sandboxEdit(carId: number, edit: CarEdit) {
    this.session.sandboxEdit(carId, edit);
    this.refreshAfterTurn();
  }

  // A drop on a free cell moves the car, on another car swaps them; away from any cell the car goes back.
  private sandboxDrop(carId: number, cell: TrackCell | null) {
    this.session.sandboxDrop(carId, cell?.id ?? null);
    this.refreshAfterTurn();
  }

  private sandboxSelect(carId: number) {
    if (this.session.sandboxSelect(carId)) this.refreshAfterTurn();
  }

  private setEditing(editing: boolean) {
    this.session.setEditing(editing);
    this.refreshAfterTurn();
  }

  // Puts a "Copy debug" snapshot in place (the caller redraws), and nothing celebrates it.
  private applyPosition(text: string) {
    this.session.loadPosition(text);
    this.session.resetFeel();
  }

  private loadStartPosition() {
    const position = this.registry.get(REG_POSITION) as string | null | undefined;
    if (this.sandbox && position) this.applyPosition(position);
  }

  private runSandboxCommand(command: SandboxCommand) {
    switch (command.type) {
      case 'edit':
        this.sandboxEdit(command.carId, command.edit);
        break;
      case 'select':
        this.sandboxSelect(command.carId);
        break;
      case 'mode':
        this.setEditing(command.editing);
        break;
      case 'copy-test':
        void this.copyText(
          positionAsTest(this.session.ctx, this.session.race),
          'Copied the position as a vitest case.'
        );
        break;
      case 'copy-link': {
        const { cars, activeCarId, trackId } = this.session.debugSnapshot();
        const { raceLaps } = this.session;
        const pos = encodeURIComponent(
          btoa(JSON.stringify({ trackId, raceLaps, activeCarId, cars }))
        );
        const url = `${window.location.origin}${import.meta.env.BASE_URL}?sandbox&seed=${this.session.race.seed}&pos=${pos}`;
        void this.copyText(url, 'Copied the sandbox link: it opens this position.');
        break;
      }
      case 'load':
        this.applyPosition(command.text);
        this.refreshAfterTurn();
        break;
      default:
        command satisfies never; // a new command that is not handled above fails to compile
    }
  }

  private async copyText(text: string, done: string): Promise<boolean> {
    try {
      await navigator.clipboard.writeText(text);
      this.addLog(done);
      return true;
    } catch {
      this.addLog('Clipboard failed. Check the console.');
      console.log(text);
      return false;
    }
  }
}
