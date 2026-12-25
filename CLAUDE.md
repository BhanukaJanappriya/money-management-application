# PocketPlan project rules

Offline personal money manager for Windows. One user, one PC. Must feel simple for someone who has never budgeted.

## Hard constraints
- Fully offline. No network requests of any kind. Strict Content Security Policy, no CDN, web fonts, analytics or update checks.
- Windows 10 and 11, shipped as an .exe installer.
- Money is an integer in the smallest currency unit. Never use floating point for money.
- Default currency is LKR, one currency at a time. Changing it relabels amounts, it does not convert.

## Architecture
- `src/core`: pure business logic. No Electron, React, database or Node imports.
- `src/main`: Electron main process, the only place that touches the database and files.
- `src/preload`: typed bridge. contextIsolation on, nodeIntegration off, sandbox on.
- `src/shared`: types and zod input schemas used on both sides.
- `src/renderer`: React interface.
- Balances are always calculated from rows. Never store running totals.
- Database changes need a new numbered migration. Never edit a released one. Test it on `tests/fixtures`, which holds data written by older versions. A backup is saved before upgrading.

## Allocation rules
1. A month is split from its total income, so the order incomes are entered in never matters. Bills come first by priority, then fixed amounts (investments).
2. The remainder splits by percentage (must total exactly 100). Categories marked Auto (Savings and Other at first) share equally what the others leave. Shares round down, leftover cents go to Savings.
3. Income and allocations save in one transaction. Show what changed, with Undo.
4. Income below the bills: fund by priority, show the shortfall, percentage categories get nothing.
5. Any change to an income splits that month again with the rules saved for that month (`month_plans`), and warns if a category becomes overspent. Finished months split by version 1 keep the old income by income method (`services/plan.ts`).
6. Budget changes start next month. The user can choose to use them for this month too. Finished months never change.
7. Unspent money carries over in its category. A setting can move it to Savings instead. Overspending carries over too.
8. Overspending is allowed after a warning, with an offer to move money from another category.

## Income
- Every income belongs to a source. A source may have its own currency, such as USD. The user types the exchange rate, since the app is offline.
- `incomes.amount` is always in the budget's currency. The original amount, currency and rate (whole millionths) are kept beside it.
- Only one budget currency at a time. Other currencies exist only on incomes.

## Bills
- Logged automatically on the due date, or at the next unlock. Unique per (bill, month): never logged twice.
- Due day 29 to 31 falls on the last day of shorter months.
- A due bill without funding is still logged, marked "not covered". The next income that month covers it first.
- Money left from a cheaper or skipped bill goes to Savings. A dearer bill asks which category pays.

## Goals
- Contributions come from Savings or Investments, are transfers and never count as spending. They can be taken back.
- Safe to spend today = remaining balance of daily categories / days left including today, never below zero.

## Interface
- Plain language, no accounting jargon. Full keyboard use. Light and dark themes.
- Status uses colour plus an icon or label: on track, near limit (80%), over.
- Empty screens say what to do next. Destructive actions can be undone or ask first.

## Working method
- A milestone is done when type check, lint and tests pass and the app was run and its screens checked. Then commit, push and summarise.
- Commands: `npm run typecheck`, `npm run lint`, `npm test`, `npm run test:e2e`, `npm run dist`.

## Git rules
- Commit with the existing Git identity. Never change it. Stop and ask if it is missing.
- No co-author or generator lines, and no mention of AI tools in commit messages, branch names or pull requests.
- Commit messages never contain two hyphens in a row, an en dash or an em dash.
- Style: `feat: add monthly allocation engine`. Small logical commits.
- `.githooks/commit-msg` enforces this. Enable with `git config core.hooksPath .githooks`. Never bypass it.
- Push to origin main after each milestone. Never force push or rewrite pushed history.
- Never commit secrets, database files, backups or build output.
