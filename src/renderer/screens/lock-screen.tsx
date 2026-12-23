import { useState } from 'react'
import { call } from '../api'
import { useApp } from '../app-context'
import { PasswordInput, passwordProblem, RestoreBackup } from '../components/security'
import { Button, Field, Toasts } from '../components/ui'

export function LockScreen() {
  const { act, reloadStatus } = useApp()
  const [mode, setMode] = useState<'password' | 'recovery'>('password')
  const [restoring, setRestoring] = useState(false)
  const [password, setPassword] = useState('')
  const [key, setKey] = useState('')
  const [again, setAgain] = useState('')
  const [errors, setErrors] = useState<{ password?: string; again?: string; key?: string }>({})
  const [busy, setBusy] = useState(false)

  const submit = async (): Promise<void> => {
    if (mode === 'recovery') {
      const problems = passwordProblem(password, again)
      setErrors(problems)
      if (Object.keys(problems).length) return
    }
    setBusy(true)
    const open = await act(() => (mode === 'password' ? call('lock.unlock', { password }) : call('lock.recover', { recoveryKey: key, newPassword: password })))
    setBusy(false)
    if (open) await reloadStatus()
    else if (open === false) {
      setErrors(mode === 'password' ? { password: 'That password is not right. Please try again.' } : { key: 'That recovery key is not right. Check each group of four.' })
      if (mode === 'password') setPassword('')
    }
  }
  const switchTo = (next: typeof mode): void => {
    setMode(next)
    setPassword('')
    setErrors({})
  }
  const link = 'font-medium text-accent underline underline-offset-2'
  return (
    <main className="flex h-full items-center justify-center overflow-y-auto p-6">
      <form
        className="w-full max-w-sm space-y-4 rounded-2xl border border-line bg-panel p-8"
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
      >
        <div>
          <p className="font-bold text-accent">PocketPlan</p>
          <h1 className="text-2xl font-semibold">{mode === 'password' ? 'Welcome back' : 'Set a new password'}</h1>
        </div>
        {mode === 'password' ? (
          <Field label="Password" error={errors.password}>{(ids) => <PasswordInput {...ids} focus value={password} onChange={setPassword} />}</Field>
        ) : (
          <>
            <Field label="Recovery key" error={errors.key}>{(ids) => <textarea {...ids} autoFocus rows={2} className="input font-mono" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} />}</Field>
            <Field label="New password" hint="At least 8 characters." error={errors.password}>{(ids) => <PasswordInput {...ids} value={password} onChange={setPassword} />}</Field>
            <Field label="New password again" error={errors.again}>{(ids) => <PasswordInput {...ids} value={again} onChange={setAgain} />}</Field>
          </>
        )}
        <Button look="main" type="submit" className="w-full" disabled={busy || !password || (mode === 'recovery' && !key)}>
          {busy ? 'Opening' : mode === 'password' ? 'Unlock' : 'Set password and open'}
        </Button>
        <div className="flex flex-wrap justify-between gap-2 text-sm">
          <button type="button" className={link} onClick={() => switchTo(mode === 'password' ? 'recovery' : 'password')}>
            {mode === 'password' ? 'I forgot my password' : 'Use my password'}
          </button>
          <button type="button" className={link} onClick={() => setRestoring(true)}>
            Restore a backup
          </button>
        </div>
      </form>
      {restoring && <RestoreBackup replaces onClose={() => setRestoring(false)} onDone={() => void reloadStatus()} />}
      <Toasts />
    </main>
  )
}
