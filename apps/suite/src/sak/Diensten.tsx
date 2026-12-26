// Diensten: openen, langslopen en sluiten. Eén onderdeel op twee plekken: Beheer >
// Diensten en uren, en de knop Dienst in de kop van de meldkamer (herindeling stap 3).
import { KOP } from './stijl';
import { useCallback, useEffect, useState, type CSSProperties } from 'react';
import { Link } from 'react-router-dom';
import { api, ApiFout, tijd } from './api';
import { uuid7 } from './uuid7';

const paneel: CSSProperties = { border: '1px solid #232a31', background: '#0d1013', padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: 10, minWidth: 0 };
const kop: CSSProperties = { ...KOP };
const invoer: CSSProperties = { background: '#0a0c0e', border: '1px solid #2c343c', color: '#e6e9ec', padding: '6px 8px', fontSize: 13, minWidth: 0 };
const knop = (sterk = false, kleur = '#f2b33d'): CSSProperties => ({
  border: sterk ? 0 : '1px solid #2c343c', background: sterk ? kleur : 'transparent', color: sterk ? '#0a0c0e' : '#c3cad1',
  padding: '6px 10px', cursor: 'pointer', fontSize: 13, fontWeight: sterk ? 700 : 400, whiteSpace: 'nowrap',
});

type OpenPunten = {
  meldingen: { id: string; nummer: string; type: string; locatie: string; status: string; tijd: string; soort: string; opdrachten: number }[];
  shifts: { id: string; naam: string; begin: string }[];
  materiaal: { soort: string; code: string; aan: string; sinds: string }[];
  uitvragen: { id: string; aan: string; vraag: string; tijd: string; over: string }[];
  aantal: number;
};

/** Einde dienst (audit punt 5, Boaz 10-12-2026): alles wat nog open staat langslopen
 *  en afsluiten vóór het dienstrapport wordt vastgelegd. Niets gaat stil dicht: een
 *  melding sluit je met een afloop, een shift met Einde shift; wat bewust open blijft,
 *  staat met de reden in het rapport. */
