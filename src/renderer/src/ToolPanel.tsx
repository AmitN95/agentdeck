import { useId } from 'react'
import { Icon, type IconName } from './Icon'

/** The one shape of a Tools tab: its name and what it is for, its actions on the right, then its content. */
export function ToolPanel({ icon, title, about, actions, children }: { icon: IconName; title: string; about: React.ReactNode; actions?: React.ReactNode; children?: React.ReactNode }) {
  const id = useId()
  return (
    <section className="panel" aria-labelledby={id}>
      <header className="has-action">
        <div className="panel-head">
          <h2 id={id}>
            <Icon name={icon} size={15} />
            {title}
          </h2>
          <span className="muted">{about}</span>
        </div>
        {actions && <div className="panel-actions">{actions}</div>}
      </header>
      {children && <div className="panel-body">{children}</div>}
    </section>
  )
}
