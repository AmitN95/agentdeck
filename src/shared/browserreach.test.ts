import { describe, expect, it } from 'vitest'
import { unreachable } from './browserreach'

describe('whether a browser chat can reach a team server', () => {
  it('accepts a public HTTPS address on the standard port', () => {
    expect(unreachable('https://team.example.com/mcp')).toBeNull()
    expect(unreachable('https://team.example.com:443/mcp')).toBeNull()
    expect(unreachable('https://34.120.5.9/mcp')).toBeNull()
    expect(unreachable('https://[2606:4700::1111]/mcp')).toBeNull()
  })

  it('knows an address only this network has', () => {
    for (const host of ['localhost', '127.0.0.1', '10.1.2.3', '192.168.1.20', '172.20.0.4', '169.254.1.1', '100.100.3.4', '0.0.0.0', '[::1]', '[fd12::1]', '[fe80::1]', 'nas.local', 'box', 'hub.internal.'])
      expect(unreachable(`http://${host}:8787/mcp`), host).toBe('private')
    expect(unreachable('not an address')).toBe('private')
  })

  it('knows plain HTTP and another port', () => {
    expect(unreachable('http://team.example.com/mcp')).toBe('http')
    expect(unreachable('https://team.example.com:8787/mcp')).toBe('port')
  })
})
