import { shareOf, sum, type Cents } from './money'

/** A bill as one income sees it. Target is the total it needs from this month's incomes. */
export interface BillNeed {
  billMonthId: number
  target: Cents
  priority: number
}

export interface Share {
  categoryId: number
  /** 3500 means 35%. All shares together make 10000. */
  percentBp: number
}

/** One income with the rules that applied when it was added. */
export interface IncomeWithRules {
  incomeId: number
  amount: Cents
  bills: BillNeed[]
  shares: Share[]
}

export interface BillFunding {
  billMonthId: number
  amount: Cents
}

export interface CategoryFunding {
  categoryId: number
  amount: Cents
  percentBp: number
}

export interface Allocation {
  incomeId: number
  bills: BillFunding[]
  categories: CategoryFunding[]
  /** What the bills still need after this income. */
  shortfall: Cents
}

export const FULL_PERCENT = 10_000

export const percentTotal = (shares: readonly { percentBp: number }[]): number => sum(shares.map((s) => s.percentBp))

/** Rounds every share down and gives the leftover cents to Savings. */
export function splitByPercent(amount: Cents, shares: readonly Share[], savingsId: number): CategoryFunding[] {
  if (percentTotal(shares) !== FULL_PERCENT) throw new Error('Percentages must total exactly 100')
  if (!shares.some((s) => s.categoryId === savingsId)) throw new Error('Savings must be part of the split')
  const parts = shares.map((s) => ({ categoryId: s.categoryId, percentBp: s.percentBp, amount: shareOf(amount, s.percentBp) }))
  const leftover = amount - sum(parts.map((p) => p.amount))
  return parts.map((p) => (p.categoryId === savingsId ? { ...p, amount: p.amount + leftover } : p))
}

/** Splits one income. `funded` holds what earlier incomes already gave each bill. */
export function allocateIncome(income: IncomeWithRules, funded: ReadonlyMap<number, Cents>, savingsId: number): Allocation {
  if (!Number.isSafeInteger(income.amount) || income.amount < 0) throw new Error('Income must be a whole number of cents')
  let left = income.amount
  let shortfall = 0
  const bills: BillFunding[] = []
  const ordered = [...income.bills].sort((a, b) => a.priority - b.priority || a.billMonthId - b.billMonthId)
  for (const bill of ordered) {
    const need = Math.max(0, bill.target - (funded.get(bill.billMonthId) ?? 0))
    const amount = Math.min(need, left)
    if (amount > 0) bills.push({ billMonthId: bill.billMonthId, amount })
    left -= amount
    shortfall += need - amount
  }
  const categories = left > 0 ? splitByPercent(left, income.shares, savingsId).filter((c) => c.amount > 0) : []
  return { incomeId: income.incomeId, bills, categories, shortfall }
}

/**
 * Works out a whole month again, income by income, in the order they were added.
 * Each income keeps its own saved rules, so later settings never change the past.
 */
export function replayMonth(incomes: readonly IncomeWithRules[], savingsId: number): Allocation[] {
  const funded = new Map<number, Cents>()
  return incomes.map((income) => {
    const result = allocateIncome(income, funded, savingsId)
    for (const bill of result.bills) funded.set(bill.billMonthId, (funded.get(bill.billMonthId) ?? 0) + bill.amount)
    return result
  })
}

/** Something paid for before the percentages: a bill, or a fixed amount such as investments. */
export interface Need {
  target: Cents
}

export interface MonthAllocation<T extends Need> {
  funded: { need: T; amount: Cents }[]
  categories: CategoryFunding[]
  shortfall: Cents
}

/**
 * Splits everything received in a month. Needs come first, in the order given, then the percentages.
 * Only the total counts, so the order in which incomes were entered makes no difference.
 */
export function allocateMonth<T extends Need>(total: Cents, needs: readonly T[], shares: readonly Share[], savingsId: number): MonthAllocation<T> {
  if (!Number.isSafeInteger(total) || total < 0) throw new Error('Income must be a whole number of cents')
  let left = total
  let shortfall = 0
  const funded = needs.map((need) => {
    const amount = Math.min(need.target, left)
    left -= amount
    shortfall += need.target - amount
    return { need, amount }
  })
  return { funded, categories: left > 0 ? splitByPercent(left, shares, savingsId).filter((c) => c.amount > 0) : [], shortfall }
}

/**
 * Gives automatic categories an equal part of whatever percentage the others leave free.
 * Savings takes the odd hundredth. Returns null when the others already use more than 100%.
 */
export function fillAutomatic(rows: readonly { percentBp: number; isAuto: boolean; isSavings: boolean }[]): number[] | null {
  const automatic = rows.filter((r) => r.isAuto)
  const free = FULL_PERCENT - percentTotal(rows.filter((r) => !r.isAuto))
  if (free < 0) return null
  if (automatic.length === 0) return rows.map((r) => r.percentBp)
  const each = Math.floor(free / automatic.length)
  const odd = automatic.find((r) => r.isSavings) ?? automatic[0]
  return rows.map((r) => (!r.isAuto ? r.percentBp : r === odd ? free - each * (automatic.length - 1) : each))
}
