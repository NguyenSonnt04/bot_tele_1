import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'crypto';

export interface ParsedBulkResult {
  uniqueLines: string[];
  lineNumbers: number[];
  emptyCount: number;
  intraBatchDuplicateCount: number;
}

@Injectable()
export class CryptoService {
  private readonly encryptionKey: Buffer;
  private readonly hashPepper: string;

  constructor(configService?: ConfigService) {
    const keyHex =
      configService?.get<string>('APP_ENCRYPTION_KEY') ??
      process.env.APP_ENCRYPTION_KEY;

    if (!keyHex || !/^[0-9a-fA-F]{64}$/.test(keyHex)) {
      throw new Error(
        'APP_ENCRYPTION_KEY must be a 64-character hex string (32 bytes for AES-256-GCM)',
      );
    }

    this.encryptionKey = Buffer.from(keyHex, 'hex');
    const pepper = configService?.get<string>('APP_HASH_PEPPER') ?? process.env.APP_HASH_PEPPER;
    if (!pepper?.trim()) throw new Error('APP_HASH_PEPPER is required. See docs/admin-access.md.');
    this.hashPepper = pepper;
  }

  /**
   * Encrypts plaintext using AES-256-GCM.
   * Format: v1:<iv_base64>:<authTag_base64>:<ciphertext_base64>
   */
  encrypt(plaintext: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.encryptionKey, iv);
    const encrypted = Buffer.concat([
      cipher.update(plaintext, 'utf8'),
      cipher.final(),
    ]);
    const authTag = cipher.getAuthTag();
    return `v1:${iv.toString('base64')}:${authTag.toString('base64')}:${encrypted.toString('base64')}`;
  }

  /**
   * Decrypts payload produced by encrypt(). Throws on tampering or invalid format.
   */
  decrypt(payload: string): string {
    const parts = payload.split(':');
    if (parts.length !== 4 || parts[0] !== 'v1') {
      throw new Error('Invalid encrypted payload format');
    }
    const iv = Buffer.from(parts[1], 'base64');
    const authTag = Buffer.from(parts[2], 'base64');
    const ciphertext = Buffer.from(parts[3], 'base64');
    if (iv.length !== 12 || authTag.length !== 16 ||
        [iv, authTag, ciphertext].some((value, i) => value.toString('base64') !== parts[i + 1])) {
      throw new Error('Invalid v1 payload encoding');
    }

    const decipher = createDecipheriv('aes-256-gcm', this.encryptionKey, iv, { authTagLength: 16 });
    decipher.setAuthTag(authTag);
    const decrypted = Buffer.concat([
      decipher.update(ciphertext),
      decipher.final(),
    ]);
    return decrypted.toString('utf8');
  }

  /**
   * Normalizes credential string (trim leading/trailing whitespace)
   * and computes deterministic 64-char hex HMAC-SHA256 for fast deduplication.
   */
  normalizeCredential(raw: string): string {
    return raw.trim();
  }

  hashCredential(raw: string): string {
    const normalized = this.normalizeCredential(raw);
    return createHmac('sha256', this.hashPepper)
      .update(normalized, 'utf8')
      .digest('hex');
  }

  /**
   * Extracts a safe searchable hint (identifier part like email/username, never password).
   */
  extractSearchHint(raw: string): string {
    const normalized = this.normalizeCredential(raw);
    const firstLine = normalized.split(/\r?\n/)[0] ?? '';
    // Opaque keys and URLs are credentials in their entirety.
    const match = /^([\w.+-]+(?:@[\w.-]+)?)[:|;\t](?!\/\/)/.exec(firstLine);
    return match ? match[1].slice(0, 80).toLowerCase() : '';
  }

  /**
   * Masks credential for default Web Admin table display (e.g. abc***@gmail.com:******).
   */
  maskCredential(raw: string): string {
    const normalized = this.normalizeCredential(raw);
    const firstLine = normalized.split(/\r?\n/)[0] ?? '';
    if (!this.extractSearchHint(firstLine)) return '******';
    const sepIndex = firstLine.search(/[:|;\t]/);

    if (sepIndex > 0) {
      const userPart = firstLine.slice(0, sepIndex);
      const separator = firstLine[sepIndex];
      return `${this.maskIdentifier(userPart)}${separator}******`;
    }
    return this.maskIdentifier(firstLine);
  }

  private maskIdentifier(id: string): string {
    const atIndex = id.indexOf('@');
    if (atIndex > 0) {
      const local = id.slice(0, atIndex);
      const domain = id.slice(atIndex);
      const visible = local.slice(0, Math.min(3, local.length));
      return `${visible}***${domain}`;
    }
    if (id.length <= 4) {
      return `${id.slice(0, 1)}***`;
    }
    return `${id.slice(0, 3)}***${id.slice(-2)}`;
  }

  /**
   * Parses bulk textarea lines (\r?\n), strips empty lines, and optionally deduplicates in-memory.
   */
  parseBulkLines(rawText: string, dedupe: boolean): ParsedBulkResult {
    const rawLines = rawText.split(/\r?\n/);
    let emptyCount = 0;
    let intraBatchDuplicateCount = 0;
    const seen = new Set<string>();
    const uniqueLines: string[] = [];
    const lineNumbers: number[] = [];

    for (const [index, line] of rawLines.entries()) {
      const normalized = this.normalizeCredential(line);
      if (!normalized) {
        emptyCount++;
        continue;
      }
      if (dedupe) {
        if (seen.has(normalized)) {
          intraBatchDuplicateCount++;
          continue;
        }
        seen.add(normalized);
      }
      uniqueLines.push(normalized);
      lineNumbers.push(index + 1);
    }

    return {
      uniqueLines,
      lineNumbers,
      emptyCount,
      intraBatchDuplicateCount,
    };
  }
}
