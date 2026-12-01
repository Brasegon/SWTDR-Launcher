import { release } from 'node:os'
import type { Argument, Rule } from './versionJson'

export type Features = Record<string, boolean>

export function currentOsName(): 'windows' | 'osx' | 'linux' {
  if (process.platform === 'win32') return 'windows'
  if (process.platform === 'darwin') return 'osx'
  return 'linux'
}

function currentArch(): string {
  return process.arch === 'ia32' ? 'x86' : process.arch
}

/** Évalue les règles Mojang (système, architecture, fonctionnalités). */
export function isAllowed(rules: Rule[] | undefined, features: Features = {}): boolean {
  if (!rules || rules.length === 0) return true
  let allowed = false
  for (const rule of rules) {
    let matches = true
    if (rule.os) {
      if (rule.os.name && rule.os.name !== currentOsName()) matches = false
      if (rule.os.arch && rule.os.arch !== currentArch()) matches = false
      if (rule.os.version && !new RegExp(rule.os.version).test(release())) matches = false
    }
    if (rule.features) {
      for (const [name, expected] of Object.entries(rule.features)) {
        if ((features[name] ?? false) !== expected) matches = false
      }
    }
    if (matches) allowed = rule.action === 'allow'
  }
  return allowed
}

/** Développe une liste d'arguments Mojang en remplaçant les `${variables}`. */
export function expandArguments(
  args: readonly Argument[],
  features: Features,
  variables: Record<string, string>
): string[] {
  const substitute = (value: string): string =>
    value.replace(/\$\{(\w+)\}/g, (match, name: string) => variables[name] ?? match)
  const result: string[] = []
  for (const arg of args) {
    if (typeof arg === 'string') {
      result.push(substitute(arg))
    } else if (isAllowed(arg.rules, features)) {
      const values = Array.isArray(arg.value) ? arg.value : [arg.value]
      result.push(...values.map(substitute))
    }
  }
  return result
}
