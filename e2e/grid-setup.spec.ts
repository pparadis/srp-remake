import { expect, test, type Page } from '@playwright/test';
import { collectErrors, playMyTurn, quickRace, waitForRace } from './support/game';

test.use({ viewport: { width: 1280, height: 800 } });

// Needs a real browser: a journey through the scene, its menu and the HUD in one race.
type SetupButton = 'wing-minus' | 'fuel-minus' | 'compound-soft' | 'suggest' | 'confirm';

// The panel opens by itself on the first turn, with the three compounds and a fuel load (#148).
test('the grid setup opens by itself, picks a compound and a fuel load, and is not forced again', async ({
  page
}) => {
  const errors = collectErrors(page);
  await quickRace(page, { bots: 2, laps: 8, keepGridSetup: true });
  const press = async (name: 'setup' | SetupButton) => {
    if (name === 'setup') await page.getByTestId('hud-setup').click();
    else await page.getByTestId(`setup-${name}`).click();
  };
  const panel = page.getByTestId('setup-panel');
  const hudCompound = page.getByTestId('hud-compound');
  const budget = page.getByTestId('hud-budget');

  // the setup suggested for 8 laps: hard tires, the high wing and 75% fuel, which is heavy: 36 - 1 - 1
  await expect(hudCompound).toHaveText('HARD');
  await expect(page.getByTestId('hud-fuel')).toHaveText('Fuel 75%');
  await expect(budget).toHaveText('34 / 34');
  await expect(page.getByTestId('hud-pace')).toContainText('HEAVY');
  // nobody pressed Setup: the panel is already open
  await expect(panel).toBeVisible();
  // and it shows that setup as the current choice
  await expect(page.getByTestId('setup-compound-hard')).toHaveClass(/is-chosen/);
  await expect(page.getByTestId('setup-fuel')).toHaveText('75%');

  await press('compound-soft');
  await press('wing-minus'); // high -> medium
  await press('confirm');

  await expect(hudCompound).toHaveText('SOFT');
  await expect(page.getByTestId('hud-fuel')).toHaveText('Fuel 75%');
  await expect(budget).toHaveText('41 / 41'); // soft 42, heavy -1
  // closed, and it does not come back by itself; the Setup button still opens it
  await expect(panel).toBeHidden();
  await press('setup');
  await press('fuel-minus'); // 75 -> 70: not heavy
  await press('confirm');
  await expect(page.getByTestId('hud-fuel')).toHaveText('Fuel 70%');
  await expect(budget).toHaveText('42 / 42');
  await expect(page.getByTestId('hud-pace')).not.toContainText('HEAVY');

  // Suggested brings back the setup the car started on. Opened by an Enter held down: the repeats must not press
  // Confirm, and Tab stays out of the race behind the menu
  await page.getByTestId('hud-setup').focus();
  for (let i = 0; i < 3; i += 1) await page.keyboard.down('Enter');
  await page.keyboard.up('Enter');
  await expect(panel).toBeVisible();
  for (let i = 0; i < 12; i += 1) {
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => !!document.activeElement?.closest('#hud'))).toBe(false);
  }
  await press('suggest');
  await press('confirm');
  await expect(panel).toBeHidden();
  await expect(hudCompound).toHaveText('HARD');
  await expect(page.getByTestId('hud-fuel')).toHaveText('Fuel 75%');
  await expect(budget).toHaveText('34 / 34');

  await playMyTurn(page);
  await expect(page.getByTestId('hud-setup')).toBeHidden();
  expect(errors).toEqual([]);
});

