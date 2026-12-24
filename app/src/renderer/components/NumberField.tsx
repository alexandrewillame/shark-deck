import { useRef, useState, type InputHTMLAttributes } from 'react';

/** What a number box holds, kept within its limits; null while it is empty or not a number. */
export function typedNumber(text: string, min: number, max: number): number | null {
  const n = text.trim() === '' ? NaN : Number(text);
  return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : null;
}

/**
 * A number box. While it has the focus it shows what is typed, so it can be
 * emptied and typed into afresh; leaving it (or Enter) shows the value again,
 * within the limits. `onInput` follows the typing, `onCommit` gets the number
 * once, on leaving: for a value that goes to a device. Neither hears of a box
 * only passed through, and one left empty gets back the value it had.
 */
export function NumberField({
  value,
  min,
  max,
  onInput,
  onCommit,
  ...input
}: {
  value: number;
  min: number;
  max: number;
  onInput?: (n: number) => void;
  onCommit?: (n: number) => void;
} & Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'min' | 'max' | 'onInput' | 'type'>) {
  /** The text being typed; null outside an edit. */
  const [text, setText] = useState<string | null>(null);
  const before = useRef(value);
  return (
    <input
      {...input}
      type="number"
      min={min}
      max={max}
      value={text ?? value}
      onChange={(e) => {
        if (text === null) before.current = value;
        setText(e.target.value);
        const n = typedNumber(e.target.value, min, max);
        if (n !== null) onInput?.(n);
      }}
      onBlur={() => {
        if (text === null) return;
        setText(null);
        const n = typedNumber(text, min, max);
        if (n === null) onInput?.(before.current);
        else onCommit?.(n);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
      }}
    />
  );
}
