import { CircleCheck, CircleX } from 'lucide-react'
import type { WrapUp } from '../../shared/api'
import { useMoney } from '../app-context'

export function WrapUpView({ data }: { data: WrapUp }) {
  const { format } = useMoney()
  return (
    <div className="space-y-3">
      <p>
        You received {format(data.income)} and spent {format(data.spent)}.{' '}
        {data.kept >= 0 ? <>That leaves {format(data.kept)}. Well done.</> : <>That is {format(-data.kept)} more than came in.</>}{' '}
        {data.savingsGrowth > 0 && <>Your savings and investments grew by {format(data.savingsGrowth)}.</>}{' '}
        {data.biggest && (
          <>
            The most went to {data.biggest.name}, at {format(data.biggest.amount)}.
          </>
        )}
      </p>
      <ul className="space-y-1.5">
        {data.wins.map((w) => (
          <li key={w.name} className="flex items-center gap-2">
            <CircleCheck size={17} aria-hidden className="text-accent" /> {w.name}: stayed within budget with {format(w.left)} left
          </li>
        ))}
        {data.over.map((o) => (
          <li key={o.name} className="flex items-center gap-2">
            <CircleX size={17} aria-hidden className="text-over" /> {o.name}: went {format(o.by)} over
          </li>
        ))}
      </ul>
    </div>
  )
}
