import { z } from 'zod'
import type { CarryPolicy, CategoryKind, GoalPlan, Status } from '../core/ledger'
import { isDay, type Day, type Month } from '../core/dates'
import { CURRENCIES, MAX_AMOUNT, MAX_RATE, type Cents } from '../core/money'

/* ---------- Input checks. The main process runs these on every call. ---------- */

const id = z.number().int().positive()
const amount = z.number().int().positive('Enter an amount above zero.').max(MAX_AMOUNT, 'That amount is too large.')
const day = z.string().refine(isDay, 'Enter a real date.')
const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/)
const name = z.string().trim().min(1, 'Enter a name.').max(60, 'Keep the name under 60 letters.')
const note = z.string().trim().max(200, 'Keep the note under 200 letters.')
const password = z.string().min(8, 'Use at least 8 characters.').max(200)
const secret = z.string().min(1).max(200)
const dueDay = z.number().int().min(1).max(31)
const percentBp = z.number().int().min(0).max(10_000)
const kind = z.enum(['normal', 'savings', 'investment', 'bills'])
const byId = z.object({ id })
const nothing = z.undefined()

const currency = z.enum(CURRENCIES.map((c) => c.code) as [string, ...string[]])
/** Millionths of this budget's currency for one unit of the other one. */
const rate = z.number().int().positive('Enter the exchange rate.').max(MAX_RATE, 'That rate is too large.').nullable()
const category = z.object({
  id: id.optional(),
  name,
  kind,
  percentBp,
  isDaily: z.boolean(),
  isAuto: z.boolean().optional(),
  /** Investments only: set aside every month instead of a percentage. */
  fixedAmount: z.number().int().min(0).max(MAX_AMOUNT).nullable().optional()
})
const rules = z.object({
  active: z.boolean(),
  shares: z.array(z.object({ categoryId: id, percentBp })),
  fixed: z.array(z.object({ categoryId: id, target: z.number().int().min(0) }))
})
/** The amount is in the currency of the source. */
const income = z.object({ sourceId: id, amount, rate, date: day, note })
const expense = z.object({
  amount,
  categoryId: id,
  date: day,
  note,
  /** Missing: ask first if the category would go over. */
  whenOver: z.union([z.literal('allow'), z.object({ fromCategoryId: id })]).optional()
})

export const inputs = {
  'app.status': nothing,
  'app.activity': nothing,
  'app.setTheme': z.object({ theme: z.enum(['system', 'light', 'dark']) }),

  'setup.create': z.object({
    currency,
    password,
    categories: z.array(category.omit({ id: true })).min(1).max(40),
    bills: z.array(z.object({ name, amount, categoryIndex: z.number().int().min(0), dueDay, startMonth: month })).max(60),
    /** Empty keeps the usual sources. */
    sources: z.array(z.object({ name, currency: currency.nullable(), amount: amount.nullable(), rate })).max(20)
  }),

  'lock.lock': nothing,
  'lock.unlock': z.object({ password: secret }),
  'lock.recover': z.object({ recoveryKey: secret, newPassword: password }),
  'lock.changePassword': z.object({ current: secret, next: password }),
  'lock.newRecoveryKey': z.object({ password: secret }),

  'dashboard.get': nothing,
  'budget.get': nothing,
  'budget.save': z.object({
    categories: z.array(category).min(1).max(60),
    /** Also split the current month again. Otherwise the change starts next month. */
    thisMonth: z.boolean(),
    confirm: z.boolean(),
    /** For Undo: the exact rules this month had before. */
    monthRules: rules.optional()
  }),
  'transfer.add': z.object({ fromCategoryId: id, toCategoryId: id, amount }),
  'transfer.remove': byId,

  'income.month': z.object({ month }),
  'income.add': income.extend({ month, confirm: z.boolean() }),
  'income.update': income.extend({ id, confirm: z.boolean() }),
  'income.remove': z.object({ id, confirm: z.boolean() }),
  'income.restore': byId,
  'source.save': z.object({ id: id.optional(), name, currency: currency.nullable() }),
  'source.remove': byId,
  'source.restore': byId,

  'expense.list': z.object({ text: z.string().max(200), categoryId: id.nullable(), from: day.nullable(), to: day.nullable() }),
  'expense.form': nothing,
  'expense.add': expense,
  'expense.update': expense.extend({ id }),
  'expense.remove': byId,
  'expense.restore': byId,

  'bills.get': nothing,
  'bills.save': z.object({ id: id.optional(), name, amount, categoryId: id, dueDay, startMonth: month.optional() }),
  'bills.reorder': z.object({ ids: z.array(id).max(200) }),
  'bills.remove': byId,
  'bills.restore': z.object({ id, billMonthIds: z.array(id) }),
  'bills.setStatus': z.object({ id, status: z.enum(['paid', 'unpaid', 'skipped', 'reserved']) }),
  'bills.correct': z.object({ id, amount, fromCategoryId: id.nullable() }),
  'bills.cover': z.object({ id, fromCategoryId: id }),

  'goals.get': nothing,
  'goals.save': z.object({ id: id.optional(), name, targetAmount: amount, targetDate: day }),
  'goals.remove': byId,
  'goals.restore': byId,
  'goals.move': z.object({ goalId: id, categoryId: id, amount, direction: z.enum(['in', 'out']) }),
  'goals.undoMove': byId,

  'reports.get': z.object({ month, months: z.number().int().min(1).max(36) }),
  'reports.wrapUp': z.object({ month }),
  'reports.dismissWrapUp': z.object({ month }),
  'reports.export': z.object({ kind: z.enum(['expenses', 'income', 'summary']) }),

  'settings.get': nothing,
  'settings.save': z.object({
    currency,
    carryPolicy: z.enum(['carry', 'savings']),
    autoLockMinutes: z.number().int().min(0).max(240)
  }),

  'backup.info': nothing,
  'backup.now': nothing,
  'backup.chooseFolder': nothing,
  'backup.pick': nothing,
  'backup.restore': z.object({ secret, useRecoveryKey: z.boolean() })
} satisfies Record<string, z.ZodType>

