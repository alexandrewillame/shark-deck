import { Panel, Row } from '../../components/common';
import { InfoLabel } from '../../components/InfoLabel';
import { SleepMedia } from '../../components/tooltipMedia';
import { type TabProps, sd, useDeviceData, useAutoWrite, ReadFailed } from '../common';
import { useT } from '../../state/i18n';
import type { PowerSettings } from '@shared/types/mouse-settings';

// ---------------------------------------------------------------- power / sleep
const fmtSecs = (s: number, never: string) =>
  s === 0 ? never : s % 60 === 0 ? `${s / 60} min` : `${s} s`;
export function PowerSection({ device }: TabProps) {
  const t = useT();
  const { data, setData, loading, refresh } = useDeviceData<PowerSettings | null>(
    device.id,
    sd.readPower,
    null,
    [],
    'power',
  );
  const { commit } = useAutoWrite(250, { onRefused: refresh, deviceId: device.id });
  const presets = device.ui.sleepPresets?.length
    ? device.ui.sleepPresets
    : [10, 30, 60, 120, 180, 300, 600, 900];
  if (!loading && data === null) {
    return (
      <Panel title={t('power.title')}>
        <ReadFailed />
      </Panel>
    );
  }
  const d = data ?? { sleepTimerSec: 0 };
  const current = d.never ? 0 : d.sleepTimerSec;
  const set = (p: Partial<PowerSettings>) => {
    const next: PowerSettings = { ...d, ...p };
    setData(next);
    commit(t('power.title'), () => sd.setPower(device.id, next));
  };
  // A mouse with a second, deeper sleep (its radio off): the Beken mice.
  const deepPresets = device.ui.deepSleepPresets ?? [];
  return (
    // The explanation sits on the heading's info dot with its picture, as on
    // PollRateSection — `power.sub` was already that dot's text, it just had
    // no illustration.
    <Panel
      title={<InfoLabel label={t('power.title')} text={t('power.sub')} media={<SleepMedia />} />}
    >
      {/* Each a row: the name, then its presets on the same line — under it
          only when the two do not fit side by side (`row-wrap`). They were
          each a label line with the pills on a line of their own. */}
      <Row label={t('power.sleepAfter')} className="row-wrap">
        {presets.map((p) => (
          <button
            key={p}
            className={`btn ${p === current ? 'primary' : ''}`}
            onClick={() => set({ sleepTimerSec: p, never: p === 0 })}
          >
            {fmtSecs(p, t('power.never'))}
          </button>
        ))}
      </Row>
      {deepPresets.length > 0 && (
        <Row label={t('power.deepAfter')} className="row-wrap">
          {deepPresets.map((p) => (
            <button
              key={p}
              className={`btn ${p === d.deepSleepSec ? 'primary' : ''}`}
              onClick={() => set({ deepSleepSec: p })}
            >
              {fmtSecs(p, t('power.never'))}
            </button>
          ))}
        </Row>
      )}
    </Panel>
  );
}
