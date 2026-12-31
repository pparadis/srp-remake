// The screens and the sizes they are checked at. See the race-hud guide.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import {
  createLobby,
  gotoHome,
  joinByInvite,
  nextMover,
  playMyTurn,
  playUntilFinished,
  quickRace,
  startRace,
  waitForRace
} from '../../e2e/support/game';
import { EXCEPTIONS } from './exceptions';
import { measure, type Measure, type Problem } from './measure';
import type { Found } from './reporter';

const OUT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'out');

interface Size {
  width: number;
  height: number;
  touch: boolean;
  /** Pretended by Chromium only: WebKit has no way to. */
  safe: Measure['safe'];
}

function size(width: number, height: number, touch: boolean, sides = 0, bottom = 0): Size {
  return { width, height, touch, safe: { top: 0, right: sides, bottom, left: sides } };
}

const SIZES: Record<string, Size> = {
  '320x568': size(320, 568, true),
  '360x640': size(360, 640, true),
  '390x664': size(390, 664, true),
  '667x331': size(667, 331, true),
  '844x340': size(844, 340, true, 47, 21),
  '874x288': size(874, 288, true, 62, 21),
  '932x380': size(932, 380, true, 59, 21),
  '768x1024': size(768, 1024, true),
  '820x1180': size(820, 1180, true),
  '1024x700': size(1024, 700, false),
  '1280x720': size(1280, 720, false),
  '1920x1080': size(1920, 1080, false)
};

const UPRIGHT = ['320x568', '360x640', '390x664'];
/** The race screen is landscape-only on a phone. */
const RACE = Object.keys(SIZES).filter((s) => !UPRIGHT.includes(s));
const PAGE = Object.keys(SIZES);

const SMALL = 'oval16_3lanes';
const BIG = 'oval32_3lanes';

interface Screen {
  /** Every size the screen exists at (a full run), and those of a default run in each browser. */
  all: string[];
  chromium: string[];
  webkit?: string[];
  open: (shot: Shot) => Promise<void>;
}

/** One screen at one size: where it saves its pictures and collects its problems. */
class Shot {
  private readonly seen = new Set<string>();
  private pictures = 0;
  readonly problems: Found[] = [];
  readonly page: Page;
  readonly size: Size;
  readonly info: TestInfo;
  readonly name: string;

  constructor(page: Page, size: Size, info: TestInfo, name: string) {
    this.page = page;
    this.size = size;
    this.info = info;
    this.name = name;
  }

  /** Measures what is up now. A picture is kept for the first state and for every state with a new problem. */
  async check(
    state: string,
    opts: Partial<Pick<Measure, 'root' | 'card'>> & { board?: boolean } = {}
  ) {
    const { board = false, root = 'body', card } = opts;
    await this.page.evaluate(() => document.fonts.ready);
    const track = await this.page.evaluate(async () => {
      const srp = window.__srp;
      if (!srp) return { cells: [], moves: [] };
      const data = await (await fetch(`/tracks/${srp.state().trackId}.json`)).json();
      const at = (id: string) => ({ id, ...srp.cellScreenPos(id)! });
      return {
        cells: (data.cells as { id: string }[]).map((c) => at(c.id)),
        moves: srp.status().canControl
          ? srp.state().movement.validTargets.map((t) => at(t.cellId))
          : []
      };
    });
    const picture = path.join(
      OUT,
      this.info.project.name,
      `${this.name.replaceAll(' ', '-')}${this.pictures ? `-${this.pictures}` : ''}.png`
    );
    // before measuring: measuring scrolls the controls of a long page into view
    const image = await this.page.screenshot({ scale: 'css', fullPage: !board && !card });
    // the lobby and the setup menu scroll inside themselves, so a full page picture stops at the fold
    const scrolled =
      !board &&
      !card &&
      (await this.page.evaluate(() => {
        const long = [...document.querySelectorAll('*')].filter(
          (el) =>
            el.scrollHeight > el.clientHeight + 40 &&
            /auto|scroll/.test(getComputedStyle(el).overflowY)
        );
        for (const el of long) el.scrollTop = el.scrollHeight;
        return long.length > 0;
      }));
    const end = scrolled ? await this.page.screenshot({ scale: 'css' }) : null;
    const insets = this.info.project.name === 'chromium';
    const found = await this.page.evaluate(measure, {
      root,
      touch: this.size.touch,
      safe: insets ? this.size.safe : { top: 0, right: 0, bottom: 0, left: 0 },
      cells: board ? track.cells : [],
      moves: track.moves,
      ...(card ? { card } : {})
    });
    const fresh = found.filter((p) => this.isNew(p));
    if (this.pictures === 0 || fresh.length > 0) {
      const { writeFile, mkdir } = await import('node:fs/promises');
      await mkdir(path.dirname(picture), { recursive: true });
      await writeFile(picture, image);
      if (end) await writeFile(picture.replace('.png', '-end.png'), end);
      if (this.pictures === 0) {
        this.info.annotations.push({ type: 'picture', description: picture });
      }
      this.pictures += 1;
    }
    for (const p of fresh) this.report(p, state, picture);
  }

