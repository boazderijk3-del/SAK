/** Nieuwe versie live gezet terwijl de app openstaat.
 *
 *  Een telefoon die de hele dienst openstaat, draait anders uren de oude code
 *  tegen een nieuwe server. De server zegt welke bundel hij nu serveert
 *  (/api/versie); de app weet welke bundel hij zelf draait (het script in de
 *  pagina die hem laadde). Verschillen ze, dan een balk met "Verversen", en
 *  zodra de app weer in beeld komt na de achtergrond, ververst hij vanzelf.
 *  Wat in de wachtrij staat, staat in localStorage en gaat dus niet verloren. */
import { useEffect, useState } from 'react';

function eigen(): string | null {
  const s = document.querySelector<HTMLScriptElement>('script[type="module"][src*="/assets/"]');
  return s ? s.src.split('/').pop() ?? null : null;
}

let nieuw = false;
const luisteraars = new Set<() => void>();

export async function kijkVersie(): Promise<void> {
  const mijn = eigen();
  if (!mijn || nieuw) return;   // tijdens ontwikkelen is er geen bundel
  try {
    const r = await fetch('/api/versie', { cache: 'no-store', credentials: 'same-origin' });
    if (!r.ok) return;
    const { bundel } = await r.json() as { bundel: string | null };
    if (bundel && bundel !== mijn) { nieuw = true; luisteraars.forEach(f => f()); }
  } catch { /* geen bereik: later opnieuw */ }
}

export function NieuweVersie() {
  const [is, setIs] = useState(nieuw);
  useEffect(() => {
    const f = () => setIs(true);
    luisteraars.add(f);
    void kijkVersie();
    const t = setInterval(() => void kijkVersie(), 5 * 60_000);
    const zicht = () => {
      if (document.visibilityState !== 'visible') return;
      if (nieuw) location.reload(); else void kijkVersie();
    };
    document.addEventListener('visibilitychange', zicht);
    return () => { luisteraars.delete(f); clearInterval(t); document.removeEventListener('visibilitychange', zicht); };
  }, []);
  if (!is) return null;
  return (
    <div role="status" data-nieuwe-versie style={{ position: 'fixed', left: 0, right: 0, top: 0, zIndex: 1000,
      // Neutraal: blauw is voor medisch, rood en goud dragen ook betekenis.
      background: '#e8e9ec', color: '#0b0c0e', padding: '10px 14px', display: 'flex', gap: 12, alignItems: 'center',
      justifyContent: 'center', fontSize: 14 }}>
      <span>Er staat een nieuwe versie klaar.</span>
      <button type="button" onClick={() => location.reload()}
        style={{ background: '#0b0c0e', color: '#e8e9ec', border: 0, borderRadius: 6, padding: '6px 12px', fontWeight: 600 }}>
        Verversen
      </button>
    </div>
  );
}
