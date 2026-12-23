import { useMemo, useState } from 'react'
import { ChevronDown, ChevronUp, Plus, Trash2 } from 'lucide-react'
import { allocateIncome, FULL_PERCENT } from '../../core/allocation'
import type { CategoryKind } from '../../core/ledger'
import { parseMoney, plainMoney, sum, type Cents } from '../../core/money'
import type { Money } from '../app-context'
import { Button, Field, IconButton, MoneyInput, Note } from './ui'

export interface DraftCategory {
  key: string
  id?: number
  name: string
  kind: CategoryKind
  percent: string
  isDaily: boolean
}

let counter = 0
export const newKey = (): string => `new-${++counter}`

/** 35 becomes 3500 parts of 10,000. Two decimals are allowed. */
export function readPercent(text: string): number | null {
  const value = parseMoney(text === '' ? '0' : text, 2)
  return value !== null && value <= FULL_PERCENT ? value : null
}
export const showPercent = (bp: number): string => plainMoney(bp, 2).replace(/\.?0+$/, '') || '0'

export const draftTotal = (rows: DraftCategory[]): number => sum(rows.map((r) => readPercent(r.percent) ?? 0))

export function draftProblem(rows: DraftCategory[]): string | null {
  if (rows.some((r) => r.name.trim() === '')) return 'Every category needs a name.'
  const names = rows.map((r) => r.name.trim().toLowerCase())
  if (new Set(names).size !== names.length) return 'Two categories have the same name.'
  if (rows.some((r) => readPercent(r.percent) === null)) return 'Percentages go from 0 to 100, with up to two decimals.'
  const total = draftTotal(rows)
  if (total < FULL_PERCENT) return `${showPercent(FULL_PERCENT - total)}% is not shared out yet. The total must be exactly 100%.`
  if (total > FULL_PERCENT) return `That is ${showPercent(total - FULL_PERCENT)}% too much. The total must be exactly 100%.`
  return null
}

