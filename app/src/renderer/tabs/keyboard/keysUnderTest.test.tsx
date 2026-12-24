import { afterEach, describe, expect, it } from 'vitest';
import type { KeyBinding, KeyLayoutEntry } from '@shared/types/keys';
import { decodeKeyQuad } from '@shared/keyboard-fn-codes';
import { takesKeys, typedBy } from './keysUnderTest';

const entry = (slot: number, code: number | null): KeyLayoutEntry => ({
  label: `#${slot}`,
  row: 0,
  col: slot,
  x: slot,
  y: 0,
  slot,
  code,
});
const bound = (slot: number, raw: [number, number, number, number]): KeyBinding => ({
  slot,
  raw,
  provenance: 'device',
  ...decodeKeyQuad(raw),
});
const SPACE = entry(41, 0x2c);
const ESC = entry(0, 0x29);
const FN = entry(60, null);

/** What the Actuation tab holds back while these keys are selected. */
describe('typedBy', () => {
  const list = (keys: Parameters<typeof typedBy>[0], b: Parameters<typeof typedBy>[1] = null) => {
    const held = typedBy(keys, b);
    return held === 'all' ? held : [...held].sort();
  };

  it('is the factory key until the board has said what is bound', () => {
    expect(list([{ entry: SPACE }])).toEqual(['2c']);
    expect(list([{ entry: SPACE }], {})).toEqual(['2c']);
    expect(list([{ entry: FN }])).toEqual([]);
  });

  it('is what the key is bound to once it has: one key, a combination, nothing', () => {
    expect(list([{ entry: SPACE }], { 41: bound(41, [0, 0, 0x28, 0]) })).toEqual(['28']);
    expect(list([{ entry: SPACE }], { 41: bound(41, [0, 0xe0, 0x1a, 0]) })).toEqual(['1a', 'e0']);
    expect(list([{ entry: SPACE }], { 41: bound(41, [0, 0, 0, 0]) })).toEqual([]);
    expect(list([{ entry: FN }], { 60: bound(60, [10, 1, 0, 0]) })).toEqual([]);
  });

  it('is a media key as one', () => {
    expect(list([{ entry: SPACE }], { 41: bound(41, [3, 0, 0x24, 2]) })).toEqual(['media']);
  });

  it('is every key where one press can type several, or anything', () => {
    expect(list([{ entry: SPACE }], { 41: bound(41, [9, 0, 2, 0]) })).toBe('all');
    expect(list([{ entry: SPACE, mode: 'mt' }])).toBe('all');
    expect(list([{ entry: SPACE, mode: 'dks' }])).toBe('all');
    expect(list([{ entry: SPACE, mode: 'snap' }])).toEqual(['2c']);
  });

  it('has Escape only as the one key selected: with others it lets go of them', () => {
    expect(list([{ entry: ESC }])).toEqual(['29']);
    expect(list([{ entry: ESC }, { entry: SPACE }])).toEqual(['2c']);
  });
});

describe('takesKeys', () => {
  afterEach(() => document.body.replaceChildren());
  const el = (html: string) => {
    document.body.innerHTML = html;
    return document.querySelector('#x');
  };

  it('leaves the keyboard to what is being typed in or chosen from', () => {
    expect(takesKeys(el('<input id="x">'))).toBe(true);
    expect(takesKeys(el('<textarea id="x"></textarea>'))).toBe(true);
    expect(takesKeys(el('<button id="x" role="combobox" aria-expanded="true">'))).toBe(true);
    expect(takesKeys(el('<div role="dialog"><button id="x"></button></div>'))).toBe(true);
  });

  it('takes it from a control that only has the focus', () => {
    expect(takesKeys(null)).toBe(false);
    expect(takesKeys(el('<input id="x" type="range">'))).toBe(false);
    expect(takesKeys(el('<input id="x" type="checkbox">'))).toBe(false);
    expect(takesKeys(el('<button id="x" role="combobox" aria-expanded="false">'))).toBe(false);
    expect(takesKeys(el('<button id="x"></button>'))).toBe(false);
  });
});
