import { type ClassValue, clsx } from 'clsx'
import { extendTailwindMerge } from 'tailwind-merge'

// Registered so tailwind-merge does not read the extra text sizes as colors and drop them.
const twMerge = extendTailwindMerge({
  extend: { classGroups: { 'font-size': [{ text: ['2xs', '3xs'] }] } },
})

/** Joins class names, and lets a later Tailwind class win over an earlier one of its kind. */
export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs))
}
