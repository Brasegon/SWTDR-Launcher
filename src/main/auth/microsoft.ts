import { BrowserWindow, shell } from 'electron'
import config from '../../../launcher.config.json'

/**
 * Connexion Microsoft → Xbox Live → Minecraft.
 * https://minecraft.wiki/w/Microsoft_authentication
 */

const AUTHORIZE_URL = 'https://login.live.com/oauth20_authorize.srf'
const TOKEN_URL = 'https://login.live.com/oauth20_token.srf'
const XBL_URL = 'https://user.auth.xboxlive.com/user/authenticate'
const XSTS_URL = 'https://xsts.auth.xboxlive.com/xsts/authorize'
const MC_LOGIN_URL = 'https://api.minecraftservices.com/authentication/login_with_xbox'
const MC_PROFILE_URL = 'https://api.minecraftservices.com/minecraft/profile'
const SCOPE = 'XboxLive.signin offline_access'

export class LoginCancelledError extends Error {
  readonly code = 'LOGIN_CANCELLED'
  constructor() {
    super('Connexion annulée.')
  }
}

/** Le jeton de rafraîchissement n'est plus valide : il faut se reconnecter. */
export class InvalidGrantError extends Error {}

export interface MicrosoftTokens {
  accessToken: string
  refreshToken: string
}

export interface MinecraftSession {
  accessToken: string
  expiresAt: number
  uuid: string
  name: string
  xuid?: string
}

const XSTS_ERRORS: Record<string, string> = {
  '2148916227': 'Ce compte est banni du Xbox Live.',
  '2148916229': "Ce compte a besoin de l'autorisation d'un parent pour jouer en ligne.",
  '2148916233':
    "Ce compte Microsoft n'a pas de profil Xbox. Connecte-toi une fois sur minecraft.net ou xbox.com pour le créer.",
  '2148916234': "Accepte d'abord les conditions d'utilisation Xbox sur xbox.com.",
  '2148916235': "Le Xbox Live n'est pas disponible dans ton pays.",
  '2148916236': "Ce compte doit d'abord passer une vérification d'âge.",
  '2148916237': "Ce compte doit d'abord passer une vérification d'âge.",
  '2148916238': 'Ce compte appartient à un mineur : un adulte doit l’ajouter à une famille Microsoft.'
}

/** Ouvre la page de connexion Microsoft et récupère le code d'autorisation. */
export function requestAuthorizationCode(parent: BrowserWindow | null): Promise<string> {
  const { clientId, redirectUri } = config.microsoft
  const url = new URL(AUTHORIZE_URL)
  url.search = new URLSearchParams({
    client_id: clientId,
    response_type: 'code',
    redirect_uri: redirectUri,
    scope: SCOPE,
    prompt: 'select_account'
  }).toString()

  return new Promise((resolve, reject) => {
    const win = new BrowserWindow({
      parent: parent ?? undefined,
      modal: parent !== null,
      width: 520,
      height: 700,
      show: false,
      autoHideMenuBar: true,
      title: 'Connexion Microsoft',
      backgroundColor: '#ffffff',
      webPreferences: {
        // Session en mémoire, propre à cette connexion.
        partition: `msa-login-${Date.now()}`,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false
      }
    })
    let settled = false
    const finish = (action: () => void): void => {
      if (settled) return
      settled = true
      action()
      if (!win.isDestroyed()) win.destroy()
    }
    const handleUrl = (target: string): boolean => {
      if (!target.startsWith(redirectUri)) return false
      const params = new URL(target).searchParams
      const code = params.get('code')
      const error = params.get('error')
      if (code) finish(() => resolve(code))
      else if (error === 'access_denied') finish(() => reject(new LoginCancelledError()))
      else {
        const reason = params.get('error_description') ?? error ?? 'erreur inconnue'
        finish(() => reject(new Error(`Connexion Microsoft refusée : ${reason}`)))
      }
      return true
    }

    win.webContents.on('will-redirect', (details) => {
      if (handleUrl(details.url)) details.preventDefault()
    })
    win.webContents.on('will-navigate', (details) => {
      if (handleUrl(details.url)) details.preventDefault()
    })
    win.webContents.on('did-navigate', (_event, target) => handleUrl(target))
    win.webContents.setWindowOpenHandler(({ url: target }) => {
      if (target.startsWith('https://')) void shell.openExternal(target)
      return { action: 'deny' }
    })
    win.once('ready-to-show', () => win.show())
    win.on('closed', () => finish(() => reject(new LoginCancelledError())))
    win.loadURL(url.toString()).catch(() => {
      // L'interception de la redirection interrompt le chargement : rien à faire.
    })
  })
}

