import { ForbiddenException } from '@nestjs/common';
import { AdminRole, Prisma } from '@prisma/client';

export const inventoryRoles: AdminRole[] = ['OWNER', 'INVENTORY'];
export const accountingRoles: AdminRole[] = ['OWNER', 'ACCOUNTANT'];
export const supportRoles: AdminRole[] = ['OWNER', 'SUPPORT'];
export const customerReadRoles: AdminRole[] = ['OWNER', 'SUPPORT', 'ACCOUNTANT'];

export function managedStaffWhere(ownerId: bigint): Prisma.AdminUserWhereInput {
  return {
    isActive: true,
    isSuperAdmin: false,
    permissions: {
      some: {
        role: { not: 'OWNER' },
        bot: { permissions: { some: { adminUserId: ownerId, role: 'OWNER' } } },
      },
    },
  };
}

export async function hasBotAccess(
  db: Pick<Prisma.TransactionClient, 'adminUser'>,
  actorId: bigint,
  botId: bigint,
  roles?: AdminRole[],
) {
  const admin = await db.adminUser.findFirst({
    where: {
      id: actorId, isActive: true,
      OR: [
        { isSuperAdmin: true },
        { permissions: { some: { botId, ...(roles ? { role: { in: roles } } : {}) } } },
      ],
    },
    select: { id: true },
  });
  return Boolean(admin);
}

export async function assertBotAccess(...args: Parameters<typeof hasBotAccess>) {
  if (!await hasBotAccess(...args)) throw new ForbiddenException('Bạn không có quyền thực hiện thao tác này trên bot.');
}
