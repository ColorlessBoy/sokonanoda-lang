/** Loopback-only management API for dsh-restart, served on the profile's existing Web server. */

/** Maximum request body accepted by the JSON endpoints. */
const MAX_BODY_BYTES = 8 * 1024
/** Hosts that keep the management API local; a profile bound elsewhere gets no route at all. */
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]'])
/** Marker header a browser cannot attach cross-site without a preflight this server never answers. */
const MARKER_HEADER = 'x-dsh-restart'
const MARKER_VALUE = '1'

/** Whether the profile's listener is local enough to expose a restart control. */
export function isLoopback(host) {
  return typeof host === 'string' && LOOPBACK_HOSTS.has(host.trim().toLowerCase())
}

/** Write one JSON response; every management answer is uncached and non-sniffable. */
function json(res, status, value) {
  const body = JSON.stringify(value, null, 2) + '\n'
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'content-length': Buffer.byteLength(body),
  })
  res.end(body)
}

/** Read and parse a bounded JSON body; an empty body means "no options". */
async function readJsonBody(req) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    const bytes = Buffer.from(chunk)
    size += bytes.length
    if (size > MAX_BODY_BYTES) {
      const error = new Error(`request body exceeds ${MAX_BODY_BYTES} bytes`)
      error.status = 400
      throw error
    }
    chunks.push(bytes)
  }
  if (size === 0) return {}
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error('body must be a JSON object')
    return value
  } catch (error) {
    const failure = new Error(`invalid JSON body: ${String(error?.message ?? error)}`)
    failure.status = 400
    throw failure
  }
}

/** Convert one request's override fields into coordinator options. */
function optionsFrom(body) {
  const options = {}
  if (body.timeoutMs !== undefined) {
    if (typeof body.timeoutMs !== 'number' || !Number.isFinite(body.timeoutMs) || body.timeoutMs < 0) {
      const error = new Error('timeoutMs must be a non-negative number')
      error.status = 400
      throw error
    }
    options.timeoutMs = body.timeoutMs
  }
  if (body.force !== undefined) {
    if (typeof body.force !== 'boolean') {
      const error = new Error('force must be a boolean')
      error.status = 400
      throw error
    }
    options.force = body.force
  }
  return options
}

/** Wrap one async handler so failures answer JSON instead of hanging the socket. */
function guarded(res, handler) {
  return Promise.resolve()
    .then(handler)
    .catch(error => {
      const status = typeof error?.status === 'number' ? error.status : 500
      json(res, status, { ok: false, error: String(error?.message ?? error) })
    })
}

/**
 * Register the management API on a Web server, and return one disposer that removes every route.
 * A non-loopback listener gets no route: restart control must not be reachable from the network.
 * @param {object} options
 * @param {object} options.webServer - the profile's `ctx.webServer` service.
 * @param {object} options.coordinator - the plugin's {@link RestartCoordinator}.
 * @param {object} options.config - validated plugin configuration.
 * @param {(message: string, detail?: unknown) => void} options.log - diagnostics sink.
 * @returns {() => void} the disposer removing every registered route (a no-op when disabled or non-loopback).
 */
export function installManagementRoutes({ webServer, coordinator, config, log }) {
  if (!webServer || typeof webServer.register !== 'function') return () => {}
  if (!config.http) {
    log('management API disabled by config.http=false')
    return () => {}
  }
  if (!isLoopback(webServer.host)) {
    log('management API not installed: the Web server is not bound to loopback', { host: webServer.host })
    return () => {}
  }
  const base = config.httpPath
  if (base === '') {
    log('management API not installed: config.httpPath is empty')
    return () => {}
  }
  const disposers = []
  const route = (path, handler) => {
    disposers.push(webServer.register({ kind: 'exact', path, auth: 'anonymous', handler }))
  }
  const admit = (req, res) => {
    if (req.headers[MARKER_HEADER] !== MARKER_VALUE) {
      json(res, 403, { ok: false, error: `missing ${MARKER_HEADER}: ${MARKER_VALUE} header` })
      return false
    }
    return true
  }
  route(`${base}/api/state`, (req, res) => {
    if (req.method !== 'GET') return json(res, 405, { ok: false, error: 'method not allowed' })
    if (!admit(req, res)) return
    json(res, 200, { ok: true, state: coordinator.status() })
  })
  route(`${base}/api/prepare`, (req, res) => {
    if (req.method !== 'POST') return json(res, 405, { ok: false, error: 'method not allowed' })
    if (!admit(req, res)) return
    void guarded(res, async () => {
      const options = optionsFrom(await readJsonBody(req))
      const report = await coordinator.prepare({ ...options, source: 'http-prepare', persist: false })
      json(res, 200, { ok: true, report })
    })
  })
  route(`${base}/api/restart`, (req, res) => {
    if (req.method !== 'POST') return json(res, 405, { ok: false, error: 'method not allowed' })
    if (!admit(req, res)) return
    void guarded(res, async () => {
      const options = optionsFrom(await readJsonBody(req))
      const result = await coordinator.restart({ ...options, source: 'http' })
      json(res, 200, { ok: true, trigger: result.trigger, report: result.report })
    })
  })
  route(`${base}/api/cancel`, (req, res) => {
    if (req.method !== 'POST') return json(res, 405, { ok: false, error: 'method not allowed' })
    if (!admit(req, res)) return
    json(res, 200, { ok: true, cancelled: coordinator.cancel() })
  })
  log('management API installed', { path: base })
  return () => {
    for (const dispose of disposers.reverse()) {
      try {
        dispose()
      } catch {
        // A route already removed by server teardown is fine.
      }
    }
  }
}
