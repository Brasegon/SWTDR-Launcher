/**
 * Types partagés entre le processus principal, le preload et l'interface.
 */

export type AccountType = 'microsoft' | 'offline'

export interface AccountInfo {
  type: AccountType
  uuid: string
  name: string
}

/** Comportement du launcher une fois le jeu démarré. */
export type AfterLaunchAction = 'hide' | 'keep' | 'close'

export interface LauncherSettings {
  /** Mémoire maximale allouée au jeu, en Mo. */
  memoryMb: number
  /** Arguments JVM supplémentaires, séparés par des espaces. */
  jvmArgs: string
  afterLaunch: AfterLaunchAction
  /** Se connecter directement au serveur au lancement du jeu. */
  autoConnect: boolean
}

export interface LauncherInfo {
  /** Nom affiché du serveur (ex. « Star Wars: The Dark Republic »). */
  name: string
  /** Nom court, sans caractères spéciaux (ex. « SWTDR »). */
  shortName: string
  version: string
  isDev: boolean
  /** Le mode hors-ligne n'est disponible qu'en développement. */
  offlineAllowed: boolean
  totalMemoryMb: number
  /** Mémoire maximale réglable dans les paramètres. */
  maxMemoryMb: number
  /** Dossier d'installation (Java, Minecraft, NeoForge, dossier du jeu). */
  installDirectory: string
  defaultInstallDirectory: string
  /** Dossier du jeu : mods, config, saves, captures d'écran… */
  gameDirectory: string
}

/** Résultat d'un changement de dossier d'installation. */
export interface InstallDirectoryChange {
  directory: string
  /** L'installation existante a été déplacée dans le nouveau dossier. */
  moved: boolean
  /** Le dossier choisi contenait déjà une installation, utilisée telle quelle. */
  reusedExisting: boolean
  /** Ancien dossier, s'il existe encore sur le disque. */
  previousDirectory?: string
  info: LauncherInfo
}

/** Informations sur le serveur, issues du manifest. */
export interface ServerInfo {
  name: string
  minecraft: string
  neoforge: string
  address?: string
}

export interface ServerStatus {
  online: boolean
  address: string
  playersOnline?: number
  playersMax?: number
  version?: string
  motd?: string
  latencyMs?: number
}

export type ProgressUnit = 'bytes' | 'items'

export interface ProgressEvent {
  /** Étape en cours (à partir de 1). */
  step: number
  totalSteps: number
  label: string
  current?: number
  total?: number
  unit?: ProgressUnit
}

export type GameState = 'idle' | 'preparing' | 'running'

export interface GameStateEvent {
  state: GameState
  /** Message d'erreur (préparation échouée, plantage du jeu…). */
  error?: string
  exitCode?: number | null
}

/**
 * État des mises à jour du launcher.
 * `unsupported` : désactivées (développement) ; `ready` : téléchargée, installée au redémarrage.
 */
export type UpdateState = 'unsupported' | 'idle' | 'checking' | 'downloading' | 'ready' | 'error'

export interface UpdateStatus {
  state: UpdateState
  /** Version disponible ou téléchargée. */
  version?: string
  /** Progression du téléchargement, de 0 à 100. */
  percent?: number
  /** La dernière vérification n'a trouvé aucune mise à jour. */
  upToDate?: boolean
  error?: string
}

/** Codes d'erreur que l'interface sait traiter spécifiquement. */
export type ErrorCode = 'AUTH_REQUIRED' | 'LOGIN_CANCELLED'

export type IpcResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: { message: string; code?: ErrorCode } }

/** API exposée à l'interface via le preload (`window.launcher`). */
export interface LauncherApi {
  getInfo(): Promise<LauncherInfo>
  getServerInfo(): Promise<ServerInfo | null>
  getServerStatus(): Promise<ServerStatus | null>

  getAccount(): Promise<AccountInfo | null>
  loginMicrosoft(): Promise<AccountInfo>
  loginOffline(name: string): Promise<AccountInfo>
  logout(): Promise<void>

  getSettings(): Promise<LauncherSettings>
  updateSettings(patch: Partial<LauncherSettings>): Promise<LauncherSettings>
  /** Ouvre le sélecteur de dossier ; `null` si le joueur annule. */
  chooseInstallDirectory(): Promise<InstallDirectoryChange | null>
  resetInstallDirectory(): Promise<InstallDirectoryChange>

  play(options?: { repair?: boolean }): Promise<void>
  getGameState(): Promise<GameStateEvent>

  getUpdateStatus(): Promise<UpdateStatus>
  checkForUpdates(): Promise<UpdateStatus>
  /** Redémarre le launcher pour installer la mise à jour téléchargée. */
  installUpdate(): Promise<void>

  openGameDirectory(): Promise<void>
  openLogsDirectory(): Promise<void>

  windowMinimize(): void
  windowClose(): void

  onProgress(listener: (event: ProgressEvent) => void): () => void
  onGameState(listener: (event: GameStateEvent) => void): () => void
  onUpdateStatus(listener: (status: UpdateStatus) => void): () => void
}

/**
 * API brute exposée par le preload (`window.launcherBridge`) : les méthodes
 * asynchrones renvoient un `IpcResult`, pour conserver les codes d'erreur.
 */
export type LauncherBridge = {
  [K in keyof LauncherApi]: LauncherApi[K] extends (...args: infer A) => Promise<infer R>
    ? (...args: A) => Promise<IpcResult<R>>
    : LauncherApi[K]
}
