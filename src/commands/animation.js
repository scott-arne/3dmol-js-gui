import { getViewer, scheduleRender } from '../viewer.js';
import { getState } from '../state.js';

const LOOPS = ['forward', 'backward', 'backAndForth'];
const DEFAULT_INTERVAL_MS = 100;
const ANIMATE_USAGE =
  'animate <entry> [interval_ms] [forward|backward|backAndForth] | animate stop [entry]';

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
        const targets = parts[1] ? [parts[1]] : [...timers.keys()];
        targets.forEach(stopEntryAnimation);
        ctx.terminal.print(parts[1] ? `Animation of ${parts[1]} stopped` : 'Animation stopped', 'result');
        return;
      }
      const [entry, intervalText, loop = 'forward'] = parts;
      const obj = frameEntry(entry);
      const interval = intervalText ? Number.parseInt(intervalText, 10) : DEFAULT_INTERVAL_MS;
      if (!Number.isInteger(interval) || interval <= 0) throw new Error(`Invalid interval "${intervalText}"`);
      if (!LOOPS.includes(loop)) throw new Error(`Unknown loop mode "${loop}" (forward, backward, backAndForth)`);
      // Only after the arguments are known good: a rejected command must leave
      // an animation that is already running on this entry alone.
      stopEntryAnimation(entry);
      let frame = loop === 'backward' ? obj.frames - 1 : 0;
      let direction = loop === 'backward' ? -1 : 1;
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
          if (loop === 'backAndForth') {
            direction = -direction;
            frame += 2 * direction;
          } else {
            frame = loop === 'backward' ? obj.frames - 1 : 0;
          }
        }
      }, interval);
      timers.set(entry, timer);
      ctx.terminal.print(`Animating ${entry} (${interval} ms, ${loop})`, 'result');
    },
  });

  registry.register('frame', {
    usage: 'frame <entry> <n>',
    help: 'Show frame n (0-based) of one entry loaded with frames.',
    handler: (args, ctx) => {
      const [entry, nText] = args.trim().split(/\s+/).filter(Boolean);
      if (!entry || nText === undefined) throw new Error('Usage: frame <entry> <n>');
      const obj = frameEntry(entry);
      const n = Number.parseInt(nText, 10);
      if (!Number.isInteger(n) || n < 0 || n >= obj.frames) throw new Error(`Frame "${nText}" out of range 0-${obj.frames - 1}`);
      // A running animation would step past the requested frame on its next tick.
      stopEntryAnimation(entry);
      obj.model.setFrame(n);
      scheduleRender();
      ctx.terminal.print(`Frame ${n} of ${entry}`, 'result');
    },
  });
}
