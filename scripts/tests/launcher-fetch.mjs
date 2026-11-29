// Launcher downloads (launcher/lib/fetch.js): a dropped connection (ECONNRESET) is retried, a partly written file is started over,
// HTTP errors and size limits are not retried. Uses a local server that resets the first connections on purpose.
import http from 'node:http'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { fetchText, downloadFile, FetchError } from '../../launcher/lib/fetch.js'

let passed = 0
let failed = 0
const ok = (c, m, extra) => (c ? passed++ : (failed++, console.log('  FAIL:', m, extra ?? '')))
const env = { WISHY_UPDATE_ALLOW_LOOPBACK: '1' }
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'wishy-fetch-'))
const BODY = Buffer.alloc(256 * 1024, 7)

let plan = [] // per request: 'reset' (close the socket before answering), 'cut' (half the body, then close), 'ok', '404'
let hits = 0
const server = http.createServer((req, res) => {
  hits++
  const step = plan.shift() ?? 'ok'
  if (step === 'reset') return req.socket.destroy()
  if (step === '404') { res.writeHead(404); return res.end() }
  res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': BODY.length })
  if (step === 'cut') { res.write(BODY.subarray(0, BODY.length / 2)); return setTimeout(() => req.socket.destroy(), 20) }
  res.end(BODY)
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const url = `http://127.0.0.1:${server.address().port}/file`
const sha = createHash('sha256').update(BODY).digest('hex')

try {
  plan = ['reset', 'ok']; hits = 0
  const t = await fetchText(url, { env, maxBytes: BODY.length })
  ok(t.length === BODY.length && hits === 2, 'fetchText: reset once, then succeeds', { hits })

  plan = ['reset', 'cut', 'ok']; hits = 0
  const dest = path.join(DIR, 'a.bin')
  const r = await downloadFile(url, dest, { env, maxBytes: BODY.length * 2 })
  ok(r.sha256 === sha && r.bytes === BODY.length && fs.readFileSync(dest).equals(BODY) && hits === 3, 'downloadFile: reset and cut body, third attempt complete', { hits, bytes: r.bytes })

  plan = ['reset', 'reset', 'reset', 'reset']; hits = 0
  let e = await downloadFile(url, path.join(DIR, 'b.bin'), { env, maxBytes: BODY.length * 2 }).catch((x) => x)
  ok(e instanceof FetchError && e.code === 'download_failed' && hits === 3 && !fs.existsSync(path.join(DIR, 'b.bin')), 'gives up after 3 attempts, no partial file left', { hits, code: e?.code })

  plan = ['404', 'ok']; hits = 0
  e = await fetchText(url, { env }).catch((x) => x)
  ok(e instanceof FetchError && /HTTP 404/.test(e.message) && hits === 1, 'HTTP errors are not retried', { hits })

  plan = ['ok', 'ok']; hits = 0
  e = await downloadFile(url, path.join(DIR, 'c.bin'), { env, maxBytes: 1000 }).catch((x) => x)
  ok(e instanceof FetchError && e.code === 'artifact_too_large' && hits === 1, 'size limit is not retried', { hits, code: e?.code })
} finally {
  server.close()
  fs.rmSync(DIR, { recursive: true, force: true })
}
console.log(`launcher-fetch: ${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
