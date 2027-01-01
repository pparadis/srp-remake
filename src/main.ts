import {
  RACE_OPTIONS,
  RACE_OPTION_TEXT,
  raceOptions,
  type RaceOption
} from './game/rules/race_options';
import './style.css';
import {
  formatCountdown,
  mountHud,
  renderFps,
  renderHud,
  renderMute,
  renderResults,
  showToast,
  type HudSnapshot,
  type ToastKind
} from './ui/hud';
import { flashPlate } from './ui/tower';
import { showFlag } from './ui/podium';
import { must } from './game/must';
import { fpsText, startFpsMeter } from './ui/fps_meter';
import { currentlyMuted, initSound, setMuted } from './ui/sound';
import { mountSandboxPanel } from './ui/sandbox_panel';
import { randomPlayerName } from './game/player_name';
import { createChat, isChatMessage } from './ui/chat';
import { hasDrawer } from './ui/layout';
import { isTypingTarget } from './ui/typing';
import { MAX_CARS, MAX_LOGGED_ACTIONS, MAX_RACE_LAPS } from './game/race/limits';
import type { RaceLog } from './game/race/race_log';
import { mountReplayBar } from './ui/replay_bar';
import { loadRemoteRace } from './ui/remote_race';
import { mountRecapPage } from './ui/recap_page';
import { mountHistoryPage } from './ui/history_page';
import { mountSeasonPage } from './ui/season_page';
import { renderSeasonCard, seasonResultLine, seasonStatus } from './ui/season_card';
import {
  forfeitUnfinished,
  isSeasonFinished,
  newSeason,
  nextRaceIndex,
  recordResult,
  SEASON_CALENDAR,
  seasonCars,
  startSeasonRace,
  type Season
} from './game/season';
import {
  clearSeason,
  loadOnlineSeason,
  loadSeason,
  rememberOnlineSeason,
  saveSeason
} from './ui/season_store';
import type { SeasonCars } from './game/race/race_session';
import { importFresh } from './ui/lazy';
import { showLapsHint } from './ui/laps_hint';
import { listSavedRaces, loadSavedRace, saveRace, type SavedRace } from './ui/recap_store';
import { mountHomeTrack } from './ui/home_track';
import { showTrackPicture } from './ui/track_picture';
import { mountVersion, renderVersion, type ServerVersion } from './ui/version';
import { showUncaughtErrors, startRenderProbe } from './ui/diagnostics';
import { NO_WEBGL_MESSAGE, webglSupported } from './ui/webgl_support';
import { MAX_SEED, normalizeSeed } from './game/systems/bot_style';
import { DEFAULT_TRACK_ID, TRACK_CHOICES, isTrackId, trackLaps } from './game/track_ids';
import {
  BackendApiClient,
  BackendApiError,
  ServerUnreachableError,
  resolveBackendBaseUrl,
  resolveBackendWsBaseUrl,
  type PublicLobby,
  type AppliedTurnSummary,
  type BackendTurnAction,
  type BotLevel,
  type TurnSource,
  type TurnTimerSec
} from './net/backend_api';
import {
  currentRoute,
  navigate,
  parseRoute,
  routePath,
  screenOf,
  startRouter,
  type Route,
  type Screen
} from './ui/router';

function el<T extends HTMLElement>(id: string): T {
  return must(document.getElementById(id), `element #${id}`) as T;
}

const app = el('app');
showUncaughtErrors(el('crashReport'));
const statusLine = el('statusLine');
const homeNotice = el('homeNotice');
const homeStart = must(homeNotice.parentElement, 'the top of the home page');
const homeName = el<HTMLInputElement>('homeName');
const homeJoinCode = el<HTMLInputElement>('homeJoinCode');
const homeButtons = ['homeQuickBtn', 'homeCreateBtn', 'homeJoinBtn'].map((id) =>
  el<HTMLButtonElement>(id)
);
const lobbyCard = el('lobbyCard');
const lobbyTitle = el('lobbyTitle');
const lobbyNote = el('lobbyNote');
const lobbyPlayersBlock = el('lobbyPlayersBlock');
const lobbyPlayers = el('lobbyPlayers');
const lobbyName = el<HTMLInputElement>('lobbyName');
const lobbyNameField = el('lobbyNameField');
const lobbyNameHint = el('lobbyNameHint');
const lobbyChatBlock = el('lobbyChatBlock');
const lobbyChatSlot = el('lobbyChatSlot');
const lobbyHumans = el<HTMLSelectElement>('lobbyHumans');
const lobbyHumansField = el('lobbyHumansField');
const lobbyBots = el<HTMLSelectElement>('lobbyBots');
const lobbyLaps = el<HTMLInputElement>('lobbyLaps');
const lobbyLapsHint = el('lobbyLapsHint');
const lobbyTrack = el<HTMLSelectElement>('lobbyTrack');
const lobbyTrackPicture = el('lobbyTrackPicture');
lobbyTrack.replaceChildren(
  ...TRACK_CHOICES.map((track) => new Option(track.name, track.id, track.id === DEFAULT_TRACK_ID))
);
const lobbyBotLevel = el<HTMLSelectElement>('lobbyBotLevel');
const lobbyBotLevelField = el('lobbyBotLevelField');
const lobbyShareField = el('lobbyShareField');
const lobbyShare = el<HTMLInputElement>('lobbyShare');
const lobbySeasonField = el('lobbySeasonField');
const lobbySeasonToggle = el<HTMLInputElement>('lobbySeason');
const lobbySeasonBlock = el('lobbySeasonBlock');
const lobbySeasonStatus = el('lobbySeasonStatus');
const homeOnlineSeason = el('homeOnlineSeason');
const homeCreateBtn = el('homeCreateBtn');
const homeJoinRow = must(el('homeJoinBtn').parentElement, 'the lobby code row');
const lobbyTurnTimer = el<HTMLSelectElement>('lobbyTurnTimer');
const lobbyTurnTimerField = el('lobbyTurnTimerField');
const connectionBanner = el('connectionBanner');
const lobbyInviteBlock = el('lobbyInviteBlock');
const lobbyInviteLink = el<HTMLInputElement>('lobbyInviteLink');
const lobbyCopyBtn = el<HTMLButtonElement>('lobbyCopyBtn');
const lobbyStartBtn = el<HTMLButtonElement>('lobbyStartBtn');
const lobbyPlayAgainBtn = el<HTMLButtonElement>('lobbyPlayAgainBtn');
const resultsPlayAgainBtn = el<HTMLButtonElement>('resultsPlayAgainBtn');
const resultsWait = el('resultsWait');
const lobbyLeaveBtn = el<HTMLButtonElement>('lobbyLeaveBtn');
const results = el('results');
const resultsWinner = el('resultsWinner');
const resultsRecapBtn = el<HTMLButtonElement>('resultsRecapBtn');
const resultsShared = el('resultsShared');
const homeRaces = el('homeRaces');
const homeRaceList = el('homeRaceList');
const homeSeason = el('homeSeason');
const lobbySeasonBtn = el<HTMLButtonElement>('lobbySeasonBtn');
const lobbySeasonHint = el('lobbySeasonHint');
const resultsSeason = el('resultsSeason');
const resultsSeasonLine = el('resultsSeasonLine');
const hud = el('hud');
mountHud(hud);
function hudPart<T extends HTMLElement>(selector: string): T {
  return must(hud.querySelector<T>(selector), `HUD part ${selector}`);
}
const hudChat = hudPart<HTMLDetailsElement>('[data-testid="hud-chat"]');
const hudChatBody = hudPart('[data-testid="hud-chat-body"]');
const hudChatUnread = hudPart('[data-testid="hud-chat-unread"]');
const hudDrawerDot = hudPart('[data-testid="hud-drawer-dot"]');
const hudDrawerToggle = hudPart('[data-testid="hud-drawer-toggle"]');
// `?sandbox` (solo only): a dev tool to place cars by hand; `?pos=<base64 of a Copy debug snapshot>` opens one.
const sandbox = new URLSearchParams(window.location.search).has('sandbox');
// Sharp canvas on a high-density screen (src/game/hidpi.ts), on by default; `?hidpi=0` turns it off and a bare `?hidpi`
// adds a probe line. Read once, the router drops the query.
const hidpiParam = new URLSearchParams(window.location.search).get('hidpi');
const hidpi = hidpiParam !== '0';
const hidpiProbe = hidpiParam !== null && hidpiParam !== '0';
// `?anim`: glide the cars in a test build too (the e2e build moves them at once; one spec turns this on)
const animate = new URLSearchParams(window.location.search).has('anim');
// `?fps` starts the frame-rate readout on; the P key (or the touch button) toggles it during a race (issue #79)
let fpsOn = new URLSearchParams(window.location.search).has('fps');
let stopFps: (() => void) | null = null;
if (sandbox) mountSandboxPanel(hudPart('.hud-right'));
renderMute(hud, currentlyMuted());
initSound();

// Starts or stops the readout for the current game; with no game yet it only remembers the choice
// (ensureGameStarted applies it).
function applyFps() {
  stopFps?.();
  stopFps = null;
  renderFps(hud, fpsOn, 'fps \u2026');
  if (fpsOn && game) {
    stopFps = startFpsMeter((stats) => renderFps(hud, true, fpsText(stats)), game);
  }
}

function toggleFps() {
  fpsOn = !fpsOn;
  applyFps();
}

function toggleMute() {
  setMuted(!currentlyMuted());
  renderMute(hud, currentlyMuted());
}
hudPart('[data-testid="hud-mute"]').addEventListener('click', toggleMute);
hudPart('[data-testid="hud-fps-toggle"]').addEventListener('click', toggleFps);
renderFps(hud, fpsOn, 'fps \u2026'); // `?fps`: the meter itself starts with the game (ensureGameStarted)
const hudTimer = hudPart('[data-testid="hud-timer"]');
// the setup menu covers that timer and shows a copy. A live list: the scene makes the menu later, and the interval
// below needs no `document` for it (it can outlive a test's page).
const timerCopies = document.getElementsByClassName('turn-timer-copy');
const hudForceSkip = hudPart<HTMLButtonElement>('[data-testid="hud-force-skip"]');

