import { getViewer, scheduleRender } from '../viewer.js';
import { getState } from '../state.js';

const LOOPS = ['forward', 'backward', 'backAndForth'];
/** Frame interval the animate command uses when the caller gives none. */
export const DEFAULT_INTERVAL_MS = 100;
// setInterval stores its delay in a signed 32-bit integer, so a larger value
// overflows and the browser falls back to firing every millisecond. Such an
// interval is rejected instead of turning into an animation nobody asked for.
const MAX_INTERVAL_MS = 2147483647;
const ANIMATE_USAGE =
  'animate <entry> [interval_ms] [forward|backward|backAndForth] | animate stop [entry]';
const FRAME_USAGE = 'frame <entry> <n>';

// Per-entry interval ids keyed by entry name; 3Dmol's viewer-wide animate() and
// setFrame() would move every model, so each framed entry gets its own scheduler
// that drives model.setFrame() alone.
const timers = new Map();

function frameEntry(name) {
  const obj = getState().objects.get(name);
  if (!obj) throw new Error(`Unknown entry "${name}"`);
  if (!(obj.frames > 1)) throw new Error(`Entry "${name}" has no frames`);
  return obj;
}

/**
 * Read an argument that has to be a whole, non-negative decimal number.
 *
 * Number.parseInt stops at the first character it cannot read, so it turns
 * "10ms" into 10, "1e3" into 1 and "1.9" into 1. An animation argument is
 * rejected in those cases rather than quietly reinterpreted, because the value
 * it silently produces is not the one the user typed.
 *
 * @param {string} token - The raw argument token.
 * @returns {number|null} The value, or null when the token is not a whole number.
 */
function wholeNumber(token) {
  if (!/^\d+$/.test(token)) return null;
  const value = Number(token);
  return Number.isSafeInteger(value) ? value : null;
}

/**
 * Split argument tokens into an entry name and the arguments that follow it.
 *
 * Entry names may contain spaces, so the name is the longest run of leading
 * tokens that names a loaded entry and the rest are the command's own
 * arguments. When one entry name is a prefix of another, the longer one wins.
 *
 * @param {string[]} parts - The argument tokens.
 * @returns {{name: string, rest: string[]}|null} The split, or null when no run
 *   of leading tokens names a loaded entry.
 */
function splitEntryName(parts) {
  const { objects } = getState();
  for (let count = parts.length; count > 0; count--) {
    const name = parts.slice(0, count).join(' ');
    if (objects.has(name)) return { name, rest: parts.slice(count) };
  }
  return null;
}

/**
 * Stop the animation of one entry, if it has one running.
 *
 * Safe to call for entries that were never animated, so removal paths can call
 * it unconditionally.
 *
 * @param {string} name - The entry name.
 */
export function stopEntryAnimation(name) {
  const timer = timers.get(name);
  if (timer !== undefined) {
    clearInterval(timer);
    timers.delete(name);
  }
}

/**
 * Stop every running entry animation.
 */
export function stopAllAnimations() {
  for (const name of [...timers.keys()]) {
    stopEntryAnimation(name);
  }
}

/**
 * Start animating the frames of one entry.
 *
 * This is the implementation behind the `animate` command. The entry is named
 * in full by the caller, so a caller that already holds the name — the
 * initialization payload above all — is not subject to the command line's
 * guess at where a name with spaces ends: an entry called "confs 50" cannot
 * capture a request to animate "confs" at 50 ms.
 *
 * @param {string} entry - The entry name, exactly as it is in the state.
 * @param {number|string|null} [interval] - Frame interval in ms; null or
 *   omitted uses the command's default.
 * @param {?string} [loop] - `forward`, `backward` or `backAndForth`; null or
 *   omitted uses `forward`.
 * @param {object} ctx - The command context, used to report the animation.
 * @throws {Error} When the entry is unknown or has no frames, the interval is
 *   not a whole number of milliseconds in range, or the loop mode is unknown.
 */
