import { useState } from 'react'

/** Text to paste elsewhere, with a button that copies it. */
export function Copy({ text }: { text: string }) {
  // The text that was copied: a new one in its place is not copied yet.
  const [copied, setCopied] = useState('')
  return (
    <div className="copy">
      <code>{text}</code>
      <button
        type="button"
        onClick={() => {
          void window.api.copy(text)
          setCopied(text)
          setTimeout(() => setCopied(''), 1500)
        }}
      >
        {copied && copied === text ? 'Copied' : 'Copy'}
      </button>
    </div>
  )
}
