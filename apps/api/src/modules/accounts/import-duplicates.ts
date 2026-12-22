import { BadRequestException } from '@nestjs/common';
import { defaultDuplicateOptions, duplicateConfigError, type DuplicateOptions } from '@bot/shared';
import type { Prisma } from '@prisma/client';
import { RE2JS } from 're2js';
import type { CryptoService } from '../../common/crypto/crypto.service';
import { conflictsWithInventory, privateInventory, supplierCredentialHash } from '../suppliers/supplier-credentials';

const CHUNK = 1000;
export type ImportOptions = Partial<DuplicateOptions> & { checkDuplicate?: boolean };

export function duplicateRules(input: ImportOptions, allowed: boolean): DuplicateOptions | null {
  if (!allowed || input.checkDuplicate === false) return null;
  const defaults = defaultDuplicateOptions;
  const rules: DuplicateOptions = {
    duplicateCriterion: input.duplicateCriterion ?? defaults.duplicateCriterion,
    duplicateScope: input.duplicateScope ?? defaults.duplicateScope,
    duplicateCaseSensitive: input.duplicateCaseSensitive ?? defaults.duplicateCaseSensitive,
    duplicateAction: input.duplicateAction ?? defaults.duplicateAction,
    ...(input.duplicateCriterion === 'FIELD' && {
      duplicateDelimiter: input.duplicateDelimiter, duplicateFieldIndex: input.duplicateFieldIndex,
    }),
    ...(input.duplicateCriterion === 'JSON' && { duplicateJsonKey: input.duplicateJsonKey?.trim() }),
    ...(input.duplicateCriterion === 'REGEX' && { duplicatePattern: input.duplicatePattern }),
  };
  const error = duplicateConfigError(rules);
  if (error) throw new BadRequestException(error);
  return rules;
}

const email = RE2JS.compile('[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\\.[A-Za-z0-9-]+)+');

function jsonValue(value: string, path: string) {
  let item: unknown;
  try { item = JSON.parse(value); } catch { return; }
  if (!item || typeof item !== 'object') return;
  // Literal keys containing dots take precedence over nested paths.
  for (const part of Object.hasOwn(item, path) ? [path] : path.split('.')) {
    if (!item || typeof item !== 'object' || !Object.hasOwn(item, part)) return;
    item = (item as Record<string, unknown>)[part];
  }
  if (typeof item === 'string' || typeof item === 'number' || typeof item === 'boolean') return String(item);
}

function compilePattern(rules: DuplicateOptions) {
  if (rules.duplicateCriterion !== 'REGEX') return;
  let pattern: RE2JS;
  try {
    pattern = RE2JS.compile(rules.duplicatePattern!, rules.duplicateCaseSensitive ? 0 : RE2JS.CASE_INSENSITIVE);
  } catch {
    throw new BadRequestException('Biểu thức chính quy không hợp lệ hoặc không được RE2 hỗ trợ.');
  }
  if (pattern.programSize() > 2048 || pattern.groupCount() > 32) {
    throw new BadRequestException('Biểu thức chính quy quá phức tạp. Hãy rút gọn mẫu.');
  }
  return pattern;
}

export function createComparisonKey(rules: DuplicateOptions) {
  const pattern = compilePattern(rules);
  const delimiter = rules.duplicateDelimiter === '\\t' ? '\t' : rules.duplicateDelimiter;
  return (value: string): string | undefined => {
    const text = value.trim();
    let key: string | null | undefined;
    switch (rules.duplicateCriterion) {
      case 'FULL':
        key = text;
        break;
      case 'LOGIN': {
        const first = text.split(/\r?\n/, 1)[0].trim();
        const separator = first.search(/[:|;\t]/);
        key = separator > 0 && !first.startsWith('://', separator) ? first.slice(0, separator) : first;
        break;
      }
      case 'EMAIL': {
        const match = email.matcher(text);
        if (match.find()) key = match.group();
        break;
      }
      case 'FIELD':
        key = text.split(delimiter!, rules.duplicateFieldIndex)[rules.duplicateFieldIndex! - 1];
        break;
      case 'JSON':
        key = jsonValue(text, rules.duplicateJsonKey!);
        break;
      case 'REGEX': {
        const match = pattern!.matcher(text);
        if (match.find()) key = match.group(pattern!.groupCount() ? 1 : 0);
        break;
      }
    }
    key = key?.trim();
    if (!key) return;
    return rules.duplicateCaseSensitive ? key : key.toLowerCase();
  };
}

