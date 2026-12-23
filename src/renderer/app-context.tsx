import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { currencyOf, formatMoney, parseMoney, plainMoney, type Cents, type Currency } from '../core/money'
import type { AppStatus, Input, Method, Outputs } from '../shared/api'
import { call } from './api'

export interface Toast {
  id: number
  text: string
  tone: 'done' | 'problem'
  undo?: () => Promise<unknown>
}

interface AppContextValue {
  status: AppStatus
  /** Goes up after every change, so open screens load again. */
  version: number
  refresh: () => void
  reloadStatus: () => Promise<void>
  toasts: Toast[]
  toast: (text: string, undo?: () => Promise<unknown>) => void
  dismiss: (id: number) => void
  /** After a restore, an old Undo could touch the wrong data. */
  clearToasts: () => void
  /** Runs a change, then refreshes. Problems appear as a message. Resolves to undefined if it failed. */
  act: <T>(work: () => Promise<T>) => Promise<T | undefined>
}

const AppContext = createContext<AppContextValue | null>(null)

export function AppProvider({ status, reloadStatus, children }: { status: AppStatus; reloadStatus: () => Promise<void>; children: ReactNode }) {
  const [version, setVersion] = useState(0)
  const [toasts, setToasts] = useState<Toast[]>([])
  const nextId = useRef(1)
  const refresh = useCallback(() => setVersion((v) => v + 1), [])
  const dismiss = useCallback((id: number) => setToasts((all) => all.filter((t) => t.id !== id)), [])
  const clearToasts = useCallback(() => setToasts([]), [])
  const show = useCallback(
    (toast: Omit<Toast, 'id'>) => {
      const id = nextId.current++
      setToasts((all) => [...all.slice(-1), { ...toast, id }])
      setTimeout(() => dismiss(id), toast.undo ? 12_000 : 6_000)
    },
    [dismiss]
  )
  const toast = useCallback((text: string, undo?: () => Promise<unknown>) => show({ text, tone: 'done', ...(undo ? { undo } : {}) }), [show])
  const act = useCallback(
    async <T,>(work: () => Promise<T>): Promise<T | undefined> => {
      try {
        const result = await work()
        refresh()
        return result
      } catch (error) {
        show({ text: (error as Error).message, tone: 'problem' })
        return undefined
      }
    },
    [refresh, show]
  )
  useEffect(() => window.pocketplan.onEvent((event) => (event === 'locked' ? void reloadStatus() : refresh())), [refresh, reloadStatus])

  const value = useMemo(
    () => ({ status, version, refresh, reloadStatus, toasts, toast, dismiss, clearToasts, act }),
    [status, version, refresh, reloadStatus, toasts, toast, dismiss, clearToasts, act]
  )
  return <AppContext value={value}>{children}</AppContext>
}

export function useApp(): AppContextValue {
  const value = useContext(AppContext)
  if (!value) throw new Error('AppProvider is missing')
  return value
}

export interface Money {
  currency: Currency
  format: (cents: Cents) => string
  parse: (text: string) => Cents | null
  plain: (cents: Cents) => string
}

export const moneyFor = (code: string): Money => {
  const currency = currencyOf(code)
  return {
    currency,
    format: (cents) => formatMoney(cents, currency),
    parse: (text) => parseMoney(text, currency.decimals),
    plain: (cents) => plainMoney(cents, currency.decimals).replace(/\.0+$/, '')
  }
}

export function useMoney(): Money {
  const { currency } = useApp().status
  return useMemo(() => moneyFor(currency), [currency])
}

/** Loads data for a screen and loads it again after every change. */
export function useData<M extends Method>(method: M, ...args: Input<M> extends undefined ? [] : [Input<M>]): Outputs[M] | undefined {
  const { version, toast } = useApp()
  const [data, setData] = useState<Outputs[M]>()
  const key = JSON.stringify(args)
  useEffect(() => {
    let current = true
    call(method, ...(JSON.parse(key) as typeof args)).then(
      (result) => current && setData(result),
      (error: Error & { code?: string }) => current && error.code !== 'locked' && toast(error.message)
    )
    return () => {
      current = false
    }
  }, [method, key, version, toast])
  return data
}
