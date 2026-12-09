// SAK Mobiel: begin en einde van de shift (Boaz, 09-12-2026: "een einde shift
// knop zodat je begin en eindtijden hebt"). Geen ontwerp in het pakket: zelfde
// onderdelen als MobielVerslag. De tijden staan in het beveiligersrapport,
// nooit bij de klant (shift.py).
import { useCallback, useEffect, useState, type CSSProperties } from 'react';
import { ApiFout, tijd } from './api';
import type { Verstuur } from './MobielExtra';
import { uuid7 } from './uuid7';

const ms = (n: string, s: number, st: CSSProperties = {}) =>
  <span aria-hidden="true" style={{ fontFamily: "'Material Symbols Sharp'", fontSize: s, lineHeight: 1, fontFeatureSettings: "'liga'", ...st }}>{n}</span>;
const GOUD = '#f2b33d', GROEN = '#4fd18b', ROOD = '#ff5f57';
const losknop: CSSProperties = { minHeight: 44, padding: '0 14px', border: '1px solid #2c343c', background: 'transparent', color: '#e6e9ec', cursor: 'pointer', fontSize: 14 };

type Shift = { id: string; begin: string; einde: string | null; beginVia: string; eindeVia: string | null; vergeten: boolean; minuten: number | null };
type Stand = { projectId: string; project: string; open: Shift | null; laatste: Shift | null; openTaken: number; spullen: { soort: string; code: string }[] };
type Antwoord = { shifts: Stand[]; serverTijd: string };

const SLEUTEL = 'sak-mobiel-shift';
const bewaard = (): Antwoord | null => { try { return JSON.parse(localStorage.getItem(SLEUTEL) ?? 'null'); } catch { return null; } };

function duur(van: string, tot: number) {
  const m = Math.max(0, Math.round((tot - new Date(van).getTime()) / 60000));
  return `${Math.floor(m / 60)}u${String(m % 60).padStart(2, '0')}`;
}

