import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { EditableNumber } from './common';
import { NumberField } from './NumberField';

/**
 * Typing into a number box. One that shows its value held to its limits at
 * every key can neither be emptied nor typed into afresh: on a scale that
 * starts at 50, the "1" of "1600" becomes 50 at once.
 */
const type = (box: HTMLElement, text: string) => fireEvent.change(box, { target: { value: text } });

describe('a number box', () => {
  const onInput = vi.fn();
  const onCommit = vi.fn();
  /** As a caller that follows the typing has it. */
  function Box({ start }: { start: number }) {
    const [value, setValue] = useState(start);
    const input = (n: number) => {
      onInput(n);
      setValue(n);
    };
    return <NumberField value={value} min={50} max={26000} onInput={input} onCommit={onCommit} />;
  }
  const open = (start = 800) => {
    onInput.mockClear();
    onCommit.mockClear();
    render(<Box start={start} />);
    return screen.getByRole<HTMLInputElement>('spinbutton');
  };

  it('shows what is typed, and gives the number once, on leaving', () => {
    const box = open();
    fireEvent.focus(box);
    for (const text of ['', '1', '16', '160', '1600']) {
      type(box, text);
      expect(box.value).toBe(text);
    }
    expect(onCommit).not.toHaveBeenCalled();
    fireEvent.blur(box);
    expect(onCommit.mock.calls).toEqual([[1600]]);
    expect(box.value).toBe('1600');
  });

  it('keeps the number within its limits', () => {
    const box = open();
    type(box, '99999');
    expect(onInput).toHaveBeenLastCalledWith(26000);
    fireEvent.blur(box);
    expect(onCommit).toHaveBeenLastCalledWith(26000);
    expect(box.value).toBe('26000');
  });

  it('left empty, gets back the value it had', () => {
    const box = open(800);
    type(box, '8');
    type(box, '');
    fireEvent.blur(box);
    expect(onCommit).not.toHaveBeenCalled();
    expect(onInput).toHaveBeenLastCalledWith(800);
    expect(box.value).toBe('800');
  });

  it('only passed through, says nothing', () => {
    const box = open();
    fireEvent.focus(box);
    fireEvent.blur(box);
    expect(onInput).not.toHaveBeenCalled();
    expect(onCommit).not.toHaveBeenCalled();
  });
});

describe('a value typed over (EditableNumber)', () => {
  const onCommit = vi.fn();
  const edit = () => {
    onCommit.mockClear();
    render(<EditableNumber value={1.5} min={0.1} max={3.4} step={0.1} onCommit={onCommit} />);
    fireEvent.click(screen.getByRole('button'));
    return screen.getByRole<HTMLInputElement>('spinbutton');
  };

  it('takes what was typed, within its limits', () => {
    const box = edit();
    expect(box.value).toBe('1.5');
    type(box, '9');
    fireEvent.blur(box);
    expect(onCommit.mock.calls).toEqual([[3.4]]);
  });

  // An emptied box sent the lowest value, and one merely opened wrote it again.
  it.each([
    ['opened and left as it was', null],
    ['emptied', ''],
  ])('%s, changes nothing', (_, text) => {
    const box = edit();
    if (text !== null) type(box, text);
    fireEvent.blur(box);
    expect(onCommit).not.toHaveBeenCalled();
  });
});