export type Method = keyof typeof inputs
export type Input<M extends Method> = z.infer<(typeof inputs)[M]>

/* ---------- What each call gives back. ---------- */

export type Theme = 'system' | 'light' | 'dark'

export interface AppStatus {
  state: 'new' | 'locked' | 'ready'
  theme: Theme
  version: string
  today: Day
  currency: string
}

export interface CategoryView {
  id: number
  name: string
  kind: CategoryKind
  percentBp: number
  isDaily: boolean
  isAuto: boolean
  fixedAmount: Cents | null
  opening: Cents
  allocated: Cents
  moved: Cents
  billLeftover: Cents
  toGoals: Cents
  spent: Cents
  /** Everything there was to use this month. */
  available: Cents
  balance: Cents
  status: Status
}

export type BillStatus = 'waiting' | 'reserved' | 'paid' | 'unpaid' | 'skipped'

export interface BillMonthView {
  /** Null until the bill is reserved or due this month. */
  id: number | null
  billId: number
  name: string
  month: Month
  amount: Cents
  dueDate: Day
  status: BillStatus
  funded: Cents
  uncovered: Cents
  categoryName: string
}

export interface BillTemplate {
  id: number
  name: string
  amount: Cents
  categoryId: number
  categoryName: string
  dueDay: number
  startMonth: Month
}

export interface IncomeView {
  id: number
  amount: Cents
  date: Day
  month: Month
  note: string
  sourceId: number
  /** Set when it was received in another currency. */
  original: { currency: string; amount: Cents; rate: number } | null
}

export interface SourceView {
  id: number
  name: string
  /** Null means the budget's own currency. */
  currency: string | null
  /** The rate used last time, to save typing. */
  lastRate: number | null
  /** False once removed. It is only listed while it still has income this month. */
  active: boolean
  total: Cents
  incomes: IncomeView[]
}

/** How everything received in one month is shared out. */
export interface MonthSplit {
  month: Month
  total: Cents
  /** Bills and fixed amounts, funded first and in this order. */
  first: { key: string; name: string; amount: Cents; stillNeeded: Cents }[]
  /** No percentage when the incomes of an old month used different ones. */
  categories: { key: string; name: string; amount: Cents; percentBp: number | null }[]
  shortfall: Cents
}

export interface SplitChange {
  before: MonthSplit
  after: MonthSplit
}
export type IncomeChange = SplitChange & { id: number }
export type MonthRules = z.infer<typeof rules>
export interface BudgetSaved {
  /** Set when the current month was split again. */
  change: SplitChange | null
  previous: MonthRules
}

export interface Impact {
  overspent: { name: string; balance: Cents }[]
  uncoveredBills: { name: string; uncovered: Cents }[]
}

/** `done: false` means nothing was saved yet and the user should confirm. */
export type Guarded<T> = { done: true; result: T } | { done: false; impact: Impact }

