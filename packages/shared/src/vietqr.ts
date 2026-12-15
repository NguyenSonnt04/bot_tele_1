const encoder = new TextEncoder();

function emvField(id: string, value: string) {
  return `${id}${String(encoder.encode(value).length).padStart(2, '0')}${value}`;
}

function crc16CcittFalse(input: string) {
  let crc = 0xffff;
  for (const byte of encoder.encode(input)) {
    crc ^= byte << 8;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

export function buildVietQrPayload({ bankBin, accountNumber, amountVnd, memo }: {
  bankBin: string;
  accountNumber: string;
  amountVnd: number | bigint;
  memo: string;
}) {
  const beneficiary = emvField('00', bankBin) + emvField('01', accountNumber);
  const merchantInfo = emvField('00', 'A000000727') + emvField('01', beneficiary) + emvField('02', 'QRIBFTTA');
  const amount = typeof amountVnd === 'bigint' ? amountVnd : Math.max(0, Math.trunc(amountVnd));
  const body = emvField('00', '01') + emvField('01', '12') + emvField('38', merchantInfo) +
    emvField('53', '704') + emvField('54', String(amount)) + emvField('58', 'VN') +
    emvField('62', emvField('08', memo)) + '6304';
  return body + crc16CcittFalse(body);
}
