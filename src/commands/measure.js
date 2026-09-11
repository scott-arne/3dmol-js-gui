import { parseArgs } from './registry.js';
import { getSelSpec, resolveSelection } from './resolve-selection.js';
import { getViewer, scheduleRender } from '../viewer.js';
import { addMeasurement, getNextMeasurementName } from '../state.js';

function centroid(atoms) {
  const sum = atoms.reduce((acc, a) => ({ x: acc.x + a.x, y: acc.y + a.y, z: acc.z + a.z }), { x: 0, y: 0, z: 0 });
  return { x: sum.x / atoms.length, y: sum.y / atoms.length, z: sum.z / atoms.length };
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
      const viewer = getViewer();
      const atomsA = viewer.selectedAtoms(getSelSpec(resolveSelection(textA)));
      const atomsB = viewer.selectedAtoms(getSelSpec(resolveSelection(textB)));
      if (!atomsA.length || !atomsB.length) throw new Error('distance: one of the selections is empty');
      const start = centroid(atomsA);
      const end = centroid(atomsB);
      const distance = Math.hypot(end.x - start.x, end.y - start.y, end.z - start.z);
      const shape = viewer.addCylinder({ start, end, radius: 0.08, dashed: true, color: 'yellow', fromCap: 1, toCap: 1 });
      const label = viewer.addLabel(`${distance.toFixed(2)} Å`, {
        position: { x: (start.x + end.x) / 2, y: (start.y + end.y) / 2, z: (start.z + end.z) / 2 },
        backgroundOpacity: 0.6, fontSize: 12,
      });
      addMeasurement(name, { a: textA, b: textB, distance, start, end, shape, label });
      scheduleRender();
      ctx.terminal.print(`Distance ${name}: ${distance.toFixed(2)} Å`, 'result');
    },
  });
}
