import { useEffect, useId, useRef, type ButtonHTMLAttributes, type ComponentType, type ReactNode } from 'react'
import { CircleAlert, CircleCheck, CircleDashed, CircleX, X } from 'lucide-react'
import type { Status } from '../../core/ledger'
import { useApp, type Money } from '../app-context'
import logo from '../assets/logo.png'

type Look = 'main' | 'plain' | 'quiet' | 'danger'
const LOOKS: Record<Look, string> = {
  main: 'bg-accent text-accent-ink font-semibold hover:brightness-110',
  plain: 'border border-control bg-panel text-ink font-medium hover:bg-sunken',
  quiet: 'text-ink font-medium hover:bg-sunken',
  danger: 'bg-over text-panel font-semibold hover:brightness-110'
}

export function Button({ look = 'plain', small, className = '', ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { look?: Look; small?: boolean; 'data-autofocus'?: string }) {
  return (
    <button
      type="button"
      {...rest}
      className={`inline-flex items-center justify-center gap-2 rounded-lg disabled:cursor-not-allowed disabled:opacity-50 ${small ? 'min-h-8 px-2.5 text-sm' : 'min-h-10 px-4'} ${LOOKS[look]} ${className}`}
    />
  )
}

export function IconButton({ label, icon: Icon, ...rest }: { label: string; icon: ComponentType<{ size?: number }> } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type="button" aria-label={label} title={label} {...rest} className="inline-flex size-9 shrink-0 items-center justify-center rounded-lg text-soft hover:bg-sunken hover:text-ink disabled:cursor-not-allowed disabled:opacity-40">
      <Icon size={17} />
    </button>
  )
}

export function Field({ label, hint, error, children }: { label: string; hint?: ReactNode; error?: string | null | undefined; children: (ids: { id: string; 'aria-describedby'?: string; 'aria-invalid'?: boolean }) => ReactNode }) {
  const id = useId()
  const about = `${id}-about`
  return (
    <div>
      <label htmlFor={id} className="mb-1 block font-medium">
        {label}
      </label>
      {children({ id, ...(hint || error ? { 'aria-describedby': about } : {}), ...(error ? { 'aria-invalid': true } : {}) })}
      {(error || hint) && (
        <p id={about} className={`mt-1 text-sm ${error ? 'text-over' : 'text-soft'}`}>
          {error || hint}
        </p>
      )}
    </div>
  )
}

export function MoneyInput({ money, value, onChange, ...rest }: { money: Money; value: string; onChange: (text: string) => void; id?: string; autoFocus?: boolean; 'aria-label'?: string }) {
  return (
    <span className="flex items-center rounded-lg border border-control bg-panel pl-3 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent">
      <span aria-hidden className="text-soft">
        {money.currency.symbol}
      </span>
      <input
        {...rest}
        value={value}
        onChange={(e) => onChange(e.target.value.replace(/[^\d.,\s]/g, ''))}
        inputMode="decimal"
        autoComplete="off"
        placeholder="0"
        className="money min-h-10 w-full min-w-0 rounded-lg bg-transparent px-2 outline-none"
      />
    </span>
  )
}

export function Dialog({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null)
  const heading = useId()
  useEffect(() => {
    const element = ref.current!
    if (!element.open) element.showModal()
    // React runs autofocus before the dialog opens, so the first marked field is focused again here.
    element.querySelector<HTMLElement>('[data-autofocus] input, input[data-autofocus], button[data-autofocus]')?.focus()
  }, [])
  return (
    <dialog
      ref={ref}
      aria-labelledby={heading}
      onCancel={(e) => {
        e.preventDefault()
        onClose()
      }}
      className={`m-auto max-h-[90vh] w-[calc(100%-2rem)] overflow-y-auto rounded-2xl border border-line bg-panel p-6 text-ink shadow-2xl ${wide ? 'max-w-2xl' : 'max-w-md'}`}
    >
      <div className="mb-4 flex items-start justify-between gap-4">
        <h2 id={heading} className="text-xl font-semibold">
          {title}
        </h2>
        <IconButton label="Close" icon={X} onClick={onClose} />
      </div>
      {children}
    </dialog>
  )
}

export function Confirm({ title, children, action, onConfirm, onClose, danger }: { title: string; children: ReactNode; action: string; onConfirm: () => void; onClose: () => void; danger?: boolean }) {
  return (
    <Dialog title={title} onClose={onClose}>
      <div className="space-y-2">{children}</div>
      <div className="mt-6 flex justify-end gap-2">
        <Button onClick={onClose}>Cancel</Button>
        <Button look={danger ? 'danger' : 'main'} onClick={onConfirm}>
          {action}
        </Button>
      </div>
    </Dialog>
  )
}

