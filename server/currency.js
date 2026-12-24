// Central currency and market catalogue. Amounts are always stored in minor units.
// Only currencies enabled for the current deployment can be used on new requests.

export const CURRENCIES = {
  ZMW: { code: 'ZMW', symbol: 'K', locale: 'en-ZM', name: 'Zambian kwacha', country: 'Zambia', minorUnits: 100, defaultEnabled: true },
  USD: { code: 'USD', symbol: '$', locale: 'en-US', name: 'US dollar', country: 'United States', minorUnits: 100, defaultEnabled: false },
  ZAR: { code: 'ZAR', symbol: 'R', locale: 'en-ZA', name: 'South African rand', country: 'South Africa', minorUnits: 100, defaultEnabled: false },
  KES: { code: 'KES', symbol: 'KSh', locale: 'en-KE', name: 'Kenyan shilling', country: 'Kenya', minorUnits: 100, defaultEnabled: false },
  NGN: { code: 'NGN', symbol: '₦', locale: 'en-NG', name: 'Nigerian naira', country: 'Nigeria', minorUnits: 100, defaultEnabled: false },
};

export const MARKETS = [
  {
    code: 'ZM', name: 'Zambia', currency: 'ZMW', enabled: true,
    payoutOptions: [
      { type: 'mobile_money', provider: 'MTN MoMo', hint: 'Mobile money payout to an MTN number' },
      { type: 'mobile_money', provider: 'Airtel Money', hint: 'Mobile money payout to an Airtel number' },
      { type: 'mobile_money', provider: 'Zamtel Kwacha', hint: 'Mobile money payout to a Zamtel number' },
      { type: 'bank', provider: 'Bank transfer', hint: 'Zambian bank account in ZMW' },
    ],
  },
  {
    code: 'US', name: 'United States', currency: 'USD', enabled: true,
    payoutOptions: [
      { type: 'bank', provider: 'Bank transfer', hint: 'US bank account in USD' },
      { type: 'mobile_money', provider: 'Mobile wallet', hint: 'Mobile wallet payout in USD' },
    ],
  },
  {
    code: 'ZA', name: 'South Africa', currency: 'ZAR', enabled: false,
    payoutOptions: [
      { type: 'bank', provider: 'Bank transfer', hint: 'South African bank account' },
      { type: 'mobile_money', provider: 'Mobile money', hint: 'Mobile wallet payout' },
    ],
  },
  {
    code: 'KE', name: 'Kenya', currency: 'KES', enabled: false,
    payoutOptions: [
      { type: 'mobile_money', provider: 'M-Pesa', hint: 'M-Pesa wallet payout' },
      { type: 'bank', provider: 'Bank transfer', hint: 'Kenyan bank account' },
    ],
  },
  {
    code: 'NG', name: 'Nigeria', currency: 'NGN', enabled: false,
    payoutOptions: [
      { type: 'bank', provider: 'Bank transfer', hint: 'Nigerian bank account' },
      { type: 'mobile_money', provider: 'Mobile money', hint: 'Mobile wallet payout' },
    ],
  },
];

export function enabledCurrencies() {
  const raw = String(process.env.ENABLED_CURRENCIES ?? '').trim();
  const codes = raw
    ? raw.split(',').map((item) => item.trim().toUpperCase()).filter((code) => CURRENCIES[code])
    : Object.values(CURRENCIES).filter((item) => item.defaultEnabled).map((item) => item.code);
  return codes.length ? codes : ['ZMW'];
}

export function getCurrency(code) {
  const resolved = String(code || 'ZMW').toUpperCase();
  return CURRENCIES[resolved] || CURRENCIES.ZMW;
}

export function isCurrencyEnabled(code) {
  return enabledCurrencies().includes(String(code || 'ZMW').toUpperCase());
}

export function payoutOptionsFor(currencyCode) {
  const currency = String(currencyCode || 'ZMW').toUpperCase();
  const market = MARKETS.find((item) => item.currency === currency);
  return market?.payoutOptions || [];
}

export function isValidPayout(currencyCode, type, provider) {
  return payoutOptionsFor(currencyCode).some((option) => option.type === type && option.provider === provider);
}

export function activeMarkets() {
  const currencies = enabledCurrencies();
  return MARKETS.filter((market) => market.enabled && currencies.includes(market.currency));
}
