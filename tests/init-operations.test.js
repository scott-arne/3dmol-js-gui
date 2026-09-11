import { describe, expect, it, vi } from 'vitest';
import { applyInitSceneOperation, decodeInitMapData } from '../src/init-operations.js';
import { addMapEntry, addSurfaceEntry, getState } from '../src/state.js';

function resetState() {
  const state = getState();
  state.objects.clear();
  state.selections.clear();
  state.surfaces.clear();
  state.maps.clear();
  state.isosurfaces.clear();
  state.entryTree.length = 0;
  state._listeners.length = 0;
}

describe('init operation helpers', () => {
  it('decodes base64 map payloads into ArrayBuffer values', () => {
    const decoded = decodeInitMapData({
      encoding: 'base64',
      data: 'AQIDBA==',
    });

    expect(decoded).toBeInstanceOf(ArrayBuffer);
    expect([...new Uint8Array(decoded)]).toEqual([1, 2, 3, 4]);
  });

  it('passes text map payloads through unchanged', () => {
    expect(decodeInitMapData({
      encoding: 'text',
      data: 'cube text',
    })).toBe('cube text');
  });

  it('generates a stable name for unnamed isosurface operations', async () => {
    resetState();
    addMapEntry({ name: 'density' });
    const mapService = {
      createIsosurface: vi.fn(),
    };

    await applyInitSceneOperation({
      op: 'add_isosurface',
      mapName: 'density',
    }, { mapService });

    expect(mapService.createIsosurface).toHaveBeenCalledWith(expect.objectContaining({
      name: 'isosurface_1',
      mapName: 'density',
    }));
  });

  it('generates unique names for unnamed surface operations', async () => {
    resetState();
    const surfaceService = {
      findSingleSurfaceParent: vi.fn(() => null),
      createSurface: vi.fn((options) => addSurfaceEntry({
        ...options,
        surfaceType: 'MS',
      })),
    };

    await applyInitSceneOperation({
      op: 'add_surface',
      selection: { chain: 'A' },
    }, { surfaceService });
    await applyInitSceneOperation({
      op: 'add_surface',
      selection: { chain: 'B' },
    }, { surfaceService });

    expect(surfaceService.createSurface).toHaveBeenNthCalledWith(1, expect.objectContaining({
      name: 'surface_1',
      selection: { chain: 'A' },
    }));
    expect(surfaceService.createSurface).toHaveBeenNthCalledWith(2, expect.objectContaining({
      name: 'surface_2',
      selection: { chain: 'B' },
    }));
  });
});

describe('init command operations', () => {
  // These operations are translations into command lines; that the lines then
  // behave like typed commands is covered end to end in
  // static-offline-smoke.test.js, which boots the app with the payload.
  function makeCommandCtx() {
    const executed = [];
    const commandContext = { terminal: { print: vi.fn() } };
    const registry = { execute: vi.fn((input) => { executed.push(input); }) };
    return { executed, registry, commandContext };
  }

  it('applies label, distance and animate operations through the registry', async () => {
    const { executed, registry, commandContext } = makeCommandCtx();
    const ops = [
      { op: 'label', selection: 'resn LIG', template: '{resn}{resi}' },
      { op: 'distance', a: 'resi 1', b: 'resi 2', name: 'd1' },
      { op: 'distance', a: 'resi 1', b: 'resi 2', name: null },
      { op: 'animate', entry: 'confs', interval: 50, loop: 'backAndForth' },
    ];

    for (const op of ops) {
      expect(await applyInitSceneOperation(op, { registry, commandContext })).toBe(true);
    }

    expect(executed).toEqual([
      'label resn LIG, {resn}{resi}',
      'distance resi 1, resi 2, d1',
      'distance resi 1, resi 2',
      'animate confs 50 backAndForth',
    ]);
    for (const call of registry.execute.mock.calls) {
      expect(call[1]).toBe(commandContext);
    }
  });

  it('leaves the interval and loop mode to the animate command when the payload omits them', async () => {
    const { executed, registry, commandContext } = makeCommandCtx();

    await applyInitSceneOperation({ op: 'animate', entry: 'confs' }, { registry, commandContext });
    await applyInitSceneOperation({ op: 'animate', entry: 'confs', interval: 250 }, { registry, commandContext });
    // The loop mode is positional, so this one still needs an interval in front.
    await applyInitSceneOperation({ op: 'animate', entry: 'confs', loop: 'backward' }, { registry, commandContext });

    expect(executed).toEqual(['animate confs', 'animate confs 250', 'animate confs 100 backward']);
  });

  it('rejects command operations that leave a required argument out', async () => {
    const cases = [
      [{ op: 'label', selection: 'resn LIG' }, /label operation needs a template/],
      [{ op: 'label', template: '{resn}' }, /label operation needs a selection/],
      [{ op: 'distance', a: 'resi 1' }, /distance operation needs a second selection/],
      [{ op: 'distance', a: 'resi 1', b: 'resi 2', name: 42 }, /distance operation name/],
      [{ op: 'animate', interval: 50 }, /animate operation needs an entry/],
    ];

    for (const [op, message] of cases) {
      const { registry, commandContext } = makeCommandCtx();
      await expect(applyInitSceneOperation(op, { registry, commandContext })).rejects.toThrow(message);
      expect(registry.execute).not.toHaveBeenCalled();
    }
  });

  it('reports a command operation that arrives without a registry', async () => {
    await expect(applyInitSceneOperation(
      { op: 'label', selection: 'all', template: '{elem}' },
      {},
    )).rejects.toThrow('Command registry is unavailable');
  });
});
