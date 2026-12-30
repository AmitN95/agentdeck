#!/usr/bin/env node
// Prints an AgentDeck invite code. The token comes on standard input, because other people on this computer can read a
// command's arguments:   printf %s "$TOKEN" | node deploy/invite.mjs <url> <selfhosted|gcp|aws|railway|cloud> [team name]
// Same format the app reads in Team > Join a team (see src/main/team/invite.ts).
import { readFileSync } from 'node:fs'

const [url, kind, ...team] = process.argv.slice(2)
const token = url && kind ? readFileSync(0, 'utf8').trim() : ''
if (!token) {
  console.error('usage: printf %s "$TOKEN" | invite.mjs <url> <kind> [team name]')
  process.exit(1)
}
const body = { u: url.replace(/\/+$/, ''), t: token, k: kind, n: team.join(' ') || 'AgentDeck team' }
console.log('adk1_' + Buffer.from(JSON.stringify(body)).toString('base64url'))
