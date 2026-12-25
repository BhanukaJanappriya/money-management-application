import { describe, expect, it } from 'vitest'
import { allocateIncome, allocateMonth, fillAutomatic, replayMonth, splitByPercent, type IncomeWithRules, type Share } from '../../src/core/allocation'
import { sum } from '../../src/core/money'

const [FOOD, EDUCATION, INVESTMENTS, TRANSPORT, SAVINGS, OTHER] = [1, 2, 3, 4, 5, 6]
const [RENT, INTERNET] = [11, 12]
const shares: Share[] = [
  { categoryId: FOOD, percentBp: 3500 }, { categoryId: EDUCATION, percentBp: 2000 }, { categoryId: INVESTMENTS, percentBp: 1500 },
  { categoryId: TRANSPORT, percentBp: 1000 }, { categoryId: SAVINGS, percentBp: 1000 }, { categoryId: OTHER, percentBp: 1000 }
]
const bills = [
  { billMonthId: INTERNET, target: 500_000, priority: 2 },
  { billMonthId: RENT, target: 3_500_000, priority: 1 }
]
const income = (incomeId: number, amount: number, over: Partial<IncomeWithRules> = {}): IncomeWithRules => ({ incomeId, amount, bills, shares, ...over })
const amounts = (r: { categories: { categoryId: number; amount: number }[] }) => Object.fromEntries(r.categories.map((c) => [c.categoryId, c.amount]))

describe('allocation', () => {
  it('matches the worked example', () => {
    const result = allocateIncome(income(1, 15_000_000), new Map(), SAVINGS)
    expect(result.bills).toEqual([{ billMonthId: RENT, amount: 3_500_000 }, { billMonthId: INTERNET, amount: 500_000 }])
    expect(amounts(result)).toEqual({
      [FOOD]: 3_850_000, [EDUCATION]: 2_200_000, [INVESTMENTS]: 1_650_000, [TRANSPORT]: 1_100_000, [SAVINGS]: 1_100_000, [OTHER]: 1_100_000
    })
    expect(result.shortfall).toBe(0)
  })

  it('never funds a bill twice when a second income arrives', () => {
    const [, second] = replayMonth([income(1, 15_000_000), income(2, 1_000_000)], SAVINGS)
    expect(second!.bills).toEqual([])
    expect(sum(second!.categories.map((c) => c.amount))).toBe(1_000_000)
  })

  it('lets a second income finish bills the first could not cover', () => {
    const [first, second] = replayMonth([income(1, 3_600_000), income(2, 1_400_000)], SAVINGS)
    expect(first!.bills).toEqual([{ billMonthId: RENT, amount: 3_500_000 }, { billMonthId: INTERNET, amount: 100_000 }])
    expect(first!.shortfall).toBe(400_000)
    expect(first!.categories).toEqual([])
    expect(second!.bills).toEqual([{ billMonthId: INTERNET, amount: 400_000 }])
    expect(sum(second!.categories.map((c) => c.amount))).toBe(1_000_000)
  })

  it('funds by priority when income is too small and gives categories nothing', () => {
    const result = allocateIncome(income(1, 2_000_000), new Map(), SAVINGS)
    expect(result.bills).toEqual([{ billMonthId: RENT, amount: 2_000_000 }])
    expect(result.categories).toEqual([])
    expect(result.shortfall).toBe(2_000_000)
  })

  it('gives leftover cents to Savings', () => {
    const thirds = [{ categoryId: 1, percentBp: 3333 }, { categoryId: SAVINGS, percentBp: 3334 }, { categoryId: 3, percentBp: 3333 }]
    expect(splitByPercent(100, thirds, SAVINGS).map((p) => p.amount)).toEqual([33, 34, 33])
    expect(splitByPercent(1, shares, SAVINGS).find((p) => p.categoryId === SAVINGS)!.amount).toBe(1)
  })

  it('works out the month again when an income is edited or removed', () => {
    const [only] = replayMonth([income(2, 5_000_000)], SAVINGS)
    expect(sum(only!.bills.map((b) => b.amount))).toBe(4_000_000)
    expect(sum(only!.categories.map((c) => c.amount))).toBe(1_000_000)
  })

  it('keeps the rules saved on each income', () => {
    const later = [{ categoryId: FOOD, percentBp: 5000 }, { categoryId: SAVINGS, percentBp: 5000 }]
    const [first, second] = replayMonth([income(1, 15_000_000), income(2, 1_000_000, { shares: later })], SAVINGS)
    expect(amounts(first!)[FOOD]).toBe(3_850_000)
    expect(amounts(second!)).toEqual({ [FOOD]: 500_000, [SAVINGS]: 500_000 })
  })

  it('refuses percentages that do not make exactly 100', () => {
    expect(() => splitByPercent(100, [{ categoryId: SAVINGS, percentBp: 9999 }], SAVINGS)).toThrow('exactly 100')
    expect(() => splitByPercent(100, [{ categoryId: 1, percentBp: 10_000 }], SAVINGS)).toThrow('Savings')
    expect(() => allocateIncome(income(1, 10.5), new Map(), SAVINGS)).toThrow('whole number')
  })

  it('never loses or invents a cent, over 3000 random months', () => {
    let seed = 42
    const random = (max: number): number => {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648
      return seed % max
    }
    for (let run = 0; run < 3000; run++) {
      const cuts = [0, ...Array.from({ length: 4 }, () => random(10_001)).sort((a, b) => a - b), 10_000]
      const randomShares = cuts.slice(1).map((cut, i) => ({ categoryId: i + 1, percentBp: cut - cuts[i]! }))
      const randomBills = Array.from({ length: random(5) }, (_, i) => ({ billMonthId: i, target: random(5_000_000), priority: random(3) }))
      const incomes = Array.from({ length: 1 + random(4) }, (_, i) => income(i, 1 + random(20_000_000), { shares: randomShares, bills: randomBills }))
      const results = replayMonth(incomes, 1)
      const funded = new Map<number, number>()
      results.forEach((r, i) => {
        const parts = [...r.bills, ...r.categories].map((p) => p.amount)
        expect(sum(parts)).toBe(incomes[i]!.amount)
        expect(parts.every((p) => Number.isSafeInteger(p) && p > 0)).toBe(true)
        if (r.shortfall > 0) expect(r.categories).toEqual([])
        for (const b of r.bills) funded.set(b.billMonthId, (funded.get(b.billMonthId) ?? 0) + b.amount)
      })
      for (const b of randomBills) expect(funded.get(b.billMonthId) ?? 0).toBeLessThanOrEqual(b.target)
    }
  })
})

