// De opdrachtgever kijkt mee (Boaz, 08-12-2026): alleen lezen. Het dashboard
// zonder tekst van meldingen, zonder namen en zonder wie wat deed; daarnaast het
// klantrapport. Geen ontwerp in het pakket: bouwstenen van het dashboard.
//
// Geen live-stroom voor de klant (die staat op de meldkamer); elke 30 s opnieuw,
// en bij een storing zegt het scherm dat, in plaats van leeg te lijken.
import { useCallback, useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ApiFout } from './api';
import { useSessie } from '../sessie/sessie';

type Project = { id: string; naam: string; opdrachtgever: string; status: string; info: Record<string, unknown> };
type KDash = {
  project: { id: string; naam: string; opdrachtgever: string; info: Record<string, string> };
  telling: { tijd: string; in: number; uit: number; binnen: number } | null;
  laatste: { id: string; nummer: string; tijd: string; type: string; prioriteit: string; locatie: string; status: string; categorie: string | null }[];
  statistiek: {
    vanaf: string; binnengekomen: number; opgelost: number; afgewezen: number; open: number; mediaanAfhandelS: number | null;
    perCategorie: { sleutel: string; naam: string; aantal: number }[]; overig: number;
  };
  serverTijd: string;
};

async function haal<T>(pad: string): Promise<T> {
  let r: Response;
  try { r = await fetch(pad, { credentials: 'same-origin' }); } catch { throw new ApiFout(0, 'Geen verbinding met de server.'); }
  const d = await r.json().catch(() => null);
  if (!r.ok) throw new ApiFout(r.status, d?.detail?.fout ?? `Fout ${r.status}`);
  return d as T;
}

const paneel: CSSProperties = { border: '1px solid #232a31', background: '#0d1013', padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: 10, minWidth: 0 };
const kop: CSSProperties = { font: "700 13px 'Barlow Condensed',sans-serif", letterSpacing: '.12em', textTransform: 'uppercase', color: '#8a949e' };
const groot: CSSProperties = { font: "700 34px/1 'JetBrains Mono',monospace" };
const uur = (iso: string) => new Date(iso).toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit' });
const STATUSKLEUR: Record<string, string> = { Nieuw: '#f2b33d', 'In behandeling': '#c792ea', Opgelost: '#4fd18b', Afgewezen: '#8a949e' };

function Getal({ label, waarde, onder }: { label: string; waarde: ReactNode; onder?: string }) {
  return (
    <div style={paneel}>
      <div style={kop}>{label}</div>
      <div style={groot}>{waarde}</div>
      {onder && <div style={{ fontSize: 12, color: '#8a949e' }}>{onder}</div>}
    </div>
  );
}

