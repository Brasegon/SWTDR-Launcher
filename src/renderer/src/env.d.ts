import type { LauncherBridge } from '../../shared/types'

declare global {
  interface Window {
    launcherBridge: LauncherBridge
  }
}

export {}
