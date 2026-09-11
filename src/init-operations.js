import { getNextIsosurfaceName, getNextSurfaceName } from './state.js';
import { getSelSpec, resolveSelection } from './commands/resolve-selection.js';
import { startAnimation } from './commands/animation.js';
import { applyLabelTemplate } from './commands/labeling.js';
import { measureDistance } from './commands/measure.js';

export function decodeInitMapData(op) {
  if (op.encoding === 'base64') {
    const binary = globalThis.atob(op.data || '');
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index++) {
      bytes[index] = binary.charCodeAt(index);
    }
    return bytes.buffer;
  }

  return op.data || '';
}

export function resolveInitSceneSelection(selection) {
  if (typeof selection === 'string') {
    return getSelSpec(resolveSelection(selection));
  }
  return selection || {};
}

function requireService(service, label) {
  if (!service) {
    throw new Error(`${label} service is unavailable`);
  }
  return service;
}

/**
 * Read a payload field that has to name something for a command to act on.
 *
 * @param {*} value - The field's value.
 * @param {string} message - What the operation is missing, for the error.
 * @returns {string} The trimmed value.
 * @throws {Error} When the field is missing, not a string, or blank.
 */
function requireText(value, message) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(message);
  }
  return value.trim();
}

/**
 * Read the command context the command implementations report through.
 *
 * @param {object} ctx - The operation context.
 * @returns {object} The command context.
 * @throws {Error} When the caller supplied none.
 */
function requireCommandContext(ctx) {
  if (!ctx.commandContext) {
    throw new Error('Command context is unavailable');
  }
  return ctx.commandContext;
}

function getSurfaceName(op) {
  if (op.name) {
    return op.name;
  }
  const prefix = typeof op.selection === 'string' ? `${op.selection}_surface` : 'surface';
  return getNextSurfaceName(prefix);
}

/**
 * Apply one initialization operation that the caller did not handle itself.
 *
 * Scene operations use the services on the context; the command operations
 * (`label`, `distance`, `animate`) call the implementations behind the typed
 * commands with the payload's own fields and `ctx.commandContext`, so they
 * behave exactly like the typed commands without a command line in between: a
 * template, a measurement name or an entry name that contains a comma or a
 * space survives, where command text would have been re-split.
 * Failures are thrown for the caller to report; they never stop the caller
 * from applying the operations that follow.
 *
 * @param {object} op - The operation from the initialization payload.
 * @param {object} ctx - Services and command wiring: `surfaceService`,
 *   `mapService`, `commandContext`.
 * @returns {Promise<boolean>} Whether the operation was recognized.
 * @throws {Error} When the operation is malformed, a service it needs is
 *   missing, or the command it runs fails.
 */
export async function applyInitSceneOperation(op, ctx) {
  if (op.op === 'label') {
    const selection = requireText(op.selection, 'label operation needs a selection');
    const template = requireText(op.template, 'label operation needs a template');
    applyLabelTemplate(selection, template, requireCommandContext(ctx));
    return true;
  }

  if (op.op === 'distance') {
    const a = requireText(op.a, 'distance operation needs a first selection');
    const b = requireText(op.b, 'distance operation needs a second selection');
    // A payload with no name passes none, so the command numbers the
    // measurement itself.
    const name = op.name == null
      ? null
      : requireText(op.name, 'distance operation name must be a non-empty string');
    measureDistance(a, b, name, requireCommandContext(ctx));
    return true;
  }

  if (op.op === 'animate') {
    const entry = requireText(op.entry, 'animate operation needs an entry');
    // Anything the payload leaves out is left to the command's own defaults.
    startAnimation(entry, op.interval ?? null, op.loop ?? null, requireCommandContext(ctx));
    return true;
  }

  if (op.op === 'add_surface') {
    const surfaceService = requireService(ctx.surfaceService, 'Surface');
    const selection = resolveInitSceneSelection(op.selection);
    const parentName = surfaceService.findSingleSurfaceParent(selection) || null;
    await surfaceService.createSurface({
      name: getSurfaceName(op, selection),
      selection,
      type: op.type || 'molecular',
      parentName,
      color: op.color || '#FFFFFF',
      opacity: op.opacity ?? 0.75,
      mode: op.mode || 'surface',
    });
    return true;
  }

  if (op.op === 'remove_surface') {
    const surfaceService = requireService(ctx.surfaceService, 'Surface');
    surfaceService.removeSurface(op.name);
    return true;
  }

  if (op.op === 'add_map') {
    const mapService = requireService(ctx.mapService, 'Map');
    mapService.createMap({
      name: op.name,
      data: decodeInitMapData(op),
      format: op.format,
      color: op.color || '#38BDF8',
      opacity: op.opacity ?? 1,
      showBoundingBox: op.showBoundingBox === true,
    });
    return true;
  }

  if (op.op === 'remove_map') {
    const mapService = requireService(ctx.mapService, 'Map');
    mapService.removeMap(op.name);
    return true;
  }

  if (op.op === 'add_isosurface') {
    const mapService = requireService(ctx.mapService, 'Map');
    const selection = op.selection == null ? null : resolveInitSceneSelection(op.selection);
    mapService.createIsosurface({
      name: op.name || getNextIsosurfaceName(),
      mapName: op.mapName,
      level: op.level,
      selection,
      buffer: op.buffer,
      carve: op.carve,
      representation: op.representation || 'mesh',
      color: op.color || '#0000FF',
      opacity: op.opacity ?? 0.75,
    });
    return true;
  }

  if (op.op === 'remove_isosurface') {
    const mapService = requireService(ctx.mapService, 'Map');
    mapService.removeIsosurface(op.name);
    return true;
  }

  return false;
}
