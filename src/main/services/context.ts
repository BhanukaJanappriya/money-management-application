import { monthOf, type Day, type Month } from '../../core/dates'
import { buildLedger, statusOf, type CarryPolicy, type CategoryKind, type CategoryMonth, type Flow, type Ledger } from '../../core/ledger'
import type { Cents } from '../../core/money'
import type { CategoryView, Impact, Settings } from '../../shared/api'
import type { Database } from '../db/connection'
import { UserError } from '../errors'

/** What every service needs: the open database and today's date. */
export interface Context {
  db: Database
  today: Day
}

export const currentMonth = (ctx: Context): Month => monthOf(ctx.today)

export function transaction<T>(ctx: Context, work: () => T): T {
  return ctx.db.transaction(work).immediate()
}

/* ---------- Settings ---------- */

export function getSetting(ctx: Context, key: string): string | undefined {
  return ctx.db.prepare('SELECT value FROM settings WHERE key = ?').pluck().get(key) as string | undefined
}

export function setSetting(ctx: Context, key: string, value: string): void {
  ctx.db.prepare('INSERT INTO settings VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value)
}

export function getSettings(ctx: Context): Settings {
  return {
    currency: getSetting(ctx, 'currency') ?? 'LKR',
    carryPolicy: (getSetting(ctx, 'carryPolicy') as CarryPolicy | undefined) ?? 'carry',
    autoLockMinutes: Number(getSetting(ctx, 'autoLockMinutes') ?? 10)
  }
}

export function saveSettings(ctx: Context, settings: Settings): void {
  transaction(ctx, () => {
    for (const [key, value] of Object.entries(settings)) setSetting(ctx, key, String(value))
  })
}

/* ---------- Categories ---------- */

export interface CategoryRow {
  id: number
  name: string
  kind: CategoryKind
  percent_bp: number
  is_daily: number
  is_auto: number
  fixed_amount: Cents | null
  archived_month: Month | null
}

export function allCategories(ctx: Context): CategoryRow[] {
  return ctx.db.prepare('SELECT id, name, kind, percent_bp, is_daily, is_auto, fixed_amount, archived_month FROM categories ORDER BY sort_order, id').all() as CategoryRow[]
}

export const activeCategories = (ctx: Context): CategoryRow[] => allCategories(ctx).filter((c) => c.archived_month === null)

export function savingsCategory(ctx: Context): CategoryRow {
  return ctx.db.prepare("SELECT * FROM categories WHERE kind = 'savings'").get() as CategoryRow
}

export function requireCategory(ctx: Context, id: number): CategoryRow {
  const row = activeCategories(ctx).find((c) => c.id === id)
  if (!row) throw new UserError('That category no longer exists. Please choose another one.')
  return row
}

/* ---------- Balances, always calculated from the rows ---------- */

/** Transfers that still count. One made to cover an expense goes away with that expense. */
export const LIVE_TRANSFERS = `
  SELECT t.* FROM transfers t LEFT JOIN expenses e ON e.id = t.expense_id
  WHERE t.deleted_at IS NULL AND (t.expense_id IS NULL OR e.deleted_at IS NULL)`

/** What was shared out, from both ways of storing it. Months split by version 1 keep their own rows. */
export const LIVE_ALLOCATIONS = `
  SELECT i.month, a.category_id, a.bill_month_id, a.amount FROM allocations a JOIN incomes i ON i.id = a.income_id
  WHERE i.deleted_at IS NULL AND i.month NOT IN (SELECT month FROM month_plans WHERE active = 1)
  UNION ALL
  SELECT month, category_id, bill_month_id, amount FROM month_allocations`

/** Each bill month with the money set aside for it. `need` is zero for a skipped bill. */
export const BILL_FUNDING = `
  SELECT bm.*,
    CASE bm.status WHEN 'skipped' THEN 0 ELSE bm.amount END AS need,
    coalesce((SELECT sum(a.amount) FROM (${LIVE_ALLOCATIONS}) a WHERE a.bill_month_id = bm.id), 0)
    + coalesce((SELECT sum(t.amount) FROM (${LIVE_TRANSFERS}) t WHERE t.to_bill_month_id = bm.id), 0) AS funded
  FROM bill_months bm`

export function loadLedger(ctx: Context, first?: Month, last?: Month): Ledger {
  const { db } = ctx
  const now = currentMonth(ctx)
  const savingsId = savingsCategory(ctx).id
  const flows = db
    .prepare(
      `SELECT category_id AS categoryId, month, 'allocated' AS type, sum(amount) AS amount
         FROM (${LIVE_ALLOCATIONS}) WHERE category_id IS NOT NULL GROUP BY 1, 2
       UNION ALL
       SELECT category_id, substr(date, 1, 7), 'spent', -sum(amount) FROM expenses
         WHERE deleted_at IS NULL AND bill_month_id IS NULL GROUP BY 1, 2
       UNION ALL
       SELECT from_category_id, substr(date, 1, 7), 'moved', -sum(amount) FROM (${LIVE_TRANSFERS}) GROUP BY 1, 2
       UNION ALL
       SELECT to_category_id, substr(date, 1, 7), 'moved', sum(amount) FROM (${LIVE_TRANSFERS}) WHERE to_category_id IS NOT NULL GROUP BY 1, 2
       UNION ALL
       SELECT c.category_id, substr(c.date, 1, 7), 'goal', -sum(c.amount) FROM goal_contributions c JOIN goals g ON g.id = c.goal_id
         WHERE c.deleted_at IS NULL AND g.deleted_at IS NULL GROUP BY 1, 2
       UNION ALL
       SELECT @savingsId, month, 'billLeftover', sum(funded - need) FROM (${BILL_FUNDING}) WHERE funded > need GROUP BY 2`
    )
    .all({ savingsId }) as Flow[]
  const policies = new Map(db.prepare('SELECT month, policy FROM month_closings').raw().all() as [Month, CarryPolicy][])
  const months = [now, first ?? now, last ?? now, ...flows.map((f) => f.month)].sort()
  const categories = allCategories(ctx).map((c) => ({ id: c.id, kind: c.kind, archivedMonth: c.archived_month }))
  return buildLedger(categories, flows, policies, months[0]!, months.at(-1)!, now)
}

/** What is left before any month end move to Savings. */
export const leftBeforeSweep = (row: CategoryMonth): Cents => row.closing - Math.min(0, row.swept)

export function categoryViews(ctx: Context, month: Month, ledger = loadLedger(ctx, month, month)): CategoryView[] {
  const rows = ledger.get(month)!
  return activeCategories(ctx).map((c) => {
    const row = rows.get(c.id)!
    const balance = leftBeforeSweep(row)
    const available = balance + row.spent
    return {
      id: c.id,
      name: c.name,
      kind: c.kind,
      percentBp: c.percent_bp,
      isDaily: c.is_daily === 1,
      isAuto: c.is_auto === 1,
      fixedAmount: c.fixed_amount,
      opening: row.opening,
      allocated: row.allocated,
      moved: row.moved + Math.max(0, row.swept),
      billLeftover: row.billLeftover,
      toGoals: row.toGoals,
      spent: row.spent,
      available,
      balance,
      status: statusOf(available, row.spent)
    }
  })
}

/** Categories that hold money right now, for choosing where to take it from. */
export function sourcesNow(ctx: Context): { id: number; name: string; kind: CategoryKind; balance: Cents }[] {
  return categoryViews(ctx, currentMonth(ctx))
    .filter((c) => c.balance > 0)
    .map(({ id, name, kind, balance }) => ({ id, name, kind, balance }))
}

export function requireBalance(ctx: Context, categoryId: number, amount: Cents): void {
  const category = requireCategory(ctx, categoryId)
  const balance = categoryViews(ctx, currentMonth(ctx)).find((c) => c.id === categoryId)!.balance
  if (balance < amount) throw new UserError(`${category.name} does not have that much left. Choose a smaller amount or another category.`)
}

/* ---------- Changes that may leave a category short ---------- */

class NeedsConfirmation extends Error {
  constructor(readonly impact: Impact) {
    super('needs confirmation')
  }
}

/** Runs a change. If it would newly overspend something and is not confirmed, undoes it and reports why. */
export function guarded<T>(ctx: Context, month: Month, confirm: boolean, work: () => T, checkBills = true): { done: true; result: T } | { done: false; impact: Impact } {
  const measure = (): { balances: Map<number, Cents>; bills: Map<number, { name: string; uncovered: Cents }> } => {
    const ledger = loadLedger(ctx, month, month)
    const horizon = [...ledger.keys()].at(-1)!
    const balances = new Map<number, Cents>()
    for (const c of activeCategories(ctx)) {
      const at = (m: Month): Cents => leftBeforeSweep(ledger.get(m)!.get(c.id)!)
      balances.set(c.id, Math.min(at(month), at(horizon)))
    }
    const rows = ctx.db.prepare(`SELECT id, name, need - funded AS uncovered FROM (${BILL_FUNDING}) WHERE need > funded`).all() as { id: number; name: string; uncovered: Cents }[]
    return { balances, bills: new Map(rows.map((r) => [r.id, r])) }
  }
  try {
    return transaction(ctx, () => {
      const before = measure()
      const result = work()
      const after = measure()
      const impact: Impact = {
        overspent: activeCategories(ctx).flatMap((c) => {
          const now = after.balances.get(c.id) ?? 0
          return now < 0 && now < (before.balances.get(c.id) ?? 0) ? [{ name: c.name, balance: now }] : []
        }),
        uncoveredBills: !checkBills ? [] : [...after.bills].flatMap(([id, b]) => (b.uncovered > (before.bills.get(id)?.uncovered ?? 0) ? [{ name: b.name, uncovered: b.uncovered }] : []))
      }
      if (!confirm && impact.overspent.length + impact.uncoveredBills.length > 0) throw new NeedsConfirmation(impact)
      return { done: true as const, result }
    })
  } catch (error) {
    if (error instanceof NeedsConfirmation) return { done: false, impact: error.impact }
    throw error
  }
}

/** Marks a row deleted, or brings it back. */
export function setDeleted(ctx: Context, table: 'incomes' | 'expenses' | 'transfers' | 'goals' | 'goal_contributions' | 'fixed_bills' | 'income_sources', id: number, deleted: boolean): void {
  const { changes } = ctx.db.prepare(`UPDATE ${table} SET deleted_at = ? WHERE id = ?`).run(deleted ? new Date().toISOString() : null, id)
  if (changes === 0) throw new UserError('That entry no longer exists.')
}
