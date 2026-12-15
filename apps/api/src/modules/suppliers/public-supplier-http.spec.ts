import { describe, expect, it } from 'vitest';
import { isPublicSupplierAddress, normalizePublicSupplierEndpoint } from './public-supplier-http';

describe('Custom supplier endpoints', () => {
  it('normalizes a public HTTPS API base', () => {
    expect(normalizePublicSupplierEndpoint(' https://SHOP.example.com:443/api/ ')).toBe('https://shop.example.com/api');
  });

  it.each([
    'http://shop.example.com/api', 'https://shop.example.com:8443', 'https://localhost',
    'https://shop.internal', 'https://127.1', 'https://[::ffff:127.0.0.1]',
    'https://user:pass@shop.example.com', 'https://shop.example.com?token=x',
  ])('rejects unsuitable URL %s', value => {
    expect(() => normalizePublicSupplierEndpoint(value)).toThrow();
  });

  it('only allows public DNS results', () => {
    expect(isPublicSupplierAddress('1.1.1.1', 4)).toBe(true);
    expect(isPublicSupplierAddress('2606:4700:4700::1111', 6)).toBe(true);
    for (const address of ['127.2.3.4', '169.254.169.254', '172.20.0.1', '100.64.0.2']) {
      expect(isPublicSupplierAddress(address, 4)).toBe(false);
    }
    for (const address of ['::1', '::ffff:127.0.0.1', 'fc00::1', '64:ff9b::a00:1', '2002:a00:1::1']) {
      expect(isPublicSupplierAddress(address, 6)).toBe(false);
    }
  });
});
