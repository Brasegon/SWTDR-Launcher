import { createHash } from 'node:crypto'

/** UUID hors-ligne, identique à celui calculé par un serveur en online-mode=false. */
export function offlineUuid(name: string): string {
  const hash = createHash('md5').update(`OfflinePlayer:${name}`).digest()
  hash[6] = (hash[6] & 0x0f) | 0x30
  hash[8] = (hash[8] & 0x3f) | 0x80
  const hex = hash.toString('hex')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

export function isValidPlayerName(name: string): boolean {
  return /^[A-Za-z0-9_]{3,16}$/.test(name)
}
