'use client';

import { useEffect } from 'react';

export function ServiceWorkerRegistration() {
  useEffect(() => {
    if (process.env.NODE_ENV !== 'production') return;
    if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;

    const registerSw = async () => {
      try {
        const registrations = await navigator.serviceWorker.getRegistrations();
        const existingSw = registrations.find((reg) => {
          const scriptUrl = reg.active?.scriptURL || reg.waiting?.scriptURL || reg.installing?.scriptURL || '';
          return scriptUrl.endsWith('/sw.js');
        });

        // Avoid duplicate /sw.js registrations while leaving other workers (e.g. Firebase Messaging) untouched.
        if (existingSw) return;

        await navigator.serviceWorker.register('/sw.js', { scope: '/' });
      } catch {
        // Non-blocking: service worker registration failure must not affect app workflows.
      }
    };

    if (document.readyState === 'complete') {
      void registerSw();
      return;
    }

    const onLoad = () => {
      void registerSw();
    };
    window.addEventListener('load', onLoad, { once: true });
    return () => window.removeEventListener('load', onLoad);
  }, []);

  return null;
}
