import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';

/** The text in the search box of a list. A link with ?search=QTN-1 fills it in. */
export function useSearchText() {
  const { search: query, key } = useLocation();
  const linked = new URLSearchParams(query).get('search') ?? '';
  const [text, setText] = useState(linked);
  useEffect(() => {
    if (linked) setText(linked);
  }, [linked, key]);
  return [text, setText] as const;
}