export function Klant() {
  const { gebruiker, uitloggen } = useSessie();
  const [zoek, setZoek] = useSearchParams();
  const [projecten, setProjecten] = useState<Project[] | null>(null);
  const [d, setD] = useState<KDash | null>(null);
  const [fout, setFout] = useState<string | null>(null);
  const [bijgewerkt, setBijgewerkt] = useState<string | null>(null);

  useEffect(() => {
    document.title = 'SAK · Meekijken';
    haal<{ projecten: Project[] }>('/api/klant/projecten').then(x => setProjecten(x.projecten)).catch((e: ApiFout) => setFout(e.message));
  }, []);
  const actief = (projecten ?? []).filter(p => p.status === 'Actief');
  const pid = zoek.get('project') ?? actief[0]?.id ?? projecten?.[0]?.id ?? null;
  const laad = useCallback(() => {
    if (!pid) return;
    haal<KDash>(`/api/klant/dashboard/${pid}`).then(x => { setD(x); setFout(null); setBijgewerkt(new Date().toISOString()); })
      .catch((e: ApiFout) => setFout(e.message));
  }, [pid]);
  useEffect(() => { setD(null); laad(); const t = setInterval(laad, 30_000); return () => clearInterval(t); }, [laad]);

  const st = d?.statistiek;
  const info = d?.project.info ?? {};
  return (
    <div style={{ minHeight: '100vh', background: '#0a0c0e', color: '#e6e9ec', fontFamily: 'Barlow, sans-serif' }}>
      <header style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px 12px', minHeight: 52, padding: '8px 14px', borderBottom: '1px solid #232a31', background: '#0d1013' }}>
        <span style={{ font: "700 20px 'JetBrains Mono',monospace", color: '#f2b33d', letterSpacing: '.06em' }}>SAK</span>
        <span style={{ font: "600 13px 'Barlow Condensed',sans-serif", letterSpacing: '.16em', textTransform: 'uppercase', color: '#8a949e' }}>Meekijken</span>
        {projecten && projecten.length > 0 && (
          <select aria-label="Opdracht" value={pid ?? ''} onChange={e => setZoek({ project: e.target.value })}
            style={{ background: '#0a0c0e', border: '1px solid #2c343c', color: '#e6e9ec', padding: '6px 8px', fontSize: 14 }}>
            {projecten.map(p => <option key={p.id} value={p.id}>{p.opdrachtgever} · {p.naam}{p.status !== 'Actief' ? ' (afgerond)' : ''}</option>)}
          </select>
        )}
        <div style={{ flex: 1 }} />
        {bijgewerkt && !fout && <span style={{ fontSize: 12, color: '#8a949e' }}>Bijgewerkt {uur(bijgewerkt)}</span>}
        {pid && <Link to={`/klant/rapport?project=${pid}`} style={{ border: 0, background: '#f2b33d', color: '#0a0c0e', padding: '6px 12px', fontWeight: 700, fontSize: 14, textDecoration: 'none' }}>Klantrapport</Link>}
        <span style={{ fontSize: 13, color: '#8a949e' }}>{gebruiker?.naam}</span>
        <button onClick={uitloggen}
          style={{ border: '1px solid #2c343c', background: 'transparent', color: '#c3cad1', padding: '5px 9px', cursor: 'pointer', fontSize: 13 }}>Uitloggen</button>
      </header>
      {fout && (
        <div role="alert" style={{ padding: '10px 14px', background: 'rgba(255,95,87,.12)', borderBottom: '1px solid #ff5f57', fontSize: 14 }}>
          {fout} {d ? 'Wat je ziet kan verouderd zijn.' : ''}
        </div>
      )}
      <main style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 14, maxWidth: 1200, margin: '0 auto' }}>
        {projecten?.length === 0 && <div style={{ ...paneel, color: '#8a949e' }}>Er staan nog geen opdrachten voor jouw organisatie.</div>}
        {!d && !fout && projecten?.length !== 0 && <div style={{ color: '#8a949e' }}>Laden…</div>}
        {d && st && <>
          <div>
            <div style={{ font: "700 30px/1.1 'Barlow Condensed',sans-serif", textTransform: 'uppercase' }}>{d.project.naam}</div>
            <div style={{ fontSize: 14, color: '#c3cad1' }}>
              {[d.project.opdrachtgever, info.datum, info.open && info.dicht ? `${info.open}–${info.dicht}` : '', info.adres].filter(Boolean).join(' · ')}
            </div>
            <div style={{ fontSize: 12, color: '#8a949e' }}>Cijfers vanaf {new Date(st.vanaf).toLocaleString('nl-NL', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}.</div>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(170px,1fr))', gap: 12 }}>
            <Getal label="Binnen" waarde={d.telling ? d.telling.binnen : '–'} onder={d.telling ? `in ${d.telling.in} · uit ${d.telling.uit} · ${uur(d.telling.tijd)}` : 'Nog niet geteld'} />
            <Getal label="Meldingen" waarde={st.binnengekomen} />
            <Getal label="Open" waarde={<span style={{ color: st.open ? '#f2b33d' : undefined }}>{st.open}</span>} onder="Nog in behandeling bij de beveiliging" />
            <Getal label="Afgehandeld" waarde={st.opgelost + st.afgewezen} />
            <Getal label="Afhandeltijd" waarde={st.mediaanAfhandelS !== null ? `${Math.round(st.mediaanAfhandelS / 60)} min` : '–'} onder="De middelste van alle afgehandelde meldingen" />
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) minmax(0,2fr)', gap: 12, alignItems: 'start' }}>
            <section aria-label="Per categorie" style={paneel}>
              <div style={kop}>Per categorie</div>
              {st.perCategorie.map(c => (
                <div key={c.sleutel} style={{ display: 'flex', gap: 8, fontSize: 14 }}>
                  <span style={{ flex: 1 }}>{c.naam}</span><span style={{ fontFamily: "'JetBrains Mono',monospace", color: c.aantal ? '#e6e9ec' : '#5b646d' }}>{c.aantal}</span>
                </div>
              ))}
              {st.overig > 0 && <div style={{ display: 'flex', gap: 8, fontSize: 14 }}><span style={{ flex: 1 }}>Overig</span><span style={{ fontFamily: "'JetBrains Mono',monospace" }}>{st.overig}</span></div>}
            </section>
            <section aria-label="Laatste meldingen" style={paneel}>
              <div style={kop}>Laatste meldingen</div>
              {d.laatste.length === 0 && <div style={{ fontSize: 14, color: '#8a949e' }}>Nog geen meldingen in deze opdracht.</div>}
              {d.laatste.map(m => (
                <div key={m.id} data-klantmelding={m.nummer} style={{ display: 'flex', gap: 10, alignItems: 'baseline', fontSize: 14, borderBottom: '1px solid #161b20', paddingBottom: 6 }}>
                  <span style={{ font: "600 12px 'JetBrains Mono',monospace", color: '#8a949e' }}>{uur(m.tijd)}</span>
                  <span style={{ flex: 1, minWidth: 0 }}>{m.type}{m.locatie ? <span style={{ color: '#8a949e' }}> · {m.locatie}</span> : null}</span>
                  <span style={{ font: "700 12px 'Barlow Condensed',sans-serif", letterSpacing: '.08em', textTransform: 'uppercase', color: STATUSKLEUR[m.status] ?? '#8a949e' }}>{m.status}</span>
                </div>
              ))}
              <div style={{ fontSize: 12, color: '#6b757f' }}>Zonder tekst en namen: die blijven bij de beveiliging. Het klantrapport geeft het hele overzicht na afloop.</div>
            </section>
          </div>
        </>}
      </main>
    </div>
  );
}
