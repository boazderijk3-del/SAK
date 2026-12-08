// Offline schil van de SAK-webapp (pilot, 08-12-2026). Zonder bereik moet de app
// nog OPENEN, zodat de wachtrij (wachtrij.ts) kan wachten en de medewerker ziet
// dat er geen verbinding is, in plaats van een witte pagina van de browser.
//
// Bewust beperkt:
// - /api gaat NOOIT via de cache: verouderde opdrachten tonen alsof ze actueel
//   zijn is gevaarlijker dan "geen verbinding" (CLAUDE.md, regel 2).
// - Pagina's: eerst het netwerk, alleen zonder netwerk de laatst bewaarde app.
// - /assets heeft een hash in de naam en verandert dus nooit: uit de cache.
// - De publieke meldpagina (/{opdrachtgever}/{opdracht}) laten we met rust.
const SCHIL = 'sak-schil-v1';
const APP = /^\/($|sak(\/|$)|klant(\/|$)|account$|inchecken(\/|$))/;

// De app en haar bestanden meteen bewaren: de pagina die de schil registreerde,
// laadde die bestanden nog buiten de schil om.
self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const c = await caches.open(SCHIL);
    const r = await fetch('/', { cache: 'no-cache' });
    const html = await r.clone().text();
    await c.put('/', r);
    const bestanden = [...new Set(html.match(/\/assets\/[^"'\s)]+/g) || [])];
    await c.addAll(bestanden);
  })().catch(() => {}).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(ks => Promise.all(ks.filter(k => k.startsWith('sak-schil-') && k !== SCHIL).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const r = e.request;
  if (r.method !== 'GET') return;
  const url = new URL(r.url);
  if (url.origin !== location.origin || url.pathname.startsWith('/api/')) return;

  if (url.pathname.startsWith('/assets/')) {
    e.respondWith(caches.open(SCHIL).then(async c => {
      const al = await c.match(r);
      if (al) return al;
      const n = await fetch(r);
      if (n.ok) c.put(r, n.clone());
      return n;
    }));
    return;
  }

  if (r.mode === 'navigate' && APP.test(url.pathname)) {
    e.respondWith(fetch(r).then(n => {
      if (n.ok) {
        const k = n.clone();
        caches.open(SCHIL).then(async c => {
          const html = await k.clone().text();
          await c.put('/', k);
          // Een nieuwe versie van de app: haar bestanden ook bewaren.
          for (const a of new Set(html.match(/\/assets\/[^"'\s)]+/g) || [])) if (!(await c.match(a))) c.add(a).catch(() => {});
        });
      }
      return n;
    }).catch(() => caches.open(SCHIL).then(c => c.match('/')).then(x => x || Response.error())));
  }
});