export function Panel({ title, action, children, className = '' }: { title?: string; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`rounded-xl border border-line bg-panel p-5 ${className}`}>
      {(title || action) && (
        <div className="mb-4 flex min-h-8 flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-semibold">{title}</h2>
          {action}
        </div>
      )}
      {children}
    </section>
  )
}

export function Page({ title, intro, actions, children }: { title: string; intro?: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <div className="mx-auto max-w-5xl px-8 py-7">
      <header className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">{title}</h1>
          {intro && <p className="mt-1 max-w-prose text-soft">{intro}</p>}
        </div>
        {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
      </header>
      <div className="space-y-5">{children}</div>
    </div>
  )
}

export function Empty({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  return (
    <div className="py-8 text-center">
      <p className="font-semibold">{title}</p>
      <p className="mx-auto mt-1 max-w-sm text-soft">{children}</p>
      {action && <div className="mt-4 flex justify-center">{action}</div>}
    </div>
  )
}

const STATUS: Record<Status, { label: string; icon: typeof CircleCheck; text: string; bar: string }> = {
  ok: { label: 'On track', icon: CircleCheck, text: 'text-accent', bar: 'bg-accent' },
  near: { label: 'Near limit', icon: CircleAlert, text: 'text-near', bar: 'bg-near-fill' },
  over: { label: 'Over', icon: CircleX, text: 'text-over', bar: 'bg-over' },
  empty: { label: 'No money yet', icon: CircleDashed, text: 'text-soft', bar: 'bg-control' }
}

export function StatusLabel({ status }: { status: Status }) {
  const { label, icon: Icon, text } = STATUS[status]
  return (
    <span className={`inline-flex items-center gap-1 text-sm font-medium whitespace-nowrap ${text}`}>
      <Icon size={15} aria-hidden /> {label}
    </span>
  )
}

export function Bar({ value, max, status, label }: { value: number; max: number; status: Status; label: string }) {
  const percent = max <= 0 ? (value > 0 ? 100 : 0) : Math.min(100, (value / max) * 100)
  return (
    <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(percent)} className="h-2 overflow-hidden rounded-full bg-sunken">
      <div className={`h-full rounded-full ${STATUS[status].bar}`} style={{ width: `${percent}%` }} />
    </div>
  )
}

export function Note({ tone = 'info', children }: { tone?: 'info' | 'near' | 'over'; children: ReactNode }) {
  const look = { info: 'bg-accent-soft text-ink', near: 'bg-near-soft text-ink', over: 'bg-over-soft text-ink' }[tone]
  return (
    <div role={tone === 'over' ? 'alert' : undefined} className={`flex gap-2.5 rounded-lg px-4 py-3 ${look}`}>
      {tone !== 'info' && <CircleAlert size={18} aria-hidden className={`mt-0.5 shrink-0 ${tone === 'over' ? 'text-over' : 'text-near'}`} />}
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  )
}

export function Toasts() {
  const { toasts, dismiss, act } = useApp()
  return (
    <div aria-live="polite" className="fixed right-6 bottom-6 z-10 flex w-96 max-w-[calc(100%-3rem)] flex-col gap-2">
      {toasts.map((t) => (
        <div key={t.id} role={t.tone === 'problem' ? 'alert' : 'status'} className="flex items-center gap-3 rounded-xl border border-line bg-panel py-2 pr-2 pl-4 shadow-lg">
          {t.tone === 'problem' ? <CircleX size={18} aria-hidden className="shrink-0 text-over" /> : <CircleCheck size={18} aria-hidden className="shrink-0 text-accent" />}
          <span className="flex-1 py-1">{t.text}</span>
          {t.undo && (
            <Button
              small
              onClick={() => {
                dismiss(t.id)
                void act(t.undo!)
              }}
            >
              Undo
            </Button>
          )}
          <IconButton label="Dismiss" icon={X} onClick={() => dismiss(t.id)} />
        </div>
      ))}
    </div>
  )
}

/** The app's icon and name. The name beside it already says what the picture is. */
export function Brand() {
  return (
    <p className="flex items-center gap-2 font-bold text-accent">
      <img src={logo} alt="" width={28} height={28} /> PocketPlan
    </p>
  )
}
