import { expect, it } from 'vitest'
import Database from 'better-sqlite3-multiple-ciphers'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

it('writes an encrypted file that needs the right key', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pocketplan-'))
  const file = join(dir, 'a.db')
  const open = (hex: string) => {
    const db = new Database(file)
    db.pragma("cipher='sqlcipher'")
    db.pragma(`key="x'${hex}'"`)
    return db
  }
  const right = open('ab'.repeat(32))
  right.exec("CREATE TABLE t(v TEXT); INSERT INTO t VALUES ('groceries-marker')")
  right.close()

  const bytes = readFileSync(file)
  expect(bytes.includes('SQLite format 3')).toBe(false)
  expect(bytes.includes('groceries-marker')).toBe(false)

  const wrong = open('cd'.repeat(32))
  expect(() => wrong.prepare('SELECT * FROM t').all()).toThrow()
  wrong.close()

  const again = open('ab'.repeat(32))
  expect(again.prepare('SELECT v FROM t').pluck().get()).toBe('groceries-marker')
  again.close()
  rmSync(dir, { recursive: true })
})
