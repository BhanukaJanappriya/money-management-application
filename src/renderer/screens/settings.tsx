import { useState, type ReactNode } from 'react'
import { CURRENCIES } from '../../core/money'
import type { Settings as SettingsData, Theme } from '../../shared/api'
import { call } from '../api'
import { useApp, useData } from '../app-context'
import { PasswordInput, passwordProblem, RecoveryKey, RestoreBackup } from '../components/security'
import { Button, Confirm, Dialog, Field, Note, Page, Panel } from '../components/ui'

function Row({ title, about, children }: { title: string; about?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-b border-line py-3.5 last:border-0">
      <div className="min-w-56 flex-1">
        <h3 className="font-medium">{title}</h3>
        {about && <p className="max-w-prose text-sm text-soft">{about}</p>}
      </div>
      <div className="flex flex-wrap gap-2">{children}</div>
    </div>
  )
}

export function Settings() {
  const { status, act, toast, clearToasts, reloadStatus } = useApp()
  const settings = useData('settings.get')
  const backup = useData('backup.info')
  const [currency, setCurrency] = useState<string | null>(null)
  const [open, setOpen] = useState<'password' | 'recovery' | 'restore' | null>(null)
  if (!settings || !backup) return null

  const save = async (change: Partial<SettingsData>): Promise<void> => {
    const done = await act(() => call('settings.save', { ...settings, ...change }).then(() => true))
    if (!done) return
    toast('Saved.')
    if (change.currency) await reloadStatus()
  }
  const last = backup.files[0]
  return (
    <Page title="Settings">
      <Panel title="General">
        <div className="-my-3.5">
          <Row title="Theme">
            <select
              aria-label="Theme"
              className="input w-52"
              value={status.theme}
              onChange={(e) => void act(() => call('app.setTheme', { theme: e.target.value as Theme })).then(reloadStatus)}
            >
              <option value="system">Same as Windows</option>
              <option value="light">Light</option>
              <option value="dark">Dark</option>
            </select>
          </Row>
          <Row title="Currency" about="Changes how amounts are shown. It does not convert them.">
            <select aria-label="Currency" className="input w-52" value={settings.currency} onChange={(e) => setCurrency(e.target.value)}>
              {CURRENCIES.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.name} ({c.code})
                </option>
              ))}
            </select>
          </Row>
          <Row title="Unspent money at the end of a month" about="Applies when the current month ends. Finished months stay as they are.">
            <select aria-label="Unspent money" className="input w-52" value={settings.carryPolicy} onChange={(e) => void save({ carryPolicy: e.target.value as SettingsData['carryPolicy'] })}>
              <option value="carry">Stays in its category</option>
              <option value="savings">Moves to Savings</option>
            </select>
          </Row>
        </div>
      </Panel>
      <Panel title="Lock">
        <div className="-my-3.5">
          <Row title="Lock by itself" about="After no mouse or keyboard use in PocketPlan. It also locks when Windows sleeps or locks.">
            <select aria-label="Lock by itself" className="input w-52" value={settings.autoLockMinutes} onChange={(e) => void save({ autoLockMinutes: Number(e.target.value) })}>
              {[1, 5, 10, 30, 60].map((m) => (
                <option key={m} value={m}>
                  After {m} {m === 1 ? 'minute' : 'minutes'}
                </option>
              ))}
              <option value={0}>Never</option>
            </select>
          </Row>
          <Row title="Password">
            <Button onClick={() => setOpen('password')}>Change password</Button>
          </Row>
          <Row title="Recovery key" about="Lost yours, or think someone saw it? Make a new one. The old one stops working.">
            <Button onClick={() => setOpen('recovery')}>Make a new key</Button>
          </Row>
        </div>
      </Panel>
      <Panel title="Backup">
        {backup.lastError && (
          <div className="mb-3">
            <Note tone="over">{backup.lastError}</Note>
          </div>
        )}
        <div className="-my-3.5">
          <Row title="Backup folder" about={<span className="wrap-anywhere">{backup.folder}</span>}>
            <Button onClick={() => void act(() => call('backup.chooseFolder'))}>Choose folder</Button>
          </Row>
          <Row
            title="Back up now"
            about={`PocketPlan also backs up each time you close it and keeps the last 10. ${last ? `Latest: ${last.createdAt.replace('T', ' at ').slice(0, 19)}.` : 'No backup yet.'}`}
          >
            <Button onClick={() => void act(() => call('backup.now')).then((name) => name && toast(`Backup saved as ${name}`))}>Back up now</Button>
          </Row>
          <Row title="Restore a backup" about="Goes back to an earlier copy. Your current data is copied first.">
            <Button onClick={() => setOpen('restore')}>Restore</Button>
          </Row>
        </div>
      </Panel>
      <p className="text-sm text-soft">PocketPlan {status.version}. Everything stays on this PC. The app never goes online.</p>

      {currency && (
        <Confirm
          title={`Show amounts in ${currency}?`}
          action="Change currency"
          onClose={() => setCurrency(null)}
          onConfirm={() => {
            setCurrency(null)
            void save({ currency })
          }}
        >
          <p>Amounts are not converted. The digits stay the same and only the currency changes.</p>
          {CURRENCIES.find((c) => c.code === currency)!.decimals !== CURRENCIES.find((c) => c.code === settings.currency)!.decimals && (
            <Note tone="near">These currencies use a different number of decimals, so existing amounts will look 100 times larger or smaller.</Note>
          )}
        </Confirm>
      )}
      {open === 'password' && <ChangePassword onClose={() => setOpen(null)} />}
      {open === 'recovery' && <NewRecoveryKey onClose={() => setOpen(null)} />}
      {open === 'restore' && (
        <RestoreBackup
          replaces
          onClose={() => setOpen(null)}
          onDone={() => {
            setOpen(null)
            clearToasts()
            toast('Backup restored.')
            void reloadStatus()
          }}
        />
      )}
    </Page>
  )
}

