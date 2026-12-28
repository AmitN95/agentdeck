// Held in memory only: closing the page forgets it.
let token = ''
const $ = (id) => document.getElementById(id)

async function call(path, body) {
  const r = await fetch(path, { method: body ? 'POST' : 'GET', headers: { ...(token && { authorization: `Bearer ${token}` }), ...(body && { 'content-type': 'application/json' }) }, body: body && JSON.stringify(body), cache: 'no-store' })
  const answer = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(answer.error || `The server answered ${r.status}`)
  return answer
}

const fail = (e) => {
  $('error').textContent = e?.message || ''
  $('error').hidden = !e
}
const el = (tag, text, cls) => Object.assign(document.createElement(tag), { textContent: text ?? '', className: cls ?? '' })

function card(lesson) {
  const box = el('div', '', 'lesson')
  const text = el('textarea')
  text.value = lesson.text
  text.rows = 3
  text.maxLength = 4000
  text.setAttribute('aria-label', 'Lesson text')
  const row = el('div', '', 'row')
  for (const [action, name] of [['approve', 'Approve'], ['reject', 'Reject']]) {
    const b = el('button', name, action === 'approve' ? 'primary' : '')
    b.type = 'button'
    b.addEventListener('click', async () => {
      fail()
      for (const each of row.children) each.disabled = true
      try {
        await call('v1/learnings/decide', { id: lesson.id, action, ...(action === 'approve' && { text: text.value }) })
        box.remove()
        count()
      } catch (e) {
        fail(e)
        for (const each of row.children) each.disabled = false
      }
    })
    row.append(b)
  }
  box.append(el('div', `${lesson.repo} · suggested by ${lesson.author}`, 'small'), text, row)
  return box
}

const count = () => ($('status').textContent = $('list').children.length ? `${$('list').children.length} waiting` : 'Nothing is waiting for review.')

$('signin').addEventListener('submit', async (e) => {
  e.preventDefault()
  fail()
  try {
    token = ''
    token = (await call('v1/review/session', { code: $('code').value })).token
    $('code').value = ''
    const all = []
    for (let after = ''; ; ) {
      const page = await call(`v1/learnings?all=1&review=1&after=${after}`)
      if (!page.length) break
      all.push(...page.filter((l) => l.status === 'suggested'))
      after = page[page.length - 1].id
    }
    $('list').replaceChildren(...all.map(card))
    $('signin').hidden = true
    count()
  } catch (error) {
    fail(error)
  }
})
