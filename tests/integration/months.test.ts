import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { Guarded } from '../../src/shared/api'
import { openDatabase } from '../../src/main/db/connection'
import { MIGRATIONS, migrate } from '../../src/main/db/migrations'
import { backUpBeforeUpgrade, listBackups, readBackup } from '../../src/main/backup/backup'
import { Vault } from '../../src/main/security/vault'
import { saveBudget } from '../../src/main/services/budget'
import { billsForMonth, catchUp, saveBill } from '../../src/main/services/bills'
import { categoryViews, type Context } from '../../src/main/services/context'
import { addExpense } from '../../src/main/services/expenses'
import { addIncome, getIncomeMonth, removeIncome, removeSource, restoreIncome, restoreSource, saveSource, updateIncome } from '../../src/main/services/income'
import { monthSplit } from '../../src/main/services/plan'
import { exportCsv } from '../../src/main/services/reports'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { balances, budget, idOf, setup, view } from './helpers'

const [ADOBE, TEACHING, OTHER] = [1, 2, 3]
const done = <T>(r: Guarded<T>): T => {
  if (!r.done) throw new Error('asked for confirmation')
  return r.result
}
const add = (ctx: Context, amount: number, over: object = {}) =>
  done(addIncome(ctx, { sourceId: TEACHING, amount, rate: null, date: ctx.today, month: ctx.today.slice(0, 7), note: '', confirm: false, ...over }))
/** 20,000 for investments every month, with Savings and Other sharing what Food, Transport and Education leave. */
const modern = (today: string) =>
  budget(today, {
    categories: [
      { name: 'Food', kind: 'normal', percentBp: 3500, isDaily: true },
      { name: 'Transport', kind: 'normal', percentBp: 1000, isDaily: true },
      { name: 'Education', kind: 'normal', percentBp: 2000, isDaily: false },
      { name: 'Investments', kind: 'investment', percentBp: 0, isDaily: false, fixedAmount: 2_000_000 },
      { name: 'Savings', kind: 'savings', percentBp: 1750, isDaily: false, isAuto: true },
      { name: 'Other', kind: 'normal', percentBp: 1750, isDaily: false, isAuto: true },
      { name: 'Home', kind: 'bills', percentBp: 0, isDaily: false }
    ]
  })
const plan = (ctx: Context) => categoryViews(ctx, ctx.today.slice(0, 7)).map(({ id, name, kind, percentBp, isDaily, isAuto, fixedAmount }) => ({ id, name, kind, percentBp, isDaily, isAuto, fixedAmount }))
const invest = (ctx: Context, amount: number, over: object = {}) =>
  done(saveBudget(ctx, { categories: plan(ctx).map((c) => (c.name === 'Investments' ? { ...c, fixedAmount: amount } : c)), thisMonth: false, confirm: false, ...over }))

// 180,000 less 40,000 for bills and 20,000 for investments leaves 120,000.
const SPLIT = { Food: 4_200_000, Transport: 1_200_000, Education: 2_400_000, Investments: 2_000_000, Savings: 2_100_000, Other: 2_100_000 }

