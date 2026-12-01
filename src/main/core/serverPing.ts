import { resolveSrv } from 'node:dns/promises'
import { connect } from 'node:net'

/** Réponse du protocole « Server List Ping » de Minecraft. */
export interface PingResponse {
  version?: { name?: string; protocol?: number }
  players?: { max?: number; online?: number }
  description?: unknown
  latencyMs: number
}

function writeVarInt(value: number): Buffer {
  const bytes: number[] = []
  let remaining = value >>> 0
  do {
    let byte = remaining & 0x7f
    remaining >>>= 7
    if (remaining !== 0) byte |= 0x80
    bytes.push(byte)
  } while (remaining !== 0)
  return Buffer.from(bytes)
}

function readVarInt(buffer: Buffer, offset: number): { value: number; size: number } | null {
  let value = 0
  let size = 0
  let byte: number
  do {
    if (offset + size >= buffer.length) return null
    byte = buffer[offset + size]
    value |= (byte & 0x7f) << (7 * size)
    size++
    if (size > 5) throw new Error('Réponse du serveur invalide.')
  } while (byte & 0x80)
  return { value, size }
}

function packet(id: number, payload: Buffer): Buffer {
  const body = Buffer.concat([writeVarInt(id), payload])
  return Buffer.concat([writeVarInt(body.length), body])
}

function mcString(value: string): Buffer {
  const bytes = Buffer.from(value, 'utf8')
  return Buffer.concat([writeVarInt(bytes.length), bytes])
}

/** Convertit un composant de texte Minecraft en texte brut (sans codes couleur). */
export function chatToText(component: unknown): string {
  if (typeof component === 'string') return component.replace(/§./g, '')
  if (Array.isArray(component)) return component.map(chatToText).join('')
  if (component && typeof component === 'object') {
    const { text, extra } = component as { text?: unknown; extra?: unknown }
    return chatToText(text ?? '') + (Array.isArray(extra) ? extra.map(chatToText).join('') : '')
  }
  return ''
}

async function resolveTarget(host: string, port?: number): Promise<{ host: string; port: number }> {
  if (port !== undefined) return { host, port }
  try {
    const [record] = await resolveSrv(`_minecraft._tcp.${host}`)
    if (record) return { host: record.name, port: record.port }
  } catch {
    // Pas d'enregistrement SRV : port par défaut.
  }
  return { host, port: 25565 }
}

export async function pingServer(host: string, port?: number, timeoutMs = 5000): Promise<PingResponse> {
  const target = await resolveTarget(host, port)
  return new Promise((resolve, reject) => {
    const start = Date.now()
    const socket = connect(target.port, target.host)
    let received = Buffer.alloc(0)
    socket.setTimeout(timeoutMs, () => socket.destroy(new Error('Le serveur ne répond pas.')))
    socket.on('error', reject)
    socket.on('connect', () => {
      const portBytes = Buffer.alloc(2)
      portBytes.writeUInt16BE(target.port)
      const handshake = packet(
        0x00,
        Buffer.concat([writeVarInt(-1), mcString(host), portBytes, writeVarInt(1)])
      )
      socket.write(Buffer.concat([handshake, packet(0x00, Buffer.alloc(0))]))
    })
    socket.on('data', (chunk: Buffer) => {
      received = Buffer.concat([received, chunk])
      try {
        const length = readVarInt(received, 0)
        if (!length || received.length < length.size + length.value) return
        let offset = length.size
        const id = readVarInt(received, offset)
        if (!id || id.value !== 0x00) throw new Error('Réponse du serveur inattendue.')
        offset += id.size
        const jsonLength = readVarInt(received, offset)
        if (!jsonLength) throw new Error('Réponse du serveur incomplète.')
        offset += jsonLength.size
        const json = received.subarray(offset, offset + jsonLength.value).toString('utf8')
        socket.destroy()
        resolve({ ...(JSON.parse(json) as Omit<PingResponse, 'latencyMs'>), latencyMs: Date.now() - start })
      } catch (error) {
        socket.destroy()
        reject(error)
      }
    })
  })
}
