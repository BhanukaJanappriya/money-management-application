import { monthOf } from '../../core/dates'
import { goalPlan } from '../../core/ledger'
import { sum, type Cents } from '../../core/money'
import type { GoalView, Input, Outputs } from '../../shared/api'
import { UserError } from '../errors'
import { currentMonth, requireBalance, requireCategory, setDeleted, sourcesNow, transaction, type Context } from './context'

export function getGoals(ctx: Context): Outputs['goals.get'] {
  const goals = ctx.db.prepare('SELECT id, name, target_amount AS targetAmount, target_date AS targetDate FROM goals WHERE deleted_at IS NULL ORDER BY target_date, id').all() as Pick<
    GoalView,
    'id' | 'name' | 'targetAmount' | 'targetDate'
  >[]
  const history = ctx.db.prepare(
    `SELECT g.id, g.amount, g.date, c.name AS categoryName FROM goal_contributions g JOIN categories c ON c.id = g.category_id
     WHERE g.goal_id = ? AND g.deleted_at IS NULL ORDER BY g.date DESC, g.id DESC`
  )
  return {
    goals: goals.map((g) => {
      const moves = history.all(g.id) as GoalView['history']
      const saved = sum(moves.map((m) => m.amount))
      return { ...g, saved, plan: goalPlan(g.targetAmount, saved, currentMonth(ctx), monthOf(g.targetDate)), history: moves }
    }),
    sources: sourcesNow(ctx).filter((s) => s.kind === 'savings' || s.kind === 'investment')
  }
}

export function saveGoal(ctx: Context, input: Input<'goals.save'>): void {
  if (input.id === undefined) {
    if (input.targetDate <= ctx.today) throw new UserError('Choose a target date in the future.')
    ctx.db.prepare('INSERT INTO goals (name, target_amount, target_date) VALUES (?, ?, ?)').run(input.name, input.targetAmount, input.targetDate)
  } else {
    ctx.db.prepare('UPDATE goals SET name = ?, target_amount = ?, target_date = ? WHERE id = ?').run(input.name, input.targetAmount, input.targetDate, input.id)
  }
}

/** Moves money into a goal, or back out. This is a transfer and never counts as spending. */
export function moveGoalMoney(ctx: Context, input: Input<'goals.move'>): number {
  return transaction(ctx, () => {
    const category = requireCategory(ctx, input.categoryId)
    if (category.kind !== 'savings' && category.kind !== 'investment') throw new UserError('Goals use money from Savings or Investments.')
    if (input.direction === 'in') requireBalance(ctx, input.categoryId, input.amount)
    else {
      const saved = ctx.db.prepare('SELECT coalesce(sum(amount), 0) FROM goal_contributions WHERE goal_id = ? AND deleted_at IS NULL').pluck().get(input.goalId) as Cents
      if (saved < input.amount) throw new UserError('This goal does not hold that much money.')
    }
    return Number(
      ctx.db
        .prepare('INSERT INTO goal_contributions (goal_id, category_id, amount, date) VALUES (?, ?, ?, ?)')
        .run(input.goalId, input.categoryId, input.direction === 'in' ? input.amount : -input.amount, ctx.today).lastInsertRowid
    )
  })
}

/** Removing a goal returns its money to the categories it came from. */
export const removeGoal = (ctx: Context, id: number): void => setDeleted(ctx, 'goals', id, true)
export const restoreGoal = (ctx: Context, id: number): void => setDeleted(ctx, 'goals', id, false)
export const undoGoalMove = (ctx: Context, id: number): void => setDeleted(ctx, 'goal_contributions', id, true)
