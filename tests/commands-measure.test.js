import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createCommandRegistry } from '../src/commands/registry.js';
import { registerMeasureCommands } from '../src/commands/measure.js';
import { getState, removeMeasurement, buildDefaultTree } from '../src/state.js';

const mockViewer = {
  selectedAtoms: vi.fn(),
  addCylinder: vi.fn(() => ({ id: 'cyl' })),
  addLabel: vi.fn(() => ({ id: 'lbl' })),
  removeShape: vi.fn(),
  removeLabel: vi.fn(),
};

vi.mock('../src/viewer.js', () => ({ getViewer: () => mockViewer, scheduleRender: vi.fn() }));
vi.mock('../src/commands/resolve-selection.js', () => ({
  resolveSelection: (text) => ({ text }),
  getSelSpec: (result) => ({ sel: result.text }),
}));

describe('distance', () => {
  let registry;
  let terminal;
  let ctx;

  beforeEach(() => {
    registry = createCommandRegistry();
    registerMeasureCommands(registry);
    terminal = { lines: [], print(msg, type) { this.lines.push({ msg, type }); } };
    ctx = { terminal };
    for (const name of [...getState().measurements.keys()]) removeMeasurement(name);
    mockViewer.selectedAtoms.mockReset();
    mockViewer.addCylinder.mockClear();
    mockViewer.addLabel.mockClear();
  });

  it('draws a dashed cylinder and label between selection centroids', () => {
    mockViewer.selectedAtoms.mockImplementation(({ sel }) =>
      sel === 'resi 1' ? [{ x: 0, y: 0, z: 0 }, { x: 2, y: 0, z: 0 }] : [{ x: 1, y: 4, z: 0 }]);
    registry.execute('distance resi 1, resi 2, d1', ctx);
    expect(mockViewer.addCylinder).toHaveBeenCalledWith(expect.objectContaining({ start: { x: 1, y: 0, z: 0 }, end: { x: 1, y: 4, z: 0 }, dashed: true }));
    expect(mockViewer.addLabel.mock.calls[0][0]).toBe('4.00 Å');
    expect(getState().measurements.get('d1').distance).toBeCloseTo(4);
    expect(terminal.lines[0].msg).toBe('Distance d1: 4.00 Å');
  });

  it('auto-names measurements and rejects empty selections', () => {
    mockViewer.selectedAtoms.mockImplementation(({ sel }) => (sel === 'empty' ? [] : [{ x: 0, y: 0, z: 0 }]));
    registry.execute('distance resi 1, resi 2', ctx);
    expect([...getState().measurements.keys()]).toEqual(['distance1']);
    expect(() => registry.execute('distance resi 1, empty', ctx)).toThrow(/empty/);
    expect(() => registry.execute('distance resi 1', ctx)).toThrow(/Usage/);
  });

  it('remove deletes the shapes and the state entry', () => {
    mockViewer.selectedAtoms.mockImplementation(() => [{ x: 0, y: 0, z: 0 }]);
    registry.execute('distance a, b, d2', ctx);
    const entry = removeMeasurement('d2');
    expect(entry.shape).toEqual({ id: 'cyl' });
    expect(getState().measurements.has('d2')).toBe(false);
  });

  it('produces a collapsed: false group node in the tree', () => {
    mockViewer.selectedAtoms.mockImplementation(() => [{ x: 0, y: 0, z: 0 }]);
    registry.execute('distance a, b, m1', ctx);
    const tree = buildDefaultTree(getState());
    const measurementsGroup = tree.find(node => node.type === 'group' && node.name === 'Measurements');
    expect(measurementsGroup).toEqual({
      type: 'group',
      name: 'Measurements',
      collapsed: false,
      children: [{ type: 'measurement', name: 'm1' }],
    });
  });
});
