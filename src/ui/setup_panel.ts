import { COMPOUNDS, type Compound } from '../game/constants';
import { must } from '../game/must';
import { editableSetup, nudgeFuel, nudgeWing } from '../game/systems/setup_edit';
import type { PitStints } from '../game/systems/strategy';
import type { Car } from '../game/types/car';
import { formatStint } from './hud';
import { withValues } from './values';

// The car setup menu (compound, wing, fuel load) of the grid and of a pit stop: DOM, so the text is the page's own
// and the panel scrolls on a short screen instead of fighting the HUD for room. No Phaser here, same split as the
// HUD; the scene calls `open` and gets the edited setup back through `onConfirm`.

export interface SetupPanelOptions {
  title: string;
  /** What the player should know before choosing (a pit stop's box and price); none on the grid. */
  note?: string;
  setup: Car['setup'];
  /** Estimated stint on fresh tires and fuel for each compound at the setup being edited. */
  stints: (setup: Car['setup']) => PitStints;
  /** The cycle budget the setup being edited buys. */
  pace: (setup: Car['setup']) => number;
  /** The line under the fuel row: what the load being edited buys. */
  fuelNote: (setup: Car['setup']) => string;
  /** The setup the bots would pick, for the Suggested button. */
  suggest: () => Car['setup'];
  onConfirm: (setup: Car['setup']) => void;
  onCancel: () => void;
}

const COMPOUND_LABEL: Record<Compound, string> = { hard: 'Hard', medium: 'Med', soft: 'Soft' };

function stepper(id: string, label: string): string {
  return `
  <span class="setup-step">
    <button type="button" data-testid="setup-${id}-minus" aria-label="Lower ${label}">-</button>
    <button type="button" data-testid="setup-${id}-plus" aria-label="Raise ${label}">+</button>
  </span>`;
}

const TEMPLATE = `
<section class="setup-card" role="dialog" aria-labelledby="setup-title">
  <div class="setup-head">
    <h2 id="setup-title" data-testid="setup-title"></h2>
    <span class="turn-timer-copy" data-testid="setup-timer" hidden></span>
  </div>
  <p class="setup-body" data-testid="setup-body" hidden></p>
  <div class="setup-controls">
  <div class="setup-row">
    <span>Compound</span>
    <span class="setup-compounds">${COMPOUNDS.map(
      (c) => `<button type="button" data-testid="setup-compound-${c}">${COMPOUND_LABEL[c]}</button>`
    ).join('')}</span>
  </div>
  <div class="setup-row"><span>Wing</span><b data-testid="setup-wing"></b>${stepper('wing', 'wing')}</div>
  <div class="setup-row"><span>Fuel load</span><b data-testid="setup-fuel"></b>${stepper('fuel', 'fuel load')}</div>
  <p class="setup-note" data-testid="setup-fuel-note"></p>
  </div>
  <div class="setup-stints">
    <span>Stint on fresh tires and fuel</span>
    ${COMPOUNDS.map((c) => `<div data-testid="setup-stint-${c}"></div>`).join('')}
  </div>
  <div class="setup-actions">
    <button type="button" class="primary" data-testid="setup-confirm">Confirm</button>
    <button type="button" data-testid="setup-suggest">Suggested</button>
    <button type="button" data-testid="setup-cancel">Cancel</button>
  </div>
</section>
`;

export class SetupPanel {
  private readonly root: HTMLElement;
  private setup: Car['setup'] | null = null;
  private options: SetupPanelOptions | null = null;

