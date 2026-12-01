import { spawn } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import { createInterface } from 'node:readline'
import { strFromU8, unzipSync } from 'fflate'
import { downloadAll, downloadFile, fetchText, filterInvalid } from './http'
import { isValidFile, pathExists, readJsonFile, sha1File, writeJsonFile } from './fsutil'
import { mavenPath } from './maven'
import { libraryTasks, versionJarPath, versionJsonPath } from './minecraft'
import type { GamePaths, ProgressFn } from './paths'
import type { Library, VersionJson } from './versionJson'

const NEOFORGE_MAVEN = 'https://maven.neoforged.net/releases/'

interface Processor {
  sides?: string[]
  jar: string
  classpath: string[]
  args: string[]
  outputs?: Record<string, string>
}

interface InstallProfile {
  version: string
  minecraft: string
  json: string
  data: Record<string, { client: string; server: string }>
  processors: Processor[]
  libraries: Library[]
}

interface InstallMarker {
  version: string
  installedAt: string
}

export function neoForgeVersionId(version: string): string {
  return `neoforge-${version}`
}

function readZipEntries(zip: Uint8Array, names: readonly string[]): Record<string, Uint8Array> {
  const wanted = new Set(names)
  return unzipSync(zip, { filter: (file) => wanted.has(file.name) })
}

async function readMainClass(jar: string): Promise<string> {
  const entries = readZipEntries(new Uint8Array(await readFile(jar)), ['META-INF/MANIFEST.MF'])
  const manifest = entries['META-INF/MANIFEST.MF']
  if (!manifest) throw new Error(`MANIFEST.MF introuvable dans ${jar}`)
  // Les lignes longues du manifest continuent sur la ligne suivante, préfixée d'un espace.
  const text = strFromU8(manifest).replace(/\r?\n /g, '')
  const match = /^Main-Class:\s*(\S+)\s*$/m.exec(text)
  if (!match) throw new Error(`Aucune classe principale dans ${jar}`)
  return match[1]
}

/** Remplace les `{CLÉ}` et retire les `'littéraux'`, comme l'installeur officiel. */
function replaceTokens(value: string, data: Record<string, string>): string {
  if (value.length >= 2 && value.startsWith("'") && value.endsWith("'")) return value.slice(1, -1)
  return value.replace(/\{([A-Z0-9_]+)\}/g, (_, key: string) => {
    const replacement = data[key]
    if (replacement === undefined) throw new Error(`Variable d'installation NeoForge inconnue : ${key}`)
    return replacement
  })
}

function resolveArgument(arg: string, data: Record<string, string>, librariesDir: string): string {
  if (arg.startsWith('[') && arg.endsWith(']')) return join(librariesDir, mavenPath(arg.slice(1, -1)))
  return replaceTokens(arg, data)
}

/**
 * Exécute un processor. Sa sortie (très verbeuse : une ligne par classe) n'est
 * conservée que pour expliquer un éventuel échec.
 */
function runJava(java: string, args: string[], cwd: string, signal: AbortSignal | undefined): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(java, args, { cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], signal })
    const tail: string[] = []
    const onLine = (line: string): void => {
      if (!line.trim()) return
      tail.push(line)
      if (tail.length > 25) tail.shift()
    }
    createInterface({ input: child.stdout }).on('line', onLine)
    createInterface({ input: child.stderr }).on('line', onLine)
    child.on('error', reject)
    child.on('close', (code) => {
      if (code === 0) resolve()
      else reject(new Error(`L'installation de NeoForge a échoué (code ${code}).\n${tail.join('\n')}`))
    })
  })
}

async function outputsAreValid(outputs: Record<string, string>, data: Record<string, string>): Promise<boolean> {
  for (const [fileToken, hashToken] of Object.entries(outputs)) {
    const file = replaceTokens(fileToken, data)
    const expected = replaceTokens(hashToken, data)
    if (!(await pathExists(file)) || (await sha1File(file)) !== expected.toLowerCase()) return false
  }
  return true
}

/**
 * Installe NeoForge côté client sans passer par l'interface de l'installeur :
 * téléchargement de l'installeur, des librairies, puis exécution des « processors »
 * qui produisent le jar de Minecraft patché.
 */
