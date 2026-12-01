import { useEffect, useState } from 'react';

export function useMediaQuery(query: string) {
  const [compact, setCompact] = useState(() => matchMedia(query).matches);
  useEffect(() => {
    const media = matchMedia(query);
    const update = () => setCompact(media.matches);
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, [query]);
  return compact;
}
export function useCompactNavigation() {
  return useMediaQuery('(max-width: 1199px)');
}
