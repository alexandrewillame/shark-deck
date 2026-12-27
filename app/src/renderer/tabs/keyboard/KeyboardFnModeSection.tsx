import { Panel, Segmented } from '../../components/common';
import { type TabProps } from '../common';
import { useT } from '../../state/i18n';
import { useKeyboardOptions } from './useKeyboardOptions';

/** How the Fn key works: held, or pressed once to switch its layer on and off. */
export function KeyboardFnModeSection({ device }: TabProps) {
  const t = useT();
  const { opts, patch } = useKeyboardOptions(device);
  if (!opts) return null;
  return (
    <Panel title={t('fnmode.title')} tip={t('fnmode.hint')} inline>
      <Segmented
        value={opts.fnMode ?? 'hold'}
        options={[
          { value: 'hold', label: t('fnmode.hold') },
          { value: 'switch', label: t('fnmode.switch') },
        ]}
        onChange={(v) => void patch(t('fnmode.title'), { fnMode: v as 'hold' | 'switch' })}
      />
    </Panel>
  );
}
