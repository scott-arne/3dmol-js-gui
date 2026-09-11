import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installHostApi } from '../src/api.js';

function makeDeps() {
  const printed = [];
  const terminal = { print: vi.fn((text) => printed.push(text)) };
  const registry = {
    execute: vi.fn((input) => {
      if (input === 'boom') throw new Error('unknown command');
      terminal.print(`did ${input}`, 'result');
    }),
  };
  let viewCallback = null;
  const viewer = {
    getView: vi.fn(() => [1, 2, 3, 4, 5, 6, 7, 8]),
    setView: vi.fn(),
    pngURI: vi.fn(() => 'data:image/png;base64,QUJD'),
    selectedAtoms: vi.fn(() => [{ serial: 7, atom: 'CA', resn: 'ALA', resi: 3, chain: 'A', elem: 'C', x: 1, y: 2, z: 3, model: 0 }]),
    setViewChangeCallback: vi.fn((cb) => { viewCallback = cb; }),
  };
  const state = {
    objects: new Map([['prot', { modelIndex: 0 }]]),
    selections: new Map([['sele', { spec: { resi: 3 }, atomCount: 1 }]]),
    surfaces: new Map(), maps: new Map(), isosurfaces: new Map(),
  };
  let stateListener = null;
  const deps = {
    registry, ctx: { terminal }, terminal,
    getViewer: () => viewer, getState: () => state,
    onStateChange: (listener) => { stateListener = listener; },
    ready: Promise.resolve(),
  };
  return { deps, printed, viewer, state, fireView: () => viewCallback && viewCallback(), fireState: () => stateListener && stateListener(state) };
}

