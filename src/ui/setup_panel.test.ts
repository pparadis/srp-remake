/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CarSetup } from '../game/types/car';
import { SetupPanel, type SetupPanelOptions } from './setup_panel';

const SETUP: CarSetup = {
  compound: 'medium',
  fuelLoad: 95,
  psi: { fl: 22, fr: 22, rl: 22, rr: 22 },
  wing: 'medium'
};

const el = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`)!;
const click = (id: string) => el(id).click();

function open(panel: SetupPanel, extra: Partial<SetupPanelOptions> = {}) {
  const onConfirm = vi.fn();
  const onCancel = vi.fn();
  panel.open({
    title: 'Grid setup',
    setup: SETUP,
    stints: () => ({
      hard: { cells: 100, moves: 25, lapsInside: 5.7, lapsOutside: 6.4, lapsToWorn: 4.1 },
      medium: { cells: 80, moves: 18, lapsInside: 4.5, lapsOutside: 5.1, lapsToWorn: 0 },
      soft: { cells: 70, moves: 15, lapsInside: 4, lapsOutside: 4.6, lapsToWorn: 0 }
    }),
    pace: (s) => (s.wing === 'low' ? 41 : 38),
    fuelNote: (s) => `load ${s.fuelLoad}`,
    suggest: () => SETUP,
    onConfirm,
    onCancel,
    ...extra
  });
  return { onConfirm, onCancel };
}

describe('SetupPanel', () => {
  let panel: SetupPanel;
  beforeEach(() => {
    document.body.replaceChildren();
    panel = new SetupPanel(document.body);
  });
  afterEach(() => panel.destroy());

  it('is hidden until opened, and shows the setup it is given', () => {
    expect(panel.isActive()).toBe(false);
    open(panel);
    expect(panel.isActive()).toBe(true);
    expect(el('setup-wing').textContent).toBe('medium (pace 38)');
    expect(el('setup-fuel').textContent).toBe('95%');
    expect(el('setup-stint-medium').textContent).toContain('> medium');
    expect(el('setup-stint-medium').textContent).toContain('4.5 laps inside');
  });

  it('puts the race behind it out of reach while it is open, and gives it back when closed or destroyed', () => {
    const race = document.createElement('section');
    race.id = 'screen-race';
    document.body.append(race);
    open(panel);
    expect(race.hasAttribute('inert')).toBe(true);
    panel.close();
    expect(race.hasAttribute('inert')).toBe(false);
    open(panel);
    panel.destroy(); // the player left the race with the menu open
    expect(race.hasAttribute('inert')).toBe(false);
  });

  it('ignores an Enter that is held down from the button that opened it', () => {
    open(panel);
    const enter = (repeat: boolean) => {
      const event = new KeyboardEvent('keydown', {
        key: 'Enter',
        repeat,
        bubbles: true,
        cancelable: true
      });
      el('setup-confirm').dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(enter(true)).toBe(true);
    expect(enter(false)).toBe(false);
    panel.close();
    expect(enter(true)).toBe(false);
  });

  it('shows the title and the note it is given, and no note on the grid', () => {
    open(panel, { title: 'Pit stop', note: 'Your pit box: 1. Pit penalty: lose 1 turn.' });
    expect(el('setup-title').textContent).toBe('Pit stop');
    expect(el('setup-body').textContent).toContain('lose 1 turn');
    expect(el('setup-body').hidden).toBe(false);
    panel.close();
    open(panel);
    expect(el('setup-title').textContent).toBe('Grid setup');
    expect(el('setup-body').hidden).toBe(true);
  });

  it('edits a copy and hands it back on Confirm, leaving the original alone', () => {
    const { onConfirm } = open(panel);
    click('setup-compound-soft');
    click('setup-wing-minus');
    click('setup-fuel-minus');
    expect(el('setup-wing').textContent).toBe('low (pace 41)');
    expect(el('setup-fuel').textContent).toBe('90%');
    click('setup-confirm');
    expect(onConfirm).toHaveBeenCalledWith({
      compound: 'soft',
      fuelLoad: 90,
      psi: { fl: 22, fr: 22, rl: 22, rr: 22 },
      wing: 'low'
    });
    expect(SETUP.wing).toBe('medium');
  });

  it('Suggested fills in the bots pick; Cancel and Escape call back without a setup', () => {
    const suggested: CarSetup = { ...SETUP, compound: 'hard', wing: 'high', fuelLoad: 60 };
    const { onConfirm, onCancel } = open(panel, { suggest: () => suggested });
    click('setup-suggest');
    expect(el('setup-fuel').textContent).toBe('60%');
    click('setup-cancel');
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(onCancel).toHaveBeenCalledTimes(2);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('close hides it, and destroy removes it', () => {
    open(panel);
    panel.close();
    expect(panel.isActive()).toBe(false);
    panel.destroy();
    expect(document.querySelector('[data-testid="setup-panel"]')).toBeNull();
  });
});
