#!/usr/bin/env node
// What an earlier run of deploy.sh set up, read from the Terraform state it left in this folder, so that running it
// again updates the same server: node ../previous.mjs <project|region|team>   Prints nothing when there is none.
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

/** The project (Google Cloud), region and team name in a Terraform state. Empty for what it does not hold. */
export function previous(state) {
  const registry = String(state.outputs?.registry?.value ?? '')
  const aws = /\.dkr\.ecr\.([a-z0-9-]+)\.amazonaws\.com/.exec(registry)
  const gcp = /^([a-z0-9-]+)-docker\.pkg\.dev\/(.+)\/[^/]+$/.exec(registry)
  const attributes = (type) => state.resources?.find((r) => r.mode === 'managed' && r.type === type)?.instances?.[0]?.attributes
  const task = attributes('aws_ecs_task_definition')
  const env = task ? JSON.parse(task.container_definitions)[0]?.environment : attributes('google_cloud_run_v2_service')?.template?.[0]?.containers?.[0]?.env
  return { project: gcp?.[2] ?? '', region: aws?.[1] ?? gcp?.[1] ?? '', team: env?.find((e) => e.name === 'TEAM_NAME')?.value ?? '' }
}

// The real path: node reports this file's own, also when the folder was reached through a link.
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const file = 'terraform.tfstate'
  const text = existsSync(file) ? readFileSync(file, 'utf8').trim() : ''
  if (text) console.log(previous(JSON.parse(text))[process.argv[2]] ?? '')
}
