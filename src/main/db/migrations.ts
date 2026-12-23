import type { Database } from './connection'

/**
 * Numbered migrations. Never edit one that has been released: add a new one.
 * Amounts are integer cents, days are YYYY-MM-DD, months are YYYY-MM.
 */
const MIGRATIONS: readonly { version: number; sql: string }[] = [
  {
    version: 1,
    sql: `
CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
) STRICT;

CREATE TABLE categories (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('normal','savings','investment','bills')),
  percent_bp INTEGER NOT NULL DEFAULT 0 CHECK (percent_bp BETWEEN 0 AND 10000),
  is_daily INTEGER NOT NULL DEFAULT 0 CHECK (is_daily IN (0,1)),
  sort_order INTEGER NOT NULL DEFAULT 0,
  archived_month TEXT
) STRICT;
CREATE UNIQUE INDEX one_savings_category ON categories(kind) WHERE kind = 'savings';

CREATE TABLE fixed_bills (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK (amount > 0),
  category_id INTEGER NOT NULL REFERENCES categories(id),
  due_day INTEGER NOT NULL CHECK (due_day BETWEEN 1 AND 31),
  priority INTEGER NOT NULL,
  start_month TEXT NOT NULL,
  deleted_at TEXT
) STRICT;

CREATE TABLE bill_months (
  id INTEGER PRIMARY KEY,
  bill_id INTEGER NOT NULL REFERENCES fixed_bills(id),
  month TEXT NOT NULL,
  name TEXT NOT NULL,
  category_id INTEGER NOT NULL REFERENCES categories(id),
  priority INTEGER NOT NULL,
  amount INTEGER NOT NULL CHECK (amount >= 0),
  due_date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'reserved' CHECK (status IN ('reserved','paid','unpaid','skipped')),
  UNIQUE (bill_id, month)
) STRICT;

CREATE TABLE incomes (
  id INTEGER PRIMARY KEY,
  amount INTEGER NOT NULL CHECK (amount > 0),
  date TEXT NOT NULL,
  month TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  deleted_at TEXT
) STRICT;
CREATE INDEX incomes_month ON incomes(month);

-- The rules each income was split with, so past months never change.
CREATE TABLE income_shares (
  income_id INTEGER NOT NULL REFERENCES incomes(id) ON DELETE CASCADE,
  category_id INTEGER NOT NULL REFERENCES categories(id),
  percent_bp INTEGER NOT NULL,
  PRIMARY KEY (income_id, category_id)
) STRICT;
CREATE TABLE income_bills (
  income_id INTEGER NOT NULL REFERENCES incomes(id) ON DELETE CASCADE,
  bill_month_id INTEGER NOT NULL REFERENCES bill_months(id),
  target INTEGER NOT NULL CHECK (target >= 0),
  PRIMARY KEY (income_id, bill_month_id)
) STRICT;

CREATE TABLE allocations (
  id INTEGER PRIMARY KEY,
  income_id INTEGER NOT NULL REFERENCES incomes(id) ON DELETE CASCADE,
  category_id INTEGER REFERENCES categories(id),
  bill_month_id INTEGER REFERENCES bill_months(id),
  amount INTEGER NOT NULL CHECK (amount > 0),
  percent_bp INTEGER,
  CHECK ((category_id IS NULL) <> (bill_month_id IS NULL))
) STRICT;
CREATE INDEX allocations_income ON allocations(income_id);
CREATE INDEX allocations_bill_month ON allocations(bill_month_id);

CREATE TABLE expenses (
  id INTEGER PRIMARY KEY,
  amount INTEGER NOT NULL CHECK (amount >= 0),
  category_id INTEGER NOT NULL REFERENCES categories(id),
  date TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  bill_month_id INTEGER UNIQUE REFERENCES bill_months(id),
  deleted_at TEXT
) STRICT;
CREATE INDEX expenses_date ON expenses(date);

CREATE TABLE transfers (
  id INTEGER PRIMARY KEY,
  from_category_id INTEGER NOT NULL REFERENCES categories(id),
  to_category_id INTEGER REFERENCES categories(id),
  to_bill_month_id INTEGER REFERENCES bill_months(id),
  amount INTEGER NOT NULL CHECK (amount > 0),
  date TEXT NOT NULL,
  reason TEXT NOT NULL CHECK (reason IN ('manual','cover','bill')),
  -- A transfer made to cover one expense stops counting when that expense is deleted.
  expense_id INTEGER REFERENCES expenses(id),
  deleted_at TEXT,
  CHECK ((to_category_id IS NULL) <> (to_bill_month_id IS NULL)),
  CHECK (to_category_id IS NULL OR to_category_id <> from_category_id)
) STRICT;

CREATE TABLE goals (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  target_amount INTEGER NOT NULL CHECK (target_amount > 0),
  target_date TEXT NOT NULL,
  deleted_at TEXT
) STRICT;
CREATE TABLE goal_contributions (
  id INTEGER PRIMARY KEY,
  goal_id INTEGER NOT NULL REFERENCES goals(id),
  category_id INTEGER NOT NULL REFERENCES categories(id),
  -- Positive goes into the goal, negative comes back out.
  amount INTEGER NOT NULL CHECK (amount <> 0),
  date TEXT NOT NULL,
  deleted_at TEXT
) STRICT;

-- What happened to unspent money when each month ended.
CREATE TABLE month_closings (
  month TEXT PRIMARY KEY,
  policy TEXT NOT NULL CHECK (policy IN ('carry','savings'))
) STRICT;
`
  }
]

export const LATEST_VERSION = MIGRATIONS.at(-1)!.version

export function schemaVersion(db: Database): number {
  const exists = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'").get()
  if (!exists) return 0
  return db.prepare('SELECT coalesce(max(version), 0) FROM schema_migrations').pluck().get() as number
}

/** Applies missing migrations, each in its own transaction. `beforeUpgrade` runs once if real data is about to change. */
export function migrate(db: Database, beforeUpgrade?: (from: number) => void, list = MIGRATIONS): void {
  const from = schemaVersion(db)
  const latest = list.at(-1)!.version
  if (from > latest) throw new Error('This data was made by a newer version of PocketPlan. Please install the newest version.')
  if (from === latest) return
  if (from > 0) beforeUpgrade?.(from)
  db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL) STRICT')
  for (const migration of list) {
    if (migration.version <= from) continue
    db.transaction(() => {
      db.exec(migration.sql)
      db.prepare('INSERT INTO schema_migrations VALUES (?, ?)').run(migration.version, new Date().toISOString())
    })()
  }
}
