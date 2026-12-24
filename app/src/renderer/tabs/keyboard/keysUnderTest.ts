import { useEffect, useRef } from 'react';
import { isModifierUsage } from '@shared/keyboard-fn-codes';
import { hidUsageForBrowserCode } from '@shared/keys';
import type { MagneticMode } from '@shared/types/keyboard-settings';
import type { KeyBinding, KeyLayoutEntry } from '@shared/types/keys';
import { isTextEntryTarget, setKeyCaptureActive } from '../../state/shortcuts';
import { comboUsages } from './keyRemapState';

/**
 * Keys pressed to be WATCHED, on the Actuation tab, do nothing else.
 *
 * A key under test still does its normal job: Space scrolls the page, Tab
 * moves the focus, Enter presses whatever is focused, an arrow moves the
 * slider just dragged. So the tab takes those presses for itself:
 *
 * - every key while Test keys is on, and in the Test view while it runs
 *   (Escape stops either);
 * - the selected keys only, while a selection is just being set up. Every
 *   other key keeps working the app, and so does the selection of someone
 *   working it from the keyboard: Select all would otherwise take the Tab and
 *   the arrows they need to reach the sliders (see `byMouse`).
 */

/** Every key, or some: what they type, as `hidUsageForBrowserCode` spells it. */
export type HeldKeys = 'all' | ReadonlySet<string>;

/** Stands for the keys with no usage of their own there: a media key's. */
const MEDIA = 'media';
const ESCAPE = '29';

const spell = (usage: number): string => usage.toString(16);

/**
 * What the selected keys type.
 *
 * `bindings` is the base layer as read, since a remapped key types something
 * else than its cap says; null until the read lands, and the factory's stands
 * in. A macro, a mod-tap or a DKS key types more than can be told from here:
 * every key is held while one is selected.
 */
export function typedBy(
  keys: readonly { entry: KeyLayoutEntry; mode?: MagneticMode }[],
  bindings: Readonly<Record<number, KeyBinding>> | null,
): HeldKeys {
  const out = new Set<string>();
  for (const { entry, mode } of keys) {
    if (mode === 'mt' || mode === 'dks') return 'all';
    const b = entry.slot === undefined ? undefined : bindings?.[entry.slot];
    if (!b) {
      if (entry.code != null) out.add(spell(entry.code));
      continue;
    }
    if (b.kind === 'macro' || b.kind === 'unknown') return 'all';
    if (b.kind === 'consumer') out.add(MEDIA);
    for (const u of comboUsages(b.raw)) out.add(spell(u));
  }
  // Escape is the way out of a selection. Only alone is it the key being
  // looked at rather than one of many.
  if (keys.length > 1) out.delete(ESCAPE);
  return out;
}

/** Whether the focused control needs the keyboard for itself: a field being
 *  typed in, an open list, anything in a dialog over the board. */
export function takesKeys(el: Element | null): boolean {
  if (!el) return false;
  if (isTextEntryTarget(el)) return true;
  if (el.getAttribute('role') === 'combobox' && el.getAttribute('aria-expanded') === 'true')
    return true;
  return !!el.closest('[role="dialog"], [role="menu"], [role="listbox"]');
}

/** Is this press one of the held keys? */
function isHeld(e: KeyboardEvent, held: ReadonlySet<string>): boolean {
  const usage = hidUsageForBrowserCode(e.code) ?? MEDIA;
  if (!held.has(usage)) return false;
  if (usage !== MEDIA && isModifierUsage(parseInt(usage, 16))) return true;
  // With a modifier that is not under test it is a shortcut, not a key being
  // tried: Ctrl+W still closes the tab while W is selected.
  const chord = (down: boolean, left: string, right: string) =>
    down && !held.has(left) && !held.has(right);
  return !(
    chord(e.ctrlKey, 'e0', 'e4') ||
    chord(e.altKey, 'e2', 'e6') ||
    chord(e.metaKey, 'e3', 'e7')
  );
}

/**
 * Take `held` away from the app until it is null again.
 *
 * At the capture phase, before any control or shortcut of the app sees the
 * press. With `onEscape`, Escape calls it instead of being held: the way out of
 * a test. Without it, Escape is a key like any other, and held only as one.
 *
 * The Windows key, Alt+Tab and Ctrl+Alt+Del stay the system's: holding them
 * takes a native keyboard hook, which this app does not have.
 */
export function useKeysUnderTest(held: HeldKeys | null, onEscape?: () => void): void {
  const escapeRef = useRef(onEscape);
  escapeRef.current = onEscape;
  const testing = !!onEscape;

  /** Whether the pointer was used since the keyboard last moved the focus. */
  const byMouse = useRef(true);
  useEffect(() => {
    const onPointer = () => void (byMouse.current = true);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Tab') byMouse.current = false;
    };
    window.addEventListener('pointerdown', onPointer, true);
    // Bubble phase: a Tab that was held never gets here.
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onPointer, true);
      window.removeEventListener('keydown', onKey);
    };
  }, []);

  useEffect(() => {
    if (!held) return;
    const onKey = (e: KeyboardEvent) => {
      if (takesKeys(document.activeElement)) return;
      const escape = e.key === 'Escape';
      if (testing) {
        if (escape && e.type === 'keydown') escapeRef.current?.();
      } else {
        if (!byMouse.current) return;
        if (held === 'all' ? escape : !isHeld(e, held)) return;
      }
      e.preventDefault();
      e.stopPropagation();
    };
    if (testing) setKeyCaptureActive(true);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('keyup', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('keyup', onKey, true);
      if (testing) setKeyCaptureActive(false);
    };
  }, [held, testing]);
}
