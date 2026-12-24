import type { LightingSettings, PerKeyColor } from '@shared/types/lighting';
import type { WriteResult } from '@shared/types/live';
import { sd } from '../../state/bridge';

/**
 * The keys' lights during a calibration: how often they are repainted, and
 * what the board showed before, read and put back.
 */

/**
 * How often the keys may be repainted while they are pressed.
 *
 * No command puts out one key: each repaint sends the whole board's colours,
 * and the board saves them (some 110 ms, see USERPIC_SAVE_MS). At three a
 * second the lights were seen to flicker, and the board was saving a third of
 * the time it was measuring its keys. The screen marks a key at once.
 */
export const CALIBRATION_PAINT_MS = 1000;

/** What a board shows: its effect, and the colours painted on its keys. */
export interface Shown {
  lighting: LightingSettings;
  keys: PerKeyColor[];
}

/** How often a board that does not answer is asked again, and the wait. */
const TRIES = 4;
const WAIT_MS = 400;
const wait = () => new Promise<void>((done) => setTimeout(done, WAIT_MS));

async function shownNow(deviceId: string, slots: ReadonlySet<number>): Promise<Shown | null> {
  const lighting = (await sd.readLighting(deviceId).catch(() => []))[0];
  const keys = await sd.readPerKeyLighting(deviceId).catch(() => null);
  return lighting && keys ? { lighting, keys: keys.filter((k) => slots.has(k.index)) } : null;
}

/** What the board shows on these keys, or null if it does not say. */
export async function readShown(
  deviceId: string,
  slots: ReadonlySet<number>,
  stopped: () => boolean,
): Promise<Shown | null> {
  for (let left = TRIES; left && !stopped(); left--) {
    const shown = await shownNow(deviceId, slots);
    if (shown) return shown;
    await wait();
  }
  return null;
}

/**
 * Put back what the board showed: once, then look, and send again only what
 * the board says is not back. One that does not answer yet is asked again,
 * not written to again: each write changes the lights, and four in a row read
 * as flicker.
 *
 * The effect goes first, with its brightness, so the colours come back at
 * their own: the other way round they showed at the guidance's full brightness
 * and dimmed after. The colours are sent as a repaint, which leaves the effect
 * alone; a plain write would put the board on its per-key one.
 */
export async function putBack(
  deviceId: string,
  was: Shown,
  slots: ReadonlySet<number>,
): Promise<WriteResult> {
  const effect = () => sd.setLighting(deviceId, was.lighting);
  const keys = () => sd.setPerKeyLighting(deviceId, was.keys, { streaming: true });
  let r = await effect();
  if (r.ok) r = await keys();
  for (let left = TRIES; left && r.ok; left--) {
    const now = await shownNow(deviceId, slots);
    if (!now) {
      await wait();
      continue;
    }
    const effectBack =
      now.lighting.effect === was.lighting.effect &&
      // Off is sent with no brightness, whatever it had.
      (!was.lighting.enabled || now.lighting.brightness === was.lighting.brightness);
    const keysBack = JSON.stringify(now.keys) === JSON.stringify(was.keys);
    if (effectBack && keysBack) break;
    if (!effectBack) r = await effect();
    if (r.ok && !keysBack) r = await keys();
  }
  return r;
}
