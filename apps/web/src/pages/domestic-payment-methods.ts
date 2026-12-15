export const domesticMethods = {
  BANK: 'Ngân hàng',
  SEPAY: 'SePay',
  PAY2S: 'Pay2s',
  THUEAPIBANK: 'ThueApiBank',
};

export type DomesticMethod = keyof typeof domesticMethods;
