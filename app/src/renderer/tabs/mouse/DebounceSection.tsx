import { Panel } from '../../components/common';
import { type TabProps, sd, useDeviceData, useWrite, ReadFailed } from '../common';
import { InfoLabel } from '../../components/InfoLabel';
import { DebounceMedia } from '../../components/tooltipMedia';
import { useT } from '../../state/i18n';

// ---------------------------------------------------------------- debounce
const DEBOUNCE_MS = [0, 1, 2, 3, 5, 10];

export function DebounceSection({ device }: TabProps) {
  const t = useT();
  const { data, setData, refresh, loading } = useDeviceData<number | null>(
    device.id,
    sd.readDebounce,
    null,
    [],
    'debounce',
  );
  const { run } = useWrite();
  // A mouse advertises its own key-response-time range; build presets from it.
  const r = device.ui.debounceRange;
  const presets = r
    ? Array.from(new Set([r.min, ...[1, 2, 4, 6, 10].filter((v) => v > r.min && v < r.max), r.max]))
    : DEBOUNCE_MS;
  // A keyboard with a few levels instead of a time to set, each about so many
  // milliseconds, a little more through the receiver (`DeviceUi.responseLevels`).
  const levels = device.ui.responseLevels?.map((l) =>
    device.connection === '2.4g' ? l.radio : l.usb,
  );
  const choices = levels
    ? levels.map((ms, i) => ({ value: i + 1, label: `${ms} ms` }))
    : presets.map((ms) => ({ value: ms, label: `${ms} ms` }));
  return (
    // One heading, with its explanation on it. This panel was "Debounce"
    // over a row labelled "Debounce time" — the same thing said twice, in
    // English whatever the app's language.
    <Panel
      title={
        <InfoLabel
          label={t('debounce.title')}
          text={t(
            device.kind === 'mouse'
              ? 'debounce.hint'
              : levels
                ? 'debounce.hintLevels'
                : 'debounce.hintKeyboard',
          )}
          media={<DebounceMedia />}
        />
      }
      inline
    >
      {!loading && data === null && <ReadFailed />}
      {(loading || data !== null) && (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {choices.map(({ value, label }) => (
            <button
              key={value}
              className={`btn ${value === data ? 'primary' : ''}`}
              onClick={() => {
                setData(value);
                void run(`${t('debounce.title')}: ${label}`, () =>
                  sd.setDebounce(device.id, value),
                ).then(refresh);
              }}
            >
              {label}
            </button>
          ))}
        </div>
      )}
    </Panel>
  );
}
