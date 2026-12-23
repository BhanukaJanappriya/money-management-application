import { useState } from 'react'
import { Copy } from 'lucide-react'
import { call } from '../api'
import { useApp } from '../app-context'
import { Button, Dialog, Field, Note } from './ui'

export const passwordProblem = (password: string, again: string): { password?: string; again?: string } => ({
  ...(password.length < 8 ? { password: 'Use at least 8 characters.' } : {}),
  ...(password !== again ? { again: 'The two passwords are different.' } : {})
})

export function PasswordInput({ value, onChange, focus, ...ids }: { value: string; onChange: (text: string) => void; focus?: boolean; id: string }) {
  return <input {...ids} type="password" autoComplete="off" data-autofocus={focus ? '' : undefined} autoFocus={focus} className="input" maxLength={200} value={value} onChange={(e) => onChange(e.target.value)} />
}

export function RecoveryKey({ value, onDone, action }: { value: string; onDone: () => void; action: string }) {
  const [saved, setSaved] = useState(false)
  const [copied, setCopied] = useState(false)
  const copy = (): void => {
    // Works without the clipboard permission, which the app keeps blocked.
    const area = document.createElement('textarea')
    area.value = value
    const host = document.querySelector('dialog[open]') ?? document.body
    host.append(area)
    area.select()
    setCopied(document.execCommand('copy'))
    area.remove()
  }
  return (
    <div className="space-y-4">
      <p>If you forget your password, this key is the only other way in. Write it on paper and keep it somewhere safe, away from this PC.</p>
      <p data-testid="recovery-key" className="rounded-lg border border-line bg-sunken p-4 text-center font-mono text-lg leading-relaxed font-semibold tracking-wide select-all">
        {value}
      </p>
      <Button onClick={copy}>
        <Copy size={16} aria-hidden /> {copied ? 'Copied' : 'Copy'}
      </Button>
      <Note tone="near">You will not see this key again. Without your password or this key, your data cannot be recovered.</Note>
      <label className="flex items-center gap-2.5">
        <input type="checkbox" className="size-5 accent-accent" checked={saved} onChange={(e) => setSaved(e.target.checked)} />I have written down my recovery key
      </label>
      <div className="flex justify-end">
        <Button look="main" disabled={!saved} onClick={onDone}>
          {action}
        </Button>
      </div>
    </div>
  )
}

/** Picks a backup file, asks for its password and restores it. */
export function RestoreBackup({ replaces, onClose, onDone }: { replaces: boolean; onClose: () => void; onDone: () => void }) {
  const { act } = useApp()
  const [picked, setPicked] = useState<{ name: string; createdAt: string } | null>(null)
  const [secret, setSecret] = useState('')
  const [useKey, setUseKey] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const restore = async (): Promise<void> => {
    setBusy(true)
    setError(null)
    const result = await act(() => call('backup.restore', { secret, useRecoveryKey: useKey }))
    setBusy(false)
    if (result) onDone()
    else if (result === false) setError(useKey ? 'That recovery key does not open this backup.' : 'That password does not open this backup. Use the one you had when it was made.')
  }
  return (
    <Dialog title="Restore a backup" onClose={onClose}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault()
          void restore()
        }}
      >
        <p>{picked ? <>{picked.name}<span className="block text-soft">Made on {new Date(picked.createdAt).toLocaleString()}</span></> : 'Choose the backup file you want to go back to. It is checked before anything changes.'}</p>
        <Button onClick={() => void act(() => call('backup.pick')).then((file) => file && setPicked(file))}>{picked ? 'Choose another file' : 'Choose file'}</Button>
        {picked && (
          <>
            <Field label={useKey ? 'Recovery key' : 'Password of this backup'} error={error}>
              {(ids) => (useKey ? <input {...ids} className="input font-mono" autoComplete="off" value={secret} onChange={(e) => setSecret(e.target.value)} /> : <PasswordInput {...ids} value={secret} onChange={setSecret} />)}
            </Field>
            <button type="button" className="font-medium text-accent underline underline-offset-2" onClick={() => { setUseKey(!useKey); setSecret(''); setError(null) }}>
              {useKey ? 'Use the password instead' : 'Use the recovery key instead'}
            </button>
            {replaces && <Note tone="near">This replaces everything in PocketPlan now. A safety copy of your current data is saved to your backup folder first.</Note>}
          </>
        )}
        <div className="flex justify-end gap-2 pt-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button look="main" type="submit" disabled={!picked || !secret || busy}>
            {busy ? 'Checking' : 'Restore'}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}
