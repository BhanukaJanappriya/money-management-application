import { useState } from 'react'
import { Download } from 'lucide-react'
import { Bar as ChartBar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { addMonths, monthName, monthOf, shortMonth } from '../../core/dates'
import { call } from '../api'
import { useApp, useData, useMoney } from '../app-context'
import { Button, Empty, Page, Panel } from '../components/ui'
import { WrapUpView } from '../components/wrap-up'

const axis = { tick: { fill: 'var(--c-soft)', fontSize: 13 }, tickLine: false, axisLine: { stroke: 'var(--c-line)' } }
const tooltip = {
  contentStyle: { background: 'var(--c-panel)', border: '1px solid var(--c-line)', borderRadius: 8, color: 'var(--c-ink)' },
  itemStyle: { color: 'var(--c-ink)' },
  cursor: { fill: 'var(--c-sunken)' }
}
const legend = (text: string) => <span style={{ color: 'var(--c-ink)' }}>{text}</span>

export function Reports() {
  const { status, act, toast } = useApp()
  const money = useMoney()
  const now = monthOf(status.today)
  const [month, setMonth] = useState(now)
  const [count, setCount] = useState(6)
  const data = useData('reports.get', { month, months: count })
  const wrapUp = useData('reports.wrapUp', { month })
  if (!data) return null

  const unit = 10 ** money.currency.decimals
  // Drawing only. Every shown amount is formatted from whole cents.
  const compact = (cents: number): string => new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(cents / unit)
  const format = (value: unknown): string => money.format(Number(value))
  const months = data.months.map((m) => ({ ...m, label: shortMonth(m.month) }))
  const hasMonths = data.months.some((m) => m.income > 0 || m.spent > 0)
  const actualTotal = data.breakdown.reduce((t, b) => t + b.actual, 0)
  const largest = Math.max(1, ...data.breakdown.flatMap((b) => [b.planned, b.actual]))
  const exportAs = async (kind: 'expenses' | 'income' | 'summary'): Promise<void> => {
    const file = await act(() => call('reports.export', { kind }))
    if (file) toast(`Saved to ${file}`)
  }
  return (
    <Page
      title="Reports"
      actions={
        <>
          <Button onClick={() => void exportAs('expenses')}>
            <Download size={17} aria-hidden /> Export expenses
          </Button>
          <Button onClick={() => void exportAs('income')}>
            <Download size={17} aria-hidden /> Export income
          </Button>
          <Button onClick={() => void exportAs('summary')}>
            <Download size={17} aria-hidden /> Export monthly summary
          </Button>
        </>
      }
    >
      <div className="flex flex-wrap gap-4">
        <label className="flex items-center gap-2">
          Month
          <select className="input w-auto" value={month} onChange={(e) => setMonth(e.target.value)}>
            {Array.from({ length: 36 }, (_, i) => addMonths(now, -i)).map((m) => (
              <option key={m} value={m}>
                {monthName(m)}
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-2">
          Charts show
          <select className="input w-auto" value={count} onChange={(e) => setCount(Number(e.target.value))}>
            {[3, 6, 12].map((n) => (
              <option key={n} value={n}>
                {n} months
              </option>
            ))}
          </select>
        </label>
      </div>
      {wrapUp && month < now && (
        <Panel title={`${monthName(month)} went like this`}>
          <WrapUpView data={wrapUp} />
        </Panel>
      )}
      <Panel title="Income and spending">
        {hasMonths ? (
          <ResponsiveContainer width="100%" height={260}>
            <BarChart data={months} barGap={2} maxBarSize={24} accessibilityLayer>
              <CartesianGrid vertical={false} stroke="var(--c-line)" />
              <XAxis dataKey="label" {...axis} />
              <YAxis {...axis} axisLine={false} width={56} tickFormatter={compact} />
              <Tooltip {...tooltip} formatter={format} />
              <Legend formatter={legend} />
              <ChartBar isAnimationActive={false} dataKey="income" name="Income" fill="var(--c-chart-1)" radius={[4, 4, 0, 0]} />
              <ChartBar isAnimationActive={false} dataKey="spent" name="Spent" fill="var(--c-chart-2)" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        ) : (
          <Empty title="Nothing to show yet">Add an income or an expense and it appears here.</Empty>
        )}
      </Panel>
      <Panel title={`Budget against actual, ${monthName(month)}`}>
        {data.breakdown.length === 0 ? (
          <Empty title="No money moved this month">Choose another month, or add income to start.</Empty>
        ) : (
          <table className="w-full">
            <thead>
              <tr className="border-b border-line text-right text-sm text-soft">
                <th className="py-2 text-left font-medium">Category</th>
                <th className="w-1/3 py-2 pl-4 text-left font-medium">
                  <span className="mr-3 inline-flex items-center gap-1.5"><span className="h-2 w-3 rounded-sm bg-[var(--c-chart-1)]" /> Budget</span>
                  <span className="inline-flex items-center gap-1.5"><span className="h-2 w-3 rounded-sm bg-[var(--c-chart-2)]" /> Spent</span>
                </th>
                <th className="py-2 font-medium">Budget</th>
                <th className="py-2 font-medium">Spent</th>
                <th className="py-2 font-medium">Share of spending</th>
              </tr>
            </thead>
            <tbody>
              {data.breakdown.map((b) => (
                <tr key={b.categoryId} className="money border-b border-line text-right last:border-0">
                  <td className="py-2.5 text-left whitespace-normal">{b.name}</td>
                  <td className="space-y-0.5 pl-4" aria-hidden>
                    <div className="h-2 rounded-r bg-[var(--c-chart-1)]" style={{ width: `${(b.planned / largest) * 100}%` }} />
                    <div className="h-2 rounded-r bg-[var(--c-chart-2)]" style={{ width: `${(b.actual / largest) * 100}%` }} />
                  </td>
                  <td>{money.format(b.planned)}</td>
                  <td>{money.format(b.actual)}</td>
                  <td>{actualTotal ? Math.round((b.actual / actualTotal) * 100) : 0}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Panel>
      <Panel title="Savings and investments">
        <p className="mb-3 text-soft">
          <span className="money text-xl font-semibold text-ink">{money.format(data.months.at(-1)!.savings)}</span> at the end of {monthName(month)}, goals included
        </p>
        <ResponsiveContainer width="100%" height={220}>
          <LineChart data={months} margin={{ right: 16, top: 8 }} accessibilityLayer>
            <CartesianGrid vertical={false} stroke="var(--c-line)" />
            <XAxis dataKey="label" {...axis} />
            <YAxis {...axis} axisLine={false} width={56} tickFormatter={compact} />
            <Tooltip {...tooltip} cursor={{ stroke: 'var(--c-control)' }} formatter={format} />
            <Line isAnimationActive={false} dataKey="savings" name="Saved" stroke="var(--c-chart-1)" strokeWidth={2} dot={{ r: 4, fill: 'var(--c-chart-1)', stroke: 'var(--c-panel)', strokeWidth: 2 }} activeDot={{ r: 6 }} />
          </LineChart>
        </ResponsiveContainer>
      </Panel>
      <Panel title="The numbers, month by month">
        <table className="w-full">
          <thead>
            <tr className="border-b border-line text-right text-sm text-soft">
              <th className="py-2 text-left font-medium">Month</th>
              <th className="py-2 font-medium">Income</th>
              <th className="py-2 font-medium">Spent</th>
              <th className="py-2 font-medium">Difference</th>
              <th className="py-2 font-medium">Savings and investments</th>
            </tr>
          </thead>
          <tbody>
            {[...data.months].reverse().map((m) => (
              <tr key={m.month} className="money border-b border-line text-right last:border-0">
                <td className="py-2 text-left">{monthName(m.month)}</td>
                <td>{money.format(m.income)}</td>
                <td>{money.format(m.spent)}</td>
                <td>{money.format(m.income - m.spent)}</td>
                <td>{money.format(m.savings)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Panel>
    </Page>
  )
}
