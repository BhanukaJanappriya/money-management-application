import { useState } from 'react'
import { Pencil, Plus, Trash2 } from 'lucide-react'
import { dayName, isDay } from '../../core/dates'
import type { ExpenseView } from '../../shared/api'
import { call } from '../api'
import { useApp, useData, useMoney } from '../app-context'
import { ExpenseForm } from '../components/expense-form'
import { Button, Empty, IconButton, Page, Panel } from '../components/ui'
import type { Navigation } from './shell'

const NO_FILTER = { text: '', categoryId: null as number | null, from: '', to: '' }

export function Expenses({ nav }: { nav: Navigation }) {
  const money = useMoney()
  const { act, toast } = useApp()
  const [filter, setFilter] = useState(NO_FILTER)
  const [editing, setEditing] = useState<ExpenseView | null>(null)
  const data = useData('expense.list', { text: filter.text, categoryId: filter.categoryId, from: isDay(filter.from) ? filter.from : null, to: isDay(filter.to) ? filter.to : null })
  const bills = useData('bills.get')
  const filtered = JSON.stringify(filter) !== JSON.stringify(NO_FILTER)

  const remove = async (e: ExpenseView): Promise<void> => {
    const done = await act(() => call('expense.remove', { id: e.id }).then(() => true))
    if (done) toast(e.billMonthId ? `${e.note} is now marked as not paid.` : 'Expense deleted.', () => call('expense.restore', { id: e.id }))
  }
  return (
    <Page
      title="Expenses"
      actions={
        <Button look="main" onClick={nav.addExpense} title="Ctrl+N">
          <Plus size={18} aria-hidden /> Add expense
        </Button>
      }
    >
      <Panel>
        <div className="mb-4 grid grid-cols-[2fr_1.4fr_1fr_1fr_auto] items-end gap-3">
          <label className="text-sm text-soft">
            Search notes and categories
            <input type="search" className="input text-base text-ink" value={filter.text} onChange={(e) => setFilter({ ...filter, text: e.target.value })} />
          </label>
          <label className="text-sm text-soft">
            Category
            <select className="input text-base text-ink" value={filter.categoryId ?? ''} onChange={(e) => setFilter({ ...filter, categoryId: e.target.value ? Number(e.target.value) : null })}>
              <option value="">All</option>
              {bills?.categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </label>
          <label className="text-sm text-soft">
            From
            <input type="date" className="input text-base text-ink" value={filter.from} onChange={(e) => setFilter({ ...filter, from: e.target.value })} />
          </label>
          <label className="text-sm text-soft">
            To
            <input type="date" className="input text-base text-ink" value={filter.to} onChange={(e) => setFilter({ ...filter, to: e.target.value })} />
          </label>
          <Button disabled={!filtered} onClick={() => setFilter(NO_FILTER)}>
            Clear
          </Button>
        </div>
        {data && data.count === 0 && (
          <Empty title={filtered ? 'Nothing matches' : 'No expenses yet'} action={!filtered && <Button look="main" onClick={nav.addExpense}>Add expense</Button>}>
            {filtered ? 'Try another word, or clear the filters.' : 'Press Ctrl+N on any screen to add one in a few seconds.'}
          </Empty>
        )}
        {data && data.count > 0 && (
          <>
            <p className="mb-2 text-soft">
              {data.count} {data.count === 1 ? 'expense' : 'expenses'}, <span className="money font-semibold text-ink">{money.format(data.total)}</span> in total
              {data.count > data.rows.length && `. Showing the latest ${data.rows.length}.`}
            </p>
            <table className="w-full">
              <thead>
                <tr className="border-b border-line text-left text-sm text-soft">
                  <th className="py-2 font-medium">Date</th>
                  <th className="py-2 font-medium">Category</th>
                  <th className="py-2 font-medium">Note</th>
                  <th className="py-2 text-right font-medium">Amount</th>
                  <th className="w-24">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {data.rows.map((e) => (
                  <tr key={e.id} className="border-b border-line last:border-0">
                    <td className="py-1.5 pr-3 whitespace-nowrap">{dayName(e.date)}</td>
                    <td className="pr-3">{e.categoryName}</td>
                    <td className="pr-3 wrap-anywhere">
                      {e.note}
                      {e.billMonthId !== null && <span className="ml-2 rounded bg-sunken px-1.5 py-0.5 text-sm text-soft">Fixed bill</span>}
                    </td>
                    <td className="money text-right font-medium">{money.format(e.amount)}</td>
                    <td className="text-right whitespace-nowrap">
                      <IconButton label={e.billMonthId ? `Change ${e.note} in Bills` : `Edit ${e.note || e.categoryName}`} icon={Pencil} onClick={() => (e.billMonthId ? nav.go('bills') : setEditing(e))} />
                      <IconButton label={e.billMonthId ? `Mark ${e.note} as not paid` : `Delete ${e.note || e.categoryName}`} icon={Trash2} onClick={() => void remove(e)} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </Panel>
      {editing && <ExpenseForm expense={editing} onClose={() => setEditing(null)} />}
    </Page>
  )
}