  report(p: Problem, state: string, picture?: string) {
    this.problems.push({
      what: `${p.kind}: ${p.element}`,
      numbers: `${p.numbers} (${state})`,
      picture: picture ? path.relative(process.cwd(), picture) : ''
    });
  }

  /** Not an exception, and not told yet for this screen (the same element, the same kind of trouble). */
  private isNew(p: Problem) {
    const key = `${p.kind} ${p.element}`;
    if (this.seen.has(key)) return false;
    this.seen.add(key);
    return !EXCEPTIONS.some((e) => e.kind === p.kind && e.element.test(p.element));
  }
}

function tid(page: Page, id: string) {
  return page.getByTestId(id);
}

async function tap(shot: Shot, at: { x: number; y: number }) {
  if (shot.size.touch) await shot.page.touchscreen.tap(at.x, at.y);
  else await shot.page.mouse.click(at.x, at.y);
}

type Snapshot = ReturnType<NonNullable<Window['__srp']>['state']>;
const snapshots = new Map<string, Snapshot>();

/** A race with car 1 to move from a position the check chooses (the sandbox, its panel hidden). */
async function position(
  shot: Shot,
  track: string,
  cars: Record<number, Partial<Snapshot['cars'][number]>>
) {
  const { page } = shot;
  let snap = snapshots.get(track);
  if (!snap) {
    await quickRace(page, { bots: 2, laps: 3, track });
    snap = await page.evaluate(() => window.__srp!.state());
    snapshots.set(track, snap);
  }
  const state = {
    ...snap,
    play: true,
    activeCarId: 1,
    cars: snap.cars.map((car) => ({ ...car, ...cars[car.carId] }))
  };
  const pos = encodeURIComponent(Buffer.from(JSON.stringify(state)).toString('base64'));
  await page.goto(`/?sandbox&seed=0&pos=${pos}`);
  await waitForRace(page);
  // a position the page did not take would be measured as an ordinary race, and pass
  const cells = await page.evaluate(() => window.__srp!.state().cars.map((c) => c.cellId));
  expect(cells, 'the sandbox position').toEqual(state.cars.map((c) => c.cellId));
  await page.addStyleTag({ content: '.sandbox-panel { display: none !important }' });
  await page.evaluate(() => window.dispatchEvent(new Event('resize')));
  await page.waitForTimeout(300);
}

/** The lane 2 cell furthest to each side of the board: a car there has its moves along that edge. */
async function sideCells(page: Page, track: string) {
  return page.evaluate(async (id) => {
    const data = await (await fetch(`/tracks/${id}.json`)).json();
    const lane = (data.cells as { id: string; pos: { x: number; y: number } }[]).filter((c) =>
      /_L2_/.test(c.id)
    );
    const mid = (k: 'x' | 'y') =>
      (Math.min(...lane.map((c) => c.pos[k])) + Math.max(...lane.map((c) => c.pos[k]))) / 2;
    const far = (k: 'x' | 'y', sign: number) => {
      const other = k === 'x' ? 'y' : 'x';
      return [...lane].sort(
        (a, b) =>
          sign * (b.pos[k] - a.pos[k]) ||
          Math.abs(a.pos[other] - mid(other)) - Math.abs(b.pos[other] - mid(other))
      )[0]!.id;
    };
    return { bottom: far('y', 1), top: far('y', -1), right: far('x', 1), left: far('x', -1) };
  }, track);
}

