import { useState } from 'react'
import { Pencil, Plus, Trash2 } from 'lucide-react'
import { addMonths, dayName, monthOf } from '../../core/dates'
import type { GoalView, Outputs } from '../../shared/api'
import { call } from '../api'
import { useApp, useData, useMoney } from '../app-context'
import { Bar, Button, Dialog, Empty, Field, IconButton, MoneyInput, Page, Panel } from '../components/ui'

export function Goals() {
  const data = useData('goals.get')
  const money = useMoney()
  const { act, toast } = useApp()
  const [editing, setEditing] = useState<GoalView | 'new' | null>(null)
  const [moving, setMoving] = useState<{ goal: GoalView; direction: 'in' | 'out' } | null>(null)
  if (!data) return null
  const remove = async (goal: GoalView): Promise<void> => {
    const done = await act(() => call('goals.remove', { id: goal.id }).then(() => true))
    if (done) toast(goal.saved > 0 ? `${goal.name} removed. Its money went back where it came from.` : `${goal.name} removed.`, () => call('goals.restore', { id: goal.id }))
  }
  return (
    <Page
      title="Goals"
      intro="Put savings or investment money towards something. It stays yours, so it never counts as spending."
      actions={
        <Button look="main" onClick={() => setEditing('new')}>
          <Plus size={18} aria-hidden /> Add goal
        </Button>
      }
    >
      {data.goals.length === 0 && (
        <Panel>
          <Empty title="What are you saving for?" action={<Button look="main" onClick={() => setEditing('new')}>Add goal</Button>}>
            Set an amount and a date, and see how much to put away each month.
          </Empty>
        </Panel>
      )}
      {data.goals.map((g) => (
        <Panel key={g.id}>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold">{g.name}</h2>
              <p className="text-soft">By {dayName(g.targetDate)}</p>
            </div>
            <div className="flex items-center gap-1.5">
              <Button look="main" small onClick={() => setMoving({ goal: g, direction: 'in' })}>
                Add money
              </Button>
              <Button small disabled={g.saved === 0} onClick={() => setMoving({ goal: g, direction: 'out' })}>
                Take money out
              </Button>
              <IconButton label={`Edit ${g.name}`} icon={Pencil} onClick={() => setEditing(g)} />
              <IconButton label={`Remove ${g.name}`} icon={Trash2} onClick={() => void remove(g)} />
            </div>
          </div>
          <p className="mt-3 mb-2">
            <span className="money text-xl font-semibold">{money.format(g.saved)}</span> <span className="text-soft">of {money.format(g.targetAmount)}</span>
          </p>
          <Bar value={g.saved} max={g.targetAmount} status="ok" label={`${g.name} progress`} />
          <p className="mt-2">{g.plan.done ? 'Goal reached. Congratulations!' : `Put away ${money.format(g.plan.perMonth)} a month to get there in ${g.plan.monthsLeft} ${g.plan.monthsLeft === 1 ? 'month' : 'months'}.`}</p>
          {g.history.length > 0 && (
            <details className="mt-3">
              <summary className="font-medium text-accent">History</summary>
              <ul className="mt-2">
                {g.history.map((h) => (
                  <li key={h.id} className="flex justify-between border-b border-line py-1.5 last:border-0">
                    <span>
                      {dayName(h.date)}, {h.amount > 0 ? 'from' : 'back to'} {h.categoryName}
                    </span>
                    <span className="money">{money.format(h.amount)}</span>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </Panel>
      ))}
      {editing && <GoalForm goal={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
      {moving && <MoveGoalMoney {...moving} data={data} onClose={() => setMoving(null)} />}
    </Page>
  )
}

function GoalForm({ goal, onClose }: { goal: GoalView | null; onClose: () => void }) {
  const money = useMoney()
  const { status, act, toast } = useApp()
  const [name, setName] = useState(goal?.name ?? '')
  const [amount, setAmount] = useState(goal ? money.plain(goal.targetAmount) : '')
  const [date, setDate] = useState(goal?.targetDate ?? `${addMonths(monthOf(status.today), 12)}-01`)
  const [errors, setErrors] = useState<{ name?: string; amount?: string }>({})
  const save = async (): Promise<void> => {
    const cents = money.parse(amount)
    setErrors({ ...(name.trim() ? {} : { name: 'Give your goal a name.' }), ...(cents ? {} : { amount: 'Enter the amount you need.' }) })
    if (!cents || !name.trim()) return
    const done = await act(() => call('goals.save', { ...(goal ? { id: goal.id } : {}), name, targetAmount: cents, targetDate: date }).then(() => true))
    if (!done) return
    toast(goal ? 'Goal updated.' : 'Goal added.')
    onClose()
  }
  return (
    <Dialog title={goal ? 'Edit goal' : 'Add a goal'} onClose={onClose}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault()
          void save()
        }}
      >
        <Field label="What is it for?" error={errors.name}>{(ids) => <input {...ids} data-autofocus className="input" maxLength={60} placeholder="New laptop" value={name} onChange={(e) => setName(e.target.value)} />}</Field>
        <Field label="How much do you need?" error={errors.amount}>{(ids) => <MoneyInput {...ids} money={money} value={amount} onChange={setAmount} />}</Field>
        <Field label="By when?">{(ids) => <input {...ids} type="date" required className="input" value={date} onChange={(e) => setDate(e.target.value)} />}</Field>
        <div className="flex justify-end gap-2 pt-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button look="main" type="submit">
            {goal ? 'Save' : 'Add goal'}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}

function MoveGoalMoney({ goal, direction, data, onClose }: { goal: GoalView; direction: 'in' | 'out'; data: Outputs['goals.get']; onClose: () => void }) {
  const money = useMoney()
  const { act, toast } = useApp()
  const categories = useData('budget.get')?.filter((c) => c.kind === 'savings' || c.kind === 'investment') ?? []
  const options = direction === 'in' ? data.sources : categories
  const [picked, setPicked] = useState(0)
  const [amount, setAmount] = useState('')
  const [error, setError] = useState<string | null>(null)
  const categoryId = options.some((o) => o.id === picked) ? picked : (options[0]?.id ?? 0)
  if (direction === 'in' && options.length === 0) {
    return (
      <Dialog title={`Add money to ${goal.name}`} onClose={onClose}>
        <p>Savings and Investments are empty right now. Add income, or move money to Savings in Budget first.</p>
      </Dialog>
    )
  }
  const save = async (): Promise<void> => {
    const cents = money.parse(amount)
    if (!cents) return setError('Enter an amount.')
    const id = await act(() => call('goals.move', { goalId: goal.id, categoryId, amount: cents, direction }))
    if (id === undefined) return
    toast(`${money.format(cents)} ${direction === 'in' ? 'added to' : 'taken out of'} ${goal.name}.`, () => call('goals.undoMove', { id }))
    onClose()
  }
  return (
    <Dialog title={direction === 'in' ? `Add money to ${goal.name}` : `Take money out of ${goal.name}`} onClose={onClose}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault()
          void save()
        }}
      >
        <div data-autofocus>
          <Field label="Amount" error={error} hint={direction === 'out' ? `${money.format(goal.saved)} is in this goal.` : undefined}>
            {(ids) => <MoneyInput {...ids} money={money} value={amount} onChange={setAmount} />}
          </Field>
        </div>
        <Field label={direction === 'in' ? 'From' : 'Back to'}>
          {(ids) => (
            <select {...ids} className="input" value={categoryId} onChange={(e) => setPicked(Number(e.target.value))}>
              {options.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name} ({money.format(o.balance)} left)
                </option>
              ))}
            </select>
          )}
        </Field>
        <div className="flex justify-end gap-2 pt-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button look="main" type="submit">
            {direction === 'in' ? 'Add money' : 'Take out'}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}
