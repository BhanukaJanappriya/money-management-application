import { addMonths, monthRange, type Month } from '../../core/dates'
import { currencyOf, plainMoney, RATE_DECIMALS, type Cents } from '../../core/money'
import { toCsv } from '../../core/csv'
import type { Reports, WrapUp } from '../../shared/api'
import { categoryViews, currentMonth, getSetting, getSettings, LIVE_ALLOCATIONS, loadLedger, type Context } from './context'

const totals = (ctx: Context, sql: string): Map<Month, Cents> => new Map(ctx.db.prepare(sql).raw().all() as [Month, Cents][])
const incomeByMonth = (ctx: Context): Map<Month, Cents> => totals(ctx, 'SELECT month, sum(amount) FROM incomes WHERE deleted_at IS NULL GROUP BY 1')
const spentByMonth = (ctx: Context): Map<Month, Cents> => totals(ctx, 'SELECT substr(date, 1, 7), sum(amount) FROM expenses WHERE deleted_at IS NULL GROUP BY 1')

export const spentIn = (ctx: Context, month: Month): Cents => spentByMonth(ctx).get(month) ?? 0

/** Savings and investments, including money inside goals, at the end of each month. */
function savingsByMonth(ctx: Context, months: Month[]): Map<Month, Cents> {
  const ledger = loadLedger(ctx, months[0], months.at(-1))
  const ids = ctx.db.prepare("SELECT id FROM categories WHERE kind IN ('savings', 'investment')").pluck().all() as number[]
  const inGoals = ctx.db.prepare(
    'SELECT coalesce(sum(c.amount), 0) FROM goal_contributions c JOIN goals g ON g.id = c.goal_id WHERE c.deleted_at IS NULL AND g.deleted_at IS NULL AND substr(c.date, 1, 7) <= ?'
  ).pluck()
  return new Map(months.map((m) => [m, ids.reduce((total, id) => total + ledger.get(m)!.get(id)!.closing, 0) + (inGoals.get(m) as Cents)]))
}

export function getReports(ctx: Context, month: Month, count: number): Reports {
  const income = incomeByMonth(ctx)
  const spent = spentByMonth(ctx)
  const months = monthRange(addMonths(month, 1 - count), month)
  const savings = savingsByMonth(ctx, months)
  const breakdown = ctx.db
    .prepare(
      `SELECT c.id AS categoryId, c.name,
         coalesce((SELECT sum(a.amount) FROM (${LIVE_ALLOCATIONS}) a WHERE a.category_id = c.id AND a.month = @month), 0)
         + coalesce((SELECT sum(bm.amount) FROM bill_months bm WHERE bm.category_id = c.id AND bm.month = @month AND bm.status <> 'skipped'), 0) AS planned,
         coalesce((SELECT sum(e.amount) FROM expenses e WHERE e.category_id = c.id AND substr(e.date, 1, 7) = @month AND e.deleted_at IS NULL), 0) AS actual
       FROM categories c ORDER BY c.sort_order, c.id`
    )
    .all({ month }) as Reports['breakdown']
  return {
    months: months.map((m) => ({ month: m, income: income.get(m) ?? 0, spent: spent.get(m) ?? 0, savings: savings.get(m) ?? 0 })),
    breakdown: breakdown.filter((b) => b.planned > 0 || b.actual > 0)
  }
}

export function getWrapUp(ctx: Context, month: Month): WrapUp | null {
  const { months, breakdown } = getReports(ctx, month, 2)
  const now = months[1]!
  if (now.income === 0 && now.spent === 0) return null
  const spending = categoryViews(ctx, month).filter((c) => c.kind === 'normal')
  const biggest = breakdown.filter((b) => b.actual > 0).sort((a, b) => b.actual - a.actual)[0]
  return {
    month,
    income: now.income,
    spent: now.spent,
    kept: now.income - now.spent,
    savingsGrowth: now.savings - months[0]!.savings,
    biggest: biggest ? { name: biggest.name, amount: biggest.actual } : null,
    wins: spending.filter((c) => c.balance > 0 && c.allocated > 0).sort((a, b) => b.balance - a.balance).slice(0, 3).map((c) => ({ name: c.name, left: c.balance })),
    over: spending.filter((c) => c.balance < 0).sort((a, b) => a.balance - b.balance).map((c) => ({ name: c.name, by: -c.balance }))
  }
}

/** Last month's summary, until the user closes it. */
export function pendingWrapUp(ctx: Context): WrapUp | null {
  const month = addMonths(currentMonth(ctx), -1)
  return getSetting(ctx, 'wrapUpSeen') === month ? null : getWrapUp(ctx, month)
}

export function exportCsv(ctx: Context, kind: 'expenses' | 'income' | 'summary'): string {
  const { decimals, code } = currencyOf(getSettings(ctx).currency)
  if (kind === 'expenses') {
    const rows = ctx.db
      .prepare(
        `SELECT e.date, c.name, e.amount, e.note, CASE WHEN e.bill_month_id IS NULL THEN 'No' ELSE 'Yes' END
         FROM expenses e JOIN categories c ON c.id = e.category_id WHERE e.deleted_at IS NULL ORDER BY e.date, e.id`
      )
      .raw()
      .all() as [string, string, Cents, string, string][]
    return toCsv(['Date', 'Category', `Amount (${code})`, 'Note', 'Fixed bill'], rows.map(([date, category, amount, note, bill]) => [date, category, plainMoney(amount, decimals), note, bill]))
  }
  if (kind === 'income') {
    const rows = ctx.db
      .prepare(
        `SELECT i.date, i.month, s.name, i.amount, i.original_currency, i.original_amount, i.rate_micros, i.note
         FROM incomes i JOIN income_sources s ON s.id = i.source_id WHERE i.deleted_at IS NULL ORDER BY i.date, i.id`
      )
      .raw()
      .all() as [string, string, string, Cents, string | null, Cents | null, number | null, string][]
    return toCsv(
      ['Date', 'For month', 'Source', `Amount (${code})`, 'Received in', 'Received amount', 'Rate', 'Note'],
      rows.map(([date, month, source, amount, currency, original, rate, note]) => [
        date, month, source, plainMoney(amount, decimals), currency ?? '',
        currency === null ? '' : plainMoney(original!, currencyOf(currency).decimals), rate === null ? '' : plainMoney(rate, RATE_DECIMALS), note
      ])
    )
  }
  const income = incomeByMonth(ctx)
  const spent = spentByMonth(ctx)
  const known = [...income.keys(), ...spent.keys(), currentMonth(ctx)].sort()
  const months = monthRange(known[0]!, known.at(-1)!)
  const savings = savingsByMonth(ctx, months)
  return toCsv(
    ['Month', `Income (${code})`, `Spent (${code})`, `Left (${code})`, `Savings and investments (${code})`],
    months.map((m) => {
      const [i, s] = [income.get(m) ?? 0, spent.get(m) ?? 0]
      return [m, plainMoney(i, decimals), plainMoney(s, decimals), plainMoney(i - s, decimals), plainMoney(savings.get(m) ?? 0, decimals)]
    })
  )
}
