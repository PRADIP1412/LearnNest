/* eslint-disable no-restricted-globals */
/**
 * LearnNest Static-Only Service Worker (FE12).
 *
 * Security & correctness invariants:
 * - Caches ONLY same-origin static files (/offline.html, /manifest.webmanifest, /icons/*, /assets/*).
 * - NEVER caches /api/*, /socket.io/*, cross-origin requests (Cloudinary, Razorpay, LiveKit, YouTube),
 *   non-GET requests, or requests carrying an Authorization header.
 * - Page navigations are strictly network-first, falling back to /offline.html ONLY when offline.
 * - NEVER calls skipWaiting() automatically — waits until the user chooses "Update available"
 *   (so live classes, recordings, test attempts, payments, and uploads are never interrupted).
 * - Retains the previous build's static assets bucket during activation so already-open tabs can
 *   still load lazy-loaded chunks cleanly (PWA #9).
 * - NEVER touches IndexedDB (saved recording parts survive logout and updates — PWA #10).
 */

const SW_VERSION = '__LEARNNEST_BUILD_VERSION__';
const SHELL_CACHE = `learnnest-shell-${SW_VERSION}`;
const ASSET_CACHE = `learnnest-assets-${SW_VERSION}`;
const SHELL_PREFIX = 'learnnest-shell-';
const ASSET_PREFIX = 'learnnest-assets-';

const PRECACHE_URLS = [
  '/offline.html',
  '/manifest.webmanifest',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
];

function isSensitiveOrDynamicRequest(request, url) {
  if (request.method !== 'GET') return true;
  if (url.origin !== self.location.origin) return true;
  if (request.headers.has('authorization')) return true;
  if (url.pathname.startsWith('/api/')) return true;
  if (url.pathname.startsWith('/socket.io/')) return true;
  if (url.pathname === '/sw.js') return true;
  return false;
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE).then((cache) => cache.addAll(PRECACHE_URLS))
  );
  // Do NOT call skipWaiting() here! The user triggers updates via SKIP_WAITING message (PWA #8).
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      const oldShells = keys.filter((k) => k.startsWith(SHELL_PREFIX) && k !== SHELL_CACHE);
      const oldAssets = keys
        .filter((k) => k.startsWith(ASSET_PREFIX) && k !== ASSET_CACHE)
        .sort();

      // Always prune obsolete shell caches; keep the single most recent previous assets cache
      // so already-open tabs can finish lazy-loading old hashed chunks without 404s (PWA #9).
      const assetsToKeep = new Set(oldAssets.slice(-1));
      await Promise.all(
        [
          ...oldShells,
          ...oldAssets.filter((k) => !assetsToKeep.has(k)),
        ].map((k) => caches.delete(k))
      );

      await self.clients.claim();
    })()
  );
});

self.addEventListener('message', (event) => {
  if (!event.data || typeof event.data !== 'object') return;
  if (event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
  // Note: offline static files & IndexedDB are intentionally NEVER wiped on logout (PWA #10).
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }

  // Strictly skip APIs, sockets, cross-origin (LiveKit/Razorpay/Cloudinary), non-GET, and auth requests.
  if (isSensitiveOrDynamicRequest(request, url)) return;

  // Navigation requests: network-first, falling back ONLY to /offline.html (PWA #9).
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request).catch(async () => {
        const shellCache = await caches.open(SHELL_CACHE);
        return (await shellCache.match('/offline.html')) || Response.error();
      })
    );
    return;
  }

  // Static Vite build assets (/assets/*) and icons/manifest: cache-first with static-only allowlist.
  const isStaticAsset =
    url.pathname.startsWith('/assets/') ||
    url.pathname.startsWith('/icons/') ||
    url.pathname === '/manifest.webmanifest' ||
    url.pathname === '/offline.html';

  if (!isStaticAsset) return;

  event.respondWith(
    (async () => {
      const cached = await caches.match(request);
      if (cached) return cached;
      try {
        const response = await fetch(request);
        if (response && response.ok && response.type === 'basic') {
          const targetCache = url.pathname.startsWith('/assets/') ? ASSET_CACHE : SHELL_CACHE;
          const cache = await caches.open(targetCache);
          cache.put(request, response.clone());
        }
        return response;
      } catch {
        return cached || Response.error();
      }
    })()
  );
});
