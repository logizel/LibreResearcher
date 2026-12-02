/** How main answers: errors travel as plain messages, without stack traces. */
export type IpcReply = { ok: true; value: unknown } | { ok: false; error: string }
