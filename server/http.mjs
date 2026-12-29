// A team server (core.mjs) behind Node's own HTTP server.
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'

/**
 * Whom failed sign-ins are counted against. Behind proxies, the address is the one the first trusted proxy saw: each
 * proxy adds one to the right of X-Forwarded-For, so anything further left is whatever the caller chose to send.
 */
export function clientAddress(req, proxies = 0) {
  const seen = proxies > 0 ? String(req.headers['x-forwarded-for'] ?? '').split(',').map((a) => a.trim()).filter(Boolean) : []
  return seen[seen.length - proxies] || req.socket.remoteAddress
}

export const listen = (team, port, ready, { proxies = 0 } = {}) =>
  createServer(async (req, res) => {
    try {
      const { status, headers, body } = await team.handle(req, { address: clientAddress(req, proxies) })
      res.writeHead(status, headers)
      res.end(body)
    } catch (e) {
      console.error(e)
      res.destroy()
    }
  }).listen(port, ready)

const PAGES = [['/board', 'board.html', 'text/html'], ['/board.js', 'board.js', 'text/javascript'], ['/board.css', 'board.css', 'text/css'], ['/mark.svg', 'mark.svg', 'image/svg+xml'], ['/connect', 'connect.html', 'text/html'], ['/connect.js', 'connect.js', 'text/javascript'], ['/passkey.js', 'passkey.js', 'text/javascript'], ['/notify.mjs', 'notify.mjs', 'text/javascript'], ['/theme.js', 'theme.js', 'text/javascript'], ['/review', 'board.html', 'text/html']]

/** The board's page, read from web/. It holds no data: everything it shows comes from the API, with the reader's own sign-in. */
export const boardPages = () =>
  Object.fromEntries(PAGES.map(([path, file, type]) => [path, { type: `${type}; charset=utf-8`, text: readFileSync(new URL(`./web/${file}`, import.meta.url), 'utf8') }]))
