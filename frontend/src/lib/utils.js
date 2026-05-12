import { clsx } from 'clsx'

/**
 * Merge classNames with support for conditional classes
 * @param {...any} inputs - Classes to merge
 * @returns {string} Merged className string
 */
export function cn(...inputs) {
  return clsx(inputs)
}
