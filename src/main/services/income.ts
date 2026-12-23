import { FULL_PERCENT, percentTotal, replayMonth, type Allocation, type IncomeWithRules, type Share } from '../../core/allocation'
import { addMonths, monthOf, type Month } from '../../core/dates'
import { sum, type Cents } from '../../core/money'
import type { Breakdown, Guarded, IncomeView, Input } from '../../shared/api'
import { UserError } from '../errors'
import { catchUp, ensureBillMonths } from './bills'
import { activeCategories, guarded, LIVE_TRANSFERS, savingsCategory, setDeleted, transaction, type Context } from './context'

const COLUMNS = 'id, amount, date, month, note'

function requireIncome(ctx: Context, id: number, includeDeleted = false): IncomeView {
  const row = ctx.db.prepare(`SELECT ${COLUMNS} FROM incomes WHERE id = ? ${includeDeleted ? '' : 'AND deleted_at IS NULL'}`).get(id) as IncomeView | undefined
  if (!row) throw new UserError('That income no longer exists.')
  return row
}

export function listIncomes(ctx: Context, month: Month): IncomeView[] {
  return ctx.db.prepare(`SELECT ${COLUMNS} FROM incomes WHERE month = ? AND deleted_at IS NULL ORDER BY date DESC, id DESC`).all(month) as IncomeView[]
}

/** Works out the month from the rules saved on each income, in the order they were added. */
function replay(ctx: Context, month: Month): Allocation[] {
  const incomes = ctx.db.prepare('SELECT id, amount FROM incomes WHERE month = ? AND deleted_at IS NULL ORDER BY id').all(month) as { id: number; amount: Cents }[]
  const shares = ctx.db.prepare('SELECT category_id AS categoryId, percent_bp AS percentBp FROM income_shares WHERE income_id = ? ORDER BY rowid')
  const bills = ctx.db.prepare(
    'SELECT ib.bill_month_id AS billMonthId, ib.target, bm.priority FROM income_bills ib JOIN bill_months bm ON bm.id = ib.bill_month_id WHERE ib.income_id = ?'
  )
  return replayMonth(
    incomes.map((i) => ({ incomeId: i.id, amount: i.amount, shares: shares.all(i.id) as Share[], bills: bills.all(i.id) as IncomeWithRules['bills'] })),
    savingsCategory(ctx).id
  )
}

function rewriteAllocations(ctx: Context, month: Month): void {
  ctx.db.prepare('DELETE FROM allocations WHERE income_id IN (SELECT id FROM incomes WHERE month = ?)').run(month)
  const add = ctx.db.prepare('INSERT INTO allocations (income_id, category_id, bill_month_id, amount, percent_bp) VALUES (?, ?, ?, ?, ?)')
  for (const result of replay(ctx, month)) {
    for (const bill of result.bills) add.run(result.incomeId, null, bill.billMonthId, bill.amount, null)
    for (const part of result.categories) add.run(result.incomeId, part.categoryId, null, part.amount, part.percentBp)
  }
}

export function addIncome(ctx: Context, input: Input<'income.add'>): Breakdown {
  const natural = monthOf(input.date)
  if (input.date > ctx.today) throw new UserError('The date cannot be in the future.')
  if (input.month !== natural && input.month !== addMonths(natural, 1)) throw new UserError('Choose this month or the next one.')
  return transaction(ctx, () => {
    const shares = activeCategories(ctx).filter((c) => c.kind !== 'bills')
    if (percentTotal(shares.map((c) => ({ percentBp: c.percent_bp }))) !== FULL_PERCENT) throw new UserError('Your percentages must total exactly 100. Please fix them in Budget first.')
    ensureBillMonths(ctx, input.month)
    const id = Number(ctx.db.prepare('INSERT INTO incomes (amount, date, month, note) VALUES (?, ?, ?, ?)').run(input.amount, input.date, input.month, input.note).lastInsertRowid)
    const addShare = ctx.db.prepare('INSERT INTO income_shares VALUES (?, ?, ?)')
    for (const c of shares) addShare.run(id, c.id, c.percent_bp)
    // Money already moved to a bill by hand lowers what incomes need to give it.
    ctx.db
      .prepare(
        `INSERT INTO income_bills
         SELECT ?, bm.id, max(0, bm.amount - coalesce((SELECT sum(t.amount) FROM (${LIVE_TRANSFERS}) t WHERE t.to_bill_month_id = bm.id), 0))
         FROM bill_months bm WHERE bm.month = ? AND bm.status <> 'skipped'`
      )
      .run(id, input.month)
    rewriteAllocations(ctx, input.month)
    catchUp(ctx)
    return getBreakdown(ctx, id)
  })
}

export function getBreakdown(ctx: Context, id: number): Breakdown {
  const income = requireIncome(ctx, id)
  const all = replay(ctx, income.month)
  const position = all.findIndex((a) => a.incomeId === id)
  const mine = all[position]!
  const funded = new Map<number, Cents>()
  for (const a of all.slice(0, position + 1)) for (const b of a.bills) funded.set(b.billMonthId, (funded.get(b.billMonthId) ?? 0) + b.amount)
  const targets = ctx.db
    .prepare('SELECT bm.id, bm.name, ib.target FROM income_bills ib JOIN bill_months bm ON bm.id = ib.bill_month_id WHERE ib.income_id = ? ORDER BY bm.priority, bm.id')
    .all(id) as { id: number; name: string; target: Cents }[]
  const names = new Map(ctx.db.prepare('SELECT id, name FROM categories').raw().all() as [number, string][])
  return {
    income,
    bills: targets
      .map((t) => ({ name: t.name, target: t.target, amount: mine.bills.find((b) => b.billMonthId === t.id)?.amount ?? 0, stillNeeded: Math.max(0, t.target - (funded.get(t.id) ?? 0)) }))
      .filter((b) => b.amount > 0 || b.stillNeeded > 0),
    categories: mine.categories.map((c) => ({ name: names.get(c.categoryId) ?? '', amount: c.amount, percentBp: c.percentBp })),
    shortfall: mine.shortfall
  }
}

export function updateIncome(ctx: Context, input: Input<'income.update'>): Guarded<Breakdown> {
  const income = requireIncome(ctx, input.id)
  if (input.date > ctx.today) throw new UserError('The date cannot be in the future.')
  return guarded(ctx, income.month, input.confirm, () => {
    ctx.db.prepare('UPDATE incomes SET amount = ?, date = ?, note = ? WHERE id = ?').run(input.amount, input.date, input.note, input.id)
    rewriteAllocations(ctx, income.month)
    return getBreakdown(ctx, input.id)
  })
}

export function removeIncome(ctx: Context, { id, confirm }: Input<'income.remove'>): Guarded<null> {
  const income = requireIncome(ctx, id)
  return guarded(ctx, income.month, confirm, () => {
    setDeleted(ctx, 'incomes', id, true)
    rewriteAllocations(ctx, income.month)
    return null
  })
}

export function restoreIncome(ctx: Context, id: number): void {
  transaction(ctx, () => {
    const income = requireIncome(ctx, id, true)
    setDeleted(ctx, 'incomes', id, false)
    rewriteAllocations(ctx, income.month)
  })
}

export const incomeTotal = (ctx: Context, month: Month): Cents => sum(listIncomes(ctx, month).map((i) => i.amount))