describe('host api', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); delete window.c3d; });

  it('installs window.c3d with a version and ready promise', async () => {
    const { deps } = makeDeps();
    installHostApi(deps);
    expect(typeof window.c3d.version).toBe('string');
    await expect(window.c3d.ready).resolves.toBeUndefined();
  });

  it('execute captures terminal output and reports failures without throwing', () => {
    const { deps } = makeDeps();
    installHostApi(deps);
    expect(window.c3d.execute('zoom')).toEqual({ ok: true, output: ['did zoom'] });
    const failed = window.c3d.execute('boom');
    expect(failed.ok).toBe(false);
    expect(failed.output).toContain('unknown command');
    expect(deps.terminal.print).toHaveBeenCalledWith('unknown command', 'error');
  });

  it('exposes view, state names, selections and png', () => {
    const { deps, viewer } = makeDeps();
    installHostApi(deps);
    expect(window.c3d.getView()).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    window.c3d.setView([9]);
    expect(viewer.setView).toHaveBeenCalledWith([9]);
    expect(window.c3d.getState()).toEqual({ objects: ['prot'], selections: ['sele'], surfaces: [], maps: [], isosurfaces: [] });
    expect(window.c3d.getSelection('sele')).toEqual([{ serial: 7, atom: 'CA', resn: 'ALA', resi: 3, chain: 'A', elem: 'C', x: 1, y: 2, z: 3, entry: 'prot' }]);
    expect(() => window.c3d.getSelection('nope')).toThrow(/Unknown selection/);
    expect(window.c3d.pngDataUrl()).toBe('data:image/png;base64,QUJD');
  });

  it('emits debounced view events and pick events with modifiers', () => {
    const { deps, fireView } = makeDeps();
    const { emit, atomInfo } = installHostApi(deps);
    const views = [];
    const picks = [];
    window.c3d.on('view', (v) => views.push(v));
    const off = window.c3d.on('pick', (p) => picks.push(p));
    fireView(); fireView(); fireView();
    expect(views).toHaveLength(0);
    vi.advanceTimersByTime(160);
    expect(views).toEqual([[1, 2, 3, 4, 5, 6, 7, 8]]);
    emit('pick', { atom: atomInfo({ serial: 1, atom: 'N', resn: 'GLY', resi: 1, chain: 'A', elem: 'N', x: 0, y: 0, z: 0, model: 0 }), modifiers: { shift: true, ctrl: false, alt: false, meta: false } });
    expect(picks[0].atom.entry).toBe('prot');
    expect(picks[0].modifiers.shift).toBe(true);
    off();
    emit('pick', { atom: {}, modifiers: {} });
    expect(picks).toHaveLength(1);
  });

  it('emits selection events when named selections change', () => {
    const { deps, state, fireState } = makeDeps();
    installHostApi(deps);
    const events = [];
    window.c3d.on('selection', (e) => events.push(e));
    fireState();
    expect(events).toEqual([{ name: 'sele', count: 1 }]);
    state.selections.set('sele', { spec: {}, atomCount: 4 });
    fireState();
    state.selections.delete('sele');
    fireState();
    expect(events.slice(1)).toEqual([{ name: 'sele', count: 4 }, { name: 'sele', count: 0 }]);
  });

  it('emits selection events when spec changes with same atom count', () => {
    const { deps, state, fireState } = makeDeps();
    installHostApi(deps);
    const events = [];
    window.c3d.on('selection', (e) => events.push(e));
    fireState();
    expect(events).toEqual([{ name: 'sele', count: 1 }]);
    state.selections.set('sele', { spec: { resi: 5 }, atomCount: 1 });
    fireState();
    expect(events.slice(1)).toEqual([{ name: 'sele', count: 1 }]);
  });

  it('execute returns done promise for async commands that throw before await', async () => {
    const { deps } = makeDeps();
    deps.registry.execute = vi.fn(() => {
      throw new Error('sync throw in async handler');
    });
    installHostApi(deps);
    const result = window.c3d.execute('async-fail');
    expect(result.ok).toBe(false);
    expect(result.output).toContain('sync throw in async handler');
  });

  it('execute returns done promise for async commands that throw after await', async () => {
    const { deps } = makeDeps();
    deps.registry.execute = vi.fn(() => {
      return Promise.reject(new Error('async failure'));
    });
    installHostApi(deps);
    const result = window.c3d.execute('async-fail');
    expect(result.ok).toBe(true);
    expect(result.output).toEqual([]);
    expect(result.done).toBeDefined();
    await result.done;
    expect(deps.terminal.print).toHaveBeenCalledWith('async failure', 'error');
  });

  it('execute returns done promise for async commands that succeed', async () => {
    const { deps } = makeDeps();
    deps.registry.execute = vi.fn(() => {
      return Promise.resolve();
    });
    installHostApi(deps);
    const result = window.c3d.execute('async-ok');
    expect(result.ok).toBe(true);
    expect(result.output).toEqual([]);
    expect(result.done).toBeDefined();
    await result.done;
    const errorCalls = deps.terminal.print.mock.calls.filter(c => c[1] === 'error');
    expect(errorCalls).toHaveLength(0);
  });

  it('emits selection events when atomCount is mutated in place', () => {
    const { deps, state, fireState } = makeDeps();
    installHostApi(deps);
    const events = [];
    window.c3d.on('selection', (e) => events.push(e));
    fireState();
    expect(events).toEqual([{ name: 'sele', count: 1 }]);
    const entry = state.selections.get('sele');
    entry.atomCount = 3;
    entry.spec = { index: [1, 2, 3] };
    fireState();
    expect(events.slice(1)).toEqual([{ name: 'sele', count: 3 }]);
  });

  it('emits selection events after pruneSelections mutates in place', async () => {
    const { pruneSelections, getState } = await import('../src/state.js');
    const originalState = getState();
    const originalSelections = new Map(originalState.selections);

    try {
      originalState.selections.clear();
      originalState.selections.set('test', { expression: 'index 1,2,3', spec: { index: [1, 2, 3] }, atomCount: 3, visible: true });

      const { deps } = makeDeps();
      deps.getState = () => originalState;
      let stateListener = null;
      deps.onStateChange = (listener) => { stateListener = listener; };

      installHostApi(deps);
      const events = [];
      window.c3d.on('selection', (e) => events.push(e));

      stateListener(originalState);
      expect(events).toEqual([{ name: 'test', count: 3 }]);

      pruneSelections([2]);
      stateListener(originalState);

      expect(events.slice(1)).toEqual([{ name: 'test', count: 2 }]);
    } finally {
      originalState.selections.clear();
      for (const [k, v] of originalSelections) {
        originalState.selections.set(k, v);
      }
    }
  });
});