function Langslopen({ did, pid, sluit, annuleer }: {
  did: string; pid: string; sluit: (b: { openLaten: boolean; reden: string }) => Promise<void>; annuleer: () => void;
}) {
  const [o, setO] = useState<OpenPunten | null>(null);
  const [keuzes, setKeuzes] = useState<{ sleutel: string; naam: string }[]>([]);
  const [fout, setFout] = useState<string | null>(null);
  const [bezig, setBezig] = useState(false);
  const [reden, setReden] = useState('');
  const laad = useCallback(() => {
    fetch(`/api/sak/diensten/${did}/open`, { credentials: 'same-origin' })
      .then(async r => { if (!r.ok) throw new Error(`Fout ${r.status}`); setO(await r.json()); setFout(null); })
      .catch(e => setFout(`Open punten konden niet worden geladen (${(e as Error).message}). Sluiten kan pas als ze er zijn.`));
  }, [did]);
  useEffect(() => { laad(); api.afloop().then(setKeuzes).catch(() => {}); }, [laad]);
  const doe = async (f: () => Promise<unknown>) => {
    setBezig(true);
    try { await f(); } catch (e) { setFout((e as ApiFout).message ?? 'Mislukt'); }
    finally { setBezig(false); laad(); }
  };
  const post = (pad: string) => fetch(pad, { method: 'POST', credentials: 'same-origin' }).then(r => { if (!r.ok) throw new ApiFout(r.status, `Fout ${r.status}`); });
  const kopje = (t: string, n: number) => (
    <div style={{ font: "700 13px Barlow, sans-serif", color: n ? '#f2b33d' : '#4fd18b', marginTop: 8 }}>
      {t} · {n ? `${n} open` : 'niets open'}
    </div>
  );
  return (
    <div role="region" aria-label="Langslopen" style={{ border: '1px solid #f2b33d', padding: 12, display: 'flex', flexDirection: 'column', gap: 6 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <span style={{ font: "700 15px Barlow, sans-serif", flex: 1 }}>Einde dienst: langslopen</span>
        <button onClick={annuleer} style={knop()}>Terug</button>
      </div>
      {fout && <div role="alert" style={{ color: '#ff5f57', fontSize: 13 }}>{fout}</div>}
      {!o && !fout && <div style={{ fontSize: 13, color: '#8a949e' }}>Open punten laden…</div>}
      {o && (
        <>
          {kopje('Meldingen', o.meldingen.length)}
          {o.meldingen.map(m => (
            <div key={m.id} data-open-melding={m.nummer} style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center', fontSize: 13, padding: '4px 0', borderBottom: '1px solid #1a2026' }}>
              <Link to={`/sak/meldkamer?project=${pid}&m=${m.id}`} style={{ color: '#f2b33d', fontFamily: "'JetBrains Mono',monospace" }}>{m.nummer}</Link>
              <span style={{ flex: '1 1 200px' }}>{m.type} · {m.locatie || 'plek onbekend'} · {m.status}{m.opdrachten ? ` · ${m.opdrachten} opdracht(en) lopen nog` : ''}</span>
              {keuzes.map(k => (
                <button key={k.sleutel} disabled={bezig} onClick={() => doe(() => api.oplossen(m.id, '', k.sleutel))}
                  style={{ ...knop(), padding: '3px 7px', fontSize: 11 }}>{k.naam}</button>
              ))}
            </div>
          ))}
          {kopje('Mensen nog in dienst', o.shifts.length)}
          {o.shifts.length > 0 && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
              {o.shifts.map(s => (
                <button key={s.id} disabled={bezig} onClick={() => doe(() => post(`/api/sak/shifts/${s.id}/einde`))} style={{ ...knop(), fontSize: 12 }}>
                  Einde shift: {s.naam} (sinds {tijd(s.begin)})
                </button>
              ))}
              {o.shifts.length > 1 && (
                <button disabled={bezig} onClick={() => doe(async () => { for (const s of o.shifts) await post(`/api/sak/shifts/${s.id}/einde`); })}
                  style={{ ...knop(true), fontSize: 12 }}>Iedereen uit dienst</button>
              )}
            </div>
          )}
          {kopje('Materiaal nog uitgegeven', o.materiaal.length)}
          {o.materiaal.map((m, i) => (
            <div key={i} style={{ fontSize: 13 }}>{m.soort} {m.code} · bij {m.aan} sinds {tijd(m.sinds)}</div>
          ))}
          {o.materiaal.length > 0 && <Link to={`/sak/materiaal?project=${pid}`} style={{ color: '#f2b33d', fontSize: 13 }}>Innemen in Materiaal</Link>}
          {kopje('Verslagen nog niet binnen', o.uitvragen.length)}
          {o.uitvragen.map(u => (
            <div key={u.id} style={{ fontSize: 13 }}>{u.over} · gevraagd aan {u.aan} om {tijd(u.tijd)}{u.vraag ? `: ${u.vraag}` : ''}</div>
          ))}
          <div style={{ borderTop: '1px solid #232a31', marginTop: 8, paddingTop: 8, display: 'flex', flexDirection: 'column', gap: 6 }}>
            {o.aantal === 0 ? (
              <button disabled={bezig} onClick={() => sluit({ openLaten: false, reden: '' })} style={{ ...knop(true), alignSelf: 'flex-start' }}>
                Alles is langsgelopen: dienst sluiten en rapport vastleggen
              </button>
            ) : (
              <>
                <div style={{ fontSize: 13, color: '#f2b33d' }}>Er staan nog {o.aantal} punten open. Sluit ze hierboven, of leg vast waarom ze open blijven: dat komt in het rapport.</div>
                <div style={{ display: 'flex', gap: 6 }}>
                  <input aria-label="Waarom blijft dit open" value={reden} onChange={e => setReden(e.target.value)} maxLength={500}
                    placeholder="Bijv. EHBO nog bezig, verslag komt morgen" style={{ ...invoer, flex: 1 }} />
                  <button disabled={bezig || !reden.trim()} onClick={() => sluit({ openLaten: true, reden: reden.trim() })}
                    style={{ ...knop(), borderColor: '#ff5f57', color: reden.trim() ? '#ff5f57' : '#5b646d' }}>
                    Sluiten met {o.aantal} open
                  </button>
                </div>
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
}

export type Dienst = { id: string; naam: string; geopend: string; geopendDoor: string; gesloten: string | null; geslotenDoor: string | null; meldingen: number };

/** Diensten (Boaz 09-12-2026): op een vaste locatie een dienst openen en
 *  sluiten. Bij sluiten wordt het rapport van die dienst vastgelegd. */
/** `klaar`: wat er na het sluiten gebeurt (de meldkamer opent dan meteen het rapport). `gewijzigd`: na openen of sluiten. */
export function Diensten({ pid, klaar: naSluiten, gewijzigd }: { pid: string; klaar?: (did: string) => void; gewijzigd?: () => void }) {
  const [st, setSt] = useState<{ open: Dienst | null; diensten: Dienst[] } | null>(null);
  const [naam, setNaam] = useState('');
  const [fout, setFout] = useState<string | null>(null);
  const [bezig, setBezig] = useState(false);
  const [langs, setLangs] = useState(false);
  const haal = useCallback(async (pad = `/api/sak/beheer/${pid}/diensten`, init?: RequestInit) => {
    try {
      const r = await fetch(pad, { credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, ...init });
      const x = await r.json().catch(() => null);
      if (!r.ok) throw new ApiFout(r.status, x?.detail?.fout ?? `Fout ${r.status}`);
      setSt(x); setFout(null); return true;
    } catch (e) { setFout(e instanceof ApiFout ? e.message : 'Geen verbinding met de server.'); return false; }
  }, [pid]);
  useEffect(() => { void haal(); }, [haal]);
  const dt = (iso: string) => new Date(iso).toLocaleDateString('nl-NL', { weekday: 'short', day: 'numeric', month: 'short' }) + ' ' + tijd(iso);
  const klaar = (st?.diensten ?? []).filter(x => x.gesloten);
  return (
    <section style={paneel} aria-label="Diensten">
      <div style={kop}>Diensten</div>
      <div style={{ fontSize: 13, color: '#c3cad1', lineHeight: 1.45 }}>
        Open een dienst aan het begin van de avond en sluit hem aan het eind. Bij sluiten wordt het rapport van die dienst vastgelegd zoals het toen was.
      </div>
      {fout && <div role="alert" style={{ color: '#ff5f57', fontSize: 13 }}>{fout}</div>}
      {st === null && !fout && <div style={{ fontSize: 13, color: '#8a949e' }}>Laden…</div>}
      {st?.open ? (
        <div data-dienst-open style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', border: '1px solid #4fd18b', padding: 10 }}>
          <span style={{ color: '#4fd18b', fontWeight: 700 }}>● Dienst open</span>
          <span style={{ fontSize: 13 }}>{st.open.naam || 'Zonder naam'} · sinds {dt(st.open.geopend)} · {st.open.geopendDoor} · {st.open.meldingen} melding(en)</span>
          <span style={{ flex: 1 }} />
          <Link to={`/sak/rapport?dienst=${st.open.id}`} style={{ ...knop(), textDecoration: 'none' }}>Rapport tot nu</Link>
          <button disabled={bezig || langs} style={{ ...knop(), borderColor: '#ff5f57', color: '#ff5f57' }} onClick={() => setLangs(true)}>
            Dienst sluiten
          </button>
        </div>
      ) : null}
      {st?.open && langs ? (
        <Langslopen did={st.open.id} pid={pid} annuleer={() => setLangs(false)}
          sluit={async (body) => {
            const did = st.open!.id;
            setBezig(true);
            const gelukt = await haal(`/api/sak/diensten/${did}/sluiten`, { method: 'POST', body: JSON.stringify(body) });
            setBezig(false);
            // Mislukt: blijven staan met de fout erbij, anders lijkt de dienst gesloten.
            if (!gelukt) return;
            setLangs(false); gewijzigd?.(); naSluiten?.(did);
          }} />
      ) : null}
      {st && !st.open && (
        <form onSubmit={async e => { e.preventDefault(); setBezig(true); const gelukt = await haal(undefined, { method: 'POST', body: JSON.stringify({ id: uuid7(), naam }) }); setBezig(false); if (gelukt) { setNaam(''); gewijzigd?.(); } }}
          style={{ display: 'flex', gap: 6 }}>
          <input aria-label="Naam van de dienst" value={naam} onChange={e => setNaam(e.target.value)} maxLength={100} placeholder="Bijv. vrijdagavond, dag 2" style={{ ...invoer, flex: 1 }} />
          <button type="submit" disabled={bezig} style={knop(true)}>Dienst openen</button>
        </form>
      )}
      {st && (klaar.length === 0
        ? <div style={{ fontSize: 13, color: '#8a949e' }}>Nog geen gesloten diensten.</div>
        : <div style={{ display: 'flex', flexDirection: 'column' }}>
            {klaar.map(x => (
              <div key={x.id} data-dienst={x.id} style={{ display: 'flex', gap: 10, padding: '5px 0', borderBottom: '1px solid #1a2026', fontSize: 13, alignItems: 'center' }}>
                <span style={{ flex: 1 }}>{x.naam || 'Dienst'} · {dt(x.geopend)} – {tijd(x.gesloten!)} · {x.meldingen} melding(en)</span>
                <Link to={`/sak/rapport?dienst=${x.id}`} style={{ color: '#f2b33d' }}>Rapport</Link>
              </div>
            ))}
          </div>)}
    </section>
  );
}
