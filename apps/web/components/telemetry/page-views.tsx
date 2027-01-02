'use client';

import { usePathname } from 'next/navigation';
import { useEffect } from 'react';

/** On the page only for people who said yes. Tells this site which page opened, nothing more. */
export function PageViews() {
  const path = usePathname();
  useEffect(() => {
    navigator.sendBeacon('/api/events', path);
  }, [path]);
  return null;
}
