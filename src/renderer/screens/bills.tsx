import { useState } from 'react'
import { ChevronDown, ChevronUp, CircleAlert, CircleCheck, CircleDashed, Clock, Pencil, Plus, SkipForward, Trash2 } from 'lucide-react'
import { addMonths, dayName, monthName, monthOf } from '../../core/dates'
import type { BillMonthView, BillTemplate, Outputs } from '../../shared/api'
import { call } from '../api'
import { useApp, useData, useMoney } from '../app-context'
import { Button, Dialog, Empty, Field, IconButton, MoneyInput, Page, Panel } from '../components/ui'

export function BillStatusLabel({ bill }: { bill: BillMonthView }) {
  const { label, icon: Icon, look } =
    bill.status === 'skipped' ? { label: 'Skipped', icon: SkipForward, look: 'text-soft' }
    : bill.status === 'paid' ? (bill.uncovered > 0 ? { label: 'Paid, not covered', icon: CircleAlert, look: 'text-near' } : { label: 'Paid', icon: CircleCheck, look: 'text-accent' })
    : bill.status === 'unpaid' ? { label: 'Not paid', icon: CircleAlert, look: 'text-near' }
    : bill.uncovered === 0 ? { label: 'Set aside', icon: CircleCheck, look: 'text-accent' }
    : bill.funded > 0 ? { label: 'Partly set aside', icon: Clock, look: 'text-near' }
    : { label: 'Waiting for income', icon: CircleDashed, look: 'text-soft' }
  return (
    <span className={`inline-flex items-center gap-1 text-sm font-medium whitespace-nowrap ${look}`}>
      <Icon size={15} aria-hidden /> {label}
    </span>
  )
}

