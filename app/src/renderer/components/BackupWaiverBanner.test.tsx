import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { LiveDevice } from '@shared/types/live';

vi.mock('../state/bridge', () => ({ sd: { acknowledgeNoBackup: vi.fn(async () => undefined) } }));

const { BackupWaiverBanner } = await import('./BackupWaiverBanner');

const device = (waiver: LiveDevice['backupWaiver'], over: Partial<LiveDevice> = {}) =>
  ({ id: 'dev', kind: 'mouse', backupWaiver: waiver, ...over }) as unknown as LiveDevice;

describe('BackupWaiverBanner', () => {
  it('names what cannot be backed up', () => {
    render(<BackupWaiverBanner device={device({ unreadable: ['dpi'] })} />);
    expect(screen.getByRole('alert').textContent).toMatch(/cannot hold them: DPI/);
    expect(screen.getByRole('alert').textContent).not.toMatch(/last sent/);
  });

  it('says what the menus show on a mouse that reports nothing', () => {
    render(<BackupWaiverBanner device={device({ unreadable: ['dpi'], writeOnly: true })} />);
    expect(screen.getByRole('alert').textContent).toMatch(/what Shark Deck last sent to it/);
  });

  it('asks whether it is this keyboard where the receiver does not say', () => {
    const x98 = { kind: 'keyboard', displayName: 'Attack Shark X98' } as const;
    const waiver = { unreadable: ['keyRemap', 'fnLayer'], writeOnly: true } as const;
    const text = (unnamed?: true) => {
      const { container, unmount } = render(
        <BackupWaiverBanner
          device={device({ ...waiver, unreadable: [...waiver.unreadable], unnamed }, x98)}
        />,
      );
      const said = container.textContent;
      unmount();
      return said;
    };
    expect(text(true)).toMatch(/This keyboard cannot report.*only if yours is an Attack Shark X98/);
    // Remap and the Fn layer are one tab: named once.
    expect(text(true)).toMatch(/cannot hold them: Remap\./);
    expect(text()).not.toMatch(/only if yours/);
  });

  it('draws nothing once answered', () => {
    const { container } = render(<BackupWaiverBanner device={device(undefined)} />);
    expect(container.textContent).toBe('');
  });
});
