import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createCommandRegistry } from '../src/commands/registry.js';
import { registerAnimationCommands } from '../src/commands/animation.js';
import { scheduleRender } from '../src/viewer.js';

const mockViewer = { render: vi.fn() };
const confs = { modelIndex: 0, frames: 3, model: { setFrame: vi.fn() } };
const other = { modelIndex: 1, frames: 4, model: { setFrame: vi.fn() } };
const prot = { modelIndex: 2, frames: 1, model: { setFrame: vi.fn() } };
const state = { objects: new Map() };
vi.mock('../src/viewer.js', () => ({ getViewer: () => mockViewer, scheduleRender: vi.fn() }));
vi.mock('../src/state.js', () => ({ getState: () => state }));

describe('animation commands', () => {
  let registry;
  const ctx = { terminal: { print: vi.fn() } };
  beforeEach(() => {
    vi.useFakeTimers();
    registry = createCommandRegistry();
    registerAnimationCommands(registry);
    // Rebuilt per test: the removal cases below take entries out of the map.
    state.objects = new Map([['confs', confs], ['other', other], ['prot', prot]]);
    vi.clearAllMocks();
  });
  afterEach(() => { registry.execute('animate stop', ctx); vi.useRealTimers(); });

  it('animate advances only the named entry, forward with wrap-around', () => {
    registry.execute('animate confs 50', ctx);
    vi.advanceTimersByTime(210);
    expect(confs.model.setFrame.mock.calls.map((c) => c[0])).toEqual([0, 1, 2, 0]);
    expect(other.model.setFrame).not.toHaveBeenCalled();
    expect(mockViewer.render).toHaveBeenCalledTimes(4);
  });

  it('backward starts at the last frame and wraps back to it', () => {
    registry.execute('animate confs 10 backward', ctx);
    vi.advanceTimersByTime(45);
    expect(confs.model.setFrame.mock.calls.map((c) => c[0])).toEqual([2, 1, 0, 2]);
  });

  it('backAndForth bounces and stop <entry> stops only that entry', () => {
    registry.execute('animate confs 10 backAndForth', ctx);
    registry.execute('animate other 10', ctx);
    vi.advanceTimersByTime(55);
    expect(confs.model.setFrame.mock.calls.map((c) => c[0])).toEqual([0, 1, 2, 1, 0]);
    registry.execute('animate stop confs', ctx);
    vi.advanceTimersByTime(30);
    expect(confs.model.setFrame).toHaveBeenCalledTimes(5);
    expect(other.model.setFrame.mock.calls.length).toBeGreaterThan(5);
    registry.execute('animate stop', ctx);
    const after = other.model.setFrame.mock.calls.length;
    vi.advanceTimersByTime(30);
    expect(other.model.setFrame).toHaveBeenCalledTimes(after);
  });

  it('runs two entries concurrently, each on its own interval', () => {
    registry.execute('animate confs 10', ctx);
    registry.execute('animate other 25', ctx);
    vi.advanceTimersByTime(100);
    expect(confs.model.setFrame.mock.calls.map((c) => c[0])).toEqual([0, 1, 2, 0, 1, 2, 0, 1, 2, 0]);
    expect(other.model.setFrame.mock.calls.map((c) => c[0])).toEqual([0, 1, 2, 3]);
  });

  it('re-animating an entry replaces its timer instead of adding a second one', () => {
    registry.execute('animate confs 10', ctx);
    vi.advanceTimersByTime(25);
    registry.execute('animate confs 10', ctx);
    confs.model.setFrame.mockClear();
    // Ten ticks would mean the first interval is still running alongside the new one.
    vi.advanceTimersByTime(50);
    expect(confs.model.setFrame).toHaveBeenCalledTimes(5);
  });

  it('rejects unknown entries, entries without frames and bad loop modes', () => {
    expect(() => registry.execute('animate nope', ctx)).toThrow(/Unknown entry/);
    expect(() => registry.execute('animate prot', ctx)).toThrow(/no frames/);
    expect(() => registry.execute('animate confs 100 sideways', ctx)).toThrow(/loop/);
    expect(() => registry.execute('animate confs 0', ctx)).toThrow(/interval/);
    expect(() => registry.execute('animate confs abc', ctx)).toThrow(/interval/);
    expect(() => registry.execute('animate', ctx)).toThrow(/Usage/);
  });

  it('a rejected loop mode leaves a running animation untouched', () => {
    registry.execute('animate confs 10', ctx);
    vi.advanceTimersByTime(25);
    expect(() => registry.execute('animate confs 10 sideways', ctx)).toThrow(/loop/);
    confs.model.setFrame.mockClear();
    vi.advanceTimersByTime(50);
    expect(confs.model.setFrame).toHaveBeenCalledTimes(5);
  });

  it('frame validates the 0-based range and touches only the named model', () => {
    registry.execute('frame confs 2', ctx);
    expect(confs.model.setFrame).toHaveBeenCalledWith(2);
    expect(scheduleRender).toHaveBeenCalledTimes(1);
    expect(other.model.setFrame).not.toHaveBeenCalled();
    expect(() => registry.execute('frame confs 3', ctx)).toThrow(/out of range 0-2/);
    expect(() => registry.execute('frame prot 0', ctx)).toThrow(/no frames/);
    expect(confs.model.setFrame).toHaveBeenCalledTimes(1);
  });

  it('frame stops the animation of that entry only', () => {
    registry.execute('animate confs 10', ctx);
    registry.execute('animate other 10', ctx);
    vi.advanceTimersByTime(25);
    registry.execute('frame confs 1', ctx);
    confs.model.setFrame.mockClear();
    other.model.setFrame.mockClear();
    vi.advanceTimersByTime(50);
    expect(confs.model.setFrame).not.toHaveBeenCalled();
    expect(other.model.setFrame).toHaveBeenCalledTimes(5);
  });

  it('stops and discards the timer of an entry that left the state', () => {
    registry.execute('animate confs 10', ctx);
    vi.advanceTimersByTime(25);
    state.objects.delete('confs');
    confs.model.setFrame.mockClear();
    vi.advanceTimersByTime(50);
    expect(confs.model.setFrame).not.toHaveBeenCalled();
    // The interval was cleared, not merely skipped: an entry loaded again under
    // the same name must not be driven by the dead timer.
    state.objects.set('confs', confs);
    vi.advanceTimersByTime(50);
    expect(confs.model.setFrame).not.toHaveBeenCalled();
  });
});
