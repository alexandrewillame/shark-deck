/**
 * The dossier's "Shark Deck against this recording" for a Compx Hub mouse
 * (the V8's protocol, VID 3554): each frame the official software sent, by the
 * name Shark Deck's driver (drivers/compx-mouse-8k.ts) gives it, and the
 * commands and setting addresses it has no name for, which are what a
 * recording adds. The R11 ULTRA's recording (2026-12-02) was read this way by
 * hand; its receiver light (0x14 / 0x15) was the one thing unknown.
 *
 * Shark Deck does not make these changes again here (capture/checks.ts does
 * for keyboards): a setting is one address and its bytes, so the names are
 * the check.
 */
import {
  V8_BLOCK,
  V8_BUTTON_EXT_BASE,
  V8_CMD,
  V8_MACRO_BASE,
  V8_MACRO_SLOTS,
  V8_MACRO_STRIDE,
} from '@shared/mouse-wire';
import type { RecordingStep } from './dossier';
import type { HidMessage } from './hidMessages';

const hex2 = (n: number) => n.toString(16).padStart(2, '0');
const hex = (b: ArrayLike<number>) => Array.from(b, hex2).join(' ');

const CMD_NAME = new Map<number, string>(Object.entries(V8_CMD).map(([k, v]) => [v, k]));

/** What the official software asks and Shark Deck reads: left out of the
 *  steps' lists, as the software polls them on its own. */
const READS: ReadonlySet<number> = new Set([
  V8_CMD.IDENTIFY,
  V8_CMD.GET_VERSION,
  V8_CMD.STATUS,
  V8_CMD.DEVICE_VERSION,
  V8_CMD.BATTERY,
  V8_CMD.PAIR_STATUS,
  V8_CMD.READ_BLOCK,
  V8_CMD.GET_PROFILE,
  V8_CMD.RX_LED_GET,
  V8_CMD.RX_MODE_GET,
]);

const STAGES = 6;
const SINGLE = new Map<number, string>(
  Object.entries(V8_BLOCK)
    .filter(([k]) => !k.endsWith('_STRIDE'))
    .map(([k, v]) => [v, k]),
);

/** The setting at a region-A address, by Shark Deck's own name for it. */
export function hubSettingName(a: number): string | null {
  const { DPI_STAGE_REG, DPI_STAGE_COLOR, BUTTON_BASE } = V8_BLOCK;
  const stride = V8_BLOCK.DPI_STAGE_REG_STRIDE;
  if (a >= DPI_STAGE_REG && a < DPI_STAGE_REG + STAGES * stride)
    return `DPI_STAGE_REG (stage ${Math.floor((a - DPI_STAGE_REG) / stride) + 1})`;
  if (a >= DPI_STAGE_COLOR && a < DPI_STAGE_COLOR + STAGES * stride)
    return `DPI_STAGE_COLOR (stage ${Math.floor((a - DPI_STAGE_COLOR) / stride) + 1})`;
  if (a >= BUTTON_BASE && a < V8_BLOCK.DEBOUNCE)
    return `BUTTON (slot ${Math.floor((a - BUTTON_BASE) / V8_BLOCK.BUTTON_STRIDE)})`;
  if (a >= V8_BUTTON_EXT_BASE && a < V8_MACRO_BASE) return 'BUTTON_EXT';
  if (a >= V8_MACRO_BASE && a < V8_MACRO_BASE + V8_MACRO_SLOTS * V8_MACRO_STRIDE)
    return `MACRO (slot ${Math.floor((a - V8_MACRO_BASE) / V8_MACRO_STRIDE) + 1})`;
  return SINGLE.get(a) ?? null;
}

/** A Hub frame the host sent: report 8, then the command. */
const sentFrames = (messages: readonly HidMessage[]) =>
  messages.filter((m) => m.out && !m.kind.startsWith('get-') && m.data[0] === 0x08);

/** A frame by Shark Deck's names: `SENSOR_MODE = 01 54`, `LONG_RANGE 0a 01`. */
function describe(f: Uint8Array): string {
  const cmd = f[1]!;
  if (cmd === V8_CMD.WRITE_SETTING) {
    const at = (f[3]! << 8) | f[4]!;
    const value = hex(f.subarray(6, 6 + Math.min(f[5]!, 10)));
    const name = hubSettingName(at);
    return name
      ? `${name} = \`${value}\``
      : `**address 0x${at.toString(16)} Shark Deck does not know** = \`${value}\``;
  }
  const name = CMD_NAME.get(cmd);
  const args = f.subarray(2, 16);
  let end = args.length;
  while (end > 0 && args[end - 1] === 0) end--;
  const shown = end ? ` \`${hex(args.subarray(0, end))}\`` : '';
  return name
    ? `${name}${shown}`
    : `**0x${hex2(cmd)}, a command Shark Deck does not send**${shown}`;
}

export function hubMouseChecks(args: {
  messages: readonly HidMessage[];
  steps: readonly { step: RecordingStep; messages: HidMessage[] }[];
}): string[] {
  const out: string[] = [
    'A Compx Hub mouse (the V8’s protocol): each frame the official software sent, by the name Shark Deck’s driver gives it.',
    '',
  ];
  const all = sentFrames(args.messages);

  const unknown = new Map<number, number>();
  const addresses = new Map<number, number>();
  for (const f of all) {
    const cmd = f.data[1]!;
    if (!CMD_NAME.has(cmd)) unknown.set(cmd, (unknown.get(cmd) ?? 0) + 1);
    if (cmd === V8_CMD.WRITE_SETTING) {
      const at = (f.data[3]! << 8) | f.data[4]!;
      if (!hubSettingName(at)) addresses.set(at, (addresses.get(at) ?? 0) + 1);
    }
  }
  const counted = (m: Map<number, number>) =>
    [...m].map(([v, n]) => `0x${v.toString(16).padStart(2, '0')} (${n}×)`).join(', ');
  out.push(
    unknown.size
      ? `- Commands Shark Deck does not send: ${counted(unknown)}.`
      : '- Every command the official software sent is one Shark Deck sends too.',
    addresses.size
      ? `- Settings at addresses Shark Deck does not know: ${counted(addresses)}.`
      : '- Every setting it wrote is at an address Shark Deck knows.',
    '',
  );

  const rows: string[] = [];
  for (const { step, messages } of args.steps) {
    if (step.status !== 'done') continue;
    const said = new Map<string, number>();
    for (const f of sentFrames(messages)) {
      if (READS.has(f.data[1]!)) continue;
      const line = describe(f.data);
      said.set(line, (said.get(line) ?? 0) + 1);
    }
    const what = [...said].map(([l, n]) => (n > 1 ? `${l} ×${n}` : l)).join('; ');
    const label = step.attempt ? `${step.id} #${step.attempt}` : step.id;
    const note = (step.note || '').replace(/\|/g, '\\|').replace(/\s+/g, ' ');
    rows.push(`| ${label} | ${note} | ${what || 'nothing'} |`);
  }
  if (rows.length)
    out.push(
      'What each step sent (reads left out):',
      '',
      '| Step | Note | Sent |',
      '|---|---|---|',
      ...rows,
      '',
    );
  return out;
}
