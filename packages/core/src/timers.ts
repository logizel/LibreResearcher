/**
 * The longest wait `setTimeout` supports, about 24.8 days. A longer one fires at once, so a time
 * limit above this means "no time limit".
 */
export const MAX_TIMER_MS = 2 ** 31 - 1
