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

const wachtend = new Map<string, (m: Meting | null) => void>();
let luistert = false;

/** De luchtdruk, of null (geen app, of de app gaf binnen de tijd geen antwoord). */
export function meetLuchtdruk(wachtMs = 3000): Promise<Meting | null> {
  const brug = window.SAKSensoren;
  if (!brug || typeof brug.postMessage !== 'function') return Promise.resolve(null);
  if (!luistert) {
    luistert = true;
    brug.addEventListener('message', e => {
      let d: { id?: string; hpa?: number; fout?: string };
      try { d = JSON.parse(e.data); } catch { return; }
      const klaar = d.id ? wachtend.get(d.id) : undefined;
      if (!klaar) return;
      wachtend.delete(d.id!);
      if (d.fout === 'geen-barometer') klaar({ geenBarometer: true });
      else if (typeof d.hpa === 'number' && d.hpa >= 800 && d.hpa <= 1100) klaar({ hpa: d.hpa });
      else klaar(null);
    });
  }
  const id = Math.random().toString(36).slice(2);
  return new Promise(los => {
    const t = window.setTimeout(() => { wachtend.delete(id); los(null); }, wachtMs);
    wachtend.set(id, m => { window.clearTimeout(t); los(m); });
    try { brug.postMessage(JSON.stringify({ id, vraag: 'luchtdruk' })); }
    catch { window.clearTimeout(t); wachtend.delete(id); los(null); }
  });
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
