// Seguimiento diario — service worker (funciona sin conexión)
const CACHE = 'seguimiento-diario-v1';
const SHELL = ['./', './index.html', './manifest.json', './icon-192.png', './icon-512.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE).then(async (c) => {
      // Todo o nada: si un archivo falla, se aborta la instalación y el navegador
      // conserva la versión anterior completa (nunca queda una copia a medias).
      await Promise.all(SHELL.map(async (url) => {
        const res = await fetch(url, { cache: 'reload' });
        if (!res.ok) throw new Error('No se pudo obtener ' + url);
        await c.put(url, res);
      }));
    })
  );
  self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    // Solo borra cachés VIEJAS DE ESTA app: en gabrielgjg.github.io comparte espacio
    // con otras apps (ej. el Cuaderno Docente) y no debe tocar las de ellas.
    caches.keys().then((keys) => Promise.all(
      keys.filter((k) => k.startsWith('seguimiento-diario-') && k !== CACHE).map((k) => caches.delete(k))
    ))
  );
  self.clients.claim();
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  if (url.origin !== location.origin) return;            // el Sheet (script.google.com) nunca se cachea
  e.respondWith(
    caches.match(e.request).then((cached) => cached || fetch(e.request).then((res) => {
      if (res.ok) { const copia = res.clone(); caches.open(CACHE).then((c) => c.put(e.request, copia)); }
      return res;
    }).catch(() => (e.request.mode === 'navigate' ? caches.match('./index.html') : undefined)))
  );
});
