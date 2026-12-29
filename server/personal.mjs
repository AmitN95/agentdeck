// Personal details in text written for the team: ID numbers, phone numbers and email addresses. The team chooses whether
// it is warned about them (the default, so ordinary text is never blocked), refused, or not told. A help, not a guarantee.
export const MODES = new Set(['off', 'warn', 'block'])

/** Fields people and agents write prose in. Names, ids and machines are left alone: there an address is who somebody is. */
const PROSE = new Set(['text', 'title', 'need', 'before', 'prompt', 'content', 'description', 'subject', 'answer'])

// Not git@host, not a no-reply address, and not the domains kept for examples.
const EMAIL = /\b(?!git@|noreply@|no-reply@)[A-Za-z0-9._%+-]{1,64}@(?!(?:[A-Za-z0-9-]+\.)*(?:example|test|invalid|localhost)\b)(?!users\.noreply\.)[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}\b(?![:/])/
// With a country code, or an Israeli number as it is written at home.
const PHONE = /(?<![\w.+-])(?:\+\d{1,3}[-. ]?(?:\(\d{1,4}\)[-. ]?)?(?:\d[-. ]?){6,11}\d|0(?:5\d|7\d|[23489])[-. ]?\d{3}[-. ]?\d{4})(?![\w-])/

/** An Israeli ID number: nine digits whose check digit fits. About one in ten other nine-digit numbers fits too. */
const isId = (digits) => !/^0+$/.test(digits) && [...digits].reduce((sum, d, i) => sum + ((n) => (n > 9 ? n - 9 : n))(Number(d) * ((i % 2) + 1)), 0) % 10 === 0

/** What kind of personal detail the text holds, or null. */
export function findPersonal(text) {
  if (EMAIL.test(text)) return 'an email address'
  if (PHONE.test(text)) return 'a phone number'
  return [...text.matchAll(/(?<![\w.-])\d{9}(?![\w.-])/g)].some(([d]) => isId(d)) ? 'an ID number' : null
}

/** The same over the prose in a request. `{ field, what }`, or null. */
export function personalIn(value, field = '', depth = 0) {
  if (typeof value === 'string') {
    const what = PROSE.has(field) ? findPersonal(value) : null
    return what ? { field, what } : null
  }
  if (!value || typeof value !== 'object' || depth > 8) return null
  for (const [name, inner] of Object.entries(value)) {
    const found = personalIn(inner, Array.isArray(value) ? field : name, depth + 1)
    if (found) return found
  }
  return null
}

export const personalRefusal = ({ field, what }) => `"${field}" looks like it holds ${what}. This team does not store personal details: take it out and send it again.`
export const personalWarning = ({ field, what }) => `"${field}" looks like it holds ${what}. It was saved. If it is somebody’s personal detail, remove it, or ask an admin to erase it.`
