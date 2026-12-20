import { expect, it } from 'vitest';
import { transactionBankRefs } from './bank-reference';

it('compares both bank references and locks them in a stable order across providers', () => {
  const refs = (referenceCode: unknown, referenceNumber: unknown) => transactionBankRefs({
    provider: 'SEPAY', providerTxId: '1', rawPayloadJson: { referenceCode, referenceNumber },
  });
  expect(refs(' z-99 ', 'a-11')).toEqual(['A-11', 'Z-99']);
  expect(refs('a-11', 'Z-99')).toEqual(['A-11', 'Z-99']);
  expect(refs('fT-123', 'FT-123')).toEqual(['FT-123']);
  expect(refs('NA', 8832)).toEqual(['8832']);
  expect(refs('---', 'UNKNOWN')).toEqual([]);
  expect(refs(0, '000000')).toEqual([]);
});

it('uses the account-scoped transaction reference for bank and ACB history rows', () => {
  for (const provider of ['BANK', 'THUEAPIBANK'] as const) {
    expect(transactionBankRefs({
      provider, providerTxId: '970416:123456:bank-001', rawPayloadJson: { referenceCode: 'OTHER' },
    })).toEqual(['BANK-001']);
  }
});
