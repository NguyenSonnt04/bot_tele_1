import { describe, expect, it } from 'vitest';
import { CryptoService } from './crypto.service';

describe('CryptoService', () => {
  const crypto = new CryptoService();

  it('encrypts and decrypts credentials round-trip with unique IVs', () => {
    const secret = 'buyer01@gmail.com:SuperSecretPass!2026';
    const enc1 = crypto.encrypt(secret);
    const enc2 = crypto.encrypt(secret);

    expect(enc1).not.toEqual(secret);
    expect(enc1).not.toEqual(enc2);
    expect(crypto.decrypt(enc1)).toEqual(secret);
    expect(crypto.decrypt(enc2)).toEqual(secret);
  });

  it('only accepts the complete v1 authentication tag and canonical encoding', () => {
    const [version, iv, tag, data] = crypto.encrypt('fixture').split(':');
    const short = Buffer.from(tag, 'base64').subarray(0, 12).toString('base64');
    expect(() => crypto.decrypt([version, iv, short, data].join(':'))).toThrow();
    expect(() => crypto.decrypt([version, iv, tag, data + '!'].join(':'))).toThrow();
    expect(crypto.decrypt(crypto.encrypt(''))).toBe('');
  });

  it('rejects tampered ciphertext', () => {
    const enc = crypto.encrypt('user:pass123');
    const parts = enc.split(':');
    parts[3] = Buffer.from('tampered-data').toString('base64');
    expect(() => crypto.decrypt(parts.join(':'))).toThrow();
  });

  it('computes deterministic HMAC-SHA256 hash after trimming whitespace', () => {
    const h1 = crypto.hashCredential('  alice@mail.com:pass123  ');
    const h2 = crypto.hashCredential('alice@mail.com:pass123');
    const h3 = crypto.hashCredential('alice@mail.com:pass124');

    expect(h1).toHaveLength(64);
    expect(h1).toEqual(h2);
    expect(h1).not.toEqual(h3);
  });

  it('extracts safe search hint without password and masks display', () => {
    expect(crypto.extractSearchHint('Alice.Test@Gmail.com:secretPass')).toBe(
      'alice.test@gmail.com',
    );
    expect(crypto.maskCredential('alice.test@gmail.com:secretPass')).toBe(
      'ali***@gmail.com:******',
    );
    expect(crypto.maskCredential('user12345|mysecret|2fa')).toBe(
      'use***45|******',
    );
  });

  it('parses bulk lines, removes empty lines and intra-batch duplicates', () => {
    const input = [
      '  a@mail.com:111  ',
      '',
      '   ',
      'b@mail.com:222',
      'a@mail.com:111',
      'c@mail.com:333',
    ].join('\r\n');

    const res = crypto.parseBulkLines(input, true);
    expect(res.uniqueLines).toEqual([
      'a@mail.com:111',
      'b@mail.com:222',
      'c@mail.com:333',
    ]);
    expect(res.emptyCount).toBe(2);
    expect(res.intraBatchDuplicateCount).toBe(1);
  });
});
