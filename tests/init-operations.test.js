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
  // These operations call the command implementations with the payload's own
  // fields, so there is no command text to inspect here. That the fields reach
  // the commands intact, and that the commands then behave as when typed, is
  // covered end to end in static-offline-smoke.test.js, which boots the app
  // with the payload; the implementations themselves are covered by their own
  // command tests.

  it('rejects command operations that leave a required argument out', async () => {
    const cases = [
      [{ op: 'label', selection: 'resn LIG' }, /label operation needs a template/],
      [{ op: 'label', template: '{resn}' }, /label operation needs a selection/],
      [{ op: 'distance', a: 'resi 1' }, /distance operation needs a second selection/],
      [{ op: 'distance', a: 'resi 1', b: 'resi 2', name: 42 }, /distance operation name/],
      [{ op: 'animate', interval: 50 }, /animate operation needs an entry/],
    ];

    for (const [op, message] of cases) {
      const commandContext = { terminal: { print: vi.fn() } };
      await expect(applyInitSceneOperation(op, { commandContext })).rejects.toThrow(message);
      // The operation was rejected before any command implementation ran, so
      // nothing was drawn and nothing was reported.
      expect(commandContext.terminal.print).not.toHaveBeenCalled();
    }
  });

  it('reports a command operation that arrives without a command context', async () => {
    await expect(applyInitSceneOperation(
      { op: 'label', selection: 'all', template: '{elem}' },
      {},
    )).rejects.toThrow('Command context is unavailable');
  });
});
