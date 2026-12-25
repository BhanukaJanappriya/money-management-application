import { describe, expect, it } from 'vitest'
import { getDashboard, moveMoney, saveBudget, undoMove } from '../../src/main/services/budget'
import { billsForMonth, catchUp, correctBill, coverBill, getBills, removeBill, restoreBill, saveBill, setBillStatus, uncoveredBills } from '../../src/main/services/bills'
import { getSettings, saveSettings, type Context } from '../../src/main/services/context'
import { addExpense, expenseForm, listExpenses, removeExpense, restoreExpense, updateExpense } from '../../src/main/services/expenses'
import { getGoals, moveGoalMoney, removeGoal, restoreGoal, saveGoal, undoGoalMove } from '../../src/main/services/goals'
import { addIncome, removeIncome, restoreIncome, updateIncome } from '../../src/main/services/income'
import { exportCsv, getReports, getWrapUp, pendingWrapUp } from '../../src/main/services/reports'
import type { Guarded } from '../../src/shared/api'
import { balances, budget, idOf, view } from './helpers'

const done = <T>(r: Guarded<T>): T => {
  if (!r.done) throw new Error('asked for confirmation')
  return r.result
}
/** Adds an income and gives back the split of the whole month. */
const income = (ctx: Context, amount: number, month = ctx.today.slice(0, 7)) => {
  const { id, after } = done(addIncome(ctx, { sourceId: 2, amount, rate: null, date: ctx.today, month, note: '', confirm: false }))
  return { id, ...after }
}
const planOf = (ctx: Context) => [...getDashboard(ctx).categories, view(ctx, 'Home')].map(({ id, name, kind, percentBp, isDaily, isAuto, fixedAmount }) => ({ id, name, kind, percentBp, isDaily, isAuto, fixedAmount }))
type Plan = ReturnType<typeof planOf>
const save = (ctx: Context, categories: Plan, over: object = {}) => saveBudget(ctx, { categories, thisMonth: false, confirm: true, ...over })
const spend = (ctx: Context, name: string, amount: number, over: object = {}) => addExpense(ctx, { amount, categoryId: idOf(ctx, name), date: ctx.today, note: '', ...over })
const bill = (ctx: Context, name: string, month = ctx.today.slice(0, 7)) => billsForMonth(ctx, month).find((b) => b.name === name)!
const count = (ctx: Context, sql: string) => ctx.db.prepare(sql).pluck().get() as number
const everything = { text: '', categoryId: null, from: null, to: null }

const SPLIT = { Food: 3_850_000, Transport: 1_100_000, Education: 2_200_000, Investments: 1_650_000, Savings: 1_100_000, Other: 1_100_000 }

