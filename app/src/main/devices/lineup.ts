import type { DeviceDescriptor } from '@shared/types/device';
import { KEYBOARD_ROWS } from './catalog/generated/keyboard-rows';
import { boardLayoutGeometry, KEYBOARDS_BY_ID } from './catalog/keyboards';
import { slotLayoutFor } from './catalog/keyboard-builder';
import { HUB_CANDIDATES, HUB_MID_CLASS, hubMouseFor } from './catalog/hub-mice';
import { GEARHUB_MICE, GEARHUB_UNSUPPORTED } from './catalog/gearhub-mice';
import { jxcMouseRoster, jxcUnconfirmedNames } from './catalog/jxc-mice';
import { x98Cable } from './catalog/shinetek-keyboards';
import {
  BEKEN_R1_CABLE,
  bekenDescriptorFor,
  bekenReceiverDescriptor,
  bekenRoster,
} from './catalog/beken-mice';

/**
 * The device tables of docs/devices/attack-shark-lineup.md, built from the
 * catalogues Shark Deck actually runs against — so the list cannot say a model
 * is supported when it is not. Written between the doc's `generated:lineup`
 * markers by `npm run lineup`; `lineup.test.ts` fails when the doc and the
 * catalogues disagree.
 *
 * Every row carries one status, with its colour (GitHub draws no cell colours,
 * but it draws emoji in colour, in both themes), and the rows are sorted by it:
 * what is tested first, what cannot be changed last.
 */

type Status = 'tested' | 'works' | 'partial' | 'recognised';

const STATUS: Record<Status, { cell: string; rank: number }> = {
  tested: { cell: '🟢 Tested', rank: 0 },
  works: { cell: '🟡 Should work', rank: 1 },
  partial: { cell: '🟠 Partial', rank: 2 },
  recognised: { cell: '⚪ Recognised', rank: 3 },
};

/**
 * Checked on a real unit: frames confirmed, read back, written. The R98 HE is
 * its 3743: an owner's recording matched change for change, then its own
 * settings, key map, magnetism and macros written and read back on one
 * (2026-11-23). Its 3903 has not been on a desk. The X8 PRO: driven from its
 * owners' recordings and logs, and its owner found it working on their unit
 * with 0.3.11 (issue #1, 2026-11-30). The R11 ULTRA (mid 3): its owner's
 * unit on cable and receiver, settings written and read back with no
 * mismatch in its logs, DPI, polling, lift-off and key response checked
 * (issue #4, 2026-11-30).
 */
const HARDWARE_CHECKED: ReadonlySet<string> = new Set([
  'attack-shark-hub-m3',
  'attack-shark-r85he',
  'attack-shark-r98-he-3743',
  'attack-shark-v8',
  'attack-shark-x8-pro',
]);

interface Row {
  status: Status;
  name: string;
  /** Tie-break within a name (keyboards: the model id). */
  order: number;
  cells: string[];
}

const cell = (s: string) => s.replace(/\|/g, '\\|');
const shortName = (d: DeviceDescriptor) => d.displayName.replace(/^Attack Shark /, '');

function sorted(rows: Row[]): Row[] {
  return [...rows].sort(
    (a, b) =>
      STATUS[a.status].rank - STATUS[b.status].rank ||
      a.name.localeCompare(b.name) ||
      a.order - b.order,
  );
}

function table(head: string[], rows: Row[]): string {
  return [
    `| ${head.join(' | ')} |`,
    `|${head.map(() => '---').join('|')}|`,
    ...sorted(rows).map((r) => `| ${[STATUS[r.status].cell, ...r.cells].join(' | ')} |`),
  ].join('\n');
}

function keyboardRows(): Row[] {
  // Of the Shinetek line: known by its USB product id, not a model id.
  const x98 = x98Cable();
  const x98Row: Row = {
    status: HARDWARE_CHECKED.has(x98.model) ? 'tested' : 'works',
    name: shortName(x98),
    order: 0,
    cells: [
      shortName(x98),
      '—',
      'mechanical',
      '2.4 GHz, Bluetooth',
      'On its cable and through its receiver. It cannot report its settings: Shark Deck shows what it last sent — [more](../protocol/keyboard-shinetek.md).',
    ],
  };
  const rows = KEYBOARD_ROWS.map((r) => {
    const d = KEYBOARDS_BY_ID.get(r.id)!;
    const layout = slotLayoutFor(r).status;
    const radio = [r.sleep24 && '2.4 GHz', r.sleepBT && 'Bluetooth'].filter(Boolean).join(', ');
    let status: Status;
    let note = '';
    if (d.identity === 'unsupported' || d.driver === 'no-io') {
      status = 'recognised';
      note = 'Its command set has no driver yet.';
    } else if (HARDWARE_CHECKED.has(d.model)) {
      status = 'tested';
    } else if (layout === 'none' && boardLayoutGeometry(d)) {
      // manager.ts `placeLayout`: its keys are found on the board's own map
      status = 'works';
      note = 'Its key positions are read from the keyboard when it connects.';
    } else if (layout === 'none') {
      status = 'partial';
      note = 'Whole-keyboard settings only: its key map is not known yet.';
    } else if (r.magnetic && !d.capabilities.includes('magneticSwitches')) {
      status = 'partial';
      note = 'No actuation menu yet: its magnetic settings use other units.';
    } else {
      status = 'works';
    }
    return {
      status,
      name: shortName(d),
      order: r.id,
      cells: [
        cell(shortName(d)),
        String(r.id),
        r.magnetic ? 'Hall effect' : 'mechanical',
        radio || '—',
        note,
      ],
    };
  });
  return [...rows, x98Row];
}

