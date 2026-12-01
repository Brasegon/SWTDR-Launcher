import { join } from 'node:path'
import type { ProgressUnit } from '../../shared/types'

export interface GamePaths {
  root: string
  /** Dossier du jeu : mods, config, saves, options.txt, logs… */
  gameDir: string
  versions: string
  libraries: string
  assets: string
  runtime: string
  /** État interne du launcher (cache du manifest, état de synchronisation). */
  state: string
}

export function createGamePaths(root: string): GamePaths {
  return {
    root,
    gameDir: join(root, 'game'),
    versions: join(root, 'versions'),
    libraries: join(root, 'libraries'),
    assets: join(root, 'assets'),
    runtime: join(root, 'runtime'),
    state: join(root, 'launcher')
  }
}

export interface ProgressUpdate {
  label: string
  current?: number
  total?: number
  unit?: ProgressUnit
}

export type ProgressFn = (update: ProgressUpdate) => void
