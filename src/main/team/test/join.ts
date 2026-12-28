/** Joins with an invite code the way the app does, giving back the member's access token. Tests only. */
export async function join(server: { fetch: (req: Request, ctx?: { address: string }) => Promise<Response> }, invite: string): Promise<string> {
  const res = await server.fetch(new Request('https://team.test/v1/invites/redeem', { method: 'POST', body: JSON.stringify({ invite }) }), { address: '192.0.2.1' })
  return ((await res.json()) as { token: string }).token
}
