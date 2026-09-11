import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createCommandRegistry } from '../src/commands/registry.js';
import { registerAnimationCommands, startAnimation } from '../src/commands/animation.js';
import { scheduleRender } from '../src/viewer.js';

const mockViewer = { render: vi.fn() };
const confs = { modelIndex: 0, frames: 3, model: { setFrame: vi.fn() } };
const other = { modelIndex: 1, frames: 4, model: { setFrame: vi.fn() } };
const prot = { modelIndex: 2, frames: 1, model: { setFrame: vi.fn() } };
// Entry names may contain spaces; the initialization payload and the sidebar
// rename dialog both allow them.
const pose = { modelIndex: 3, frames: 3, model: { setFrame: vi.fn() } };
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
    state.objects = new Map([
      ['confs', confs],
      ['other', other],
      ['prot', prot],
      ['Design Unit Pose', pose],
    ]);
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

  it('startAnimation takes the entry name whole, so a longer entry name cannot capture it', () => {
    // The typed command has to guess where a name with spaces ends: "animate
    // confs 50" would name this entry and animate it at the default interval.
    // The initialization payload names the entry in its own field, so
    // startAnimation is given it whole.
    state.objects.set('confs 50', other);

    startAnimation('confs', 50, null, ctx);
    vi.advanceTimersByTime(110);

    expect(confs.model.setFrame.mock.calls.map((c) => c[0])).toEqual([0, 1]);
    expect(other.model.setFrame).not.toHaveBeenCalled();
    expect(ctx.terminal.print).toHaveBeenCalledWith('Animating confs (50 ms, forward)', 'result');
  });

  it('startAnimation defaults the interval and loop mode and rejects what the command rejects', () => {
    startAnimation('Design Unit Pose', null, null, ctx);
    expect(ctx.terminal.print).toHaveBeenCalledWith('Animating Design Unit Pose (100 ms, forward)', 'result');

    expect(() => startAnimation('confs', 1.9, null, ctx)).toThrow('Invalid interval "1.9"');
    expect(() => startAnimation('confs', 50, 'sideways', ctx)).toThrow(/loop mode/);
    expect(() => startAnimation('nope', 50, null, ctx)).toThrow(/Unknown entry/);
    expect(() => startAnimation('prot', 50, null, ctx)).toThrow(/no frames/);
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

  it('rejects intervals that are not whole numbers and keeps the running timer', () => {
    registry.execute('animate confs 10', ctx);
    vi.advanceTimersByTime(25);
    // Number.parseInt would read these as 1, 1, 10, 1 and -5; a delay past the
    // signed 32-bit limit overflows into an animation that fires every millisecond.
    for (const bad of ['1.9', '1e3', '10ms', '1junk', '-5', '2147483648']) {
      expect(() => registry.execute(`animate confs ${bad}`, ctx)).toThrow(/Invalid interval/);
    }
    expect(() => registry.execute('animate confs 10 forward extra', ctx)).toThrow(/Usage/);
    confs.model.setFrame.mockClear();
    vi.advanceTimersByTime(50);
    // Five more ticks of the original 10 ms timer: no rejected command replaced it.
    expect(confs.model.setFrame).toHaveBeenCalledTimes(5);
    // Omitting the interval means the documented default of 100 ms, forward.
    registry.execute('animate other', ctx);
    vi.advanceTimersByTime(100);
    expect(other.model.setFrame.mock.calls.map((c) => c[0])).toEqual([0]);
    // The largest delay a timer can hold is still accepted.
    expect(() => registry.execute('animate other 2147483647', ctx)).not.toThrow();
  });

  it('rejects frame indices that are not whole numbers and keeps the running timer', () => {
    registry.execute('animate confs 10', ctx);
    vi.advanceTimersByTime(25);
    for (const bad of ['1.9', '1e3', '10ms', '1junk', '-5', '2147483648']) {
      expect(() => registry.execute(`frame confs ${bad}`, ctx)).toThrow(/out of range 0-2/);
    }
    expect(() => registry.execute('frame confs 1 2', ctx)).toThrow(/Usage/);
    confs.model.setFrame.mockClear();
    vi.advanceTimersByTime(50);
    // A frame that is shown stops the animation, so a rejected one must not.
    expect(confs.model.setFrame).toHaveBeenCalledTimes(5);
  });

  it('animates, stops and steps an entry whose name contains spaces', () => {
    registry.execute('animate Design Unit Pose 10 backward', ctx);
    vi.advanceTimersByTime(35);
    expect(pose.model.setFrame.mock.calls.map((c) => c[0])).toEqual([2, 1, 0]);

    registry.execute('animate stop Design Unit Pose', ctx);
    pose.model.setFrame.mockClear();
    vi.advanceTimersByTime(50);
    expect(pose.model.setFrame).not.toHaveBeenCalled();

    registry.execute('frame Design Unit Pose 1', ctx);
    expect(pose.model.setFrame).toHaveBeenCalledWith(1);

    expect(() => registry.execute('animate Design Unit Nope', ctx))
      .toThrow('Unknown entry "Design Unit Nope"');
    expect(() => registry.execute('frame Design Unit Nope 1', ctx))
      .toThrow('Unknown entry "Design Unit Nope"');
  });

  it('resolves the longest matching name when one entry name is a prefix of another', () => {
    const dual = { modelIndex: 4, frames: 2, model: { setFrame: vi.fn() } };
    state.objects.set('confs 2', dual);

    registry.execute('animate confs 2 10', ctx);
    vi.advanceTimersByTime(25);
    expect(dual.model.setFrame.mock.calls.map((c) => c[0])).toEqual([0, 1]);
    expect(confs.model.setFrame).not.toHaveBeenCalled();

    registry.execute('frame confs 2 1', ctx);
    expect(dual.model.setFrame).toHaveBeenLastCalledWith(1);
    dual.model.setFrame.mockClear();
    vi.advanceTimersByTime(50);
    // frame stopped the entry it addressed, which is the longer name.
    expect(dual.model.setFrame).not.toHaveBeenCalled();
    expect(confs.model.setFrame).not.toHaveBeenCalled();
  });
});
