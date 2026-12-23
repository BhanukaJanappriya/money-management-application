import { addMonths, monthRange, type Month } from './dates'
import type { Cents } from './money'

export type CategoryKind = 'normal' | 'savings' | 'investment' | 'bills'
export type CarryPolicy = 'carry' | 'savings'

export interface LedgerCategory {
  id: number
  kind: CategoryKind
  archivedMonth: Month | null
}

/** One movement of money in or out of a category. Spending and moves out are negative. */
export interface Flow {
  categoryId: number
  month: Month
  type: 'allocated' | 'moved' | 'spent' | 'goal' | 'billLeftover'
  amount: Cents
}

export interface CategoryMonth {
  categoryId: number
  month: Month
  /** Balance brought in from the month before. */
  opening: Cents
  allocated: Cents
  moved: Cents
  spent: Cents
  toGoals: Cents
  billLeftover: Cents
  /** Sent to (negative) or received by (positive) Savings at month end. */
  swept: Cents
  closing: Cents
}

export type Ledger = Map<Month, Map<number, CategoryMonth>>

/**
 * Calculates every category balance month by month from the raw movements.
 * Nothing here is stored, so editing an old row always gives correct balances.
 */
export function buildLedger(
  categories: readonly LedgerCategory[],
  flows: readonly Flow[],
  policies: ReadonlyMap<Month, CarryPolicy>,
  first: Month,
  last: Month,
  current: Month
): Ledger {
  const savings = categories.find((c) => c.kind === 'savings')
  if (!savings) throw new Error('A Savings category is required')
  const byMonth = Map.groupBy(flows, (f) => f.month)
  const balance = new Map<number, Cents>()
  const ledger: Ledger = new Map()

  for (const month of monthRange(first, last)) {
    const rows = new Map<number, CategoryMonth>()
    for (const c of categories) {
      const opening = balance.get(c.id) ?? 0
      rows.set(c.id, { categoryId: c.id, month, opening, allocated: 0, moved: 0, spent: 0, toGoals: 0, billLeftover: 0, swept: 0, closing: opening })
    }
    for (const flow of byMonth.get(month) ?? []) {
      const row = rows.get(flow.categoryId)
      if (!row) continue
      if (flow.type === 'allocated') row.allocated += flow.amount
      else if (flow.type === 'moved') row.moved += flow.amount
      else if (flow.type === 'spent') row.spent -= flow.amount
      else if (flow.type === 'goal') row.toGoals -= flow.amount
      else row.billLeftover += flow.amount
      row.closing += flow.amount
    }
    const savingsRow = rows.get(savings.id)!
    const finished = month < current
    for (const c of categories) {
      if (c.id === savings.id) continue
      const row = rows.get(c.id)!
      // A removed category hands whatever it holds, or owes, to Savings.
      const removed = c.archivedMonth !== null && month >= c.archivedMonth
      const sweep = finished && c.kind === 'normal' && policies.get(month) === 'savings' && row.closing > 0
      if ((removed || sweep) && row.closing !== 0) {
        savingsRow.swept += row.closing
        savingsRow.closing += row.closing
        row.swept = -row.closing
        row.closing = 0
      }
    }
    for (const row of rows.values()) balance.set(row.categoryId, row.closing)
    ledger.set(month, rows)
  }
  return ledger
}

export type Status = 'empty' | 'ok' | 'near' | 'over'

/** On track, near the limit from 80%, or over. */
export function statusOf(available: Cents, spent: Cents): Status {
  if (spent > available) return 'over'
  if (available <= 0) return 'empty'
  return spent * 100 >= available * 80 ? 'near' : 'ok'
}

export function safeToSpend(dailyBalances: readonly Cents[], days: number): Cents {
  const total = dailyBalances.reduce((a, b) => a + b, 0)
  return total <= 0 || days <= 0 ? 0 : Math.floor(total / days)
}

export interface GoalPlan {
  remaining: Cents
  monthsLeft: number
  perMonth: Cents
  done: boolean
}

export function goalPlan(target: Cents, saved: Cents, currentMonth: Month, targetMonth: Month): GoalPlan {
  const remaining = Math.max(0, target - saved)
  let monthsLeft = 0
  for (let m = currentMonth; m < targetMonth; m = addMonths(m, 1)) monthsLeft++
  monthsLeft = Math.max(1, monthsLeft)
  return { remaining, monthsLeft, perMonth: Math.ceil(remaining / monthsLeft), done: remaining === 0 }
}
