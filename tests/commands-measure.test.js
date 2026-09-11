import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createCommandRegistry } from '../src/commands/registry.js';
import { measureDistance, registerMeasureCommands } from '../src/commands/measure.js';
import { registerEditingCommands } from '../src/commands/editing.js';
import { getState, removeMeasurement } from '../src/state.js';

const mockViewer = {
  selectedAtoms: vi.fn(),
  addCylinder: vi.fn(() => ({ id: 'cyl' })),
  addLabel: vi.fn(() => ({ id: 'lbl' })),
  removeShape: vi.fn(),
  removeLabel: vi.fn((label) => {
    if (label === null || label === undefined) {
      throw new Error('removeLabel called with null or undefined');
    }
  }),
};

// Selections that resolve to atoms rather than to a spec. Atom-level results
// are what the multi-model regression below turns on, so tests opt in per
// selection text.
const atomResults = new Map();

vi.mock('../src/viewer.js', () => ({
  getViewer: () => mockViewer,
  scheduleRender: vi.fn(),
  clearAllLabels: vi.fn(),
  registerLabelRebuilder: vi.fn(),
}));
vi.mock('../src/commands/resolve-selection.js', () => ({
  resolveSelection: (text) => (atomResults.has(text)
    ? { atoms: atomResults.get(text) }
    : { spec: { sel: text } }),
  getSelSpec: (result) => (result.spec ? result.spec : { serial: result.atoms.map((a) => a.serial) }),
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
    atomResults.clear();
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
    expect(mockViewer.addCylinder).toHaveBeenCalledWith(expect.objectContaining({
      start: { x: 1, y: 0, z: 0 },
      end: { x: 1, y: 4, z: 0 },
      radius: 0.08,
      dashed: true,
      fromCap: 1,
      toCap: 1,
    }));
    expect(mockViewer.addLabel.mock.calls[0][0]).toBe('4.00 Å');
    expect(mockViewer.addLabel.mock.calls[0][1].position).toEqual({ x: 1, y: 2, z: 0 });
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
    const { shape, label } = getState().measurements.get('d2');

    registry.execute('remove d2', ctx);

    expect(mockViewer.removeShape).toHaveBeenCalledTimes(1);
    expect(mockViewer.removeShape).toHaveBeenCalledWith(shape);
    expect(mockViewer.removeLabel).toHaveBeenCalledTimes(1);
    expect(mockViewer.removeLabel).toHaveBeenCalledWith(label);
    expect(getState().measurements.has('d2')).toBe(false);
  });

  it('rejects a name that is already taken instead of orphaning its graphics', () => {
    mockViewer.selectedAtoms.mockImplementation(() => [{ x: 0, y: 0, z: 0 }]);
    registry.execute('distance a, b, dup', ctx);
    const first = getState().measurements.get('dup');
    mockViewer.addCylinder.mockClear();
    mockViewer.addLabel.mockClear();

    expect(() => registry.execute('distance a, b, dup', ctx))
      .toThrow('distance: measurement "dup" already exists; remove it first');

    expect(mockViewer.addCylinder).not.toHaveBeenCalled();
    expect(mockViewer.addLabel).not.toHaveBeenCalled();
    expect(getState().measurements.get('dup')).toBe(first);
  });

  it('uses the resolved atoms directly so duplicate serials in other models are excluded', () => {
    // The same serial exists in both loaded models; only the first model's
    // atom was selected.
    const selected = [{ serial: 1, x: 0, y: 0, z: 0 }];
    atomResults.set('sele_a', selected);
    mockViewer.selectedAtoms.mockImplementation((spec) => {
      if (spec && Array.isArray(spec.serial)) {
        return [{ serial: 1, x: 0, y: 0, z: 0 }, { serial: 1, x: 10, y: 0, z: 0 }];
      }
      return [{ x: 0, y: 6, z: 0 }];
    });

    registry.execute('distance sele_a, resi 2, d3', ctx);

    expect(mockViewer.selectedAtoms).not.toHaveBeenCalledWith(expect.objectContaining({ serial: [1] }));
    const entry = getState().measurements.get('d3');
    expect(entry.start).toEqual({ x: 0, y: 0, z: 0 });
    expect(entry.distance).toBeCloseTo(6);
  });

  it('measureDistance keeps commas in the name and the selections, and numbers an omitted name', () => {
    // The initialization payload calls this directly, so nothing splits its
    // fields on commas the way parseArgs splits a typed command line.
    mockViewer.selectedAtoms.mockImplementation(() => [{ x: 0, y: 0, z: 0 }]);

    measureDistance('chain A, resi 1', 'resi 2', 'd1, alt', ctx);
    measureDistance('resi 1', 'resi 2', null, ctx);

    expect(mockViewer.selectedAtoms).toHaveBeenCalledWith({ sel: 'chain A, resi 1' });
    expect([...getState().measurements.keys()]).toEqual(['d1, alt', 'distance1']);
    expect(terminal.lines.map((line) => line.msg)).toEqual([
      'Distance d1, alt: 0.00 Å',
      'Distance distance1: 0.00 Å',
    ]);
  });
});
