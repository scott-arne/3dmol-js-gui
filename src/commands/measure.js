import { parseArgs } from './registry.js';
import { resolveSelection } from './resolve-selection.js';
import { getViewer, scheduleRender } from '../viewer.js';
import { addMeasurement, getNextMeasurementName, getState } from '../state.js';
import { createMeasurementGraphics } from '../measurements.js';

function centroid(atoms) {
  const sum = atoms.reduce((acc, a) => ({ x: acc.x + a.x, y: acc.y + a.y, z: acc.z + a.z }), { x: 0, y: 0, z: 0 });
  return { x: sum.x / atoms.length, y: sum.y / atoms.length, z: sum.z / atoms.length };
}

/**
 * Resolve a selection expression to atoms.
 *
 * Results that already carry atoms are used as-is: converting them back to a
 * serial spec and re-querying the viewer would also pick up atoms that share
 * those serials in other models.
 */
function resolveAtoms(viewer, text) {
  const result = resolveSelection(text);
  if (result.spec) {
    return viewer.selectedAtoms(result.spec);
  }
  return result.atoms || [];
}

/**
 * Register the measurement commands (distance).
 * @param {object} registry
 */
export function registerMeasureCommands(registry) {
  registry.register('distance', {
    usage: 'distance <selection A>, <selection B> [, <name>]',
    help: 'Draw a dashed distance between the centroids of two selections.',
    handler: (args, ctx) => {
      const parts = parseArgs(args).map((p) => p.trim()).filter(Boolean);
      if (parts.length < 2) throw new Error('Usage: distance <selection A>, <selection B> [, <name>]');
      const [textA, textB] = parts;
      const name = parts[2] || getNextMeasurementName();
      // Reject before drawing: overwriting the entry would strand the previous
      // measurement's cylinder and label in the viewer with no way to remove them.
      if (getState().measurements.has(name)) {
        throw new Error(`distance: measurement "${name}" already exists; remove it first`);
      }
      const viewer = getViewer();
      const atomsA = resolveAtoms(viewer, textA);
      const atomsB = resolveAtoms(viewer, textB);
      if (!atomsA.length || !atomsB.length) throw new Error('distance: one of the selections is empty');
      const start = centroid(atomsA);
      const end = centroid(atomsB);
      const distance = Math.hypot(end.x - start.x, end.y - start.y, end.z - start.z);
      const entry = createMeasurementGraphics({ a: textA, b: textB, distance, start, end }, viewer);
      addMeasurement(name, entry);
      scheduleRender();
      ctx.terminal.print(`Distance ${name}: ${distance.toFixed(2)} Å`, 'result');
    },
  });
}