describe('income', () => {
  it('splits the worked example and stores it', () => {
    const ctx = budget('2026-01-01')
    const b = income(ctx, 15_000_000)
    expect(b.first.map((x) => [x.name, x.amount])).toEqual([['Rent', 3_500_000], ['Internet', 500_000]])
    expect(balances(ctx)).toEqual(SPLIT)
    expect(count(ctx, 'SELECT sum(amount) FROM month_allocations')).toBe(15_000_000)
  })

  it('does not fund bills twice, and saves nothing if one step fails', () => {
    const ctx = budget('2026-01-01')
    income(ctx, 15_000_000)
    expect(income(ctx, 1_000_000)).toMatchObject({ total: 16_000_000, first: [{ name: 'Rent', amount: 3_500_000 }, { name: 'Internet', amount: 500_000 }] })
    ctx.db.exec("CREATE TRIGGER fail BEFORE INSERT ON month_allocations BEGIN SELECT raise(ABORT, 'disk'); END")
    expect(() => income(ctx, 777)).toThrow('disk')
    expect(count(ctx, 'SELECT count(*) FROM incomes')).toBe(2)
    expect(count(ctx, 'SELECT sum(amount) FROM month_allocations')).toBe(16_000_000)
  })

  it('shows the shortfall when income is below the bills', () => {
    const ctx = budget('2026-01-01')
    const b = income(ctx, 3_600_000)
    expect(b.shortfall).toBe(400_000)
    expect(b.categories).toEqual([])
    expect(b.first.find((x) => x.name === 'Internet')).toMatchObject({ amount: 100_000, stillNeeded: 400_000 })
    expect(income(ctx, 1_400_000)).toMatchObject({ shortfall: 0, first: [{ name: 'Rent' }, { name: 'Internet', amount: 500_000 }] })
    expect(balances(ctx)['Food']).toBe(350_000)
  })

  it('warns before an edit or delete overspends a category, and changes nothing until confirmed', () => {
    const ctx = budget('2026-01-01')
    const added = income(ctx, 15_000_000)
    spend(ctx, 'Food', 3_000_000)
    const edit = { id: added.id, sourceId: 2, amount: 5_000_000, rate: null, date: ctx.today, note: '' }
    expect(updateIncome(ctx, { ...edit, confirm: false })).toEqual({ done: false, impact: { overspent: [{ name: 'Food', balance: -2_650_000 }], uncoveredBills: [] } })
    expect(balances(ctx)['Transport']).toBe(SPLIT.Transport)
    expect(updateIncome(ctx, { ...edit, confirm: true }).done).toBe(true)
    expect(balances(ctx)['Food']).toBe(-2_650_000)
    expect(removeIncome(ctx, { id: added.id, confirm: false }).done).toBe(false)
    removeIncome(ctx, { id: added.id, confirm: true })
    expect(balances(ctx)['Transport']).toBe(0)
    restoreIncome(ctx, added.id)
    expect(balances(ctx)['Transport']).toBe(100_000)
  })

  it('lets a later income take over the bills when the first one is deleted', () => {
    const ctx = budget('2026-01-01')
    const first = income(ctx, 15_000_000)
    income(ctx, 5_000_000)
    removeIncome(ctx, { id: first.id, confirm: true })
    expect(bill(ctx, 'Rent').funded).toBe(3_500_000)
    expect(balances(ctx)['Food']).toBe(350_000)
  })

  it('keeps past months as they were when the plan changes', () => {
    const ctx = budget('2026-01-01')
    const january = income(ctx, 15_000_000)
    ctx.today = '2026-02-01'
    catchUp(ctx)
    const plan = view(ctx, 'Food')
    save(ctx, planOf(ctx).map((c) => ({ ...c, percentBp: c.name === 'Food' ? 4000 : c.name === 'Education' ? 1500 : c.percentBp })))
    saveBill(ctx, { id: getBills(ctx).templates[0]!.id, name: 'Rent', amount: 4_000_000, categoryId: idOf(ctx, 'Home'), dueDay: 5 })
    // Replaying January still uses January's rules.
    updateIncome(ctx, { id: january.id, sourceId: 2, amount: 15_000_000, rate: null, date: '2026-01-01', note: 'Salary', confirm: true })
    expect(balances(ctx, '2026-01')).toEqual(SPLIT)
    expect(bill(ctx, 'Rent', '2026-01').amount).toBe(3_500_000)
    income(ctx, 15_000_000)
    expect(bill(ctx, 'Rent').amount).toBe(4_000_000)
    expect(balances(ctx)['Food']).toBe(plan.opening + 4_200_000)
  })

  it('can be saved for next month without touching this one', () => {
    const ctx = budget('2026-01-30')
    income(ctx, 15_000_000, '2026-02')
    expect(balances(ctx)['Food']).toBe(0)
    ctx.today = '2026-02-01'
    expect(balances(ctx)).toEqual(SPLIT)
    expect(() => income(ctx, 1, '2026-04')).toThrow('this month or the next')
  })
})

describe('month end', () => {
  it('carries unspent money over by default', () => {
    const ctx = budget('2026-01-01')
    income(ctx, 15_000_000)
    spend(ctx, 'Food', 850_000)
    ctx.today = '2026-02-01'
    catchUp(ctx)
    expect(view(ctx, 'Food')).toMatchObject({ opening: 3_000_000, balance: 3_000_000 })
  })

  it('moves unspent money to Savings when chosen, only from then on', () => {
    const ctx = budget('2026-01-01')
    income(ctx, 15_000_000)
    ctx.today = '2026-02-01'
    catchUp(ctx)
    saveSettings(ctx, { ...getSettings(ctx), carryPolicy: 'savings' })
    expect(view(ctx, 'Food').balance).toBe(SPLIT.Food)
    ctx.today = '2026-03-01'
    catchUp(ctx)
    expect(view(ctx, 'Food').balance).toBe(0)
    expect(view(ctx, 'Investments').balance).toBe(SPLIT.Investments)
    // February had no income, so its bills are still uncovered and Savings holds everything unspent.
    expect(view(ctx, 'Savings').balance).toBe(SPLIT.Savings + SPLIT.Food + SPLIT.Transport + SPLIT.Education + SPLIT.Other)
  })
})

