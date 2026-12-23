import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { onTestFinished } from 'vitest'
import type { Input } from '../../src/shared/api'
import { openDatabase } from '../../src/main/db/connection'
import { migrate } from '../../src/main/db/migrations'
import { createBudget } from '../../src/main/services/budget'
import { categoryViews, currentMonth, type Context } from '../../src/main/services/context'

export const setup = (over: Partial<Input<'setup.create'>> = {}): Input<'setup.create'> => ({
  currency: 'LKR',
  password: 'correct horse',
  categories: [
    { name: 'Food', kind: 'normal', percentBp: 3500, isDaily: true },
    { name: 'Transport', kind: 'normal', percentBp: 1000, isDaily: true },
    { name: 'Education', kind: 'normal', percentBp: 2000, isDaily: false },
    { name: 'Investments', kind: 'investment', percentBp: 1500, isDaily: false },
    { name: 'Savings', kind: 'savings', percentBp: 1000, isDaily: false },
    { name: 'Other', kind: 'normal', percentBp: 1000, isDaily: false },
    { name: 'Home', kind: 'bills', percentBp: 0, isDaily: false }
  ],
  bills: [
    { name: 'Rent', amount: 3_500_000, categoryIndex: 6, dueDay: 5, startMonth: '2026-01' },
    { name: 'Internet', amount: 500_000, categoryIndex: 6, dueDay: 31, startMonth: '2026-01' }
  ],
  income: null,
  ...over
})

/** A fresh encrypted budget on the given day. Change `ctx.today` to travel in time. */
export function budget(today: string, over: Partial<Input<'setup.create'>> = {}): Context {
  const dir = mkdtempSync(join(tmpdir(), 'pocketplan-'))
  const db = openDatabase(join(dir, 'a.db'), Buffer.alloc(32, 1))
  onTestFinished(() => {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  })
  migrate(db)
  const ctx = { db, today }
  createBudget(ctx, setup(over))
  return ctx
}

export const idOf = (ctx: Context, name: string): number => ctx.db.prepare('SELECT id FROM categories WHERE name = ?').pluck().get(name) as number
export const view = (ctx: Context, name: string, month = currentMonth(ctx)) => categoryViews(ctx, month).find((c) => c.name === name)!
export const balances = (ctx: Context, month = currentMonth(ctx)) => Object.fromEntries(categoryViews(ctx, month).filter((c) => c.kind !== 'bills').map((c) => [c.name, c.balance]))