/** The card of a move, tapped and dragged, to the move nearest each edge of the screen from four places. */
async function cards(shot: Shot, track: string) {
  const { page } = shot;
  // some thirty cards, at one picture each: 2 minutes are not enough on a big window with software WebGL
  shot.info.setTimeout(300_000);
  await position(shot, track, {});
  const sides = await sideCells(page, track);
  for (const [side, cellId] of Object.entries(sides)) {
    // in the tow: the card's longest text but for a push past
    await position(shot, track, {
      1: { cellId, draftTurns: 2 },
      2: { cellId: 'BOX_02' },
      3: { cellId: 'BOX_03' }
    });
    const { car, edges } = await page.evaluate(() => {
      const srp = window.__srp!;
      const moves = srp
        .state()
        .movement.validTargets.map((t) => ({ id: t.cellId, ...srp.cellScreenPos(t.cellId)! }));
      const by = (f: (m: (typeof moves)[number]) => number) =>
        [...moves].sort((a, b) => f(a) - f(b))[0];
      const found = [by((m) => m.x), by((m) => -m.x), by((m) => m.y), by((m) => -m.y)];
      return {
        car: srp.tokenScreenPos(1)!,
        edges: found.filter((m, i) => m && found.findIndex((o) => o?.id === m.id) === i)
      };
    });
    for (const move of edges) {
      await tap(shot, move!);
      await expect(tid(page, 'hud-select')).toBeVisible();
      await shot.check(`${side} of the track, tapped ${move!.id}`, {
        card: '[data-testid=hud-select]'
      });
      await tid(page, 'hud-select-cancel').click();
      await expect(tid(page, 'hud-select')).toBeHidden();
      await page.mouse.move(car.x, car.y);
      await page.waitForTimeout(150);
      await page.mouse.down();
      await page.mouse.move(move!.x, move!.y, { steps: 6 });
      await page.waitForTimeout(200);
      await shot.check(`${side} of the track, dragged to ${move!.id}`, {
        card: '[data-testid=hud-tooltip]'
      });
      await page.mouse.move(car.x, car.y, { steps: 6 });
      await page.mouse.up();
    }
  }
}

async function board(shot: Shot, track: string) {
  await quickRace(shot.page, { bots: 3, laps: 3, track });
  await shot.check('first turn', { board: true });
}

/** In the pit lane right behind another car: Skip turn is the move. */
async function boxed(shot: Shot, track: string) {
  await position(shot, track, {
    1: { cellId: 'PIT_01' },
    2: { cellId: 'PIT_02', isBot: false }
  });
  await expect(tid(shot.page, 'hud-skip')).toBeEnabled();
  await shot.check('boxed in', { board: true });
}

/** Plays a one-lap race to its end, in a window any size can play in, then shows it at the size asked for. */
async function finishRace(shot: Shot) {
  const { page, size } = shot;
  await page.setViewportSize({ width: 1280, height: 720 });
  await quickRace(page, { bots: 1, laps: 1 });
  await playUntilFinished(page);
  await expect(tid(page, 'results')).toBeVisible();
  await page.setViewportSize(size);
}

/**
 * Two players and three bots with a turn timer: over several turns the turn panel stays where it is (once may it go
 * to the bottom of the board) and the track keeps its size.
 */
