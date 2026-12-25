import { describe, expect, it } from 'vitest'
import { convertMoney, currencyOf, formatMoney, parseMoney, plainMoney, shareOf } from '../../src/core/money'
import { addMonths, daysLeft, dueDateIn, isDay, monthDiff, monthRange } from '../../src/core/dates'
import { toCsv } from '../../src/core/csv'
import { buildLedger, goalPlan, safeToSpend, statusOf, type Flow, type LedgerCategory } from '../../src/core/ledger'

describe('money', () => {
  it('reads typed amounts exactly', () => {
    expect(parseMoney('150,000')).toBe(15_000_000)
    expect(parseMoney('1.1')).toBe(110)
    expect(parseMoney(' 0.29 ')).toBe(29)
    expect(parseMoney('.5')).toBe(50)
    expect(parseMoney('500', 0)).toBe(500)
  })
  it('refuses anything unclear', () => {
    for (const text of ['', '.', 'abc', '-5', '1.234', '1.2.3', '1e5', '99999999999999']) expect(parseMoney(text)).toBeNull()
    expect(parseMoney('5.5', 0)).toBeNull()
  })
  it('writes amounts', () => {
    expect(formatMoney(15_000_000, currencyOf('LKR'))).toBe('Rs\u00a0150,000.00')
    expect(formatMoney(-5, currencyOf('USD'))).toBe('-$0.05')
    expect(formatMoney(1234567, currencyOf('JPY'))).toBe('¥1,234,567')
    expect(plainMoney(-125050)).toBe('-1250.50')
  })
  it('takes exact shares of very large amounts', () => {
    expect(shareOf(999_999_999_999, 3333)).toBe(333_299_999_999)
  })
})

it('converts currencies exactly, to the nearest cent', () => {
  const [usd, lkr, jpy] = ['USD', 'LKR', 'JPY'].map(currencyOf) as [ReturnType<typeof currencyOf>, ReturnType<typeof currencyOf>, ReturnType<typeof currencyOf>]
  expect(convertMoney(12_345, usd, 302_500_000, lkr)).toBe(3_734_363)
  expect(convertMoney(1, usd, 500_000, lkr)).toBe(1)
  expect(convertMoney(1, usd, 499_999, lkr)).toBe(0)
  expect(convertMoney(1000, jpy, 2_050_000, lkr)).toBe(205_000)
  expect(convertMoney(100, usd, 150_000_000, jpy)).toBe(150)
})

describe('dates', () => {
  it('moves late due days to the last day of short months', () => {
    expect(dueDateIn('2026-02', 31)).toBe('2026-02-28')
    expect(dueDateIn('2028-02', 30)).toBe('2028-02-29')
    expect(dueDateIn('2026-04', 31)).toBe('2026-04-30')
    expect(dueDateIn('2026-01', 31)).toBe('2026-01-31')
  })
  it('steps over years', () => {
    expect(addMonths('2026-12', 1)).toBe('2027-01')
    expect(addMonths('2026-01', -1)).toBe('2025-12')
    expect(monthRange('2026-11', '2027-02')).toEqual(['2026-11', '2026-12', '2027-01', '2027-02'])
    expect(monthDiff('2026-11', '2027-02')).toBe(3)
  })
  it('counts days left including today', () => {
    expect(daysLeft('2026-12-31')).toBe(1)
    expect(daysLeft('2026-12-01')).toBe(31)
  })
  it('checks real days', () => {
    expect(isDay('2026-02-29')).toBe(false)
    expect(isDay('2028-02-29')).toBe(true)
    expect(isDay('2026-13-01')).toBe(false)
  })
})

describe('ledger', () => {
  const categories: LedgerCategory[] = [
    { id: 1, kind: 'normal', archivedMonth: null },
    { id: 2, kind: 'savings', archivedMonth: null },
    { id: 3, kind: 'investment', archivedMonth: null }
  ]
  const flow = (categoryId: number, month: string, type: Flow['type'], amount: number): Flow => ({ categoryId, month, type, amount })
  const flows = [
    flow(1, '2026-01', 'allocated', 1000), flow(1, '2026-01', 'spent', -400),
    flow(2, '2026-01', 'allocated', 100), flow(3, '2026-01', 'allocated', 200),
    flow(1, '2026-02', 'allocated', 1000)
  ]
  const run = (policies: [string, 'carry' | 'savings'][], cats = categories, all = flows) =>
    buildLedger(cats, all, new Map(policies), '2026-01', '2026-02', '2026-02')

  it('carries unspent money over by default', () => {
    const feb = run([['2026-01', 'carry']]).get('2026-02')!
    expect(feb.get(1)!.opening).toBe(600)
    expect(feb.get(1)!.closing).toBe(1600)
  })
  it('can move unspent money to Savings, leaving investments and the current month alone', () => {
    const feb = run([['2026-01', 'savings'], ['2026-02', 'savings']]).get('2026-02')!
    expect(feb.get(1)!.closing).toBe(1000)
    expect(feb.get(2)!.opening).toBe(700)
    expect(feb.get(3)!.closing).toBe(200)
  })
  it('carries overspending over even when unspent money goes to Savings', () => {
    const feb = run([['2026-01', 'savings']], categories, [flow(1, '2026-01', 'spent', -50)]).get('2026-02')!
    expect(feb.get(1)!.opening).toBe(-50)
    expect(feb.get(2)!.closing).toBe(0)
  })
  it('hands the balance of a removed category to Savings and loses nothing', () => {
    const cats = categories.map((c) => (c.id === 1 ? { ...c, archivedMonth: '2026-02' } : c))
    const feb = run([], cats).get('2026-02')!
    expect(feb.get(1)!.closing).toBe(0)
    expect(feb.get(2)!.closing).toBe(1700)
  })
  it('labels categories', () => {
    expect(statusOf(1000, 799)).toBe('ok')
    expect(statusOf(1000, 800)).toBe('near')
    expect(statusOf(1000, 1000)).toBe('near')
    expect(statusOf(1000, 1001)).toBe('over')
    expect(statusOf(0, 0)).toBe('empty')
  })
  it('works out safe to spend', () => {
    expect(safeToSpend([10_000, 5_000], 7)).toBe(2142)
    expect(safeToSpend([10_000, -20_000], 7)).toBe(0)
  })
  it('plans goals', () => {
    expect(goalPlan(12_000, 0, '2026-12', '2027-12')).toEqual({ remaining: 12_000, monthsLeft: 12, perMonth: 1000, done: false })
    expect(goalPlan(1000, 0, '2026-12', '2026-12').perMonth).toBe(1000)
    expect(goalPlan(1000, 1200, '2026-12', '2027-06').done).toBe(true)
  })
})

it('writes safe CSV', () => {
  expect(toCsv(['a', 'b'], [['x,"y"', '-5.00'], ['=1+1', 3]])).toBe('\ufeffa,b\r\n"x,""y""",-5.00\r\n\'=1+1,3\r\n')
})
