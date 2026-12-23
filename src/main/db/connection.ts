import Driver from 'better-sqlite3-multiple-ciphers'

export type Database = Driver.Database

/** Opens an encrypted database. Throws if the key is wrong. */
export function openDatabase(file: string, key: Buffer, options: { readonly?: boolean } = {}): Database {
  const db = new Driver(file, options)
  try {
    db.pragma("cipher='sqlcipher'")
    db.pragma(`key="x'${key.toString('hex')}'"`)
    // Fails here when the key does not match the file.
    db.prepare('SELECT count(*) FROM sqlite_master').get()
    // Temporary data stays in memory, so nothing readable reaches the disk.
    db.pragma('temp_store = MEMORY')
    db.pragma('foreign_keys = ON')
    if (!options.readonly) {
      // One plain journal keeps the database a single file that is safe to copy between transactions.
      db.pragma('journal_mode = DELETE')
      db.pragma('synchronous = FULL')
      db.pragma('secure_delete = ON')
    }
    return db
  } catch (error) {
    db.close()
    throw error
  }
}
