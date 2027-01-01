/** @vitest-environment jsdom */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { play } from './sound';
import { showStartLights } from './start_lights';

vi.mock('./sound', () => ({ play: vi.fn() }));

const box = () => document.querySelector('[data-testid="start-lights"]');
const lit = () => document.querySelectorAll('.start-row .is-on').length;
const go = vi.fn();
const sounds = () => vi.mocked(play).mock.calls.map(([name]) => name);

describe('start lights', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.mocked(play).mockClear();
    go.mockClear();
    document.body.innerHTML = '';
  });
  afterEach(() => vi.useRealTimers());

  it('lights come on one by one, go out, then the green flag, and all is gone after 2.4 s', () => {
    showStartLights(document.body, false, go);
    vi.advanceTimersByTime(0);
    expect(lit()).toBe(1);
    vi.advanceTimersByTime(900);
    expect(lit()).toBe(5);
    vi.advanceTimersByTime(600);
    expect(lit()).toBe(0);
    expect(box()?.textContent).toBe('');
    expect(go).not.toHaveBeenCalled();
    vi.advanceTimersByTime(200);
    expect(go).toHaveBeenCalledTimes(1);
    expect(box()?.textContent).toBe('GO!');
    expect(sounds()).toEqual(['light', 'light', 'light', 'light', 'light', 'green']);
    vi.advanceTimersByTime(700);
    expect(box()).toBeNull();
  });

  it('with less motion shows only the green flag', () => {
    showStartLights(document.body, true, go);
    expect(box()?.textContent).toBe('GO!');
    expect(document.querySelector('.start-row')).toBeNull();
    expect(sounds()).toEqual(['green']);
    expect(go).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(800);
    expect(box()).toBeNull();
  });

  it.each(['pointerdown', 'keydown'])('a %s skips it, sounds and all', (type) => {
    showStartLights(document.body, false, go);
    vi.advanceTimersByTime(250);
    window.dispatchEvent(new Event(type));
    expect(box()).toBeNull();
    vi.advanceTimersByTime(3000);
    expect(sounds()).toEqual(['light', 'light']);
    expect(go).toHaveBeenCalledTimes(1);
  });

  it('a tap after the green does not say go again', () => {
    showStartLights(document.body, false, go);
    vi.advanceTimersByTime(1700);
    window.dispatchEvent(new Event('pointerdown'));
    expect(go).toHaveBeenCalledTimes(1);
  });

  it('taken down by the page (race left), never says go', () => {
    showStartLights(document.body, false, go)();
    vi.advanceTimersByTime(3000);
    window.dispatchEvent(new Event('pointerdown'));
    expect(go).not.toHaveBeenCalled();
  });

  it('a held key does not skip it', () => {
    showStartLights(document.body, false, go);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', repeat: true }));
    expect(box()).not.toBeNull();
  });
});
