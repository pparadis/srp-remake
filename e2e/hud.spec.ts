import { expect, test } from '@playwright/test';
import { onCi, quickRace, waitForRace } from './support/game';

// Pixels and layout only: what the HUD shows is checked without a browser, from a real race
// (src/game/race/race_session.test.ts, src/ui/hud_session.test.ts).

test.use({ viewport: { width: 1280, height: 800 } });
test.setTimeout(90_000);

const tid = (page: import('@playwright/test').Page, id: string) => page.getByTestId(id);

test("the game draws no large texture per frame: the grass is the page's CSS background (#79)", async ({
  page
}) => {
  // Firefox on a real display fell to 9 fps with a 4000x3000 tileSprite redrawn every frame; Chromium and headless
  // Firefox did not show it, so guard the cause instead of the frame rate.
  await page.addInitScript(() => {
    const draw = CanvasRenderingContext2D.prototype.drawImage;
    (window as unknown as { __maxDrawPx: number }).__maxDrawPx = 0;
    CanvasRenderingContext2D.prototype.drawImage = function (
      this: CanvasRenderingContext2D,
      ...args: unknown[]
    ) {
      const source = args[0] as { width?: number; height?: number };
      const px = (source.width ?? 0) * (source.height ?? 0);
      const w = window as unknown as { __maxDrawPx: number };
      if (px > w.__maxDrawPx) w.__maxDrawPx = px;
      return (draw as (...a: unknown[]) => void).apply(this, args);
    } as typeof draw;
  });
  await quickRace(page, { bots: 1, laps: 1 });
  await page.waitForTimeout(500);
  const maxPx = await page.evaluate(
    () => (window as unknown as { __maxDrawPx: number }).__maxDrawPx
  );
  expect(maxPx).toBeGreaterThan(0);
  expect(maxPx, 'largest canvas or image drawn in one drawImage').toBeLessThan(2_000_000);
  expect(
    await page.locator('#app').evaluate((el) => getComputedStyle(el).backgroundImage)
  ).toContain('repeating-linear-gradient');
});

test('race screen with the HUD looks right', async ({ page }) => {
  test.skip(!onCi, 'pixel baselines are checked on CI only');
  // chromium on a fixed viewport only; baselines are not shared across OSes
  await quickRace(page, { bots: 0, laps: 1 });
  await page.evaluate(() => window.__srp!.freezeAnimations());
  await page.mouse.move(640, 790);
  await expect(page.getByTestId('race-canvas').locator('..')).toHaveScreenshot('race-hud.png', {
    animations: 'disabled',
    timeout: 20_000
  });
});

for (const size of [
  { width: 1280, height: 800 },
  { width: 1024, height: 700 }
]) {
  test(`HUD stays clear of the track with 11 cars at ${size.width}x${size.height}`, async ({
    page
  }) => {
    await page.setViewportSize(size);
    await quickRace(page, { bots: 10, laps: 1 });
    await expect(page.getByTestId('hud-feed')).toHaveAttribute('open', ''); // the feed starts open = largest HUD
    await expect(tid(page, 'hud-standing-row')).toHaveCount(11);
    await expect(tid(page, 'tower-car')).toHaveCount(11);
    await expect(tid(page, 'status-line')).toBeHidden();

    const track = await page.evaluate(async () => {
      const data = await (await fetch('/tracks/oval16_3lanes.json')).json();
      const pts = (data.cells as { id: string }[]).map((c) => window.__srp!.cellScreenPos(c.id)!);
      const xs = pts.map((p) => p.x);
      const ys = pts.map((p) => p.y);
      return { l: Math.min(...xs), r: Math.max(...xs), t: Math.min(...ys), b: Math.max(...ys) };
    });
    // the full table opens too, in the column of the feed
    await tid(page, 'hud-drawer-toggle').click();
    for (const id of ['hud-card', 'hud-tower', 'hud-standings', 'hud-feed', 'hud-drawer-toggle']) {
      const box = (await tid(page, id).boundingBox())!;
      const apart =
        box.x + box.width <= track.l ||
        box.x >= track.r ||
        box.y + box.height <= track.t ||
        box.y >= track.b;
      expect(apart, `${id} ${JSON.stringify(box)} vs track ${JSON.stringify(track)}`).toBe(true);
    }
  });
}

// A tablet held upright, and a narrow window (review of #366): the big oval ran under the tower, and Skip turn lay on
// moves. Which texts fit in which infield is in layout.test.ts, the track's own size in camera_view.test.ts.
test('no part of the HUD lies on a cell: the big oval on a tablet, the small one in a narrow window', async ({
  page
}) => {
  for (const { size, trackId } of [
    { size: { width: 768, height: 1024 }, trackId: 'oval32_3lanes' },
    { size: { width: 900, height: 700 }, trackId: 'oval16_3lanes' }
  ]) {
    await page.setViewportSize(size);
    const cars = ['Z05_L1_00', 'Z07_L1_00', 'Z12_L2_00'].map((cellId, i) => ({
      carId: i + 1,
      cellId,
      lapCount: 1,
      tire: 60,
      fuel: 50,
      isBot: i > 0,
      state: 'ACTIVE',
      pitTurnsRemaining: 0,
      pitServiced: false,
      draftTurns: 2,
      setup: { compound: 'medium', psi: { fl: 23, fr: 23, rl: 21, rr: 21 } }
    }));
    const position = { trackId, raceLaps: 5, activeCarId: 1, play: true, cars };
    await page.goto(`/?sandbox&seed=0&pos=${encodeURIComponent(btoa(JSON.stringify(position)))}`);
    await waitForRace(page);
    await expect(tid(page, 'hud-draft')).toBeVisible();
    const covered = () =>
      page.evaluate(async (id) => {
        const data = await (await fetch(`/tracks/${id}.json`)).json();
        return (data.cells as { id: string }[])
          .map((c) => c.id)
          .filter((cellId) => {
            const p = window.__srp!.cellScreenPos(cellId)!;
            return !(document.elementFromPoint(p.x, p.y) instanceof HTMLCanvasElement);
          });
      }, trackId);
    const label = `${trackId} at ${size.width}x${size.height}`;
    // an off button lets a tap through, so they are all on
    await page.evaluate(() => {
      for (const id of ['hud-skip', 'hud-setup']) {
        const button = document.querySelector<HTMLButtonElement>(`[data-testid="${id}"]`)!;
        button.hidden = button.disabled = false;
      }
      window.dispatchEvent(new Event('srp:hud-resized'));
    });
    expect(await covered(), label).toEqual([]);
    // the longest texts
    await page.evaluate(() => {
      for (const [id, text] of [
        ['hud-warning', 'Out of tire and fuel: max 4 moves'],
        ['hud-timer', 'Auto-play in 0:45']
      ]) {
        const line = document.querySelector<HTMLElement>(`[data-testid="${id}"]`)!;
        line.hidden = false;
        line.textContent = text!;
      }
      window.dispatchEvent(new Event('srp:hud-resized'));
    });
    expect(await covered(), `${label}, all texts`).toEqual([]);
  }
});
