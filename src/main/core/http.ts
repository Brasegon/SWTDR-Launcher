import { createHash } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { mkdir, rename, rm } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { ReadableStream as NodeReadableStream } from 'node:stream/web'
import { setTimeout as delay } from 'node:timers/promises'
import { isValidFile, mapLimit } from './fsutil'

export interface DownloadTask {
  url: string
  dest: string
  sha1?: string
  size?: number
}

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly url: string
  ) {
    super(`Erreur HTTP ${status} sur ${url}`)
  }
}

const REQUEST_TIMEOUT_MS = 30_000
/** Délai maximal sans recevoir de données pendant un téléchargement. */
const STALL_TIMEOUT_MS = 30_000
const MAX_ATTEMPTS = 3

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])

/**
 * Les fichiers du serveur finissent exécutés (mods) : HTTPS est obligatoire,
 * sauf en local pour les tests.
 */
export function assertSecureUrl(url: string): string {
  const parsed = new URL(url)
  if (parsed.protocol === 'https:' || (parsed.protocol === 'http:' && LOCAL_HOSTS.has(parsed.hostname))) {
    return parsed.href
  }
  throw new Error(`URL refusée, HTTPS obligatoire : ${url}`)
}

function withTimeout(signal: AbortSignal | undefined, ms: number): AbortSignal {
  const timeout = AbortSignal.timeout(ms)
  return signal ? AbortSignal.any([signal, timeout]) : timeout
}

export async function fetchJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  const res = await fetch(url, {
    signal: withTimeout(signal, REQUEST_TIMEOUT_MS),
    headers: { accept: 'application/json' },
    cache: 'no-store'
  })
  if (!res.ok) throw new HttpError(res.status, url)
  return (await res.json()) as T
}

export async function fetchText(url: string, signal?: AbortSignal): Promise<string> {
  const res = await fetch(url, { signal: withTimeout(signal, REQUEST_TIMEOUT_MS) })
  if (!res.ok) throw new HttpError(res.status, url)
  return res.text()
}

/**
 * Télécharge un fichier vers `task.dest` en vérifiant son SHA-1.
 * Écrit d'abord dans un fichier temporaire : la destination n'est jamais à moitié écrite.
 * `onBytes` reçoit les octets reçus (négatif en cas d'annulation d'une tentative).
 */
export async function downloadFile(
  task: DownloadTask,
  onBytes?: (delta: number) => void,
  signal?: AbortSignal
): Promise<void> {
  await mkdir(dirname(task.dest), { recursive: true })
  const tmp = `${task.dest}.${process.pid}.part`
  let lastError: unknown

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const controller = new AbortController()
    const forwardAbort = (): void => controller.abort(signal?.reason)
    signal?.addEventListener('abort', forwardAbort, { once: true })
    let stallTimer: NodeJS.Timeout | undefined
    const armStallTimer = (): void => {
      clearTimeout(stallTimer)
      stallTimer = setTimeout(
        () => controller.abort(new Error(`Délai dépassé pendant le téléchargement de ${task.url}`)),
        STALL_TIMEOUT_MS
      )
    }
    let received = 0

    try {
      armStallTimer()
      const res = await fetch(task.url, { signal: controller.signal })
      if (!res.ok || !res.body) throw new HttpError(res.status, task.url)

      const hash = createHash('sha1')
      const meter = new Transform({
        transform(chunk: Buffer, _encoding, callback) {
          armStallTimer()
          hash.update(chunk)
          received += chunk.length
          onBytes?.(chunk.length)
          callback(null, chunk)
        }
      })
      await pipeline(Readable.fromWeb(res.body as NodeReadableStream), meter, createWriteStream(tmp))

      if (task.sha1 && hash.digest('hex') !== task.sha1.toLowerCase()) {
        throw new Error(`Fichier corrompu (SHA-1 inattendu) : ${task.url}`)
      }
      if (!task.sha1 && task.size !== undefined && received !== task.size) {
        throw new Error(`Fichier incomplet : ${task.url}`)
      }
      await rename(tmp, task.dest)
      return
    } catch (error) {
      lastError = controller.signal.aborted && !signal?.aborted ? controller.signal.reason : error
      if (received > 0) onBytes?.(-received)
      await rm(tmp, { force: true }).catch(() => undefined)
      if (signal?.aborted) throw signal.reason ?? error
      if (error instanceof HttpError && error.status >= 400 && error.status < 500) break
      if (attempt < MAX_ATTEMPTS) await delay(attempt * 1000)
    } finally {
      clearTimeout(stallTimer)
      signal?.removeEventListener('abort', forwardAbort)
    }
  }
  throw lastError
}

function destKey(dest: string): string {
  const full = resolve(dest)
  return process.platform === 'linux' ? full : full.toLowerCase()
}

/** Retire les doublons (même destination). */
export function dedupeTasks<T extends DownloadTask>(tasks: readonly T[]): T[] {
  return [...new Map(tasks.map((task) => [destKey(task.dest), task])).values()]
}

/** Ne garde que les tâches dont le fichier est absent ou invalide. */
export async function filterInvalid<T extends DownloadTask>(
  tasks: readonly T[],
  checkHash: boolean
): Promise<T[]> {
  const unique = dedupeTasks(tasks)
  const valid = await mapLimit(unique, 32, (task) => isValidFile(task.dest, task, checkHash))
  return unique.filter((_, index) => !valid[index])
}

/**
 * Télécharge une liste de fichiers en parallèle.
 * À la première erreur, les autres téléchargements sont annulés et l'erreur est remontée.
 */
export async function downloadAll(
  tasks: readonly DownloadTask[],
  options: {
    concurrency?: number
    signal?: AbortSignal
    onProgress?: (doneBytes: number, totalBytes: number) => void
  } = {}
): Promise<void> {
  const unique = dedupeTasks(tasks)
  if (unique.length === 0) return
  const totalBytes = unique.reduce((sum, task) => sum + (task.size ?? 0), 0)
  let doneBytes = 0
  const controller = new AbortController()
  const forwardAbort = (): void => controller.abort(options.signal?.reason)
  options.signal?.addEventListener('abort', forwardAbort, { once: true })
  let firstError: unknown
  let next = 0

  const worker = async (): Promise<void> => {
    while (!controller.signal.aborted && next < unique.length) {
      const task = unique[next++]
      try {
        await downloadFile(
          task,
          (delta) => {
            doneBytes += delta
            options.onProgress?.(doneBytes, totalBytes)
          },
          controller.signal
        )
      } catch (error) {
        if (firstError === undefined) firstError = error
        controller.abort(error)
      }
    }
  }

  try {
    await Promise.all(
      Array.from({ length: Math.min(options.concurrency ?? 8, unique.length) }, worker)
    )
  } finally {
    options.signal?.removeEventListener('abort', forwardAbort)
  }
  if (firstError !== undefined) throw firstError
}