function mouseRows(): Row[] {
  const rows: Row[] = [];
  const add = (status: Status, name: string, d: DeviceDescriptor | null, note = '') =>
    rows.push({
      status,
      name,
      order: 0,
      cells: [
        cell(name),
        d?.spec.dpi?.sensor ?? '—',
        d?.spec.dpi ? `${d.spec.dpi.min}–${d.spec.dpi.max}` : '—',
        note,
      ],
    });
  const driven = (d: DeviceDescriptor) =>
    add(HARDWARE_CHECKED.has(d.model) ? 'tested' : 'works', shortName(d), d);

  // Compx Hub: the models whose number (mid) is known, by name.
  for (const mid of [3, 5, 11, 20]) driven(hubMouseFor(mid, 5));
  // …and the ones still driven by the settings their sensor class shares.
  for (const [classKey, models] of Object.entries(HUB_CANDIDATES)) {
    const mid = Object.entries(HUB_MID_CLASS).find(
      ([, v]) => `${v.sensor}-${v.maxDpi}` === classKey,
    )![0];
    const d = hubMouseFor(Number(mid), 5);
    for (const m of models) {
      add(
        'partial',
        m.name,
        d,
        'Its sensor’s common settings only: its model number is not known yet.',
      );
    }
  }
  for (const d of new Set(GEARHUB_MICE.values())) driven(d);
  for (const [, name] of GEARHUB_UNSUPPORTED) {
    add(
      'recognised',
      `${name.replace(/^Attack Shark /, '')} (newer chip)`,
      null,
      'Its command set has no driver yet.',
    );
  }
  for (const d of jxcMouseRoster()) driven(d);
  for (const name of jxcUnconfirmedNames()) {
    add(
      'recognised',
      name,
      null,
      'Its USB ids are another brand’s too; shown until one is confirmed.',
    );
  }
  for (const m of bekenRoster()) {
    const name = m.name.replace(/^Attack Shark /, '');
    const d = m.pids.map((pid) => bekenDescriptorFor(pid)).find((x) => x && x.driver !== 'no-io');
    if (d) {
      // The X11 family, the V6, the X6 and the X3: read on the cable and through the receiver alike.
      const x11 = [
        'beken-x11-mouse',
        'beken-x11-se-mouse',
        'beken-x8-se-mouse',
        'beken-v6-mouse',
        'beken-x6-mouse',
        'beken-x3-mouse',
      ].includes(d.driver);
      add(
        HARDWARE_CHECKED.has(d.model) ? 'tested' : x11 ? 'works' : 'partial',
        name,
        d,
        x11
          ? 'On its cable and through its receiver — [more](../protocol/mouse-beken.md).'
          : 'Through its 8K receiver and on its cable. Through the receiver it cannot report its settings: Shark Deck shows what it last sent. On the cable it reads them — [more](../protocol/mouse-beken.md).',
      );
    } else {
      add(
        'recognised',
        name,
        null,
        m.pids.includes(BEKEN_R1_CABLE)
          ? 'Their shared cable: the settings protocol is not confirmed there yet (the R1 through its receiver: above) — [why](../protocol/mouse-beken.md).'
          : 'Beken chip: the settings protocol is not confirmed yet — [why](../protocol/mouse-beken.md).',
      );
    }
  }
  // Driven only through the receiver several brands share, known by its model byte.
  const r1 = bekenReceiverDescriptor(0x10);
  add(
    HARDWARE_CHECKED.has(r1.model) ? 'tested' : 'works',
    'R1',
    r1,
    'Through its receiver. On its cable it is only shown for now — [more](../protocol/mouse-beken.md).',
  );
  return rows;
}

/** The generated block, markers excluded. */
export function lineupTables(): string {
  const mice = mouseRows();
  const keyboards = keyboardRows();
  const count = (s: Status) => [...mice, ...keyboards].filter((r) => r.status === s).length;
  return [
    `**At a glance:** ${(['tested', 'works', 'partial', 'recognised'] as const)
      .map((s) => `${STATUS[s].cell} ${count(s)}`)
      .join(' · ')}`,
    '',
    '## Mice',
    '',
    table(['Status', 'Model', 'Sensor', 'DPI', 'Notes'], mice),
    '',
    '## Keyboards',
    '',
    'One row per firmware model id: a name can cover several versions (wired or wireless, Hall effect or mechanical), and Shark Deck tells them apart when the keyboard connects.',
    '',
    table(['Status', 'Model', 'Model id', 'Switches', 'Wireless', 'Notes'], keyboards),
  ].join('\n');
}

export const LINEUP_START = '<!-- generated:lineup — `npm run lineup` rewrites this block -->';
export const LINEUP_END = '<!-- /generated:lineup -->';

/** The doc with its generated block replaced. */
export function withLineup(doc: string): string {
  const a = doc.indexOf(LINEUP_START);
  const b = doc.indexOf(LINEUP_END);
  if (a < 0 || b < a) throw new Error('lineup markers not found');
  return doc.slice(0, a + LINEUP_START.length) + '\n\n' + lineupTables() + '\n\n' + doc.slice(b);
}
