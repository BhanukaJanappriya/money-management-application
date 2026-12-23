import { useId, useState, type FormEvent } from 'react'
import type { ExpenseResult, ExpenseView, Outputs } from '../../shared/api'
import { call } from '../api'
import { useApp, useData, useMoney } from '../app-context'
import { Button, Dialog, Field, MoneyInput, Note } from './ui'

type Short = Extract<ExpenseResult, { saved: false }>

export function ExpenseForm({ expense, onClose }: { expense?: ExpenseView; onClose: () => void }) {
  const form = useData('expense.form')
  // Wait for the last used category, so the first paint is already right.
  return form ? <Form form={form} {...(expense ? { expense } : {})} onClose={onClose} /> : null
}

function Form({ form, expense, onClose }: { form: Outputs['expense.form']; expense?: ExpenseView; onClose: () => void }) {
  const money = useMoney()
  const { status, act, toast } = useApp()
  const known = (id: number | null | undefined): number | undefined => form.categories.find((c) => c.id === id)?.id
  const [amount, setAmount] = useState(expense ? money.plain(expense.amount) : '')
  const [categoryId, setCategoryId] = useState(known(expense?.categoryId) ?? known(form.lastCategoryId) ?? form.categories[0]!.id)
  const [date, setDate] = useState(expense?.date ?? status.today)
  const [note, setNote] = useState(expense?.note ?? '')
  const [error, setError] = useState<string | null>(null)
  const [short, setShort] = useState<Short | null>(null)
  const [source, setSource] = useState(0)
  const list = useId()

  const save = async (whenOver?: 'allow' | { fromCategoryId: number }): Promise<void> => {
    const cents = money.parse(amount)
    if (!cents) return setError('Enter what you spent, for example 450.')
    setError(null)
    const input = { amount: cents, categoryId, date, note, ...(whenOver ? { whenOver } : {}) }
    const result = await act(() => (expense ? call('expense.update', { ...input, id: expense.id }) : call('expense.add', input)))
    if (!result) return
    if (!result.saved) {
      setShort(result)
      setSource(result.sources[0]?.id ?? 0)
      return
    }
    const { id } = result
    const name = form.categories.find((c) => c.id === categoryId)?.name
    toast(expense ? 'Expense updated.' : `${money.format(cents)} added to ${name}.`, expense ? undefined : () => call('expense.remove', { id }))
    onClose()
  }
  const submit = (e: FormEvent): void => {
    e.preventDefault()
    void save()
  }

  if (short) {
    const from = short.sources.find((s) => s.id === source)
    return (
      <Dialog title={`${short.categoryName} does not have enough`} onClose={() => setShort(null)}>
        <Note tone="near">
          This puts {short.categoryName} <strong className="money">{money.format(short.shortBy)}</strong> over what is left.
        </Note>
        {short.sources.length > 0 && (
          <div className="mt-4">
            <Field label="Move money from" hint={from && from.balance < short.shortBy ? `Only ${money.format(from.balance)} is there, so part of it stays over.` : undefined}>
              {(ids) => (
                <select {...ids} className="input" value={source} onChange={(e) => setSource(Number(e.target.value))}>
                  {short.sources.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({money.format(s.balance)} left)
                    </option>
                  ))}
                </select>
              )}
            </Field>
          </div>
        )}
        <div className="mt-6 flex flex-wrap justify-end gap-2">
          <Button look="quiet" onClick={() => setShort(null)}>
            Go back
          </Button>
          <Button look={short.sources.length ? 'plain' : 'main'} onClick={() => void save('allow')}>
            Save anyway
          </Button>
          {short.sources.length > 0 && (
            <Button look="main" onClick={() => void save({ fromCategoryId: source })}>
              Move and save
            </Button>
          )}
        </div>
      </Dialog>
    )
  }
  const chosen = form.categories.find((c) => c.id === categoryId)
  const notes = [...new Set([...form.notes.filter((n) => n.categoryId === categoryId), ...form.notes].map((n) => n.note))]
  return (
    <Dialog title={expense ? 'Edit expense' : 'Add expense'} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <div data-autofocus>
          <Field label="How much?" error={error}>
            {(ids) => <MoneyInput {...ids} money={money} value={amount} onChange={setAmount} />}
          </Field>
        </div>
        <Field label="Category" hint={chosen && `${money.format(chosen.balance)} left`}>
          {(ids) => (
            <select {...ids} className="input" value={categoryId} onChange={(e) => setCategoryId(Number(e.target.value))}>
              {form.categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label="Date">{(ids) => <input {...ids} type="date" required className="input" value={date} max={status.today} onChange={(e) => setDate(e.target.value)} />}</Field>
        <Field label="Note (optional)">
          {(ids) => (
            <>
              <input {...ids} className="input" list={list} maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} />
              <datalist id={list}>
                {notes.map((n) => (
                  <option key={n} value={n} />
                ))}
              </datalist>
            </>
          )}
        </Field>
        <div className="flex justify-end gap-2 pt-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button look="main" type="submit">
            {expense ? 'Save' : 'Add expense'}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}
