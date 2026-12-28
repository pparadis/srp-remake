// The two typefaces of the game (public/fonts, #348), for Phaser's canvas text; `src/style.css` declares the same stacks
// (`palette.test.ts` compares them). Bungee is the painted sign: the name, positions, car numbers and big moments only.
export const UI_FONT = "'Sofia Sans Semi Condensed', 'Sofia fallback', sans-serif";
export const SIGN_FONT = "Bungee, 'Bungee fallback', sans-serif";

const FONT_WAIT_MS = 3000;

/**
 * Resolves once the canvas can draw with both fonts: text is rasterised once and would keep the fallback for good.
 * shortcut: after 3 s (or a failed download) the race starts in the fallback fonts and keeps them; redraw the texts on
 * `document.fonts.ready` if that is ever seen. The page preloads both, so they are normally there already.
 */
export async function fontsReady(waitMs = FONT_WAIT_MS): Promise<void> {
  const { fonts } = document;
  if (!fonts) return; // jsdom
  const loads = [UI_FONT, SIGN_FONT].map((family) => fonts.load(`bold 16px ${family}`, '0'));
  await Promise.race([
    Promise.allSettled(loads),
    new Promise((resolve) => setTimeout(resolve, waitMs))
  ]);
}
