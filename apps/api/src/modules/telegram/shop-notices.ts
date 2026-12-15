import { Prisma } from '@prisma/client';

export type NoticeTopic = 'orders' | 'forms' | 'restocks';

export async function queueShopNotice(
  tx: Pick<Prisma.TransactionClient, 'notificationRecipient' | 'jobOutbox'>,
  botId: bigint,
  topic: NoticeTopic,
  text: string,
) {
  const recipients = await tx.notificationRecipient.findMany({ where: { botId, [topic]: true }, select: { id: true, threadId: true } });
  if (recipients.length) await tx.jobOutbox.createMany({
    data: recipients.map(recipient => ({
      botId, jobType: 'SHOP_NOTICE', payloadJson: { recipientId: String(recipient.id), threadId: recipient.threadId, topic, text },
    })),
  });
}