export type ExpenseResult =
  | { saved: true; id: number; overBy: Cents }
  | { saved: false; categoryName: string; shortBy: Cents; sources: { id: number; name: string; balance: Cents }[] }

export interface ExpenseView {
  id: number
  amount: Cents
  categoryId: number
  categoryName: string
  date: Day
  note: string
  billMonthId: number | null
}

export interface WrapUp {
  month: Month
  income: Cents
  spent: Cents
  kept: Cents
  savingsGrowth: Cents
  biggest: { name: string; amount: Cents } | null
  wins: { name: string; left: Cents }[]
  over: { name: string; by: Cents }[]
}

export interface Dashboard {
  today: Day
  month: Month
  daysLeft: number
  income: Cents
  spent: Cents
  remaining: Cents
  safeToSpend: Cents
  hasDailyCategories: boolean
  categories: CategoryView[]
  bills: BillMonthView[]
  /** Paid bills, from any month, that no income has covered yet. */
  uncovered: BillMonthView[]
  wrapUp: WrapUp | null
}

export interface GoalView {
  id: number
  name: string
  targetAmount: Cents
  targetDate: Day
  saved: Cents
  plan: GoalPlan
  history: { id: number; amount: Cents; date: Day; categoryName: string }[]
}

export interface Reports {
  months: { month: Month; income: Cents; spent: Cents; savings: Cents }[]
  breakdown: { categoryId: number; name: string; planned: Cents; actual: Cents }[]
}

export interface Settings {
  currency: string
  carryPolicy: CarryPolicy
  autoLockMinutes: number
}

export interface BackupInfo {
  folder: string
  files: { name: string; createdAt: string; automatic: boolean }[]
  lastError: string | null
}

export interface PickedBackup {
  name: string
  createdAt: string
}

export interface Outputs {
  'app.status': AppStatus
  'app.activity': void
  'app.setTheme': void
  'setup.create': { recoveryKey: string; split: MonthSplit | null }
  'lock.lock': void
  'lock.unlock': boolean
  'lock.recover': boolean
  'lock.changePassword': boolean
  'lock.newRecoveryKey': string | null
  'dashboard.get': Dashboard
  'budget.get': CategoryView[]
  'budget.save': Guarded<BudgetSaved>
  'transfer.add': number
  'transfer.remove': void
  'income.month': { total: Cents; sources: SourceView[] }
  'income.add': Guarded<IncomeChange>
  'income.update': Guarded<IncomeChange>
  'income.remove': Guarded<IncomeChange>
  'income.restore': void
  'source.save': void
  'source.remove': void
  'source.restore': void
  'expense.list': { rows: ExpenseView[]; total: Cents; count: number }
  'expense.form': { categories: { id: number; name: string; balance: Cents }[]; lastCategoryId: number | null; notes: { note: string; categoryId: number }[] }
  'expense.add': ExpenseResult
  'expense.update': ExpenseResult
  'expense.remove': void
  'expense.restore': void
  'bills.get': { templates: BillTemplate[]; months: BillMonthView[]; categories: { id: number; name: string; kind: CategoryKind }[]; sources: { id: number; name: string; kind: CategoryKind; balance: Cents }[] }
  'bills.save': void
  'bills.reorder': void
  'bills.remove': { id: number; billMonthIds: number[] }
  'bills.restore': void
  'bills.setStatus': void
  'bills.correct': void
  'bills.cover': void
  'goals.get': { goals: GoalView[]; sources: { id: number; name: string; balance: Cents }[] }
  'goals.save': void
  'goals.remove': void
  'goals.restore': void
  'goals.move': number
  'goals.undoMove': void
  'reports.get': Reports
  'reports.wrapUp': WrapUp | null
  'reports.dismissWrapUp': void
  'reports.export': string | null
  'settings.get': Settings
  'settings.save': void
  'backup.info': BackupInfo
  'backup.now': string
  'backup.chooseFolder': string | null
  'backup.pick': PickedBackup | null
  'backup.restore': boolean
}

export type Reply<T> = { ok: true; data: T } | { ok: false; message: string; code: string }

/** The only thing the interface can see of the rest of the app. */
export interface Bridge {
  call<M extends Method>(method: M, input: Input<M>): Promise<Reply<Outputs[M]>>
  /** Told when the app locks, or when data changes by itself, such as a bill being logged. */
  onEvent(listener: (event: 'locked' | 'changed') => void): () => void
}