async function online(shot: Shot) {
  const { page: host } = shot;
  const context = await host.context().browser()!.newContext();
  const guest = await context.newPage();
  const pages = { host, guest };
  const invite = await createLobby(host, { bots: 3, laps: 4, timer: 120 });
  await joinByInvite(guest, invite);
  await startRace(host);
  await waitForRace(guest);
  const trackWidth = (page: Page) =>
    page.evaluate(async () => {
      const data = await (await fetch('/tracks/oval16_3lanes.json')).json();
      const x = (data.cells as { id: string }[]).map((c) => window.__srp!.cellScreenPos(c.id)!.x);
      return Math.round(Math.max(...x) - Math.min(...x));
    });
  const widths = { host: [await trackWidth(host)], guest: [await trackWidth(guest)] };
  // every frame, so that a panel that goes and comes back within 50 ms is seen
  for (const page of Object.values(pages)) {
    await page.evaluate(() => {
      const seen: number[] = [];
      Object.assign(window, { panelY: seen });
      const watch = () => {
        const r = document.querySelector('[data-testid=hud-banner]')?.getBoundingClientRect();
        // a chip coming or going shifts the centred panel by less than this
        if (r && r.height > 0 && Math.abs(r.y - (seen.at(-1) ?? -999)) > 60) seen.push(r.y);
        requestAnimationFrame(watch);
      };
      watch();
    });
  }
  for (let turn = 0; turn < 8; turn += 1) {
    const mover = await nextMover([host, guest]);
    expect(mover, `a mover for turn ${turn + 1}`).not.toBeNull();
    await playMyTurn(mover!);
    widths.host.push(await trackWidth(host));
    widths.guest.push(await trackWidth(guest));
  }
  await nextMover([host, guest]);
  for (const who of ['host', 'guest'] as const) {
    const ys = await pages[who].evaluate(() =>
      (window as unknown as { panelY: number[] }).panelY.map(Math.round)
    );
    if (ys.length > 2) {
      shot.report(
        {
          kind: 'moved',
          element: 'turn panel',
          numbers: `${ys.length - 1} jumps, y ${ys.slice(0, 8).join(' > ')}`
        },
        `${who}, 8 turns`
      );
    }
    const [low, high] = [Math.min(...widths[who]), Math.max(...widths[who])];
    if (high - low > high * 0.02) {
      shot.report(
        { kind: 'resized', element: 'track', numbers: `width ${low} to ${high} px` },
        `${who}, 8 turns`
      );
    }
  }
  await shot.check('after 8 turns', { board: true });
  await context.close();
}

