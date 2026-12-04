import { useId, useState, type ReactNode } from 'react';
import {
  ChevronDown,
  Users,
  UserPlus,
  SlidersHorizontal,
  Shield,
} from 'lucide-react';
import {
  groupInfoSections,
  type GroupInfoSection,
} from '../../../../../packages/contracts/src/group-info-sections';

const icons = {
  members: Users,
  invite: UserPlus,
  settings: SlidersHorizontal,
  privacy: Shield,
};

export function GroupInfoMenu({
  group,
  sections,
  onChange,
}: {
  group: boolean;
  sections: Record<GroupInfoSection, () => ReactNode>;
  onChange: () => void;
}) {
  const [open, setOpen] = useState<GroupInfoSection>();
  const prefix = useId();
  if (!group)
    return (
      <>
        {sections.members()}
        {sections.settings()}
        {sections.privacy()}
      </>
    );
  return (
    <div className="group-info-menu">
      {groupInfoSections.map(([key, title]) => {
        const Icon = icons[key];
        const expanded = open === key;
        const id = prefix + key;
        return (
          <div className="group-info-item" key={key}>
            <button
              type="button"
              className="group-info-toggle"
              id={id + '-label'}
              aria-expanded={expanded}
              aria-controls={id}
              onClick={() => {
                onChange();
                setOpen(expanded ? undefined : key);
              }}
            >
              <Icon size={19} aria-hidden="true" />
              <span>{title}</span>
              <ChevronDown size={17} aria-hidden="true" />
            </button>
            <div
              className="group-info-content"
              hidden={!expanded}
              id={id}
              role="region"
              aria-labelledby={id + '-label'}
            >
              {expanded && sections[key]()}
            </div>
          </div>
        );
      })}
    </div>
  );
}
