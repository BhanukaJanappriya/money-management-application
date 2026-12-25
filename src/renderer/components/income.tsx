import { useState, type FormEvent } from 'react'
import { Pencil, Plus, Trash2 } from 'lucide-react'
import { addMonths, dayName, monthName, monthOf } from '../../core/dates'
import { convertMoney, CURRENCIES, currencyOf, MAX_RATE, plainMoney, RATE_DECIMALS } from '../../core/money'
import type { Impact, IncomeChange, IncomeView, MonthSplit, SourceView, SplitChange } from '../../shared/api'
import { call } from '../api'
import { moneyFor, useApp, useData, useMoney, type Money } from '../app-context'
import { showPercent } from './budget-editor'
import { Button, Confirm, Dialog, Field, IconButton, MoneyInput, Note, Panel } from './ui'

type Undo = () => Promise<unknown>

/* ---------- Exchange rates ---------- */

/** Reads a typed rate such as 302.5. */
export function readRate(text: string): number | null {
  const match = /^(\d*)(?:\.(\d{0,6}))?$/.exec(text.replace(/[\s,]/g, ''))
  const value = match ? Number((match[1] || '0') + (match[2] ?? '').padEnd(RATE_DECIMALS, '0')) : 0
  return value > 0 && value <= MAX_RATE ? value : null
}
export const showRate = (rate: number): string => plainMoney(rate, RATE_DECIMALS).replace(/\.?0+$/, '')

/** An amount box, with an exchange rate beside it when the money comes in another currency. */
export function ReceivedInput({ label, hint, money, currency, amount, rate, onAmount, onRate, error, rateError }: {
  label: string
  hint?: string
  money: Money
  currency: string | null
  amount: string
  rate: string
  onAmount: (text: string) => void
  onRate: (text: string) => void
  error?: string | null
  rateError?: string | null
}) {
  const own = currency === null ? money : moneyFor(currency)
  const cents = own.parse(amount)
  const micros = readRate(rate)
  const worth = currency !== null && cents && micros ? convertMoney(cents, currencyOf(currency), micros, money.currency) : null
  return (
    <div>
      <div className={currency === null ? '' : 'grid grid-cols-2 items-start gap-3'}>
        <div data-autofocus>
          <Field label={label} hint={hint} error={error}>
            {(ids) => <MoneyInput {...ids} money={own} value={amount} onChange={onAmount} />}
          </Field>
        </div>
        {currency !== null && (
          <Field label={`${money.currency.code} for 1 ${currency}`} error={rateError}>
            {(ids) => <MoneyInput {...ids} money={money} value={rate} onChange={onRate} />}
          </Field>
        )}
      </div>
      {currency !== null && (
        <p className="mt-1 text-sm text-soft" aria-live="polite">
          {worth === null ? 'Type the rate your bank gave you. PocketPlan is offline, so it cannot look it up.' : <>Worth <strong className="text-ink">{money.format(worth)}</strong></>}
        </p>
      )}
    </div>
  )
}

/* ---------- How the month is split ---------- */

const signed = (money: Money, amount: number): string => (amount > 0 ? `+${money.format(amount)}` : money.format(amount))

/** The split of the whole month. With `before`, each line also shows what changed. */
export function SplitList({ split, before, money }: { split: MonthSplit; before?: MonthSplit; money: Money }) {
  const row = 'flex items-baseline justify-between gap-4 border-b border-line py-2'
  const old = new Map([...(before?.first ?? []), ...(before?.categories ?? [])].map((r) => [r.key, r.amount]))
  const now = new Set([...split.first, ...split.categories].map((r) => r.key))
  const gone = (rows: MonthSplit['categories'] | MonthSplit['first']) => rows.filter((r) => !now.has(r.key)).map((r) => ({ ...r, amount: 0, stillNeeded: 0, percentBp: null }))
  const first = [...split.first, ...gone(before?.first ?? [])]
  const categories = [...split.categories, ...gone(before?.categories ?? [])]
  const amount = (value: number, was: number) => (
    <span className="text-right">
      <span className="money">{money.format(value)}</span>
      {before && value !== was && <span className="money block text-sm text-soft">{signed(money, value - was)}</span>}
    </span>
  )
  return (
    <div>
      {first.length > 0 && (
        <>
          <h3 className="mt-2 text-sm font-medium text-soft">Set aside first</h3>
          <ul>
            {first.map((b) => (
              <li key={b.key} className={row}>
                <span>
                  {b.name}
                  {b.stillNeeded > 0 && <span className="block text-sm text-near">Still needs {money.format(b.stillNeeded)}</span>}
                </span>
                {amount(b.amount, old.get(b.key) ?? 0)}
              </li>
            ))}
          </ul>
        </>
      )}
      {categories.length > 0 && (
        <>
          <h3 className="mt-4 text-sm font-medium text-soft">Shared across your categories</h3>
          <ul>
            {categories.map((c) => (
              <li key={c.key} className={row}>
                <span>
                  {c.name} {c.percentBp !== null && <span className="text-sm text-soft">{showPercent(c.percentBp)}%</span>}
                </span>
                {amount(c.amount, old.get(c.key) ?? 0)}
              </li>
            ))}
          </ul>
        </>
      )}
      <div className="flex items-baseline justify-between py-3 font-semibold">
        <span>Total income</span>
        {amount(split.total, before?.total ?? 0)}
      </div>
      {split.shortfall > 0 && split.total > 0 && (
        <Note tone="near">This month’s income is {money.format(split.shortfall)} short of what you set aside first, so nothing went to your categories. More income this month finishes these first.</Note>
      )}
    </div>
  )
}