describe('several incomes in a month', () => {
  it('splits the total the same way whatever the order', () => {
    const orders = [[15_000_000, 3_000_000], [3_000_000, 15_000_000], [1, 17_999_998, 1], [6_000_001, 5_999_999, 6_000_000]]
    for (const order of orders) {
      const ctx = modern('2026-01-01')
      for (const amount of order) add(ctx, amount)
      expect(balances(ctx)).toEqual(SPLIT)
    }
  })

  it('keeps one result when the budget changes between two incomes', () => {
    const results = [[15_000_000, 3_000_000], [3_000_000, 15_000_000]].map(([a, b]) => {
      const ctx = modern('2026-01-01')
      add(ctx, a!)
      invest(ctx, 5_000_000)
      add(ctx, b!)
      return balances(ctx)
    })
    expect(results[0]).toEqual(SPLIT)
    expect(results[1]).toEqual(SPLIT)
  })

  it('totals each source, and turns dollars into rupees with the typed rate', () => {
    const ctx = modern('2026-01-05')
    add(ctx, 9_000_000)
    add(ctx, 20_050, { sourceId: ADOBE, rate: 302_500_000 })
    add(ctx, 500_000, { sourceId: OTHER })
    const month = getIncomeMonth(ctx, '2026-01')
    expect(month.sources.map((s) => [s.name, s.currency, s.total, s.lastRate])).toEqual([['Adobe Stock', 'USD', 6_065_125, 302_500_000], ['Teaching', null, 9_000_000, null], ['Other income', null, 500_000, null]])
    expect(month.total).toBe(15_565_125)
    expect(monthSplit(ctx, '2026-01').total).toBe(15_565_125)
    expect(month.sources[0]!.incomes[0]!.original).toEqual({ currency: 'USD', amount: 20_050, rate: 302_500_000 })
    expect(() => add(ctx, 100, { sourceId: ADOBE })).toThrow('exchange rate')
    expect(exportCsv(ctx, 'income')).toContain('2026-01-05,2026-01,Adobe Stock,60651.25,USD,200.50,302.500000,')
  })

  it('shows before and after for an edit, warns about overspending, and undoes a delete', () => {
    const ctx = modern('2026-01-01')
    const first = add(ctx, 15_000_000)
    const second = add(ctx, 3_000_000)
    expect(second.before.total).toBe(15_000_000)
    expect(second.after.categories.find((c) => c.name === 'Food')).toMatchObject({ amount: 4_200_000, percentBp: 3500 })
    addExpense(ctx, { amount: 4_000_000, categoryId: idOf(ctx, 'Food'), date: ctx.today, note: '' })
    expect(removeIncome(ctx, { id: second.id, confirm: false })).toMatchObject({ done: false, impact: { overspent: [{ name: 'Food', balance: -850_000 }] } })
    done(removeIncome(ctx, { id: second.id, confirm: true }))
    expect(view(ctx, 'Food').balance).toBe(-850_000)
    restoreIncome(ctx, second.id)
    expect(view(ctx, 'Food').balance).toBe(200_000)
    done(updateIncome(ctx, { id: first.id, sourceId: OTHER, amount: 16_000_000, rate: null, date: ctx.today, note: '', confirm: false }))
    expect(getIncomeMonth(ctx, '2026-01').sources.map((s) => s.total)).toEqual([0, 3_000_000, 16_000_000])
  })

  it('warns when a bill added later takes money that is already spent', () => {
    const ctx = modern('2026-01-01')
    add(ctx, 15_000_000)
    addExpense(ctx, { amount: 3_100_000, categoryId: idOf(ctx, 'Food'), date: ctx.today, note: '' })
    saveBill(ctx, { name: 'School', amount: 5_000_000, categoryId: idOf(ctx, 'Home'), dueDay: 28 })
    expect(addIncome(ctx, { sourceId: TEACHING, amount: 100, rate: null, date: ctx.today, month: '2026-01', note: '', confirm: false })).toMatchObject({ done: false, impact: { overspent: [{ name: 'Food' }] } })
    expect(getIncomeMonth(ctx, '2026-01').total).toBe(15_000_000)
  })

  it('manages sources', () => {
    const ctx = modern('2026-01-01')
    add(ctx, 1000)
    saveSource(ctx, { name: 'Rent', currency: null })
    expect(() => saveSource(ctx, { name: 'teaching', currency: null })).toThrow('already have')
    removeSource(ctx, TEACHING)
    expect(getIncomeMonth(ctx, '2026-01').sources.map((s) => [s.name, s.active])).toEqual([['Adobe Stock', true], ['Teaching', false], ['Other income', true], ['Rent', true]])
    expect(() => add(ctx, 1)).toThrow('no longer exists')
    restoreSource(ctx, TEACHING)
    add(ctx, 1)
    for (const id of [ADOBE, TEACHING, OTHER]) removeSource(ctx, id)
    expect(() => removeSource(ctx, 4)).toThrow('at least one')
  })
})

