/** Dates are plain text: a day is "2026-02-28", a month is "2026-02". No time zones involved. */
export type Day = string
export type Month = string

const pad = (n: number): string => String(n).padStart(2, '0')

export const monthOf = (day: Day): Month => day.slice(0, 7)
export const dayOfMonth = (day: Day): number => Number(day.slice(8, 10))

export function daysInMonth(month: Month): number {
  return new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate()
}

export function addMonths(month: Month, count: number): Month {
  const index = Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1 + count
  return `${String(Math.floor(index / 12)).padStart(4, '0')}-${pad((index % 12) + 1)}`
}

export function monthDiff(from: Month, to: Month): number {
  const index = (m: Month): number => Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7))
  return index(to) - index(from)
}

/** Every month from first to last, both included. */
export function monthRange(first: Month, last: Month): Month[] {
  const months: Month[] = []
  for (let m = first; m <= last; m = addMonths(m, 1)) months.push(m)
  return months
}

/** A due day of 29, 30 or 31 falls on the last day of shorter months. */
export function dueDateIn(month: Month, dueDay: number): Day {
  return `${month}-${pad(Math.min(dueDay, daysInMonth(month)))}`
}

/** Days left in the month, counting today. */
export const daysLeft = (today: Day): number => daysInMonth(monthOf(today)) - dayOfMonth(today) + 1

export const lastDayOf = (month: Month): Day => `${month}-${pad(daysInMonth(month))}`

export function isDay(text: string): boolean {
  if (!/^\d{4}-(0[1-9]|1[0-2])-\d{2}$/.test(text)) return false
  const day = dayOfMonth(text)
  return day >= 1 && day <= daysInMonth(monthOf(text))
}

/** The calendar day on this PC. */
export const localDay = (date: Date): Day => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`

const NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']

export const monthName = (month: Month): string => `${NAMES[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`
export const shortMonth = (month: Month): string => `${NAMES[Number(month.slice(5, 7)) - 1]!.slice(0, 3)} ${month.slice(2, 4)}`
export const dayName = (day: Day): string => `${dayOfMonth(day)} ${NAMES[Number(day.slice(5, 7)) - 1]!.slice(0, 3)} ${day.slice(0, 4)}`