export async function installNeoForge(options: {
  version: string
  minecraftVersion: string
  paths: GamePaths
  java: string
  progress: ProgressFn
  verify?: boolean
  signal?: AbortSignal
  log?: (line: string) => void
}): Promise<VersionJson> {
  const { version, minecraftVersion, paths, progress, signal } = options
  const id = neoForgeVersionId(version)
  const markerFile = join(paths.versions, id, '.launcher-installed.json')
  const installerRelative = mavenPath(`net.neoforged:neoforge:${version}:installer`)
  const installerPath = join(paths.libraries, installerRelative)
  const installerUrl = new URL(installerRelative, NEOFORGE_MAVEN).href

  // 1. Installeur (vérifié avec le SHA-1 publié sur le Maven de NeoForge).
  progress({ label: `Téléchargement de NeoForge ${version}…` })
  if (options.verify || !(await pathExists(installerPath))) {
    const sha1 = (await fetchText(`${installerUrl}.sha1`, signal)).trim().slice(0, 40)
    if (!(await isValidFile(installerPath, { sha1 }, true))) {
      await downloadFile({ url: installerUrl, dest: installerPath, sha1 }, undefined, signal)
    }
  }

  const installer = new Uint8Array(await readFile(installerPath))
  const profileEntries = readZipEntries(installer, ['install_profile.json'])
  if (!profileEntries['install_profile.json']) throw new Error('install_profile.json absent de l’installeur NeoForge.')
  const profile = JSON.parse(strFromU8(profileEntries['install_profile.json'])) as InstallProfile
  const versionEntryName = profile.json.replace(/^\//, '')
  const versionEntries = readZipEntries(installer, [versionEntryName])
  if (!versionEntries[versionEntryName]) throw new Error(`${versionEntryName} absent de l’installeur NeoForge.`)
  const versionJson = JSON.parse(strFromU8(versionEntries[versionEntryName])) as VersionJson

  if (profile.minecraft !== minecraftVersion) {
    throw new Error(
      `NeoForge ${version} est prévu pour Minecraft ${profile.minecraft}, pas pour ${minecraftVersion}.`
    )
  }

  // 2. Librairies de l'installeur et du jeu.
  const tasks = [
    ...libraryTasks(profile.libraries, paths.libraries),
    ...libraryTasks(versionJson.libraries, paths.libraries)
  ]
  const missing = await filterInvalid(tasks, options.verify ?? false)
  await downloadAll(missing, {
    concurrency: 8,
    signal,
    onProgress: (current, total) =>
      progress({ label: 'Téléchargement des librairies NeoForge', current, total, unit: 'bytes' })
  })

  // 3. Processors : uniquement si l'installation n'a pas déjà été faite.
  const data: Record<string, string> = {
    SIDE: 'client',
    MINECRAFT_JAR: versionJarPath(paths, minecraftVersion),
    MINECRAFT_VERSION: minecraftVersion,
    ROOT: paths.root,
    INSTALLER: installerPath,
    LIBRARY_DIR: paths.libraries
  }
  /** Fichiers embarqués dans l'installeur (ex. `/data/client.lzma`), extraits au besoin. */
  const embeddedFiles: Array<{ key: string; entry: string }> = []
  for (const [key, value] of Object.entries(profile.data)) {
    const raw = value.client
    if (raw.startsWith('[') && raw.endsWith(']')) {
      data[key] = join(paths.libraries, mavenPath(raw.slice(1, -1)))
    } else if (raw.startsWith("'") && raw.endsWith("'")) {
      data[key] = raw.slice(1, -1)
    } else if (raw.startsWith('/')) {
      embeddedFiles.push({ key, entry: raw.slice(1) })
    } else {
      data[key] = raw
    }
  }

  const marker = await readJsonFile<InstallMarker>(markerFile)
  const patchedJar = data.PATCHED
  const alreadyInstalled =
    marker?.version === version && (patchedJar === undefined || (await pathExists(patchedJar)))

  if (options.verify || !alreadyInstalled) {
    const processors = profile.processors.filter((p) => !p.sides || p.sides.includes('client'))
    const workDir = await mkdtemp(join(tmpdir(), 'launcher-neoforge-'))
    try {
      const embedded = readZipEntries(
        installer,
        embeddedFiles.map((file) => file.entry)
      )
      for (const { key, entry } of embeddedFiles) {
        const content = embedded[entry]
        if (!content) throw new Error(`${entry} absent de l’installeur NeoForge.`)
        const target = join(workDir, ...entry.split('/'))
        await mkdir(dirname(target), { recursive: true })
        await writeFile(target, content)
        data[key] = target
      }

      for (const [index, processor] of processors.entries()) {
        progress({
          label: `Installation de NeoForge (${index + 1}/${processors.length})`,
          current: index,
          total: processors.length,
          unit: 'items'
        })
        if (processor.outputs && !options.verify && (await outputsAreValid(processor.outputs, data))) continue

        const jar = join(paths.libraries, mavenPath(processor.jar))
        const classpath = [...new Set([processor.jar, ...processor.classpath])]
          .map((coordinate) => join(paths.libraries, mavenPath(coordinate)))
          .join(delimiter)
        const mainClass = await readMainClass(jar)
        const args = processor.args.map((arg) => resolveArgument(arg, data, paths.libraries))
        options.log?.(`[NeoForge] ${mainClass} ${processor.args.join(' ')}`)
        await runJava(options.java, ['-cp', classpath, mainClass, ...args], paths.root, signal)

        if (processor.outputs && !(await outputsAreValid(processor.outputs, data))) {
          throw new Error(`Fichier produit invalide lors de l'installation de NeoForge (${mainClass}).`)
        }
      }
    } finally {
      await rm(workDir, { recursive: true, force: true })
    }

    if (patchedJar !== undefined && !(await pathExists(patchedJar))) {
      throw new Error("L'installation de NeoForge n'a pas produit le jar patché de Minecraft.")
    }
  }

  await writeJsonFile(versionJsonPath(paths, id), versionJson)
  await writeJsonFile(markerFile, { version, installedAt: new Date().toISOString() } satisfies InstallMarker)
  return versionJson
}
