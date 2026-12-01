import { createWriteStream, existsSync, mkdirSync, renameSync, type WriteStream } from 'node:fs'
import { join } from 'node:path'
import { inspect } from 'node:util'

let stream: WriteStream | null = null

/**
 * Journal du launcher : `launcher.log` (et `launcher.old.log` pour la session précédente).
 * `rotate: false` reprend le fichier existant (après un changement de dossier).
 */
export function initLogger(dir: string, options: { rotate?: boolean } = {}): void {
  const file = join(dir, 'launcher.log')
  try {
    mkdirSync(dir, { recursive: true })
    if (options.rotate !== false && existsSync(file)) renameSync(file, join(dir, 'launcher.old.log'))
  } catch {
    // Dossier inaccessible ou fichier verrouillé : on continue avec ce qui est possible.
  }
  try {
    stream = createWriteStream(file, { flags: 'a' })
    stream.on('error', () => {
      stream = null
    })
  } catch {
    stream = null
  }
}

/** Ferme le fichier de log (nécessaire pour déplacer son dossier sous Windows). */
export function closeLogger(): Promise<void> {
  const current = stream
  stream = null
  if (!current) return Promise.resolve()
  return new Promise((resolve) => current.end(() => resolve()))
}

function write(level: 'INFO' | 'WARN' | 'ERROR', args: unknown[]): void {
  const text = args
    .map((arg) => (typeof arg === 'string' ? arg : arg instanceof Error ? (arg.stack ?? arg.message) : inspect(arg)))
    .join(' ')
  const line = `[${new Date().toISOString()}] [${level}] ${text}`
  if (level === 'ERROR') console.error(line)
  else console.log(line)
  stream?.write(`${line}\n`)
}

export const log = {
  info: (...args: unknown[]): void => write('INFO', args),
  warn: (...args: unknown[]): void => write('WARN', args),
  error: (...args: unknown[]): void => write('ERROR', args)
}