describe('month split', () => {
  const needs = [{ name: 'rent', target: 3_500_000 }, { name: 'investments', target: 1_000_000 }]

  it('sets bills and fixed amounts aside first, then shares the rest', () => {
    const r = allocateMonth(14_500_000, needs, shares, SAVINGS)
    expect(r.funded.map((f) => f.amount)).toEqual([3_500_000, 1_000_000])
    expect(amounts(r)[FOOD]).toBe(3_500_000)
    expect(r.shortfall).toBe(0)
  })

  it('shows the shortfall and shares nothing when the total is too small', () => {
    expect(allocateMonth(4_000_000, needs, shares, SAVINGS)).toMatchObject({ funded: [{ amount: 3_500_000 }, { amount: 500_000 }], categories: [], shortfall: 500_000 })
    expect(allocateMonth(0, needs, shares, SAVINGS).shortfall).toBe(4_500_000)
  })

  it('never loses a cent', () => {
    for (let total = 0; total < 9_000_000; total += 7_919) {
      const r = allocateMonth(total, needs, shares, SAVINGS)
      expect(sum([...r.funded, ...r.categories].map((p) => p.amount))).toBe(total)
    }
  })
})

describe('automatic percentages', () => {
  const row = (percentBp: number, isAuto = false, isSavings = false) => ({ percentBp, isAuto, isSavings })
  it('share what the others leave, with the odd part going to Savings', () => {
    expect(fillAutomatic([row(3500), row(3000), row(0, true, true), row(0, true)])).toEqual([3500, 3000, 1750, 1750])
    expect(fillAutomatic([row(3333), row(0, true), row(0, true, true)])).toEqual([3333, 3333, 3334])
    expect(fillAutomatic([row(10_000), row(500, true)])).toEqual([10_000, 0])
  })
  it('say so when the others use too much, and leave manual plans alone', () => {
    expect(fillAutomatic([row(10_001), row(0, true)])).toBeNull()
    expect(fillAutomatic([row(3500), row(1000)])).toEqual([3500, 1000])
  })
})
