// Browser sign-in for AI assistants (OAuth 2.1 with PKCE), so claude.ai, Claude Code and other MCP clients connect with
// nothing but this server's address: they open the page below, the person pastes their invite code, and the client gets
// tokens that rotate by themselves (see sessions.mjs). Clients are public and hold no secret, so what protects them is the
// list of addresses a sign-in may return to, PKCE, and codes that work once.
import { createHash, randomBytes } from 'node:crypto'
import { cut, oneLine, readBody } from './input.mjs'

const CODE_MS = 60_000
const MAX_FORM = 16_384
const CALLBACKS = ['https://claude.ai/api/mcp/auth_callback', 'https://claude.com/api/mcp/auth_callback']
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]'])
const sha256 = (s) => createHash('sha256').update(s).digest('hex')
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)

/** A request made by a page of this server, not by another site using the person's cookie. */
export function sameOrigin(headers, base) {
  const site = headers['sec-fetch-site']
  if (site) return site === 'same-origin'
  return !!headers.origin && headers.origin === new URL(base).origin
}

/** Whether a sign-in may return here: Claude's own pages, a program on the person's computer, or what the host added. */
export function allowedRedirect(uri, extra = []) {
  if (typeof uri !== 'string' || uri.length > 500) return false
  if (CALLBACKS.includes(uri) || extra.includes(uri)) return true
  let u
  try {
    u = new URL(uri)
  } catch {
    return false
  }
  return u.protocol === 'http:' && LOOPBACK.has(u.hostname) && !u.username && !u.password && !u.hash
}

const STYLE = { 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'cache-control': 'no-store', 'x-frame-options': 'DENY' }
const json = (status, data) => ({ status, headers: { ...STYLE, 'content-type': 'application/json' }, body: JSON.stringify(data) })

/** A page with a form. `returnsTo` is where a successful sign-in redirects, which the form must be allowed to follow. */
const html = (status, body, returnsTo) => ({
  status,
  headers: {
    ...STYLE,
    'content-type': 'text/html; charset=utf-8',
    'content-security-policy': `default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'${returnsTo ? ` ${new URL(returnsTo).origin}` : ''}`
  },
  body: `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="dark light"><title>Connect to AgentDeck</title><link rel="icon" href="../mark.svg" type="image/svg+xml"><link rel="stylesheet" href="../board.css"><script src="../theme.js"></script></head><body><main class="signin glass"><img src="../mark.svg" alt="" width="72" height="72">${body}</main></body></html>`
})

async function form(req, HttpError) {
  const text = await readBody(req, MAX_FORM)
  if (text === null) throw new HttpError(413, 'body too large')
  return Object.fromEntries(new URLSearchParams(text))
}

/** The request a client opens the page with; throws what is wrong with it. */
function asked(q, extra) {
  if (!allowedRedirect(q.redirect_uri, extra)) throw new Error('This app asked to return to an address this server does not allow.')
  if (q.response_type !== 'code' || q.code_challenge_method !== 'S256' || !/^[A-Za-z0-9_-]{43,128}$/.test(q.code_challenge ?? '')) throw new Error('This app’s sign-in request is incomplete. Update it and try again.')
  return { redirect_uri: q.redirect_uri, response_type: 'code', code_challenge: q.code_challenge, code_challenge_method: 'S256', state: String(q.state ?? '').slice(0, 1000), client_id: String(q.client_id ?? '').slice(0, 200) }
}

