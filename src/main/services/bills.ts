import { addMonths, dueDateIn, monthRange, type Month } from '../../core/dates'
import type { Cents } from '../../core/money'
import type { BillMonthView, BillStatus, BillTemplate, Input, Outputs } from '../../shared/api'
import { UserError } from '../errors'
import { activeCategories, BILL_FUNDING, currentMonth, getSettings, requireBalance, requireCategory, setDeleted, sourcesNow, transaction, type Context } from './context'

interface BillRow {
  id: number
  name: string
  amount: Cents
  category_id: number
  due_day: number
  priority: number
  start_month: Month
}

interface BillMonthRow {
  id: number
  bill_id: number
  month: Month
  name: string
  category_id: number
  amount: Cents
  due_date: string
  status: Exclude<BillStatus, 'waiting'>
  need: Cents
  funded: Cents
}

const activeBills = (ctx: Context): BillRow[] => ctx.db.prepare('SELECT * FROM fixed_bills WHERE deleted_at IS NULL ORDER BY priority, id').all() as BillRow[]

function requireBillMonth(ctx: Context, id: number): BillMonthRow {
  const row = ctx.db.prepare(`SELECT * FROM (${BILL_FUNDING}) WHERE id = ?`).get(id) as BillMonthRow | undefined
  if (!row) throw new UserError('That bill no longer exists.')
  return row
}

function ensureOne(ctx: Context, bill: BillRow, month: Month): void {
  // The unique (bill, month) rule makes a second attempt do nothing.
  ctx.db
    .prepare('INSERT INTO bill_months (bill_id, month, name, category_id, priority, amount, due_date) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (bill_id, month) DO NOTHING')
    .run(bill.id, month, bill.name, bill.category_id, bill.priority, bill.amount, dueDateIn(month, bill.due_day))
}

/** Freezes this month's bills, so later edits to a bill leave the month alone. */
export function ensureBillMonths(ctx: Context, month: Month): void {
  for (const bill of activeBills(ctx)) if (bill.start_month <= month) ensureOne(ctx, bill, month)
}

function logPaid(ctx: Context, row: BillMonthRow): void {
  ctx.db.prepare("UPDATE bill_months SET status = 'paid' WHERE id = ?").run(row.id)
  ctx.db
    .prepare(
      `INSERT INTO expenses (amount, category_id, date, note, bill_month_id) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (bill_month_id) DO UPDATE SET deleted_at = NULL, amount = excluded.amount`
    )
    .run(row.amount, row.category_id, row.due_date, row.name, row.id)
}

/**
 * Logs every bill that has come due, including ones missed while the app was closed,
 * and records how finished months treat unspent money. Safe to run any number of times.
 */
export function catchUp(ctx: Context): boolean {
  return transaction(ctx, () => {
    const now = currentMonth(ctx)
    for (const bill of activeBills(ctx)) {
      for (const month of monthRange(bill.start_month, now)) if (dueDateIn(month, bill.due_day) <= ctx.today) ensureOne(ctx, bill, month)
    }
    const due = ctx.db
      .prepare("SELECT bm.* FROM bill_months bm JOIN fixed_bills b ON b.id = bm.bill_id WHERE bm.status = 'reserved' AND bm.due_date <= ? AND b.deleted_at IS NULL")
      .all(ctx.today) as BillMonthRow[]
    for (const row of due) logPaid(ctx, row)

    const first = ctx.db
      .prepare('SELECT min(m) FROM (SELECT min(month) AS m FROM incomes UNION ALL SELECT min(substr(date, 1, 7)) FROM expenses UNION ALL SELECT min(month) FROM bill_months)')
      .pluck()
      .get() as Month | null
    const { carryPolicy } = getSettings(ctx)
    const close = ctx.db.prepare('INSERT INTO month_closings VALUES (?, ?) ON CONFLICT DO NOTHING')
    let closed = 0
    if (first) for (const month of monthRange(first, addMonths(now, -1))) closed += close.run(month, carryPolicy).changes
    return due.length + closed > 0
  })
}

function viewRow(row: BillMonthRow, names: Map<number, string>): BillMonthView {
  return {
    id: row.id,
    billId: row.bill_id,
    name: row.name,
    month: row.month,
    amount: row.amount,
    dueDate: row.due_date,
    status: row.status,
    funded: row.funded,
    uncovered: Math.max(0, row.need - row.funded),
    categoryName: names.get(row.category_id) ?? ''
  }
}

const categoryNames = (ctx: Context): Map<number, string> => new Map(ctx.db.prepare('SELECT id, name FROM categories').raw().all() as [number, string][])

export function billsForMonth(ctx: Context, month: Month): BillMonthView[] {
  const names = categoryNames(ctx)
  const rows = (ctx.db.prepare(`SELECT * FROM (${BILL_FUNDING}) WHERE month = ?`).all(month) as BillMonthRow[]).map((r) => viewRow(r, names))
  const active = activeBills(ctx)
  const waiting = active
    .filter((b) => b.start_month <= month && !rows.some((r) => r.billId === b.id))
    .map((b): BillMonthView => ({
      id: null, billId: b.id, name: b.name, month, amount: b.amount, dueDate: dueDateIn(month, b.due_day),
      status: 'waiting', funded: 0, uncovered: b.amount, categoryName: names.get(b.category_id) ?? ''
    }))
  // A removed bill only stays visible if it was really paid.
  const visible = rows.filter((r) => r.status === 'paid' || r.status === 'unpaid' || active.some((b) => b.id === r.billId))
  return [...visible, ...waiting].sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.billId - b.billId)
}

