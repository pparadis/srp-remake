import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createSynth,
  currentlyMuted,
  isMuted,
  moveSound,
  SOUND_EVENTS,
  setMuted,
  shouldPlay
} from './sound';

function fakeContext(state: 'running' | 'suspended' = 'running') {
  const starts: number[] = [];
  const noise: number[] = [];
  const node = () => ({ connect: (n: unknown) => n });
  const ctx = {
    sampleRate: 100,
    createBuffer: (_channels: number, length: number) => {
      const samples = new Float32Array(length);
      return { getChannelData: () => samples };
    },
    createBufferSource: () => ({ ...node(), buffer: null, start: (t: number) => noise.push(t) }),
    createBiquadFilter: () => ({ ...node(), type: '', frequency: { value: 0 }, Q: { value: 0 } }),
    currentTime: 1,
    state,
    destination: {},
    resume: vi.fn(() => Promise.resolve()),
    createOscillator: () => {
      const osc = {
        type: '',
        frequency: {
          value: 0,
          setValueAtTime: vi.fn(),
          exponentialRampToValueAtTime: vi.fn()
        },
        connect: (n: unknown) => n,
        start: (t: number) => starts.push(t),
        stop: vi.fn()
      };
      return osc;
    },
    createGain: () => ({
      gain: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
      connect: (n: unknown) => n
    })
  };
  return { ctx: ctx as unknown as AudioContext, starts, noise, resume: ctx.resume };
}

describe('shouldPlay', () => {
  it('plays every known event unless muted', () => {
    for (const event of SOUND_EVENTS) {
      expect(shouldPlay(event, false)).toBe(true);
      expect(shouldPlay(event, true)).toBe(false);
    }
    expect(shouldPlay('nope' as never, false)).toBe(false);
  });
});

describe('moveSound', () => {
  it('is higher and longer for a bigger move, and only a big one sweeps up', () => {
    const small = moveSound(4, 100, true);
    const big = moveSound(9, 100, true);
    expect(big.hz).toBeGreaterThan(small.hz);
    expect(big.length).toBeGreaterThan(small.length);
    expect(small.endHz).toBe(small.hz);
    expect(big.endHz).toBeGreaterThan(big.hz);
  });

  it('squeals on the fastest moves, and on any move below each wear mark, louder each time', () => {
    expect(moveSound(8, 25, true).squeal).toBeNull();
    const fast = moveSound(9, 100, true).squeal!.gain;
    const gains = [24.9, 16.9, 9.9].map((tire) => moveSound(4, tire, true).squeal!.gain);
    expect([fast, ...gains]).toEqual([...new Set([fast, ...gains])].sort((a, b) => a - b));
    expect(moveSound(4, 0, true).squeal!.gain).toBe(gains[2]);
  });

  it('keeps other cars much quieter', () => {
    const mine = moveSound(9, 5, true);
    const other = moveSound(9, 5, false);
    expect(other.gain).toBeLessThan(mine.gain / 2);
    expect(other.squeal!.gain).toBeLessThan(mine.squeal!.gain / 2);
    expect(other.hz).toBe(mine.hz);
  });
});

describe('mute flag', () => {
  beforeEach(() => window.localStorage.clear());

  it('defaults to unmuted and persists in localStorage', () => {
    expect(isMuted()).toBe(false);
    setMuted(true);
    expect(window.localStorage.getItem('srp:muted')).toBe('1');
    expect(isMuted()).toBe(true);
    setMuted(false);
    expect(isMuted()).toBe(false);
  });

  it('still honours the toggle when storage throws', () => {
    const get = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    const set = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(isMuted()).toBe(false);
    setMuted(true);
    expect(currentlyMuted()).toBe(true);
    get.mockRestore();
    set.mockRestore();
    setMuted(false);
  });
});

describe('synth', () => {
  it('is silent before unlock and while muted, and schedules every note after', () => {
    const { ctx, starts } = fakeContext();
    let muted = true;
    const synth = createSynth(
      () => ctx,
      () => muted
    );
    synth.play('lap');
    synth.unlock();
    synth.play('lap');
    expect(starts).toEqual([]);
    muted = false;
    synth.play('lap');
    expect(starts).toEqual([1, 1.12]);
  });

  it('rises for a place gained, and falls, quieter, for one lost', () => {
    const heard = (event: 'overtake' | 'overtaken') => {
      const { ctx } = fakeContext();
      const pitches: number[] = [];
      const gains: number[] = [];
      const { createOscillator, createGain } = ctx;
      ctx.createOscillator = () => {
        const osc = createOscillator();
        osc.start = () => pitches.push(osc.frequency.value);
        return osc;
      };
      ctx.createGain = () => {
        const amp = createGain();
        amp.gain.setValueAtTime = (value: number) => (gains.push(value), amp.gain);
        return amp;
      };
      const synth = createSynth(
        () => ctx,
        () => false
      );
      synth.unlock();
      synth.play(event);
      return { pitches, gain: gains[0]! };
    };
    const up = heard('overtake');
    const down = heard('overtaken');
    expect(up.pitches[1]).toBeGreaterThan(up.pitches[0]!);
    expect(down.pitches[1]).toBeLessThan(down.pitches[0]!);
    expect(down.gain).toBeLessThan(up.gain);
  });

  it('plays a move as one engine note, with a noise burst on worn tires, and nothing while muted', () => {
    const { ctx, starts, noise } = fakeContext();
    let muted = true;
    const synth = createSynth(
      () => ctx,
      () => muted
    );
    synth.unlock();
    synth.playMove(4, 5, true);
    expect([starts, noise]).toEqual([[], []]);
    muted = false;
    synth.playMove(4, 100, true);
    expect([starts, noise]).toEqual([[1], []]);
    synth.playMove(4, 5, true);
    expect([starts, noise]).toEqual([[1, 1], [1]]);
    noise.length = 0;
    synth.playAirGun();
    expect(noise.map((t) => Math.round(t * 100) / 100)).toEqual([1, 1.13, 1.24]);
    muted = true;
    synth.playAirGun();
    expect(noise).toHaveLength(3);
  });

  it('resumes a suspended context and survives a failing one', () => {
    const { ctx, resume } = fakeContext('suspended');
    createSynth(
      () => ctx,
      () => false
    ).unlock();
    expect(resume).toHaveBeenCalled();
    const broken = createSynth(() => {
      throw new Error('no audio');
    });
    expect(() => {
      broken.unlock();
      broken.play('lap');
      broken.playMove(9, 5, true);
    }).not.toThrow();
  });
});