// `?seed=N` reproduces a solo race (bot personalities and grid); otherwise each race gets a fresh
// one. The seed is made here, at the boundary: the engine never rolls dice.
const seedParam = new URLSearchParams(window.location.search).get('seed');
const urlSeed = seedParam === null ? null : normalizeSeed(seedParam); // 0 is a valid, pinned seed
function freshSeed(): number {
  return (must(crypto.getRandomValues(new Uint32Array(1))[0], 'random number') % MAX_SEED) + 1;
}

function startPosition(): string | undefined {
  const raw = new URLSearchParams(window.location.search).get('pos');
  try {
    return sandbox && raw ? atob(raw) : undefined;
  } catch {
    return undefined; // not base64: start without a position
  }
}
const sandboxPosition = startPosition();
let positionReady = false; // a readable `pos`: the page opens in the race, not on the home screen

let game: ReturnType<typeof import('./game').startGame> | null = null;
let onlineRaceBegins = false;
let gameStarting = false;
let stopRenderProbe: (() => void) | null = null;
let backendBusy = false;
let mode: 'solo' | 'online' = 'solo';
let soloRaceRequested = false;
let raceOver = false;
const soloSettings: {
  trackId: string;
  botCars: number;
  raceLaps: number;
  botLevel: BotLevel;
  options: RaceOption[] | undefined;
  seed: number;
} = {
  trackId: DEFAULT_TRACK_ID,
  seed: 0,
  botCars: 3,
  raceLaps: 5,
  botLevel: 'normal',
  options: undefined
};
// The championship (#273), kept in localStorage. No solo race is running when the page loads (none is resumed), so a
// race that was started and not finished is over: it is scored as a forfeit. Kept with the next change, not here: opening
// a second page must not decide a race that still runs in the first.
let season: Season | null = null;
try {
  season = loadSeason();
  if (season) season = forfeitUnfinished(season);
} catch {
  // storage unavailable: no championship
}
// The race of the season being played (index into its calendar); null for a quick race, and once it has finished.
let seasonRaceIndex: number | null = null;

function setSeason(next: Season | null) {
  season = next;
  if (next) saveSeason(next);
  else clearSeason();
}

try {
  // a position decides the race it needs: how many cars, the track and the laps
  const position = JSON.parse(sandboxPosition ?? 'null') as {
    cars?: unknown[];
    trackId?: string;
    raceLaps?: number;
  } | null;
  const cars = position?.cars?.length ?? 0;
  if (cars >= 1 && cars <= MAX_CARS) {
    soloSettings.botCars = cars - 1;
    positionReady = true;
  }
  if (position?.trackId && isTrackId(position.trackId)) soloSettings.trackId = position.trackId;
  const laps = Math.trunc(Number(position?.raceLaps));
  if (laps >= 1 && laps <= MAX_RACE_LAPS) soloSettings.raceLaps = laps;
} catch {
  // unreadable position: the scene will say so
}
const backendApiBaseUrl = resolveBackendBaseUrl();
const backendWsBaseUrl = resolveBackendWsBaseUrl(backendApiBaseUrl);
const backendClient = new BackendApiClient(backendApiBaseUrl);

interface BackendSession {
  lobbyId: string;
  playerId: string;
  playerToken: string;
  revision: number;
  isHost: boolean;
}

interface BackendLobbyStateEventDetail {
  lobby: PublicLobby;
  source: string;
  localPlayerId: string;
}

interface BackendTurnAppliedEventDetail {
  lobbyId: string;
  playerId: string;
  revision: number;
  applied: AppliedTurnSummary;
  source?: TurnSource;
}

let backendSession: BackendSession | null = null;
let lastLobby: PublicLobby | null = null;
let backendSocket: WebSocket | null = null;
let backendReconnectTimer: number | null = null;
let backendShouldReconnect = false;
let backendReconnectAttempt = 0;
let joining = false;
let reconnecting = false;
let wakingServer = false;
// When the active human seat gets auto-played (local clock = receipt time + the server's remaining time).
let turnDeadlineAt: number | null = null;
const WAKE_NOTICE_DELAY_MS = 3000;

/** `routine`: nothing to tell the player (connected, a new lobby revision). It clears the line instead of filling it. */
function setStatus(text: string, routine = false) {
  statusLine.textContent = text;
  statusLine.hidden = routine;
}

/** Says it right after `near`, the part of the page the player used, else at the top; in view either way. */
function showNotice(text: string | null, near?: Element) {
  if (near) near.after(homeNotice);
  else homeStart.prepend(homeNotice);
  homeNotice.textContent = text ?? '';
  homeNotice.hidden = text === null;
  if (text !== null) homeNotice.scrollIntoView?.({ block: 'nearest' }); // jsdom has none
}

function renderConnectionBanner() {
  const hostAway =
    mode === 'online' &&
    backendSession !== null &&
    !backendSession.isHost &&
    lastLobby !== null &&
    lastLobby.status !== 'FINISHED' &&
    lastLobby.players.some((player) => player.isHost && !player.connected);
  const text = wakingServer
    ? 'Waking the server, this can take up to a minute...'
    : reconnecting
      ? 'Reconnecting...'
      : hostAway
        ? 'Host disconnected: waiting for them to come back...'
        : null;
  connectionBanner.hidden = text === null;
  connectionBanner.textContent = text ?? '';
}

// Shows the cold-start notice if `request` is still pending after a few seconds.
async function withWakeNotice<T>(request: Promise<T>): Promise<T> {
  const timer = window.setTimeout(() => {
    wakingServer = true;
    renderConnectionBanner();
  }, WAKE_NOTICE_DELAY_MS);
  try {
    return await request;
  } finally {
    window.clearTimeout(timer);
    wakingServer = false;
    renderConnectionBanner();
  }
}

function renderTurnTimer() {
  const race = lastLobby?.raceState;
  const live =
    mode === 'online' &&
    backendSession !== null &&
    lastLobby?.status === 'IN_RACE' &&
    race !== undefined &&
    !raceOver &&
    document.body.dataset.screen === 'race';
  const remainingMs = turnDeadlineAt === null ? null : turnDeadlineAt - Date.now();
  const shown = () => `${hudTimer.hidden} ${hudForceSkip.hidden}`;
  const before = shown();
  for (const timer of [hudTimer, ...(timerCopies as HTMLCollectionOf<HTMLElement>)]) {
    timer.hidden = !(live && remainingMs !== null);
    if (live && remainingMs !== null) {
      timer.textContent = `Auto-play in ${formatCountdown(remainingMs)}`;
      timer.classList.toggle('is-warn', remainingMs < 10_000);
    }
  }
  const activeCar = race?.cars.find((car) => car.seatIndex === race.activeSeatIndex);
  const stuckHuman = activeCar?.playerId != null && activeCar.playerId !== backendSession?.playerId;
  hudForceSkip.hidden = !(live && backendSession?.isHost && stuckHuman);
  // the panel in the infield has a line more or less: the race scene looks whether it still fits
  if (shown() !== before) window.dispatchEvent(new Event('srp:hud-resized'));
}

// sessionStorage is per tab: a reload rejoins with the same player token, a second tab is a new player.
function sessionKey(lobbyId: string): string {
  return `srp:session:${lobbyId}`;
}

function storeSession(session: BackendSession) {
  try {
    window.sessionStorage.setItem(sessionKey(session.lobbyId), JSON.stringify(session));
  } catch {
    // storage unavailable: reload simply won't rejoin
  }
}

function loadStoredToken(lobbyId: string): string | undefined {
  try {
    const raw = window.sessionStorage.getItem(sessionKey(lobbyId));
    const parsed = raw ? (JSON.parse(raw) as { playerToken?: unknown }) : null;
    return typeof parsed?.playerToken === 'string' ? parsed.playerToken : undefined;
  } catch {
    return undefined;
  }
}

function clearStoredSession(lobbyId: string) {
  try {
    window.sessionStorage.removeItem(sessionKey(lobbyId));
  } catch {
    // ignore
  }
}

function buildLobbyInviteUrl(lobbyId: string): string {
  return `${window.location.origin}${routePath({ name: 'lobby', id: lobbyId })}`;
}

function logMultiplayerClient(event: string, context: Record<string, unknown> = {}) {
  const payload = {
    event,
    ts: Date.now(),
    lobbyId: backendSession?.lobbyId ?? null,
    playerId: backendSession?.playerId ?? null,
    revision: backendSession?.revision ?? null,
    ...context
  };
  console.info('[multiplayer]', payload);
}

