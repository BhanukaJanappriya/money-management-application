import { useState } from 'react'
import { ArrowRightLeft } from 'lucide-react'
import { addMonths, monthName, monthOf } from '../../core/dates'
import { sum } from '../../core/money'
import type { CategoryView, Impact, Outputs, SplitChange } from '../../shared/api'
import { call } from '../api'
import { useApp, useData, useMoney, type Money } from '../app-context'
import { BudgetEditor, draftProblem, rowInput, showPercent, type DraftCategory } from '../components/budget-editor'
import { ChangeDialog, ImpactList } from '../components/income'
import { Button, Confirm, Dialog, Field, MoneyInput, Page, Panel } from '../components/ui'

const draftOf = (rows: CategoryView[], money: Money): DraftCategory[] =>
  rows.map((c) => ({
    key: String(c.id), id: c.id, name: c.name, kind: c.kind, percent: showPercent(c.percentBp), isDaily: c.isDaily,
    isAuto: c.isAuto, fixed: c.fixedAmount === null ? '' : money.plain(c.fixedAmount)
  }))

export function Budget() {
  const categories = useData('budget.get')
  const bills = useData('bills.get')
  const { status } = useApp()
  const income = useData('income.month', { month: monthOf(status.today) })
  const [changed, setChanged] = useState<{ change: SplitChange; undo: () => Promise<unknown> } | null>(null)
  if (!categories || !bills || !income) return null
  return (
    <>
      <Editor key={categories.map((c) => `${c.id}${c.name}${c.percentBp}${c.isDaily}${c.isAuto}${c.fixedAmount}`).join()} categories={categories} bills={bills} hasIncome={income.total > 0} onChanged={(change, undo) => setChanged({ change, undo })} />
      {changed && <ChangeDialog {...changed} onClose={() => setChanged(null)} />}
    </>
  )
}

function Editor({ categories, bills, hasIncome, onChanged }: { categories: CategoryView[]; bills: Outputs['bills.get']; hasIncome: boolean; onChanged: (change: SplitChange, undo: () => Promise<unknown>) => void }) {
  const money = useMoney()
  const { status, act, toast } = useApp()
  const [rows, setRows] = useState(() => draftOf(categories, money))
  const [impact, setImpact] = useState<Impact | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [moving, setMoving] = useState(false)
  const changed = JSON.stringify(rows) !== JSON.stringify(draftOf(categories, money))
  const removed = categories.filter((c) => !rows.some((r) => r.id === c.id))
  const spending = categories.filter((c) => c.kind !== 'bills')

  const next = monthName(addMonths(monthOf(status.today), 1))
  const input = (all: DraftCategory[]) => all.map((r) => ({ ...(r.id === undefined ? {} : { id: r.id }), ...rowInput(r, money) }))

  const save = async (thisMonth: boolean, confirm = false): Promise<void> => {
    const result = await act(() => call('budget.save', { categories: input(rows), thisMonth, confirm }))
    if (!result) return
    if (!result.done) return setImpact(result.impact)
    const { change, previous } = result.result
    const undo = () => call('budget.save', { categories: input(draftOf(categories, money)), thisMonth, confirm: true, monthRules: previous })
    if (change) onChanged(change, undo)
    else toast(hasIncome ? `Budget saved. It starts in ${next}.` : 'Budget saved.', undo)
  }
  return (
    <Page
      title="Budget"
      intro="Choose how each month’s income is shared out after your bills. Finished months never change."
      actions={
        <Button onClick={() => setMoving(true)}>
          <ArrowRightLeft size={17} aria-hidden /> Move money
        </Button>
      }
    >
      <Panel title="How your income is split">
        <BudgetEditor rows={rows} onChange={setRows} money={money} billsTotal={sum(bills.templates.map((b) => b.amount))} startIncome="100,000" />
        <div className="mt-6 flex justify-end gap-2">
          <Button disabled={!changed} onClick={() => setRows(draftOf(categories, money))}>
            Discard changes
          </Button>
          <Button look="main" disabled={!changed || draftProblem(rows, money) !== null} onClick={() => (removed.length > 0 || hasIncome ? setConfirming(true) : void save(false))}>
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
      {confirming && !impact && (
        <Dialog title={removed.length > 0 ? `Remove ${removed.map((c) => c.name).join(', ')}?` : 'When should this start?'} onClose={() => setConfirming(false)}>
          <div className="space-y-2">
            {removed.length > 0 && <p>Anything left in it moves to Savings. Past expenses stay in your history.</p>}
            {hasIncome && <p>You already have income this month. You can keep its split as it is, or split it again with the new budget.</p>}
          </div>
          <div className="mt-6 flex flex-wrap justify-end gap-2">
            <Button onClick={() => setConfirming(false)}>Cancel</Button>
            {hasIncome && <Button onClick={() => void save(true)}>Use for this month too</Button>}
            <Button look="main" onClick={() => void save(false)}>
              {hasIncome ? `Start in ${next}` : 'Remove and save'}
            </Button>
          </div>
        </Dialog>
      )}
      {impact && (
        <Confirm title="This leaves you short" action="Save anyway" onConfirm={() => void save(true, true)} onClose={() => setImpact(null)}>
          <ImpactList impact={impact} money={money} />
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
