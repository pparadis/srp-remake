import { expect, test } from '@playwright/test';
import {
  collectErrors,
  dismissGridSetup,
  playMyTurn,
  setLobbySettings,
  startRace,
  waitForRace
} from './support/game';

test.use({ viewport: { width: 1280, height: 800 } });
test.setTimeout(90_000);

const tid = (page: import('@playwright/test').Page, id: string) => page.getByTestId(id);

async function sandboxRace(page: import('@playwright/test').Page) {
  await page.goto('/?sandbox&seed=0');
  await expect(tid(page, 'home-quick')).toBeVisible();
  await tid(page, 'home-quick').click();
  await setLobbySettings(page, { bots: 2, laps: 3 });
  await startRace(page);
}

// E toggles edit mode; if it does not, say what the page looked like (a page without focus gets no key events).
async function pressE(page: import('@playwright/test').Page, banner: string) {
  await page.keyboard.press('e');
  try {
    await expect(tid(page, 'hud-banner')).toHaveText(banner);
  } catch (error) {
    const health = await page.evaluate(() => ({
      hasFocus: document.hasFocus(),
      visibility: document.visibilityState,
      activeElement: document.activeElement?.tagName
    }));
    throw new Error(`E did not switch the banner to "${banner}": ${JSON.stringify(health)}`, {
      cause: error
    });
  }
}

const snapshot = (page: import('@playwright/test').Page) =>
  page.evaluate(() => window.__srp!.state());

test('sandbox: drag a bot onto an offered cell, edit the move points, play on from there', async ({
  page
}) => {
  const errors = collectErrors(page);
  await sandboxRace(page);
  await expect(tid(page, 'sandbox-panel')).toBeVisible();
  await expect(tid(page, 'hud-banner')).toHaveText('Sandbox: editing - drag any car, E to play');

  // in edit mode the bots wait and the engine still shows what car 1 is offered
  const before = await snapshot(page);
  expect(before.activeCarId).toBe(1);
  const target = before.movement.validTargets.find((t) => !t.isPitTrigger)!;
  const drag = await page.evaluate(
    ({ cellId }) => {
      const srp = window.__srp!;
      return { from: srp.tokenScreenPos(2)!, to: srp.cellScreenPos(cellId)! };
    },
    { cellId: target.cellId }
  );
  await page.mouse.move(drag.from.x, drag.from.y);
  await page.mouse.down();
  await page.mouse.move(drag.to.x, drag.to.y, { steps: 8 });
  await page.mouse.up();

  // car 2 sits on that cell (no rules) and, grabbed, is the car to play; hand the turn back to car 1
  await expect
    .poll(async () => (await snapshot(page)).cars.find((c) => c.carId === 2)!.cellId)
    .toBe(target.cellId);
  expect((await snapshot(page)).activeCarId).toBe(2);
  await tid(page, 'sandbox-car').selectOption('1');
  await expect.poll(async () => (await snapshot(page)).activeCarId).toBe(1);
  // so car 1 is no longer offered that cell
  const after = await snapshot(page);
  expect(after.movement.validTargets.map((t) => t.cellId)).not.toContain(target.cellId);

  // only 3 move points left: no target costs more
  await tid(page, 'sandbox-budget').fill('3');
  await tid(page, 'sandbox-budget').press('Tab');
  await expect
    .poll(async () =>
      Math.max(...(await snapshot(page)).movement.validTargets.map((t) => t.moveSpend ?? 0))
    )
    .toBeLessThanOrEqual(3);

  // leave edit mode with the key and move normally from the edited position
  await page.locator('canvas').click({ position: { x: 5, y: 5 } }); // a click on the board takes the focus back from the panel
  // the game handles the click on its next frame: wait for the field to let go before pressing E
  await expect.poll(() => page.evaluate(() => document.activeElement?.tagName)).toBe('BODY');
  await pressE(page, 'Your turn - drag your car');
  await dismissGridSetup(page); // the setup is offered again when car 1 is back on the grid
  const mover = (await snapshot(page)).cars.find((c) => c.carId === 1)!.cellId;
  await playMyTurn(page);
  expect((await snapshot(page)).cars.find((c) => c.carId === 1)!.cellId).not.toBe(mover);

  await pressE(page, 'Sandbox: editing - drag any car, E to play');
  expect(errors).toEqual([]);
});