// The reason the menu is DOM (#159): on a phone in landscape it used to sit under the HUD's top bar and under the turn
// banner. Now it is the topmost thing, inside the screen, and its last button is reachable.
test('grid setup on a phone in landscape: the menu is inside the screen and nothing draws over it', async ({
  page
}) => {
  await page.setViewportSize({ width: 874, height: 348 });
  const errors = collectErrors(page);
  await quickRace(page, { bots: 2, laps: 3, keepGridSetup: true });
  const card = page.locator('.setup-card');
  await expect(card).toBeVisible();
  const box = (await card.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(874);
  // two columns on a wide screen: it fits the 348 px height without scrolling
  expect(box.height).toBeLessThanOrEqual(348);
  // the stint lines give two numbers: they and the buttons stay inside the card, in portrait too
  for (const width of [390, 874]) {
    await page.setViewportSize({ width, height: 348 });
    expect(await card.evaluate((el) => el.scrollWidth - el.clientWidth), `${width} px wide`).toBe(
      0
    );
  }
  for (const id of ['setup-compound-soft', 'setup-confirm']) {
    const button = page.getByTestId(id);
    await button.scrollIntoViewIfNeeded();
    const b = (await button.boundingBox())!;
    const topmost = await page.evaluate(
      ([x, y]) => document.elementFromPoint(x!, y!)?.getAttribute('data-testid'),
      [b.x + b.width / 2, b.y + b.height / 2]
    );
    expect(topmost, `${id} is the topmost element at its centre`).toBe(id);
  }
  await page.getByTestId('setup-confirm').click();
  await expect(page.getByTestId('setup-panel')).toBeHidden();
  expect(errors).toEqual([]);
});

// The pit stop opens the same menu (#159). Needs a real browser: the box is tapped on the canvas, and the layout is
// what is checked, on a short landscape phone where it has to scroll with Confirm and Cancel staying in view.
test('a pit stop on a short phone screen: cancel puts the car back, confirm takes the stop', async ({
  browser
}) => {
  const context = await browser.newContext({
    viewport: { width: 667, height: 300 },
    hasTouch: true,
    isMobile: true
  });
  const page = await context.newPage();
  const errors = collectErrors(page);
  await quickRace(page, { bots: 1, laps: 3 });
  // car 1 in the pit lane, one move before its own box
  const snap = await page.evaluate(() => window.__srp!.state());
  const position = {
    ...snap,
    play: true,
    activeCarId: 1,
    cars: snap.cars.map((car) => (car.carId === 1 ? { ...car, cellId: 'PIT_04' } : car))
  };
  await page.goto(`/?sandbox&seed=0&pos=${encodeURIComponent(btoa(JSON.stringify(position)))}`);
  await waitForRace(page);
  const car = () => page.evaluate(() => window.__srp!.state().cars.find((c) => c.carId === 1)!);
  const panel = page.getByTestId('setup-panel');
  const stopOnBox = async () => {
    const box = await page.evaluate(() => window.__srp!.cellScreenPos('BOX_01')!);
    await page.touchscreen.tap(box.x, box.y);
    await page.getByTestId('hud-select-confirm').tap();
    await expect(panel).toBeVisible();
  };

  await stopOnBox();
  await expect(page.getByTestId('setup-title')).toHaveText('Pit stop');
  await expect(page.getByTestId('setup-body')).toContainText('lose 1 turn');
  // focusing Confirm on open scrolled it into view: measure from the top, where only sticking keeps the buttons on screen
  await panel.evaluate((el) => el.scrollTo(0, 0));
  for (const id of ['setup-confirm', 'setup-suggest', 'setup-cancel']) {
    const b = (await page.getByTestId(id).boundingBox())!;
    expect(b.height, `${id} tap target`).toBeGreaterThanOrEqual(44);
    expect(b.y + b.height, `${id} is on screen without scrolling`).toBeLessThanOrEqual(300);
  }
  await page.getByTestId('setup-cancel').tap();
  await expect(panel).toBeHidden();
  expect((await car()).cellId).toBe('PIT_04');

  await stopOnBox();
  await page.getByTestId('setup-compound-hard').tap();
  await page.getByTestId('setup-confirm').tap();
  await expect(panel).toBeHidden();
  await expect.poll(async () => (await car()).cellId).toBe('BOX_01');
  expect((await car()).setup.compound).toBe('hard');
  expect(errors).toEqual([]);
  await context.close();
});

// The server's lobby states, sent as the page events main.ts sends: car 1 is this page's, on turn `turnIndex`. `pit`:
// car 1 is one move before its box.
function serverLobby(page: Page, scenario: string, pit: boolean) {
  // The server's lobby: car 1 is this page's, on turn `turnIndex`.
  return (turnIndex: number, activeSeat: number, ended: boolean) =>
    page.evaluate(
      ({ turnIndex, activeSeat, ended, human, pit }) => {
        const state = window.__srp!.state();
        const cars = state.cars.map((car, seat) => ({
          ...car,
          cellId: pit && car.carId === 1 ? 'PIT_04' : car.cellId,
          seatIndex: seat,
          playerId: seat === 0 ? 'me' : human ? 'them' : null,
          ownerId: seat === 0 ? 'me' : 'them',
          isBot: seat === 1 && !human,
          moveCycle: { index: 0, spent: [0, 0, 0, 0, 0] },
          setupLocked: pit, // the pit cases: no grid setup offered over the board
          name: `Car ${car.carId}`
        }));
        window.dispatchEvent(
          new CustomEvent('srp:backend-lobby-state', {
            detail: {
              localPlayerId: 'me',
              lobby: {
                lobbyId: 'l',
                status: ended ? 'FINISHED' : 'IN_RACE',
                settings: { totalCars: 2, humanCars: human ? 2 : 1, botCars: human ? 0 : 1 },
                raceState: {
                  trackId: 'oval16_3lanes',
                  raceLaps: 3,
                  turnIndex,
                  activeSeatIndex: activeSeat,
                  winnerCarId: ended ? 2 : null,
                  seed: 0,
                  cars
                }
              }
            }
          })
        );
      },
      { turnIndex, activeSeat, ended, human: scenario === 'the turn passes to a human', pit }
    );
}

async function endTurn(send: ReturnType<typeof serverLobby>, scenario: string) {
  if (scenario === 'race ends') await send(1, 0, true);
  else if (scenario === 'the turn comes round again') await send(3, 0, false);
  else await send(2, 1, false);
}

// Online the turn can end, or the race finish, with the pit menu (or the grid setup menu) open. Needs a real browser: what is checked is where the
// scene draws the car tokens. The server's states are sent as the page events main.ts sends, so no timer is waited out.
for (const scenario of [
  'the turn passes to the bot',
  'the turn passes to a human',
  'the turn comes round again', // a dropped connection: the states in between never arrived
  'race ends'
]) {
  test(`a grid setup menu open when ${scenario}: it closes and the race screen works`, async ({
    page
  }) => {
    const errors = collectErrors(page);
    await quickRace(page, { bots: 1, laps: 3 });
    const send = serverLobby(page, scenario, false);
    const panel = page.getByTestId('setup-panel');
    await send(1, 0, false);
    await page.getByTestId('hud-setup').click();
    await expect(panel).toBeVisible();

    await send(1, 0, false); // the same turn again: the menu stays
    await expect(panel).toBeVisible();
    await endTurn(send, scenario);
    await expect(panel).toBeHidden();
    await expect(page.locator('#screen-race')).not.toHaveAttribute('inert');
    if (scenario !== 'race ends') {
      await expect(page.getByTestId('hud-toast')).toHaveText('Turn over: setup menu closed');
      // back on turn before the first move: the car can be dragged, and the menu opens again and stays
      await send(5, 0, false);
      const probe = () => page.evaluate(() => window.__srp!.pointerProbe().draggableCarIds);
      expect(await probe()).toEqual([1]);
      await page.getByTestId('hud-setup').click();
      await send(5, 0, false);
      await expect(panel).toBeVisible();
      await page.getByTestId('setup-cancel').click();
      await expect(panel).toBeHidden();
    }
    expect(errors).toEqual([]);
  });

  test(`a pit menu open when ${scenario}: it closes and every car is where the server says`, async ({
    page
  }) => {
    const errors = collectErrors(page);
    await quickRace(page, { bots: 1, laps: 3 });
    const snap = await page.evaluate(() => window.__srp!.state());
    const position = {
      ...snap,
      play: true,
      activeCarId: 1,
      cars: snap.cars.map((car) => (car.carId === 1 ? { ...car, cellId: 'PIT_04' } : car))
    };
    await page.goto(`/?sandbox&seed=0&pos=${encodeURIComponent(btoa(JSON.stringify(position)))}`);
    await waitForRace(page);

    const send = serverLobby(page, scenario, true);
    await send(1, 0, false);
    const panel = page.getByTestId('setup-panel');
    const box = await page.evaluate(() => window.__srp!.cellScreenPos('BOX_01')!);
    await page.mouse.click(box.x, box.y);
    await page.getByTestId('hud-select-confirm').click();
    await expect(panel).toBeVisible();

    await send(1, 0, false); // the same turn again (a chat, a reconnect): the menu stays
    await expect(panel).toBeVisible();
    await endTurn(send, scenario);
    await expect(panel).toBeHidden();
    const toast = page.getByTestId('hud-toast');
    if (scenario !== 'race ends') await expect(toast).toHaveText('Turn over: pit menu closed');
    const off = await page.evaluate(() =>
      window.__srp!.state().cars.map((car) => {
        const token = window.__srp!.tokenScreenPos(car.carId)!;
        const cell = window.__srp!.cellScreenPos(car.cellId)!;
        return Math.round(Math.hypot(token.x - cell.x, token.y - cell.y));
      })
    );
    expect(off, 'each car token is on its cell').toEqual([0, 0]);
    expect(errors).toEqual([]);
  });
}

// Leaving the race takes the menu with it.
test('leaving the race with the pit menu open leaves nothing behind', async ({ page }) => {
  const errors = collectErrors(page);
  await quickRace(page, { bots: 1, laps: 3 });
  const snap = await page.evaluate(() => window.__srp!.state());
  const position = {
    ...snap,
    play: true,
    activeCarId: 1,
    cars: snap.cars.map((car) => (car.carId === 1 ? { ...car, cellId: 'PIT_04' } : car))
  };
  await page.goto(`/?sandbox&seed=0&pos=${encodeURIComponent(btoa(JSON.stringify(position)))}`);
  await waitForRace(page);
  const box = await page.evaluate(() => window.__srp!.cellScreenPos('BOX_01')!);
  await page.mouse.click(box.x, box.y);
  await page.getByTestId('hud-select-confirm').click();
  await expect(page.getByTestId('setup-panel')).toBeVisible();
  page.on('dialog', (dialog) => void dialog.accept());
  await page.goBack();
  await expect(page.getByTestId('setup-panel')).toHaveCount(0);
  expect(errors).toEqual([]);
});