  constructor(parent: Element) {
    this.root = document.createElement('div');
    this.root.className = 'setup-panel';
    this.root.dataset.testid = 'setup-panel';
    this.root.hidden = true;
    this.root.innerHTML = TEMPLATE;
    parent.append(this.root);

    for (const c of COMPOUNDS) {
      this.q(`setup-compound-${c}`).addEventListener('click', () =>
        this.edit((s) => (s.compound = c))
      );
    }
    const step = (
      id: string,
      minus: (s: Car['setup']) => void,
      plus: (s: Car['setup']) => void
    ) => {
      this.q(`setup-${id}-minus`).addEventListener('click', () => this.edit(minus));
      this.q(`setup-${id}-plus`).addEventListener('click', () => this.edit(plus));
    };
    step(
      'wing',
      (s) => nudgeWing(s, -1),
      (s) => nudgeWing(s, 1)
    );
    step(
      'fuel',
      (s) => nudgeFuel(s, -1),
      (s) => nudgeFuel(s, 1)
    );
    this.q('setup-suggest').addEventListener('click', () => {
      if (!this.options) return;
      this.setup = editableSetup(this.options.suggest());
      this.render();
    });
    this.q('setup-confirm').addEventListener('click', () => {
      if (this.options && this.setup) this.options.onConfirm(this.setup);
    });
    this.q('setup-cancel').addEventListener('click', () => this.options?.onCancel());
    window.addEventListener('keydown', this.onKeyDown);
  }

  private readonly onKeyDown = (event: KeyboardEvent) => {
    if (!this.isActive()) return;
    if (event.key === 'Escape') this.options?.onCancel();
    // Enter held down on the button that opened the menu would press Confirm, which has the focus now
    if (event.key === 'Enter' && event.repeat) event.preventDefault();
  };

  /** While the menu is open, the race behind it takes no focus and no press. */
  private setRaceInert(inert: boolean): void {
    document.getElementById('screen-race')?.toggleAttribute('inert', inert);
  }

  /** Removes the panel and its key listener (the scene that made it is shutting down). */
  destroy(): void {
    this.setRaceInert(false);
    window.removeEventListener('keydown', this.onKeyDown);
    this.root.remove();
  }

  isActive(): boolean {
    return !this.root.hidden;
  }

  open(options: SetupPanelOptions): void {
    this.options = options;
    this.setup = editableSetup(options.setup);
    this.root.hidden = false;
    this.setRaceInert(true);
    this.q('setup-title').textContent = options.title;
    this.q('setup-body').textContent = options.note ?? '';
    this.q('setup-body').hidden = !options.note;
    this.render();
    this.q('setup-confirm').focus();
  }

  close(): void {
    this.root.hidden = true;
    this.setRaceInert(false);
    this.setup = null;
    this.options = null;
  }

  private q(id: string): HTMLElement {
    return must(
      this.root.querySelector<HTMLElement>(`[data-testid="${id}"]`),
      `setup element ${id}`
    );
  }

  private edit(change: (setup: Car['setup']) => void): void {
    if (!this.setup || !this.options) return;
    change(this.setup);
    this.render();
  }

  private render(): void {
    const { setup, options } = this;
    if (!setup || !options) return;
    for (const c of COMPOUNDS) {
      const button = this.q(`setup-compound-${c}`);
      button.classList.toggle('is-chosen', setup.compound === c);
      button.setAttribute('aria-pressed', String(setup.compound === c));
    }
    // The cycle budget is what the wing and the compound buy in pace; the wear shows in the stint lines below.
    this.q('setup-wing').replaceChildren(
      ...withValues(`${setup.wing} (pace ${options.pace(setup)})`)
    );
    this.q('setup-fuel').replaceChildren(...withValues(`${setup.fuelLoad ?? 100}%`));
    this.q('setup-fuel-note').replaceChildren(...withValues(options.fuelNote(setup)));
    const stints = options.stints(setup);
    for (const c of COMPOUNDS) {
      const line = this.q(`setup-stint-${c}`);
      const name = document.createElement('b');
      name.textContent = `${setup.compound === c ? '>' : ' '} ${c} `;
      const stint = document.createElement('span'); // one grid cell for the whole sentence
      stint.append(...withValues(formatStint(stints[c])));
      line.replaceChildren(name, stint);
      line.classList.toggle('is-chosen', setup.compound === c);
    }
  }
}
