/**
 * Gives every dialog and header pop-up a closing animation: React takes the element away at once, so a still copy
 * takes its place for as long as the animation runs. It is only a picture: no clicks, no focus, no screen reader.
 */
const LEAVE = '.modal-bg, .handoff-pop, .warnings-pop'
export const LEAVE_MS = 160

export function animateLeaving(root: HTMLElement): () => void {
  const watch = new MutationObserver((changes) => {
    for (const { target, removedNodes } of changes)
      for (const node of removedNodes) {
        if (!(node instanceof HTMLElement) || !node.matches(LEAVE) || node.classList.contains('ghost')) continue
        if (!(target instanceof HTMLElement) || !target.isConnected) continue
        const ghost = node.cloneNode(true) as HTMLElement
        ghost.classList.add('ghost')
        ghost.inert = true
        ghost.setAttribute('aria-hidden', 'true')
        for (const el of [ghost, ...ghost.querySelectorAll('[id], [role], [autofocus]')]) for (const a of ['id', 'role', 'autofocus']) el.removeAttribute(a)
        target.appendChild(ghost)
        setTimeout(() => ghost.remove(), LEAVE_MS)
      }
  })
  watch.observe(root, { childList: true, subtree: true })
  return () => watch.disconnect()
}