describe('expenses', () => {
  it('asks before overspending, then allows it or moves money', () => {
    const ctx = budget('2026-01-01')
    income(ctx, 15_000_000)
    const asked = spend(ctx, 'Transport', 1_500_000)
    expect(asked).toMatchObject({ saved: false, categoryName: 'Transport', shortBy: 400_000 })
    expect(count(ctx, 'SELECT count(*) FROM expenses')).toBe(0)
    const moved = spend(ctx, 'Transport', 1_500_000, { whenOver: { fromCategoryId: idOf(ctx, 'Other') } })
    expect(moved).toMatchObject({ saved: true, overBy: 0 })
    expect(balances(ctx)).toMatchObject({ Transport: 0, Other: 700_000 })
    // Deleting the expense gives the moved money back too, and Undo repeats both.
    removeExpense(ctx, (moved as { id: number }).id)
    expect(balances(ctx)).toEqual(SPLIT)
    restoreExpense(ctx, (moved as { id: number }).id)
    expect(balances(ctx)).toMatchObject({ Transport: 0, Other: 700_000 })
    expect(spend(ctx, 'Transport', 100, { whenOver: 'allow' })).toMatchObject({ saved: true, overBy: 100 })
    expect(view(ctx, 'Transport').status).toBe('over')
  })

  it('edits, finds and filters, and remembers the last category and notes', () => {
    const ctx = budget('2026-01-10')
    income(ctx, 15_000_000)
    const a = spend(ctx, 'Food', 25_000, { note: 'Lunch 100%' }) as { id: number }
    spend(ctx, 'Transport', 5_000, { note: 'Bus', date: '2026-01-02' })
    updateExpense(ctx, { id: a.id, amount: 30_000, categoryId: idOf(ctx, 'Food'), date: '2026-01-09', note: 'Lunch 100%' })
    expect(listExpenses(ctx, { ...everything, text: '100%' })).toMatchObject({ count: 1, total: 30_000 })
    expect(listExpenses(ctx, { ...everything, text: '%%' }).count).toBe(0)
    expect(listExpenses(ctx, { ...everything, categoryId: idOf(ctx, 'Transport') }).count).toBe(1)
    expect(listExpenses(ctx, { ...everything, from: '2026-01-03', to: '2026-01-09' }).rows.map((r) => r.note).sort()).toEqual(['Lunch 100%', 'Rent'])
    expect(expenseForm(ctx).lastCategoryId).toBe(idOf(ctx, 'Food'))
    expect(expenseForm(ctx).notes.map((n) => n.note).sort()).toEqual(['Bus', 'Lunch 100%'])
    expect(() => spend(ctx, 'Food', 1, { date: '2026-01-11' })).toThrow('future')
  })
})

