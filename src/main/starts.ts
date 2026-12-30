/**
 * One start per session at a time. Starting an agent waits for many things (its program, its files, a model), and a
 * second click, a stop or an archive can arrive meanwhile: the second start joins the first, and a stop ends it before
 * it opens a terminal. Two agents in one worktree would overwrite each other's work.
 */
export class Starts {
  private readonly under = new Map<string, { stopped: boolean; done: Promise<void> }>()

  has(id: string): boolean {
    return this.under.has(id)
  }

  /** Runs `start`, or joins the one under way. `current()` turns false when it was called off: it must then do nothing more. */
  run(id: string, start: (current: () => boolean) => Promise<void>): Promise<void> {
    const other = this.under.get(id)
    if (other) return other.done
    const own = { stopped: false, done: Promise.resolve() }
    this.under.set(id, own)
    own.done = start(() => !own.stopped).finally(() => {
      if (this.under.get(id) === own) this.under.delete(id)
    })
    return own.done
  }

  /** Calls off a start under way. Resolves when it has ended, or after `wait` ms (a model can take minutes to load). */
  async stop(id: string, wait = 0): Promise<void> {
    const own = this.under.get(id)
    if (!own) return
    own.stopped = true
    this.under.delete(id)
    let timer: NodeJS.Timeout | undefined
    await Promise.race([own.done.catch(() => undefined), new Promise((r) => (timer = setTimeout(r, wait)))])
    clearTimeout(timer)
  }

  /** Waits for a start under way, however it ends. */
  async settled(id: string): Promise<void> {
    await this.under.get(id)?.done.catch(() => undefined)
  }
}
