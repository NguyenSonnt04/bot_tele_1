import { ExecutionContext } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { randomBytes, randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { adminAudience, isPublishedPassword, jwtSigningSecret, passwordChangeError, seedPassword } from './admin-security';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { PrismaService } from './prisma/prisma.service';

describe('admin bootstrap and sessions', () => {
  it('uses the profile password policy for existing accounts and a separate minimum for setup', () => {
    expect(passwordChangeError('a'.repeat(5))).toBeTruthy();
    for (const length of [6, 15]) {
      const password = 'x'.repeat(length);
      expect(passwordChangeError(password)).toBeUndefined();
      expect(() => seedPassword(password)).toThrow();
    }
    expect(passwordChangeError('Admin@123456')).toBeTruthy();
    expect(passwordChangeError('đ'.repeat(36))).toBeUndefined();
    expect(passwordChangeError('đ'.repeat(37))).toBeTruthy();
  });

  it('refuses missing and published credentials', () => {
    expect(() => jwtSigningSecret(undefined)).toThrow();
    expect(() => jwtSigningSecret('too-short')).toThrow();
    expect(() => jwtSigningSecret('dev-change-me-jwt-secret-minimum-32-chars-long')).toThrow();
    expect(() => seedPassword('')).toThrow();
    expect(() => seedPassword('a'.repeat(73))).toThrow();
    expect(isPublishedPassword('Admin@123456')).toBe(true);
    const password = randomBytes(24).toString('base64url');
    expect(seedPassword(password)).toBe(password);
    expect(isPublishedPassword(password)).toBe(false);
  });

  it('only accepts an active server session with the current audience', async () => {
    const jwt = new JwtService({
      secret: jwtSigningSecret(randomBytes(32).toString('hex')),
      verifyOptions: { algorithms: ['HS256'], audience: adminAudience },
    });
    const findFirst = vi.fn().mockResolvedValue(null);
    const db = { adminSession: { findFirst } } as unknown as PrismaService;
    const guard = new JwtAuthGuard(jwt, db);
    const check = (payload: object) => {
      const token = jwt.sign(payload, { expiresIn: '1h' });
      const request = { headers: { authorization: 'Bearer ' + token } };
      return guard.canActivate({ switchToHttp: () => ({ getRequest: () => request }) } as ExecutionContext);
    };
    const sid = randomUUID();
    const claims = { sub: '1', aud: adminAudience, sid };
    await expect(check({ sub: '1', sid })).rejects.toMatchObject({ status: 401 });
    await expect(check({ sub: '1', aud: adminAudience })).rejects.toMatchObject({ status: 401 });
    await expect(check({ ...claims, sub: '9223372036854775808' })).rejects.toMatchObject({ status: 401 });
    expect(findFirst).not.toHaveBeenCalled();
    await expect(check(claims)).rejects.toMatchObject({ status: 401 });
    findFirst.mockResolvedValueOnce({ admin: { id: 1n, username: 'test', isSuperAdmin: false } });
    await expect(check(claims)).resolves.toBe(true);
    expect(findFirst.mock.calls[1][0].where).toMatchObject({
      id: sid, adminUserId: 1n, expiresAt: { gt: expect.any(Date) }, revokedAt: null,
      admin: { isActive: true },
    });
  });
});
