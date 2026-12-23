import { SECURITY_POINTS } from './content';
import { Accordion } from './ui';

export function SecurityRows() {
  return (
    <Accordion
      idPrefix="security"
      tone="navy"
      items={SECURITY_POINTS}
      renderTitle={({ title, text, icon: Icon }) => (
        <span className="flex-1 grid grid-cols-[auto_1fr] sm:grid-cols-[auto_16rem_1fr] items-baseline gap-x-4 gap-y-1">
          <Icon className="h-5 w-5 self-center text-[#8FB5CF]" strokeWidth={1.75} />
          <span className="text-base font-semibold">{title}</span>
          <span className="col-start-2 sm:col-start-3 text-sm text-[#A8B5C0]">{text}</span>
        </span>
      )}
      renderBody={({ note }) => (
        <p className="pb-6 pl-9 pr-11 sm:pl-[19.25rem] text-sm sm:text-base text-[#EDF2F6] leading-relaxed">{note}</p>
      )}
    />
  );
}
