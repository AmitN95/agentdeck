/** Why a browser product's servers could not reach this team server: its address is private, not HTTPS, or on another port. */
export type Unreachable = 'private' | 'http' | 'port'

const PRIVATE = [
  /^127\./,
  /^10\./,
  /^192\.168\./,
  /^172\.(1[6-9]|2\d|3[01])\./,
  /^169\.254\./,
  /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./, // carrier-grade NAT, as used by VPNs such as Tailscale
  /^0\./,
  /^\[(::1?|f[cd]|fe[89ab])/,
  /\.(local|localhost|internal|lan|home\.arpa|test)$/,
  /^[^.[]+$/ // a bare name, such as "localhost" or a computer on this network
]

/** A judgement from the address alone: a public name can still be behind a firewall. */
export function unreachable(address: string): Unreachable | null {
  let url: URL
  try {
    url = new URL(address)
  } catch {
    return 'private'
  }
  const host = url.hostname.toLowerCase().replace(/\.$/, '')
  if (PRIVATE.some((p) => p.test(host))) return 'private'
  if (url.protocol !== 'https:') return 'http'
  // claude.ai connects to port 443 only.
  return url.port ? 'port' : null
}