export function uncoveredBills(ctx: Context): BillMonthView[] {
  const rows = ctx.db.prepare(`SELECT * FROM (${BILL_FUNDING}) WHERE status = 'paid' AND need > funded ORDER BY due_date`).all() as BillMonthRow[]
  const names = categoryNames(ctx)
  return rows.map((r) => viewRow(r, names))
}

export function getBills(ctx: Context): Outputs['bills.get'] {
  const names = categoryNames(ctx)
  const now = currentMonth(ctx)
  const templates = activeBills(ctx).map((b): BillTemplate => ({
    id: b.id, name: b.name, amount: b.amount, categoryId: b.category_id, categoryName: names.get(b.category_id) ?? '', dueDay: b.due_day, startMonth: b.start_month
  }))
  const older = uncoveredBills(ctx).filter((b) => b.month < now)
  return {
    templates,
    months: [...older, ...billsForMonth(ctx, now)],
    categories: activeCategories(ctx).map(({ id, name, kind }) => ({ id, name, kind })),
    sources: sourcesNow(ctx)
  }
}

export function saveBill(ctx: Context, input: Input<'bills.save'>): number {
  return transaction(ctx, () => {
    requireCategory(ctx, input.categoryId)
    let id = input.id
    if (id === undefined) {
      const priority = ctx.db.prepare('SELECT coalesce(max(priority), 0) + 1 FROM fixed_bills').pluck().get() as number
      id = Number(
        ctx.db
          .prepare('INSERT INTO fixed_bills (name, amount, category_id, due_day, priority, start_month) VALUES (?, ?, ?, ?, ?, ?)')
          .run(input.name, input.amount, input.categoryId, input.dueDay, priority, input.startMonth ?? currentMonth(ctx)).lastInsertRowid
      )
    } else {
      const { changes } = ctx.db
        .prepare('UPDATE fixed_bills SET name = ?, amount = ?, category_id = ?, due_day = ? WHERE id = ? AND deleted_at IS NULL')
        .run(input.name, input.amount, input.categoryId, input.dueDay, id)
      if (changes === 0) throw new UserError('That bill no longer exists.')
      // Months with money already set aside keep their values. Untouched ones follow the new details.
      const open = ctx.db.prepare(`SELECT * FROM (${BILL_FUNDING}) WHERE bill_id = ? AND month >= ? AND status = 'reserved' AND funded = 0`).all(id, currentMonth(ctx)) as BillMonthRow[]
      const update = ctx.db.prepare('UPDATE bill_months SET name = ?, amount = ?, category_id = ?, due_date = ? WHERE id = ?')
      for (const row of open) update.run(input.name, input.amount, input.categoryId, dueDateIn(row.month, input.dueDay), row.id)
    }
    catchUp(ctx)
    return id
  })
}

export function reorderBills(ctx: Context, ids: number[]): void {
  transaction(ctx, () => {
    const update = ctx.db.prepare('UPDATE fixed_bills SET priority = ? WHERE id = ?')
    ids.forEach((id, index) => update.run(index + 1, id))
  })
}

export function removeBill(ctx: Context, id: number): Outputs['bills.remove'] {
  return transaction(ctx, () => {
    setDeleted(ctx, 'fixed_bills', id, true)
    // Money set aside but not yet paid goes to Savings, the same as skipping.
    const open = ctx.db.prepare("SELECT id FROM bill_months WHERE bill_id = ? AND status = 'reserved'").pluck().all(id) as number[]
    const skip = ctx.db.prepare("UPDATE bill_months SET status = 'skipped' WHERE id = ?")
    for (const row of open) skip.run(row)
    return { id, billMonthIds: open }
  })
}

export function restoreBill(ctx: Context, input: Input<'bills.restore'>): void {
  transaction(ctx, () => {
    setDeleted(ctx, 'fixed_bills', input.id, false)
    const back = ctx.db.prepare("UPDATE bill_months SET status = 'reserved' WHERE id = ? AND bill_id = ? AND status = 'skipped'")
    for (const row of input.billMonthIds) back.run(row, input.id)
    catchUp(ctx)
  })
}

export function setBillStatus(ctx: Context, { id, status }: Input<'bills.setStatus'>): void {
  transaction(ctx, () => {
    const row = requireBillMonth(ctx, id)
    if (status === 'paid') return logPaid(ctx, row)
    ctx.db.prepare('UPDATE bill_months SET status = ? WHERE id = ?').run(status, id)
    ctx.db.prepare('UPDATE expenses SET deleted_at = ? WHERE bill_month_id = ? AND deleted_at IS NULL').run(new Date().toISOString(), id)
    // A bill put back to "reserved" after its due date is logged again straight away.
    if (status === 'reserved') catchUp(ctx)
  })
}

export function coverBill(ctx: Context, id: number, fromCategoryId: number): void {
  transaction(ctx, () => {
    const row = requireBillMonth(ctx, id)
    const missing = row.need - row.funded
    if (missing <= 0) return
    requireBalance(ctx, fromCategoryId, missing)
    ctx.db
      .prepare("INSERT INTO transfers (from_category_id, to_bill_month_id, amount, date, reason) VALUES (?, ?, ?, ?, 'bill')")
      .run(fromCategoryId, id, missing, ctx.today)
  })
}

/** Sets the real amount for one month. A lower amount frees money for Savings, a higher one can be covered from a category. */
export function correctBill(ctx: Context, { id, amount, fromCategoryId }: Input<'bills.correct'>): void {
  transaction(ctx, () => {
    requireBillMonth(ctx, id)
    ctx.db.prepare('UPDATE bill_months SET amount = ? WHERE id = ?').run(amount, id)
    ctx.db.prepare('UPDATE expenses SET amount = ? WHERE bill_month_id = ?').run(amount, id)
    if (fromCategoryId !== null) coverBill(ctx, id, fromCategoryId)
  })
}
