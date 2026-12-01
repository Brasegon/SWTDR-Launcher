import { app, safeStorage, type BrowserWindow } from 'electron'
import { rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { AccountInfo, AccountType } from '../shared/types'
import { isValidPlayerName, offlineUuid } from './auth/offline'
import {
  exchangeAuthorizationCode,
  InvalidGrantError,
  loginMinecraft,
  refreshMicrosoftTokens,
  requestAuthorizationCode,
  type MinecraftSession
} from './auth/microsoft'
import { readJsonFile, writeJsonFile } from './core/fsutil'
import type { LaunchAccount } from './core/launch'
import { log } from './logger'

interface StoredAccount {
  type: AccountType
  uuid: string
  name: string
  /** Jetons chiffrés avec safeStorage (base64). */
  secrets?: string
  encrypted?: boolean
}

interface Secrets {
  refreshToken: string
  accessToken: string
  expiresAt: number
  xuid?: string
}

/** Le compte doit se reconnecter (session expirée ou absente). */
export class AuthRequiredError extends Error {
  readonly code = 'AUTH_REQUIRED'
}

let current: StoredAccount | null | undefined

function accountFile(): string {
  return join(app.getPath('userData'), 'account.json')
}

/** Le mode hors-ligne n'est proposé que pendant le développement. */
export function offlineAllowed(): boolean {
  return !app.isPackaged
}

function seal(secrets: Secrets): Pick<StoredAccount, 'secrets' | 'encrypted'> {
  const json = JSON.stringify(secrets)
  if (safeStorage.isEncryptionAvailable()) {
    return { secrets: safeStorage.encryptString(json).toString('base64'), encrypted: true }
  }
  log.warn('Chiffrement indisponible : les jetons sont stockés sans protection.')
  return { secrets: Buffer.from(json, 'utf8').toString('base64'), encrypted: false }
}

function unseal(account: StoredAccount): Secrets | null {
  if (!account.secrets) return null
  try {
    const buffer = Buffer.from(account.secrets, 'base64')
    const json = account.encrypted ? safeStorage.decryptString(buffer) : buffer.toString('utf8')
    return JSON.parse(json) as Secrets
  } catch {
    return null
  }
}

async function load(): Promise<StoredAccount | null> {
  if (current === undefined) {
    current = await readJsonFile<StoredAccount>(accountFile())
    if (current?.type === 'offline' && !offlineAllowed()) current = null
  }
  return current
}

async function save(account: StoredAccount | null): Promise<void> {
  current = account
  if (account) await writeJsonFile(accountFile(), account)
  else await rm(accountFile(), { force: true })
}

function toInfo(account: StoredAccount): AccountInfo {
  return { type: account.type, uuid: account.uuid, name: account.name }
}

async function saveMicrosoftSession(session: MinecraftSession, refreshToken: string): Promise<StoredAccount> {
  const account: StoredAccount = {
    type: 'microsoft',
    uuid: session.uuid,
    name: session.name,
    ...seal({
      refreshToken,
      accessToken: session.accessToken,
      expiresAt: session.expiresAt,
      xuid: session.xuid
    })
  }
  await save(account)
  return account
}

export async function getAccount(): Promise<AccountInfo | null> {
  const account = await load()
  return account ? toInfo(account) : null
}

export async function loginWithMicrosoft(parent: BrowserWindow | null): Promise<AccountInfo> {
  const code = await requestAuthorizationCode(parent)
  const tokens = await exchangeAuthorizationCode(code)
  const session = await loginMinecraft(tokens.accessToken)
  log.info(`Connecté avec le compte Microsoft ${session.name}.`)
  return toInfo(await saveMicrosoftSession(session, tokens.refreshToken))
}

export async function loginOffline(name: string): Promise<AccountInfo> {
  if (!offlineAllowed()) throw new Error('Le mode hors-ligne est réservé au développement.')
  const trimmed = name.trim()
  if (!isValidPlayerName(trimmed)) {
    throw new Error('Pseudo invalide : 3 à 16 caractères (lettres, chiffres ou _).')
  }
  const account: StoredAccount = { type: 'offline', uuid: offlineUuid(trimmed), name: trimmed }
  await save(account)
  return toInfo(account)
}

export async function logout(): Promise<void> {
  await save(null)
}

/** Compte prêt pour le lancement ; rafraîchit la session Minecraft si besoin. */
export async function getLaunchAccount(): Promise<LaunchAccount> {
  const account = await load()
  if (!account) throw new AuthRequiredError('Connecte-toi pour jouer.')
  if (account.type === 'offline') {
    return { name: account.name, uuid: account.uuid, accessToken: '0', userType: 'legacy' }
  }

  const secrets = unseal(account)
  if (!secrets) {
    await save(null)
    throw new AuthRequiredError('Ta session a expiré, reconnecte-toi.')
  }
  if (secrets.expiresAt - Date.now() > 15 * 60_000) {
    return {
      name: account.name,
      uuid: account.uuid,
      accessToken: secrets.accessToken,
      xuid: secrets.xuid,
      userType: 'msa'
    }
  }

  let session: MinecraftSession
  let refreshToken: string
  try {
    const tokens = await refreshMicrosoftTokens(secrets.refreshToken)
    refreshToken = tokens.refreshToken
    session = await loginMinecraft(tokens.accessToken)
  } catch (error) {
    if (error instanceof InvalidGrantError) {
      await save(null)
      throw new AuthRequiredError('Ta session Microsoft a expiré, reconnecte-toi.')
    }
    throw error
  }
  const updated = await saveMicrosoftSession(session, refreshToken)
  return {
    name: updated.name,
    uuid: updated.uuid,
    accessToken: session.accessToken,
    xuid: session.xuid,
    userType: 'msa'
  }
}
