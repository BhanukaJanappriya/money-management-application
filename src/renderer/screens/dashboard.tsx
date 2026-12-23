import { useState } from 'react'
import { Plus } from 'lucide-react'
import { dayName, monthName } from '../../core/dates'
import type { BillMonthView, CategoryView } from '../../shared/api'
import { call } from '../api'
import { useApp, useData, useMoney } from '../app-context'
import { IncomeListDialog } from '../components/income'
import { Bar, Button, Empty, Note, Page, Panel, StatusLabel } from '../components/ui'
import { WrapUpView } from '../components/wrap-up'
import { BillStatusLabel } from './bills'
import type { Navigation } from './shell'

function CategoryRow({ category: c }: { category: CategoryView }) {
  const money = useMoney()
  const left = c.balance < 0 ? `${money.format(-c.balance)} over` : `${money.format(c.balance)} left`
  return (
    <li className="py-3">
      <div className="mb-1.5 flex items-baseline justify-between gap-3">
        <span className="min-w-0 truncate font-medium">{c.name}</span>
        <span className="money font-semibold">{left}</span>
      </div>
      <Bar value={c.spent} max={c.available} status={c.status} label={`${c.name} used`} />
      <div className="mt-1.5 flex items-baseline justify-between gap-3">
        <StatusLabel status={c.status} />
        <span className="money text-sm text-soft">
          {money.format(c.spent)} spent of {money.format(Math.max(0, c.available))}
        </span>
      </div>
    </li>
  )
}

function UpcomingBill({ bill }: { bill: BillMonthView }) {
  const money = useMoney()
  return (
    <li className="flex items-baseline justify-between gap-3 border-b border-line py-2.5 last:border-0">
      <span>
        <span className="font-medium">{bill.name}</span>
        <span className="block text-sm text-soft">Due {dayName(bill.dueDate)}</span>
      </span>
      <span className="text-right">
        <span className="money block">{money.format(bill.amount)}</span>
        <BillStatusLabel bill={bill} />
      </span>
    </li>
  )
}

export function Dashboard({ nav }: { nav: Navigation }) {
  const money = useMoney()
  const { act } = useApp()
  const data = useData('dashboard.get')
  const [incomes, setIncomes] = useState(false)
  if (!data) return null
  const upcoming = data.bills.filter((b) => b.status !== 'paid' && b.status !== 'skipped')
  const short = data.uncovered.reduce((total, b) => total + b.uncovered, 0)
  const figures = [
    { label: 'Income', value: money.format(data.income) },
    { label: 'Spent, bills included', value: money.format(data.spent) },
    { label: 'Income minus spending', value: money.format(data.remaining) }
  ]
  return (
    <Page
      title={monthName(data.month)}
      actions={
        <>
          <Button className="px-5" onClick={nav.addIncome} title="Ctrl+I">
            <Plus size={18} aria-hidden /> Add income
          </Button>
          <Button look="main" className="px-5" onClick={nav.addExpense} title="Ctrl+N">
            <Plus size={18} aria-hidden /> Add expense
          </Button>
        </>
      }
    >
      {data.wrapUp && (
        <Panel title={`How ${monthName(data.wrapUp.month)} went`} action={<Button small onClick={() => void act(() => call('reports.dismissWrapUp', { month: data.wrapUp!.month }))}>Got it</Button>}>
          <WrapUpView data={data.wrapUp} />
        </Panel>
      )}
      {short > 0 && (
        <Note tone="near">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span>
              {data.uncovered.map((b) => b.name).join(', ')} {data.uncovered.length === 1 ? 'was' : 'were'} paid, but {money.format(short)} is not covered by any income yet.
            </span>
            <Button small onClick={() => nav.go('bills')}>
              Go to Bills
            </Button>
          </div>
        </Note>
      )}
      <section className="flex flex-wrap items-center gap-x-10 gap-y-4 rounded-xl border border-line bg-panel p-5">
        <div className="mr-auto">
          <h2 className="text-soft">Safe to spend today</h2>
          <p className="money text-4xl font-semibold text-accent" data-testid="safe-to-spend">
            {money.format(data.safeToSpend)}
          </p>
          <p className="mt-1 text-sm text-soft">
            {data.hasDailyCategories ? `From your daily categories, with ${data.daysLeft} ${data.daysLeft === 1 ? 'day' : 'days'} left this month` : 'Mark a category as daily spending in Budget to use this'}
          </p>
        </div>
        <dl className="flex flex-wrap gap-x-8 gap-y-3">
          {figures.map((f) => (
            <div key={f.label}>
              <dt className="text-sm text-soft">{f.label}</dt>
              <dd className="money text-lg font-semibold">{f.value}</dd>
              {f.label === 'Income' && data.income > 0 && (
                <button type="button" className="text-sm font-medium text-accent underline underline-offset-2" onClick={() => setIncomes(true)}>
                  See or change
                </button>
              )}
            </div>
          ))}
        </dl>
      </section>
      {data.income === 0 && (
        <Panel>
          <Empty title="Start the month with your income" action={<Button look="main" onClick={nav.addIncome}>Add income</Button>}>
            PocketPlan sets your bills aside and shares out the rest.
          </Empty>
        </Panel>
      )}
      <div className="grid items-start gap-5 lg:grid-cols-[3fr_2fr]">
        <Panel title="Your categories">
          <ul className="-my-3 divide-y divide-line">
            {data.categories.map((c) => (
              <CategoryRow key={c.id} category={c} />
            ))}
          </ul>
        </Panel>
        <Panel title="Upcoming bills" action={<Button small look="quiet" onClick={() => nav.go('bills')}>See all</Button>}>
          {upcoming.length > 0 ? (
            <ul className="-my-2.5">
              {upcoming.map((b) => (
                <UpcomingBill key={b.billId} bill={b} />
              ))}
            </ul>
          ) : (
            <Empty title={data.bills.length ? 'All bills are done' : 'No fixed bills yet'}>{data.bills.length ? 'Nothing more is due this month.' : 'Add rent, internet and similar costs in Bills.'}</Empty>
          )}
        </Panel>
      </div>
      {incomes && <IncomeListDialog month={data.month} onClose={() => setIncomes(false)} />}
    </Page>
  )
}
