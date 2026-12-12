// Verdieping bij de hulpknop, de telefoonkant (Boaz 10-12-2026; docs/verdieping.md).
// Alles hier doet alleen iets in de Android-app (sensoren.ts). In Chrome is het stil.
//
// - Is deze telefoon de referentie (Beheer wijst hem aan), dan meet hij elke 30 s
//   en zegt een balk bovenaan dat hij moet blijven liggen.
// - Zegt beheer "iedereen staat nu op verdieping N", dan meet hij één keer (ijken).
// - Na een hulpknop meet hij één keer; die meting gaat via de wachtrij achter de
//   hulpvraag aan. De hulpvraag zelf wacht nooit op de sensor.
import { useCallback, useEffect, useRef, useState } from 'react';
import { ijk, inDeApp, meetLuchtdruk, type Meting } from './sensoren';

type Stand = { projectId: string; aan: boolean; referentie: boolean; referentieVerdieping: number | null };
const ELKE_MS = 30_000;

const verdiepingNaam = (n: number | null) =>
  n === null ? '' : n === 0 ? 'begane grond' : n < 0 ? `kelder ${-n}` : `${n}e verdieping`;

export function useVerdieping() {
  const app = inDeApp();
  const [stand, setStand] = useState<Stand[] | null>(null);
  const [laatst, setLaatst] = useState<{ tijd: number; ok: boolean; geenBarometer?: boolean } | null>(null);
  const slot = useRef<WakeLockSentinel | null>(null);

  const laad = useCallback(() => {
    if (!app) return;
    fetch('/api/mobiel/verdieping', { credentials: 'same-origin' })
      .then(r => r.ok ? r.json() : null)
      .then(d => { if (d) setStand(d.projecten); })
      .catch(() => { /* volgende keer */ });
  }, [app]);
  useEffect(laad, [laad]);

  const ref = stand?.find(s => s.referentie) ?? null;
  const aan = !!stand?.some(s => s.aan);

  // Referentie: meten zolang de pagina open is, en het scherm aan houden.
  useEffect(() => {
    if (!ref) return;
    let weg = false;
    const meet = async () => {
      const m = await meetLuchtdruk();
      if (weg) return;
      if (!m || !('hpa' in m)) { setLaatst({ tijd: Date.now(), ok: false, geenBarometer: !!m }); return; }
      const r = await fetch('/api/mobiel/luchtdruk/referentie', {
        method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ hpa: m.hpa }),
      }).catch(() => null);
      if (!weg) setLaatst({ tijd: Date.now(), ok: !!r?.ok });
      if (r?.status === 403) laad();
    };
    void meet();
    const t = window.setInterval(meet, ELKE_MS);
    navigator.wakeLock?.request('screen').then(s => { slot.current = s; }).catch(() => { /* dan "scherm aan" in Android */ });
    return () => { weg = true; window.clearInterval(t); void slot.current?.release().catch(() => {}); slot.current = null; };
  }, [ref?.projectId, laad]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Seintjes van de server. true: dit seintje was voor ons, de rest hoeft niets te doen. */
  const opSein = useCallback((o: Record<string, unknown>): boolean => {
    if ('ijk' in o) { if (app) void ijk('beheer'); return true; }
    if ('verdieping' in o) { laad(); return true; }
    return false;
  }, [app, laad]);

  /** Start een meting op het moment van de tik, of null als dat hier niet kan of niet aan staat. */
  const startMeting = useCallback((): Promise<Meting | null> | null => (app && aan ? meetLuchtdruk() : null), [app, aan]);

  return { referentie: ref, laatst, opSein, startMeting };
}

export function ReferentieBalk({ verdieping, laatst }: { verdieping: number | null; laatst: { tijd: number; ok: boolean; geenBarometer?: boolean } | null }) {
  const goed = laatst?.ok;
  return (
    <div role="status" data-referentie style={{ padding: '8px 14px', borderBottom: `1px solid ${goed ? '#2c343c' : '#f2b33d'}`, background: goed ? '#12161a' : 'rgba(242,179,61,.1)', fontSize: 13, lineHeight: 1.4, flex: 'none' }}>
      <b>Referentietelefoon</b> · laat hem hier liggen ({verdiepingNaam(verdieping)}), aan de lader, scherm aan.{' '}
      {laatst === null ? 'Eerste meting…'
        : laatst.geenBarometer ? 'Deze telefoon heeft geen barometer: kies in Beheer een andere.'
        : goed ? `Laatste meting ${new Date(laatst.tijd).toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}.`
        : 'Meting kwam niet aan: geen bereik?'}
    </div>
  );
}
