import { _electron, expect, test as base, type ElectronApplication, type Page } from '@playwright/test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export const PASSWORD = 'correct horse'

export interface Pocket {
  dir: string
  backups: string
  app: ElectronApplication
  page: Page
  problems: string[]
  /** Starts the app again, on another day if given. */
  open: (today: string, env?: Record<string, string>) => Promise<void>
  close: () => Promise<void>
  shot: (name: string) => Promise<void>
}

/** Every test gets its own data and backup folders, so real data is never touched. */
export const test = base.extend<{ pocket: Pocket }>({
  // eslint-disable-next-line no-empty-pattern
  pocket: async ({}, use) => {
    const dir = mkdtempSync(join(tmpdir(), 'pocketplan-e2e-'))
    const backups = join(dir, 'backups')
    mkdirSync(join(dir, 'user'))
    writeFileSync(join(dir, 'user', 'preferences.json'), JSON.stringify({ theme: 'light', backupFolder: backups }))
    let running = false
    const pocket: Pocket = {
      dir,
      backups,
      app: undefined as unknown as ElectronApplication,
      page: undefined as unknown as Page,
      problems: [],
      open: async (today, env = {}) => {
        pocket.app = await _electron.launch({ args: ['.', `--user-data-dir=${join(dir, 'user')}`], env: { ...(process.env as Record<string, string>), POCKETPLAN_TODAY: today, ...env } })
        running = true
        pocket.page = await pocket.app.firstWindow()
        pocket.page.on('console', (m) => ['error', 'warning'].includes(m.type()) && pocket.problems.push(m.text()))
        pocket.page.on('pageerror', (e) => pocket.problems.push(e.message))
        await pocket.page.getByRole('heading', { level: 1 }).waitFor()
      },
      close: async () => {
        await pocket.app.close()
        running = false
      },
      shot: async (name) => {
        const folder = process.env['SHOTS']
        if (folder) await pocket.page.screenshot({ path: join(folder, `${name}.png`) })
      }
    }
    await use(pocket)
    if (running) await pocket.app.close()
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 })
    // Includes anything the Content Security Policy had to block.
    expect(pocket.problems).toEqual([])
  }
})

export { expect }

export async function addBill(page: Page, index: number, name: string, amount: string, dueDay: string): Promise<void> {
  await page.getByRole('button', { name: 'Add a bill' }).click()
  const box = page.getByRole('group', { name: `Bill ${index}` })
  await box.getByLabel('Name').fill(name)
  await box.getByLabel('Amount').fill(amount)
  await box.getByLabel('Due day').selectOption(dueDay)
}

/**
 * Runs the wizard: 150,000 from Teaching, rent 35,000, internet 5,000 and 10,000 for investments, so 100,000 is shared out.
 * Food 35%, Transport 10%, Education 20%, then Savings and Other get 17.5% each by themselves. Returns the recovery key.
 */
export async function setUp({ page, shot }: Pocket): Promise<string> {
  const next = page.getByRole('button', { name: 'Continue' })
  await shot('01-welcome')
  await next.click()
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD)
  await page.getByLabel('Password again').fill(PASSWORD)
  await next.click()
  await page.getByLabel('Monthly amount for Investments').fill('10,000')
  await shot('02-categories')
  await next.click()
  await addBill(page, 1, 'Rent', '35,000', '5')
  await addBill(page, 2, 'Internet', '5000', '31')
  await shot('03-bills')
  await next.click()
  await page.getByLabel('Teaching').fill('150,000')
  await expect(page.getByTestId('income-total')).toHaveText('Rs\u00a0150,000.00')
  await shot('03b-income')
  await page.getByRole('button', { name: 'Finish setup' }).click()
  const key = (await page.getByTestId('recovery-key').textContent())!
  await shot('04-recovery')
  await page.getByLabel('I have written down').check()
  await next.click()
  await shot('05-ready')
  await page.getByRole('button', { name: 'Open my dashboard' }).click()
  await page.getByRole('navigation').waitFor()
  // Exact, because the setup summary also mentions "your categories".
  await page.getByRole('heading', { name: 'Your categories', exact: true }).waitFor()
  return key
}

export async function unlock(page: Page, password = PASSWORD): Promise<void> {
  await page.getByLabel('Password').fill(password)
  await page.getByRole('button', { name: 'Unlock' }).click()
  await page.getByRole('navigation').waitFor()
}

export async function quickExpense(page: Page, amount: string, category: string, note = ''): Promise<void> {
  await page.keyboard.press('Control+n')
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('How much?').fill(amount)
  await dialog.getByLabel('Category').selectOption({ label: category })
  await dialog.getByLabel('Note').fill(note)
  await page.keyboard.press('Enter')
}