function ChangePassword({ onClose }: { onClose: () => void }) {
  const { act, toast } = useApp()
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [again, setAgain] = useState('')
  const [errors, setErrors] = useState<{ current?: string; password?: string; again?: string }>({})
  const save = async (): Promise<void> => {
    const problems = passwordProblem(next, again)
    setErrors(problems)
    if (Object.keys(problems).length) return
    const done = await act(() => call('lock.changePassword', { current, next }))
    if (done === false) setErrors({ current: 'That is not your current password.' })
    if (!done) return
    toast('Password changed. Older backups still open with the old one.')
    onClose()
  }
  return (
    <Dialog title="Change password" onClose={onClose}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault()
          void save()
        }}
      >
        <Field label="Current password" error={errors.current}>{(ids) => <PasswordInput {...ids} focus value={current} onChange={setCurrent} />}</Field>
        <Field label="New password" hint="At least 8 characters." error={errors.password}>{(ids) => <PasswordInput {...ids} value={next} onChange={setNext} />}</Field>
        <Field label="New password again" error={errors.again}>{(ids) => <PasswordInput {...ids} value={again} onChange={setAgain} />}</Field>
        <div className="flex justify-end gap-2 pt-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button look="main" type="submit" disabled={!current}>
            Change password
          </Button>
        </div>
      </form>
    </Dialog>
  )
}

function NewRecoveryKey({ onClose }: { onClose: () => void }) {
  const { act } = useApp()
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [key, setKey] = useState<string | null>(null)
  if (key) {
    return (
      <Dialog title="Your new recovery key" onClose={onClose}>
        <RecoveryKey value={key} action="Done" onDone={onClose} />
      </Dialog>
    )
  }
  return (
    <Dialog title="Make a new recovery key" onClose={onClose}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault()
          void act(() => call('lock.newRecoveryKey', { password })).then((made) => (made ? setKey(made) : made === null && setError('That is not your password.')))
        }}
      >
        <Field label="Your password" error={error}>{(ids) => <PasswordInput {...ids} focus value={password} onChange={setPassword} />}</Field>
        <div className="flex justify-end gap-2 pt-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button look="main" type="submit" disabled={!password}>
            Make a new key
          </Button>
        </div>
      </form>
    </Dialog>
  )
}
