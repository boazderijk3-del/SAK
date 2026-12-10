// Wachtrij voor slecht bereik (pilot, 08-12-2026). In een kelder of een volle
// zaal valt het netwerk weg; een tik op "Onderweg" of een bericht mag dan niet
// verloren gaan. Wat niet aankomt, gaat in deze wachtrij (localStorage, dus ook
// na een herstart van de app) en wordt in volgorde opnieuw verstuurd zodra er
// weer verbinding is.
//
// Dit kan veilig omdat elke actie die hier in gaat idempotent is aan de
// serverkant: berichten, hulpvragen en gevonden voorwerpen hebben een eigen id
// (uuid7, op het toestel gemaakt), een status die al gezet is geeft 409, en een
// verslag dat al binnen is ook. Een 409 is dus "al gedaan", geen fout.
//
// Wat hier NIET in gaat: foto's en filmpjes bij berichten (te groot voor
// localStorage) en alles waarvan de uitkomst eerst gezien moet worden.
import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiFout } from './api';
import { uuid7 } from './uuid7';

export type Item = { id: string; pad: string; body: unknown; label: string; tijd: string; pogingen: number };
export type Mislukt = { id: string; label: string; fout: string; tijd: string };

const SLEUTEL = 'sak-wachtrij';
const MISLUKT = 'sak-wachtrij-mislukt';

function lees<T>(k: string): T[] {
  try { return JSON.parse(localStorage.getItem(k) ?? '[]') as T[]; } catch { return []; }
}
function schrijf(k: string, v: unknown[]) {
  try { localStorage.setItem(k, JSON.stringify(v)); }
  catch { /* vol (foto's): dan blijft hij alleen in het geheugen staan tot hij verstuurd is */ }
}

/** Een tijdelijke storing: opnieuw proberen. Al het andere is een antwoord. */
export const tijdelijk = (e: ApiFout) => e.status === 0 || e.status === 408 || e.status === 429 || e.status >= 500;

/** `getikt`: wanneer de medewerker tikte. Met `X-Verstuurd` erbij rekent de server
 *  alleen met het verschil, dus een verkeerde klok op de telefoon maakt niet uit (getikt.py). */
async function post(pad: string, body: unknown, getikt: string): Promise<unknown> {
  let r: Response;
  try {
    r = await fetch(pad, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Getikt': getikt, 'X-Verstuurd': new Date().toISOString() }, body: JSON.stringify(body) });
  } catch {
    throw new ApiFout(0, 'Geen verbinding met de server.');
  }
  const d = await r.json().catch(() => null);
  if (!r.ok) throw new ApiFout(r.status, d?.detail?.fout ?? `Fout ${r.status}`);
  return d;
}

export type Uitkomst<T> = { klaar: true; data: T } | { klaar: false };

/**
 * `verstuur` probeert het meteen; lukt dat niet door het netwerk, dan gaat het
 * in de wachtrij en komt { klaar: false } terug (het scherm toont het dan als
 * "wacht op verbinding"). Een echte weigering (422, 403, …) gooit gewoon.
 * `gelukt` draait na elke actie die later alsnog aankomt, om het scherm te verversen.
 */
export function useWachtrij(gelukt: () => void) {
  const [items, setItems] = useState<Item[]>(() => lees<Item>(SLEUTEL));
  const [mislukt, setMislukt] = useState<Mislukt[]>(() => lees<Mislukt>(MISLUKT));
  const bezig = useRef(false);
  const ref = useRef(items);
  const zet = (v: Item[]) => { ref.current = v; schrijf(SLEUTEL, v); setItems(v); };

  const leeg = useCallback(async () => {
    if (bezig.current || !ref.current.length) return;
    bezig.current = true;
    let iets = false;
    try {
      while (ref.current.length) {
        const it = ref.current[0];
        try {
          await post(it.pad, it.body, it.tijd);
          iets = true;
          zet(ref.current.slice(1));
        } catch (e) {
          const f = e as ApiFout;
          if (tijdelijk(f) || f.status === 401) {
            // Nog geen bereik (of opnieuw inloggen): bewaren, straks verder, in dezelfde volgorde.
            zet([{ ...it, pogingen: it.pogingen + 1 }, ...ref.current.slice(1)]);
            break;
          }
          zet(ref.current.slice(1));
          if (f.status !== 409) {
            const m = [{ id: it.id, label: it.label, fout: f.message, tijd: new Date().toISOString() }, ...lees<Mislukt>(MISLUKT)].slice(0, 20);
            schrijf(MISLUKT, m); setMislukt(m);
          }
          iets = true;
        }
      }
    } finally {
      bezig.current = false;
      if (iets) gelukt();
    }
  }, [gelukt]);

  // Opnieuw: bij "online", als de app weer in beeld komt, en elke 5 s zolang er iets wacht.
  useEffect(() => {
    const nu = () => { void leeg(); };
    window.addEventListener('online', nu);
    document.addEventListener('visibilitychange', nu);
    const t = setInterval(() => { if (ref.current.length) nu(); }, 5000);
    nu();
    return () => { window.removeEventListener('online', nu); document.removeEventListener('visibilitychange', nu); clearInterval(t); };
  }, [leeg]);

  const verstuur = useCallback(async <T,>(pad: string, body: unknown, label: string): Promise<Uitkomst<T>> => {
    const getikt = new Date().toISOString();
    // Staat er al iets in de wachtrij, dan erachter aan: de volgorde blijft zoals getikt.
    if (!ref.current.length) {
      try { return { klaar: true, data: await post(pad, body, getikt) as T }; }
      catch (e) { if (!tijdelijk(e as ApiFout)) throw e; }
    }
    zet([...ref.current, { id: uuid7(), pad, body, label, tijd: getikt, pogingen: 0 }]);
    return { klaar: false };
  }, []);

  const wegMislukt = useCallback(() => { schrijf(MISLUKT, []); setMislukt([]); }, []);
  return { items, mislukt, verstuur, leeg, wegMislukt };
}
