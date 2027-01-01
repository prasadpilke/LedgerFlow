import { WORK_AREAS, type AreaId } from '../../config/appNavigation';

/** The mark of a module: its icon on a square of its colour. On the open tab, which has that colour itself, it is turned round. */
export function AreaTile({ area, inverted = false }: { area: AreaId; inverted?: boolean }) {
  const Icon = WORK_AREAS.find((a) => a.id === area)!.icon;
  return (
    <span
      data-area={area}
      className={`h-7 w-7 shrink-0 inline-flex items-center justify-center rounded-md ${
        inverted ? 'bg-accent-on text-accent' : 'bg-accent text-accent-on'
      }`}
    >
      <Icon className="h-[1.125rem] w-[1.125rem]" strokeWidth={1.9} />
    </span>
  );
}
