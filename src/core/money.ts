/** Money is always an integer count of the smallest currency unit (cents). */
export type Cents = number

export interface Currency {
  code: string
  name: string
  symbol: string
  decimals: number
}

export const CURRENCIES: readonly Currency[] = [
  { code: 'LKR', name: 'Sri Lankan rupee', symbol: 'Rs', decimals: 2 },
  { code: 'USD', name: 'US dollar', symbol: '$', decimals: 2 },
  { code: 'EUR', name: 'Euro', symbol: '€', decimals: 2 },
  { code: 'GBP', name: 'British pound', symbol: '£', decimals: 2 },
  { code: 'INR', name: 'Indian rupee', symbol: '₹', decimals: 2 },
  { code: 'AUD', name: 'Australian dollar', symbol: 'A$', decimals: 2 },
  { code: 'CAD', name: 'Canadian dollar', symbol: 'C$', decimals: 2 },
  { code: 'SGD', name: 'Singapore dollar', symbol: 'S$', decimals: 2 },
  { code: 'AED', name: 'UAE dirham', symbol: 'AED', decimals: 2 },
  { code: 'SAR', name: 'Saudi riyal', symbol: 'SAR', decimals: 2 },
  { code: 'QAR', name: 'Qatari riyal', symbol: 'QAR', decimals: 2 },
  { code: 'MYR', name: 'Malaysian ringgit', symbol: 'RM', decimals: 2 },
  { code: 'JPY', name: 'Japanese yen', symbol: '¥', decimals: 0 },
  { code: 'KRW', name: 'South Korean won', symbol: '₩', decimals: 0 }
]

export function currencyOf(code: string): Currency {
  return CURRENCIES.find((c) => c.code === code) ?? CURRENCIES[0]!
}

/** Largest amount accepted for one entry. Keeps every sum far inside safe integers. */
export const MAX_AMOUNT: Cents = 1_000_000_000_000

/** Reads typed text such as "1,250.50" without ever using a fractional number. */
export function parseMoney(text: string, decimals = 2): Cents | null {
  const clean = text.replace(/[\s,]/g, '')
  const match = /^(\d*)(?:\.(\d*))?$/.exec(clean)
  if (!match) return null
  const whole = match[1] ?? ''
  const fraction = match[2] ?? ''
  if (whole === '' && fraction === '') return null
  if (fraction.length > decimals) return null
  const cents = Number((whole || '0') + fraction.padEnd(decimals, '0'))
  return cents <= MAX_AMOUNT ? cents : null
}

/** Digits only, for input boxes and CSV files: 125050 becomes "1250.50". */
export function plainMoney(cents: Cents, decimals = 2): string {
  const digits = String(Math.abs(cents)).padStart(decimals + 1, '0')
  const sign = cents < 0 ? '-' : ''
  if (decimals === 0) return sign + digits
  return `${sign}${digits.slice(0, -decimals)}.${digits.slice(-decimals)}`
}

export function formatMoney(cents: Cents, currency: Currency): string {
  const [whole = '0', fraction] = plainMoney(Math.abs(cents), currency.decimals).split('.')
  const grouped = whole.replace(/\B(?=(\d{3})+$)/g, ',')
  const space = /[A-Za-z]$/.test(currency.symbol) ? '\u00a0' : ''
  return `${cents < 0 ? '-' : ''}${currency.symbol}${space}${grouped}${fraction === undefined ? '' : `.${fraction}`}`
}

/** Share of an amount, rounded down. BigInt keeps the product exact. */
export function shareOf(amount: Cents, basisPoints: number): Cents {
  return Number((BigInt(amount) * BigInt(basisPoints)) / 10_000n)
}

export const sum = (values: Iterable<number>): number => {
  let total = 0
  for (const value of values) total += value
  return total
}

/** Exchange rates are whole millionths: 302.5 rupees for one dollar is 302,500,000. */
export const RATE_DECIMALS = 6
export const MAX_RATE = 1_000_000_000_000

/** Turns an amount in another currency into this budget's currency, rounded to the nearest cent. */
export function convertMoney(amount: Cents, from: Currency, rateMicros: number, to: Currency): Cents {
  const top = BigInt(amount) * BigInt(rateMicros) * 10n ** BigInt(to.decimals)
  const bottom = 10n ** BigInt(RATE_DECIMALS + from.decimals)
  return Number((top * 2n + bottom) / (bottom * 2n))
}