export function oauth({ keys, pool, HttpError, signIns, teamName, redirects = [], adminHashes, attempts, challenges, browser, browserDays, now = Date.now }) {
  /** `typed`: the name and the tick somebody had filled in, given back beside an error. */
  const consent = async (params, base, address, error, typed = {}, withKey = true) => {
    const host = new URL(params.redirect_uri).host
    const hidden = Object.entries(params).map(([k, v]) => `<input type="hidden" name="${k}" value="${esc(v)}">`).join('')
    // Each page with the passkey button makes a challenge, a row anybody can ask for: one address gets so many a minute, with
    // those of the web page (core.mjs). Past that the page is there without the button.
    const room = keys && withKey && !challenges?.limited(address)
    if (room) challenges?.failed(address)
    const passkey = room
      ? `<input type="hidden" id="passkey-answer" name="passkey"><button type="button" id="passkey-connect" data-challenge="${esc(await keys.challenge(null))}" data-rp="${esc(new URL(base).hostname)}" hidden>Connect with a passkey</button><script src="../passkey.js" defer></script>`
      : ''
    return html(
      error ? 400 : 200,
      `<h1>Connect to ${esc(teamName)}</h1>
<p class="muted">An assistant at <b>${esc(host)}</b> wants to use your team’s lessons and show what it is working on.</p>
<form method="post" action="authorize">${hidden}
<label for="code">Your invite code</label>
<input id="code" name="code" type="password" autocomplete="off" spellcheck="false" required autofocus placeholder="adk1_…">
<label for="name">Your name <span class="muted">(with the admin code)</span></label>
<input id="name" name="name" autocomplete="name" maxlength="100"${typed.name ? ` value="${esc(typed.name)}"` : ''}>
<label class="check"><input type="checkbox" name="manage" value="1"${typed.manage ? ' checked' : ''}> Let this assistant invite and remove people (admins only)</label>
<button type="submit" class="primary">Connect</button>
${passkey}
${error ? `<p class="error" role="alert">${esc(error)}</p>` : ''}
</form>
<p class="muted small">Only continue if you started this yourself. Type the code here, never into a chat.</p>`,
      params.redirect_uri
    )
  }

  const footer = '<p class="muted small">Only continue if you started this yourself.</p>'

  /** The connect page for a host that knows the browser: one button, and no code to paste. */
  async function hosted(req, params, base) {
    const person = await browser(req.headers)
    if (!person) return html(401, `<h1>Connect to ${esc(teamName)}</h1><p class="error">Sign in to ${esc(teamName)} in this browser first, then reload this page.</p>`)
    if (req.method === 'POST') {
      if (!sameOrigin(req.headers, base)) return html(403, `<h1>Cannot connect</h1><p class="error">This request did not come from this page. Start again from your assistant.</p>`)
      return grant(params, { memberId: person.id }, 'mcp-agent', null)
    }
    const hidden = Object.entries(params).map(([k, v]) => `<input type="hidden" name="${k}" value="${esc(v)}">`).join('')
    const page = html(
      200,
      `<h1>Connect to ${esc(teamName)}</h1>
<p class="muted">An assistant at <b>${esc(new URL(params.redirect_uri).host)}</b> wants to use your team’s lessons and show what it is working on. You are signed in as <b>${esc(person.name)}</b>.</p>
<form method="post" action="authorize">${hidden}<button type="submit" class="primary">Connect</button></form>
${footer}`,
      params.redirect_uri
    )
    // With no-referrer a browser sends the form with "Origin: null", which would look like another site.
    page.headers['referrer-policy'] = 'same-origin'
    return page
  }

  /** A one-time code for the assistant, sent back where it asked. */
  async function grant(params, who, scope, name) {
    const code = randomBytes(32).toString('base64url')
    await pool.query('delete from oauth_codes where expires_at < $1', [new Date(now()).toISOString()])
    await pool.query(
      'insert into oauth_codes (code_hash, member_id, admin_hash, scope, name, redirect_uri, challenge, expires_at) values ($1, $2, $3, $4, $5, $6, $7, $8)',
      [sha256(code), who.memberId ?? null, who.adminHash ?? null, scope, name, params.redirect_uri, params.code_challenge, new Date(now() + CODE_MS).toISOString()]
    )
    const to = new URL(params.redirect_uri)
    to.searchParams.set('code', code)
    if (params.state) to.searchParams.set('state', params.state)
    return { status: 302, headers: { ...STYLE, location: to.href }, body: '' }
  }

  async function authorize(req, q, address, base) {
    let params
    try {
      params = asked(q, redirects)
    } catch (e) {
      return html(400, `<h1>Cannot connect</h1><p class="error">${esc(e.message)}</p>`)
    }
    if (browser) return hosted(req, params, base)
    if (req.method === 'GET') return consent(params, base, address)
    const typed = { name: String(q.name ?? '').slice(0, 100), manage: q.manage === '1' }
    if (await attempts.limited(address)) return consent(params, base, address, 'Too many wrong codes. Wait a minute and try again.', typed, false)
    let who
    try {
      if (keys && q.passkey) {
        let sent
        try {
          sent = JSON.parse(q.passkey)
        } catch {
          sent = null
        }
        who = await keys.use(sent)
        who.role ??= 'member'
      } else who = await signIns.use(q.code)
    } catch (e) {
      if (!(e instanceof HttpError)) throw e
      await attempts.failed(address)
      return consent(params, base, address, q.passkey ? 'That passkey did not work. Use an invite code.' : 'That code did not work. Codes work once and run out after a while: ask your admin for a new one.', typed)
    }
    const admin = who.adminHash || who.role === 'admin'
    const scope = q.manage === '1' && admin ? 'mcp-admin' : 'mcp-agent'
    const name = who.adminHash ? cut(oneLine(q.name ?? ''), 100) || null : null
    return grant(params, who, scope, name)
  }

  const answer = ({ token, refreshToken, expiresIn }) => json(200, { access_token: token, token_type: 'Bearer', expires_in: expiresIn, refresh_token: refreshToken })
  const bad = (error, description, status = 400) => json(status, { error, error_description: description })

  // Only wrong requests are slowed down: behind a proxy everyone shares an address, and one bad client must not stop
  // the others renewing their sign-ins.
  async function refused(address, description) {
    if (await attempts.limited(address)) return bad('temporarily_unavailable', 'too many failed sign-ins; try again in a minute', 429)
    await attempts.failed(address)
    return bad('invalid_grant', description)
  }

  async function token(req, address) {
    const f = await form(req, HttpError)
    if (f.grant_type === 'refresh_token') {
      try {
        const { adminHash, ...pair } = await signIns.refresh(f.refresh_token)
        if (adminHash && !adminHashes().includes(adminHash)) return bad('invalid_grant', 'the server token was changed')
        return answer(pair)
      } catch (e) {
        if (!(e instanceof HttpError)) throw e
        if (e.status === 409) return bad('temporarily_unavailable', e.message, 503)
        return refused(address, e.message)
      }
    }
    if (f.grant_type !== 'authorization_code') return bad('unsupported_grant_type', 'use authorization_code or refresh_token')
    const { rows } = await pool.query('delete from oauth_codes where code_hash = $1 returning member_id, admin_hash, scope, name, redirect_uri, challenge, expires_at', [sha256(String(f.code ?? ''))])
    const c = rows[0]
    const proof = createHash('sha256').update(String(f.code_verifier ?? '')).digest('base64url')
    if (!c || new Date(c.expires_at).getTime() <= now() || c.redirect_uri !== f.redirect_uri || c.challenge !== proof) {
      return refused(address, 'the sign-in code is wrong or has run out')
    }
    return answer(await signIns.open({ memberId: c.member_id, adminHash: c.admin_hash, scope: c.scope, name: c.name, ...(browser ? { maxMs: browserDays * 86_400_000 } : {}) }))
  }

  return {
    /** The answer for a sign-in address, or null when this is not one. `base` is this server's own address. */
    async handle(req, url, { base, address }) {
      const path = url.pathname
      if (path === '/.well-known/oauth-protected-resource' || path === '/.well-known/oauth-protected-resource/mcp')
        return json(200, { resource: `${base}/mcp`, authorization_servers: [base], bearer_methods_supported: ['header'], resource_name: `AgentDeck · ${teamName}` })
      if (path === '/.well-known/oauth-authorization-server' || path === '/.well-known/openid-configuration')
        return json(200, {
          issuer: base,
          authorization_endpoint: `${base}/oauth/authorize`,
          token_endpoint: `${base}/oauth/token`,
          registration_endpoint: `${base}/oauth/register`,
          response_types_supported: ['code'],
          grant_types_supported: ['authorization_code', 'refresh_token'],
          code_challenge_methods_supported: ['S256'],
          token_endpoint_auth_methods_supported: ['none']
        })
      if (path === '/oauth/authorize' && (req.method === 'GET' || req.method === 'POST'))
        return authorize(req, req.method === 'GET' ? Object.fromEntries(url.searchParams) : await form(req, HttpError), address, base)
      if (path === '/oauth/token' && req.method === 'POST') return token(req, address)
      if (path === '/oauth/register' && req.method === 'POST') {
        // Nothing is stored: every client is the same public one, held to the allowed return addresses.
        let sent
        try {
          const text = await readBody(req, MAX_FORM)
          if (text === null) return bad('invalid_client_metadata', 'too large', 413)
          sent = JSON.parse(text)
        } catch {
          return bad('invalid_client_metadata', 'send JSON')
        }
        const uris = sent?.redirect_uris
        if (!Array.isArray(uris) || !uris.length || uris.length > 10 || !uris.every((u) => allowedRedirect(u, redirects))) return bad('invalid_redirect_uri', 'this server allows Claude and programs on your own computer')
        return json(201, { client_id: 'agentdeck-public', redirect_uris: uris, token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], client_name: String(sent.client_name ?? '').slice(0, 200) })
      }
      return null
    }
  }
}