export function ShiftKaart({ verstuur, ververs }: { verstuur: Verstuur; ververs: number }) {
  const [stand, setStand] = useState<Antwoord | null>(bewaard);
  const [vraag, setVraag] = useState<string | null>(null);   // project waarvoor "Einde shift?" open staat
  const [bezig, setBezig] = useState(false);
  const [fout, setFout] = useState<string | null>(null);
  const [wacht, setWacht] = useState<string | null>(null);

  const zet = (a: Antwoord) => { setStand(a); try { localStorage.setItem(SLEUTEL, JSON.stringify(a)); } catch { /* vol */ } };
  const laad = useCallback(() => {
    fetch('/api/mobiel/shift', { credentials: 'same-origin' }).then(r => r.ok ? r.json() : null).then(d => { if (d) zet(d); }).catch(() => {});
  }, []);
  useEffect(laad, [laad, ververs]);

  async function stuur(pid: string, pad: string, body: unknown, label: string, zonderBereik: (s: Stand) => Stand) {
    setBezig(true);
    try {
      const u = await verstuur<Antwoord>(pad, body, label);
      if (u.klaar) { zet(u.data); setWacht(null); }
      else if (stand) {
        // Geen bereik: op het scherm zoals het wordt; de wachtrij stuurt het met het moment van drukken.
        zet({ ...stand, shifts: stand.shifts.map(s => s.projectId === pid ? zonderBereik(s) : s) });
        setWacht('Wacht op verbinding en gaat vanzelf, met de tijd van nu.');
      }
      setFout(null); setVraag(null);
    } catch (e) { setFout((e as ApiFout).message); }
    finally { setBezig(false); }
  }

  if (!stand) return null;
  const nu = Date.now();
  return (
    <>
      {stand.shifts.map(s => {
        const meer = stand.shifts.length > 1 ? ` · ${s.project}` : '';
        if (s.open) {
          const o = s.open;
          return (
            <section key={s.projectId} aria-label={`Shift${meer}`} style={{ flex: 'none', border: '1px solid #2c343c', padding: '8px 12px', display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                {ms('schedule', 22, { color: GROEN })}
                <span style={{ flex: 1, fontSize: 15 }}>
                  Shift sinds <b style={{ fontFamily: "'JetBrains Mono',monospace" }}>{tijd(o.begin)}</b>
                  <span style={{ color: '#8a949e' }}> · {duur(o.begin, nu)}{meer}</span>
                </span>
                {vraag !== s.projectId && <button onClick={() => { setFout(null); setVraag(s.projectId); }} style={{ ...losknop, borderColor: GOUD, color: GOUD }}>Einde shift</button>}
              </div>
              {vraag === s.projectId && (
                <div role="alertdialog" aria-label="Einde shift" style={{ borderTop: '1px solid #2c343c', paddingTop: 8, display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {s.openTaken > 0 && (
                    <div style={{ border: `2px solid ${ROOD}`, padding: 10, fontSize: 15 }}>
                      Je hebt nog {s.openTaken === 1 ? 'een open taak' : `${s.openTaken} open taken`}. Rond die af, of vraag de meldkamer om over te nemen.
                    </div>
                  )}
                  {s.spullen.length > 0 && (
                    <div style={{ border: `2px solid ${GOUD}`, padding: 10, fontSize: 15, display: 'flex', flexDirection: 'column', gap: 4 }}>
                      <span style={{ fontWeight: 700 }}>Lever nog in:</span>
                      {s.spullen.map(x => <span key={x.soort + x.code}>{x.soort} {x.code}</span>)}
                    </div>
                  )}
                  <div style={{ fontSize: 14, color: '#8a949e' }}>Na het einde krijg je in {s.project} geen taken en berichten meer.</div>
                  {fout && <div role="alert" style={{ color: ROOD, fontSize: 14 }}>{fout}</div>}
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button disabled={bezig || s.openTaken > 0}
                      onClick={() => stuur(s.projectId, `/api/mobiel/shift/${o.id}/einde`, { getikt: new Date().toISOString() }, 'Einde shift',
                        x => ({ ...x, open: null, laatste: { ...o, einde: new Date().toISOString(), eindeVia: 'app', minuten: null } }))}
                      style={{ flex: 1, minHeight: 52, border: 0, background: s.openTaken > 0 ? '#5b646d' : GOUD, color: '#0a0c0e', cursor: 'pointer', font: "700 14px 'Barlow Condensed',sans-serif", letterSpacing: '.06em', textTransform: 'uppercase' }}>
                      Ja, einde shift
                    </button>
                    <button onClick={() => setVraag(null)} style={losknop}>Annuleer</button>
                  </div>
                </div>
              )}
              {wacht && <div role="status" style={{ fontSize: 13, color: GOUD }}>{wacht}</div>}
            </section>
          );
        }
        const l = s.laatste;
        const nieuw = { id: uuid7(), begin: new Date().toISOString(), einde: null, beginVia: 'app', eindeVia: null, vergeten: false, minuten: null };
        return (
          <section key={s.projectId} aria-label={`Shift${meer}`} style={{ flex: 'none', border: `1px solid ${l?.einde ? '#2c343c' : GOUD}`, padding: '8px 12px', display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            {ms(l?.einde ? 'event_available' : 'play_circle', 22, { color: l?.einde ? '#8a949e' : GOUD })}
            <span style={{ flex: 1, minWidth: 160, fontSize: 15 }}>
              {l?.einde
                ? <>Shift voorbij om <b style={{ fontFamily: "'JetBrains Mono',monospace" }}>{tijd(l.einde)}</b>{meer}. Je krijgt geen taken meer.</>
                : <>Je shift is nog niet begonnen{meer}.</>}
            </span>
            <button disabled={bezig}
              onClick={() => stuur(s.projectId, '/api/mobiel/shift/begin', { id: nieuw.id, project: s.projectId, getikt: nieuw.begin }, 'Begin shift', x => ({ ...x, open: nieuw }))}
              style={{ ...losknop, borderColor: GROEN, color: GROEN }}>{l?.einde ? 'Nieuwe shift' : 'Begin shift'}</button>
            {fout && <div role="alert" style={{ width: '100%', color: ROOD, fontSize: 14 }}>{fout}</div>}
            {wacht && <div role="status" style={{ width: '100%', fontSize: 13, color: GOUD }}>{wacht}</div>}
          </section>
        );
      })}
    </>
  );
}
