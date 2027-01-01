import { getInitials } from '../../utils/format';

const SIZES = {
  sm: 'h-9 w-9 text-xs',
  md: 'h-11 w-11 text-sm',
  lg: 'h-20 w-20 text-2xl',
};

/** Round profile picture: the photo when there is one, otherwise initials on the brand colour. */
export function Avatar({
  name,
  initials,
  photo,
  size = 'sm',
}: {
  name: string;
  initials?: string | null;
  photo?: string | null;
  size?: keyof typeof SIZES;
}) {
  return (
    <span
      className={`${SIZES[size]} shrink-0 inline-flex items-center justify-center rounded-full overflow-hidden bg-brand text-brand-on font-semibold select-none`}
    >
      {photo ? <img src={photo} alt="" className="h-full w-full object-cover" /> : initials || getInitials(name)}
    </span>
  );
}
