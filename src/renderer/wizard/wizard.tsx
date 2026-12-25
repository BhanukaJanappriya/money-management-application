import { useMemo, useState, type ReactNode } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { addMonths, monthName, monthOf } from '../../core/dates'
import { convertMoney, CURRENCIES, currencyOf, sum } from '../../core/money'
import type { MonthSplit } from '../../shared/api'
import { call } from '../api'
import { moneyFor, useApp } from '../app-context'
import { BudgetEditor, draftProblem, newKey, rowInput, settle, type DraftCategory } from '../components/budget-editor'
import { ReceivedInput, readRate, SplitList } from '../components/income'
import { PasswordInput, passwordProblem, RecoveryKey, RestoreBackup } from '../components/security'
import { Brand, Button, Field, IconButton, MoneyInput, Note, Toasts } from '../components/ui'

interface DraftBill {
  key: string
  name: string
  amount: string
  category: string
  dueDay: number
  startsNext: boolean
}

const starter = (): DraftCategory[] =>
  settle((
    [
      ['Food', 'normal', '35', true],
      ['Transport', 'normal', '10', true],
      ['Education', 'normal', '20', false],
      ['Investments', 'investment', '0', false],
      ['Savings', 'savings', '0', false],
      ['Other', 'normal', '0', true],
      ['Home and bills', 'bills', '0', false]
    ] as const
  ).map(([name, kind, percent, isDaily]) => ({ key: newKey(), name, kind, percent, isDaily, isAuto: name === 'Savings' || name === 'Other', fixed: '' })))

interface DraftSource {
  name: string
  currency: string | null
  amount: string
  rate: string
}

const STEPS = ['Welcome', 'Password', 'Categories', 'Fixed bills', 'Income', 'Recovery key', 'Ready']

