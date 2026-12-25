import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { Vault } from '../../src/main/security/vault'
import { LATEST_VERSION, migrate, schemaVersion } from '../../src/main/db/migrations'
import { openDatabase } from '../../src/main/db/connection'
import { cleanRecoveryKey, newRecoveryKey } from '../../src/main/security/keys'

const COST = 2 ** 10
let dir: string
let vault: Vault
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'pocketplan-'))
  vault = new Vault(dir, () => undefined, COST)
})
afterEach(() => {
  vault.lock()
  rmSync(dir, { recursive: true, force: true })
})

const fill = (db: Vault['db']): void => {
  db.prepare("INSERT INTO settings VALUES ('marker', 'secret-groceries')").run()
}
const marker = (v: Vault): unknown => v.db.prepare("SELECT value FROM settings WHERE key = 'marker'").pluck().get()

describe('vault', () => {
  it('keeps data after closing and reopening', async () => {
    await vault.create('correct horse', fill)
    vault.lock()
    expect(() => vault.db).toThrow('locked')
    const again = new Vault(dir, () => undefined, COST)
    expect(await again.unlock({ password: 'correct horse' })).toBe(true)
    expect(marker(again)).toBe('secret-groceries')
    again.lock()
  })

  it('refuses a wrong password and a wrong recovery key', async () => {
    await vault.create('correct horse', fill)
    vault.lock()
    expect(await vault.unlock({ password: 'Correct horse' })).toBe(false)
    expect(await vault.unlock({ recoveryKey: newRecoveryKey() })).toBe(false)
    expect(vault.unlocked).toBe(false)
  })

  it('writes nothing readable to disk', async () => {
    await vault.create('correct horse', fill)
    const folder = readdirSync(dir).find((n) => n.startsWith('vault-'))!
    for (const name of readdirSync(join(dir, folder))) {
      const bytes = readFileSync(join(dir, folder, name))
      for (const text of ['secret-groceries', 'SQLite format 3', 'correct horse']) expect(bytes.includes(text)).toBe(false)
    }
  })

  it('opens with the recovery key and sets a new password', async () => {
    const recoveryKey = await vault.create('correct horse', fill)
    expect(recoveryKey).toMatch(/^([0-9A-Z]{4}-){7}[0-9A-Z]{4}$/)
    vault.lock()
    expect(await vault.unlock({ recoveryKey: recoveryKey.toLowerCase().replaceAll('-', ' ') })).toBe(true)
    await vault.setPassword('brand new one')
    vault.lock()
    expect(await vault.unlock({ password: 'correct horse' })).toBe(false)
    expect(await vault.unlock({ password: 'brand new one' })).toBe(true)
    expect(marker(vault)).toBe('secret-groceries')
  })

  it('replaces the recovery key', async () => {
    const old = await vault.create('correct horse', fill)
    const fresh = await vault.renewRecoveryKey()
    vault.lock()
    expect(await vault.unlock({ recoveryKey: old })).toBe(false)
    expect(await vault.unlock({ recoveryKey: fresh })).toBe(true)
  })

  it('leaves nothing behind when setup fails', async () => {
    await expect(vault.create('correct horse', () => { throw new Error('stop') })).rejects.toThrow('stop')
    expect(vault.exists).toBe(false)
    expect(readdirSync(dir)).toEqual([])
  })

  it('reads look-alike letters in a recovery key', () => {
    expect(cleanRecoveryKey('oil0-abcd')).toBe('0110ABCD')
  })
})

describe('migrations', () => {
  const key = Buffer.alloc(32, 7)

  it('runs once and records the version', () => {
    const db = openDatabase(join(dir, 'a.db'), key)
    migrate(db)
    migrate(db)
    expect(schemaVersion(db)).toBe(LATEST_VERSION)
    expect(db.prepare('SELECT count(*) FROM schema_migrations').pluck().get()).toBe(LATEST_VERSION)
    db.close()
  })

  it('takes a copy first and keeps old data when upgrading', () => {
    const db = openDatabase(join(dir, 'a.db'), key)
    const v1 = { version: 1, sql: 'CREATE TABLE a(x); INSERT INTO a VALUES (1)' }
    migrate(db, undefined, [v1])
    const copied: number[] = []
    migrate(db, (from) => copied.push(from), [v1, { version: 2, sql: 'ALTER TABLE a ADD COLUMN y' }])
    expect(copied).toEqual([1])
    expect(db.prepare('SELECT x, y FROM a').get()).toEqual({ x: 1, y: null })
    db.close()
  })

  it('undoes a migration that fails half way, and refuses newer data', () => {
    const db = openDatabase(join(dir, 'a.db'), key)
    const v1 = { version: 1, sql: 'CREATE TABLE a(x)' }
    migrate(db, undefined, [v1])
    expect(() => migrate(db, undefined, [v1, { version: 2, sql: 'CREATE TABLE b(x); BROKEN' }])).toThrow()
    expect(schemaVersion(db)).toBe(1)
    expect(db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'b'").get()).toBeUndefined()
    db.prepare("INSERT INTO schema_migrations VALUES (99, '')").run()
    expect(() => migrate(db)).toThrow('newer version')
    db.close()
  })

  it('stops the same bill being recorded twice for one month', () => {
    const db = openDatabase(join(dir, 'a.db'), key)
    migrate(db)
    db.exec(`INSERT INTO categories(id, name, kind) VALUES (1, 'Home', 'bills');
      INSERT INTO fixed_bills VALUES (1, 'Rent', 100, 1, 5, 1, '2026-01', NULL)`)
    const add = db.prepare("INSERT INTO bill_months(bill_id, month, name, category_id, priority, amount, due_date) VALUES (1, '2026-01', 'Rent', 1, 1, 100, '2026-01-05')")
    add.run()
    expect(() => add.run()).toThrow('UNIQUE')
    expect(() => db.exec('INSERT INTO expenses(amount, category_id, date) VALUES (1, 42, "2026-01-01")')).toThrow()
    expect(existsSync(join(dir, 'a.db'))).toBe(true)
    db.close()
  })
})
