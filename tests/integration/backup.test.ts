import { afterEach, beforeEach, expect, it } from 'vitest'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { listBackups, readBackup, restoreBackup, writeBackup } from '../../src/main/backup/backup'
import { Vault } from '../../src/main/security/vault'
import { createBudget } from '../../src/main/services/budget'
import { addExpense } from '../../src/main/services/expenses'
import { balances, idOf, setup } from './helpers'

const COST = 2 ** 10
let dir: string, folder: string, vault: Vault, recoveryKey: string
const ctx = (v = vault) => ({ db: v.db, today: '2026-01-04' })
const spend = (amount: number) => addExpense(ctx(), { amount, categoryId: idOf(ctx(), 'Food'), date: '2026-01-04', note: '' })

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'pocketplan-'))
  folder = join(dir, 'backups')
  vault = new Vault(join(dir, 'data'), () => undefined, COST)
  recoveryKey = await vault.create('correct horse', (db) => createBudget({ db, today: '2026-01-04' }, setup({ sources: [{ name: 'Salary', currency: null, amount: 15_000_000, rate: null }] })))
})
afterEach(() => {
  vault.lock()
  rmSync(dir, { recursive: true, force: true })
})

it('restores earlier data and keeps a safety copy of the current data', async () => {
  const file = join(folder, writeBackup(vault, folder, 'manual')!)
  spend(850_000)
  await vault.setPassword('changed later')
  const backup = readBackup(readFileSync(file))
  expect(await restoreBackup(vault, backup, { password: 'changed later' }, folder)).toBe(false)
  expect(balances(ctx())['Food']).toBe(3_000_000)
  expect(await restoreBackup(vault, backup, { password: 'correct horse' }, folder)).toBe(true)
  expect(balances(ctx())['Food']).toBe(3_850_000)
  // The safety copy holds what was there before, with the newer password.
  const safety = listBackups(folder).find((b) => b.name.includes('before-restore'))!
  await restoreBackup(vault, readBackup(readFileSync(join(folder, safety.name))), { password: 'changed later' }, folder)
  expect(balances(ctx())['Food']).toBe(3_000_000)
  expect(readdirSync(join(dir, 'data')).filter((n) => n.startsWith('vault-'))).toHaveLength(1)
})

it('restores on a new PC with the recovery key, and survives reopening', async () => {
  const file = readFileSync(join(folder, writeBackup(vault, folder, 'manual')!))
  const other = new Vault(join(dir, 'other'), () => undefined, COST)
  expect(await restoreBackup(other, readBackup(file), { recoveryKey }, folder)).toBe(true)
  other.lock()
  expect(await other.unlock({ password: 'correct horse' })).toBe(true)
  expect(balances(ctx(other))['Food']).toBe(3_850_000)
  other.lock()
})

it('refuses damaged and foreign files and leaves the data alone', async () => {
  const good = readFileSync(join(folder, writeBackup(vault, folder, 'manual')!))
  const flipped = Buffer.from(good)
  flipped[flipped.length - 100]! ^= 1
  for (const bad of [flipped, good.subarray(0, -1), Buffer.from('hello'), Buffer.alloc(0)]) expect(() => readBackup(bad)).toThrow('damaged')
  // A file whose checksum was redone but whose data was changed is caught by the encryption itself.
  const backup = readBackup(good)
  const database = Buffer.from(backup.database)
  database[database.length - 100]! ^= 1
  await expect(restoreBackup(vault, { ...backup, database }, { password: 'correct horse' }, folder)).rejects.toThrow('Nothing was changed')
  expect(balances(ctx())['Food']).toBe(3_850_000)
})

it('keeps the last 10 automatic backups and skips ones without changes', () => {
  writeBackup(vault, folder, 'manual')
  for (let i = 0; i < 13; i++) {
    spend(100 + i)
    expect(writeBackup(vault, folder, 'auto', new Date(2026, 0, 1, 10, i))).not.toBeNull()
  }
  expect(writeBackup(vault, folder, 'auto')).toBeNull()
  const all = listBackups(folder)
  expect(all.filter((b) => b.automatic)).toHaveLength(10)
  expect(all.filter((b) => !b.automatic)).toHaveLength(1)
  expect(all.find((b) => b.automatic)!.createdAt).toBe('2026-01-01T10:12:00')
})

it('contains nothing readable, and works while locked', () => {
  vault.lock()
  const file = readFileSync(join(folder, writeBackup(vault, folder, 'auto')!))
  for (const text of ['Food', 'Rent', 'SQLite format 3', 'correct horse', recoveryKey]) expect(file.includes(text)).toBe(false)
  writeFileSync(join(folder, 'unrelated.txt'), 'x')
  expect(listBackups(folder)).toHaveLength(1)
})