export function BudgetEditor({ rows, onChange, money, billsTotal, startIncome }: { rows: DraftCategory[]; onChange: (rows: DraftCategory[]) => void; money: Money; billsTotal: Cents; startIncome: string }) {
  const [sample, setSample] = useState(startIncome)
  const set = (key: string, change: Partial<DraftCategory>): void => onChange(rows.map((r) => (r.key === key ? { ...r, ...change } : r)))
  const split = rows.filter((r) => r.kind !== 'bills')
  const labels = rows.filter((r) => r.kind === 'bills')
  const total = draftTotal(rows)
  const problem = draftProblem(rows)

  const preview = useMemo(() => {
    const income = money.parse(sample) ?? 0
    if (draftTotal(rows) !== FULL_PERCENT || income === 0) return null
    const parts = rows.filter((r) => r.kind !== 'bills')
    const result = allocateIncome(
      {
        incomeId: 0,
        amount: income,
        bills: billsTotal > 0 ? [{ billMonthId: 0, target: billsTotal, priority: 0 }] : [],
        shares: parts.map((r, i) => ({ categoryId: i, percentBp: readPercent(r.percent) ?? 0 }))
      },
      new Map(),
      parts.findIndex((r) => r.kind === 'savings')
    )
    return new Map(result.categories.map((c) => [parts[c.categoryId]!.key, c.amount]))
  }, [rows, sample, billsTotal, money])

  const move = (key: string, by: number): void => {
    const from = split.findIndex((r) => r.key === key)
    const next = [...split]
    const [row] = next.splice(from, 1)
    next.splice(from + by, 0, row!)
    onChange([...next, ...labels])
  }

  return (
    <div className="space-y-4">
      <div className="max-w-xs">
        <Field label="Try it with an income of" hint={billsTotal > 0 ? `${money.format(billsTotal)} for fixed bills comes off first.` : 'This is only a preview. Nothing is saved.'}>
          {(ids) => <MoneyInput {...ids} money={money} value={sample} onChange={setSample} />}
        </Field>
      </div>
      <table className="w-full">
        <thead>
          <tr className="border-b border-line text-left text-sm text-soft">
            <th className="py-2 font-medium">Category</th>
            <th className="w-28 py-2 pl-3 font-medium">Percent</th>
            <th className="w-36 py-2 pl-3 text-right font-medium">You would get</th>
            <th className="w-32 py-2 text-center font-medium" title="Counts towards “safe to spend today”">
              Daily spending
            </th>
            <th className="w-28" />
          </tr>
        </thead>
        <tbody>
          {split.map((row, index) => (
            <tr key={row.key} className="border-b border-line">
              <td className="py-1.5">
                <input className="input" aria-label="Category name" value={row.name} maxLength={60} onChange={(e) => set(row.key, { name: e.target.value })} />
              </td>
              <td className="py-1.5 pl-3">
                <span className="flex items-center gap-1.5">
                  <input className="input money text-right" aria-label={`Percent for ${row.name || 'new category'}`} inputMode="decimal" value={row.percent} aria-invalid={readPercent(row.percent) === null} onChange={(e) => set(row.key, { percent: e.target.value.replace(/[^\d.]/g, '') })} />%
                </span>
              </td>
              <td className="money py-1.5 pl-3 text-right">{preview ? money.format(preview.get(row.key) ?? 0) : ''}</td>
              <td className="text-center">
                {row.kind === 'normal' ? (
                  <input type="checkbox" className="size-5 align-middle accent-accent" aria-label={`${row.name} is for daily spending`} checked={row.isDaily} onChange={(e) => set(row.key, { isDaily: e.target.checked })} />
                ) : (
                  <span className="text-sm text-soft">{row.kind === 'savings' ? 'Always kept' : 'Investing'}</span>
                )}
              </td>
              <td className="text-right whitespace-nowrap">
                <IconButton label={`Move ${row.name} up`} icon={ChevronUp} disabled={index === 0} onClick={() => move(row.key, -1)} />
                <IconButton label={`Move ${row.name} down`} icon={ChevronDown} disabled={index === split.length - 1} onClick={() => move(row.key, 1)} />
                <IconButton label={row.kind === 'savings' ? 'Savings cannot be removed' : `Remove ${row.name}`} icon={Trash2} disabled={row.kind === 'savings'} onClick={() => onChange(rows.filter((r) => r.key !== row.key))} />
              </td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="font-semibold">
            <td className="py-3">Total</td>
            <td className={`money py-3 pr-5 text-right ${total === FULL_PERCENT ? 'text-accent' : 'text-over'}`} data-testid="percent-total">
              {showPercent(total)}%
            </td>
            <td className="money py-3 text-right">{preview ? money.format(sum(preview.values())) : ''}</td>
            <td colSpan={2} />
          </tr>
        </tfoot>
      </table>
      <div aria-live="polite">{problem && <Note tone="near">{problem}</Note>}</div>
      <Button onClick={() => onChange([...split, { key: newKey(), name: '', kind: 'normal', percent: '0', isDaily: false }, ...labels])}>
        <Plus size={17} aria-hidden /> Add category
      </Button>
      <div className="border-t border-line pt-4">
        <h3 className="font-semibold">Groups for fixed bills</h3>
        <p className="mb-2 text-sm text-soft">These only label your bills in reports. They take no percentage.</p>
        <div className="flex flex-wrap items-center gap-2">
          {labels.map((row) => (
            <span key={row.key} className="flex items-center">
              <input className="input w-44" aria-label="Bill group name" value={row.name} maxLength={60} onChange={(e) => set(row.key, { name: e.target.value })} />
              <IconButton label={`Remove ${row.name}`} icon={Trash2} onClick={() => onChange(rows.filter((r) => r.key !== row.key))} />
            </span>
          ))}
          <Button onClick={() => onChange([...rows, { key: newKey(), name: '', kind: 'bills', percent: '0', isDaily: false }])}>
            <Plus size={17} aria-hidden /> Add group
          </Button>
        </div>
      </div>
    </div>
  )
}
