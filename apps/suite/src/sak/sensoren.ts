// Luchtdruk uit de Android-app (verdieping bij de hulpknop, Boaz 10-12-2026; docs/verdieping.md).
//
// Een website kan geen barometer lezen. De app zet daarom op deze pagina (en
// alleen op het eigen adres, zie SensorenPlugin.java) een object
// `window.SAKSensoren` neer. In Chrome bestaat het niet: dan doet niets hier
// iets, en werkt de pagina precies zoals altijd.
//
// Protocol: de pagina stuurt `{"id": "...", "vraag": "luchtdruk"}`, de app
// antwoordt `{"id": "...", "hpa": 1012.83, "n": 9}` (mediaan van de laatste
// twee seconden) of `{"id": "...", "fout": "geen-barometer"}`.

type Brug = {
  postMessage: (bericht: string) => void;
  addEventListener: (soort: 'message', f: (e: { data: string }) => void) => void;
};
declare global { interface Window { SAKSensoren?: Brug } }

export type Meting = { hpa: number } | { geenBarometer: true };

export const inDeApp = (): boolean => typeof window.SAKSensoren?.postMessage === 'function';

const wachtend = new Map<string, (d: Record<string, unknown> | null) => void>();
let luistert = false;

/** Een vraag aan de app; het antwoord (of null na wachtMs, of zonder app). */
export function vraagApp<T = Record<string, unknown>>(vraag: string, extra: Record<string, unknown> = {}, wachtMs = 3000): Promise<T | null> {
  const brug = window.SAKSensoren;
  if (!brug || typeof brug.postMessage !== 'function') return Promise.resolve(null);
  if (!luistert) {
    luistert = true;
    brug.addEventListener('message', e => {
      let d: Record<string, unknown>;
      try { d = JSON.parse(e.data); } catch { return; }
      const id = typeof d.id === 'string' ? d.id : '';
      const klaar = wachtend.get(id);
      if (!klaar) return;
      wachtend.delete(id);
      klaar(d);
    });
  }
  const id = Math.random().toString(36).slice(2);
  return new Promise(los => {
    const t = window.setTimeout(() => { wachtend.delete(id); los(null); }, wachtMs);
    wachtend.set(id, d => { window.clearTimeout(t); los(d as T | null); });
    try { brug.postMessage(JSON.stringify({ ...extra, id, vraag })); }
    catch { window.clearTimeout(t); wachtend.delete(id); los(null); }
  });
}

/** De luchtdruk, of null (geen app, of de app gaf binnen de tijd geen antwoord). */
export async function meetLuchtdruk(wachtMs = 3000): Promise<Meting | null> {
  const d = await vraagApp<{ hpa?: number; fout?: string }>('luchtdruk', {}, wachtMs);
  if (!d) return null;
  if (d.fout === 'geen-barometer') return { geenBarometer: true };
  if (typeof d.hpa === 'number' && d.hpa >= 800 && d.hpa <= 1100) return { hpa: d.hpa };
  return null;
}

/** Een ijkmeting naar de server (bij inchecken, of als beheer "iedereen staat nu op N" zegt). */
export async function ijk(bron: 'inchecken' | 'beheer'): Promise<void> {
  const m = await meetLuchtdruk();
  if (!m || !('hpa' in m)) return;
  await fetch('/api/mobiel/luchtdruk/ijk', {
    method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ hpa: m.hpa, bron }),
  }).catch(() => { /* geen bereik: dan telt dit ijkmoment niet; beheer ziet het */ });
}

// ---------------------------------------------------------------- GPS (Boaz 13-12-2026)
// Eén meting op het moment van de hulpknop, in Chrome én in de app (de WebView vraagt
// de toestemming van Android). Nooit tussendoor: geen spoor van waar iemand was.

export type Plek =
  | { gps: { lat: number; lng: number; nauwkeurigheid: number; tijd: string } }
  | { gpsFout: 'geen-toestemming' | 'geen-fix' | 'geen-gps' };

export type Toestemming = 'granted' | 'denied' | 'prompt' | 'onbekend';

/** Of de pagina locatie mag lezen. 'onbekend': de browser zegt het niet (dan proberen we het gewoon). */
export async function locatieToestemming(): Promise<Toestemming> {
  // In de app vraagt Android de toestemming, niet de WebView (die onthoudt hem niet).
  if (inDeApp()) {
    const d = await vraagApp<{ stand?: Toestemming }>('locatie-stand');
    return d?.stand === 'granted' || d?.stand === 'denied' || d?.stand === 'prompt' ? d.stand : 'onbekend';
  }
  if (!('geolocation' in navigator)) return 'denied';
  try {
    const s = await navigator.permissions?.query({ name: 'geolocation' as PermissionName });
    return s ? (s.state as Toestemming) : 'onbekend';
  } catch { return 'onbekend'; }
}

/** Vraag de toestemming op een rustig moment (de knop "Locatie aanzetten"), niet in een noodgeval. */
export async function vraagLocatie(): Promise<Toestemming> {
  if (inDeApp()) {
    const d = await vraagApp<{ stand?: Toestemming }>('locatie-vraag', {}, 120_000);
    return d?.stand ?? 'onbekend';
  }
  if (!('geolocation' in navigator)) return 'denied';
  return new Promise(los => navigator.geolocation.getCurrentPosition(
    () => los('granted'), e => los(e.code === e.PERMISSION_DENIED ? 'denied' : 'granted'),
    { enableHighAccuracy: false, timeout: 15_000, maximumAge: 600_000 }));
}

/** De plek bij een hulpknop. Vraagt nooit om toestemming: staat die nog open, dan zegt de meldkamer dat. */
export async function meetLocatie(wachtMs = 10_000): Promise<Plek> {
  if (inDeApp()) {
    const d = await vraagApp<Record<string, unknown>>('locatie', { wachtMs }, wachtMs + 2000);
    const g = d?.gps as { lat?: unknown } | undefined;
    if (g && typeof g.lat === 'number') return { gps: d!.gps as Extract<Plek, { gps: unknown }>['gps'] };
    const f = d?.gpsFout;
    return { gpsFout: f === 'geen-toestemming' || f === 'geen-fix' || f === 'geen-gps' ? f : 'geen-gps' };
  }
  if (!('geolocation' in navigator)) return { gpsFout: 'geen-gps' };
  const t = await locatieToestemming();
  if (t === 'denied' || t === 'prompt') return { gpsFout: 'geen-toestemming' };
  return new Promise(los => navigator.geolocation.getCurrentPosition(
    p => los({ gps: { lat: p.coords.latitude, lng: p.coords.longitude, nauwkeurigheid: p.coords.accuracy, tijd: new Date(p.timestamp).toISOString() } }),
    e => los({ gpsFout: e.code === e.PERMISSION_DENIED ? 'geen-toestemming' : 'geen-fix' }),
    // Een plek van hooguit 30 s oud is goed genoeg; een verse fix kan binnen lang duren.
    { enableHighAccuracy: true, timeout: wachtMs, maximumAge: 30_000 }));
}

/** Wat na een hulpknop naar /api/mobiel/hulp/{id}/positie gaat: luchtdruk (als die er is) en GPS. */
export async function plekBijHulp(luchtdruk: Promise<Meting | null> | null): Promise<Record<string, unknown>> {
  const [m, plek] = await Promise.all([luchtdruk ?? Promise.resolve(null), meetLocatie()]);
  const druk = !m ? {} : 'hpa' in m ? { hpa: m.hpa } : { geenBarometer: true };
  return { ...druk, ...plek, bron: inDeApp() ? 'app' : 'browser' };
}
