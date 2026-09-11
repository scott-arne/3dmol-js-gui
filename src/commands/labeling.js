import { parseArgs } from './registry.js';
import { resolveSelection } from './resolve-selection.js';
import { getViewer, addTrackedLabel, clearAllLabels, scheduleRender } from '../viewer.js';

/**
 * Valid label property names that can be used with the label command.
 *
 * @type {string[]}
 */
const VALID_PROPS = ['name', 'atom', 'resn', 'resi', 'chain', 'elem', 'index'];

/**
 * Map from user-facing label property names to 3Dmol.js atom property names.
 *
 * @type {Object<string, string>}
 */
const PROP_MAP = {
  name: 'atom',
  atom: 'atom',
  resn: 'resn',
  resi: 'resi',
  chain: 'chain',
  elem: 'elem',
  index: 'serial',
};

/**
 * Matches one `{name}` placeholder of a label template. Shared: `matchAll` and
 * `replace` both leave `lastIndex` at 0, so the instance carries no state
 * between uses.
 */
const PLACEHOLDER = /\{(\w+)\}/g;

/**
 * Draw one label per selected atom from a placeholder template.
 *
 * This is the implementation behind the template form of the `label` command.
 * It takes the selection and the template as they are, so callers that already
 * hold them separately — the initialization payload above all — never have to
 * assemble a command line that a comma would split in the wrong place.
 *
 * The whole template is validated before the first label is drawn: a template
 * rejected halfway through the selection would leave the labels it already
 * drew in the scene, with no command that removes just those.
 *
 * @param {string} selStr - The selection expression.
 * @param {string} template - The template, e.g. `{resn}{resi}:{chain}`.
 * @param {object} ctx - The command context, used to report the label count.
 * @throws {Error} When a placeholder names an unknown property, or a brace of
 *   the template does not belong to a placeholder.
 */
export function applyLabelTemplate(selStr, template, ctx) {
  for (const match of template.matchAll(PLACEHOLDER)) {
    if (!VALID_PROPS.includes(match[1])) {
      throw new Error(
        `Unknown label placeholder "${match[1]}". Valid: ${VALID_PROPS.join(', ')}`
      );
    }
  }
  // Braces left over once the placeholders are removed are a typo, not literal
  // text: labeling every atom "{resn" is never what the user meant.
  if (/[{}]/.test(template.replace(PLACEHOLDER, ''))) {
    throw new Error(
      `Malformed label template "${template}". Placeholders are {name}: ${VALID_PROPS.join(', ')}`
    );
  }

  const result = resolveSelection(selStr);
  const atoms = result.spec ? getViewer().selectedAtoms(result.spec) : result.atoms;
  for (const atom of atoms) {
    const text = template.replace(PLACEHOLDER, (_, key) => String(atom[PROP_MAP[key]]));
    addTrackedLabel(text, { x: atom.x, y: atom.y, z: atom.z });
  }
  scheduleRender();

  ctx.terminal.print(`Labeled ${atoms.length} atom(s)`, 'result');
}

/**
 * Register the labeling commands (label, unlabel) into the given command
 * registry.
 *
 * @param {object} registry - The command registry to register commands with.
 */
export function registerLabelingCommands(registry) {
  registry.register('label', {
    handler: (args, ctx) => {
      // A brace marks a template, and a template is split off at the last comma
      // before it rather than by parseArgs: the literal text of a template may
      // hold commas of its own ("{resn}{resi}, chain {chain}"), and splitting
      // on every comma would give the selection text that belongs to the label.
      // The template's case is kept, because its literal text is part of the
      // label the user asked for. The selection still goes through parseArgs,
      // so that empty segments are dropped as before and a selection that names
      // an entry containing a comma is spaced the way the property form spaces
      // it.
      const brace = args.indexOf('{');
      if (brace !== -1) {
        const split = args.lastIndexOf(',', brace);
        const selection = split === -1 ? '' : parseArgs(args.slice(0, split)).join(', ');
        const template = args.slice(split + 1).trim();
        if (!selection || !template) {
          throw new Error('Usage: label <selection>, <property|template>');
        }
        applyLabelTemplate(selection, template, ctx);
        return;
      }

      const parts = parseArgs(args);
      if (parts.length < 2) {
        throw new Error('Usage: label <selection>, <property|template>');
      }
      const selStr = parts.slice(0, -1).join(', ').trim();
      const property = parts[parts.length - 1].trim().toLowerCase();
      if (!VALID_PROPS.includes(property)) {
        throw new Error(
          `Unknown label property "${property}". Valid: ${VALID_PROPS.join(', ')}`
        );
      }

      const result = resolveSelection(selStr);
      const viewer = getViewer();
      let atoms;
      if (result.spec) {
        atoms = viewer.selectedAtoms(result.spec);
      } else {
        atoms = result.atoms;
      }

      const atomProp = PROP_MAP[property];
      if (['resn', 'resi', 'chain'].includes(property)) {
        atoms = atoms.filter(a => a.atom === 'CA');
      }
      for (const atom of atoms) {
        addTrackedLabel(String(atom[atomProp]), { x: atom.x, y: atom.y, z: atom.z });
      }
      scheduleRender();

      ctx.terminal.print(`Added ${atoms.length} labels (${property})`, 'result');
    },
    usage: 'label <selection>, <property|template>',
    help: 'Add labels to atoms. Properties: name, resn, resi, chain, elem, index. '
      + 'A template such as {resn}{resi} labels every selected atom with the placeholders filled in.',
  });

  registry.register('unlabel', {
    handler: (args, ctx) => {
      clearAllLabels();
      scheduleRender();
      ctx.terminal.print('All labels removed', 'result');
    },
    usage: 'unlabel',
    help: 'Remove all labels from the viewer.',
  });
}
