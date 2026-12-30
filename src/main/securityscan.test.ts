import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
// @ts-expect-error plain JavaScript, run by CI
import { inputs, spec } from '../../scripts/security/openapi.mjs'
// @ts-expect-error plain JavaScript, run by CI
import { judge } from '../../scripts/security/zap-gate.mjs'
// @ts-expect-error plain JavaScript, the server itself
import { teamServer } from '../../server/core.mjs'

const report = (...alerts: [rule: string, risk: number, ...uris: string[]][]) => ({
  site: [{ alerts: alerts.map(([pluginid, risk, ...uris]) => ({ pluginid, name: `rule ${pluginid}`, riskcode: String(risk), instances: uris.map((uri) => ({ uri })) })) }]
})

describe("ZAP's findings", () => {
  it('fail the build on High, and only count the rest', () => {
    const result = judge([report(['1', 3, '/a'], ['2', 2, '/a']), report(['3', 1, '/b'])])
    expect(result.counts).toEqual([0, 1, 1, 1])
    expect(result.failed).toBe(1)
  })

  it('can be suppressed by rule, or by rule and address', () => {
    const found = report(['1', 3, '/a', '/b'])
    expect(judge([found], [{ rule: '1', reason: 'why' }])).toMatchObject({ failed: 0, suppressed: 1 })
    expect(judge([found], [{ rule: '1', url: '/a$', reason: 'why' }]).findings[0].urls).toEqual(['/b'])
    expect(judge([found], [{ rule: '2', reason: 'why' }]).failed).toBe(1)
  })

  it('are never suppressed without a reason', () => {
    expect(() => judge([], [{ rule: '1', reason: ' ' }])).toThrow('reason')
    const listed = JSON.parse(readFileSync('scripts/security/zap-ignore.json', 'utf8'))
    expect(() => judge([], listed)).not.toThrow()
  })
})

describe("the API description ZAP's scan reads", () => {
  it('takes the fields and parameters from what a route reads', () => {
    const found = inputs("async (req, url) => { const { id, reviewBy: value } = await body(req); url.searchParams.get('all'); return given.name }")
    expect(found).toEqual({ fields: ['id', 'reviewBy', 'name'], query: ['all'], takesBody: true })
  })

  it('lists every route of the server, the owner’s included', () => {
    const { routes } = teamServer({ pool: { query: async () => ({ rows: [] }) }, adminTokens: ['unused-'.repeat(4)], serverAdmin: {} })
    const { paths, servers } = spec(routes, 'http://server:8787')
    expect(servers).toEqual([{ url: 'http://server:8787' }])
    for (const route of routes) expect(paths[route.path], route.path).toHaveProperty(route.method.toLowerCase())
    expect(paths['/v1/members'].post.requestBody.content['application/json'].schema.properties).toHaveProperty('name')
    expect(paths['/v1/events'].get.parameters.map((p: { name: string }) => p.name)).toContain('after')
    expect(paths['/v1/server/teams'].post).toBeDefined()
    // Routes that read the whole body are offered every field name there is.
    expect(Object.keys(paths['/v1/context'].post.requestBody.content['application/json'].schema.properties).length).toBeGreaterThan(5)
  })
})
