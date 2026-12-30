// Writes an OpenAPI description of the team server's routes for ZAP's API scan, read from the server itself so a new
// route is scanned without anyone listing it here. Field names come from what each route reads of its request.
// Usage: node scripts/security/openapi.mjs <server address> <file>   (needs `npm ci` in server/)
import { writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

/** Answered before the route table (see `answer` in server/core.mjs), so they are named here. */
export const OUTSIDE = [
  ['GET', '/health'],
  ['GET', '/v1/sso'],
  ['POST', '/v1/sso', ['idToken']],
  ['GET', '/v1/help/notices'],
  ['POST', '/v1/invites/redeem', ['invite']],
  ['POST', '/v1/session/refresh', ['refreshToken']],
  ['POST', '/v1/web/session', ['code']],
  ['POST', '/v1/web/passkeys/challenge'],
  ['POST', '/v1/web/passkeys/signin'],
  ['POST', '/mcp', ['jsonrpc', 'id', 'method', 'params']]
]

/** The body fields and query parameters a route's source reads. */
export function inputs(source) {
  const all = (pattern) => [...source.matchAll(pattern)].map((m) => m[1])
  const fields = [
    ...all(/(?:const|let) \{ ([^}]*)\} = await body\(req\b/g).flatMap((list) => list.split(',').map((f) => f.split(/[:=]/)[0].trim())),
    ...all(/\b(?:given|sent)\.(\w+)/g)
  ]
  return {
    fields: [...new Set(fields.filter((f) => /^\w+$/.test(f)))],
    query: [...new Set(all(/searchParams\.(?:get|getAll|has)\('(\w+)'\)/g))],
    takesBody: /await body\(req\b/.test(source)
  }
}

/** `routes` is the server's own list: { method, path, run }. */
export function spec(routes, address) {
  const listed = [
    ...OUTSIDE.map(([method, path, fields = []]) => ({ method, path, fields, query: [], takesBody: method === 'POST' })),
    ...routes.map((r) => ({ method: r.method, path: r.path, ...inputs(String(r.run)) }))
  ]
  // A route that reads its body in a way not seen above is given every field name there is.
  const every = [...new Set(listed.flatMap((r) => r.fields))]
  const paths = {}
  for (const { method, path, fields, query, takesBody } of listed) {
    const operation = {
      operationId: `${method.toLowerCase()}${path.replaceAll(/\W+/g, '_')}`,
      parameters: query.map((name) => ({ name, in: 'query', required: false, schema: { type: 'string' }, example: '1' })),
      responses: { 200: { description: 'ok' } }
    }
    if (takesBody) {
      const properties = Object.fromEntries((fields.length ? fields : every).map((f) => [f, { type: 'string', example: 'zap' }]))
      operation.requestBody = { content: { 'application/json': { schema: { type: 'object', properties } } } }
    }
    ;(paths[path] ??= {})[method.toLowerCase()] = operation
  }
  return { openapi: '3.0.3', info: { title: 'AgentDeck team server', version: '1' }, servers: [{ url: address }], paths }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [address, file] = process.argv.slice(2)
  const { teamServer } = await import('../../server/core.mjs')
  // Only the route list is read: nothing is asked of this stand-in database. `serverAdmin` adds the owner's routes.
  const { routes } = teamServer({ pool: { query: async () => ({ rows: [] }) }, adminTokens: ['unused-'.repeat(4)], teamName: 'scan', serverAdmin: {} })
  const out = spec(routes, address)
  writeFileSync(file, JSON.stringify(out))
  console.log(`${Object.values(out.paths).reduce((n, p) => n + Object.keys(p).length, 0)} operations described`)
}
