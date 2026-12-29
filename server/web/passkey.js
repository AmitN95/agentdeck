// Passkeys, for the web page's sign-in and the page that connects an assistant.
{
const bytes = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))
const text = (b) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

window.passkeys = {
  /** Passkeys need HTTPS or localhost, a name rather than an IP address, and a browser that has them. */
  here: () => !!(window.isSecureContext && window.PublicKeyCredential && navigator.credentials && !/^[\d.]+$|^\[/.test(location.hostname)),
  async create(o, name) {
    const made = await navigator.credentials.create({
      publicKey: {
        challenge: bytes(o.challenge),
        rp: { id: o.rpId, name: 'AgentDeck' },
        user: { id: bytes(o.userId), name, displayName: name },
        pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
        authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
        excludeCredentials: o.exclude.map((id) => ({ type: 'public-key', id: bytes(id) })),
        attestation: 'none'
      }
    })
    const r = made.response
    return { id: made.id, clientDataJSON: text(r.clientDataJSON), authenticatorData: text(r.getAuthenticatorData()), publicKey: text(r.getPublicKey()) }
  },
  async get(challenge, rpId) {
    const got = await navigator.credentials.get({ publicKey: { challenge: bytes(challenge), rpId, userVerification: 'required' } })
    const r = got.response
    return { id: got.id, clientDataJSON: text(r.clientDataJSON), authenticatorData: text(r.authenticatorData), signature: text(r.signature) }
  }
}

// The connect page: a button instead of a code. Its challenge is in the page, and the answer goes with the form.
const button = document.getElementById('passkey-connect')
if (button && window.passkeys.here()) {
  button.hidden = false
  button.addEventListener('click', async () => {
    try {
      const answer = await window.passkeys.get(button.dataset.challenge, button.dataset.rp)
      document.getElementById('passkey-answer').value = JSON.stringify(answer)
      document.getElementById('code').required = false
      button.form.submit()
    } catch {
      // Cancelled: the code still works.
    }
  })
}
}
