import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The handlers reach the device manager, hence node-hid; no device is opened here.
vi.mock('node-hid', () => ({
  default: { devicesAsync: async () => [], HIDAsync: { open: vi.fn() } },
}));

import { deviceManager } from '../../main/devices/manager';
import { resolveDescriptor } from '../../main/devices/registry';
import { browserHandlers } from './handlers';

/** An interface the user gave the page access to. */
const granted = (vendorId: number, productId: number, productName: string) => ({
  vendorId,
  productId,
  productName,
  forget: vi.fn(async () => {}),
});

/** The browser's list, and the card of the device at `path` among them. */
function setUp(list: ReturnType<typeof granted>[], path: string) {
  vi.stubGlobal('navigator', { hid: { getDevices: async () => list } });
  const [, vid, pid] = path.split(':');
  vi.spyOn(deviceManager, 'getDescriptor').mockReturnValue(
    resolveDescriptor(parseInt(vid!, 16), parseInt(pid!, 16)),
  );
  vi.spyOn(deviceManager, 'getPath').mockReturnValue(path);
}
const forgotten = (list: ReturnType<typeof granted>[]) =>
  list.filter((d) => d.forget.mock.calls.length > 0);

describe('forgetting a device in the browser edition', () => {
  beforeEach(() => {
    vi.spyOn(deviceManager, 'nudgeScan').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  // Every ROYUAN board is one family until it says what it is: matching by
  // family took back the access to every keyboard the user had picked.
  it('leaves the other keyboards of the platform alone', async () => {
    const x68 = granted(0x3151, 0x5029, 'X68 HE');
    const r85 = [granted(0x3151, 0x5029, 'R85 HE'), granted(0x3151, 0x5029, 'R85 HE')];
    const k86 = granted(0x3151, 0x5030, 'K86');
    const list = [x68, ...r85, k86];
    setUp(list, 'webhid:3151:5029:1:0');
    expect(await browserHandlers.forgetDevice('3151:5029:webhid')).toEqual({
      status: 'forgotten',
    });
    expect(forgotten(list)).toEqual(r85);
  });

  it('takes a wireless mouse’s receiver and cable together: they are one card', async () => {
    const receiver = granted(0x3554, 0xf517, 'V8 receiver');
    const cable = granted(0x3554, 0xf515, 'V8');
    const keyboard = granted(0x3151, 0x5029, 'R85 HE');
    const list = [receiver, cable, keyboard];
    setUp(list, 'webhid:3554:f517:0:0');
    expect(await browserHandlers.forgetDevice('3554:hub')).toEqual({ status: 'forgotten' });
    expect(forgotten(list)).toEqual([receiver, cable]);
  });

  it('says so when the device is no longer there', async () => {
    const list = [granted(0x3151, 0x5029, 'X68 HE')];
    setUp(list, 'webhid:3151:5030:0:0');
    expect(await browserHandlers.forgetDevice('3151:5030:webhid')).toMatchObject({
      status: 'failed',
    });
    expect(forgotten(list)).toEqual([]);
  });
});
