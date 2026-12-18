import { afterEach, expect, it, vi } from 'vitest';
import { PaymentsService } from './payments.service';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

it('checks ACB on the next tick for pending orders and still catches late payments when idle', async () => {
  vi.useFakeTimers();
  vi.stubEnv('THUEAPIBANK_CHANNEL_ID', '41');
  vi.stubEnv('THUEAPIBANK_ACB_API_TOKEN', 'test-token-123456789');
  const findFirst = vi.fn().mockResolvedValue(null);
  const walletDeposit = { findFirst: vi.fn().mockResolvedValue(null) };
  const service = new PaymentsService({ order: { findFirst }, walletDeposit } as never, {} as never, {} as never, {} as never);
  const sync = vi.spyOn(service, 'pollThueApiBankAcb').mockResolvedValue(undefined);
  await service.syncAcbOnSchedule();
  vi.advanceTimersByTime(5000);
  await service.syncAcbOnSchedule();
  expect(sync).toHaveBeenCalledTimes(1);
  expect(findFirst).toHaveBeenCalledWith({
    where: { paymentChannelId: 41n, status: 'PENDING_PAYMENT' }, select: { id: true },
  });
  findFirst.mockResolvedValueOnce({ id: 1n });
  vi.advanceTimersByTime(5000);
  await service.syncAcbOnSchedule();
  expect(sync).toHaveBeenCalledTimes(2);
  vi.advanceTimersByTime(30000);
  await service.syncAcbOnSchedule();
  expect(sync).toHaveBeenCalledTimes(3);
});