const missingKey = {
  FULL: 'Nội dung tài khoản trống.',
  LOGIN: 'Không tìm thấy tên đăng nhập.',
  EMAIL: 'Không tìm thấy email.',
  FIELD: 'Trường được chọn không tồn tại hoặc trống.',
  JSON: 'JSON không hợp lệ, thiếu key hoặc giá trị không phải chuỗi khác rỗng, số hay boolean.',
  REGEX: 'Biểu thức không khớp hoặc nhóm trong ngoặc đầu tiên trống.',
};

export function abortDuplicateBatch(): never {
  throw new BadRequestException('Phát hiện tài khoản trùng. Đã dừng cả lô, chưa thêm tài khoản nào.');
}

// Derived keys are used only for this import. Never replace the stored first-line
// hash, which is also used by the cross-product private inventory guard.
export async function filterImportRows(
  tx: Prisma.TransactionClient, crypto: CryptoService, productId: bigint,
  lines: string[], rules: DuplicateOptions | null, checkPrivate: boolean,
  lineNumbers?: number[],
) {
  const extract = rules ? createComparisonKey(rules) : (line: string) => line;
  const rows = lines.map((line, index) => {
    const key = extract(line);
    if (!key) {
      const location = lineNumbers ? 'Dòng ' + lineNumbers[index] + ' — ' : '';
      throw new BadRequestException(location + missingKey[rules?.duplicateCriterion ?? 'FULL'] + ' Chưa thêm tài khoản nào.');
    }
    return { line, hash: supplierCredentialHash(crypto, line), key };
  });
  const blocked = new Set<string>();
  if (checkPrivate && rows.length === 1) {
    if (await conflictsWithInventory(tx, [rows[0].hash])) return [];
  } else if (checkPrivate) {
    for (let i = 0; i < rows.length; i += CHUNK) {
      const hashes = rows.slice(i, i + CHUNK).map(row => row.hash);
      const matches = await tx.productAccount.findMany({
        where: { ...privateInventory, credentialHash: { in: hashes } },
        select: { credentialHash: true },
      });
      for (const row of matches) blocked.add(row.credentialHash);
    }
  }
  const candidates = rows.filter(row => !blocked.has(row.hash));
  if (!rules || !candidates.length) return candidates;

  const unique = new Map<string, (typeof rows)[number]>();
  for (const row of candidates) {
    if (!unique.has(row.key)) unique.set(row.key, row);
  }
  if (rules.duplicateScope === 'BATCH') return [...unique.values()];

  const where: Prisma.ProductAccountWhereInput = { productId };
  if (rules.duplicateScope === 'UNSOLD') where.status = { in: ['AVAILABLE', 'RESERVED'] };
  if (rules.duplicateScope === 'SOLD') {
    where.OR = [
      { status: { in: ['SOLD', 'WARRANTY_REPLACED'] } },
      { status: 'DEFECTIVE', soldAt: { not: null } },
    ];
  }
  const exact = rules.duplicateCriterion === 'FULL' && rules.duplicateCaseSensitive;
  // Private inventory already checked every first-line hash. For shared inventory,
  // narrow exact matches by index, then distinguish multi-line contents.
  if (exact && checkPrivate) return [...unique.values()];

  async function removeMatches(filter: Prisma.ProductAccountWhereInput) {
    let after: bigint | undefined;
    while (unique.size) {
      const page: { id: bigint; credentialEncrypted: string }[] = await tx.productAccount.findMany({
        where: { ...filter, ...(after === undefined ? {} : { id: { gt: after } }) },
        select: { id: true, credentialEncrypted: true },
        orderBy: { id: 'asc' }, take: CHUNK,
      });
      for (const item of page) {
        const key = extract(crypto.decrypt(item.credentialEncrypted));
        if (key && unique.delete(key) && !unique.size) return;
      }
      if (page.length < CHUNK) break;
      after = page[page.length - 1].id;
    }
  }
  if (exact) {
    // Older multi-line imports can be indexed by the hash of the entire value.
    const hashes = candidates.flatMap(row => row.line.includes('\n')
      ? [row.hash, crypto.hashCredential(row.line)] : [row.hash]);
    for (let i = 0; i < hashes.length && unique.size; i += CHUNK) {
      await removeMatches({ ...where, credentialHash: { in: hashes.slice(i, i + CHUNK) } });
    }
  } else {
    await removeMatches(where);
  }
  return [...unique.values()];
}
