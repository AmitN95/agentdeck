import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto'

export const SITE = 'https://team.test'
const sha = (s: string | Buffer) => createHash('sha256').update(s).digest()
const b64 = (b: Buffer) => b.toString('base64url')

/** A browser with a security key, as far as the server can tell. */
export function authenticator(origin = SITE, rpId = 'team.test') {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
  const id = randomBytes(20)
  let count = 0
  const data = (flags: number, n: number, rest = Buffer.alloc(0)) => {
    const c = Buffer.alloc(4)
    c.writeUInt32BE(n)
    return Buffer.concat([sha(rpId), Buffer.from([flags]), c, rest])
  }
  const client = (type: string, challenge: string) => Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin: false }))
  return {
    create(challenge: string) {
      const length = Buffer.alloc(2)
      length.writeUInt16BE(id.length)
      return { id: b64(id), clientDataJSON: b64(client('webauthn.create', challenge)), authenticatorData: b64(data(0x45, 0, Buffer.concat([Buffer.alloc(16), length, id]))), publicKey: b64(publicKey.export({ format: 'der', type: 'spki' })), name: 'Test key' }
    },
    get(challenge: string, { flags = 0x05, n = ++count, key = privateKey } = {}) {
      const c = client('webauthn.get', challenge)
      const d = data(flags, n)
      return { id: b64(id), clientDataJSON: b64(c), authenticatorData: b64(d), signature: b64(sign('sha256', Buffer.concat([d, sha(c)]), key)) }
    }
  }
}
