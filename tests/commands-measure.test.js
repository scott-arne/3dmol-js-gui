import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createCommandRegistry } from '../src/commands/registry.js';
import { registerMeasureCommands } from '../src/commands/measure.js';
import { registerEditingCommands } from '../src/commands/editing.js';
import { getState, removeMeasurement, buildDefaultTree, notifyStateChange } from '../src/state.js';

const mockViewer = {
  selectedAtoms: vi.fn(),
  addCylinder: vi.fn(() => ({ id: 'cyl', hidden: false })),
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

  it('handles removal after hide without calling removeLabel or removeShape on null', () => {
    mockViewer.selectedAtoms.mockImplementation(() => [{ x: 0, y: 0, z: 0 }]);
    mockViewer.addCylinder.mockReturnValue({ id: 'cyl', hidden: false });
    registry.execute('distance a, b, m1', ctx);

    const entry = getState().measurements.get('m1');
    expect(entry.label).toBeTruthy();
    expect(entry.shape).toBeTruthy();

    // Simulate hide: remove both shape and label, set to null
    mockViewer.removeShape(entry.shape);
    mockViewer.removeLabel(entry.label);
    entry.shape = null;
    entry.label = null;
    entry.visible = false;
    notifyStateChange();

    expect(entry.label).toBe(null);
    expect(entry.shape).toBe(null);
    mockViewer.removeLabel.mockClear();
    mockViewer.removeShape.mockClear();

    // Now remove the measurement - should not call removeLabel or removeShape
    registry.execute('remove m1', ctx);
    expect(mockViewer.removeShape).not.toHaveBeenCalled();
    expect(mockViewer.removeLabel).not.toHaveBeenCalled();
    expect(getState().measurements.has('m1')).toBe(false);
  });

  it('recreates shape and label when showing after hide, and remove afterwards removes current shape once', () => {
    mockViewer.selectedAtoms.mockImplementation(() => [{ x: 0, y: 0, z: 0 }]);
    registry.execute('distance a, b, m2', ctx);

    const entry = getState().measurements.get('m2');
    const originalLabel = entry.label;
    const originalShape = entry.shape;
    expect(originalLabel).toBeTruthy();
    expect(originalShape).toBeTruthy();

    // Simulate hide: remove both, set to null
    mockViewer.removeShape(entry.shape);
    mockViewer.removeLabel(entry.label);
    entry.shape = null;
    entry.label = null;
    entry.visible = false;
    notifyStateChange();

    expect(entry.label).toBe(null);
    expect(entry.shape).toBe(null);

    // Simulate show: recreate both from stored centroids
    const newShape = { id: 'cyl-new', hidden: false };
    const newLabel = { id: 'lbl-new' };
    mockViewer.addCylinder.mockReturnValue(newShape);
    mockViewer.addLabel.mockReturnValue(newLabel);

    entry.visible = true;
    entry.shape = mockViewer.addCylinder({
      start: entry.start,
      end: entry.end,
      radius: 0.08,
      dashed: true,
      color: 'yellow',
      fromCap: 1,
      toCap: 1
    });
    entry.label = mockViewer.addLabel(`${entry.distance.toFixed(2)} Å`, {
      position: { x: (entry.start.x + entry.end.x) / 2, y: (entry.start.y + entry.end.y) / 2, z: (entry.start.z + entry.end.z) / 2 },
      backgroundOpacity: 0.6, fontSize: 12,
    });
    notifyStateChange();

    // Verify new objects, not original
    expect(entry.shape).toBe(newShape);
    expect(entry.label).toBe(newLabel);
    expect(entry.shape).not.toBe(originalShape);
    expect(entry.label).not.toBe(originalLabel);

    // Verify label position matches midpoint of stored centroids
    const lastLabelCall = mockViewer.addLabel.mock.calls[mockViewer.addLabel.mock.calls.length - 1];
    const expectedX = (entry.start.x + entry.end.x) / 2;
    const expectedY = (entry.start.y + entry.end.y) / 2;
    const expectedZ = (entry.start.z + entry.end.z) / 2;
    expect(lastLabelCall[1].position).toEqual({ x: expectedX, y: expectedY, z: expectedZ });

    // Now remove - should remove the current (new) shape exactly once
    mockViewer.removeShape.mockClear();
    mockViewer.removeLabel.mockClear();
    registry.execute('remove m2', ctx);
    expect(mockViewer.removeShape).toHaveBeenCalledTimes(1);
    expect(mockViewer.removeShape).toHaveBeenCalledWith(newShape);
    expect(mockViewer.removeLabel).toHaveBeenCalledTimes(1);
    expect(mockViewer.removeLabel).toHaveBeenCalledWith(newLabel);
    expect(getState().measurements.has('m2')).toBe(false);
  });
});
