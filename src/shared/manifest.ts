/**
 * Format du manifest publié par le serveur (généré par `tools/generate-manifest.mjs`).
 */

export interface ManifestFile {
  /** Chemin relatif au dossier du jeu, avec des `/` (ex. `mods/jei.jar`). */
  path: string
  /** URL absolue, ou relative à l'URL du manifest. */
  url: string
  sha1: string
  size: number
  /** Installé uniquement s'il est absent : les modifications du joueur sont conservées. */
  preserve?: boolean
}

export interface ServerManifest {
  formatVersion: 1
  name: string
  minecraft: string
  neoforge: string
  server?: { host: string; port?: number }
  /**
   * Dossiers entièrement gérés par le launcher : tout fichier qui n'est pas
   * dans le manifest y est supprimé (ex. `mods`).
   */
  managedDirs: string[]
  files: ManifestFile[]
  generatedAt?: string
}

const WINDOWS_RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i

/**
 * Valide un chemin relatif venant du manifest et le normalise avec des `/`.
 * Refuse tout ce qui pourrait sortir du dossier du jeu.
 */
export function normalizeRelativePath(input: string): string {
  if (typeof input !== 'string' || input.length === 0 || input.length > 400) {
    throw new Error(`Chemin invalide dans le manifest : ${String(input)}`)
  }
  const unified = input.replace(/\\/g, '/')
  if (unified.startsWith('/') || /^[a-zA-Z]:/.test(unified)) {
    throw new Error(`Chemin absolu interdit dans le manifest : ${input}`)
  }
  const segments = unified.split('/')
  for (const segment of segments) {
    if (
      segment === '' ||
      segment === '.' ||
      segment === '..' ||
      /[<>:"|?*\u0000-\u001f]/.test(segment) ||
      WINDOWS_RESERVED.test(segment) ||
      segment.endsWith('.') ||
      segment.endsWith(' ')
    ) {
      throw new Error(`Chemin interdit dans le manifest : ${input}`)
    }
  }
  return segments.join('/')
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Vérifie la structure du manifest et normalise ses chemins. */
export function parseManifest(raw: unknown): ServerManifest {
  if (!isRecord(raw)) throw new Error('Manifest invalide : objet JSON attendu.')
  if (raw.formatVersion !== 1) {
    throw new Error(`Version de manifest non supportée : ${String(raw.formatVersion)}`)
  }
  for (const key of ['name', 'minecraft', 'neoforge'] as const) {
    if (typeof raw[key] !== 'string' || !raw[key]) {
      throw new Error(`Manifest invalide : champ « ${key} » manquant.`)
    }
  }
  if (!Array.isArray(raw.files)) throw new Error('Manifest invalide : champ « files » manquant.')

  let server: ServerManifest['server']
  if (raw.server !== undefined) {
    if (!isRecord(raw.server) || typeof raw.server.host !== 'string' || !raw.server.host) {
      throw new Error('Manifest invalide : champ « server.host » manquant.')
    }
    const port = raw.server.port
    if (port !== undefined && (!Number.isInteger(port) || (port as number) < 1 || (port as number) > 65535)) {
      throw new Error('Manifest invalide : « server.port » doit être un port valide.')
    }
    server = { host: raw.server.host, port: port as number | undefined }
  }

  const managedDirs = raw.managedDirs === undefined ? [] : raw.managedDirs
  if (!Array.isArray(managedDirs) || managedDirs.some((d) => typeof d !== 'string')) {
    throw new Error('Manifest invalide : « managedDirs » doit être une liste de dossiers.')
  }

  const files: ManifestFile[] = raw.files.map((entry, index) => {
    if (!isRecord(entry)) throw new Error(`Manifest invalide : fichier n°${index + 1}.`)
    const { path, url, sha1, size, preserve } = entry
    if (typeof url !== 'string' || !url) throw new Error(`Manifest invalide : URL manquante pour ${String(path)}.`)
    if (typeof sha1 !== 'string' || !/^[0-9a-f]{40}$/i.test(sha1)) {
      throw new Error(`Manifest invalide : SHA-1 incorrect pour ${String(path)}.`)
    }
    if (typeof size !== 'number' || !Number.isInteger(size) || size < 0) {
      throw new Error(`Manifest invalide : taille incorrecte pour ${String(path)}.`)
    }
    return {
      path: normalizeRelativePath(path as string),
      url,
      sha1: sha1.toLowerCase(),
      size,
      preserve: preserve === true
    }
  })

  return {
    formatVersion: 1,
    name: raw.name as string,
    minecraft: raw.minecraft as string,
    neoforge: raw.neoforge as string,
    server,
    managedDirs: (managedDirs as string[]).map(normalizeRelativePath),
    files,
    generatedAt: typeof raw.generatedAt === 'string' ? raw.generatedAt : undefined
  }
}
