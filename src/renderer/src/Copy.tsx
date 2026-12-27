import { useState } from 'react'

/** Text to paste elsewhere, with a button that copies it. */
export function Copy({ text }: { text: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <div className="copy">
      <code className={text.includes('\n') ? 'lines' : undefined}>{text}</code>
      <button
        type="button"
        onClick={() => {
          void window.api.copy(text)
          setCopied(true)
          setTimeout(() => setCopied(false), 1500)
        }}
      >
        {copied ? 'Copied' : 'Copy'}
      </button>
    </div>
  )
}
