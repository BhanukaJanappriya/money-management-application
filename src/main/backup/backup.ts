import { createHash, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { LATEST_VERSION, schemaVersion } from '../db/migrations'
import { openDatabase } from '../db/connection'
import { UserError } from '../errors'
import { isKeyFile, type KeyFile } from '../security/keys'
import { openKeyFile, writeSafely, type Secret, type Vault } from '../security/vault'

/**
 * One backup file: a marker line, a line of JSON, then the encrypted database exactly as it is on disk.
 * It opens with the password or recovery key that was in use when it was made.
 */
const MARKER = 'POCKETPLAN-BACKUP-1\n'
const KEEP = 10
const AUTOMATIC = /^PocketPlan_auto_.*\.ppbackup$/

interface Header {
  createdAt: string
  size: number
  sha256: string
  keys: KeyFile
}

export interface Backup {
  createdAt: string
  keys: KeyFile
  database: Buffer
}

const hash = (data: Buffer): string => createHash('sha256').update(data).digest('hex')

function parts(file: Buffer): { header: Header; database: Buffer } {
  const damaged = (): never => {
    throw new UserError('This file is not a PocketPlan backup, or it is damaged. Nothing was changed.')
  }
  if (!file.subarray(0, MARKER.length).equals(Buffer.from(MARKER))) damaged()
  const end = file.indexOf(10, MARKER.length)
  if (end < 0) damaged()
  try {
    const header = JSON.parse(file.subarray(MARKER.length, end).toString('utf8')) as Header
    const database = file.subarray(end + 1)
    if (!isKeyFile(header.keys) || typeof header.createdAt !== 'string' || database.length !== header.size || hash(database) !== header.sha256) damaged()
    return { header, database }
  } catch {
    return damaged()
  }
}

export function readBackup(file: Buffer): Backup {
  const { header, database } = parts(file)
  return { createdAt: header.createdAt, keys: header.keys, database }
}

const stamp = (now: Date): string => {
  const pad = (n: number, size = 2): string => String(n).padStart(size, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(now.getHours())}-${pad(now.getMinutes())}-${pad(now.getSeconds())}-${pad(now.getMilliseconds(), 3)}`
}

export function listBackups(folder: string): { name: string; createdAt: string; automatic: boolean }[] {
  if (!existsSync(folder)) return []
  return readdirSync(folder)
    .filter((name) => /^PocketPlan_.*\.ppbackup$/.test(name))
    .map((name) => {
      const time = /(\d{4}-\d{2}-\d{2})_(\d{2})-(\d{2})-(\d{2})-\d{3}\.ppbackup$/.exec(name)
      return { name, createdAt: time ? `${time[1]}T${time[2]}:${time[3]}:${time[4]}` : '', automatic: AUTOMATIC.test(name) }
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.name.localeCompare(a.name))
}

/** Writes a backup and checks it by reading it back. Works while locked too, since the data is copied encrypted. */
export function writeBackup(vault: Vault, folder: string, type: 'auto' | 'manual' | 'before-restore' | 'before-upgrade', now = new Date()): string | null {
  const { database: source, keys } = vault.files
  const database = readFileSync(source)
  const header: Header = { createdAt: now.toISOString(), size: database.length, sha256: hash(database), keys: JSON.parse(readFileSync(keys, 'utf8')) as KeyFile }
  mkdirSync(folder, { recursive: true })
  const automatic = listBackups(folder).filter((b) => b.automatic)
  if (type === 'auto' && automatic[0]) {
    // Opening and closing without changes must not push out older, different backups.
    try {
      const newest = parts(readFileSync(join(folder, automatic[0].name))).header
      if (newest.sha256 === header.sha256 && JSON.stringify(newest.keys) === JSON.stringify(header.keys)) return null
    } catch {
      // The newest one is damaged, so write a good one.
    }
  }
  const name = `PocketPlan_${type}_${stamp(now)}.ppbackup`
  const target = join(folder, name)
  writeSafely(target, Buffer.concat([Buffer.from(MARKER), Buffer.from(`${JSON.stringify(header)}\n`), database]))
  parts(readFileSync(target))
  if (type === 'auto') for (const old of automatic.slice(KEEP - 1)) rmSync(join(folder, old.name), { force: true })
  return name
}

/** A normal backup, taken before older data is upgraded. Uses the second folder if the chosen one is missing, such as a USB drive. */
export function backUpBeforeUpgrade(vault: Vault, folder: string, spare: string): void {
  try {
    writeBackup(vault, folder, 'before-upgrade')
  } catch {
    try {
      writeBackup(vault, spare, 'before-upgrade')
    } catch (error) {
      throw new UserError(`Your data needs a small upgrade, but a backup could not be saved first, so nothing was changed. Please free some disk space and try again. (${(error as Error).message})`)
    }
  }
}

/** Checks a backup fully, copies the current data to a safety file, then switches over. Returns false for a wrong password. */
export async function restoreBackup(vault: Vault, backup: Backup, secret: Secret, safetyFolder: string): Promise<boolean> {
  const key = await openKeyFile(backup.keys, secret)
  if (!key) return false
  const trial = join(vault.root, `check-${randomBytes(4).toString('hex')}.tmp`)
  mkdirSync(vault.root, { recursive: true })
  writeFileSync(trial, backup.database)
  try {
    const db = openDatabase(trial, key, { readonly: true })
    try {
      if (schemaVersion(db) > LATEST_VERSION) throw new UserError('This backup was made by a newer version of PocketPlan. Please install the newest version first.')
      const healthy = db.pragma('integrity_check', { simple: true }) === 'ok' && (db.pragma('foreign_key_check') as unknown[]).length === 0
      const complete = db.prepare("SELECT count(*) FROM categories WHERE kind = 'savings'").pluck().get() === 1
      if (!healthy || !complete) throw new UserError('The data in this backup is damaged. Nothing was changed.')
    } finally {
      db.close()
    }
  } catch (error) {
    if (error instanceof UserError) throw error
    throw new UserError('The data in this backup could not be read. Nothing was changed.')
  } finally {
    rmSync(trial, { force: true })
  }
  if (vault.exists) writeBackup(vault, safetyFolder, 'before-restore')
  vault.replaceWith(backup.database, backup.keys, key)
  return true
}
