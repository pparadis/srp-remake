import { expect, test, type Page } from '@playwright/test';
import { collectErrors, playMyTurn, quickRace, waitForRace } from './support/game';

test.use({ viewport: { width: 1280, height: 800 } });

// Needs a real browser: the Setup button is a canvas object, pressed with the real mouse; the menu it opens is DOM
// (#159), so it is clicked by test id.
type SetupButton = 'wing-minus' | 'fuel-minus' | 'compound-soft' | 'suggest' | 'confirm';

async function pressSetup(page: Page) {
  const pos = await page.evaluate(() => window.__srp!.uiButtonPos('setup'));
  expect(pos, 'the Setup button is on screen').not.toBeNull();
  await page.mouse.click(pos!.x, pos!.y);
}

// The panel opens by itself on the first turn, with the three compounds and a fuel load (#148).
test('the grid setup opens by itself, picks a compound and a fuel load, and is not forced again', async ({
  page
}) => {
  const errors = collectErrors(page);
  await quickRace(page, { bots: 2, laps: 3, keepGridSetup: true });
  const press = async (name: 'setup' | SetupButton) => {
    if (name === 'setup') await pressSetup(page);
    else await page.getByTestId(`setup-${name}`).click();
  };
  const panel = page.getByTestId('setup-panel');
  const hudCompound = page.getByTestId('hud-compound');
  const budget = page.getByTestId('hud-budget');

  // dealt medium tires and 95% fuel, which is heavy: 39 - 1
  await expect(hudCompound).toHaveText('MED');
  await expect(page.getByTestId('hud-fuel')).toHaveText('Fuel 95%');
  await expect(budget).toHaveText('38 / 38');
  await expect(page.getByTestId('hud-pace')).toContainText('HEAVY');
  // nobody pressed Setup: the panel is already open
  await expect(panel).toBeVisible();

  await press('compound-soft');
  await press('fuel-minus');
  await press('fuel-minus'); // 95 -> 85, still heavy
  await press('confirm');

  await expect(hudCompound).toHaveText('SOFT');
  await expect(page.getByTestId('hud-fuel')).toHaveText('Fuel 85%');
  await expect(budget).toHaveText('41 / 41'); // soft 42, heavy -1
  // closed, and it does not come back by itself; the Setup button still opens it
  await expect(panel).toBeHidden();
  await press('setup');
  await press('fuel-minus');
  await press('fuel-minus');
  await press('fuel-minus'); // 85 -> 70: not heavy
  await press('confirm');
  await expect(page.getByTestId('hud-fuel')).toHaveText('Fuel 70%');
  await expect(budget).toHaveText('42 / 42');
  await expect(page.getByTestId('hud-pace')).not.toContainText('HEAVY');

  // Suggested fills the panel with the bots' pick; confirming it is a legal setup
  await press('setup');
  await press('suggest');
  await press('confirm');
  await expect(panel).toBeHidden();

  await playMyTurn(page);
  await expect.poll(() => page.evaluate(() => window.__srp!.uiButtonPos('setup'))).toBeNull();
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
    viewport: { width: 667, height: 320 },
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
  for (const id of ['setup-confirm', 'setup-suggest', 'setup-cancel']) {
    const b = (await page.getByTestId(id).boundingBox())!;
    expect(b.height, `${id} tap target`).toBeGreaterThanOrEqual(44);
    expect(b.y + b.height, `${id} is on screen without scrolling`).toBeLessThanOrEqual(320);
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
