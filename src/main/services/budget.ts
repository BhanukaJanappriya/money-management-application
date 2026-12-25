import { FULL_PERCENT, percentTotal } from '../../core/allocation'
import { daysLeft, monthOf } from '../../core/dates'
import { safeToSpend } from '../../core/ledger'
import type { BudgetSaved, Dashboard, Guarded, Input, MonthSplit } from '../../shared/api'
import { UserError } from '../errors'
import { billsForMonth, catchUp, saveBill, uncoveredBills } from './bills'
import { activeCategories, allCategories, categoryViews, currentMonth, guarded, requireBalance, requireCategory, setDeleted, setSetting, transaction, type Context } from './context'
import { addIncome, incomeTotal, setUpSources } from './income'
import { applyRules, futurePlans, monthSplit, readRules, recalculate, savePlan } from './plan'
import { pendingWrapUp, spentIn } from './reports'

type CategoryInput = Input<'budget.save'>['categories'][number]

function checkCategories(categories: readonly Omit<CategoryInput, 'id'>[]): void {
  if (categories.filter((c) => c.kind === 'savings').length !== 1) throw new UserError('Your budget needs one Savings category.')
  if (categories.some((c) => c.kind === 'bills' && c.percentBp !== 0)) throw new UserError('Bill groups do not take a percentage.')
  if (categories.some((c) => c.fixedAmount != null && (c.kind !== 'investment' || c.percentBp !== 0))) throw new UserError('Only investments can be a fixed amount, instead of a percentage.')
  if (categories.some((c) => c.isAuto && (c.kind === 'bills' || c.kind === 'investment'))) throw new UserError('Only spending categories and Savings can be automatic.')
  if (percentTotal(categories) !== FULL_PERCENT) throw new UserError('Your percentages must total exactly 100.')
  const names = categories.map((c) => c.name.trim().toLowerCase())
  if (new Set(names).size !== names.length) throw new UserError('Two categories have the same name. Please rename one.')
}

function insertCategory(ctx: Context, c: Omit<CategoryInput, 'id'>, order: number): number {
  return Number(
    ctx.db
      .prepare('INSERT INTO categories (name, kind, percent_bp, is_daily, is_auto, fixed_amount, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(c.name, c.kind, c.percentBp, c.isDaily && c.kind === 'normal' ? 1 : 0, c.isAuto ? 1 : 0, c.fixedAmount ?? null, order).lastInsertRowid
  )
}

export function createBudget(ctx: Context, input: Input<'setup.create'>): MonthSplit | null {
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
  const sourceIds = setUpSources(ctx, input.sources)
  const month = monthOf(ctx.today)
  let received = false
  input.sources.forEach(({ amount, rate }, i) => {
    if (amount === null) return
    addIncome(ctx, { sourceId: sourceIds[i]!, amount, rate, date: ctx.today, month, note: '', confirm: true })
    received = true
  })
  catchUp(ctx)
  return received ? monthSplit(ctx, month) : null
}

/**
 * Saves the budget. It starts next month, unless this month has no income yet or the user asks for it now.
 * Finished months never change.
 */
export function saveBudget(ctx: Context, { categories, thisMonth, confirm, monthRules }: Input<'budget.save'>): Guarded<BudgetSaved> {
  checkCategories(categories)
  const month = currentMonth(ctx)
  return guarded(ctx, month, confirm, () => {
    // This month keeps the rules from before the change, even if its income is edited later.
    savePlan(ctx, month)
    const previous = readRules(ctx, month)
    const before = monthSplit(ctx, month)
    const existing = activeCategories(ctx)
    // Undo may bring back a category that was removed this month.
    const known = allCategories(ctx).filter((c) => c.archived_month === null || c.archived_month === month)
    const update = ctx.db.prepare('UPDATE categories SET name = ?, percent_bp = ?, is_daily = ?, is_auto = ?, fixed_amount = ?, sort_order = ?, archived_month = NULL WHERE id = ?')
    categories.forEach((c, order) => {
      if (c.id === undefined) {
        insertCategory(ctx, c, order)
        return
      }
      const old = known.find((e) => e.id === c.id)
      if (!old || old.kind !== c.kind) throw new UserError('A category changed in the meantime. Please open Budget again.')
      update.run(c.name, c.percentBp, c.isDaily && c.kind === 'normal' ? 1 : 0, c.isAuto ? 1 : 0, c.fixedAmount ?? null, order, c.id)
    })
    for (const old of existing.filter((e) => !categories.some((c) => c.id === e.id))) {
      const bill = ctx.db.prepare('SELECT name FROM fixed_bills WHERE category_id = ? AND deleted_at IS NULL').pluck().get(old.id) as string | undefined
      if (bill) throw new UserError(`${old.name} is used by the bill "${bill}". Change that bill first.`)
      ctx.db.prepare('UPDATE categories SET archived_month = ?, percent_bp = 0 WHERE id = ?').run(month, old.id)
    }
    for (const later of futurePlans(ctx)) {
      applyRules(ctx, later)
      recalculate(ctx, later)
    }
    const now = thisMonth || incomeTotal(ctx, month) === 0
    if (now) {
      applyRules(ctx, month, monthRules)
      if (monthRules?.active !== false) recalculate(ctx, month)
    }
    return { change: now && before.total > 0 ? { before, after: monthSplit(ctx, month) } : null, previous }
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