export function ChangeDialog({ change, undo, onClose }: { change: SplitChange; undo: Undo; onClose: () => void }) {
  const money = useMoney()
  const { act, toast } = useApp()
  const goBack = async (): Promise<void> => {
    const done = await act(() => undo().then(() => true))
    if (!done) return
    toast('Undone.')
    onClose()
  }
  const fresh = change.before.total === 0
  return (
    <Dialog title={fresh ? 'Here is where your money went' : 'Here is what changed'} onClose={onClose}>
      <p className="text-soft">{monthName(change.after.month)}</p>
      <SplitList split={change.after} {...(fresh ? {} : { before: change.before })} money={money} />
      <div className="mt-5 flex justify-end gap-2">
        <Button onClick={() => void goBack()}>Undo</Button>
        <Button look="main" data-autofocus="" onClick={onClose}>
          Done
        </Button>
      </div>
    </Dialog>
  )
}

export function ImpactList({ impact, money }: { impact: Impact; money: Money }) {
  return (
    <ul className="list-disc space-y-1 pl-5">
      {impact.overspent.map((o) => (
        <li key={o.name}>
          <strong>{o.name}</strong> will be overspent by {money.format(-o.balance)}
        </li>
      ))}
      {impact.uncoveredBills.map((b) => (
        <li key={b.name}>
          <strong>{b.name}</strong> will be short by {money.format(b.uncovered)}
        </li>
      ))}
    </ul>
  )
}

/* ---------- Adding and editing ---------- */

/** What to send to put an income back as it was. */
const inputOf = (i: IncomeView) => ({ sourceId: i.sourceId, amount: i.original?.amount ?? i.amount, rate: i.original?.rate ?? null, date: i.date, note: i.note })

export function IncomeForm(props: { income?: IncomeView; sourceId?: number | undefined; onClose: () => void; onSaved: (change: IncomeChange, undo: Undo) => void }) {
  const { status } = useApp()
  const data = useData('income.month', { month: props.income?.month ?? monthOf(status.today) })
  if (!data) return null
  return <Form {...props} sources={data.sources.filter((s) => s.active || s.id === props.income?.sourceId)} />
}