const SCREENS: Record<string, Screen> = {
  home: {
    all: PAGE,
    chromium: ['320x568', '667x331', '768x1024', '1280x720'],
    webkit: ['390x664'],
    open: async (shot) => {
      await gotoHome(shot.page);
      await shot.check('home');
    }
  },
  setup: {
    all: PAGE,
    chromium: ['320x568', '667x331', '768x1024', '1280x720'],
    webkit: ['390x664'],
    open: async (shot) => {
      await gotoHome(shot.page);
      await tid(shot.page, 'home-quick').click();
      await expect(tid(shot.page, 'lobby-start')).toBeVisible();
      await shot.check('race setup');
    }
  },
  lobby: {
    all: PAGE,
    chromium: ['320x568', '667x331', '768x1024', '1280x720'],
    webkit: ['390x664'],
    open: async (shot) => {
      await createLobby(shot.page, { bots: 3 });
      await shot.check('lobby');
    }
  },
  race: {
    all: RACE,
    chromium: ['667x331', '874x288', '932x380', '768x1024', '1024x700', '1280x720'],
    webkit: ['844x340', '768x1024'],
    open: (shot) => board(shot, SMALL)
  },
  'race-big': {
    all: RACE,
    chromium: ['667x331', '874x288', '932x380', '768x1024', '1024x700', '1280x720'],
    webkit: ['844x340', '768x1024'],
    open: (shot) => board(shot, BIG)
  },
  card: {
    all: RACE,
    chromium: ['667x331', '874x288'],
    webkit: ['844x340'],
    open: (shot) => cards(shot, SMALL)
  },
  'card-big': {
    all: RACE,
    chromium: ['874x288'],
    open: (shot) => cards(shot, BIG)
  },
  boxed: {
    all: RACE,
    chromium: ['667x331', '768x1024', '1024x700'],
    open: (shot) => boxed(shot, SMALL)
  },
  'boxed-big': {
    all: RACE,
    chromium: ['667x331', '768x1024', '1024x700'],
    open: (shot) => boxed(shot, BIG)
  },
  chips: {
    all: RACE,
    chromium: ['667x331', '1024x700'],
    open: async (shot) => {
      // in the tow, worn and nearly dry: every chip at once
      await position(shot, SMALL, {
        1: { cellId: 'Z05_L1_00', draftTurns: 2, tire: 12, fuel: 8 },
        2: { cellId: 'Z07_L1_00' }
      });
      await expect(shot.page.locator('.hud-draft')).toBeVisible();
      await shot.check('every chip', { board: true });
    }
  },
  grid: {
    all: RACE,
    chromium: ['667x331', '768x1024'],
    open: async (shot) => {
      await quickRace(shot.page, { bots: 2, laps: 3, keepGridSetup: true });
      await expect(tid(shot.page, 'setup-panel')).toBeVisible();
      await shot.check('grid setup', { root: '[data-testid=setup-panel]' });
    }
  },
  pit: {
    all: RACE,
    chromium: ['667x331', '768x1024'],
    open: async (shot) => {
      const { page } = shot;
      await position(shot, SMALL, { 1: { cellId: 'PIT_01', tire: 30, fuel: 30 } });
      const box = await page.evaluate(() => {
        const stop = window.__srp!.state().movement.validTargets.find((t) => t.isPitTrigger)!;
        return window.__srp!.cellScreenPos(stop.cellId)!;
      });
      await tap(shot, box);
      await tid(page, 'hud-select-confirm').click();
      await expect(tid(page, 'setup-panel')).toBeVisible();
      await shot.check('pit stop', { root: '[data-testid=setup-panel]' });
    }
  },
  menu: {
    all: RACE,
    chromium: ['667x331', '768x1024', '1280x720'],
    open: async (shot) => {
      await quickRace(shot.page, { bots: 2, laps: 3 });
      await tid(shot.page, 'hud-menu-toggle').click();
      // the root of `check` is on the page whether it opened or not
      await expect(tid(shot.page, 'hud-mute')).toBeVisible();
      await shot.check('menu', { root: '[data-testid=hud-menu]' });
    }
  },
  standings: {
    all: RACE,
    chromium: ['667x331', '768x1024', '1280x720'],
    open: async (shot) => {
      await quickRace(shot.page, { bots: 10, laps: 3 });
      await tid(shot.page, 'hud-drawer-toggle').click();
      await expect(tid(shot.page, 'hud-standings')).toBeVisible();
      await shot.check('standings', { root: '.hud-right' });
    }
  },
  results: {
    all: RACE,
    chromium: ['667x331', '1280x720'],
    open: async (shot) => {
      await finishRace(shot);
      await shot.check('results', { root: '#results' });
    }
  },
  recap: {
    all: PAGE,
    chromium: ['390x664', '768x1024'],
    open: async (shot) => {
      await finishRace(shot);
      await tid(shot.page, 'results-recap').evaluate((el: HTMLElement) => el.click());
      await expect(tid(shot.page, 'recap-page').locator('h1')).toBeVisible();
      await shot.check('recap', { root: '#screen-recap' });
    }
  },
  online: {
    all: RACE,
    chromium: ['768x1024', '1024x700'],
    open: online
  }
};

// SCREEN and SIZE pick from everything (SIZE=844x340 npm run check:screens); else a default run, or FULL=1.
const { SCREEN, SIZE, FULL } = process.env;

for (const [sizeName, s] of Object.entries(SIZES)) {
  test.describe(sizeName, () => {
    test.use({
      viewport: { width: s.width, height: s.height },
      hasTouch: s.touch,
      isMobile: s.touch,
      deviceScaleFactor: s.touch ? 2 : 1
    });
    for (const [screenName, screen] of Object.entries(SCREENS)) {
      if (!screen.all.includes(sizeName)) continue;
      if ((SCREEN && screenName !== SCREEN) || (SIZE && sizeName !== SIZE)) continue;
      test(`${screenName} ${sizeName}`, async ({ page, browserName }, info) => {
        const picked =
          FULL || SCREEN || SIZE || screen[browserName as 'chromium']?.includes(sizeName);
        test.skip(!picked, 'not in a default run');
        if (browserName === 'chromium') {
          const cdp = await page.context().newCDPSession(page);
          await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: s.safe });
        }
        const shot = new Shot(page, s, info, `${screenName} ${sizeName}`);
        try {
          await screen.open(shot);
          info.annotations.push({ type: 'done' });
        } finally {
          for (const p of shot.problems) {
            info.annotations.push({ type: 'problem', description: JSON.stringify(p) });
          }
        }
        expect(shot.problems.length, 'problems').toBe(0);
      });
    }
  });
}
