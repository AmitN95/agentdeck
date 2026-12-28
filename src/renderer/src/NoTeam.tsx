import { Icon, type IconName } from './Icon'
import { ToolPanel } from './ToolPanel'

/** A Tools tab that needs a team, before there is one: what it would do, and the way to get one. */
export function NoTeam({ icon, title, children, onAddTeam }: { icon: IconName; title: string; children: React.ReactNode; onAddTeam?: () => void }) {
  return (
    <ToolPanel
      icon={icon}
      title={title}
      about={children}
      actions={
        onAddTeam && (
          <button className="primary" onClick={onAddTeam}>
            <Icon name="plus" size={14} />
            Add a team
          </button>
        )
      }
    />
  )
}