function Form({ income, sourceId, sources, onClose, onSaved }: { income?: IncomeView; sourceId?: number | undefined; sources: SourceView[]; onClose: () => void; onSaved: (change: IncomeChange, undo: Undo) => void }) {
  const money = useMoney()
  const { status, act } = useApp()
  const [source, setSource] = useState(() => sources.find((s) => s.id === (income?.sourceId ?? sourceId)) ?? sources.find((s) => s.currency === null) ?? sources[0]!)
  const rateOf = (s: SourceView): string => (s.lastRate === null ? '' : showRate(s.lastRate))
  const [amount, setAmount] = useState(income ? (income.original ? moneyFor(income.original.currency).plain(income.original.amount) : money.plain(income.amount)) : '')
  const [rate, setRate] = useState(income?.original ? showRate(income.original.rate) : rateOf(source))
  const [date, setDate] = useState(income?.date ?? status.today)
  const [next, setNext] = useState(false)
  const [note, setNote] = useState(income?.note ?? '')
  const [tried, setTried] = useState(false)
  const [impact, setImpact] = useState<Impact | null>(null)
  const thisMonth = monthOf(date || status.today)
  const own = source.currency === null ? money : moneyFor(source.currency)
  const cents = own.parse(amount)
  const micros = source.currency === null ? null : readRate(rate)

  const save = async (confirm: boolean): Promise<void> => {
    if (!cents || (source.currency !== null && !micros)) return setTried(true)
    const input = { sourceId: source.id, amount: cents, rate: micros, date, note, confirm }
    const result = await act(() => (income ? call('income.update', { ...input, id: income.id }) : call('income.add', { ...input, month: next ? addMonths(thisMonth, 1) : thisMonth })))
    if (!result) return
    if (!result.done) return setImpact(result.impact)
    const { id } = result.result
    onSaved(result.result, () => (income ? call('income.update', { ...inputOf(income), id, confirm: true }) : call('income.remove', { id, confirm: true })))
  }
  const submit = (e: FormEvent): void => {
    e.preventDefault()
    void save(false)
  }
  if (impact) {
    return (
      <Confirm title="This leaves you short" action="Save anyway" onConfirm={() => void save(true)} onClose={() => setImpact(null)}>
        <ImpactList impact={impact} money={money} />
      </Confirm>
    )
  }
  return (
    <Dialog title={income ? 'Edit income' : 'Add income'} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <Field label="Where is it from?">
          {(ids) => (
            <select
              {...ids}
              className="input"
              value={source.id}
              onChange={(e) => {
                const chosen = sources.find((s) => s.id === Number(e.target.value))!
                setSource(chosen)
                setRate(rateOf(chosen))
              }}
            >
              {sources.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                  {s.currency !== null && ` (${s.currency})`}
                </option>
              ))}
            </select>
          )}
        </Field>
        <ReceivedInput
          key={source.currency}
          label="How much did you receive?"
          money={money}
          currency={source.currency}
          amount={amount}
          rate={rate}
          onAmount={setAmount}
          onRate={setRate}
          error={tried && !cents ? 'Enter the amount you received.' : null}
          rateError={tried && !micros ? 'Enter the exchange rate.' : null}
        />
        <Field label="Date">{(ids) => <input {...ids} type="date" required className="input" value={date} max={status.today} onChange={(e) => setDate(e.target.value)} />}</Field>
        {!income && (
          <fieldset>
            <legend className="mb-1 font-medium">Use it for</legend>
            <div className="flex gap-5">
              {[false, true].map((later) => (
                <label key={String(later)} className="flex items-center gap-2">
                  <input type="radio" name="month" className="size-4 accent-accent" checked={next === later} onChange={() => setNext(later)} />
                  {monthName(later ? addMonths(thisMonth, 1) : thisMonth)}
                </label>
              ))}
            </div>
          </fieldset>
        )}
        <Field label="Note (optional)">{(ids) => <input {...ids} className="input" maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} />}</Field>
        <div className="flex justify-end gap-2 pt-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button look="main" type="submit">
            {income ? 'Save' : 'Add income'}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}

/* ---------- The month's income on the dashboard ---------- */

