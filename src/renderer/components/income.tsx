import { useState, type FormEvent } from 'react'
import { Pencil, Trash2 } from 'lucide-react'
import { addMonths, dayName, monthName, monthOf } from '../../core/dates'
import type { Breakdown, Impact, IncomeView } from '../../shared/api'
import { call } from '../api'
import { useApp, useData, useMoney, type Money } from '../app-context'
import { showPercent } from './budget-editor'
import { Button, Confirm, Dialog, Empty, Field, IconButton, MoneyInput, Note } from './ui'

export function BreakdownList({ data, money }: { data: Breakdown; money: Money }) {
  const row = 'flex items-baseline justify-between gap-4 border-b border-line py-2'
  return (
    <div>
      {data.bills.length > 0 && (
        <>
          <h3 className="mt-2 text-sm font-medium text-soft">Set aside for bills first</h3>
          <ul>
            {data.bills.map((b) => (
              <li key={b.name} className={row}>
                <span>
                  {b.name}
                  {b.stillNeeded > 0 && <span className="block text-sm text-near">Still needs {money.format(b.stillNeeded)}</span>}
                </span>
                <span className="money">{money.format(b.amount)}</span>
              </li>
            ))}
          </ul>
        </>
      )}
      {data.categories.length > 0 && (
        <>
          <h3 className="mt-4 text-sm font-medium text-soft">Shared across your categories</h3>
          <ul>
            {data.categories.map((c) => (
              <li key={c.name} className={row}>
                <span>
                  {c.name} <span className="text-sm text-soft">{showPercent(c.percentBp)}%</span>
                </span>
                <span className="money">{money.format(c.amount)}</span>
              </li>
            ))}
          </ul>
        </>
      )}
      <p className="flex justify-between py-3 font-semibold">
        <span>Total</span>
        <span className="money">{money.format(data.income.amount)}</span>
      </p>
      {data.shortfall > 0 && (
        <Note tone="near">
          This income does not cover all your bills. You are {money.format(data.shortfall)} short, so nothing went to your categories. Your next income this month will finish the bills first.
        </Note>
      )}
    </div>
  )
}

export function BreakdownDialog({ data, onClose }: { data: Breakdown; onClose: () => void }) {
  const money = useMoney()
  const { act, toast } = useApp()
  const undo = async (): Promise<void> => {
    const done = await act(() => call('income.remove', { id: data.income.id, confirm: true }))
    if (done) {
      toast('Income removed.')
      onClose()
    }
  }
  return (
    <Dialog title="Here is where your money went" onClose={onClose}>
      <p className="text-soft">{monthName(data.income.month)}</p>
      <BreakdownList data={data} money={money} />
      <div className="mt-5 flex justify-end gap-2">
        <Button onClick={() => void undo()}>Undo</Button>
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

/** Adds an income, or edits one. */
export function IncomeForm({ income, onClose, onSaved }: { income?: IncomeView; onClose: () => void; onSaved: (breakdown: Breakdown) => void }) {
  const money = useMoney()
  const { status, act } = useApp()
  const [amount, setAmount] = useState(income ? money.plain(income.amount) : '')
  const [date, setDate] = useState(income?.date ?? status.today)
  const [next, setNext] = useState(false)
  const [note, setNote] = useState(income?.note ?? '')
  const [error, setError] = useState<string | null>(null)
  const [impact, setImpact] = useState<Impact | null>(null)
  const thisMonth = monthOf(date || status.today)

  const save = async (confirm: boolean): Promise<void> => {
    const cents = money.parse(amount)
    if (!cents) return setError('Enter the amount you received, for example 150,000.')
    setError(null)
    if (!income) {
      const result = await act(() => call('income.add', { amount: cents, date, month: next ? addMonths(thisMonth, 1) : thisMonth, note }))
      if (result) onSaved(result)
      return
    }
    const result = await act(() => call('income.update', { id: income.id, amount: cents, date, note, confirm }))
    if (result?.done) onSaved(result.result)
    else if (result) setImpact(result.impact)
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
        <div data-autofocus>
          <Field label="How much did you receive?" error={error} hint={income ? 'The month is worked out again with the percentages you had then.' : 'Bills are set aside first, then the rest is split for you.'}>
            {(ids) => <MoneyInput {...ids} money={money} value={amount} onChange={setAmount} />}
          </Field>
        </div>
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
        <Field label="Note (optional)">{(ids) => <input {...ids} className="input" maxLength={200} placeholder="Salary" value={note} onChange={(e) => setNote(e.target.value)} />}</Field>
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

export function IncomeListDialog({ month, onClose }: { month: string; onClose: () => void }) {
  const money = useMoney()
  const { act, toast } = useApp()
  const incomes = useData('income.list', { month })
  const [editing, setEditing] = useState<IncomeView | null>(null)
  const [shown, setShown] = useState<Breakdown | null>(null)
  const [removing, setRemoving] = useState<{ id: number; impact: Impact } | null>(null)

  const remove = async (id: number, confirm: boolean): Promise<void> => {
    const result = await act(() => call('income.remove', { id, confirm }))
    if (!result) return
    if (result.done) {
      setRemoving(null)
      toast('Income deleted.', () => call('income.restore', { id }))
    } else setRemoving({ id, impact: result.impact })
  }
  if (editing) {
    return (
      <IncomeForm
        income={editing}
        onClose={() => setEditing(null)}
        onSaved={() => {
          setEditing(null)
          toast('Income updated.')
        }}
      />
    )
  }
  if (removing) {
    return (
      <Confirm title="Delete this income?" action="Delete anyway" danger onConfirm={() => void remove(removing.id, true)} onClose={() => setRemoving(null)}>
        <ImpactList impact={removing.impact} money={money} />
      </Confirm>
    )
  }
  return (
    <Dialog title={`Income for ${monthName(month)}`} onClose={onClose}>
      {incomes?.length === 0 && <Empty title="No income yet">Close this and choose “Add income” to start the month.</Empty>}
      <ul>
        {incomes?.map((i) => (
          <li key={i.id} className="border-b border-line py-2 last:border-0">
            <div className="flex items-center gap-2">
              <div className="flex-1">
                <span className="money font-semibold">{money.format(i.amount)}</span>
                <span className="block text-sm text-soft">
                  {dayName(i.date)}
                  {i.note && `, ${i.note}`}
                </span>
              </div>
              <Button small look="quiet" onClick={() => (shown?.income.id === i.id ? setShown(null) : void call('income.breakdown', { id: i.id }).then(setShown))}>
                {shown?.income.id === i.id ? 'Hide split' : 'See split'}
              </Button>
              <IconButton label={`Edit income of ${money.format(i.amount)}`} icon={Pencil} onClick={() => setEditing(i)} />
              <IconButton label={`Delete income of ${money.format(i.amount)}`} icon={Trash2} onClick={() => void remove(i.id, false)} />
            </div>
            {shown?.income.id === i.id && <BreakdownList data={shown} money={money} />}
          </li>
        ))}
      </ul>
    </Dialog>
  )
}