describe('bills', () => {
  const paid = (ctx: Context) => ctx.db.prepare("SELECT date, note FROM expenses WHERE bill_month_id IS NOT NULL AND deleted_at IS NULL ORDER BY date").raw().all()

  it('logs bills on the due date, using the last day of short months, and only once', () => {
    const ctx = budget('2026-01-04')
    income(ctx, 15_000_000)
    expect(paid(ctx)).toEqual([])
    // Closed for almost two months.
    ctx.today = '2026-02-28'
    for (let i = 0; i < 3; i++) catchUp(ctx)
    expect(paid(ctx)).toEqual([['2026-01-05', 'Rent'], ['2026-01-31', 'Internet'], ['2026-02-05', 'Rent'], ['2026-02-28', 'Internet']])
    // Paying a reserved bill does not touch category money.
    expect(balances(ctx, '2026-01')).toEqual(SPLIT)
  })

  it('logs a due bill without income as not covered, and the next income covers it first', () => {
    const ctx = budget('2026-01-10')
    expect(uncoveredBills(ctx)).toMatchObject([{ name: 'Rent', uncovered: 3_500_000 }])
    const b = income(ctx, 15_000_000)
    expect(b.first[0]).toMatchObject({ name: 'Rent', amount: 3_500_000 })
    expect(uncoveredBills(ctx)).toEqual([])
    expect(balances(ctx)).toEqual(SPLIT)
  })

  it('can cover an uncovered bill from a category', () => {
    const ctx = budget('2026-01-04')
    income(ctx, 15_000_000)
    ctx.today = '2026-02-06'
    catchUp(ctx)
    const rent = bill(ctx, 'Rent')
    expect(() => coverBill(ctx, rent.id!, idOf(ctx, 'Other'))).toThrow('does not have that much')
    coverBill(ctx, rent.id!, idOf(ctx, 'Food'))
    expect(uncoveredBills(ctx)).toEqual([])
    expect(view(ctx, 'Food').balance).toBe(350_000)
    // A later income must not pay it again.
    expect(income(ctx, 1_000_000).first.map((b) => b.name)).toEqual(['Internet'])
  })

  it('sends money from a cheaper or skipped bill to Savings', () => {
    const ctx = budget('2026-01-05')
    income(ctx, 15_000_000)
    correctBill(ctx, { id: bill(ctx, 'Rent').id!, amount: 3_000_000, fromCategoryId: null })
    expect(view(ctx, 'Savings').balance).toBe(SPLIT.Savings + 500_000)
    setBillStatus(ctx, { id: bill(ctx, 'Internet').id!, status: 'skipped' })
    expect(view(ctx, 'Savings').balance).toBe(SPLIT.Savings + 1_000_000)
    setBillStatus(ctx, { id: bill(ctx, 'Internet').id!, status: 'reserved' })
    expect(view(ctx, 'Savings').balance).toBe(SPLIT.Savings + 500_000)
    expect(getDashboard(ctx).spent).toBe(3_000_000)
  })

  it('covers a dearer bill from the chosen category', () => {
    const ctx = budget('2026-01-05')
    income(ctx, 15_000_000)
    const { id } = bill(ctx, 'Rent')
    correctBill(ctx, { id: id!, amount: 3_600_000, fromCategoryId: idOf(ctx, 'Savings') })
    expect(bill(ctx, 'Rent')).toMatchObject({ amount: 3_600_000, uncovered: 0 })
    expect(view(ctx, 'Savings').balance).toBe(SPLIT.Savings - 100_000)
  })

  it('keeps money reserved when a bill is marked unpaid, and never logs it again by itself', () => {
    const ctx = budget('2026-01-05')
    income(ctx, 15_000_000)
    const { id } = bill(ctx, 'Rent')
    setBillStatus(ctx, { id: id!, status: 'unpaid' })
    ctx.today = '2026-01-06'
    catchUp(ctx)
    expect(paid(ctx)).toEqual([])
    expect(balances(ctx)).toEqual(SPLIT)
    setBillStatus(ctx, { id: id!, status: 'paid' })
    setBillStatus(ctx, { id: id!, status: 'paid' })
    expect(paid(ctx)).toHaveLength(1)
    // Deleting its expense is the same as marking it unpaid.
    const expenseId = listExpenses(ctx, everything).rows[0]!.id
    removeExpense(ctx, expenseId)
    expect(bill(ctx, 'Rent').status).toBe('unpaid')
    restoreExpense(ctx, expenseId)
    expect(bill(ctx, 'Rent').status).toBe('paid')
  })

  it('removes a bill and brings it back', () => {
    const ctx = budget('2026-01-04')
    income(ctx, 15_000_000)
    const undo = removeBill(ctx, getBills(ctx).templates[0]!.id)
    expect(view(ctx, 'Savings').balance).toBe(SPLIT.Savings + 3_500_000)
    ctx.today = '2026-01-05'
    catchUp(ctx)
    expect(paid(ctx)).toEqual([])
    restoreBill(ctx, undo)
    expect(paid(ctx)).toHaveLength(1)
    expect(balances(ctx)).toEqual(SPLIT)
  })

  it('can start a bill next month', () => {
    const ctx = budget('2026-01-10')
    saveBill(ctx, { name: 'Gym', amount: 100_000, categoryId: idOf(ctx, 'Home'), dueDay: 1, startMonth: '2026-02' })
    expect(billsForMonth(ctx, '2026-01').some((b) => b.name === 'Gym')).toBe(false)
    ctx.today = '2026-02-01'
    catchUp(ctx)
    expect(bill(ctx, 'Gym').status).toBe('paid')
  })
})

