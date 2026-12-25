import { FULL_PERCENT, percentTotal } from '../../core/allocation'
import { addMonths, monthOf, type Month } from '../../core/dates'
import { convertMoney, currencyOf, MAX_AMOUNT, sum, type Cents } from '../../core/money'
import type { Guarded, IncomeChange, IncomeView, Input, Outputs, SourceView } from '../../shared/api'
import { UserError } from '../errors'
import { catchUp } from './bills'
import { activeCategories, getSettings, guarded, setDeleted, transaction, type Context } from './context'
import { copyOldRules, isOldMonth, monthSplit, recalculate } from './plan'

/* ---------- Where money comes from ---------- */

interface SourceRow {
  id: number
  name: string
  currency: string | null
  deleted_at: string | null
}

const allSources = (ctx: Context): SourceRow[] => ctx.db.prepare('SELECT * FROM income_sources ORDER BY id').all() as SourceRow[]

/** A source in the budget's own currency needs no exchange rate. */
const foreign = (ctx: Context, source: SourceRow): string | null => (source.currency === getSettings(ctx).currency ? null : source.currency)

export function setUpSources(ctx: Context, sources: Input<'setup.create'>['sources']): number[] {
  if (sources.length === 0) return []
  ctx.db.prepare('DELETE FROM income_sources').run()
  return sources.map((s) => Number(ctx.db.prepare('INSERT INTO income_sources (name, currency) VALUES (?, ?)').run(s.name, s.currency).lastInsertRowid))
}

export function saveSource(ctx: Context, input: Input<'source.save'>): void {
  const same = allSources(ctx).some((s) => s.deleted_at === null && s.id !== input.id && s.name.toLowerCase() === input.name.toLowerCase())
  if (same) throw new UserError('You already have an income source with that name.')
  if (input.id === undefined) ctx.db.prepare('INSERT INTO income_sources (name, currency) VALUES (?, ?)').run(input.name, input.currency)
  else ctx.db.prepare('UPDATE income_sources SET name = ? WHERE id = ?').run(input.name, input.id)
}

/** Income already recorded from it stays. */
export function removeSource(ctx: Context, id: number): void {
  if (allSources(ctx).filter((s) => s.deleted_at === null && s.id !== id).length === 0) throw new UserError('Keep at least one income source.')
  setDeleted(ctx, 'income_sources', id, true)
}
export const restoreSource = (ctx: Context, id: number): void => setDeleted(ctx, 'income_sources', id, false)

/* ---------- Incomes ---------- */

interface IncomeRow {
  id: number
  amount: Cents
  date: string
  month: Month
  note: string
  source_id: number
  original_amount: Cents | null
  original_currency: string | null
  rate_micros: number | null
}

function requireIncome(ctx: Context, id: number, includeDeleted = false): IncomeRow {
  const row = ctx.db.prepare(`SELECT * FROM incomes WHERE id = ? ${includeDeleted ? '' : 'AND deleted_at IS NULL'}`).get(id) as IncomeRow | undefined
  if (!row) throw new UserError('That income no longer exists.')
  return row
}

const viewIncome = (r: IncomeRow): IncomeView => ({
  id: r.id,
  amount: r.amount,
  date: r.date,
  month: r.month,
  note: r.note,
  sourceId: r.source_id,
  original: r.original_currency === null ? null : { currency: r.original_currency, amount: r.original_amount!, rate: r.rate_micros! }
})

export function getIncomeMonth(ctx: Context, month: Month): Outputs['income.month'] {
  const incomes = (ctx.db.prepare('SELECT * FROM incomes WHERE month = ? AND deleted_at IS NULL ORDER BY date DESC, id DESC').all(month) as IncomeRow[]).map(viewIncome)
  const lastRate = ctx.db.prepare('SELECT rate_micros FROM incomes WHERE original_currency = ? AND deleted_at IS NULL ORDER BY id DESC LIMIT 1').pluck()
  const sources = allSources(ctx).map((s): SourceView => {
    const mine = incomes.filter((i) => i.sourceId === s.id)
    const currency = foreign(ctx, s)
    return { id: s.id, name: s.name, currency, lastRate: currency === null ? null : ((lastRate.get(currency) as number | undefined) ?? null), active: s.deleted_at === null, total: sum(mine.map((i) => i.amount)), incomes: mine }
  })
  return { total: sum(incomes.map((i) => i.amount)), sources: sources.filter((s) => s.active || s.incomes.length > 0) }
}

