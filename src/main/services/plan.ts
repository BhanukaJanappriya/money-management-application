import { allocateMonth, replayMonth, type IncomeWithRules, type Share } from '../../core/allocation'
import type { Month } from '../../core/dates'
import { sum, type Cents } from '../../core/money'
import type { MonthRules, MonthSplit } from '../../shared/api'
import { ensureBillMonths } from './bills'
import { activeCategories, currentMonth, LIVE_ALLOCATIONS, LIVE_TRANSFERS, savingsCategory, type Context } from './context'

/**
 * How a month's income is shared out. Each month has its own saved rules (percentages, fixed amounts and bills)
 * and one split, always worked out from everything received that month.
 */

const total = (ctx: Context, month: Month): Cents =>
  ctx.db.prepare('SELECT coalesce(sum(amount), 0) FROM incomes WHERE month = ? AND deleted_at IS NULL').pluck().get(month) as Cents

const isActive = (ctx: Context, month: Month): boolean => ctx.db.prepare('SELECT active FROM month_plans WHERE month = ?').pluck().get(month) === 1

/** A finished month that version 1 split income by income. It keeps that method, so its amounts never shift. */
export const isOldMonth = (ctx: Context, month: Month): boolean =>
  month < currentMonth(ctx) &&
  !isActive(ctx, month) &&
  ctx.db.prepare('SELECT 1 FROM incomes i JOIN income_shares s ON s.income_id = i.id WHERE i.month = ?').get(month) !== undefined

/** Copies today's budget into a month, or puts back the rules it had before. */
export function applyRules(ctx: Context, month: Month, rules?: MonthRules): void {
  const { db } = ctx
  const active = activeCategories(ctx).filter((c) => c.kind !== 'bills')
  const use = rules ?? {
    shares: active.filter((c) => c.fixed_amount === null).map((c) => ({ categoryId: c.id, percentBp: c.percent_bp })),
    fixed: active.filter((c) => c.fixed_amount !== null).map((c) => ({ categoryId: c.id, target: c.fixed_amount! }))
  }
  db.prepare('INSERT INTO month_plans (month) VALUES (?) ON CONFLICT DO NOTHING').run(month)
  db.prepare('DELETE FROM month_shares WHERE month = ?').run(month)
  db.prepare('DELETE FROM month_commitments WHERE month = ? AND category_id IS NOT NULL').run(month)
  const addShare = db.prepare('INSERT INTO month_shares VALUES (?, ?, ?)')
  for (const s of use.shares) addShare.run(month, s.categoryId, s.percentBp)
  const addFixed = db.prepare('INSERT INTO month_commitments (month, category_id, target) VALUES (?, ?, ?)')
  for (const f of use.fixed) addFixed.run(month, f.categoryId, f.target)
  if (rules && !rules.active) {
    // Back to the split made by version 1.
    db.prepare('DELETE FROM month_allocations WHERE month = ?').run(month)
    db.prepare('UPDATE month_plans SET active = 0 WHERE month = ?').run(month)
  }
}

export function readRules(ctx: Context, month: Month): MonthRules {
  return {
    active: isActive(ctx, month),
    shares: ctx.db.prepare('SELECT category_id AS categoryId, percent_bp AS percentBp FROM month_shares WHERE month = ? ORDER BY rowid').all(month) as Share[],
    fixed: ctx.db.prepare('SELECT category_id AS categoryId, target FROM month_commitments WHERE month = ? AND category_id IS NOT NULL ORDER BY rowid').all(month) as MonthRules['fixed']
  }
}

/** Saves the month's rules the first time they are needed, and adds bills that joined since. */
export function savePlan(ctx: Context, month: Month): void {
  if (!ctx.db.prepare('SELECT 1 FROM month_plans WHERE month = ?').get(month)) applyRules(ctx, month)
  // The first amount is kept, so money left from a cheaper or skipped bill goes to Savings and is not shared out again.
  ctx.db
    .prepare(
      `INSERT INTO month_commitments (month, bill_month_id, target)
       SELECT bm.month, bm.id, max(bm.amount, coalesce((SELECT max(ib.target) FROM income_bills ib JOIN incomes i ON i.id = ib.income_id WHERE ib.bill_month_id = bm.id AND i.deleted_at IS NULL), 0))
       FROM bill_months bm WHERE bm.month = ? AND bm.status <> 'skipped' ON CONFLICT DO NOTHING`
    )
    .run(month)
}

export const futurePlans = (ctx: Context): Month[] => ctx.db.prepare('SELECT month FROM month_plans WHERE month > ? ORDER BY month').pluck().all(currentMonth(ctx)) as Month[]

interface NeedRow {
  billMonthId: number | null
  categoryId: number | null
  name: string
  target: Cents
}

/** Bills by priority, then fixed amounts. Money already moved to a bill by hand lowers what income needs to give it. */
function needs(ctx: Context, month: Month): NeedRow[] {
  return ctx.db
    .prepare(
      `SELECT mc.bill_month_id AS billMonthId, mc.category_id AS categoryId, coalesce(bm.name, c.name) AS name,
         max(0, max(mc.target, coalesce(bm.amount, 0))
           - coalesce((SELECT sum(t.amount) FROM (${LIVE_TRANSFERS}) t WHERE t.to_bill_month_id = bm.id), 0)) AS target
       FROM month_commitments mc
       LEFT JOIN bill_months bm ON bm.id = mc.bill_month_id
       LEFT JOIN categories c ON c.id = mc.category_id
       WHERE mc.month = ? ORDER BY bm.id IS NULL, bm.priority, bm.id, c.sort_order, c.id`
    )
    .all(month) as NeedRow[]
}

