import type { Prisma } from '@prisma/client';
import type { CryptoService } from '../../common/crypto/crypto.service';
import { supplierCredentialHash } from '../suppliers/supplier-credentials';

type CipherRow = { encrypted: string; digest: string | null; kind: string };

export function matchesStoredData(row: CipherRow, crypto: CryptoService): boolean {
  try {
    const value = crypto.decrypt(row.encrypted);
    if (row.digest === null) return true;
    return crypto.hashCredential(value) === row.digest ||
      (row.kind === 'stock' && supplierCredentialHash(crypto, value) === row.digest);
  } catch {
    return false;
  }
}

// Bounded startup check. Keep the complete scan out of request handling.
export async function assertStoredKeys(tx: Prisma.TransactionClient, crypto: CryptoService) {
  const samples = await tx.$queryRaw<CipherRow[]>`
    (SELECT 'bot' AS kind, token_encrypted AS encrypted, NULL::text AS digest
      FROM bots ORDER BY is_active DESC, id LIMIT 1)
    UNION ALL
    (SELECT 'stock', credential_encrypted, credential_hash::text FROM product_accounts ORDER BY id LIMIT 1)
    UNION ALL
    (SELECT 'partner', token_encrypted, token_hash::text FROM partner_api_tokens
      WHERE is_active AND token_encrypted IS NOT NULL ORDER BY id LIMIT 1)
  `;
  if (samples.some(row => !matchesStoredData(row, crypto))) throw new Error('Stored key check failed');
}

// For an isolated restore only. No decrypted values or record IDs leave the loop.
export async function verifyRestore(tx: Prisma.TransactionClient, crypto: CryptoService) {
  await tx.$executeRaw`SET TRANSACTION READ ONLY`;
  await tx.$executeRaw`DECLARE restore_check NO SCROLL CURSOR FOR
    SELECT 'stock' AS kind, credential_encrypted AS encrypted, credential_hash::text AS digest FROM product_accounts
    UNION ALL SELECT 'bot', token_encrypted, NULL FROM bots
    UNION ALL SELECT 'binance', payment_settings_json->>'binanceCredentialsEncrypted', NULL FROM bots
      WHERE payment_settings_json->>'binanceCredentialsEncrypted' IS NOT NULL
    UNION ALL SELECT 'mfa', mfa_secret_encrypted, NULL FROM admin_users WHERE mfa_secret_encrypted IS NOT NULL
    UNION ALL SELECT 'template', metadata_redacted->>'templateEncrypted', NULL FROM audit_logs
      WHERE action = 'BOT_TEMPLATE_VERSION'
    UNION ALL SELECT 'product', infinite_content_encrypted, NULL FROM products WHERE infinite_content_encrypted IS NOT NULL
    UNION ALL SELECT 'delivery', encrypted, NULL FROM order_delivery_contents
    UNION ALL SELECT 'form', product_snapshot_json#>>'{formProgress,encrypted}', NULL FROM orders
      WHERE product_snapshot_json#>>'{formProgress,encrypted}' IS NOT NULL
    UNION ALL SELECT 'supplier', api_key_encrypted, NULL FROM supplier_connections
    UNION ALL SELECT 'partner', token_encrypted, token_hash::text FROM partner_api_tokens WHERE token_encrypted IS NOT NULL
    UNION ALL SELECT 'webhook', webhook_secret_encrypted, NULL FROM payment_channels WHERE webhook_secret_encrypted IS NOT NULL
    UNION ALL SELECT 'channel', api_token_encrypted, NULL FROM payment_channels WHERE api_token_encrypted IS NOT NULL`;
  let checked = 0, failed = 0, digests = 0;
  for (;;) {
    const rows = await tx.$queryRaw<CipherRow[]>`FETCH FORWARD 250 FROM restore_check`;
    for (const row of rows) {
      checked++;
      if (row.digest !== null) digests++;
      if (!matchesStoredData(row, crypto)) failed++;
    }
    if (rows.length < 250) break;
  }
  await tx.$executeRaw`CLOSE restore_check`;
  const hashOnlyTokens = await tx.partnerApiToken.count({ where: { isActive: true, tokenEncrypted: null } });
  return { checked, failed, digests, hashOnlyTokens };
}