describe('budget', () => {
  it('refuses a plan that is not exactly 100, has no Savings, or repeats a name', () => {
    const ctx = budget('2026-01-01')
    const plan = () => planOf(ctx).filter((c) => c.name !== 'Home')
    expect(() => save(ctx, plan().map((c) => (c.name === 'Food' ? { ...c, percentBp: 3499 } : c)))).toThrow('exactly 100')
    expect(() => save(ctx, plan().filter((c) => c.name !== 'Savings'))).toThrow('Savings')
    expect(() => save(ctx, plan().map((c) => (c.name === 'Food' ? { ...c, name: 'other' } : c)))).toThrow('same name')
    expect(() => save(ctx, plan())).toThrow('used by the bill')
  })

  it('gives the money of a removed category to Savings', () => {
    const ctx = budget('2026-01-01')
    income(ctx, 15_000_000)
    save(ctx, planOf(ctx).filter((c) => c.name !== 'Other').map((c) => ({ ...c, percentBp: c.name === 'Food' ? 4500 : c.percentBp })))
    expect(balances(ctx)).toEqual({ Food: SPLIT.Food, Transport: SPLIT.Transport, Education: SPLIT.Education, Investments: SPLIT.Investments, Savings: SPLIT.Savings + SPLIT.Other })
  })

  it('moves money between categories and back', () => {
    const ctx = budget('2026-01-01')
    income(ctx, 15_000_000)
    const id = moveMoney(ctx, { fromCategoryId: idOf(ctx, 'Food'), toCategoryId: idOf(ctx, 'Other'), amount: 50_000 })
    expect(balances(ctx)).toMatchObject({ Food: 3_800_000, Other: 1_150_000 })
    undoMove(ctx, id)
    expect(balances(ctx)).toEqual(SPLIT)
    expect(() => moveMoney(ctx, { fromCategoryId: idOf(ctx, 'Food'), toCategoryId: idOf(ctx, 'Other'), amount: 9_000_000 })).toThrow('does not have')
  })

  it('works out the dashboard figures', () => {
    const ctx = budget('2026-01-22')
    income(ctx, 15_000_000)
    spend(ctx, 'Food', 50_000)
    expect(getDashboard(ctx)).toMatchObject({ income: 15_000_000, spent: 3_550_000, remaining: 11_450_000, daysLeft: 10, safeToSpend: 490_000 })
  })
})

describe('goals', () => {
  it('moves money in and out without counting it as spending', () => {
    const ctx = budget('2026-01-04')
    income(ctx, 15_000_000)
    saveGoal(ctx, { name: 'Laptop', targetAmount: 12_000_000, targetDate: '2027-01-31' })
    const goal = () => getGoals(ctx).goals[0]!
    const savings = idOf(ctx, 'Savings')
    const move = moveGoalMoney(ctx, { goalId: goal().id, categoryId: savings, amount: 600_000, direction: 'in' })
    expect(goal()).toMatchObject({ saved: 600_000, plan: { monthsLeft: 12, perMonth: 950_000 } })
    expect(getDashboard(ctx).spent).toBe(0)
    expect(view(ctx, 'Savings').balance).toBe(500_000)
    expect(getReports(ctx, '2026-01', 1).months[0]!.savings).toBe(SPLIT.Savings + SPLIT.Investments)
    expect(() => moveGoalMoney(ctx, { goalId: goal().id, categoryId: savings, amount: 600_000, direction: 'in' })).toThrow('does not have')
    expect(() => moveGoalMoney(ctx, { goalId: goal().id, categoryId: savings, amount: 600_001, direction: 'out' })).toThrow('does not hold')
    expect(() => moveGoalMoney(ctx, { goalId: goal().id, categoryId: idOf(ctx, 'Food'), amount: 1, direction: 'in' })).toThrow('Savings or Investments')
    const { id } = goal()
    removeGoal(ctx, id)
    expect(view(ctx, 'Savings').balance).toBe(SPLIT.Savings)
    restoreGoal(ctx, id)
    undoGoalMove(ctx, move)
    expect(goal().saved).toBe(0)
  })
})

describe('reports', () => {
  it('sums up months, wins and overspending', () => {
    const ctx = budget('2026-01-31')
    income(ctx, 15_000_000)
    spend(ctx, 'Food', 4_000_000, { whenOver: 'allow' })
    spend(ctx, 'Transport', 100_000, { note: '=SUM(A1)' })
    ctx.today = '2026-02-01'
    catchUp(ctx)
    expect(getWrapUp(ctx, '2026-01')).toMatchObject({
      income: 15_000_000, spent: 8_100_000, kept: 6_900_000, savingsGrowth: 2_750_000,
      biggest: { name: 'Food', amount: 4_000_000 }, over: [{ name: 'Food', by: 150_000 }]
    })
    expect(pendingWrapUp(ctx)!.wins[0]).toEqual({ name: 'Education', left: 2_200_000 })
    const report = getReports(ctx, '2026-01', 6)
    expect(report.months).toHaveLength(6)
    expect(report.breakdown).toContainEqual({ categoryId: idOf(ctx, 'Home'), name: 'Home', planned: 4_000_000, actual: 4_000_000 })
    expect(getWrapUp(ctx, '2025-06')).toBeNull()
    expect(exportCsv(ctx, 'expenses')).toContain("2026-01-31,Transport,1000.00,'=SUM(A1),No")
    expect(exportCsv(ctx, 'summary')).toContain('2026-01,150000.00,81000.00,69000.00,27500.00')
  })
})
