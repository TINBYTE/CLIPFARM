import { clsx } from 'clsx'

/**
 * Merge classNames with support for conditional classes
 * @param {...any} inputs - Classes to merge
 * @returns {string} Merged className string
 */
export function cn(...inputs) {
  return clsx(inputs)
}

/** Phrase pour les suppressions refusées par le serveur ({in_use, montages}), ou ''. */
export function keptByMontage(result) {
  if (!result?.in_use) return ''
  const names = (result.montages || []).map((n) => `« ${n} »`).join(', ')
  return `${result.in_use} gardé(s), utilisé(s) dans un montage : ${names}. Retire-les d’abord du montage.`
}
