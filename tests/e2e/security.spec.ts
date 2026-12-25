import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, PASSWORD, quickExpense, setUp, test, unlock } from './app'

test('locks, refuses a wrong password and recovers with the key', async ({ pocket }) => {
  await pocket.open('2026-06-01')
  const key = await setUp(pocket)
  const { page } = pocket
  await page.keyboard.press('Control+l')
  await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible()
  await pocket.shot('19-lock')
  // Nothing can be read while locked, even by calling the bridge directly.
  const reply = await page.evaluate(() => (window as unknown as { pocketplan: { call: (m: string) => Promise<unknown> } }).pocketplan.call('dashboard.get'))
  expect(reply).toMatchObject({ ok: false, code: 'locked' })
  await page.getByLabel('Password').fill('wrong password')
  await page.keyboard.press('Enter')
  await expect(page.getByText('That password is not right')).toBeVisible()
  await page.getByRole('button', { name: 'I forgot my password' }).click()
  await page.getByLabel('Recovery key').fill(key.toLowerCase())
  await page.getByLabel('New password', { exact: true }).fill('another password')
  await page.getByLabel('New password again').fill('another password')
  await page.getByRole('button', { name: 'Set password and open' }).click()
  await expect(page.getByRole('heading', { name: 'Your categories' })).toBeVisible()
  await page.keyboard.press('Control+l')
  await unlock(page, 'another password')
})

test('backs up on close, restores a backup and stays offline', async ({ pocket }) => {
  await pocket.open('2026-06-01')
  await setUp(pocket)
  await pocket.close()
  const [backup] = readdirSync(pocket.backups)
  expect(backup).toMatch(/^PocketPlan_auto_.*\.ppbackup$/)

  await pocket.open('2026-06-01')
  const { page } = pocket
  await unlock(page)
  await quickExpense(page, '20,000', 'Food')
  const food = page.getByRole('listitem').filter({ hasText: 'Food' }).first()
  await expect(food).toContainText('15,000.00 left')
  await page.keyboard.press('Control+7')
  await pocket.shot('20-settings')
  await pocket.app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [path] })) as typeof dialog.showOpenDialog
  }, join(pocket.backups, backup!))
  await page.getByRole('button', { name: 'Restore', exact: true }).click()
  await page.getByRole('button', { name: 'Choose file' }).click()
  await page.getByLabel('Password of this backup').fill('nope nope')
  await page.getByRole('dialog').getByRole('button', { name: 'Restore' }).click()
  await expect(page.getByText('That password does not open this backup')).toBeVisible()
  await page.getByLabel('Password of this backup').fill(PASSWORD)
  await page.getByRole('dialog').getByRole('button', { name: 'Restore' }).click()
  await expect(page.getByText('Backup restored.')).toBeVisible()
  await page.keyboard.press('Control+1')
  await expect(food).toContainText('35,000.00 left')
  expect(readdirSync(pocket.backups).some((n) => n.includes('before-restore'))).toBe(true)

  await page.keyboard.press('Control+7')
  await page.getByLabel('Theme').selectOption('dark')
  await page.keyboard.press('Control+1')
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  await pocket.shot('21-dark')
  await page.keyboard.press('Control+6')
  await expect(page.locator('.recharts-bar-rectangle').first()).toBeVisible()
  await pocket.shot('22-dark-reports')

  const blocked = await page.evaluate(() => fetch('https://example.com').then(() => 'reached', () => 'blocked'))
  expect(blocked).toBe('blocked')
  expect(pocket.problems.splice(0).every((p) => p.includes('Content Security Policy') || p.includes('Fetch API'))).toBe(true)
})

test('locks by itself after inactivity', async ({ pocket }) => {
  await pocket.open('2026-06-01', { POCKETPLAN_MINUTE_MS: '10000' })
  await setUp(pocket)
  const { page } = pocket
  await page.keyboard.press('Control+7')
  await page.getByLabel('Lock by itself').selectOption('1')
  await expect(page.getByText('Saved.')).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible({ timeout: 30_000 })
})
