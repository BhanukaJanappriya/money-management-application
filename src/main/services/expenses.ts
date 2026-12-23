import { monthOf } from '../../core/dates'
import type { Cents } from '../../core/money'
import type { ExpenseResult, ExpenseView, Input, Outputs } from '../../shared/api'
import { UserError } from '../errors'
import { setBillStatus } from './bills'
import { categoryViews, currentMonth, getSetting, leftBeforeSweep, loadLedger, requireCategory, setDeleted, setSetting, sourcesNow, transaction, type Context } from './context'

class Undo extends Error {
  constructor(readonly result: ExpenseResult) {
    super('undo')
  }
}

function save(ctx: Context, input: Input<'expense.add'>, id: number | null): ExpenseResult {
  if (input.date > ctx.today) throw new UserError('The date cannot be in the future.')
  const month = monthOf(input.date)
  /** The lowest the category gets, in the month of the expense or now. */
  const lowest = (categoryId: number): Cents => {
    const ledger = loadLedger(ctx, month, month)
    return Math.min(...[month, currentMonth(ctx)].map((m) => leftBeforeSweep(ledger.get(m)!.get(categoryId)!)))
  }
  try {
    return transaction(ctx, () => {
      const category = requireCategory(ctx, input.categoryId)
      const before = lowest(category.id)
      let expenseId: number
      if (id === null) {
        expenseId = Number(ctx.db.prepare('INSERT INTO expenses (amount, category_id, date, note) VALUES (?, ?, ?, ?)').run(input.amount, input.categoryId, input.date, input.note).lastInsertRowid)
      } else {
        const { changes } = ctx.db
          .prepare('UPDATE expenses SET amount = ?, category_id = ?, date = ?, note = ? WHERE id = ? AND bill_month_id IS NULL AND deleted_at IS NULL')
          .run(input.amount, input.categoryId, input.date, input.note, id)
        if (changes === 0) throw new UserError('That expense can no longer be changed here.')
        expenseId = id
      }
      const after = lowest(category.id)
      let overBy = after < 0 && after < before ? -after : 0
      if (overBy > 0 && input.whenOver === undefined) {
        // Report balances as they are without this expense, then undo it.
        const sources = sourcesNow(ctx).filter((s) => s.id !== category.id)
        throw new Undo({ saved: false, categoryName: category.name, shortBy: overBy, sources })
      }
      if (overBy > 0 && typeof input.whenOver === 'object') {
        const from = requireCategory(ctx, input.whenOver.fromCategoryId)
        const amount = Math.min(overBy, categoryViews(ctx, currentMonth(ctx)).find((c) => c.id === from.id)!.balance)
        if (from.id === category.id || amount <= 0) throw new UserError(`${from.name} has no money left to move.`)
        // Dated like the expense, so the category is not left short in that month.
        ctx.db
          .prepare("INSERT INTO transfers (from_category_id, to_category_id, amount, date, reason, expense_id) VALUES (?, ?, ?, ?, 'cover', ?)")
          .run(from.id, category.id, amount, input.date, expenseId)
        overBy -= amount
      }
      setSetting(ctx, 'lastCategoryId', String(input.categoryId))
      return { saved: true, id: expenseId, overBy }
    })
  } catch (error) {
    if (error instanceof Undo) return error.result
    throw error
  }
}

export const addExpense = (ctx: Context, input: Input<'expense.add'>): ExpenseResult => save(ctx, input, null)
export const updateExpense = (ctx: Context, { id, ...input }: Input<'expense.update'>): ExpenseResult => save(ctx, input, id)

function toggle(ctx: Context, id: number, deleted: boolean): void {
  const billMonthId = ctx.db.prepare('SELECT bill_month_id FROM expenses WHERE id = ?').pluck().get(id) as number | null | undefined
  // A bill's expense and the bill itself always agree.
  if (billMonthId) setBillStatus(ctx, { id: billMonthId, status: deleted ? 'unpaid' : 'paid' })
  else setDeleted(ctx, 'expenses', id, deleted)
}
export const removeExpense = (ctx: Context, id: number): void => toggle(ctx, id, true)
export const restoreExpense = (ctx: Context, id: number): void => toggle(ctx, id, false)

export function listExpenses(ctx: Context, filter: Input<'expense.list'>): Outputs['expense.list'] {
  const like = `%${filter.text.trim().replace(/[\\%_]/g, '\\$&')}%`
  const where = `FROM expenses e JOIN categories c ON c.id = e.category_id
    WHERE e.deleted_at IS NULL AND (e.note LIKE @like ESCAPE '\\' OR c.name LIKE @like ESCAPE '\\')
      AND (@categoryId IS NULL OR e.category_id = @categoryId)
      AND (@from IS NULL OR e.date >= @from) AND (@to IS NULL OR e.date <= @to)`
  const values = { like, categoryId: filter.categoryId, from: filter.from, to: filter.to }
  const rows = ctx.db
    .prepare(`SELECT e.id, e.amount, e.category_id AS categoryId, c.name AS categoryName, e.date, e.note, e.bill_month_id AS billMonthId ${where} ORDER BY e.date DESC, e.id DESC LIMIT 1000`)
    .all(values) as ExpenseView[]
  const totals = ctx.db.prepare(`SELECT count(*) AS count, coalesce(sum(e.amount), 0) AS total ${where}`).get(values) as { count: number; total: Cents }
  return { rows, ...totals }
}

export function expenseForm(ctx: Context): Outputs['expense.form'] {
  const last = getSetting(ctx, 'lastCategoryId')
  return {
    categories: categoryViews(ctx, currentMonth(ctx)).filter((c) => c.kind !== 'bills').map(({ id, name, balance }) => ({ id, name, balance })),
    lastCategoryId: last === undefined ? null : Number(last),
    notes: ctx.db
      .prepare("SELECT note, category_id AS categoryId FROM expenses WHERE note <> '' AND deleted_at IS NULL AND bill_month_id IS NULL GROUP BY note, category_id ORDER BY count(*) DESC, max(date) DESC LIMIT 200")
      .all() as { note: string; categoryId: number }[]
  }
}
