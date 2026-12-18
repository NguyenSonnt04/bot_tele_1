import { Prisma } from '@prisma/client';

// Legacy sales do not have a testOnly key. JSON path inequality alone drops those rows.
export const customerOrders = {
  OR: [
    { productSnapshotJson: { path: ['testOnly'], equals: Prisma.DbNull } },
    { productSnapshotJson: { path: ['testOnly'], equals: false } },
  ],
} satisfies Prisma.OrderWhereInput;
