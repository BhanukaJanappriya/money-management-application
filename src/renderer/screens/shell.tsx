import { useCallback, useEffect, useState, type ComponentType } from 'react'
import { CalendarClock, ChartColumn, ChartPie, LayoutDashboard, Lock, ReceiptText, Settings as Gear, Target } from 'lucide-react'
import type { IncomeChange } from '../../shared/api'
import { call } from '../api'
import { useApp } from '../app-context'
import { ExpenseForm } from '../components/expense-form'
import { ChangeDialog, IncomeForm } from '../components/income'
import { Brand, Toasts } from '../components/ui'
import { Bills } from './bills'
import { Budget } from './budget'
import { Dashboard } from './dashboard'
import { Expenses } from './expenses'
import { Goals } from './goals'
import { Reports } from './reports'
import { Settings } from './settings'

export type ScreenName = 'dashboard' | 'expenses' | 'budget' | 'bills' | 'goals' | 'reports' | 'settings'

export interface Navigation {
  go: (screen: ScreenName) => void
  addIncome: (sourceId?: number) => void
  addExpense: () => void
}

const SCREENS: { name: ScreenName; label: string; icon: ComponentType<{ size?: number }>; view: ComponentType<{ nav: Navigation }> }[] = [
  { name: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, view: Dashboard },
  { name: 'expenses', label: 'Expenses', icon: ReceiptText, view: Expenses },
  { name: 'budget', label: 'Budget', icon: ChartPie, view: Budget },
  { name: 'bills', label: 'Bills', icon: CalendarClock, view: Bills },
  { name: 'goals', label: 'Goals', icon: Target, view: Goals },
  { name: 'reports', label: 'Reports', icon: ChartColumn, view: Reports },
  { name: 'settings', label: 'Settings', icon: Gear, view: Settings }
]

export function Shell() {
  const { reloadStatus } = useApp()
  const [screen, setScreen] = useState<ScreenName>('dashboard')
  const [open, setOpen] = useState<'income' | 'expense' | null>(null)
  const [sourceId, setSourceId] = useState<number>()
  const [added, setAdded] = useState<{ change: IncomeChange; undo: () => Promise<unknown> } | null>(null)
  const lock = useCallback(() => void call('lock.lock').then(reloadStatus), [reloadStatus])

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (!e.ctrlKey || e.altKey || e.shiftKey) return
      const key = e.key.toLowerCase()
      const target = SCREENS[Number(key) - 1]
      const busy = document.querySelector('dialog[open]') !== null
      if (key === 'l') lock()
      else if (busy) {
        // A dialog is open: keep what is being typed.
        if (key === 'n') e.preventDefault()
        return
      } else if (key === 'n') setOpen('expense')
      else if (key === 'i') {
        setSourceId(undefined)
        setOpen('income')
      }
      else if (target) setScreen(target.name)
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [lock])

  const nav: Navigation = { go: setScreen, addIncome: (id) => {
    setSourceId(id)
    setOpen('income')
  }, addExpense: () => setOpen('expense') }
  const View = SCREENS.find((s) => s.name === screen)!.view
  const item = 'flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left'
  return (
    <div className="flex h-full">
      <nav aria-label="Main" className="flex w-52 shrink-0 flex-col gap-0.5 border-r border-line bg-panel p-3">
        <div className="px-3 pt-2 pb-5 text-lg">
          <Brand />
        </div>
        {SCREENS.map(({ name, label, icon: Icon }, i) => (
          <button key={name} type="button" title={`Ctrl+${i + 1}`} aria-current={name === screen ? 'page' : undefined} onClick={() => setScreen(name)} className={`${item} ${name === screen ? 'bg-accent-soft font-semibold' : 'text-soft hover:bg-sunken hover:text-ink'}`}>
            <Icon size={18} aria-hidden /> {label}
          </button>
        ))}
        <button type="button" title="Ctrl+L" onClick={lock} className={`${item} mt-auto text-soft hover:bg-sunken hover:text-ink`}>
          <Lock size={18} aria-hidden /> Lock
        </button>
      </nav>
      <main key={screen} className="min-w-0 flex-1 overflow-y-auto">
        <View nav={nav} />
      </main>
      {open === 'expense' && <ExpenseForm onClose={() => setOpen(null)} />}
      {open === 'income' && (
        <IncomeForm
          sourceId={sourceId}
          onClose={() => setOpen(null)}
          onSaved={(change, undo) => {
            setOpen(null)
            setAdded({ change, undo })
          }}
        />
      )}
      {added && <ChangeDialog {...added} onClose={() => setAdded(null)} />}
      <Toasts />
    </div>
  )
}
