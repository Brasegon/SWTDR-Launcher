import type { Library } from './versionJson'

const MOJANG_LIBRARIES = 'https://libraries.minecraft.net/'

interface Coordinate {
  group: string
  artifact: string
  version: string
  classifier?: string
  extension: string
}

/** Découpe `groupe:artefact:version[:classifier][@extension]`. */
export function parseCoordinate(coordinate: string): Coordinate {
  let base = coordinate
  let extension = 'jar'
  const at = base.indexOf('@')
  if (at >= 0) {
    extension = base.slice(at + 1)
    base = base.slice(0, at)
  }
  const [group, artifact, version, classifier] = base.split(':')
  if (!group || !artifact || !version) throw new Error(`Coordonnée Maven invalide : ${coordinate}`)
  return { group, artifact, version, classifier, extension }
}

/** Chemin relatif (avec `/`) d'un artefact dans un dépôt Maven. */
export function mavenPath(coordinate: string): string {
  const { group, artifact, version, classifier, extension } = parseCoordinate(coordinate)
  const file = `${artifact}-${version}${classifier ? `-${classifier}` : ''}.${extension}`
  return [...group.split('.'), artifact, version, file].join('/')
}

/** Identifiant d'une librairie sans sa version, pour dédoublonner. */
export function libraryKey(coordinate: string): string {
  const { group, artifact, classifier, extension } = parseCoordinate(coordinate)
  return [group, artifact, classifier ?? '', extension].join(':')
}

export interface ResolvedArtifact {
  /** Chemin relatif au dossier `libraries`. */
  path: string
  /** URL de téléchargement ; absente si le fichier est généré à l'installation. */
  url?: string
  sha1?: string
  size?: number
}

/** Résout l'artefact principal d'une librairie (sans les anciens « natives »). */
export function libraryArtifact(library: Library): ResolvedArtifact {
  const artifact = library.downloads?.artifact
  if (artifact) {
    return {
      path: artifact.path ?? mavenPath(library.name),
      url: artifact.url || undefined,
      sha1: artifact.sha1,
      size: artifact.size
    }
  }
  const path = mavenPath(library.name)
  const base = library.url ?? MOJANG_LIBRARIES
  return { path, url: new URL(path, base.endsWith('/') ? base : `${base}/`).href }
}
