import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type { GameStateEvent, LauncherBridge, ProgressEvent, UpdateStatus } from '../shared/types'

function subscribe<T>(channel: string, listener: (payload: T) => void): () => void {
  const wrapped = (_event: IpcRendererEvent, payload: T): void => listener(payload)
  ipcRenderer.on(channel, wrapped)
  return () => {
    ipcRenderer.removeListener(channel, wrapped)
  }
}

/** Pont minimal entre l'interface et le processus principal (aucun accès direct à Node). */
const bridge: LauncherBridge = {
  getInfo: () => ipcRenderer.invoke('launcher:info'),
  getServerInfo: () => ipcRenderer.invoke('server:info'),
  getServerStatus: () => ipcRenderer.invoke('server:status'),

  getAccount: () => ipcRenderer.invoke('account:get'),
  loginMicrosoft: () => ipcRenderer.invoke('account:login-microsoft'),
  loginOffline: (name) => ipcRenderer.invoke('account:login-offline', name),
  logout: () => ipcRenderer.invoke('account:logout'),

  getSettings: () => ipcRenderer.invoke('settings:get'),
  updateSettings: (patch) => ipcRenderer.invoke('settings:update', patch),
  chooseInstallDirectory: () => ipcRenderer.invoke('install-dir:choose'),
  resetInstallDirectory: () => ipcRenderer.invoke('install-dir:reset'),

  play: (options) => ipcRenderer.invoke('game:play', options),
  getGameState: () => ipcRenderer.invoke('game:get-state'),

  getUpdateStatus: () => ipcRenderer.invoke('update:get-status'),
  checkForUpdates: () => ipcRenderer.invoke('update:check'),
  installUpdate: () => ipcRenderer.invoke('update:install'),

  openGameDirectory: () => ipcRenderer.invoke('shell:open-game-dir'),
  openLogsDirectory: () => ipcRenderer.invoke('shell:open-logs'),

  windowMinimize: () => ipcRenderer.send('window:minimize'),
  windowClose: () => ipcRenderer.send('window:close'),

  onProgress: (listener) => subscribe<ProgressEvent>('game:progress', listener),
  onGameState: (listener) => subscribe<GameStateEvent>('game:state-changed', listener),
  onUpdateStatus: (listener) => subscribe<UpdateStatus>('update:status-changed', listener)
}

contextBridge.exposeInMainWorld('launcherBridge', bridge)
