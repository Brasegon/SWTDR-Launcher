#!/usr/bin/env node
/**
 * Petit serveur HTTP statique pour tester une distribution en local, avant de la mettre en ligne.
 *
 *   node tools/serve-distribution.mjs [dossier] [port]     (par défaut : ./distribution 8080)
 *
 * Puis lancer le launcher avec : LAUNCHER_MANIFEST_URL=http://localhost:8080/manifest.json
 */
import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join, normalize, resolve, sep } from 'node:path'

const root = resolve(process.argv[2] ?? 'distribution')
const port = Number(process.argv[3] ?? 8080)

const server = createServer(async (req, res) => {
  try {
    const pathname = decodeURIComponent(new URL(req.url ?? '/', 'http://localhost').pathname)
    const file = normalize(join(root, pathname))
    if (file !== root && !file.startsWith(root + sep)) throw new Error('forbidden')
    const info = await stat(file)
    if (!info.isFile()) throw new Error('not a file')
    res.writeHead(200, {
      'content-length': info.size,
      'content-type': file.endsWith('.json') ? 'application/json' : 'application/octet-stream',
      'cache-control': 'no-cache'
    })
    createReadStream(file).pipe(res)
    console.log(`200 ${pathname}`)
  } catch {
    res.writeHead(404).end()
    console.log(`404 ${req.url}`)
  }
})

server.listen(port, '127.0.0.1', () => {
  console.log(`Distribution servie depuis ${root}`)
  console.log(`Manifest : http://localhost:${port}/manifest.json`)
})
