import { randomBytes } from 'node:crypto'
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeSync } from 'node:fs'
import { join } from 'node:path'
import { openDatabase, type Database } from '../db/connection'
import { migrate } from '../db/migrations'
import { UserError } from '../errors'
import { createKeys, isKeyFile, openWithPassword, openWithRecoveryKey, replacePassword, replaceRecoveryKey, type KeyFile } from './keys'

export type Secret = { password: string } | { recoveryKey: string }

/** Writes a file so that a crash leaves either the old version or the new one. */
export function writeSafely(file: string, data: string | Buffer): void {
  const temporary = `${file}.tmp`
  const handle = openSync(temporary, 'w')
  try {
    const bytes = Buffer.from(data as string)
    for (let done = 0; done < bytes.length; ) done += writeSync(handle, bytes, done)
    fsyncSync(handle)
  } finally {
    closeSync(handle)
  }
  renameSync(temporary, file)
}

export async function openKeyFile(keys: KeyFile, secret: Secret): Promise<Buffer | null> {
  return 'password' in secret ? openWithPassword(keys, secret.password) : openWithRecoveryKey(keys, secret.recoveryKey)
}

/**
 * The encrypted data folder. Each database lives in its own folder beside its key file,
 * and `current.json` names the one in use. Restoring switches that one small file,
 * so the database and its keys can never get mixed up.
 */
export class Vault {
  #db: Database | null = null
  #key: Buffer | null = null

  constructor(
    readonly root: string,
    /** Runs before older data is upgraded. If it throws, the data is left as it was. */
    private readonly beforeUpgrade: () => void,
    private readonly cost?: number
  ) {}

  get #folder(): string | null {
    const pointer = join(this.root, 'current.json')
    if (!existsSync(pointer)) return null
    const { folder } = JSON.parse(readFileSync(pointer, 'utf8')) as { folder: string }
    return join(this.root, folder)
  }

  get exists(): boolean {
    return this.#folder !== null
  }

  get unlocked(): boolean {
    return this.#db !== null
  }

  get db(): Database {
    if (!this.#db) throw new UserError('PocketPlan is locked.', 'locked')
    return this.#db
  }

  get files(): { database: string; keys: string } {
    const folder = this.#folder
    if (!folder) throw new UserError('There is no budget on this PC yet.')
    return { database: join(folder, 'pocketplan.db'), keys: join(folder, 'keys.json') }
  }

  readKeys(): KeyFile {
    const keys: unknown = JSON.parse(readFileSync(this.files.keys, 'utf8'))
    if (!isKeyFile(keys)) throw new UserError('The key file is damaged. Please restore a backup.')
    return keys
  }

  /** Creates the encrypted database and fills it. Nothing is kept if any step fails. */
  async create(password: string, fill: (db: Database) => void): Promise<string> {
    if (this.exists) throw new UserError('A budget already exists on this PC.')
    const { file, key, recoveryKey } = await createKeys(password, this.cost)
    this.#install(key, (folder) => {
      writeSafely(join(folder, 'keys.json'), JSON.stringify(file))
      const db = openDatabase(join(folder, 'pocketplan.db'), key)
      try {
        migrate(db)
        db.transaction(() => fill(db))()
      } finally {
        db.close()
      }
    })
    this.#open(key)
    return recoveryKey
  }

  async unlock(secret: Secret): Promise<boolean> {
    const key = await openKeyFile(this.readKeys(), secret)
    if (!key) return false
    this.#open(key)
    return true
  }

  lock(): void {
    this.#db?.close()
    this.#db = null
    this.#key?.fill(0)
    this.#key = null
  }

  async setPassword(password: string): Promise<void> {
    const key = this.#requireKey()
    writeSafely(this.files.keys, JSON.stringify(await replacePassword(this.readKeys(), key, password)))
  }

  async renewRecoveryKey(): Promise<string> {
    const { file, recoveryKey } = await replaceRecoveryKey(this.readKeys(), this.#requireKey())
    writeSafely(this.files.keys, JSON.stringify(file))
    return recoveryKey
  }

  /** Switches to restored data that has already been checked. */
  replaceWith(database: Buffer, keys: KeyFile, key: Buffer): void {
    const old = this.#folder
    this.lock()
    this.#install(key, (folder) => {
      writeSafely(join(folder, 'pocketplan.db'), database)
      writeSafely(join(folder, 'keys.json'), JSON.stringify(keys))
    })
    if (old) rmSync(old, { recursive: true, force: true })
    this.#open(key)
  }

  #requireKey(): Buffer {
    if (!this.#key) throw new UserError('PocketPlan is locked.', 'locked')
    return Buffer.from(this.#key)
  }

  #install(key: Buffer, build: (folder: string) => void): void {
    const name = `vault-${randomBytes(6).toString('hex')}`
    const folder = join(this.root, name)
    mkdirSync(folder, { recursive: true })
    try {
      build(folder)
      openDatabase(join(folder, 'pocketplan.db'), key, { readonly: true }).close()
      writeSafely(join(this.root, 'current.json'), JSON.stringify({ folder: name }))
    } catch (error) {
      rmSync(folder, { recursive: true, force: true })
      throw error
    }
  }

  #open(key: Buffer): void {
    this.lock()
    const { database } = this.files
    const db = openDatabase(database, key)
    try {
      migrate(db, this.beforeUpgrade)
    } catch (error) {
      db.close()
      throw error
    }
    this.#db = db
    this.#key = Buffer.from(key)
  }
}
