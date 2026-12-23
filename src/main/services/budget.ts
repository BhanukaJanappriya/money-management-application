import { FULL_PERCENT, percentTotal } from '../../core/allocation'
import { daysLeft, monthOf } from '../../core/dates'
import { safeToSpend } from '../../core/ledger'
import type { Breakdown, Dashboard, Input } from '../../shared/api'
import { UserError } from '../errors'
import { billsForMonth, catchUp, saveBill, uncoveredBills } from './bills'
import { activeCategories, categoryViews, currentMonth, requireBalance, requireCategory, setDeleted, setSetting, transaction, type Context } from './context'
import { addIncome, incomeTotal } from './income'
import { pendingWrapUp, spentIn } from './reports'

type CategoryInput = Input<'budget.save'>['categories'][number]

function checkCategories(categories: readonly Omit<CategoryInput, 'id'>[]): void {
  if (categories.filter((c) => c.kind === 'savings').length !== 1) throw new UserError('Your budget needs one Savings category.')
  if (categories.some((c) => c.kind === 'bills' && c.percentBp !== 0)) throw new UserError('Bill groups do not take a percentage.')
  if (percentTotal(categories) !== FULL_PERCENT) throw new UserError('Your percentages must total exactly 100.')
  const names = categories.map((c) => c.name.trim().toLowerCase())
  if (new Set(names).size !== names.length) throw new UserError('Two categories have the same name. Please rename one.')
}

function insertCategory(ctx: Context, c: Omit<CategoryInput, 'id'>, order: number): number {
  return Number(
    ctx.db
      .prepare('INSERT INTO categories (name, kind, percent_bp, is_daily, sort_order) VALUES (?, ?, ?, ?, ?)')
      .run(c.name, c.kind, c.percentBp, c.isDaily && c.kind === 'normal' ? 1 : 0, order).lastInsertRowid
  )
}

export function createBudget(ctx: Context, input: Input<'setup.create'>): Breakdown | null {
  checkCategories(input.categories)
  setSetting(ctx, 'currency', input.currency)
  setSetting(ctx, 'carryPolicy', 'carry')
  setSetting(ctx, 'autoLockMinutes', '10')
  const ids = input.categories.map((c, i) => insertCategory(ctx, c, i))
  for (const { categoryIndex, ...bill } of input.bills) {
    const categoryId = ids[categoryIndex]
    if (categoryId === undefined) throw new UserError(`Choose a category for ${bill.name}.`)
    saveBill(ctx, { ...bill, categoryId })
  }
  const breakdown = input.income === null ? null : addIncome(ctx, { amount: input.income, date: ctx.today, month: monthOf(ctx.today), note: '' })
  catchUp(ctx)
  return breakdown
}

/** Saves the plan for future incomes. Money already split stays where it is. */
export function saveBudget(ctx: Context, { categories }: Input<'budget.save'>): void {
  checkCategories(categories)
  transaction(ctx, () => {
    const existing = activeCategories(ctx)
    const update = ctx.db.prepare('UPDATE categories SET name = ?, percent_bp = ?, is_daily = ?, sort_order = ? WHERE id = ?')
    categories.forEach((c, order) => {
      if (c.id === undefined) {
        insertCategory(ctx, c, order)
        return
      }
      const old = existing.find((e) => e.id === c.id)
      if (!old || old.kind !== c.kind) throw new UserError('A category changed in the meantime. Please open Budget again.')
      update.run(c.name, c.percentBp, c.isDaily && c.kind === 'normal' ? 1 : 0, order, c.id)
    })
    for (const old of existing.filter((e) => !categories.some((c) => c.id === e.id))) {
      const bill = ctx.db.prepare('SELECT name FROM fixed_bills WHERE category_id = ? AND deleted_at IS NULL').pluck().get(old.id) as string | undefined
      if (bill) throw new UserError(`${old.name} is used by the bill "${bill}". Change that bill first.`)
      ctx.db.prepare('UPDATE categories SET archived_month = ?, percent_bp = 0 WHERE id = ?').run(currentMonth(ctx), old.id)
    }
  })
}

export function moveMoney(ctx: Context, input: Input<'transfer.add'>): number {
  if (input.fromCategoryId === input.toCategoryId) throw new UserError('Choose two different categories.')
  return transaction(ctx, () => {
    requireCategory(ctx, input.toCategoryId)
    requireBalance(ctx, input.fromCategoryId, input.amount)
    return Number(
      ctx.db
        .prepare("INSERT INTO transfers (from_category_id, to_category_id, amount, date, reason) VALUES (?, ?, ?, ?, 'manual')")
        .run(input.fromCategoryId, input.toCategoryId, input.amount, ctx.today).lastInsertRowid
    )
  })
}

export const undoMove = (ctx: Context, id: number): void => setDeleted(ctx, 'transfers', id, true)

export function getDashboard(ctx: Context): Dashboard {
  const month = currentMonth(ctx)
  const categories = categoryViews(ctx, month)
  const daily = categories.filter((c) => c.isDaily)
  const income = incomeTotal(ctx, month)
  const spent = spentIn(ctx, month)
  const days = daysLeft(ctx.today)
  return {
    today: ctx.today,
    month,
    daysLeft: days,
    income,
    spent,
    remaining: income - spent,
    safeToSpend: safeToSpend(daily.map((c) => c.balance), days),
    hasDailyCategories: daily.length > 0,
    categories: categories.filter((c) => c.kind !== 'bills'),
    bills: billsForMonth(ctx, month),
    uncovered: uncoveredBills(ctx),
    wrapUp: pendingWrapUp(ctx)
  }
}
