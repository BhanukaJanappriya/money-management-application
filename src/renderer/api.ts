import type { Bridge, Input, Method, Outputs } from '../shared/api'

declare global {
  interface Window {
    pocketplan: Bridge
  }
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly code: string
  ) {
    super(message)
  }
}

/** Calls the main process. Methods without input can leave it out. */
export async function call<M extends Method>(method: M, ...args: Input<M> extends undefined ? [] : [Input<M>]): Promise<Outputs[M]> {
  const reply = await window.pocketplan.call(method, args[0] as Input<M>)
  if (reply.ok) return reply.data
  throw new ApiError(reply.message, reply.code)
}
