import { nearestColour } from '@shared/lighting';
import type { MessageKey } from '@shared/i18n';
import { emittedCss, rgbToHex } from '../colorUtil';
import { useT } from '../state/i18n';
import { Tooltip } from './common';

type Rgb = [number, number, number];

/** The palettes' colours by their pure value, for a name on each swatch. */
const NAMES: Record<string, MessageKey> = {
  '#ff0000': 'light.swatch.red',
  '#ffff00': 'light.swatch.yellow',
  '#00ff00': 'light.swatch.green',
  '#00ffff': 'light.swatch.cyan',
  '#0000ff': 'light.swatch.blue',
  '#ff00ff': 'light.swatch.magenta',
  '#ffffff': 'light.swatch.white',
};

/**
 * The colour of an effect on a keyboard that has a few to choose from
 * (`KeyLight.palette`), and Rainbow after them: a colour picker there would
 * promise colours the keyboard cannot show.
 */
export function PalettePicker({
  palette,
  color,
  rainbow,
  onPick,
  ariaLabel,
}: {
  palette: readonly Rgb[];
  color: Rgb;
  rainbow: boolean;
  /** `null` is Rainbow. */
  onPick: (color: Rgb | null) => void;
  ariaLabel: string;
}) {
  const t = useT();
  const on = rainbow ? -1 : nearestColour(palette, color);
  return (
    <div className="palette-picker" role="radiogroup" aria-label={ariaLabel}>
      {palette.map((c, i) => {
        const hex = rgbToHex(c);
        const name = NAMES[hex] ? t(NAMES[hex]) : hex;
        return (
          <Tooltip key={hex} text={name}>
            <button
              type="button"
              role="radio"
              aria-checked={i === on}
              aria-label={name}
              className={i === on ? 'palette-swatch on' : 'palette-swatch'}
              style={{ background: emittedCss(hex) }}
              onClick={() => onPick(c)}
            />
          </Tooltip>
        );
      })}
      <Tooltip text={t('light.dazzle')}>
        <button
          type="button"
          role="radio"
          aria-checked={on === -1}
          aria-label={t('light.dazzle')}
          className={on === -1 ? 'palette-swatch rainbow on' : 'palette-swatch rainbow'}
          onClick={() => onPick(null)}
        />
      </Tooltip>
    </div>
  );
}