function makeCommandId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `cmd-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function toErrorText(error: unknown): string {
  if (error instanceof BackendApiError) {
    if (error.status === 429) return 'Too many requests, try again in a few seconds';
    const payload = error.payload as { error?: string };
    const reason = typeof payload?.error === 'string' ? payload.error : 'request_failed';
    return `HTTP ${error.status}: ${reason}`;
  }
  if (error instanceof Error) {
    return error.message;
  }
  return 'unknown_error';
}

/** `what` failed, and why. A server out of reach says it all by itself (#356). */
function failureText(what: string, error: unknown, end = ''): string {
  if (error instanceof ServerUnreachableError) return error.message;
  return `${what} (${toErrorText(error)})${end}`;
}

// ---- chat (online only) ---------------------------------------------------------------------
// One panel element: the lobby card holds it on the lobby screen, the collapsible HUD panel during the race.

async function sendChatText(text: string) {
  if (!backendSession) throw new Error('Not connected to a lobby');
  try {
    const { message } = await backendClient.sendChat(
      backendSession.lobbyId,
      backendSession.playerToken,
      text
    );
    // the broadcast brings it too; the panel drops the duplicate
    chat.add(message);
  } catch (error) {
    throw new Error(toErrorText(error), { cause: error });
  }
}

const chat = createChat({ send: sendChatText });
let chatUnread = 0;

// The panel is "seen" on the lobby screen; in a race only while its HUD panel is open (and the drawer, where it is in one).
function renderChatBadges() {
  const drawerOpen = hud.classList.contains('is-drawer-open');
  const inDrawer = hasDrawer();
  const onRace = document.body.dataset.screen === 'race';
  chat.setSeen(!onRace || (hudChat.open && (!inDrawer || drawerOpen)));
  hudChatUnread.hidden = chatUnread === 0;
  hudChatUnread.textContent = ` (${chatUnread})`;
  // elsewhere the chat is on the screen, with its own count
  hudDrawerDot.hidden = chatUnread === 0 || !inDrawer || drawerOpen;
}

chat.onUnread((count) => {
  chatUnread = count;
  renderChatBadges();
});
hudChat.addEventListener('toggle', renderChatBadges);
hudDrawerToggle.addEventListener('click', renderChatBadges);
window.addEventListener('resize', renderChatBadges); // a tablet that is turned

function placeChat() {
  const online = mode === 'online' && backendSession !== null;
  const screen = document.body.dataset.screen;
  lobbyChatBlock.hidden = !(online && screen === 'lobby');
  hudChat.hidden = !(online && screen === 'race');
  if (online) (screen === 'race' ? hudChatBody : lobbyChatSlot).append(chat.element);
  renderChatBadges();
}

// The name a player who has not picked one races as, like Docker's container names ("steady_hairpin"). Stable for the page
// load: it is also what an emptied name field falls back to.
const defaultName = randomPlayerName();

function getPlayerName(): string {
  const raw = homeName.value.trim();
  return raw.length > 0 ? raw : defaultName;
}

interface RaceComposition {
  trackId: string;
  totalCars: number;
  humanCars: number;
  botCars: number;
  raceLaps: number;
  botLevel: BotLevel;
  seed: number;
  options?: RaceOption[] | undefined;
  season?: SeasonCars;
  sandbox?: boolean;
  position?: string;
}

// What the game scene is built from: the lobby's settings online, the lobby card offline.
function getComposition(): RaceComposition {
  const replaying = replayBar.current();
  if (replaying) return replaying.composition;
  if (mode === 'online' && lastLobby) {
    const { trackId, totalCars, humanCars, botCars, raceLaps, botLevel } = lastLobby.settings;
    return {
      trackId,
      totalCars,
      humanCars,
      botCars,
      raceLaps,
      botLevel,
      options: lastLobby.settings.options,
      seed: lastLobby.raceState?.seed ?? 0
    };
  }
  // A season race is built from the season, never from the race setup (#273)
  if (season && seasonRaceIndex !== null) {
    const race = must(season.races[seasonRaceIndex], 'race of the season');
    return {
      trackId: race.trackId,
      totalCars: season.drivers.length,
      humanCars: 1,
      botCars: season.drivers.length - 1,
      raceLaps: race.raceLaps,
      botLevel: season.botLevel,
      options: season.options,
      seed: race.seed,
      season: seasonCars(season, seasonRaceIndex)
    };
  }
  return {
    trackId: soloSettings.trackId,
    totalCars: 1 + soloSettings.botCars,
    humanCars: 1,
    botCars: soloSettings.botCars,
    raceLaps: soloSettings.raceLaps,
    botLevel: soloSettings.botLevel,
    options: soloSettings.options,
    seed: soloSettings.seed,
    ...(sandbox ? { sandbox, ...(sandboxPosition ? { position: sandboxPosition } : {}) } : {})
  };
}

// ---- screens -------------------------------------------------------------------------------

function destroyGame() {
  if (game) {
    // Phaser takes its canvas out of the page only on its next frame: do it now, so a race started right away (race
    // again) never has two canvases on the page
    game.canvas?.remove();
    game.destroy(true);
    game = null;
  }
  stopRenderProbe?.();
  stopRenderProbe = null;
  stopFps?.();
  stopFps = null;
  delete window.__srp;
}

function showScreen(screen: Screen) {
  const changed = document.body.dataset.screen !== screen;
  document.body.dataset.screen = screen;
  if (screen !== 'race') {
    // Leaving a season race before it finished forfeits it: a race is not played again (#273)
    if (season && seasonRaceIndex !== null && !raceOver) setSeason(forfeitUnfinished(season));
    seasonRaceIndex = null;
    destroyGame();
    results.hidden = true;
    raceOver = false;
    replayBar.stop();
  }
  // the race screen can leave the page (or the home screen) scrolled; a screen opens at its top. Only on a change:
  // every lobby update calls showScreen("lobby") again and must not throw the scroll back
  if (changed) {
    document.scrollingElement?.scrollTo?.(0, 0);
    document.getElementById(`screen-${screen}`)?.scrollTo?.(0, 0);
  }
  if (screen === 'home') renderHome();
  else if (screen === 'lobby') renderLobby();
  placeChat();
}

function renderHome() {
  for (const button of homeButtons) button.disabled = backendBusy;
  renderSeasonCard(homeSeason, season, {
    onNew: () => navigate({ name: 'solo' }),
    onNext: playNextSeasonRace,
    onStandings: () => navigate({ name: 'season' }),
    onAbandon: () => {
      if (!window.confirm('Abandon this championship? Its standings are lost.')) return;
      setSeason(null);
      renderHome();
    }
  });
  const onlineSeason = loadOnlineSeason();
  homeOnlineSeason.hidden = onlineSeason === null;
  el('homeOnlineSeasonLabel').textContent = onlineSeason?.label ?? '';
  el<HTMLButtonElement>('homeOnlineSeasonBtn').disabled = backendBusy;
  const races = listSavedRaces();
  homeRaces.hidden = races.length === 0;
  homeRaceList.replaceChildren(
    ...races.map((race) => {
      const item = document.createElement('li');
      const open = document.createElement('button');
      open.type = 'button';
      open.dataset.testid = 'home-race';
      open.textContent = race.label;
      open.addEventListener('click', () => navigate({ name: 'recap', id: race.id }));
      item.append(open);
      return item;
    })
  );
}

// ---- championship (#273) -------------------------------------------------------------------

const seasonPage = mountSeasonPage(el('seasonPage'), {
  onBack: () =>
    navigate(
      mode === 'online' && backendSession
        ? { name: 'lobby', id: backendSession.lobbyId }
        : { name: 'home' }
    ),
  onOpenRecap: (id) => navigate({ name: 'recap', id }),
  hasRecap: (id) => loadSavedRace(id) !== null
});

// Starts the next race of the season like a quick race (`getComposition` gives it its own track, laps, seed and bots).
function playNextSeasonRace() {
  if (!season || backendBusy) return;
  const index = nextRaceIndex(season);
  if (index === null) return;
  // Before the race is marked started: a race that could not be drawn must not count as a forfeit
  if (!webglSupported()) {
    kickToHome(NO_WEBGL_MESSAGE);
    return;
  }
  setSeason(startSeasonRace(season, index));
  seasonRaceIndex = index;
  mode = 'solo';
  soloRaceRequested = true;
  // from the results screen the finished game is still up: the new race builds a fresh one
  destroyGame();
  results.hidden = true;
  raceOver = false;
  navigate({ name: 'soloRace' });
}

// The cars and the bot level are the race setup's.
function startNewSeason() {
  if (mode !== 'solo' || backendBusy || soloSettings.botCars < 1) return;
  if (!webglSupported()) {
    kickToHome(NO_WEBGL_MESSAGE);
    return;
  }
  const { botCars, botLevel, options } = soloSettings;
  setSeason(newSeason(freshSeed(), botCars, botLevel, undefined, undefined, undefined, options));
  playNextSeasonRace();
}

lobbySeasonBtn.addEventListener('click', startNewSeason);
el('homeOnlineSeasonBtn').addEventListener('click', () => void resumeOnlineSeason());
el('resultsNextRaceBtn').addEventListener('click', playNextSeasonRace);
el('lobbyStandingsBtn').addEventListener('click', () => navigate({ name: 'season' }));
lobbySeasonToggle.addEventListener('change', () => void changeSettings());

// One switch per race option (#267), in the race setup and the lobby.
const optionSwitches = RACE_OPTIONS.map((name) => {
  const label = document.createElement('label');
  label.className = 'field check';
  const line = document.createElement('span');
  const input = document.createElement('input');
  input.type = 'checkbox';
  input.dataset.testid = `lobby-option-${name}`;
  line.append(input, ` ${RACE_OPTION_TEXT[name].label}`);
  const hint = document.createElement('small');
  label.append(line, hint);
  el('lobbyOptions').append(label);
  input.addEventListener('change', () => void changeSettings());
  return { name, input, hint };
});
el('resultsStandingsBtn').addEventListener('click', () => navigate({ name: 'season' }));

// ---- recap (#169) --------------------------------------------------------------------------

const recapPage = mountRecapPage(
  el('recapPage'),
  () => {
    if (openRecapRemote) {
      navigate({ name: 'history' });
      return;
    }
    navigate(backendSession ? { name: 'lobby', id: backendSession.lobbyId } : { name: 'home' });
  },
  (state) => {
    if (!openRecapId) return;
    replayStart = state;
    navigate({ name: 'recapBoard', id: openRecapId, ...(openRecapRemote ? { remote: true } : {}) });
  }
);
// The saved race the recap page shows, and the state a board replay opens at (0 = the grid).
let openRecapId: string | null = null;
let openRecapRemote = false;
let replayStart = 0;
// The saved race the results screen offers a recap of (none: online, sandbox, or nothing could be kept).
let lastSavedRaceId: string | null = null;

interface FinishedRaceRecap {
  log: RaceLog;
  names: Record<number, string>;
}

function saveFinishedRace(
  recap: FinishedRaceRecap & { trackId: string },
  winnerCarId: number | null,
  kind: string,
  myCarId: number | null
): boolean {
  const winner = winnerCarId === null ? undefined : recap.names[winnerCarId];
  const laps = recap.log.raceLaps;
  const who =
    winnerCarId !== null && winnerCarId === myCarId ? 'you won' : `${winner ?? 'nobody'} won`;
  const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  const kept = saveRace({
    id,
    finishedAt: Date.now(),
    trackId: recap.trackId,
    label: `${kind}, ${laps} ${laps === 1 ? 'lap' : 'laps'}, ${who}`,
    names: Object.fromEntries(Object.entries(recap.names).map(([id, name]) => [String(id), name])),
    log: recap.log
  });
  lastSavedRaceId = kept ? id : null;
  return kept;
}

// A finished solo race goes to the server's public history (#170), anonymous (the log holds no name). On by default, the
// player can untick the box in the race setup; only an explicit "0" is remembered as off. The server replays the
// log before keeping it. Never in the way: it runs after the results are up, and a failure only says so.
const SHARE_KEY = 'srp:share-solo';
let shareSolo = true;
try {
  shareSolo = window.localStorage.getItem(SHARE_KEY) !== '0';
} catch {
  // storage unavailable: the default stands
}

async function shareSoloRace(trackId: string, log: RaceLog) {
  if (log.actions.length > MAX_LOGGED_ACTIONS) {
    resultsShared.textContent = 'Too long to share in the public history.';
    if (!results.hidden) resultsShared.hidden = false;
    return;
  }
  try {
    const stored = await backendClient.uploadRace(trackId, log);
    resultsShared.textContent = stored.duplicate
      ? 'Already in the public history.'
      : 'Shared in the public history, anonymously.';
  } catch (error) {
    resultsShared.textContent =
      error instanceof BackendApiError && error.status === 426
        ? 'Not shared: the game was updated. Reload the page to share your next races.'
        : 'Could not share this race now.';
  }
  if (!results.hidden) resultsShared.hidden = false;
}

lobbyShare.addEventListener('change', () => {
  shareSolo = lobbyShare.checked;
  try {
    window.localStorage.setItem(SHARE_KEY, shareSolo ? '1' : '0');
  } catch {
    // ignore
  }
});

// An online race: the server holds the log (only once somebody has won), so the client asks for it as the race ends.
async function saveOnlineRace(winnerCarId: number | null) {
  const session = backendSession;
  if (!session) return;
  const myCarId =
    lastLobby?.raceState?.cars.find((car) => car.playerId === session.playerId)?.carId ?? null;
  try {
    const recap = await backendClient.readRecap(session.lobbyId, session.playerToken);
    const names: Record<number, string> = {};
    for (const [carId, name] of Object.entries(recap.names)) names[Number(carId)] = name;
    // the player may have left the results screen while it was on its way
    if (!saveFinishedRace({ ...recap, names }, winnerCarId, 'Online', myCarId)) return;
    if (!results.hidden) resultsRecapBtn.hidden = false;
  } catch {
    // no recap this time (the lobby went, the server restarted): the results screen simply has no button
  }
}

// ---- public history (#170) -----------------------------------------------------------------

const historyPage = mountHistoryPage(el('historyPage'), {
  onBack: () => navigate({ name: 'home' }),
  onOpen: (raceId) => navigate({ name: 'recap', id: raceId, remote: true }),
  onRetry: () => void openHistory()
});
el('homeHistoryBtn').addEventListener('click', () => navigate({ name: 'history' }));

async function openHistory() {
  historyPage.showLoading();
  try {
    historyPage.showRaces((await backendClient.listRaces(50)).races);
  } catch (error) {
    const down = error instanceof BackendApiError && error.status === 503;
    historyPage.showError(
      down
        ? 'The race history is not available right now.'
        : failureText('Could not load the history', error, '.')
    );
  }
}

// null: not there (a race of this browser that was dropped, or an id the server does not know); it has been said.
async function loadRace(id: string, remote: boolean): Promise<SavedRace | null> {
  if (!remote) {
    const saved = loadSavedRace(id);
    if (!saved) kickToHome('That race is no longer saved.');
    return saved;
  }
  try {
    return await loadRemoteRace(backendClient, id);
  } catch (error) {
    const missing = error instanceof BackendApiError && error.status === 404;
    kickToHome(
      missing
        ? 'That race is not in the history.'
        : failureText('Could not load the race', error, '.')
    );
    return null;
  }
}

async function openRecap(id: string, remote: boolean) {
  const saved = await loadRace(id, remote);
  if (!saved) return;
  try {
    const { buildRecap } = await importFresh(() => import('./ui/recap_load'));
    recapPage.show(await buildRecap(saved, import.meta.env.BASE_URL), saved.label);
    openRecapId = id;
    openRecapRemote = remote;
  } catch (error) {
    kickToHome(`Could not open the recap (${toErrorText(error)}).`);
  }
}

// ---- board replay (#169) -------------------------------------------------------------------
// A saved race on the real board: the race scene watches it like an online race it takes no part in, and each state of the
// race is sent to it as the lobby state the server would have sent.

// The bar, the stepping and the play timer are `src/ui/replay_bar.ts`; opening the game for the replay is here.
const replayBar = mountReplayBar<RaceComposition>(el('replayBar'), {
  sendState: (lobby) =>
    window.dispatchEvent(
      new CustomEvent<BackendLobbyStateEventDetail>('srp:backend-lobby-state', {
        detail: { lobby, source: 'replay', localPlayerId: '' }
      })
    ),
  openRecap: (id, remote) => navigate({ name: 'recap', id, ...(remote ? { remote: true } : {}) })
});

async function openReplay(id: string, remote: boolean) {
  const saved = await loadRace(id, remote);
  if (!saved) return;
  try {
    const { buildReplay } = await importFresh(() => import('./ui/replay_load'));
    const replay = await buildReplay(saved, import.meta.env.BASE_URL);
    const cars = saved.log.seats.length;
    destroyGame();
    results.hidden = true;
    raceOver = false;
    replayBar.start({
      raceId: id,
      remote,
      replay,
      at: Math.max(0, Math.min(replay.count - 1, replayStart)),
      composition: {
        trackId: saved.trackId,
        totalCars: cars,
        humanCars: cars,
        botCars: 0,
        raceLaps: saved.log.raceLaps,
        botLevel: 'normal',
        options: saved.log.options,
        seed: saved.log.seed
      }
    });
    replayStart = 0;
    await ensureGameStarted();
  } catch (error) {
    kickToHome(`Could not open the replay (${toErrorText(error)}).`);
  }
}

// The seat of the player in the lobby's season (its driver's car id).
function mySeatCarId(lobby: PublicLobby): number | undefined {
  const me = lobby.players.find((player) => player.playerId === backendSession?.playerId);
  return me ? me.seatIndex + 1 : undefined;
}

// In a championship the host's button after a race goes on to the next one (or begins a new championship).
function playAgainLabel(lobby: PublicLobby | null): string {
  if (!lobby?.settings.season) return 'Play again';
  return lobby.season && isSeasonFinished(lobby.season) ? 'New championship' : 'Next race';
}

// What the race of the Laps field means; not worked out behind a race (#297).
function renderLapsHint() {
  const visible = () => document.body.dataset.screen === 'lobby';
  if (visible()) void showLapsHint(lobbyLapsHint, lobbyTrack.value, lobbyLaps.value, visible);
}

function renderLobby() {
  const online = mode === 'online';
  const lobby = online ? lastLobby : null;
  const isHost = !online || (backendSession?.isHost ?? false);
  const waiting = !online || lobby?.status === 'WAITING';
  const settings = lobby?.settings;

  // the race setup of a solo race and the online lobby are one screen with two looks (`.is-solo` in style.css)
  lobbyCard.classList.toggle('is-solo', !online);
  lobbyTitle.textContent = online ? 'Lobby' : 'Race setup';
  lobbyLeaveBtn.textContent = online ? 'Leave' : 'Home';
  lobbyPlayersBlock.hidden = !online;
  lobbyInviteBlock.hidden = !online;
  lobbyHumansField.hidden = !online;
  lobbyTurnTimerField.hidden = !online;
  lobbyTurnTimer.value = String(settings?.turnTimerSec ?? 60);
  lobbyHumans.value = String(settings?.humanCars ?? 1);
  lobbyBots.value = String(settings?.botCars ?? soloSettings.botCars);
  lobbyLaps.value = String(settings?.raceLaps ?? soloSettings.raceLaps);
  lobbyBotLevel.value = settings?.botLevel ?? soloSettings.botLevel;
  lobbyTrack.value = settings?.trackId ?? soloSettings.trackId;
  const optionsOn = (online ? settings?.options : soloSettings.options) ?? [];
  if (!online) void showTrackPicture(lobbyTrackPicture, soloSettings.trackId);
  // A championship lobby (#273): the calendar sets the track and the laps of the race to come
  const onlineSeason = online && settings?.season === true;
  const runningSeason = lobby?.season && !isSeasonFinished(lobby.season) ? lobby.season : undefined;
  // a season that is over starts again at race 1 with the next start
  const nextIndex = (lobby?.season ? nextRaceIndex(lobby.season) : null) ?? 0;
  lobbySeasonField.hidden = !online;
  lobbySeasonToggle.checked = onlineSeason;
  if (onlineSeason) {
    const next = SEASON_CALENDAR[nextIndex];
    if (next) {
      lobbyTrack.value = next.trackId;
      lobbyLaps.value = String(next.raceLaps);
    }
  }
  lobbySeasonBlock.hidden = !onlineSeason;
  lobbySeasonStatus.textContent = lobby?.season
    ? seasonStatus(lobby.season, mySeatCarId(lobby))
    : 'Race 1 of 4 · the table starts when it does';
  el('lobbyStandingsBtn').hidden = !lobby?.season;
  // Solo only: an online race goes to the history by itself (the server keeps it)
  lobbyShareField.hidden = online;
  lobbyShare.checked = shareSolo;
  // The select stays in the DOM; with no bots there is nothing for it to set.
  lobbyBotLevelField.hidden = Number(lobbyBots.value) === 0;
  const editable = isHost && waiting && !backendBusy;
  // Once race 1 has started the cars and the bots stay; the calendar sets the track and the laps; the timer is free
  const carsFixed = !editable || runningSeason !== undefined;
  lobbyHumans.disabled = lobbyBots.disabled = lobbyBotLevel.disabled = carsFixed;
  lobbyLaps.disabled = lobbyTrack.disabled = !editable || onlineSeason;
  lobbyTurnTimer.disabled = !editable;
  lobbySeasonToggle.disabled = !editable || runningSeason !== undefined;
  for (const { name, input, hint } of optionSwitches) {
    const { noEffect, hint: text } = RACE_OPTION_TEXT[name];
    input.checked = optionsOn.includes(name);
    input.disabled = !editable || runningSeason !== undefined;
    hint.textContent = noEffect?.trackIds.includes(lobbyTrack.value) ? noEffect.note : text;
  }
  renderLapsHint();
  lobbyStartBtn.textContent = onlineSeason
    ? `Start race ${nextIndex + 1} of ${SEASON_CALENDAR.length}`
    : 'Start race';
  lobbyStartBtn.disabled = backendBusy || !isHost || !waiting;
  lobbyStartBtn.hidden = online && !isHost;
  // Solo only. One championship at a time: finish or abandon the running one first.
  const seasonRunning = season !== null && !isSeasonFinished(season);
  lobbySeasonBtn.hidden = online || sandbox;
  lobbySeasonBtn.disabled = backendBusy || seasonRunning || soloSettings.botCars < 1;
  lobbySeasonHint.hidden = sandbox;
  lobbySeasonHint.textContent = seasonRunning
    ? 'A championship is running: finish or abandon it on the home page first.'
    : soloSettings.botCars < 1
      ? 'A championship needs at least one bot.'
      : 'Or 4 races in a row against these bots, for points. The tracks and laps are set for you.';
  const canPlayAgain =
    online && lobby?.status === 'FINISHED' && lobby.terminationReason === 'race_finished';
  lobbyPlayAgainBtn.hidden = !(canPlayAgain && isHost);
  lobbyPlayAgainBtn.textContent = playAgainLabel(lobby);
  lobbyPlayAgainBtn.disabled = backendBusy;
  lobbyNote.hidden = !(online && lobby && lobby.status !== 'WAITING');
  lobbyNote.textContent =
    lobby?.status === 'IN_RACE'
      ? 'Race in progress.'
      : canPlayAgain
        ? isHost
          ? 'Race finished.'
          : 'Race finished. Waiting for host to start another race.'
        : 'This lobby is closed.';

  lobbyPlayers.replaceChildren(
    ...(lobby?.players ?? []).map((player) => {
      const item = document.createElement('li');
      item.dataset.testid = 'lobby-player';
      const dot = document.createElement('span');
      dot.className = player.connected ? 'dot on' : 'dot';
      item.append(
        dot,
        player.name + (player.playerId === backendSession?.playerId ? ' (you)' : '')
      );
      if (player.isHost) {
        const badge = document.createElement('span');
        badge.className = 'badge';
        badge.dataset.testid = 'host-badge';
        badge.textContent = 'host';
        item.append(badge);
      }
      return item;
    })
  );
  // The player's own name (#78): editable while the lobby waits, and not overwritten while it is being typed
  lobbyNameField.hidden = !online;
  lobbyName.disabled = !waiting || backendBusy;
  const me = lobby?.players.find((player) => player.playerId === backendSession?.playerId);
  if (me && document.activeElement !== lobbyName) lobbyName.value = me.name;
  lobbyInviteLink.value = lobby ? buildLobbyInviteUrl(lobby.lobbyId) : '';
  lobbyCopyBtn.disabled = !lobby;
}

function setBackendBusy(next: boolean) {
  backendBusy = next;
  renderHome();
  if (document.body.dataset.screen === 'lobby') renderLobby();
}

async function ensureGameStarted() {
  if (game || gameStarting) return;
  if (!webglSupported()) {
    kickToHome(NO_WEBGL_MESSAGE);
    return;
  }
  gameStarting = true;
  try {
    const { startGame } = await importFresh(() => import('./game'));
    // The player may have left while the chunk loaded.
    if (document.body.dataset.screen !== 'race' || game) return;
    // a solo game is always a new race (none is resumed), a replay never one
    const raceBegins = replayBar.current()
      ? undefined
      : mode === 'solo'
        ? 'solo'
        : onlineRaceBegins
          ? 'online'
          : undefined;
    onlineRaceBegins = false;
    game = startGame(app, { ...getComposition(), hidpi, animate, raceBegins });
    // `?hidpi` (src/game/hidpi.ts): a line with what the browser really draws, to compare on a phone
    if (hidpiProbe) stopRenderProbe = startRenderProbe(el('renderProbe'), game);
    applyFps();
  } finally {
    gameStarting = false;
  }
}

function showResults(winnerCarId: number | null) {
  raceOver = true;
  const car = lastLobby?.raceState?.cars.find((candidate) => candidate.carId === winnerCarId);
  const who = car ? car.name : mode === 'solo' ? (winnerCarId === 1 ? 'you' : 'bot') : '';
  resultsWinner.textContent = `Car ${winnerCarId ?? '?'}${who ? ` (${who})` : ''} wins`;
  // null: not an online race (solo has no host)
  const isHost = mode === 'online' && backendSession !== null ? backendSession.isHost : null;
  resultsPlayAgainBtn.hidden = isHost !== true;
  resultsPlayAgainBtn.textContent = playAgainLabel(lastLobby);
  // An online championship (#273): the points of the race just run; the host's button goes on to the next race
  const online = mode === 'online' ? lastLobby : null;
  if (online?.season) {
    const played = online.season.races.map((race) => race.result !== undefined).lastIndexOf(true);
    resultsSeasonLine.textContent = seasonResultLine(online.season, played, mySeatCarId(online));
    el('resultsNextRaceBtn').hidden = true;
    resultsSeason.hidden = false;
  }
  resultsWait.hidden = isHost !== false;
  resultsRecapBtn.hidden = lastSavedRaceId === null;
  // one red button: the first of these that shows
  const nextRace = el('resultsNextRaceBtn');
  const main = [
    ...(resultsSeason.hidden ? [] : [nextRace]),
    resultsPlayAgainBtn,
    el('resultsLobbyBtn')
  ];
  const shown = main.find((button) => !button.hidden);
  for (const button of [nextRace, ...main]) button.classList.toggle('primary', button === shown);
  results.hidden = false;
  shown?.focus({ preventScroll: true });
}

// ---- routing -------------------------------------------------------------------------------

function leaveOnline() {
  disconnectBackendSocket();
  turnDeadlineAt = null;
  if (backendSession) clearStoredSession(backendSession.lobbyId);
  backendSession = null;
  lastLobby = null;
  chat.close();
  placeChat();
}

function kickToHome(message: string) {
  leaveOnline();
  navigate({ name: 'home' }, 'replace');
  setStatus('', true); // "joining ...": the notice says how that went
  showNotice(message);
}

async function handleRoute(route: Route, source: 'push' | 'replace' | 'pop') {
  const onRaceScreen = document.body.dataset.screen === 'race' && !raceOver;
  if (source === 'pop' && onRaceScreen && screenOf(route) !== 'race') {
    const leave = seasonRaceIndex === null ? 'Leave race?' : 'Leave race? It counts as last place.';
    if (!window.confirm(leave)) {
      // undo the back navigation
      window.history.pushState(
        {},
        '',
        routePath(mode === 'solo' ? { name: 'soloRace' } : lobbyRaceRoute())
      );
      return;
    }
    if (mode === 'online') {
      // leaving an online race means leaving the lobby (its status would pull us straight back)
      leaveOnline();
      navigate({ name: 'home' }, 'replace');
      return;
    }
  }
  switch (route.name) {
    case 'home':
      leaveOnline();
      soloRaceRequested = false;
      showScreen('home');
      return;
    case 'solo':
      leaveOnline();
      mode = 'solo';
      soloRaceRequested = false;
      showScreen('lobby');
      return;
    case 'soloRace':
      mode = 'solo';
      if (!soloRaceRequested) {
        navigate({ name: 'solo' }, 'replace');
        return;
      }
      showScreen('race');
      await ensureGameStarted();
      return;
    case 'recap':
      // an online player keeps the lobby while reading it: Back returns there
      showScreen('recap');
      await openRecap(route.id, route.remote === true);
      return;
    case 'recapBoard':
      showScreen('race');
      await openReplay(route.id, route.remote === true);
      return;
    case 'history':
      showScreen('history');
      await openHistory();
      return;
    case 'season': {
      // inside a championship lobby the table is the lobby's, otherwise the solo one
      const shown = mode === 'online' && lastLobby?.season ? lastLobby.season : season;
      if (!shown) {
        navigate({ name: 'home' }, 'replace');
        return;
      }
      showScreen('season');
      seasonPage.show(shown, nextRaceIndex(shown));
      return;
    }
    case 'lobby':
    case 'lobbyRace':
      mode = 'online';
      if (!backendSession || backendSession.lobbyId !== route.id) {
        leaveOnline();
        showScreen('lobby');
        await joinLobbyById(route.id);
        return;
      }
      syncOnlineScreen();
      break;
    default:
      route satisfies never; // a new route that is not handled above fails to compile
  }
}

function lobbyRaceRoute(): Route {
  return { name: 'lobbyRace', id: backendSession?.lobbyId ?? '' };
}

// The lobby's status decides which online screen is right; the URL follows it.
function syncOnlineScreen() {
  const route = currentRoute();
  if (mode !== 'online' || !backendSession || !lastLobby) return;
  if (route.name !== 'lobby' && route.name !== 'lobbyRace') return;
  if (lastLobby.terminationReason === 'host_disconnected' && !backendSession.isHost) {
    kickToHome('The host disconnected. The lobby is closed.');
    return;
  }
  const hasRace = lastLobby.raceState !== undefined && lastLobby.status !== 'WAITING';
  if (route.name === 'lobby') {
    if (lastLobby.status === 'IN_RACE') {
      navigate({ name: 'lobbyRace', id: lastLobby.lobbyId });
    } else {
      showScreen('lobby');
    }
    return;
  }
  if (!hasRace) {
    navigate({ name: 'lobby', id: lastLobby.lobbyId }, 'replace');
    return;
  }
  if (document.body.dataset.screen !== 'race') showScreen('race');
  void ensureGameStarted();
}

// ---- backend session -----------------------------------------------------------------------

function applyLobbyState(lobby: PublicLobby, source: string) {
  if (!backendSession) return;
  if (lobby.lobbyId !== backendSession.lobbyId) return;
  // An HTTP answer can arrive after a newer `race.state`. Not backendSession.revision: turns raise it first.
  if (lastLobby?.lobbyId === lobby.lobbyId && lobby.revision < lastLobby.revision) return;
  backendSession.revision = Math.max(backendSession.revision, lobby.revision);
  backendSession.isHost = lobby.hostPlayerId === backendSession.playerId;
  // The server leaves the championship out of the `race.state` of each turn: the table is the one we have
  if (!lobby.season && lobby.settings.season && lobby.status === 'IN_RACE' && lastLobby?.season) {
    lobby = { ...lobby, season: lastLobby.season };
  }
  // The start lights (#388) are for a page that saw the lobby wait: not a reload or a rejoin of a running race
  if (lobby.status !== 'IN_RACE') onlineRaceBegins = false;
  else if (lastLobby?.lobbyId === lobby.lobbyId && lastLobby.status === 'WAITING') {
    onlineRaceBegins = true;
  }
  lastLobby = lobby;
  const remainingMs = lobby.status === 'IN_RACE' ? lobby.raceState?.turnRemainingMs : undefined;
  turnDeadlineAt = remainingMs === undefined ? null : Date.now() + remainingMs;
  storeSession(backendSession);
  if (lobby.season) {
    rememberOnlineSeason(lobby.season, seasonStatus(lobby.season, mySeatCarId(lobby)));
  }
  setStatus(`${source}: ${lobby.status.toLowerCase()} (rev ${lobby.revision})`, true);
  logMultiplayerClient('lobby.state.applied', {
    source,
    status: lobby.status,
    players: lobby.players.length
  });
  // a board replay owns the scene: the live race must not reach it
  if (!replayBar.current()) {
    window.dispatchEvent(
      new CustomEvent<BackendLobbyStateEventDetail>('srp:backend-lobby-state', {
        detail: { lobby, source, localPlayerId: backendSession.playerId }
      })
    );
  }
  if (document.body.dataset.screen === 'lobby') renderLobby();
  renderConnectionBanner();
  renderTurnTimer();
  syncOnlineScreen();
}

function clearBackendReconnectTimer() {
  if (backendReconnectTimer === null) return;
  window.clearTimeout(backendReconnectTimer);
  backendReconnectTimer = null;
}

async function rehydrateLobbyState(reason: string) {
  if (!backendSession) return;
  logMultiplayerClient('lobby.rehydrate.start', { reason });
  try {
    const read = await backendClient.readLobby(backendSession.lobbyId, backendSession.playerToken);
    if (!backendSession || backendSession.lobbyId !== read.lobby.lobbyId) return;
    backendSession.playerId = read.playerId;
    applyLobbyState(read.lobby, `rehydrate(${reason})`);
    logMultiplayerClient('lobby.rehydrate.success', { reason });
  } catch (error) {
    setStatus(failureText('rehydrate failed', error));
    logMultiplayerClient('lobby.rehydrate.failed', { reason, error: toErrorText(error) });
  }
}

function scheduleBackendReconnect() {
  if (!backendShouldReconnect || !backendSession) return;
  clearBackendReconnectTimer();
  const delayMs = Math.min(5000, 500 * 2 ** Math.min(backendReconnectAttempt, 5));
  backendReconnectAttempt += 1;
  reconnecting = true;
  renderConnectionBanner();
  setStatus(`ws reconnect in ${delayMs}ms`);
  logMultiplayerClient('ws.reconnect.scheduled', { delayMs, attempt: backendReconnectAttempt });
  backendReconnectTimer = window.setTimeout(() => {
    void connectBackendSocket('retry');
  }, delayMs);
}

function handleBackendWsEvent(eventName: string, payload: unknown) {
  logMultiplayerClient('ws.message', { wsEvent: eventName });
  if (!backendSession) return;
  if (eventName === 'lobby.state' || eventName === 'race.started' || eventName === 'race.state') {
    if (payload && typeof payload === 'object' && 'lobbyId' in payload) {
      applyLobbyState(payload as PublicLobby, eventName);
    }
    return;
  }
  if (eventName === 'chat.history') {
    const messages = (payload as { messages?: unknown } | null)?.messages;
    if (Array.isArray(messages)) chat.setHistory(messages.filter(isChatMessage));
    return;
  }
  if (eventName === 'chat.message') {
    if (isChatMessage(payload)) chat.add(payload);
    return;
  }
  if (eventName === 'turn.applied') {
    if (payload && typeof payload === 'object' && 'revision' in payload) {
      const revision = (payload as { revision: unknown }).revision;
      if (typeof revision === 'number') {
        backendSession.revision = Math.max(backendSession.revision, revision);
      }
    }
    if (
      payload &&
      typeof payload === 'object' &&
      'lobbyId' in payload &&
      'playerId' in payload &&
      'revision' in payload &&
      'applied' in payload
    ) {
      const turnPayload = payload as {
        lobbyId: unknown;
        playerId: unknown;
        revision: unknown;
        applied: unknown;
      };
      if (
        typeof turnPayload.lobbyId === 'string' &&
        typeof turnPayload.playerId === 'string' &&
        typeof turnPayload.revision === 'number' &&
        turnPayload.applied &&
        typeof turnPayload.applied === 'object'
      ) {
        const applied = turnPayload.applied as { type?: unknown; targetCellId?: unknown };
        const source = (payload as { source?: unknown }).source;
        if (
          (applied.type === 'move' ||
            applied.type === 'pit' ||
            applied.type === 'skip' ||
            applied.type === 'setup') &&
          (applied.targetCellId === undefined || typeof applied.targetCellId === 'string')
        ) {
          if (!replayBar.current()) {
            window.dispatchEvent(
              new CustomEvent<BackendTurnAppliedEventDetail>('srp:backend-turn-applied', {
                detail: {
                  lobbyId: turnPayload.lobbyId,
                  playerId: turnPayload.playerId,
                  revision: turnPayload.revision,
                  applied: {
                    type: applied.type,
                    ...(applied.targetCellId ? { targetCellId: applied.targetCellId } : {})
                  },
                  ...(source === 'bot' || source === 'timeout' || source === 'force_skip'
                    ? { source }
                    : {})
                }
              })
            );
          }
        }
      }
    }
    return;
  }
  if (eventName === 'race.ended' && payload && typeof payload === 'object') {
    const lobby = (payload as { lobby?: unknown }).lobby;
    if (lobby && typeof lobby === 'object' && 'lobbyId' in lobby) {
      applyLobbyState(lobby as PublicLobby, 'race.ended');
    }
  }
}

function disconnectBackendSocket() {
  backendShouldReconnect = false;
  reconnecting = false;
  clearBackendReconnectTimer();
  renderConnectionBanner();
  if (!backendSocket) return;
  const socket = backendSocket;
  backendSocket = null;
  logMultiplayerClient('ws.disconnect.requested');
  socket.close(1000, 'client_close');
}

async function connectBackendSocket(reason: string) {
  if (!backendSession) return;
  clearBackendReconnectTimer();
  if (backendSocket) {
    backendSocket.close(1000, 'reconnect');
    backendSocket = null;
  }
  backendShouldReconnect = true;

  const socketUrl = `${backendWsBaseUrl}/ws?lobbyId=${encodeURIComponent(backendSession.lobbyId)}&playerToken=${encodeURIComponent(backendSession.playerToken)}`;
  const socket = new WebSocket(socketUrl);
  backendSocket = socket;
  setStatus(`ws connecting (${reason})...`, true);
  logMultiplayerClient('ws.connecting', { reason });

  socket.addEventListener('open', () => {
    if (backendSocket !== socket) return;
    backendReconnectAttempt = 0;
    reconnecting = false;
    renderConnectionBanner();
    setStatus('ws connected', true);
    logMultiplayerClient('ws.open', { reason });
    void rehydrateLobbyState('ws-open');
  });

  socket.addEventListener('message', (event) => {
    if (backendSocket !== socket) return;
    try {
      const parsed = JSON.parse(String(event.data)) as {
        event?: unknown;
        payload?: unknown;
      };
      if (typeof parsed.event !== 'string') return;
      handleBackendWsEvent(parsed.event, parsed.payload);
    } catch {
      setStatus('ws parse error');
      logMultiplayerClient('ws.parse_error');
    }
  });

  socket.addEventListener('close', (event) => {
    if (backendSocket !== socket) return;
    backendSocket = null;
    if (!backendShouldReconnect) return;
    logMultiplayerClient('ws.close', { code: event.code, reason: event.reason || '' });

    if (event.code === 1008) {
      kickToHome('Your session expired.');
      return;
    }
    if (event.code === 4001) {
      backendShouldReconnect = false;
      if (lastLobby?.terminationReason === 'race_finished') return;
      kickToHome('The host disconnected. The lobby is closed.');
      return;
    }
    scheduleBackendReconnect();
  });

  socket.addEventListener('error', () => {
    if (backendSocket !== socket) return;
    setStatus('ws error');
    logMultiplayerClient('ws.error');
  });
}

function openSession(
  response: { lobby: PublicLobby; playerId: string; playerToken: string },
  reason: string
) {
  backendSession = {
    lobbyId: response.lobby.lobbyId,
    playerId: response.playerId,
    playerToken: response.playerToken,
    revision: response.lobby.revision,
    isHost: response.lobby.hostPlayerId === response.playerId
  };
  chat.open(response.lobby.lobbyId, response.playerId);
  applyLobbyState(response.lobby, reason);
  void connectBackendSocket(reason);
}

// What a lobby starts with; the host changes it in the lobby (a resumed championship brings its own).
const DEFAULT_ONLINE_SETTINGS: PublicLobby['settings'] = {
  trackId: DEFAULT_TRACK_ID,
  totalCars: 2,
  humanCars: 2,
  botCars: 0,
  raceLaps: 5,
  turnTimerSec: 60,
  botLevel: 'normal',
  season: false
};

async function hostLobby() {
  if (backendBusy) return;
  showNotice(null);
  if (!webglSupported()) {
    showNotice(NO_WEBGL_MESSAGE, homeCreateBtn);
    return;
  }
  setBackendBusy(true);
  setStatus('creating lobby...');
  logMultiplayerClient('lobby.host.start');
  try {
    const created = await withWakeNotice(
      backendClient.createLobby(getPlayerName(), DEFAULT_ONLINE_SETTINGS)
    );
    mode = 'online';
    openSession(created, 'host');
    navigate({ name: 'lobby', id: created.lobby.lobbyId });
    logMultiplayerClient('lobby.host.success');
  } catch (error) {
    setStatus('', true); // "creating lobby..."
    showNotice(failureText('Could not create the lobby', error, '.'), homeCreateBtn);
    logMultiplayerClient('lobby.host.failed', { error: toErrorText(error) });
  } finally {
    setBackendBusy(false);
  }
}

// A new lobby that carries on the online championship this browser remembers (#273): its seats are taken again as the
// players join, and a race that was running when the old lobby went is a forfeit.
async function resumeOnlineSeason() {
  const ref = loadOnlineSeason();
  if (backendBusy || !ref) return;
  showNotice(null);
  if (!webglSupported()) {
    showNotice(NO_WEBGL_MESSAGE, homeOnlineSeason);
    return;
  }
  setBackendBusy(true);
  setStatus('resuming championship...');
  try {
    const created = await withWakeNotice(
      backendClient.createLobby(
        getPlayerName(),
        { ...DEFAULT_ONLINE_SETTINGS, season: true },
        ref.id
      )
    );
    mode = 'online';
    openSession(created, 'host');
    navigate({ name: 'lobby', id: created.lobby.lobbyId });
  } catch (error) {
    setStatus('', true); // "resuming championship..."
    const status = error instanceof BackendApiError ? error.status : 0;
    if (status === 404 || status === 409) {
      // Only a lobby that is still open is a reason to keep the card: the others (gone, finished) will not change
      const busy =
        error instanceof BackendApiError &&
        (error.payload as { code?: unknown } | null)?.code === 'season_running';
      if (!busy) rememberOnlineSeason(null, '');
      showNotice(
        status === 404
          ? 'That championship is no longer stored on the server.'
          : busy
            ? 'That championship is already running in an open lobby.'
            : 'That championship cannot be resumed: it is finished.',
        homeOnlineSeason
      );
      renderHome();
    } else {
      showNotice(failureText('Could not resume the championship', error, '.'), homeOnlineSeason);
    }
  } finally {
    setBackendBusy(false);
  }
}

// Joins (or, with a stored token for this tab, rejoins) a lobby named by the URL.
async function joinLobbyById(lobbyId: string) {
  if (joining) return;
  if (!webglSupported()) {
    kickToHome(NO_WEBGL_MESSAGE);
    return;
  }
  joining = true;
  setBackendBusy(true);
  setStatus(`joining ${lobbyId}...`);
  logMultiplayerClient('lobby.join.start', { requestedLobbyId: lobbyId });
  let askName = false;
  try {
    const joined = await withWakeNotice(
      backendClient.joinLobby(lobbyId, getPlayerName(), loadStoredToken(lobbyId))
    );
    openSession(joined, 'join');
    askName = !nameWasSaved && !joined.isReconnect;
    logMultiplayerClient('lobby.join.success');
  } catch (error) {
    // Only a definite "your seat is gone" answer drops the stored seat. A network error or a
    // timeout (e.g. reloading while the server wakes up) keeps it so the next attempt rejoins.
    if (error instanceof BackendApiError && (error.status === 401 || error.status === 404)) {
      clearStoredSession(lobbyId);
    }
    logMultiplayerClient('lobby.join.failed', { error: toErrorText(error) });
    kickToHome(failureText('Could not join the lobby', error, '.'));
  } finally {
    joining = false;
    setBackendBusy(false);
  }
  // after the busy state clears: a disabled field cannot take the focus
  if (askName) {
    lobbyNameHint.hidden = false;
    lobbyName.focus();
    lobbyName.select();
  }
}

function extractLobbyId(input: string): string {
  const text = input.trim();
  try {
    const route = parseRoute(new URL(text).pathname);
    if (route.name === 'lobby' || route.name === 'lobbyRace') return route.id;
  } catch {
    // not a URL: treat as a bare lobby code
  }
  return text;
}

async function startRace() {
  if (backendBusy) return;
  if (mode === 'solo') {
    soloRaceRequested = true;
    soloSettings.seed = urlSeed ?? freshSeed();
    navigate({ name: 'soloRace' });
    return;
  }
  if (!backendSession?.isHost) return;
  setBackendBusy(true);
  setStatus('starting race...');
  logMultiplayerClient('race.start.requested');
  try {
    const started = await backendClient.startRace(
      backendSession.lobbyId,
      backendSession.playerToken
    );
    applyLobbyState(started.lobby, 'start');
    logMultiplayerClient('race.start.accepted');
  } catch (error) {
    setStatus(failureText('start failed', error));
    logMultiplayerClient('race.start.failed', { error: toErrorText(error) });
  } finally {
    setBackendBusy(false);
  }
}

async function playAgain() {
  if (backendBusy || !backendSession?.isHost) return;
  setBackendBusy(true);
  setStatus('resetting lobby...');
  logMultiplayerClient('lobby.reset.requested');
  try {
    const reset = await backendClient.resetLobby(
      backendSession.lobbyId,
      backendSession.playerToken
    );
    applyLobbyState(reset.lobby, 'reset');
  } catch (error) {
    setStatus(failureText('play again failed', error));
    logMultiplayerClient('lobby.reset.failed', { error: toErrorText(error) });
  } finally {
    setBackendBusy(false);
  }
}

async function changeSettings() {
  const humanCars = Number(lobbyHumans.value);
  const botCars = Number(lobbyBots.value);
  const raceLaps = Math.max(1, Math.min(MAX_RACE_LAPS, Math.trunc(Number(lobbyLaps.value)) || 1));
  const turnTimerSec = Number(lobbyTurnTimer.value) as TurnTimerSec;
  const botLevel = lobbyBotLevel.value as BotLevel;
  const trackId = lobbyTrack.value;
  const options = raceOptions(optionSwitches.filter((o) => o.input.checked).map((o) => o.name));
  if (mode === 'solo') {
    if (isTrackId(trackId)) soloSettings.trackId = trackId;
    soloSettings.botCars = botCars;
    soloSettings.raceLaps = raceLaps;
    soloSettings.botLevel = botLevel;
    soloSettings.options = options;
    renderLobby();
    return;
  }
  if (!backendSession?.isHost) return;
  try {
    const updated = await backendClient.updateSettings(
      backendSession.lobbyId,
      backendSession.playerToken,
      {
        trackId,
        humanCars,
        botCars,
        raceLaps,
        turnTimerSec,
        botLevel,
        season: lobbySeasonToggle.checked,
        options: options ?? []
      }
    );
    applyLobbyState(updated.lobby, 'settings');
  } catch (error) {
    setStatus(failureText('settings rejected', error));
    renderLobby();
  }
}

async function forceSkip() {
  if (!backendSession?.isHost || hudForceSkip.disabled) return;
  hudForceSkip.disabled = true;
  try {
    await backendClient.forceSkip(
      backendSession.lobbyId,
      backendSession.playerToken,
      backendSession.revision
    );
    logMultiplayerClient('turn.force_skip.accepted');
  } catch (error) {
    // 409: the player moved just before the click; nothing to do.
    setStatus(failureText('skip failed', error));
    logMultiplayerClient('turn.force_skip.failed', { error: toErrorText(error) });
  } finally {
    hudForceSkip.disabled = false;
  }
}

async function copyInviteLink() {
  if (!lobbyInviteLink.value) return;
  try {
    await navigator.clipboard.writeText(lobbyInviteLink.value);
    setStatus('invite link copied');
  } catch (error) {
    setStatus(`invite copy failed (${toErrorText(error)})`);
  }
}

async function submitTurnAction(action: BackendTurnAction) {
  if (!backendSession || lastLobby?.status !== 'IN_RACE' || backendBusy) return;
  let revision = backendSession.revision;
  const clientCommandId = makeCommandId();
  logMultiplayerClient('turn.submit.start', { clientCommandId, action: action.type });

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const result = await backendClient.submitTurn(
        backendSession.lobbyId,
        backendSession.playerToken,
        revision,
        attempt === 0 ? clientCommandId : `${clientCommandId}-retry`,
        action
      );
      if (result.ok) {
        // The race.state / race.ended events can arrive before this response: never
        // move the revision backwards or overwrite an end-of-race status.
        backendSession.revision = Math.max(backendSession.revision, result.revision);
        logMultiplayerClient('turn.submit.applied', { clientCommandId, revision: result.revision });
        return;
      }
      if (result.error === 'stale_revision') {
        revision = result.revision;
        backendSession.revision = result.revision;
        logMultiplayerClient('turn.submit.stale_revision', {
          clientCommandId,
          revision: result.revision
        });
        continue;
      }
      backendSession.revision = result.revision;
      if (result.error === 'lobby_not_in_race') {
        setStatus('lobby not in race');
        logMultiplayerClient('turn.submit.rejected', {
          clientCommandId,
          reason: 'lobby_not_in_race'
        });
        return;
      }
      if (result.error === 'not_active_player') {
        setStatus('not your turn');
        logMultiplayerClient('turn.submit.rejected', {
          clientCommandId,
          reason: 'not_active_player'
        });
        void rehydrateLobbyState('not-active-player');
        return;
      }
      setStatus(
        result.error === 'invalid_action'
          ? `move rejected (${result.reason ?? 'invalid'})`
          : `turn rejected (${result.error})`
      );
      logMultiplayerClient('turn.submit.rejected', {
        clientCommandId,
        reason: result.error,
        engineReason: result.reason
      });
      void rehydrateLobbyState('turn-rejected');
      return;
    } catch (error) {
      setStatus(failureText('turn submit failed', error));
      logMultiplayerClient('turn.submit.failed', {
        clientCommandId,
        error: toErrorText(error)
      });
      void rehydrateLobbyState('turn-failed');
      return;
    }
  }

  setStatus(`turn stale (rev ${backendSession.revision})`);
  logMultiplayerClient('turn.submit.give_up', { clientCommandId });
}

// ---- wiring --------------------------------------------------------------------------------

el('homeQuickBtn').addEventListener('click', () => {
  showNotice(null);
  navigate({ name: 'solo' });
});
homeCreateBtn.addEventListener('click', () => void hostLobby());
el('homeJoinBtn').addEventListener('click', () => {
  const id = extractLobbyId(homeJoinCode.value);
  if (id.length === 0) {
    showNotice('Enter a lobby code first.', homeJoinRow);
    return;
  }
  showNotice(null);
  navigate({ name: 'lobby', id });
});
// A name picked in the lobby (#78) goes back to the home field too, so a reload rejoins with it.
function rememberName() {
  nameWasSaved = true;
  try {
    window.localStorage.setItem('srp:name', getPlayerName());
    window.localStorage.removeItem('srp:name-auto');
  } catch {
    // ignore
  }
}
homeName.addEventListener('change', rememberName);

// The name the lobby holds for this player, put back in the field (renderLobby leaves a field that has the focus alone).
function restoreName() {
  const me = lastLobby?.players.find((player) => player.playerId === backendSession?.playerId);
  if (me) lobbyName.value = me.name;
  renderLobby();
}

// Enter or leaving the field. An empty name puts the old one back.
async function renameSelf() {
  const name = lobbyName.value.trim();
  lobbyNameHint.hidden = true;
  if (!backendSession || name.length === 0) {
    restoreName();
    return;
  }
  homeName.value = name;
  rememberName();
  try {
    const renamed = await backendClient.renamePlayer(
      backendSession.lobbyId,
      backendSession.playerToken,
      name
    );
    applyLobbyState(renamed.lobby, 'rename');
  } catch (error) {
    setStatus(failureText('name rejected', error));
    restoreName();
  }
}
lobbyName.addEventListener('change', () => void renameSelf());

lobbyLaps.addEventListener('input', renderLapsHint);
// A track proposes its own number of laps (the host can still change it); this runs before the settings are read.
lobbyTrack.addEventListener('change', () => {
  lobbyLaps.value = String(trackLaps(lobbyTrack.value));
});
for (const input of [
  lobbyHumans,
  lobbyBots,
  lobbyLaps,
  lobbyTurnTimer,
  lobbyBotLevel,
  lobbyTrack
]) {
  input.addEventListener('change', () => void changeSettings());
}
hudForceSkip.addEventListener('click', () => void forceSkip());
lobbyStartBtn.addEventListener('click', () => void startRace());
lobbyPlayAgainBtn.addEventListener('click', () => void playAgain());
resultsPlayAgainBtn.addEventListener('click', () => void playAgain());
lobbyCopyBtn.addEventListener('click', () => void copyInviteLink());
lobbyLeaveBtn.addEventListener('click', () => navigate({ name: 'home' }));

el('resultsLobbyBtn').addEventListener('click', () => {
  if (mode === 'online' && backendSession) {
    navigate({ name: 'lobby', id: backendSession.lobbyId });
  } else {
    navigate({ name: 'solo' });
  }
});
el('resultsHomeBtn').addEventListener('click', () => navigate({ name: 'home' }));

window.addEventListener('srp:local-turn-action', (event) => {
  const custom = event as CustomEvent<BackendTurnAction>;
  if (!custom.detail) return;
  void submitTurnAction(custom.detail);
});

window.addEventListener('srp:hud', (event) => {
  const snapshot = (event as CustomEvent<HudSnapshot>).detail;
  renderHud(hud, snapshot);
  renderResults(document.body, snapshot);
});

window.addEventListener('srp:pass', (event) => {
  const { carId, gained } = (event as CustomEvent<{ carId: number; gained: boolean }>).detail;
  flashPlate(hud, carId, gained);
});

window.addEventListener('srp:toast', (event) => {
  const { text, kind } = (event as CustomEvent<{ text: string; kind: ToastKind }>).detail;
  showToast(hud, text, kind);
});

window.addEventListener('srp:race-finished', (event) => {
  if (replayBar.current()) return; // the replay reaching the flag is not a race ending
  const detail = (
    event as CustomEvent<{
      winnerCarId: number | null;
      recap?: (FinishedRaceRecap & { order: number[] }) | null;
      /** The flag fell in front of this player just now, and they did not ask for stillness. */
      moment?: boolean;
    }>
  ).detail;
  const winner = detail?.winnerCarId ?? null;
  lastSavedRaceId = null;
  resultsShared.hidden = true;
  resultsSeason.hidden = true;
  if (detail?.recap) {
    const { trackId } = getComposition();
    const seasonRace = season && seasonRaceIndex !== null ? seasonRaceIndex : null;
    saveFinishedRace(
      { ...detail.recap, trackId },
      winner,
      season && seasonRace !== null
        ? `Championship ${seasonRace + 1}/${season.races.length}`
        : 'Solo',
      1
    );
    if (shareSolo) void shareSoloRace(trackId, detail.recap.log);
    if (season && seasonRace !== null) {
      setSeason(recordResult(season, seasonRace, detail.recap.order, lastSavedRaceId));
      seasonRaceIndex = null;
      resultsSeasonLine.textContent = seasonResultLine(must(season, 'season'), seasonRace);
      el('resultsNextRaceBtn').hidden = isSeasonFinished(must(season, 'season'));
      resultsSeason.hidden = false;
    }
  }
  showResults(winner);
  if (detail?.moment) showFlag(document.body);
  if (!detail?.recap && mode === 'online') void saveOnlineRace(winner);
});
resultsRecapBtn.addEventListener('click', () => {
  if (lastSavedRaceId) navigate({ name: 'recap', id: lastSavedRaceId });
});

// The scene starts listening only after it is built: hand it the latest lobby state.
window.addEventListener('srp:scene-ready', () => {
  if (replayBar.current()) {
    replayBar.send();
    return;
  }
  if (mode !== 'online' || !backendSession || !lastLobby) return;
  window.dispatchEvent(
    new CustomEvent<BackendLobbyStateEventDetail>('srp:backend-lobby-state', {
      detail: { lobby: lastLobby, source: 'scene-ready', localPlayerId: backendSession.playerId }
    })
  );
});

// Keyboard shortcut next to the scene's F (forwardIndex overlay).
window.addEventListener('keydown', (event) => {
  const key = event.key.toLowerCase();
  if (
    (key !== 'c' && key !== 'm' && key !== 'p') ||
    event.ctrlKey ||
    event.metaKey ||
    event.altKey
  ) {
    return;
  }
  if (document.body.dataset.screen !== 'race' || isTypingTarget()) return;
  if (key === 'm') toggleMute();
  else if (key === 'p') toggleFps();
  else window.dispatchEvent(new Event('srp:toggle-cars-moves'));
});

window.addEventListener('beforeunload', () => {
  disconnectBackendSocket();
});

// A player who never picked a name gets a generated one, kept in `srp:name` (flagged `srp:name-auto`) so a reload keeps
// it. A guest who opens an invite with such a name is asked to pick one (#78).
let nameWasSaved = false;
try {
  const saved = window.localStorage.getItem('srp:name');
  if (saved) {
    homeName.value = saved;
    nameWasSaved = window.localStorage.getItem('srp:name-auto') !== '1';
  } else {
    homeName.value = defaultName;
    window.localStorage.setItem('srp:name', defaultName);
    window.localStorage.setItem('srp:name-auto', '1');
  }
} catch {
  homeName.value = defaultName;
}
// Wake a sleeping server in the background; its answer says which commit it runs.
const webVersion = { sha: __GIT_SHA__, date: __BUILD_DATE__, pr: __PREVIEW_PR__ };
let serverVersion: ServerVersion = null;
let offlineLine = 'The server does not answer: solo races work, online ones do not.';
const versionEl = document.getElementById('version') as HTMLButtonElement;
mountVersion(versionEl, webVersion, () => serverVersion);
void backendClient
  .health()
  .then((health) => (serverVersion = { sha: health.sha ?? 'unknown' }))
  .catch((error: unknown): ServerVersion => {
    if (error instanceof ServerUnreachableError) offlineLine = error.message;
    return 'offline';
  })
  .then((version) => {
    serverVersion = version;
    renderVersion(versionEl, webVersion, serverVersion);
    // unless something more precise is already being said
    if (version === 'offline' && statusLine.hidden) {
      setStatus(offlineLine);
      statusLine.title = backendApiBaseUrl;
    }
  });
window.setInterval(renderTurnTimer, 250);
mountHomeTrack(el('homeTrack'));
startRouter((route, source) => void handleRoute(route, source));
if (positionReady && currentRoute().name === 'home') {
  // The URL stays as it is, so a reload plays the same position again.
  soloRaceRequested = true;
  soloSettings.seed = urlSeed ?? freshSeed();
  void handleRoute({ name: 'soloRace' }, 'replace');
}