describe('fixed investments', () => {
  it('adds the same amount every month and keeps growing', () => {
    const ctx = modern('2026-01-01')
    add(ctx, 18_000_000)
    ctx.today = '2026-02-01'
    catchUp(ctx)
    add(ctx, 9_000_000)
    expect(balances(ctx)['Investments']).toBe(4_000_000)
  })

  it('comes after the bills when money is short', () => {
    const ctx = modern('2026-01-01')
    const { after } = add(ctx, 5_000_000)
    expect(after.first.map((f) => [f.name, f.amount, f.stillNeeded])).toEqual([['Rent', 3_500_000, 0], ['Internet', 500_000, 0], ['Investments', 1_000_000, 1_000_000]])
    expect(after).toMatchObject({ categories: [], shortfall: 1_000_000 })
  })

  it('changes from next month by default, also when that month already has income', () => {
    const ctx = modern('2026-01-30')
    add(ctx, 18_000_000)
    add(ctx, 18_000_000, { month: '2026-02' })
    expect(invest(ctx, 5_000_000).change).toBeNull()
    expect(balances(ctx)).toEqual(SPLIT)
    expect(monthSplit(ctx, '2026-02').first.find((f) => f.name === 'Investments')!.amount).toBe(5_000_000)
  })

  it('can change this month too, and Undo puts back exactly what was there', () => {
    const ctx = modern('2026-01-01')
    add(ctx, 18_000_000)
    invest(ctx, 3_000_000)
    const before = plan(ctx)
    const saved = done(saveBudget(ctx, { categories: before.filter((c) => c.name !== 'Education').map((c) => (c.name === 'Food' ? { ...c, percentBp: 5500 } : c)), thisMonth: true, confirm: false }))
    expect(saved.change!.after.first.find((f) => f.name === 'Investments')!.amount).toBe(3_000_000)
    expect(balances(ctx)['Food']).toBe(6_050_000)
    done(saveBudget(ctx, { categories: before, thisMonth: true, confirm: true, monthRules: saved.previous }))
    expect(balances(ctx)).toEqual(SPLIT)
    expect(plan(ctx)).toEqual(before)
  })

  it('refuses a fixed amount outside investments', () => {
    const ctx = modern('2026-01-01')
    expect(() => saveBudget(ctx, { categories: plan(ctx).map((c) => (c.name === 'Food' ? { ...c, fixedAmount: 5 } : c)), thisMonth: false, confirm: true })).toThrow('Only investments')
  })
})