export function Wizard({ onDone }: { onDone: () => void }) {
  const { status, act } = useApp()
  const [step, setStep] = useState(0)
  const [currency, setCurrency] = useState('LKR')
  const [password, setPassword] = useState('')
  const [again, setAgain] = useState('')
  const [rows, setRows] = useState(starter)
  const [bills, setBills] = useState<DraftBill[]>([])
  const [sources, setSources] = useState<DraftSource[]>([
    { name: 'Adobe Stock', currency: 'USD', amount: '', rate: '' },
    { name: 'Teaching', currency: null, amount: '', rate: '' },
    { name: 'Other income', currency: null, amount: '', rate: '' }
  ])
  const [tried, setTried] = useState(false)
  const [busy, setBusy] = useState(false)
  const [restoring, setRestoring] = useState(false)
  const [result, setResult] = useState<{ recoveryKey: string; split: MonthSplit | null } | null>(null)
  const money = useMemo(() => moneyFor(currency), [currency])
  const month = monthOf(status.today)

  const setBill = (key: string, change: Partial<DraftBill>): void => setBills(bills.map((b) => (b.key === key ? { ...b, ...change } : b)))
  const groupKey = rows.find((r) => r.kind === 'bills')?.key ?? rows[0]!.key
  const categoryOf = (b: DraftBill): string => (rows.some((r) => r.key === b.category) ? b.category : groupKey)
  const passwordErrors = tried ? passwordProblem(password, again) : {}
  const badBill = bills.some((b) => !b.name.trim() || !money.parse(b.amount))

  /** Each source as it will be saved, with its worth in the budget's currency. */
  const received = sources.map((s) => {
    const from = s.currency === currency ? null : s.currency
    const amount = (from === null ? money : moneyFor(from)).parse(s.amount)
    const rate = from === null ? null : readRate(s.rate)
    const worth = !amount ? 0 : from === null ? amount : rate ? convertMoney(amount, currencyOf(from), rate, money.currency) : 0
    return { name: s.name, currency: from, amount: amount || null, rate, worth, bad: s.amount !== '' && worth === 0 }
  })
  const incomeTotal = sum(received.map((r) => r.worth))

  const create = async (skipIncome: boolean): Promise<void> => {
    if (!skipIncome && (incomeTotal === 0 || received.some((r) => r.bad))) return setTried(true)
    setBusy(true)
    const made = await act(() =>
      call('setup.create', {
        currency,
        password,
        categories: rows.map((r) => rowInput(r, money)),
        bills: bills.map((b) => ({
          name: b.name,
          amount: money.parse(b.amount)!,
          categoryIndex: rows.findIndex((r) => r.key === categoryOf(b)),
          dueDay: b.dueDay,
          startMonth: b.startsNext ? addMonths(month, 1) : month
        })),
        sources: received.map(({ name, currency: from, amount, rate }) => ({ name, currency: from, amount: skipIncome ? null : amount, rate }))
      })
    )
    setBusy(false)
    if (made) {
      setResult(made)
      setPassword('')
      setAgain('')
      setStep(5)
    }
  }
  const next = (): void => {
    const blocked = (step === 1 && Object.keys(passwordProblem(password, again)).length > 0) || (step === 2 && draftProblem(rows, money) !== null) || (step === 3 && badBill)
    setTried(blocked)
    if (!blocked) setStep(step + 1)
  }

  const titles = ['Welcome to PocketPlan', 'Protect your data with a password', 'How should your money be shared out?', 'Which bills come every month?', `How much did you receive for ${monthName(month)}?`, 'Keep your recovery key safe', 'Your budget is ready']
  const pages: ReactNode[] = [
    <div key="welcome" className="space-y-5">
      <p>Add your income at the start of the month. PocketPlan sets your bills aside, shares out the rest and shows what is safe to spend. Everything stays on this PC.</p>
      <div className="max-w-xs">
        <Field label="Your currency">
          {(ids) => (
            <select {...ids} className="input" value={currency} onChange={(e) => setCurrency(e.target.value)}>
              {CURRENCIES.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.name} ({c.code})
                </option>
              ))}
            </select>
          )}
        </Field>
      </div>
      <button type="button" className="font-medium text-accent underline underline-offset-2" onClick={() => setRestoring(true)}>
        I have a backup to restore
      </button>
    </div>,
    <div key="password" className="max-w-sm space-y-4">
      <p>You type this each time you open PocketPlan.</p>
      <Field label="Password" hint="At least 8 characters. A few words together work well." error={passwordErrors.password}>{(ids) => <PasswordInput {...ids} focus value={password} onChange={setPassword} />}</Field>
      <Field label="Password again" error={passwordErrors.again}>{(ids) => <PasswordInput {...ids} value={again} onChange={setAgain} />}</Field>
    </div>,
    <div key="categories" className="space-y-4">
      <p>Here is a plan to start from. Change anything you like, now or later.</p>
      <BudgetEditor rows={rows} onChange={setRows} money={money} billsTotal={0} startIncome="100,000" />
    </div>,
    <div key="bills" className="space-y-4">
      <p>These are paid before anything else is shared out. Put the most important first. You can also skip this and add them later.</p>
      {bills.map((b, i) => (
        <fieldset key={b.key} className="rounded-lg border border-line p-4">
          <legend className="px-1 text-sm text-soft">Bill {i + 1}</legend>
          <div className="grid grid-cols-[1.4fr_1.2fr_auto] items-end gap-3">
            <Field label="Name">{(ids) => <input {...ids} autoFocus className="input" maxLength={60} placeholder="Rent" value={b.name} onChange={(e) => setBill(b.key, { name: e.target.value })} />}</Field>
            <Field label="Amount">{(ids) => <MoneyInput {...ids} money={money} value={b.amount} onChange={(amount) => setBill(b.key, { amount })} />}</Field>
            <IconButton label={`Remove bill ${i + 1}`} icon={Trash2} onClick={() => setBills(bills.filter((x) => x.key !== b.key))} />
            <Field label="Category">
              {(ids) => (
                <select {...ids} className="input" value={categoryOf(b)} onChange={(e) => setBill(b.key, { category: e.target.value })}>
                  {rows.map((r) => (
                    <option key={r.key} value={r.key}>
                      {r.name}
                    </option>
                  ))}
                </select>
              )}
            </Field>
            <Field label="Due day of the month">
              {(ids) => (
                <select {...ids} className="input" value={b.dueDay} onChange={(e) => setBill(b.key, { dueDay: Number(e.target.value) })}>
                  {Array.from({ length: 31 }, (_, d) => (
                    <option key={d} value={d + 1}>
                      {d === 30 ? '31 (last day)' : d + 1}
                    </option>
                  ))}
                </select>
              )}
            </Field>
          </div>
          <label className="mt-3 flex items-center gap-2">
            <input type="checkbox" className="size-4 accent-accent" checked={b.startsNext} onChange={(e) => setBill(b.key, { startsNext: e.target.checked })} />
            Start next month, not this month
          </label>
        </fieldset>
      ))}
      {tried && badBill && <p className="text-over">Every bill needs a name and an amount.</p>}
      <Button onClick={() => setBills([...bills, { key: newKey(), name: '', amount: '', category: groupKey, dueDay: 1, startsNext: false }])}>
        <Plus size={17} aria-hidden /> Add a bill
      </Button>
    </div>,
    <div key="income" className="max-w-md space-y-4">
      <p>Fill in what you have received so far. You can add more, or change these sources, at any time.</p>
      {sources.map((s, i) => (
        <ReceivedInput
          key={s.name}
          label={s.name}
          money={money}
          currency={received[i]!.currency}
          amount={s.amount}
          rate={s.rate}
          onAmount={(amount) => setSources(sources.map((x) => (x === s ? { ...x, amount } : x)))}
          onRate={(rate) => setSources(sources.map((x) => (x === s ? { ...x, rate } : x)))}
          error={tried && received[i]!.bad && !received[i]!.amount ? 'Check this amount.' : null}
          rateError={tried && received[i]!.bad && !received[i]!.rate ? 'Enter the exchange rate.' : null}
        />
      ))}
      <p className="flex justify-between border-t border-line pt-3 font-semibold">
        <span>Total income</span>
        <span className="money" data-testid="income-total">{money.format(incomeTotal)}</span>
      </p>
      {tried && incomeTotal === 0 && <Note tone="near">Enter at least one amount, or add it later.</Note>}
      {bills.length > 0 && <p className="text-sm text-soft">{money.format(sum(bills.filter((b) => !b.startsNext).map((b) => money.parse(b.amount) ?? 0)))} goes to this month’s bills first.</p>}
    </div>,
    <div key="key" className="max-w-xl">{result && <RecoveryKey value={result.recoveryKey} action="Continue" onDone={() => setStep(6)} />}</div>,
    <div key="ready" className="max-w-md">
      {result?.split ? <SplitList split={result.split} money={money} /> : <p>Add your income on the Dashboard whenever you are ready.</p>}
    </div>
  ]
  return (
    <main className="flex h-full flex-col">
      <header className="flex items-center justify-between border-b border-line bg-panel px-8 py-4">
        <Brand />
        <p className="text-soft">
          Step {step + 1} of {STEPS.length}: {STEPS[step]}
        </p>
      </header>
      <form
        className="flex min-h-0 flex-1 flex-col"
        onSubmit={(e) => {
          e.preventDefault()
          if (step < 4) next()
          else if (step === 4 && !busy) void create(false)
          else if (step === 6) onDone()
        }}
      >
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto max-w-3xl px-8 py-8">
            <h1 className="mb-4 text-2xl font-semibold">{titles[step]}</h1>
            {pages[step]}
          </div>
        </div>
        <footer hidden={step === 5} className="border-t border-line bg-panel">
          <div className="mx-auto flex max-w-3xl justify-end gap-2 px-8 py-4">
            {step > 0 && step < 5 && (
              <Button className="mr-auto" onClick={() => { setTried(false); setStep(step - 1) }}>
                Back
              </Button>
            )}
            {step === 4 && (
              <Button disabled={busy} onClick={() => void create(true)}>
                Add it later
              </Button>
            )}
            {step < 4 && <Button look="main" type="submit">Continue</Button>}
            {step === 4 && <Button look="main" type="submit" disabled={busy}>{busy ? 'Setting up' : 'Finish setup'}</Button>}
            {step === 6 && <Button look="main" type="submit">Open my dashboard</Button>}
          </div>
        </footer>
      </form>
      {restoring && <RestoreBackup replaces={false} onClose={() => setRestoring(false)} onDone={() => onDone()} />}
      <Toasts />
    </main>
  )
}
