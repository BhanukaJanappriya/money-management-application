/** An error whose message is written for the user. Anything else is shown as a general problem. */
export class UserError extends Error {
  constructor(
    message: string,
    readonly code = 'problem'
  ) {
    super(message)
  }
}
