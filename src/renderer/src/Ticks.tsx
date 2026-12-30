/** Text an agent or a teammate wrote, with `code` between backticks shown as code. Never as HTML. */
export function Ticks({ text }: { text: string }) {
  return (
    <>
      {text.split('`').map((part, i) => (i % 2 ? <code key={i}>{part}</code> : <span key={i}>{part}</span>))}
    </>
  )
}
