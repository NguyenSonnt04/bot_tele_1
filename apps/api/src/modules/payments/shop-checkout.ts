import { createHash } from 'node:crypto';
import { PrismaService } from '../../common/prisma/prisma.service';

export const telegramCheckoutCode = /^[A-Za-z0-9_-]{32}$/;
export const checkoutHash = (value: string) => createHash('sha256').update(value).digest('hex');

export async function linkShopCheckout(prisma: PrismaService, botId: bigint, botUserId: bigint, code: string) {
  const result = await prisma.shopCheckout.updateMany({
    where: { botId, telegramCodeHash: checkoutHash(code), botUserId: null, expiresAt: { gt: new Date() } },
    data: { botUserId, expiresAt: new Date(Date.now() + 24 * 60 * 60_000) },
  });
  return result.count === 1;
}