export const incomeTotal = (ctx: Context, month: Month): Cents =>
  ctx.db.prepare('SELECT coalesce(sum(amount), 0) FROM incomes WHERE month = ? AND deleted_at IS NULL').pluck().get(month) as Cents

/** Works out the amount in the budget's currency and what to remember about the original. */
function received(ctx: Context, input: { sourceId: number; amount: Cents; rate: number | null }, keeps?: number): Pick<IncomeRow, 'amount' | 'original_amount' | 'original_currency' | 'rate_micros'> {
  const source = allSources(ctx).find((s) => s.id === input.sourceId && (s.deleted_at === null || s.id === keeps))
  if (!source) throw new UserError('That income source no longer exists. Please choose another one.')
  const currency = foreign(ctx, source)
  if (currency === null) return { amount: input.amount, original_amount: null, original_currency: null, rate_micros: null }
  if (input.rate === null) throw new UserError('Enter the exchange rate.')
  const amount = convertMoney(input.amount, currencyOf(currency), input.rate, currencyOf(getSettings(ctx).currency))
  if (amount < 1) throw new UserError('That is worth less than one cent. Please check the amount and the rate.')
  if (amount > MAX_AMOUNT) throw new UserError('That amount is too large. Please check the exchange rate.')
  return { amount, original_amount: input.amount, original_currency: currency, rate_micros: input.rate }
}

/** Runs a change, splits the month again and reports what moved. */
function change(ctx: Context, month: Month, confirm: boolean, checkBills: boolean, work: () => number): Guarded<IncomeChange> {
  return guarded(
    ctx,
    month,
    confirm,
    () => {
      const before = monthSplit(ctx, month)
      const id = work()
      recalculate(ctx, month)
      catchUp(ctx)
      return { id, before, after: monthSplit(ctx, month) }
    },
    checkBills
  )
}

export function addIncome(ctx: Context, input: Input<'income.add'>): Guarded<IncomeChange> {
  const natural = monthOf(input.date)
  if (input.date > ctx.today) throw new UserError('The date cannot be in the future.')
  if (input.month !== natural && input.month !== addMonths(natural, 1)) throw new UserError('Choose this month or the next one.')
  if (percentTotal(activeCategories(ctx).map((c) => ({ percentBp: c.percent_bp }))) !== FULL_PERCENT) throw new UserError('Your percentages must total exactly 100. Please fix them in Budget first.')
  const money = received(ctx, input)
  // More money never makes a bill worse off, so only categories are checked.
  return change(ctx, input.month, input.confirm, false, () => {
    const old = isOldMonth(ctx, input.month)
    const id = Number(
      ctx.db
        .prepare('INSERT INTO incomes (amount, date, month, note, source_id, original_amount, original_currency, rate_micros) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .run(money.amount, input.date, input.month, input.note, input.sourceId, money.original_amount, money.original_currency, money.rate_micros).lastInsertRowid
    )
    if (old) copyOldRules(ctx, id, input.month)
    return id
  })
}

export function updateIncome(ctx: Context, input: Input<'income.update'>): Guarded<IncomeChange> {
  const income = requireIncome(ctx, input.id)
  if (input.date > ctx.today) throw new UserError('The date cannot be in the future.')
  const money = received(ctx, input, income.source_id)
  return change(ctx, income.month, input.confirm, true, () => {
    ctx.db
      .prepare('UPDATE incomes SET amount = ?, date = ?, note = ?, source_id = ?, original_amount = ?, original_currency = ?, rate_micros = ? WHERE id = ?')
      .run(money.amount, input.date, input.note, input.sourceId, money.original_amount, money.original_currency, money.rate_micros, input.id)
    return input.id
  })
}

export function removeIncome(ctx: Context, { id, confirm }: Input<'income.remove'>): Guarded<IncomeChange> {
  return change(ctx, requireIncome(ctx, id).month, confirm, true, () => {
    setDeleted(ctx, 'incomes', id, true)
    return id
  })
}

export function restoreIncome(ctx: Context, id: number): void {
  transaction(ctx, () => {
    const income = requireIncome(ctx, id, true)
    setDeleted(ctx, 'incomes', id, false)
    recalculate(ctx, income.month)
  })
}