async function requestMicrosoftToken(params: Record<string, string>): Promise<MicrosoftTokens> {
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(params)
  })
  const body = (await res.json().catch(() => ({}))) as {
    access_token?: string
    refresh_token?: string
    error?: string
    error_description?: string
  }
  if (!res.ok || !body.access_token || !body.refresh_token) {
    if (body.error === 'invalid_grant') throw new InvalidGrantError('Session Microsoft expirée.')
    throw new Error(`Microsoft a refusé la connexion (${body.error_description ?? body.error ?? res.status}).`)
  }
  return { accessToken: body.access_token, refreshToken: body.refresh_token }
}

export function exchangeAuthorizationCode(code: string): Promise<MicrosoftTokens> {
  const { clientId, redirectUri } = config.microsoft
  return requestMicrosoftToken({
    client_id: clientId,
    code,
    grant_type: 'authorization_code',
    redirect_uri: redirectUri
  })
}

export function refreshMicrosoftTokens(refreshToken: string): Promise<MicrosoftTokens> {
  return requestMicrosoftToken({
    client_id: config.microsoft.clientId,
    refresh_token: refreshToken,
    grant_type: 'refresh_token'
  })
}

interface XboxTokenResponse {
  Token: string
  DisplayClaims: { xui: Array<{ uhs: string }> }
}

function postJson(url: string, body: unknown): Promise<Response> {
  return fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify(body)
  })
}

async function readJson<T>(res: Response): Promise<T> {
  return (await res.json()) as T
}

function formatUuid(id: string): string {
  const hex = id.replace(/-/g, '')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

/** Le jeton Minecraft est un JWT qui contient l'identifiant Xbox (utilisé par la télémétrie). */
function decodeXuid(token: string): string | undefined {
  try {
    const payload = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8')) as {
      xuid?: unknown
    }
    return typeof payload.xuid === 'string' ? payload.xuid : undefined
  } catch {
    return undefined
  }
}

/** Échange un jeton Microsoft contre une session Minecraft. */
export async function loginMinecraft(microsoftAccessToken: string): Promise<MinecraftSession> {
  const xblRes = await postJson(XBL_URL, {
    Properties: {
      AuthMethod: 'RPS',
      SiteName: 'user.auth.xboxlive.com',
      RpsTicket: `d=${microsoftAccessToken}`
    },
    RelyingParty: 'http://auth.xboxlive.com',
    TokenType: 'JWT'
  })
  if (!xblRes.ok) throw new Error(`Connexion au Xbox Live impossible (HTTP ${xblRes.status}).`)
  const xbl = await readJson<XboxTokenResponse>(xblRes)

  const xstsRes = await postJson(XSTS_URL, {
    Properties: { SandboxId: 'RETAIL', UserTokens: [xbl.Token] },
    RelyingParty: 'rp://api.minecraftservices.com/',
    TokenType: 'JWT'
  })
  if (!xstsRes.ok) {
    const body = await readJson<{ XErr?: number }>(xstsRes).catch(() => ({ XErr: undefined }))
    const message = body.XErr !== undefined ? XSTS_ERRORS[String(body.XErr)] : undefined
    throw new Error(message ?? `Autorisation Xbox Live refusée (HTTP ${xstsRes.status}).`)
  }
  const xsts = await readJson<XboxTokenResponse>(xstsRes)
  const userHash = xsts.DisplayClaims.xui[0]?.uhs

  const mcRes = await postJson(MC_LOGIN_URL, {
    identityToken: `XBL3.0 x=${userHash};${xsts.Token}`
  })
  if (mcRes.status === 429) throw new Error('Trop de tentatives de connexion, réessaie dans quelques minutes.')
  if (mcRes.status === 403) {
    throw new Error(
      "Les services Minecraft refusent cette application (identifiant d'application Azure non autorisé)."
    )
  }
  if (!mcRes.ok) throw new Error(`Connexion aux services Minecraft impossible (HTTP ${mcRes.status}).`)
  const mc = await readJson<{ access_token: string; expires_in: number }>(mcRes)

  const profileRes = await fetch(MC_PROFILE_URL, { headers: { authorization: `Bearer ${mc.access_token}` } })
  if (profileRes.status === 404) {
    throw new Error(
      "Ce compte ne possède pas Minecraft: Java Edition (ou n'a pas encore choisi de pseudo sur minecraft.net)."
    )
  }
  if (!profileRes.ok) throw new Error(`Profil Minecraft inaccessible (HTTP ${profileRes.status}).`)
  const profile = (await profileRes.json()) as { id: string; name: string }

  return {
    accessToken: mc.access_token,
    expiresAt: Date.now() + mc.expires_in * 1000,
    uuid: formatUuid(profile.id),
    name: profile.name,
    xuid: decodeXuid(mc.access_token)
  }
}