export function IncomePanel({ month, onAdd }: { month: string; onAdd: (sourceId?: number) => void }) {
  const money = useMoney()
  const { act } = useApp()
  const data = useData('income.month', { month })
  const [managing, setManaging] = useState(false)
  const [editing, setEditing] = useState<IncomeView | null>(null)
  const [removing, setRemoving] = useState<{ id: number; impact: Impact } | null>(null)
  const [changed, setChanged] = useState<{ change: IncomeChange; undo: Undo } | null>(null)
  if (!data) return null

  const remove = async (id: number, confirm: boolean): Promise<void> => {
    const result = await act(() => call('income.remove', { id, confirm }))
    if (!result) return
    if (!result.done) return setRemoving({ id, impact: result.impact })
    setRemoving(null)
    setChanged({ change: result.result, undo: () => call('income.restore', { id }) })
  }
  return (
    <Panel title="Income this month" action={<Button small look="quiet" onClick={() => setManaging(true)}>Edit sources</Button>}>
      <ul className="-my-2.5 divide-y divide-line" aria-label="Income this month">
        {data.sources.map((s) => (
          <li key={s.id} className="py-2.5">
            <div className="flex items-center gap-2">
              <span className="min-w-0 flex-1 truncate font-medium">
                {s.name} {s.currency !== null && <span className="text-sm font-normal text-soft">{s.currency}</span>}
              </span>
              <span className="money font-semibold">{money.format(s.total)}</span>
              {s.active ? <IconButton label={`Add ${s.name} income`} icon={Plus} onClick={() => onAdd(s.id)} /> : <span className="size-9" />}
            </div>
            {s.incomes.length > 0 && (
              <ul>
                {s.incomes.map((i) => (
                  <li key={i.id} className="flex items-center gap-1 text-sm text-soft">
                    <span className="min-w-0 flex-1">
                      {dayName(i.date)}: <span className="money">{i.original ? moneyFor(i.original.currency).format(i.original.amount) : money.format(i.amount)}</span>
                      {i.original && ` at ${showRate(i.original.rate)}`}
                      {i.note && `, ${i.note}`}
                    </span>
                    <IconButton label={`Edit ${s.name} income of ${money.format(i.amount)}`} icon={Pencil} onClick={() => setEditing(i)} />
                    <IconButton label={`Delete ${s.name} income of ${money.format(i.amount)}`} icon={Trash2} onClick={() => void remove(i.id, false)} />
                  </li>
                ))}
              </ul>
            )}
          </li>
        ))}
        <li className="flex items-center gap-2 py-2.5 font-semibold">
          <span className="flex-1">Total</span>
          <span className="money" data-testid="income-total">{money.format(data.total)}</span>
          <span className="size-9" />
        </li>
      </ul>
      {managing && <SourcesDialog sources={data.sources.filter((s) => s.active)} onClose={() => setManaging(false)} />}
      {editing && (
        <IncomeForm
          income={editing}
          onClose={() => setEditing(null)}
          onSaved={(change, undo) => {
            setEditing(null)
            setChanged({ change, undo })
          }}
        />
      )}
      {removing && (
        <Confirm title="Delete this income?" action="Delete anyway" danger onConfirm={() => void remove(removing.id, true)} onClose={() => setRemoving(null)}>
          <ImpactList impact={removing.impact} money={money} />
        </Confirm>
      )}
      {changed && <ChangeDialog {...changed} onClose={() => setChanged(null)} />}
    </Panel>
  )
}

function SourcesDialog({ sources, onClose }: { sources: SourceView[]; onClose: () => void }) {
  const { status, act, toast } = useApp()
  const [names, setNames] = useState<Record<number, string>>({})
  const [name, setName] = useState('')
  const [currency, setCurrency] = useState(status.currency)

  const rename = async (s: SourceView): Promise<void> => {
    const next = (names[s.id] ?? s.name).trim()
    if (next !== s.name) await act(() => call('source.save', { id: s.id, name: next, currency: s.currency }))
    setNames((all) => Object.fromEntries(Object.entries(all).filter(([id]) => Number(id) !== s.id)))
  }
  const remove = async (s: SourceView): Promise<void> => {
    const done = await act(() => call('source.remove', { id: s.id }).then(() => true))
    if (done) toast(`${s.name} removed. Income already added stays.`, () => call('source.restore', { id: s.id }))
  }
  const add = async (e: FormEvent): Promise<void> => {
    e.preventDefault()
    const done = await act(() => call('source.save', { name, currency: currency === status.currency ? null : currency }).then(() => true))
    if (done) setName('')
  }
  return (
    <Dialog title="Where your income comes from" onClose={onClose}>
      <ul className="space-y-2">
        {sources.map((s) => (
          <li key={s.id} className="flex items-center gap-2">
            <input
              className="input"
              aria-label={`Name of ${s.name}`}
              maxLength={60}
              value={names[s.id] ?? s.name}
              onChange={(e) => setNames({ ...names, [s.id]: e.target.value })}
              onBlur={() => void rename(s)}
              onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
            />
            <span className="w-10 text-sm text-soft">{s.currency ?? status.currency}</span>
            <IconButton label={`Remove ${s.name}`} icon={Trash2} disabled={sources.length === 1} onClick={() => void remove(s)} />
          </li>
        ))}
      </ul>
      <form className="mt-5 space-y-3 border-t border-line pt-4" onSubmit={(e) => void add(e)}>
        <h3 className="font-semibold">Add a source</h3>
        <div className="grid grid-cols-[1fr_7rem] gap-3">
          <Field label="Name">{(ids) => <input {...ids} required className="input" maxLength={60} placeholder="Freelance" value={name} onChange={(e) => setName(e.target.value)} />}</Field>
          <Field label="Currency">
            {(ids) => (
              <select {...ids} className="input" value={currency} onChange={(e) => setCurrency(e.target.value)}>
                {CURRENCIES.map((c) => (
                  <option key={c.code}>{c.code}</option>
                ))}
              </select>
            )}
          </Field>
        </div>
        <div className="flex justify-end gap-2">
          <Button onClick={onClose}>Close</Button>
          <Button look="main" type="submit">
            Add source
          </Button>
        </div>
      </form>
    </Dialog>
  )
}