export function startAnimation(entry, interval, loop, ctx) {
  const obj = frameEntry(entry);
  const intervalMs = interval == null ? DEFAULT_INTERVAL_MS : wholeNumber(String(interval));
  if (intervalMs === null || intervalMs < 1 || intervalMs > MAX_INTERVAL_MS) {
    throw new Error(`Invalid interval "${interval}"`);
  }
  const mode = loop == null ? 'forward' : loop;
  if (!LOOPS.includes(mode)) throw new Error(`Unknown loop mode "${mode}" (forward, backward, backAndForth)`);
  // Only after the arguments are known good: a rejected request must leave an
  // animation that is already running on this entry alone.
  stopEntryAnimation(entry);
  let frame = mode === 'backward' ? obj.frames - 1 : 0;
  let direction = mode === 'backward' ? -1 : 1;
  const timer = setInterval(() => {
    // Deleting, clearing, or renaming an entry leaves this timer holding a
    // model that is no longer in the scene under this name, and no longer
    // stoppable by it. Stop rather than animate a stale entry.
    if (getState().objects.get(entry) !== obj) {
      stopEntryAnimation(entry);
      return;
    }
    obj.model.setFrame(frame);
    getViewer().render();
    frame += direction;
    if (frame >= obj.frames || frame < 0) {
      if (mode === 'backAndForth') {
        direction = -direction;
        frame += 2 * direction;
      } else {
        frame = mode === 'backward' ? obj.frames - 1 : 0;
      }
    }
  }, intervalMs);
  timers.set(entry, timer);
  ctx.terminal.print(`Animating ${entry} (${intervalMs} ms, ${mode})`, 'result');
}

/**
 * Register animate and frame commands.
 *
 * @param {object} registry - The command registry to register commands with.
 */
export function registerAnimationCommands(registry) {
  registry.register('animate', {
    usage: ANIMATE_USAGE,
    help: 'Animate the frames of one entry loaded with frames; stop halts one entry or all.',
    handler: (args, ctx) => {
      const parts = args.trim().split(/\s+/).filter(Boolean);
      if (!parts.length) throw new Error(`Usage: ${ANIMATE_USAGE}`);
      if (parts[0] === 'stop') {
        // The rest of the line is one entry name, so an entry named with spaces
        // can be stopped. "stop" itself stays reserved: an entry called "stop"
        // cannot be started through this command.
        const target = parts.slice(1).join(' ');
        const targets = target ? [target] : [...timers.keys()];
        targets.forEach(stopEntryAnimation);
        ctx.terminal.print(target ? `Animation of ${target} stopped` : 'Animation stopped', 'result');
        return;
      }
      // Nothing matched: report every token as the name, since that is what the
      // user typed; its first token alone would name an entry they never asked for.
      const { name: entry, rest } = splitEntryName(parts) ?? { name: parts.join(' '), rest: [] };
      // Resolved here as well as in startAnimation, so a line that names no
      // loaded entry is still reported as an unknown entry rather than as a
      // usage error about the tokens that follow it.
      frameEntry(entry);
      const [intervalText, loopText, ...surplus] = rest;
      if (surplus.length) throw new Error(`Usage: ${ANIMATE_USAGE}`);
      startAnimation(entry, intervalText, loopText, ctx);
    },
  });

  registry.register('frame', {
    usage: FRAME_USAGE,
    help: 'Show frame n (0-based) of one entry loaded with frames.',
    handler: (args, ctx) => {
      const parts = args.trim().split(/\s+/).filter(Boolean);
      if (parts.length < 2) throw new Error(`Usage: ${FRAME_USAGE}`);
      // The frame index is always the last token, so an unmatched name is
      // everything before it.
      const { name: entry, rest } = splitEntryName(parts)
        ?? { name: parts.slice(0, -1).join(' '), rest: parts.slice(-1) };
      if (rest.length !== 1) throw new Error(`Usage: ${FRAME_USAGE}`);
      const obj = frameEntry(entry);
      const [nText] = rest;
      const n = wholeNumber(nText);
      if (n === null || n >= obj.frames) throw new Error(`Frame "${nText}" out of range 0-${obj.frames - 1}`);
      // A running animation would step past the requested frame on its next tick.
      stopEntryAnimation(entry);
      obj.model.setFrame(n);
      scheduleRender();
      ctx.terminal.print(`Frame ${n} of ${entry}`, 'result');
    },
  });
}
