import { useState } from 'react'
import { ArrowRightLeft } from 'lucide-react'
import { sum } from '../../core/money'
import type { CategoryView, Outputs } from '../../shared/api'
import { call } from '../api'
import { useApp, useData, useMoney } from '../app-context'
import { BudgetEditor, draftProblem, readPercent, showPercent, type DraftCategory } from '../components/budget-editor'
import { Button, Confirm, Dialog, Field, MoneyInput, Page, Panel } from '../components/ui'

const draftOf = (rows: CategoryView[]): DraftCategory[] => rows.map((c) => ({ key: String(c.id), id: c.id, name: c.name, kind: c.kind, percent: showPercent(c.percentBp), isDaily: c.isDaily }))

export function Budget() {
  const categories = useData('budget.get')
  const bills = useData('bills.get')
  return categories && bills ? <Editor key={categories.map((c) => `${c.id}${c.name}${c.percentBp}${c.isDaily}`).join()} categories={categories} bills={bills} /> : null
}

function Editor({ categories, bills }: { categories: CategoryView[]; bills: Outputs['bills.get'] }) {
  const money = useMoney()
  const { act, toast } = useApp()
  const [rows, setRows] = useState(() => draftOf(categories))
  const [confirming, setConfirming] = useState(false)
  const [moving, setMoving] = useState(false)
  const changed = JSON.stringify(rows) !== JSON.stringify(draftOf(categories))
  const removed = categories.filter((c) => !rows.some((r) => r.id === c.id))
  const spending = categories.filter((c) => c.kind !== 'bills')

  const save = async (): Promise<void> => {
    setConfirming(false)
    const done = await act(() =>
      call('budget.save', {
        categories: rows.map((r) => ({ ...(r.id === undefined ? {} : { id: r.id }), name: r.name, kind: r.kind, percentBp: readPercent(r.percent)!, isDaily: r.isDaily }))
      }).then(() => true)
    )
    if (done) toast('Budget saved. Your next income uses it.')
  }
  return (
    <Page
      title="Budget"
      intro="Choose how each income is shared out after your fixed bills. Changes apply to your next income. Money already shared out stays where it is."
      actions={
        <Button onClick={() => setMoving(true)}>
          <ArrowRightLeft size={17} aria-hidden /> Move money
        </Button>
      }
    >
      <Panel title="How your income is split">
        <BudgetEditor rows={rows} onChange={setRows} money={money} billsTotal={sum(bills.templates.map((b) => b.amount))} startIncome="100,000" />
        <div className="mt-6 flex justify-end gap-2">
          <Button disabled={!changed} onClick={() => setRows(draftOf(categories))}>
            Discard changes
          </Button>
          <Button look="main" disabled={!changed || draftProblem(rows) !== null} onClick={() => (removed.length ? setConfirming(true) : void save())}>
            Save budget
          </Button>
        </div>
      </Panel>
      <Panel title="Where this month's money is">
        <table className="w-full">
          <thead>
            <tr className="border-b border-line text-right text-sm text-soft">
              <th className="py-2 text-left font-medium">Category</th>
              <th className="py-2 font-medium">From last month</th>
              <th className="py-2 font-medium">Added</th>
              <th className="py-2 font-medium">Moved</th>
              <th className="py-2 font-medium">Spent</th>
              <th className="py-2 font-medium">Left</th>
            </tr>
          </thead>
          <tbody>
            {spending.map((c) => (
              <tr key={c.id} className="money border-b border-line text-right last:border-0">
                <td className="py-2 text-left whitespace-normal">{c.name}</td>
                <td>{money.format(c.opening)}</td>
                <td>{money.format(c.allocated + c.billLeftover)}</td>
                <td>{money.format(c.moved - c.toGoals)}</td>
                <td>{money.format(c.spent)}</td>
                <td className={`font-semibold ${c.balance < 0 ? 'text-over' : ''}`}>{money.format(c.balance)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Panel>
      {confirming && (
        <Confirm title={`Remove ${removed.map((c) => c.name).join(', ')}?`} action="Remove and save" danger onConfirm={() => void save()} onClose={() => setConfirming(false)}>
          <p>Anything left in it moves to Savings. Past expenses stay in your history.</p>
        </Confirm>
      )}
      {moving && <MoveMoney categories={spending} onClose={() => setMoving(false)} />}
    </Page>
  )
}

function MoveMoney({ categories, onClose }: { categories: CategoryView[]; onClose: () => void }) {
  const money = useMoney()
  const { act, toast } = useApp()
  const sources = categories.filter((c) => c.balance > 0)
  const [from, setFrom] = useState(sources[0]?.id ?? 0)
  const [to, setTo] = useState(categories.find((c) => c.id !== sources[0]?.id)?.id ?? 0)
  const [amount, setAmount] = useState('')
  const [error, setError] = useState<string | null>(null)
  if (sources.length === 0) {
    return (
      <Dialog title="Move money" onClose={onClose}>
        <p>No category holds any money right now. Add income first.</p>
      </Dialog>
    )
  }
  const save = async (): Promise<void> => {
    const cents = money.parse(amount)
    if (!cents) return setError('Enter an amount to move.')
    const id = await act(() => call('transfer.add', { fromCategoryId: from, toCategoryId: to, amount: cents }))
    if (id === undefined) return
    toast(`${money.format(cents)} moved.`, () => call('transfer.remove', { id }))
    onClose()
  }
  return (
    <Dialog title="Move money between categories" onClose={onClose}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault()
          void save()
        }}
      >
        <Field label="From">
          {(ids) => (
            <select {...ids} className="input" value={from} onChange={(e) => setFrom(Number(e.target.value))}>
              {sources.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({money.format(c.balance)} left)
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label="To">
          {(ids) => (
            <select {...ids} className="input" value={to} onChange={(e) => setTo(Number(e.target.value))}>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label="Amount" error={error}>
          {(ids) => <MoneyInput {...ids} money={money} value={amount} onChange={setAmount} />}
        </Field>
        <div className="flex justify-end gap-2 pt-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button look="main" type="submit">
            Move money
          </Button>
        </div>
      </form>
    </Dialog>
  )
}
