import type { TFunc } from '@shared/i18n';

/**
 * A setting's explanation with its default on a line of its own: "Default:
 * 2.00 mm". The tooltip is `white-space: pre-line`, so the line break shows.
 *
 * The default is what Driver v4's reset writes, which is what Shark Deck's
 * Reset writes too (see `isFactoryDefault`) — taken from the board's own
 * travel ranges by the caller, so a model with other limits shows its own.
 */
export function withDefault(t: TFunc, tip: string, mm: number): string {
  return `${tip}\n${t('act.default', { value: `${mm.toFixed(2)} mm` })}`;
}
