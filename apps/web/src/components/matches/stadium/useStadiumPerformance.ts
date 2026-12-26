import { useEffect, useState } from 'react';

const MOBILE_QUALITY_THRESHOLD = 768;
const MOBILE_PIXEL_RATIO = Math.min(1.5, typeof window !== 'undefined' ? window.devicePixelRatio : 1);
const DESKTOP_PIXEL_RATIO = Math.min(2, typeof window !== 'undefined' ? window.devicePixelRatio : 1);

export function useStadiumPerformance() {
  const [isMobile, setIsMobile] = useState(() => {
    if (typeof window === 'undefined') return false;
    return window.matchMedia(`(max-width: ${MOBILE_QUALITY_THRESHOLD}px)`).matches;
  });
  const prefersReducedQuality = isMobile;

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const media = window.matchMedia(`(max-width: ${MOBILE_QUALITY_THRESHOLD}px)`);
    const handleChange = (event: MediaQueryListEvent) => setIsMobile(event.matches);
    media.addEventListener('change', handleChange);
    return () => media.removeEventListener('change', handleChange);
  }, []);

  return {
    prefersReducedQuality,
    pixelRatio: prefersReducedQuality ? MOBILE_PIXEL_RATIO : DESKTOP_PIXEL_RATIO,
  };
}
