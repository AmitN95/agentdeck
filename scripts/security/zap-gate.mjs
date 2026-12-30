// Decides whether ZAP's findings fail the build: any alert of High risk that zap-ignore.json does not explain.
// Prints counts only, because CI logs of a public repository are public. `--details` names the findings, for your own computer.
// Usage: node scripts/security/zap-gate.mjs [--details] <report.json>...
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const HIGH = 3
export const RISKS = ['informational', 'low', 'medium', 'high']

/** Each suppression names a ZAP rule, says why, and may be limited to addresses matching `url`. */
export function checkIgnores(ignores) {
  for (const i of ignores) {
    if (!i.rule || !String(i.reason ?? '').trim()) throw new Error('every suppression needs a rule and a reason')
  }
  return ignores
}

/** `reports` are ZAP's traditional JSON reports. */
export function judge(reports, ignores = []) {
  checkIgnores(ignores)
  const counts = [0, 0, 0, 0]
  const findings = []
  let suppressed = 0
  for (const alert of reports.flatMap((r) => r.site.flatMap((s) => s.alerts))) {
    const risk = Number(alert.riskcode)
    const covers = (uri) => ignores.some((i) => String(i.rule) === String(alert.pluginid) && (!i.url || new RegExp(i.url).test(uri)))
    const left = alert.instances.map((i) => i.uri).filter((uri) => !covers(uri))
    if (!left.length) {
      suppressed++
      continue
    }
    counts[risk]++
    findings.push({ risk, rule: alert.pluginid, name: alert.name, urls: [...new Set(left)] })
  }
  return { counts, suppressed, findings, failed: findings.filter((f) => f.risk >= HIGH).length }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const details = process.argv.includes('--details')
  const files = process.argv.slice(2).filter((a) => a !== '--details')
  const ignores = JSON.parse(readFileSync(new URL('./zap-ignore.json', import.meta.url), 'utf8'))
  const result = judge(files.map((f) => JSON.parse(readFileSync(f, 'utf8'))), ignores)
  console.log(`ZAP alerts: ${RISKS.map((r, i) => `${result.counts[i]} ${r}`).reverse().join(', ')}; ${result.suppressed} suppressed`)
  if (details) {
    for (const f of result.findings.sort((a, b) => b.risk - a.risk)) console.log(`${RISKS[f.risk]} ${f.rule} ${f.name}\n  ${f.urls.slice(0, 5).join('\n  ')}`)
  }
  if (result.failed) {
    console.error(`${result.failed} High alert(s). Run scripts/security/zap.sh on your own computer to see them.`)
    process.exit(1)
  }
}