describe('upgrading data from version 1', () => {
  const sql = readFileSync('tests/fixtures/version-1.sql', 'utf8')
  const expected = JSON.parse(readFileSync('tests/fixtures/version-1.json', 'utf8')) as { today: string; balances: Record<string, object>; bills: unknown[]; summary: string }
  /** Real data written by version 1, then upgraded. */
  const upgraded = (): Context => {
    const ctx = budget(expected.today)
    ctx.db.close()
    const dir = mkdtempSync(join(tmpdir(), 'pocketplan-'))
    const db = openDatabase(join(dir, 'old.db'), Buffer.alloc(32, 2))
    migrate(db, undefined, MIGRATIONS.slice(0, 1))
    db.exec(sql)
    migrate(db)
    return { db, today: expected.today }
  }
  const months = ['2026-01', '2026-02', '2026-03']
  const billRows = (ctx: Context) => months.map((m) => billsForMonth(ctx, m).map((b) => [b.name, b.status, b.amount, b.funded]))

  it('keeps every balance, bill and total', () => {
    const ctx = upgraded()
    expect(Object.fromEntries(months.map((m) => [m, balances(ctx, m)]))).toEqual(expected.balances)
    expect(billRows(ctx)).toEqual(expected.bills)
    expect(exportCsv(ctx, 'summary')).toBe(expected.summary)
    expect(getIncomeMonth(ctx, '2026-01').sources.find((s) => s.id === OTHER)!.total).toBe(18_333_334)
    expect(ctx.db.pragma('foreign_key_check')).toEqual([])
    ctx.db.close()
  })

  it('leaves this month alone when only the budget changes, and finished months on their old rules', () => {
    const ctx = upgraded()
    invest(ctx, 2_000_000, { categories: plan(ctx).map((c) => (c.name === 'Investments' ? { ...c, fixedAmount: 2_000_000, percentBp: 0 } : c.name === 'Food' ? { ...c, percentBp: c.percentBp + 1500 } : c)) })
    expect(balances(ctx, '2026-03')).toEqual(expected.balances['2026-03'])
    // Editing January without changing the amount gives January's numbers again.
    const [old] = getIncomeMonth(ctx, '2026-01').sources.flatMap((s) => s.incomes).filter((i) => i.note === 'Salary')
    done(updateIncome(ctx, { id: old!.id, sourceId: TEACHING, amount: old!.amount, rate: null, date: old!.date, note: 'Salary', confirm: false }))
    expect(balances(ctx, '2026-01')).toEqual(expected.balances['2026-01'])
    // This month moves to the new method with the rules it started with.
    add(ctx, 1_000_000)
    expect(monthSplit(ctx, '2026-03').categories.find((c) => c.name === 'Investments')).toMatchObject({ percentBp: 1500, amount: 1_800_001 })
    ctx.db.close()
  })

  it('can undo a change to this month back to the old split', () => {
    const ctx = upgraded()
    const before = plan(ctx)
    const saved = done(saveBudget(ctx, { categories: before.map((c) => (c.name === 'Investments' ? { ...c, percentBp: 0, fixedAmount: 100 } : c.name === 'Food' ? { ...c, percentBp: c.percentBp + 1500 } : c)), thisMonth: true, confirm: true }))
    expect(balances(ctx)).not.toEqual(expected.balances['2026-03'])
    done(saveBudget(ctx, { categories: before, thisMonth: true, confirm: true, monthRules: saved.previous }))
    expect(balances(ctx)).toEqual(expected.balances['2026-03'])
    ctx.db.close()
  })

  it('saves a restorable backup first, and changes nothing if that is impossible', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pocketplan-'))
    const folder = join(dir, 'backups')
    const first = new Vault(join(dir, 'data'), () => undefined, 2 ** 10)
    await first.create('correct horse', () => undefined)
    // Turn it into a version 1 database.
    first.db.pragma('foreign_keys = OFF')
    for (const name of first.db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").pluck().all() as string[]) first.db.exec(`DROP TABLE ${name}`)
    migrate(first.db, undefined, MIGRATIONS.slice(0, 1))
    first.db.exec(sql)
    first.lock()
    const blocked = join(dir, 'file')
    writeFileSync(blocked, '')
    const stuck = new Vault(join(dir, 'data'), () => backUpBeforeUpgrade(stuck, blocked, blocked), 2 ** 10)
    await expect(stuck.unlock({ password: 'correct horse' })).rejects.toThrow('nothing was changed')
    const vault = new Vault(join(dir, 'data'), () => backUpBeforeUpgrade(vault, blocked, folder), 2 ** 10)
    expect(await vault.unlock({ password: 'correct horse' })).toBe(true)
    expect(balances({ db: vault.db, today: expected.today })).toEqual(expected.balances['2026-03'])
    const [made] = listBackups(folder)
    expect(made!.name).toContain('before-upgrade')
    expect(readBackup(readFileSync(join(folder, made!.name))).database.length).toBeGreaterThan(0)
    vault.lock()
    rmSync(dir, { recursive: true, force: true })
  })
})

it('sets up with several sources at once', () => {
  const ctx = budget('2026-01-01', {
    sources: setup().sources.concat({ name: 'Adobe Stock', currency: 'USD', amount: 10_000, rate: 300_000_000 }, { name: 'Teaching', currency: null, amount: 12_000_000, rate: null }, { name: 'Other income', currency: null, amount: null, rate: null })
  })
  expect(getIncomeMonth(ctx, '2026-01')).toMatchObject({ total: 15_000_000, sources: [{ total: 3_000_000 }, { total: 12_000_000 }, { total: 0 }] })
})
