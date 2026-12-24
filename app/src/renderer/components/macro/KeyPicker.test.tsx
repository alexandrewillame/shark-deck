import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { KeyPicker } from './KeyPicker';

// A step with no code in it (the box emptied) or one no device can send was
// added all the same, and only refused once the macro was pushed.
it('adds a key by its code, only once it is one', () => {
  const onPick = vi.fn();
  const { container } = render(<KeyPicker onPick={onPick} />);
  const box = container.querySelector<HTMLInputElement>('.keypick-raw input')!;
  const add = screen.getByRole<HTMLButtonElement>('button', { name: 'Add' });
  for (const text of ['', '0', 'zz', '1ff']) {
    fireEvent.change(box, { target: { value: text } });
    expect(add.disabled).toBe(true);
  }
  // Spelled as the key table does, so the step's list shows the key it is.
  for (const [text, code] of [
    ['04', '4'],
    ['0xE1', 'e1'],
  ] as const) {
    fireEvent.change(box, { target: { value: text } });
    fireEvent.click(add);
    expect(onPick).toHaveBeenLastCalledWith(code);
  }
});
