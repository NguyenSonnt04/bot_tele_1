import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { DEFAULT_BOT_UI_CONFIG, mergeBotUiConfig } from '@bot/shared';
import { createHash } from 'node:crypto';
import { CryptoService } from '../../common/crypto/crypto.service';

const fields = {
  welcomeMessage: ['channelUrl'], welcomeMessageEn: ['channelUrl'], channelNotice: ['channelUrl'],
  shopCatalogMessage: ['channelUrl'], guideMessage: [], apiMessage: [], supportContact: [],
  categoryHeaderTemplate: ['icon', 'name'], productButtonTemplate: ['name', 'price', 'stock'],
  productDetailTemplate: ['name', 'price', 'stock', 'remaining', 'sold', 'emoji', 'warranty', 'description'],
  deliveryTemplate: ['orderCode', 'productName', 'warrantyInfo', 'credentials'],
  paymentGuide: [], emptyCategoryText: [], stockAvailableLabel: ['count'],
};
type Field = keyof typeof fields;
const keys = Object.keys(fields) as Field[];
type Values = Record<string, string>;
type Tx = Prisma.TransactionClient;
const scope = (botId: bigint) => ({
  botId, action: 'BOT_TEMPLATE_VERSION', targetType: 'bots', targetId: String(botId),
});

export function validateTemplates(ui: Record<string, unknown>) {
  if (!ui || typeof ui !== 'object' || Array.isArray(ui)) throw new BadRequestException('Cấu hình bot không hợp lệ.');
  for (const key of keys) {
    if (!Object.hasOwn(ui, key)) continue;
    const text = ui[key];
    const limit = key === 'channelNotice' ? 1500 : key === 'welcomeMessage' ? 4096 : 3500;
    if (typeof text !== 'string' || text.length > limit || text.includes('\0') ||
        (['welcomeMessage', 'supportContact'].includes(key) && !text.trim())) {
      throw new BadRequestException('Nội dung mẫu tin không hợp lệ.');
    }
    const allowed: string[] = fields[key];
    const seen = new Set<string>();
    const remaining = text.replace(/\{\{([a-zA-Z]+)\}\}/g, (tag, name: string) => {
      if (!allowed.includes(name) || (key === 'deliveryTemplate' && seen.has(name))) return tag;
      seen.add(name);
      return '';
    });
    if (/\{\{|\}\}|\{[a-zA-Z_][\w]*\}/.test(remaining)) {
      throw new BadRequestException('Biến trong mẫu tin không hợp lệ. Chọn biến được gợi ý trong trình sửa.');
    }
  }
}

function current(raw: Prisma.JsonValue): Values {
  const ui = mergeBotUiConfig(raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {});
  return Object.fromEntries(keys.map(key => [key, typeof ui[key] === 'string' ? ui[key] : DEFAULT_BOT_UI_CONFIG[key]]));
}

function decode(crypto: CryptoService, botId: bigint, metadata: Prisma.JsonValue): Values {
  try {
    const c = (metadata as Prisma.JsonObject)?.templateEncrypted;
    if (typeof c !== 'string') throw new Error();
    const data = JSON.parse(crypto.decrypt(c)) as { botId: string; values: Values };
    if (data.botId !== String(botId) || !keys.every(key => typeof data.values[key] === 'string')) throw new Error();
    return Object.fromEntries(keys.map(key => [key, data.values[key]]));
  } catch {
    throw new ConflictException('Không xác minh được bản lưu mẫu tin.');
  }
}

const version = (botId: bigint, values: Values, latest?: bigint) =>
  createHash('sha256').update(JSON.stringify([String(botId), values, latest?.toString()])).digest('hex');

export async function templateHistory(tx: Tx, crypto: CryptoService, botId: bigint) {
  const bot = await tx.bot.findUnique({ where: { id: botId }, select: { uiConfigJson: true } });
  if (!bot) throw new NotFoundException('Không tìm thấy bot.');
  const currentValues = current(bot.uiConfigJson);
  const rows = await tx.auditLog.findMany({
    where: scope(botId), orderBy: { id: 'desc' }, take: 20,
    select: { id: true, createdAt: true, metadataRedacted: true },
  });
  return {
    currentValues, version: version(botId, currentValues, rows[0]?.id),
    versions: rows.map(row => ({
      id: String(row.id), createdAt: row.createdAt, values: decode(crypto, botId, row.metadataRedacted),
    })),
  };
}

export async function saveBotUi(tx: Tx, crypto: CryptoService, botId: bigint, actorId: bigint,
  patch: Record<string, unknown>, restore?: { id: bigint; version: string }) {
  // Serialize both the pre-change snapshot and the merge, so two concurrent
  // edits cannot record the same predecessor or undo unrelated settings.
  const [bot] = await tx.$queryRaw<{ ui: Prisma.JsonValue }[]>`
    SELECT ui_config_json AS ui FROM bots WHERE id = ${botId} FOR UPDATE`;
  if (!bot) throw new NotFoundException('Không tìm thấy bot.');
  const values = current(bot.ui);
  if (restore) {
    const latest = await tx.auditLog.findFirst({ where: scope(botId), orderBy: { id: 'desc' }, select: { id: true } });
    if (restore.version !== version(botId, values, latest?.id)) {
      throw new ConflictException('Mẫu tin đã thay đổi. Hãy tải lại lịch sử trước khi khôi phục.');
    }
    const snapshot = await tx.auditLog.findFirst({
      where: { ...scope(botId), id: restore.id }, select: { metadataRedacted: true },
    });
    if (!snapshot) throw new NotFoundException('Không tìm thấy phiên bản mẫu tin.');
    patch = decode(crypto, botId, snapshot.metadataRedacted);
    validateTemplates(patch);
  }
  const changed = keys.filter(key => Object.hasOwn(patch, key) && patch[key] !== values[key]);
  if (restore && !changed.length) throw new ConflictException('Mẫu tin đã khớp phiên bản này.');
  if (changed.length) {
    await tx.auditLog.create({ data: { ...scope(botId), actorId, metadataRedacted: {
      changed, ...(restore && { restoredFrom: String(restore.id) }),
      templateEncrypted: crypto.encrypt(JSON.stringify({ botId: String(botId), values })),
    } } });
  }
  await tx.$executeRaw`UPDATE bots SET ui_config_json =
    (CASE WHEN jsonb_typeof(ui_config_json) = 'object' THEN ui_config_json ELSE '{}'::jsonb END)
    || ${JSON.stringify(patch)}::jsonb, updated_at = NOW() WHERE id = ${botId}`;
}
