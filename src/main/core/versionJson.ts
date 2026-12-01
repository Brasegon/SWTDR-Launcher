/**
 * Format des fichiers de version de Minecraft (`versions/<id>/<id>.json`),
 * utilisé à la fois par Mojang et par NeoForge.
 */

export interface Rule {
  action: 'allow' | 'disallow'
  os?: { name?: string; arch?: string; version?: string }
  features?: Record<string, boolean>
}

export type Argument = string | { rules?: Rule[]; value: string | string[] }

export interface Artifact {
  path?: string
  url: string
  sha1?: string
  size?: number
}

export interface Library {
  name: string
  downloads?: { artifact?: Artifact; classifiers?: Record<string, Artifact> }
  /** Ancien format : URL de base du dépôt Maven. */
  url?: string
  rules?: Rule[]
  natives?: Record<string, string>
}

export interface VersionJson {
  id: string
  type?: string
  inheritsFrom?: string
  mainClass: string
  arguments?: { game?: Argument[]; jvm?: Argument[] }
  libraries: Library[]
  assetIndex?: { id: string; sha1: string; size: number; totalSize?: number; url: string }
  assets?: string
  downloads?: { client?: Artifact; server?: Artifact }
  javaVersion?: { component: string; majorVersion: number }
}
