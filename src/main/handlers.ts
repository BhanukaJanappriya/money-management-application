import type { Input, Method, Outputs } from '../shared/api'
import * as bills from './services/bills'
import * as budget from './services/budget'
import { categoryViews, currentMonth, getSettings, saveSettings, setSetting, type Context } from './services/context'
import * as expenses from './services/expenses'
import * as goals from './services/goals'
import * as income from './services/income'
import * as reports from './services/reports'

/** Calls that only need the open database. The rest live in index.ts. */
export type DataMethod = Exclude<Method, `app.${string}` | `setup.${string}` | `lock.${string}` | `backup.${string}` | 'reports.export'>

export const dataHandlers: { [M in DataMethod]: (ctx: Context, input: Input<M>) => Outputs[M] } = {
  'dashboard.get': budget.getDashboard,
  'budget.get': (ctx) => categoryViews(ctx, currentMonth(ctx)),
  'budget.save': budget.saveBudget,
  'transfer.add': budget.moveMoney,
  'transfer.remove': (ctx, { id }) => budget.undoMove(ctx, id),
  'income.month': (ctx, { month }) => income.getIncomeMonth(ctx, month),
  'income.add': income.addIncome,
  'income.update': income.updateIncome,
  'income.remove': income.removeIncome,
  'income.restore': (ctx, { id }) => income.restoreIncome(ctx, id),
  'source.save': income.saveSource,
  'source.remove': (ctx, { id }) => income.removeSource(ctx, id),
  'source.restore': (ctx, { id }) => income.restoreSource(ctx, id),
  'expense.list': expenses.listExpenses,
  'expense.form': expenses.expenseForm,
  'expense.add': expenses.addExpense,
  'expense.update': expenses.updateExpense,
  'expense.remove': (ctx, { id }) => expenses.removeExpense(ctx, id),
  'expense.restore': (ctx, { id }) => expenses.restoreExpense(ctx, id),
  'bills.get': bills.getBills,
  'bills.save': (ctx, input) => void bills.saveBill(ctx, input),
  'bills.reorder': (ctx, { ids }) => bills.reorderBills(ctx, ids),
  'bills.remove': (ctx, { id }) => bills.removeBill(ctx, id),
  'bills.restore': bills.restoreBill,
  'bills.setStatus': bills.setBillStatus,
  'bills.correct': bills.correctBill,
  'bills.cover': (ctx, { id, fromCategoryId }) => bills.coverBill(ctx, id, fromCategoryId),
  'goals.get': goals.getGoals,
  'goals.save': goals.saveGoal,
  'goals.remove': (ctx, { id }) => goals.removeGoal(ctx, id),
  'goals.restore': (ctx, { id }) => goals.restoreGoal(ctx, id),
  'goals.move': goals.moveGoalMoney,
  'goals.undoMove': (ctx, { id }) => goals.undoGoalMove(ctx, id),
  'reports.get': (ctx, { month, months }) => reports.getReports(ctx, month, months),
  'reports.wrapUp': (ctx, { month }) => reports.getWrapUp(ctx, month),
  'reports.dismissWrapUp': (ctx, { month }) => setSetting(ctx, 'wrapUpSeen', month),
  'settings.get': getSettings,
  'settings.save': saveSettings
}
