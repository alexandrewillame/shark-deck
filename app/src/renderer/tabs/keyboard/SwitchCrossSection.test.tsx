import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { SwitchCrossSection } from './SwitchCrossSection';

/**
 * Whether the key counts as pressed is drawn on the whole drawing, with the
 * word in its corner: the keycap moves with the key, which was too quick to
 * follow on a fast press (the owner's report, 2026-11-29), and it used to be
 * left to be worked out from where "Now" sat against "Actuate" before that.
 */
describe('the switch drawing', () => {
  const cap = () => document.querySelector('.switch-cap path')!;
  const wrap = () => document.querySelector('.switch-cross-wrap')!;
  const badge = () => document.querySelector('.switch-cross-badge')!;

  it('lights the whole drawing and says Pressed in it, while the key counts as pressed', () => {
    render(<SwitchCrossSection actuationMm={2} liveMm={2.5} down />);
    expect(wrap().classList.contains('is-down')).toBe(true);
    expect(badge().textContent).toBe('Pressed');
    expect(badge().getAttribute('aria-hidden')).toBe('false');
    // The cap keeps its own colour: the box is what lights (the owner's call).
    expect(cap().getAttribute('fill')).toBe('var(--bg-3)');
  });

  it('stays dark otherwise, and with no live reading', () => {
    const { unmount } = render(<SwitchCrossSection actuationMm={2} liveMm={1.4} down={false} />);
    expect(wrap().classList.contains('is-down')).toBe(false);
    // Kept in the page so it can fade out with the light, but not read out.
    expect(badge().getAttribute('aria-hidden')).toBe('true');
    unmount();
    render(<SwitchCrossSection actuationMm={2} />);
    expect(wrap().classList.contains('is-down')).toBe(false);
  });

  /** Hover areas name what the owner sets, and nothing that is only drawing. */
  it('names the dead zones on hover, and no part of the switch itself', () => {
    const { unmount } = render(
      <SwitchCrossSection actuationMm={2} deadZoneMm={0.3} deadZoneBottomMm={0.3} />,
    );
    expect(document.querySelectorAll('.switch-zone')).toHaveLength(2);
    unmount();
    render(<SwitchCrossSection actuationMm={2} />);
    expect(document.querySelectorAll('.switch-zone')).toHaveLength(0);
  });
});