test('sandbox: a Copy debug position loads back, and it is refused when it does not fit', async ({
  page
}) => {
  await sandboxRace(page);
  const snap = await snapshot(page);
  const moved = {
    ...snap,
    cars: snap.cars.map((c) => (c.carId === 2 ? { ...c, cellId: 'Z20_L1_00', lapCount: 2 } : c))
  };
  await page.getByText('Load position').click();
  await tid(page, 'sandbox-load-text').fill(JSON.stringify(moved));
  await tid(page, 'sandbox-load').click();
  await expect
    .poll(async () => (await snapshot(page)).cars.find((c) => c.carId === 2)!.cellId)
    .toBe('Z20_L1_00');
  expect((await snapshot(page)).cars.find((c) => c.carId === 2)!.lapCount).toBe(2);

  await tid(page, 'sandbox-load-text').fill(JSON.stringify({ ...snap, cars: snap.cars.slice(1) }));
  await tid(page, 'sandbox-load').click();
  await expect(tid(page, 'hud-feed-list')).toContainText('Load refused');
  expect((await snapshot(page)).cars.find((c) => c.carId === 2)!.cellId).toBe('Z20_L1_00');
});

test('sandbox: dropping a car on another car swaps their places', async ({ page }) => {
  await sandboxRace(page);
  const cellOf = async (carId: number) =>
    (await snapshot(page)).cars.find((c) => c.carId === carId)!.cellId;
  const [one, three] = [await cellOf(1), await cellOf(3)];
  const drag = await page.evaluate(() => ({
    from: window.__srp!.tokenScreenPos(1)!,
    to: window.__srp!.tokenScreenPos(3)!
  }));
  await page.mouse.move(drag.from.x, drag.from.y);
  await page.mouse.down();
  await page.mouse.move(drag.to.x, drag.to.y, { steps: 8 });
  await page.mouse.up();
  await expect.poll(() => cellOf(1)).toBe(three);
  expect(await cellOf(3)).toBe(one);
});

// A token's grab area (36x20) does not turn with its car, so in a bend a neighbour's reaches over yours. A real press
// and drag says which car it finds.
test('a press on your car finds your car, under a neighbour whose grab area reaches over it', async ({
  page
}) => {
  await sandboxRace(page);
  const snap = await snapshot(page);
  const at: Record<number, string> = { 1: 'PIT_17', 2: 'Z09_L1_00', 3: 'Z20_L3_00' };
  const position = {
    ...snap,
    play: true,
    activeCarId: 1,
    cars: snap.cars.map((car) => ({ ...car, cellId: at[car.carId]! }))
  };
  await page.goto(`/?sandbox&seed=0&pos=${encodeURIComponent(btoa(JSON.stringify(position)))}`);
  await waitForRace(page);
  await dismissGridSetup(page);
  // on car 1's body, and inside both grab areas (world units, from the two cells)
  const press = await page.evaluate(() => {
    const me = window.__srp!.cellScreenPos('PIT_17')!;
    const unit = window.__srp!.view().zoom;
    return { x: me.x - 7 * unit, y: me.y + 9 * unit };
  });
  const car = () => page.evaluate(() => window.__srp!.tokenScreenPos(1)!);
  const before = await car();
  await page.mouse.move(press.x, press.y);
  await page.mouse.down();
  await page.mouse.move(press.x - 40, press.y - 40, { steps: 8 });
  expect((await car()).x, 'the car follows the mouse').toBeLessThan(before.x - 20);
  await page.mouse.up();
});

test('no sandbox without ?sandbox', async ({ page }) => {
  await page.goto('/?seed=0');
  await tid(page, 'home-quick').click();
  await setLobbySettings(page, { bots: 1, laps: 1 });
  await startRace(page);
  await expect(tid(page, 'hud-banner')).toHaveText('Your turn - drag your car');
  await expect(tid(page, 'sandbox-panel')).toHaveCount(0);
});
