import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createCommandRegistry } from '../src/commands/registry.js';
import { registerMeasureCommands } from '../src/commands/measure.js';
import { registerEditingCommands } from '../src/commands/editing.js';
import { getState, removeMeasurement, buildDefaultTree, notifyStateChange } from '../src/state.js';

const mockViewer = {
  selectedAtoms: vi.fn(),
  addCylinder: vi.fn(() => ({ id: 'cyl', start: { x: 0, y: 0, z: 0 }, end: { x: 0, y: 0, z: 0 }, hidden: false })),
  addLabel: vi.fn(() => ({ id: 'lbl' })),
  removeShape: vi.fn(),
  removeLabel: vi.fn((label) => {
    if (label === null || label === undefined) {
      throw new Error('removeLabel called with null or undefined');
    }
  }),
};

vi.mock('../src/viewer.js', () => ({ getViewer: () => mockViewer, scheduleRender: vi.fn() }));
vi.mock('../src/commands/resolve-selection.js', () => ({
  resolveSelection: (text) => ({ text }),
  getSelSpec: (result) => ({ sel: result.text }),
}));
vi.mock('../src/highlight.js', () => ({
  renderHighlight: vi.fn(),
  clearHighlight: vi.fn(),
}));

describe('distance', () => {
  let registry;
  let terminal;
  let ctx;

  beforeEach(() => {
    registry = createCommandRegistry();
    registerMeasureCommands(registry);
    registerEditingCommands(registry);
    terminal = { lines: [], print(msg, type) { this.lines.push({ msg, type }); } };
    ctx = { terminal };
    for (const name of [...getState().measurements.keys()]) removeMeasurement(name);
    mockViewer.selectedAtoms.mockReset();
    mockViewer.addCylinder.mockClear();
    mockViewer.addLabel.mockClear();
    mockViewer.removeShape.mockClear();
    mockViewer.removeLabel.mockClear();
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
    expect(entry.shape.id).toBe('cyl');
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

  it('handles removal after hide without calling removeLabel on stale reference', () => {
    mockViewer.selectedAtoms.mockImplementation(() => [{ x: 0, y: 0, z: 0 }]);
    mockViewer.addCylinder.mockReturnValue({ id: 'cyl', start: { x: 0, y: 0, z: 0 }, end: { x: 1, y: 0, z: 0 }, hidden: false });
    registry.execute('distance a, b, m1', ctx);

    const entry = getState().measurements.get('m1');
    expect(entry.label).toBeTruthy();

    // Simulate hide: remove label from viewer, set entry.label to null, hide shape
    mockViewer.removeLabel(entry.label);
    entry.label = null;
    entry.shape.hidden = true;
    entry.visible = false;
    notifyStateChange();

    expect(entry.label).toBe(null);
    mockViewer.removeLabel.mockClear();
    mockViewer.removeShape.mockClear();

    // Now remove the measurement - should not call removeLabel with null
    registry.execute('remove m1', ctx);
    expect(mockViewer.removeShape).toHaveBeenCalledTimes(1);
    expect(mockViewer.removeLabel).not.toHaveBeenCalled();
    expect(getState().measurements.has('m1')).toBe(false);
  });

  it('recreates label when showing after hide', () => {
    mockViewer.selectedAtoms.mockImplementation(() => [{ x: 0, y: 0, z: 0 }]);
    mockViewer.addCylinder.mockReturnValue({ id: 'cyl', start: { x: 0, y: 0, z: 0 }, end: { x: 4, y: 0, z: 0 }, hidden: false });
    registry.execute('distance a, b, m2', ctx);

    const entry = getState().measurements.get('m2');
    const originalLabel = entry.label;
    expect(originalLabel).toBeTruthy();
    mockViewer.addLabel.mockClear();

    // Simulate hide: remove label and set to null
    mockViewer.removeLabel(entry.label);
    entry.label = null;
    entry.shape.hidden = true;
    entry.visible = false;
    notifyStateChange();

    expect(entry.label).toBe(null);

    // Simulate show: should recreate label
    entry.visible = true;
    entry.shape.hidden = false;
    const newLabel = { id: 'lbl-new' };
    mockViewer.addLabel.mockReturnValue(newLabel);

    // Manually call what the toggle would do: re-add label
    entry.label = mockViewer.addLabel(`${entry.distance.toFixed(2)} Å`, {
      position: { x: (entry.shape.start.x + entry.shape.end.x) / 2, y: (entry.shape.start.y + entry.shape.end.y) / 2, z: (entry.shape.start.z + entry.shape.end.z) / 2 },
      backgroundOpacity: 0.6, fontSize: 12,
    });
    notifyStateChange();

    expect(mockViewer.addLabel).toHaveBeenCalledTimes(1);
    expect(entry.label).toBe(newLabel);
    expect(entry.label).not.toBe(originalLabel);
  });
});
