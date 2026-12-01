import { app } from 'electron'
import { totalmem } from 'node:os'
import { isAbsolute, join } from 'node:path'
import type { AfterLaunchAction, LauncherSettings } from '../shared/types'
import { readJsonFile, writeJsonFile } from './core/fsutil'

const AFTER_LAUNCH: AfterLaunchAction[] = ['hide', 'keep', 'close']

/** Réglages enregistrés : ceux de l'interface + le dossier d'installation personnalisé. */
interface StoredSettings extends LauncherSettings {
  installDirectory?: string
}

let cache: StoredSettings | null = null

function settingsFile(): string {
  return join(app.getPath('userData'), 'settings.json')
}

export function totalMemoryMb(): number {
  return Math.floor(totalmem() / 1024 / 1024)
}

/** Mémoire maximale réglable : on laisse au moins 1,5 Go au système. */
export function maxMemoryMb(): number {
  return Math.max(2048, Math.floor((totalMemoryMb() - 1536) / 512) * 512)
}

function defaultMemoryMb(): number {
  const total = totalMemoryMb()
  if (total >= 16384) return 6144
  if (total >= 8192) return 4096
  return 3072
}

function sanitize(input: Partial<Record<keyof StoredSettings, unknown>>): StoredSettings {
  const memory = Math.round(Number(input.memoryMb))
  return {
    memoryMb: Number.isFinite(memory)
      ? Math.min(Math.max(memory, 1024), maxMemoryMb())
      : Math.min(defaultMemoryMb(), maxMemoryMb()),
    jvmArgs: typeof input.jvmArgs === 'string' ? input.jvmArgs.slice(0, 2000) : '',
    afterLaunch: AFTER_LAUNCH.includes(input.afterLaunch as AfterLaunchAction)
      ? (input.afterLaunch as AfterLaunchAction)
      : 'hide',
    autoConnect: typeof input.autoConnect === 'boolean' ? input.autoConnect : true,
    installDirectory:
      typeof input.installDirectory === 'string' && isAbsolute(input.installDirectory)
        ? input.installDirectory
        : undefined
  }
}

async function load(): Promise<StoredSettings> {
  if (!cache) {
    const stored = (await readJsonFile<Partial<StoredSettings>>(settingsFile())) ?? {}
    cache = sanitize({ memoryMb: defaultMemoryMb(), ...stored })
  }
  return cache
}

async function save(next: StoredSettings): Promise<void> {
  cache = next
  await writeJsonFile(settingsFile(), next)
}

function publicSettings({ installDirectory: _, ...settings }: StoredSettings): LauncherSettings {
  return settings
}

export async function getSettings(): Promise<LauncherSettings> {
  return publicSettings(await load())
}

/** Mise à jour depuis l'interface (le dossier d'installation a son propre chemin). */
export async function updateSettings(patch: unknown): Promise<LauncherSettings> {
  const current = await load()
  const changes = typeof patch === 'object' && patch !== null ? { ...patch } : {}
  delete (changes as { installDirectory?: unknown }).installDirectory
  await save(sanitize({ ...current, ...changes }))
  return publicSettings(cache as StoredSettings)
}

export async function getStoredInstallDirectory(): Promise<string | undefined> {
  return (await load()).installDirectory
}

/** `undefined` : dossier par défaut. */
export async function setStoredInstallDirectory(directory: string | undefined): Promise<void> {
  await save(sanitize({ ...(await load()), installDirectory: directory }))
}
