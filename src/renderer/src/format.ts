export function formatBytes(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(2)} Go`
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(1)} Mo`
  return `${Math.max(0, Math.round(bytes / 1024))} Ko`
}

export function formatMemory(megabytes: number): string {
  const gigabytes = megabytes / 1024
  return `${Number.isInteger(gigabytes) ? gigabytes : gigabytes.toFixed(1)} Go`
}