const suffix = (n: number): string => (n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th')
export const dueText = (day: number): string => (day === 31 ? 'the last day' : `the ${day}${suffix(day)}`)

export function Bills() {
  const data = useData('bills.get')
  const money = useMoney()
  const { status, act, toast } = useApp()
  const [editing, setEditing] = useState<BillTemplate | 'new' | null>(null)
  const [correcting, setCorrecting] = useState<{ bill: BillMonthView; coverOnly: boolean } | null>(null)
  if (!data) return null
  const month = monthOf(status.today)

  const setStatus = async (bill: BillMonthView, next: 'paid' | 'unpaid' | 'skipped' | 'reserved', text: string): Promise<void> => {
    const back = bill.status as typeof next
    const done = await act(() => call('bills.setStatus', { id: bill.id!, status: next }).then(() => true))
    if (done) toast(text, () => call('bills.setStatus', { id: bill.id!, status: back }))
  }
  const remove = async (bill: BillTemplate): Promise<void> => {
    const undo = await act(() => call('bills.remove', { id: bill.id }))
    if (undo) toast(`${bill.name} removed. Past payments stay in your history.`, () => call('bills.restore', undo))
  }
  const move = (index: number, by: number): void => {
    const ids = data.templates.map((t) => t.id)
    const [id] = ids.splice(index, 1)
    ids.splice(index + by, 0, id!)
    void act(() => call('bills.reorder', { ids }))
  }
  return (
    <Page
      title="Bills"
      intro="Fixed bills are set aside as soon as you add income, then recorded for you on the day they are due."
      actions={
        <Button look="main" onClick={() => setEditing('new')}>
          <Plus size={18} aria-hidden /> Add bill
        </Button>
      }
    >
      {data.months.length > 0 && (
        <Panel title={monthName(month)}>
          <ul className="-my-3 divide-y divide-line">
            {data.months.map((b) => (
              <li key={`${b.billId}-${b.month}`} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
                <div className="min-w-40 flex-1">
                  <span className="font-medium">{b.name}</span>
                  <span className="block text-sm text-soft">
                    Due {dayName(b.dueDate)}
                    {b.uncovered > 0 && b.status !== 'waiting' && `, ${money.format(b.uncovered)} still to cover`}
                  </span>
                </div>
                <div className="w-40 text-right">
                  <span className="money block font-medium">{money.format(b.amount)}</span>
                  <BillStatusLabel bill={b} />
                </div>
                <div className="flex w-full justify-end gap-1.5 lg:w-88">
                  {b.id === null ? (
                    <span className="py-1 text-sm text-soft">Add income to set this aside</span>
                  ) : (
                    <>
                      {b.status === 'paid' && b.uncovered > 0 && <Button small onClick={() => setCorrecting({ bill: b, coverOnly: true })}>Cover it</Button>}
                      {b.status === 'skipped' && <Button small onClick={() => void setStatus(b, 'reserved', `${b.name} is back.`)}>Do not skip</Button>}
                      {(b.status === 'reserved' || b.status === 'unpaid') && <Button small onClick={() => void setStatus(b, 'paid', `${b.name} marked as paid.`)}>Mark paid</Button>}
                      {b.status === 'paid' && <Button small onClick={() => void setStatus(b, 'unpaid', `${b.name} marked as not paid.`)}>Not paid</Button>}
                      {b.status !== 'skipped' && (
                        <>
                          <Button small onClick={() => setCorrecting({ bill: b, coverOnly: false })}>Correct amount</Button>
                          <Button small onClick={() => void setStatus(b, 'skipped', `${b.name} skipped for ${monthName(b.month)}. Money set aside went to Savings.`)}>Skip</Button>
                        </>
                      )}
                    </>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </Panel>
      )}
      <Panel title="Your fixed bills">
        {data.templates.length === 0 ? (
          <Empty title="No fixed bills yet" action={<Button look="main" onClick={() => setEditing('new')}>Add bill</Button>}>
            Add costs that come every month, such as rent, internet or insurance.
          </Empty>
        ) : (
          <>
            <p className="mb-2 text-soft">If your income is too small for all of them, bills higher in this list are paid first.</p>
            <ol>
              {data.templates.map((b, i) => (
                <li key={b.id} className="flex items-center gap-3 border-b border-line py-2 last:border-0">
                  <span className="w-5 text-center text-soft">{i + 1}</span>
                  <div className="flex-1">
                    <span className="font-medium">{b.name}</span>
                    <span className="block text-sm text-soft">
                      {b.categoryName}, due on {dueText(b.dueDay)}
                      {b.startMonth > month && `, starts ${monthName(b.startMonth)}`}
                    </span>
                  </div>
                  <span className="money font-medium">{money.format(b.amount)}</span>
                  <span className="whitespace-nowrap">
                    <IconButton label={`Move ${b.name} up`} icon={ChevronUp} disabled={i === 0} onClick={() => move(i, -1)} />
                    <IconButton label={`Move ${b.name} down`} icon={ChevronDown} disabled={i === data.templates.length - 1} onClick={() => move(i, 1)} />
                    <IconButton label={`Edit ${b.name}`} icon={Pencil} onClick={() => setEditing(b)} />
                    <IconButton label={`Remove ${b.name}`} icon={Trash2} onClick={() => void remove(b)} />
                  </span>
                </li>
              ))}
            </ol>
          </>
        )}
      </Panel>
      {editing && <BillForm bill={editing === 'new' ? null : editing} categories={data.categories} onClose={() => setEditing(null)} />}
      {correcting && <CorrectBill {...correcting} sources={data.sources} onClose={() => setCorrecting(null)} />}
    </Page>
  )
}

function BillForm({ bill, categories, onClose }: { bill: BillTemplate | null; categories: Outputs['bills.get']['categories']; onClose: () => void }) {
  const money = useMoney()
  const { status, act, toast } = useApp()
  const month = monthOf(status.today)
  const [name, setName] = useState(bill?.name ?? '')
  const [amount, setAmount] = useState(bill ? money.plain(bill.amount) : '')
  const [categoryId, setCategoryId] = useState(bill?.categoryId ?? (categories.find((c) => c.kind === 'bills') ?? categories[0]!).id)
  const [dueDay, setDueDay] = useState(bill?.dueDay ?? 1)
  const [startMonth, setStartMonth] = useState(month)
  const [errors, setErrors] = useState<{ name?: string; amount?: string }>({})
  const save = async (): Promise<void> => {
    const cents = money.parse(amount)
    const found = { ...(name.trim() ? {} : { name: 'Enter a name.' }), ...(cents ? {} : { amount: 'Enter the monthly amount.' }) }
    setErrors(found)
    if (!cents || !name.trim()) return
    const done = await act(() => call('bills.save', { ...(bill ? { id: bill.id } : { startMonth }), name, amount: cents, categoryId, dueDay }).then(() => true))
    if (!done) return
    toast(bill ? `${name} updated. Months already set aside keep the old amount.` : `${name} added.`)
    onClose()
  }
  return (
    <Dialog title={bill ? `Edit ${bill.name}` : 'Add a fixed bill'} onClose={onClose}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault()
          void save()
        }}
      >
        <Field label="Name" error={errors.name}>{(ids) => <input {...ids} data-autofocus className="input" maxLength={60} placeholder="Rent" value={name} onChange={(e) => setName(e.target.value)} />}</Field>
        <Field label="Amount each month" error={errors.amount}>{(ids) => <MoneyInput {...ids} money={money} value={amount} onChange={setAmount} />}</Field>
        <Field label="Due on" hint={dueDay > 28 ? 'In shorter months this is the last day.' : undefined}>
          {(ids) => (
            <select {...ids} className="input" value={dueDay} onChange={(e) => setDueDay(Number(e.target.value))}>
              {Array.from({ length: 31 }, (_, i) => (
                <option key={i} value={i + 1}>
                  {i === 30 ? 'The last day (31st)' : `The ${i + 1}${suffix(i + 1)}`}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label="Category" hint="Used to group bills in reports.">
          {(ids) => (
            <select {...ids} className="input" value={categoryId} onChange={(e) => setCategoryId(Number(e.target.value))}>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          )}
        </Field>
        {!bill && (
          <Field label="First month" hint="Choose next month if you already recorded this month’s payment.">
            {(ids) => (
              <select {...ids} className="input" value={startMonth} onChange={(e) => setStartMonth(e.target.value)}>
                {[month, addMonths(month, 1)].map((m) => (
                  <option key={m} value={m}>
                    {monthName(m)}
                  </option>
                ))}
              </select>
            )}
          </Field>
        )}
        <div className="flex justify-end gap-2 pt-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button look="main" type="submit">
            {bill ? 'Save' : 'Add bill'}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}

function CorrectBill({ bill, coverOnly, sources, onClose }: { bill: BillMonthView; coverOnly: boolean; sources: Outputs['bills.get']['sources']; onClose: () => void }) {
  const money = useMoney()
  const { act, toast } = useApp()
  const [amount, setAmount] = useState(money.plain(bill.amount))
  const [source, setSource] = useState((sources.find((s) => s.kind === 'savings') ?? sources[0])?.id ?? 0)
  const cents = money.parse(amount) ?? 0
  const missing = cents - bill.funded
  const able = sources.filter((s) => s.balance >= missing)
  const from = source === 0 && !coverOnly ? 0 : able.some((s) => s.id === source) ? source : (able[0]?.id ?? 0)
  const save = async (): Promise<void> => {
    if (cents <= 0) return
    const fromCategoryId = missing > 0 && from > 0 ? from : null
    const done = await act(() => (coverOnly ? call('bills.cover', { id: bill.id!, fromCategoryId: from }) : call('bills.correct', { id: bill.id!, amount: cents, fromCategoryId })).then(() => true))
    if (!done) return
    toast(`${bill.name} updated.`)
    onClose()
  }
  return (
    <Dialog title={coverOnly ? `Cover ${bill.name}` : `Correct ${bill.name} for ${monthName(bill.month)}`} onClose={onClose}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault()
          void save()
        }}
      >
        {!coverOnly && (
          <div data-autofocus>
            <Field label="Real amount" hint="Only this month changes.">{(ids) => <MoneyInput {...ids} money={money} value={amount} onChange={setAmount} />}</Field>
          </div>
        )}
        {missing > 0 && (
          <Field label={`Where should the missing ${money.format(missing)} come from?`} hint={able.length === 0 ? 'No category holds that much. Your next income this month will cover it.' : undefined}>
            {(ids) => (
              <select {...ids} className="input" value={from} onChange={(e) => setSource(Number(e.target.value))}>
                {able.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({money.format(s.balance)} left)
                  </option>
                ))}
                {!coverOnly && <option value={0}>Leave it for my next income</option>}
              </select>
            )}
          </Field>
        )}
        {missing < 0 && cents > 0 && <p className="text-soft">The {money.format(-missing)} left over goes to Savings.</p>}
        <div className="flex justify-end gap-2 pt-2">
          <Button onClick={onClose}>Cancel</Button>
          <Button look="main" type="submit" disabled={cents <= 0 || (coverOnly && from === 0)}>
            Save
          </Button>
        </div>
      </form>
    </Dialog>
  )
}
