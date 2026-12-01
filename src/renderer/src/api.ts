import type { ErrorCode, IpcResult, LauncherApi } from '../../shared/types'

export class LauncherError extends Error {
  constructor(
    message: string,
    readonly code?: ErrorCode
  ) {
    super(message)
    this.name = 'LauncherError'
  }
}

function unwrap<T>(result: IpcResult<T>): T {
  if (result.ok) return result.data
  throw new LauncherError(result.error.message, result.error.code)
}

const bridge = window.launcherBridge

/** API typée du launcher : les erreurs du processus principal deviennent des exceptions. */
export const launcher: LauncherApi = {
  getInfo: async () => unwrap(await bridge.getInfo()),
  getServerInfo: async () => unwrap(await bridge.getServerInfo()),
  getServerStatus: async () => unwrap(await bridge.getServerStatus()),
  getAccount: async () => unwrap(await bridge.getAccount()),
  loginMicrosoft: async () => unwrap(await bridge.loginMicrosoft()),
  loginOffline: async (name) => unwrap(await bridge.loginOffline(name)),
  logout: async () => unwrap(await bridge.logout()),
  getSettings: async () => unwrap(await bridge.getSettings()),
  updateSettings: async (patch) => unwrap(await bridge.updateSettings(patch)),
  chooseInstallDirectory: async () => unwrap(await bridge.chooseInstallDirectory()),
  resetInstallDirectory: async () => unwrap(await bridge.resetInstallDirectory()),
  play: async (options) => unwrap(await bridge.play(options)),
  getGameState: async () => unwrap(await bridge.getGameState()),
  getUpdateStatus: async () => unwrap(await bridge.getUpdateStatus()),
  checkForUpdates: async () => unwrap(await bridge.checkForUpdates()),
  installUpdate: async () => unwrap(await bridge.installUpdate()),
  openGameDirectory: async () => unwrap(await bridge.openGameDirectory()),
  openLogsDirectory: async () => unwrap(await bridge.openLogsDirectory()),
  windowMinimize: () => bridge.windowMinimize(),
  windowClose: () => bridge.windowClose(),
  onProgress: (listener) => bridge.onProgress(listener),
  onGameState: (listener) => bridge.onGameState(listener),
  onUpdateStatus: (listener) => bridge.onUpdateStatus(listener)
}

export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function errorCodeOf(error: unknown): ErrorCode | undefined {
  return error instanceof LauncherError ? error.code : undefined
}
