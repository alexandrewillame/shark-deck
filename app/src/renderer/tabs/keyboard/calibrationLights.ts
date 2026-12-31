import { KB_LIGHT_EFFECTS, KB_PERKEY_EFFECT_INDEX } from '@shared/lighting';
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
 * the time it was measuring its keys; at one a second a pressed key was slow to
 * go out (the user, 2026-12-31). The screen marks a key at once.
 */
export const CALIBRATION_PAINT_MS = 500;

/** What a board shows: its effect, and the colours painted on its keys. */
export interface Shown {
  lighting: LightingSettings;
  keys: PerKeyColor[];
}

/** The effect that shows the colours painted on the keys. */
const PER_KEY = KB_LIGHT_EFFECTS[KB_PERKEY_EFFECT_INDEX];

/**
 * Every key white at full brightness, as an effect: one command, so the board
 * goes there in one step. The guidance is then painted under it, unseen, and
 * shown once it is whole. Painted straight onto a board showing its own
 * colours, it was first seen at that board's brightness, some of its keys not
 * there yet, and brightened after (the user, 2026-12-31).
 */
export const allWhite = (was: LightingSettings): LightingSettings => ({
  ...was,
  effect: 'Always On',
  color: [255, 255, 255],
  brightness: 100,
  dazzle: false,
  option: 0,
  enabled: true,
});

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
 * The effect and the colours are two commands, and neither is to be seen
 * without the other: the effect first dimmed the guidance, then changed its
 * colours; the colours first showed at full brightness, then dimmed. So the
 * colours go while nothing shows them: under the effect the board had, or with
 * the lights off when that effect is the one that shows them. They are sent as
 * a repaint, which leaves the effect alone; a plain write would put the board
 * on its per-key one.
 */
export async function putBack(
  deviceId: string,
  was: Shown,
  slots: ReadonlySet<number>,
): Promise<WriteResult> {
  const effect = () => sd.setLighting(deviceId, was.lighting);
  const keys = () => sd.setPerKeyLighting(deviceId, was.keys, { streaming: true });
  const dark = () => sd.setLighting(deviceId, { ...was.lighting, enabled: false });
  const showsKeys = was.lighting.enabled && was.lighting.effect === PER_KEY;
  let r: WriteResult = { ok: true, verified: 'unverified' };
  // Each is sent whatever came of the one before: the board is not left dark.
  for (const send of showsKeys ? [dark, keys, effect] : [effect, keys]) {
    const sent = await send().catch((e: Error): WriteResult => ({
      ok: false,
      verified: 'unverified',
      error: e.message,
    }));
    if (!sent.ok) r = sent;
  }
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
