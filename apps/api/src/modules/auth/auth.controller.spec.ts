import { UnauthorizedException } from '@nestjs/common';
import type { Request } from 'express';
import { expect, it, vi } from 'vitest';
import { AuthController } from './auth.controller';
import type { AuthService } from './auth.service';

it('limits concurrent failed logins per account and expires the budget', async () => {
  const login = vi.fn().mockRejectedValue(new UnauthorizedException());
  const controller = new AuthController({ login } as unknown as AuthService);
  const request = { ip: '127.0.0.1', get: () => undefined } as unknown as Request;
  const attempt = (username = 'fixture') => controller.login({ username, password: 'unused' }, request);
  const clock = vi.spyOn(Date, 'now').mockReturnValue(100);
  try {
    const results = await Promise.allSettled(Array.from({ length: 11 }, () => attempt()));
    expect(results[10]).toMatchObject({ status: 'rejected', reason: { status: 429 } });
    expect(login).toHaveBeenCalledTimes(10);
    await expect(attempt('another')).rejects.toMatchObject({ status: 401 });
    clock.mockReturnValue(60_100);
    login.mockResolvedValue({ ok: true });
    for (let i = 0; i < 12; i++) await expect(attempt()).resolves.toEqual({ ok: true });
  } finally {
    clock.mockRestore();
  }
});
