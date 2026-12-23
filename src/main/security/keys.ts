import { createCipheriv, createDecipheriv, randomBytes, scrypt } from 'node:crypto'

/**
 * A random key encrypts the database. That key is stored twice, wrapped once by the
 * password and once by the recovery key, so either can open the data.
 */
interface Wrapped {
  salt: string
  n: number
  iv: string
  tag: string
  data: string
}

export interface KeyFile {
  version: 1
  password: Wrapped
  recovery: Wrapped
}

const DEFAULT_COST = 2 ** 17
const MAX_COST = 2 ** 20
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'

function derive(secret: string, salt: Buffer, n: number): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    scrypt(secret, salt, 32, { N: n, r: 8, p: 1, maxmem: 256 * n * 8 }, (error, key) => (error ? reject(error) : resolve(key)))
  )
}

async function wrap(key: Buffer, secret: string, cost: number): Promise<Wrapped> {
  const salt = randomBytes(16)
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', await derive(secret, salt, cost), iv)
  const data = Buffer.concat([cipher.update(key), cipher.final()])
  const text = (b: Buffer): string => b.toString('base64')
  return { salt: text(salt), n: cost, iv: text(iv), tag: text(cipher.getAuthTag()), data: text(data) }
}

/** Returns null when the secret is wrong or the file was changed. */
async function unwrap(wrapped: Wrapped, secret: string): Promise<Buffer | null> {
  if (!Number.isInteger(wrapped.n) || wrapped.n < 2 || wrapped.n > MAX_COST) return null
  const bytes = (s: string): Buffer => Buffer.from(s, 'base64')
  const wrappingKey = await derive(secret, bytes(wrapped.salt), wrapped.n)
  try {
    const decipher = createDecipheriv('aes-256-gcm', wrappingKey, bytes(wrapped.iv), { authTagLength: 16 })
    decipher.setAuthTag(bytes(wrapped.tag))
    const key = Buffer.concat([decipher.update(bytes(wrapped.data)), decipher.final()])
    return key.length === 32 ? key : null
  } catch {
    return null
  }
}

const cleanPassword = (password: string): string => password.normalize('NFKC')

/** Accepts lower case, spaces and the usual look-alike letters. */
export const cleanRecoveryKey = (text: string): string =>
  text.toUpperCase().replace(/[^0-9A-Z]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1')

/** 32 letters and digits, which is 160 random bits, in groups of four. */
export function newRecoveryKey(): string {
  const letters = Array.from(randomBytes(32), (b) => ALPHABET[b % 32]).join('')
  return letters.match(/.{4}/g)!.join('-')
}

export async function createKeys(password: string, cost = DEFAULT_COST): Promise<{ file: KeyFile; key: Buffer; recoveryKey: string }> {
  const key = randomBytes(32)
  const recoveryKey = newRecoveryKey()
  const file: KeyFile = {
    version: 1,
    password: await wrap(key, cleanPassword(password), cost),
    recovery: await wrap(key, cleanRecoveryKey(recoveryKey), cost)
  }
  return { file, key, recoveryKey }
}

export const openWithPassword = (file: KeyFile, password: string): Promise<Buffer | null> => unwrap(file.password, cleanPassword(password))
export const openWithRecoveryKey = (file: KeyFile, text: string): Promise<Buffer | null> => unwrap(file.recovery, cleanRecoveryKey(text))

export async function replacePassword(file: KeyFile, key: Buffer, password: string): Promise<KeyFile> {
  return { ...file, password: await wrap(key, cleanPassword(password), file.password.n) }
}

export async function replaceRecoveryKey(file: KeyFile, key: Buffer): Promise<{ file: KeyFile; recoveryKey: string }> {
  const recoveryKey = newRecoveryKey()
  return { file: { ...file, recovery: await wrap(key, cleanRecoveryKey(recoveryKey), file.recovery.n) }, recoveryKey }
}

export function isKeyFile(value: unknown): value is KeyFile {
  const wrapped = (w: unknown): boolean =>
    typeof w === 'object' && w !== null && typeof (w as Wrapped).n === 'number' &&
    (['salt', 'iv', 'tag', 'data'] as const).every((k) => typeof (w as Wrapped)[k] === 'string')
  const file = value as KeyFile | null
  return typeof file === 'object' && file !== null && file.version === 1 && wrapped(file.password) && wrapped(file.recovery)
}
