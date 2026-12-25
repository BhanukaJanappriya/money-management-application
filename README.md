# PocketPlan

An offline personal money manager for Windows 10 and 11.

Add each income as it arrives. PocketPlan totals the month, sets aside your fixed bills and investments, splits the rest across your categories by percentage, and tracks every expense against those amounts. Everything is stored in an encrypted database on your own PC. The app never goes online.

## What it does

- **Keeps your income sources apart.** Adobe Stock, Teaching and others each have their own total, and the month's total updates by itself. A source can be in another currency, such as US dollars: type the amount and the rate your bank gave you.
- **Splits your income.** Bills first, in order of importance, then a fixed amount for investments, then your percentages. Leftover cents go to Savings.
- **Balances the percentages for you.** Savings and Other are marked Auto, so they share whatever the other categories leave and the total stays at 100%.
- **Shows what is safe to spend today**, based on your daily spending categories and the days left in the month.
- **Records fixed bills for you** on the day they are due, even if the app was closed that day.
- **Quick expenses.** Press Ctrl+N on any screen.
- **Warns before a category goes over** and offers to move money from another one.
- **Goals** for savings and investments, with the amount needed each month.
- **Reports** with charts, a month summary and CSV export.
- **Private.** Password lock, automatic lock and encrypted backups.

### An example

Teaching pays 150,000 and Adobe Stock pays $100 at 300, so the total is 180,000. Rent of 35,000, internet of 5,000 and 10,000 for investments come off first, which leaves 130,000 to share out:

| Category | Share | Amount |
| --- | --- | --- |
| Food | 35% | 45,500 |
| Education | 20% | 26,000 |
| Transport | 10% | 13,000 |
| Savings | Auto, 17.5% | 22,750 |
| Other | Auto, 17.5% | 22,750 |

## Install

1. Build the installer as described below, or copy `PocketPlan Setup 1.0.0.exe` from another PC. No internet is needed to install or use it.
2. Run it. The installer is not signed with a paid certificate, so Windows may show "Windows protected your PC". Choose **More info**, then **Run anyway**.
3. Open PocketPlan and follow the setup: currency, password, categories, bills and your first income.

**Write down the recovery key shown during setup.** Without your password or that key, your data cannot be recovered by anyone.

## Everyday use

| Shortcut | Action |
| --- | --- |
| Ctrl+N | Add expense |
| Ctrl+I | Add income |
| Ctrl+1 to Ctrl+7 | Switch screen |
| Ctrl+L | Lock |

- **Changed your budget?** It starts next month, or choose **Use for this month too** to split this month again. Finished months never change.
- **Income sources** are on the Dashboard. Choose **Edit sources** to add, rename or remove one.
- **Was a bill different this month?** Use **Correct amount** in Bills. A cheaper bill sends the difference to Savings.
- **Date boxes** follow the date format in your Windows region settings.
- **Unspent money** stays in its category. Settings can move it to Savings instead.

## Backups

PocketPlan saves a backup each time you close it and keeps the last 10. It also saves one before a new version upgrades your data. They go to `Documents\PocketPlan Backups` unless you choose another folder in Settings. A folder on a USB drive also protects you if the PC breaks.

To restore, use **Settings, Restore a backup**, or the link on the first or lock screen. You need the password or recovery key from the time the backup was made. The file is checked first, and a safety copy of your current data is saved before anything is replaced.

Your data lives in `%APPDATA%\PocketPlan`. Uninstalling the app does not delete it.

## Development

Requires Node.js 22.12 or newer on Windows.

Development mode keeps its data in `%APPDATA%\PocketPlan Dev` and its backups in `Documents\PocketPlan Dev Backups`, so it never touches the budget in the installed app.

```
npm install
git config core.hooksPath .githooks
npm run dev
```

| Command | Purpose |
| --- | --- |
| `npm run typecheck` | Check types |
| `npm run lint` | Check code style |
| `npm test` | Unit and database tests |
| `npm run test:e2e` | Build the app and drive it with Playwright |
| `npm run dist` | Create the installer in `release/` |

If Electron is missing after installing, run `node node_modules/electron/install.js` once.

### How it is built

- `src/core` holds the money rules as pure functions, with no interface or database code.
- `src/main` is the Electron main process. Only it can reach the database, files and keys.
- `src/preload` is a small typed bridge. The interface runs sandboxed with context isolation.
- `src/renderer` is the React interface.
- `build/icon.ico` is the app icon, made from `build/icon-source.png`.
- `tests` holds unit, integration and end to end tests.

Money is always stored as whole cents. Balances are calculated from the recorded entries and never stored, so a correction to an old entry is always reflected everywhere.

### Security

- The database is encrypted with a random 256 bit key. That key is stored only in wrapped form, once with your password and once with your recovery key, using scrypt and AES-256-GCM.
- A strict Content Security Policy, a block on all outgoing requests and disabled host lookups keep the app offline.

## License

MIT. See [LICENSE](LICENSE).