/** Works out the whole month again after any change to its income or rules. */
export function recalculate(ctx: Context, month: Month): void {
  if (isOldMonth(ctx, month)) return replayOldMonth(ctx, month)
  ensureBillMonths(ctx, month)
  savePlan(ctx, month)
  const { db } = ctx
  const result = allocateMonth(total(ctx, month), needs(ctx, month), readRules(ctx, month).shares, savingsCategory(ctx).id)
  db.prepare('UPDATE month_plans SET active = 1 WHERE month = ?').run(month)
  db.prepare('DELETE FROM month_allocations WHERE month = ?').run(month)
  const add = db.prepare('INSERT INTO month_allocations (month, category_id, bill_month_id, amount, percent_bp) VALUES (?, ?, ?, ?, ?)')
  for (const { need, amount } of result.funded) if (amount > 0) add.run(month, need.categoryId, need.billMonthId, amount, null)
  for (const part of result.categories) add.run(month, part.categoryId, null, part.amount, part.percentBp)
}

/** Version 1: income by income, each with the rules saved on it. */
function replayOldMonth(ctx: Context, month: Month): void {
  const { db } = ctx
  const incomes = db.prepare('SELECT id, amount FROM incomes WHERE month = ? AND deleted_at IS NULL ORDER BY id').all(month) as { id: number; amount: Cents }[]
  const shares = db.prepare('SELECT category_id AS categoryId, percent_bp AS percentBp FROM income_shares WHERE income_id = ? ORDER BY rowid')
  const bills = db.prepare('SELECT ib.bill_month_id AS billMonthId, ib.target, bm.priority FROM income_bills ib JOIN bill_months bm ON bm.id = ib.bill_month_id WHERE ib.income_id = ?')
  const results = replayMonth(
    incomes.map((i) => ({ incomeId: i.id, amount: i.amount, shares: shares.all(i.id) as Share[], bills: bills.all(i.id) as IncomeWithRules['bills'] })),
    savingsCategory(ctx).id
  )
  db.prepare('DELETE FROM allocations WHERE income_id IN (SELECT id FROM incomes WHERE month = ?)').run(month)
  const add = db.prepare('INSERT INTO allocations (income_id, category_id, bill_month_id, amount, percent_bp) VALUES (?, ?, ?, ?, ?)')
  for (const result of results) {
    for (const bill of result.bills) add.run(result.incomeId, null, bill.billMonthId, bill.amount, null)
    for (const part of result.categories) add.run(result.incomeId, part.categoryId, null, part.amount, part.percentBp)
  }
}

/** A new income in an old month follows the rules of the income before it. */
export function copyOldRules(ctx: Context, incomeId: number, month: Month): void {
  const last = ctx.db.prepare('SELECT max(i.id) FROM incomes i JOIN income_shares s ON s.income_id = i.id WHERE i.month = ? AND i.id <> ?').pluck().get(month, incomeId) as number
  ctx.db.prepare('INSERT INTO income_shares SELECT ?, category_id, percent_bp FROM income_shares WHERE income_id = ? ORDER BY rowid').run(incomeId, last)
  ctx.db.prepare('INSERT INTO income_bills SELECT ?, bill_month_id, target FROM income_bills WHERE income_id = ?').run(incomeId, last)
}

/** The split as it is stored now, for showing to the user. */
export function monthSplit(ctx: Context, month: Month): MonthSplit {
  const { db } = ctx
  const live = db
    .prepare(`SELECT category_id AS categoryId, bill_month_id AS billMonthId, sum(amount) AS amount FROM (${LIVE_ALLOCATIONS}) WHERE month = ? GROUP BY 1, 2`)
    .all(month) as { categoryId: number | null; billMonthId: number | null; amount: Cents }[]
  const active = isActive(ctx, month)
  const wanted = active
    ? needs(ctx, month)
    : (db
        .prepare(
          `SELECT bm.id AS billMonthId, NULL AS categoryId, bm.name, max(ib.target) AS target
           FROM income_bills ib JOIN incomes i ON i.id = ib.income_id JOIN bill_months bm ON bm.id = ib.bill_month_id
           WHERE i.month = ? AND i.deleted_at IS NULL GROUP BY bm.id ORDER BY bm.priority, bm.id`
        )
        .all(month) as NeedRow[])
  const first = wanted
    .map((n) => {
      const amount = live.find((l) => (n.billMonthId !== null ? l.billMonthId === n.billMonthId : l.categoryId === n.categoryId))?.amount ?? 0
      return { key: n.billMonthId !== null ? `b${n.billMonthId}` : `c${n.categoryId}`, name: n.name, amount, stillNeeded: Math.max(0, n.target - amount) }
    })
    .filter((n) => n.amount > 0 || n.stillNeeded > 0)
  const percents = db
    .prepare(
      active
        ? 'SELECT category_id AS id, percent_bp AS low, percent_bp AS high FROM month_shares WHERE month = ?'
        : 'SELECT s.category_id AS id, min(s.percent_bp) AS low, max(s.percent_bp) AS high FROM income_shares s JOIN incomes i ON i.id = s.income_id WHERE i.month = ? AND i.deleted_at IS NULL GROUP BY 1'
    )
    .all(month) as { id: number; low: number; high: number }[]
  const names = db.prepare('SELECT id, name FROM categories ORDER BY sort_order, id').all() as { id: number; name: string }[]
  return {
    month,
    total: total(ctx, month),
    first,
    categories: names.flatMap(({ id, name }) => {
      const amount = live.find((l) => l.categoryId === id)?.amount
      if (amount === undefined || first.some((f) => f.key === `c${id}`)) return []
      const percent = percents.find((p) => p.id === id)
      return [{ key: `c${id}`, name, amount, percentBp: percent && percent.low === percent.high ? percent.high : null }]
    }),
    shortfall: sum(first.map((f) => f.stillNeeded))
  }
}
