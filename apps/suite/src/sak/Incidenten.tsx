// Incidenten (03-datamodel.md, SAK Meldkamer.md "Incidenten"; Boaz, 08-12-2026).
//
// Links de incidenten van het evenement, rechts één incident: indeling uit de
// ontologie, meldingen (verwijzingen, geen kopieën), betrokkenen met meer
// rollen, verhalen per persoon en rol, verslagen, het incidentrapport, foto's
// en het logboek. Elke keer dat iemand een incident opent staat in het logboek.
import { useCallback, useEffect, useMemo, useState, type CSSProperties, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, ApiFout, useStroom, wanneer, type Melding, type Opdrachtgever } from './api';
import {
  fotoNaarData, inc, LOGTEKST, ROLLEN, ROLNAAM,
  type Incident, type IncidentRij, type Ontologie, type Persoon, type Rapport, type Rol, type Verhaal,
} from './incident-api';
import { Uitvragen } from './Uitvraag';
import { Sancties } from './Sanctie';
import { uuid7 } from './uuid7';

const ms = (n: string, s: number, st: CSSProperties = {}) =>
  <span aria-hidden="true" style={{ fontFamily: "'Material Symbols Sharp'", fontSize: s, lineHeight: 1, fontFeatureSettings: "'liga'", ...st }}>{n}</span>;
const invoer: CSSProperties = { background: '#0a0c0e', border: '1px solid #2c343c', color: '#e6e9ec', padding: '6px 8px', fontSize: 13, minWidth: 0, fontFamily: 'inherit' };
const knop = (sterk = false, kleur = '#f2b33d'): CSSProperties => ({
  border: sterk ? 0 : '1px solid #2c343c', background: sterk ? kleur : 'transparent', color: sterk ? '#0a0c0e' : '#c3cad1',
  padding: '5px 9px', cursor: 'pointer', fontSize: 13, fontWeight: sterk ? 700 : 400, whiteSpace: 'nowrap',
});
const sectiekop: CSSProperties = { display: 'flex', alignItems: 'center', gap: 8, borderBottom: '1px solid #232a31', paddingBottom: 6, marginBottom: 8 };
const sectietitel: CSSProperties = { font: "700 13px 'Barlow Condensed',sans-serif", letterSpacing: '.12em', textTransform: 'uppercase', flex: 1 };
const label: CSSProperties = { fontSize: 12, color: '#8a949e' };
const BLAUW = '#4da3ff';    // medisch (Boaz, 08-12-2026)
const GOUD = '#f2b33d';

function Sectie({ titel, rechts, children }: { titel: string; rechts?: ReactNode; children: ReactNode }) {
  return <section aria-label={titel}><div style={sectiekop}><span style={sectietitel}>{titel}</span>{rechts}</div>{children}</section>;
}

async function fotos(lijst: FileList | null): Promise<string[]> {
  return Promise.all(Array.from(lijst ?? []).slice(0, 6).map(f => fotoNaarData(f, 1600, { origineel: true })));
}

export function Incidenten() {
  const [zoek, setZoek] = useSearchParams();
  const [ogs, setOgs] = useState<Opdrachtgever[] | null>(null);
  const [rijen, setRijen] = useState<IncidentRij[] | null>(null);
  const [ont, setOnt] = useState<Ontologie | null>(null);
  const [fout, setFout] = useState<string | null>(null);
  const [filter, setFilter] = useState<'Lopend' | 'Afgesloten' | 'Alle'>('Lopend');
  const [ververs, setVervers] = useState(0);

  const projecten = useMemo(() => ogs?.flatMap(o => o.projecten.map(p => ({ ...p, og: o.naam }))) ?? [], [ogs]);
  const pid = zoek.get('project') ?? projecten[0]?.id ?? null;
  const gekozen = zoek.get('id');

  useEffect(() => {
    api.projecten().then(setOgs).catch((e: ApiFout) => setFout(e.message));
    inc.ontologie().then(setOnt).catch((e: ApiFout) => setFout(e.message));
    document.title = 'SAK · Incidenten';
  }, []);
  const laad = useCallback(() => {
    if (pid) inc.lijst(pid).then(r => { setRijen(r); setFout(null); }).catch((e: ApiFout) => setFout(e.message));
  }, [pid]);
  useEffect(laad, [laad]);
  const verbonden = useStroom(() => { laad(); setVervers(v => v + 1); });

  const kies = (id: string | null) => setZoek(id ? { project: pid ?? '', id } : { project: pid ?? '' }, { replace: true });
  async function nieuw() {
    if (!pid) return;
    try { const d = await inc.nieuw({ id: uuid7(), project: pid, titel: 'Nieuw incident' }); laad(); kies(d.id); }
    catch (e) { setFout((e as ApiFout).message); }
  }
  const zichtbaar = (rijen ?? []).filter(r => filter === 'Alle' || r.status === filter);
  const tel = (s: string) => (rijen ?? []).filter(r => s === 'Alle' || r.status === s).length;

  return (
    <div style={{ height: '100vh', background: '#0a0c0e', color: '#e6e9ec', fontFamily: 'Barlow, sans-serif', display: 'flex', flexDirection: 'column' }}>
      <header style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px 12px', minHeight: 52, padding: '8px 14px', borderBottom: '1px solid #232a31', background: '#0d1013' }}>
        <a href="/" title="Wissel van programma" style={{ display: 'flex', alignItems: 'baseline', gap: 8, color: 'inherit', textDecoration: 'none' }}>
          <span style={{ font: "700 20px 'JetBrains Mono',monospace", color: GOUD, letterSpacing: '.06em' }}>SAK</span>
          <span style={{ font: "600 13px 'Barlow Condensed',sans-serif", letterSpacing: '.16em', textTransform: 'uppercase', color: '#8a949e' }}>Incidenten</span>
        </a>
        <select aria-label="Evenement" value={pid ?? ''} onChange={e => setZoek({ project: e.target.value }, { replace: true })} style={{ ...invoer, maxWidth: 300 }}>
          {projecten.map(p => <option key={p.id} value={p.id}>{p.og} · {p.naam}</option>)}
        </select>
        <span style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: verbonden ? '#4fd18b' : '#ff5f57' }}>
          <span style={{ width: 8, height: 8, borderRadius: '50%', background: verbonden ? '#4fd18b' : '#ff5f57' }} />{verbonden ? 'Live' : 'Verbinding kwijt'}
        </span>
        <div style={{ flex: 1 }} />
        <Link to={pid ? `/sak/sancties?project=${pid}` : '/sak/sancties'} style={{ ...knop(), display: 'flex', alignItems: 'center', gap: 6, textDecoration: 'none' }}>{ms('gavel', 17)}Sancties</Link>
        <Link to={pid ? `/sak/gevonden?project=${pid}` : '/sak/gevonden'} style={{ ...knop(), display: 'flex', alignItems: 'center', gap: 6, textDecoration: 'none' }}>{ms('inventory_2', 17)}Gevonden</Link>
        <Link to={pid ? `/sak/meldkamer?project=${pid}` : '/sak/meldkamer'} style={{ ...knop(), display: 'flex', alignItems: 'center', gap: 6, textDecoration: 'none' }}>{ms('notifications', 17)}Meldkamer</Link>
      </header>
      {fout && (
        <div role="alert" style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 14px', background: 'rgba(255,95,87,.12)', borderBottom: '1px solid #ff5f57', fontSize: 13 }}>
          {ms('error', 18, { color: '#ff5f57' })}<span>{fout} Wat je ziet kan verouderd zijn.</span>
        </div>
      )}
      <div style={{ flex: 1, minHeight: 0, display: 'grid', gridTemplateColumns: 'minmax(260px,340px) minmax(0,1fr)' }}>
        <aside style={{ borderRight: '1px solid #232a31', display: 'flex', flexDirection: 'column', minHeight: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '10px 12px', borderBottom: '1px solid #232a31' }}>
            <span style={{ font: "700 14px 'Barlow Condensed',sans-serif", letterSpacing: '.12em', textTransform: 'uppercase', flex: 1 }}>Incidenten</span>
            <button onClick={nieuw} disabled={!pid} style={{ border: `1px solid ${GOUD}`, background: 'transparent', color: GOUD, padding: '4px 9px', cursor: 'pointer', font: "700 11px 'Barlow Condensed',sans-serif", letterSpacing: '.1em', textTransform: 'uppercase' }}>+ Incident</button>
          </div>
          <div style={{ display: 'flex', gap: 2, padding: '6px 12px', borderBottom: '1px solid #232a31' }}>
            {(['Lopend', 'Afgesloten', 'Alle'] as const).map(f => (
              <button key={f} onClick={() => setFilter(f)} aria-pressed={filter === f}
                style={{ border: 0, background: filter === f ? '#1b2127' : 'transparent', color: filter === f ? '#e6e9ec' : '#8a949e', padding: '4px 8px', cursor: 'pointer', fontSize: 12 }}>
                {f} <span style={{ fontFamily: "'JetBrains Mono',monospace", color: '#8a949e' }}>{tel(f)}</span>
              </button>
            ))}
          </div>
          <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '8px 10px', display: 'flex', flexDirection: 'column', gap: 6 }}>
            {!rijen ? <div style={{ padding: '16px 4px', fontSize: 13, color: '#8a949e' }}>{fout ? '' : 'Laden…'}</div>
              : zichtbaar.length === 0 ? <div style={{ padding: '16px 4px', fontSize: 13, color: '#8a949e' }}>Geen incidenten{filter !== 'Alle' ? ` met status ${filter.toLowerCase()}` : ''}. Zet een melding om, of begin met + Incident.</div>
              : zichtbaar.map(r => {
                const actief = r.id === gekozen;
                const kleur = r.medisch ? BLAUW : r.status === 'Lopend' ? GOUD : '#5b646d';
                return (
                  <button key={r.id} onClick={() => kies(r.id)} data-incident={r.nummer}
                    style={{ display: 'flex', flexDirection: 'column', gap: 4, width: '100%', border: `1px solid ${actief ? kleur : '#232a31'}`, background: actief ? '#141a20' : '#0d1013', color: '#e6e9ec', padding: '9px 10px', cursor: 'pointer', textAlign: 'left' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, width: '100%' }}>
                      {ms(r.medisch ? 'medical_services' : 'folder_open', 17, { color: kleur })}
                      <span style={{ fontSize: 14, fontWeight: 600, flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.titel}</span>
                      {(r.openUitvragen ?? 0) > 0 && <span title="Verslagen die nog niet binnen zijn" style={{ font: "700 11px 'JetBrains Mono',monospace", color: '#0a0c0e', background: GOUD, padding: '0 5px' }}>{r.openUitvragen}</span>}
                    </div>
                    <div style={{ font: "500 11px 'JetBrains Mono',monospace", color: '#8a949e' }}>{r.nummer} · {wanneer(r.tijd)} · {r.personen ?? 0} pers.</div>
                    <div style={{ fontSize: 12, color: '#8a949e' }}>{[r.sub, r.reden].filter(Boolean).join(' · ') || 'Nog niet ingedeeld'}{r.status === 'Afgesloten' ? ' · afgesloten' : ''}</div>
                  </button>
                );
              })}
          </div>
        </aside>
        <main style={{ minHeight: 0, overflowY: 'auto' }}>
          {gekozen && pid && ont
            ? <Detail key={gekozen} id={gekozen} project={pid} ont={ont} ververs={ververs} opGewijzigd={laad} />
            : <div style={{ height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#8a949e', gap: 8 }}>{ms('folder_open', 22)}<span style={{ fontSize: 14 }}>Kies een incident.</span></div>}
        </main>
      </div>
    </div>
  );
}

function Detail({ id, project, ont, ververs, opGewijzigd }: { id: string; project: string; ont: Ontologie; ververs: number; opGewijzigd: () => void }) {
  const [d, setD] = useState<Incident | null>(null);
  const [fout, setFout] = useState<string | null>(null);
  const [bezig, setBezig] = useState(false);

  useEffect(() => {
    inc.detail(id).then(x => { setD(x); setFout(null); }).catch((e: ApiFout) => setFout(e.message));
  }, [id, ververs]);

  async function doe(f: () => Promise<Incident>) {
    setBezig(true);
    try { setD(await f()); setFout(null); opGewijzigd(); return true; }
    catch (e) { setFout((e as ApiFout).message); return false; }
    finally { setBezig(false); }
  }

  if (!d) return fout
    ? <div role="alert" style={{ padding: '16px 18px', color: '#ff5f57', fontSize: 14 }}>{fout}</div>
    : <div style={{ padding: '16px 18px', color: '#8a949e', fontSize: 14 }}>Incident laden…</div>;

  const dicht = d.status === 'Afgesloten' || !!d.geanonimiseerd;
  const hoofd = ont.hoofd.find(h => h.naam === d.hoofd);
  const sub = hoofd?.sub.find(s => s.naam === d.sub);
  const reden = sub?.redenen.find(r => r[0] === d.reden);
  const kleur = d.medisch ? BLAUW : GOUD;

  return (
    <div style={{ padding: '16px 18px 40px', display: 'flex', flexDirection: 'column', gap: 20, maxWidth: 980 }}>
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10 }}>
        <span aria-hidden="true" style={{ width: 38, height: 38, flex: 'none', display: 'flex', alignItems: 'center', justifyContent: 'center', background: kleur, color: '#0a0c0e' }}>{ms(d.medisch ? 'medical_services' : 'folder_open', 22)}</span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <input aria-label="Titel" key={d.titel} defaultValue={d.titel} disabled={dicht}
            onBlur={e => { const t = e.target.value.trim(); if (t && t !== d.titel) doe(() => inc.wijzig(d.id, { titel: t })); }}
            style={{ ...invoer, width: '100%', border: '1px solid transparent', background: 'transparent', padding: '0 2px', font: "700 22px 'Barlow Condensed',sans-serif", letterSpacing: '.03em', textTransform: 'uppercase' }} />
          <div style={{ font: "500 12px 'JetBrains Mono',monospace", color: '#8a949e' }}>{d.nummer} · {wanneer(d.tijd)}{d.medisch ? ' · medisch' : ''}</div>
        </div>
        <span style={{ font: "700 11px 'Barlow Condensed',sans-serif", letterSpacing: '.1em', textTransform: 'uppercase', padding: '3px 7px', border: `1px solid ${d.status === 'Lopend' ? GOUD : '#4fd18b'}`, color: d.status === 'Lopend' ? GOUD : '#4fd18b' }}>{d.status}</span>
        <Link to={`/sak/incidenten/rapport?id=${d.id}`} target="_blank" style={{ ...knop(), display: 'flex', alignItems: 'center', gap: 5, textDecoration: 'none' }}>{ms('picture_as_pdf', 16)}Rapport</Link>
      </div>
      {d.geanonimiseerd && <div style={{ padding: '8px 10px', border: '1px solid #5b646d', fontSize: 13, color: '#c3cad1' }}>Geanonimiseerd op {wanneer(d.geanonimiseerd)}: namen, verhalen en foto's zijn eraf. Indeling, rollen en afloop blijven voor de statistiek.</div>}
      {fout && <div role="alert" style={{ color: '#ff5f57', fontSize: 13 }}>{fout}</div>}

      <Sectie titel="Indeling">
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,minmax(0,1fr))', gap: 6 }}>
          <select aria-label="Hoofdcategorie" value={d.hoofd} disabled={dicht} onChange={e => doe(() => inc.wijzig(d.id, { hoofd: e.target.value, sub: '', reden: '' }))} style={invoer}>
            <option value="">Hoofdcategorie…</option>
            {ont.hoofd.map(h => <option key={h.naam} value={h.naam}>{h.naam}{h.voorlopig ? ' (voorlopig)' : ''}</option>)}
          </select>
          <select aria-label="Subcategorie" value={d.sub} disabled={dicht || !hoofd} onChange={e => doe(() => inc.wijzig(d.id, { sub: e.target.value, reden: '' }))} style={invoer}>
            <option value="">Subcategorie…</option>
            {hoofd?.sub.map(s => <option key={s.naam} value={s.naam}>{s.naam}{s.groep ? ` (${s.groep})` : ''}</option>)}
          </select>
          <select aria-label="Reden" value={d.reden} disabled={dicht || !sub} onChange={e => doe(() => inc.wijzig(d.id, { reden: e.target.value }))} style={invoer}>
            <option value="">Reden…</option>
            {sub?.redenen.map(r => <option key={r[0]} value={r[0]}>{r[0]}</option>)}
          </select>
        </div>
        {(reden?.[1] || sub?.uitleg) && <div style={{ ...label, marginTop: 6 }}>{reden?.[1] || sub?.uitleg}</div>}
      </Sectie>

      <Sectie titel="Toedracht">
        <textarea aria-label="Toedracht" key={d.toedracht} defaultValue={d.toedracht} disabled={dicht} rows={3} placeholder="Wat is er gebeurd? Wie, wat, waar, in welke volgorde."
          onBlur={e => { if (e.target.value.trim() !== d.toedracht) doe(() => inc.wijzig(d.id, { toedracht: e.target.value })); }}
          style={{ ...invoer, width: '100%', fontSize: 14, lineHeight: 1.45, resize: 'vertical' }} />
      </Sectie>

      <Meldingen d={d} project={project} bezig={bezig} doe={doe} dicht={dicht} />
      <Betrokkenen d={d} bezig={bezig} doe={doe} dicht={dicht} setFout={setFout} />
      <Verhalen d={d} bezig={bezig} doe={doe} dicht={dicht} />
      <Uitvragen project={project} uitvragen={d.uitvragen} fotoPad={(_, f) => `/api/sak/incidenten/${d.id}/fotos/${f}`}
        vragen={async (aan, vraag) => { await inc.uitvraag({ incident: d.id, aan, vraag }); setD(await inc.detail(d.id)); opGewijzigd(); }} />
      <RapportVelden d={d} bezig={bezig} doe={doe} dicht={!!d.geanonimiseerd} />
      <Fotos d={d} bezig={bezig} doe={doe} dicht={dicht} />
      <Logboek d={d} />

      {!d.geanonimiseerd && (
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
          {d.status === 'Lopend'
            ? <button disabled={bezig} onClick={() => doe(() => inc.wijzig(d.id, { status: 'Afgesloten' }))} style={{ ...knop(true, '#4fd18b'), padding: '8px 12px' }}>Incident afsluiten</button>
            : <button disabled={bezig} onClick={() => doe(() => inc.wijzig(d.id, { status: 'Lopend' }))} style={knop()}>Heropenen</button>}
        </div>
      )}
    </div>
  );
}

type Doe = (f: () => Promise<Incident>) => Promise<boolean>;

function Meldingen({ d, project, bezig, doe, dicht }: { d: Incident; project: string; bezig: boolean; doe: Doe; dicht: boolean }) {
  const [kies, setKies] = useState<Melding[] | null>(null);
  return (
    <Sectie titel="Meldingen" rechts={!dicht && (
      <button onClick={() => kies ? setKies(null) : api.meldingen({ project }).then(setKies)} style={{ ...knop(), fontSize: 12 }}>Melding koppelen</button>
    )}>
      {d.meldingen.length === 0 && <div style={label}>Geen melding gekoppeld: dit incident is los aangemaakt.</div>}
      {d.meldingen.map(m => (
        <Link key={m.id} to={`/sak/meldkamer?project=${project}&m=${m.id}&filter=alle`}
          style={{ display: 'grid', gridTemplateColumns: '64px 70px minmax(0,1fr) auto', gap: 8, padding: '6px 0', borderBottom: '1px solid #161b20', color: '#e6e9ec', textDecoration: 'none', fontSize: 13 }}>
          <span style={{ font: "500 12px 'JetBrains Mono',monospace", color: GOUD }}>{m.nummer}</span>
          <span style={{ font: "500 11px 'JetBrains Mono',monospace", color: '#8a949e' }}>{wanneer(m.tijd)}</span>
          <span>{m.type}{m.locatie ? ` · ${m.locatie}` : ''}</span>
          <span style={{ color: '#8a949e' }}>{m.status}</span>
        </Link>
      ))}
      {kies && (
        <select aria-label="Melding om te koppelen" defaultValue="" disabled={bezig}
          onChange={e => e.target.value && doe(() => inc.koppel(d.id, e.target.value)).then(() => setKies(null))} style={{ ...invoer, marginTop: 6, width: '100%' }}>
          <option value="">Kies een melding uit dit evenement…</option>
          {kies.filter(m => !d.meldingen.some(x => x.id === m.id)).map(m => <option key={m.id} value={m.id}>{m.nummer} · {m.type} · {m.locatie}</option>)}
        </select>
      )}
    </Sectie>
  );
}

function RolKnoppen({ rollen, wissel, uit }: { rollen: Rol[]; wissel: (r: Rol) => void; uit?: boolean }) {
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 3 }}>
      {ROLLEN.map(r => {
        const aan = rollen.includes(r);
        const c = r === 'zorgvrager' ? BLAUW : r === 'dader' ? '#ff5f57' : GOUD;
        return (
          <button key={r} aria-pressed={aan} disabled={uit} onClick={() => wissel(r)}
            style={{ border: `1px solid ${aan ? c : '#2c343c'}`, background: aan ? `${c}22` : 'transparent', color: aan ? c : '#8a949e', padding: '3px 7px', cursor: uit ? 'default' : 'pointer', fontSize: 12 }}>
            {ROLNAAM[r]}
          </button>
        );
      })}
    </div>
  );
}

function Betrokkenen({ d, bezig, doe, dicht, setFout }: { d: Incident; bezig: boolean; doe: Doe; dicht: boolean; setFout: (s: string | null) => void }) {
  const [q, setQ] = useState('');
  const [treffers, setTreffers] = useState<Persoon[]>([]);
  const [rollen, setRollen] = useState<Rol[]>(['betrokkene']);
  const [open, setOpen] = useState<string | null>(null);

  useEffect(() => {
    const t = setTimeout(() => { if (q.trim().length >= 2) inc.personen(q).then(setTreffers).catch(() => setTreffers([])); else setTreffers([]); }, 250);
    return () => clearTimeout(t);
  }, [q]);

  function nieuw() {
    const [voornaam, ...rest] = q.trim().split(/\s+/);
    doe(() => inc.persoonErbij(d.id, { nieuw: { voornaam: voornaam ?? '', achternaam: rest.join(' ') }, rollen })).then(ok => { if (ok) { setQ(''); setRollen(['betrokkene']); } });
  }

  return (
    <Sectie titel="Betrokkenen" rechts={<span style={{ font: "500 11px 'JetBrains Mono',monospace", color: '#8a949e' }}>{d.personen.length}</span>}>
      {d.personen.length === 0 && <div style={label}>Nog niemand toegevoegd. Een onbekende persoon voeg je toe zonder naam, met een signalement.</div>}
      {d.personen.map(p => (
        <div key={p.id} data-persoon={p.naam} style={{ border: `1px solid ${p.rollen.includes('zorgvrager') ? BLAUW : '#232a31'}`, padding: '8px 10px', marginBottom: 6 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            {p.foto
              ? <a href={`/api/sak/personen/${p.id}/foto/${p.foto}`} target="_blank" rel="noreferrer"><img src={`/api/sak/personen/${p.id}/foto/${p.foto}`} alt={`Foto van ${p.naam}`} style={{ width: 40, height: 40, objectFit: 'cover', border: '1px solid #2c343c', display: 'block' }} /></a>
              : <span style={{ width: 40, height: 40, display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#141a20', color: '#5b646d' }}>{ms('person', 22)}</span>}
            <button onClick={() => setOpen(open === p.id ? null : p.id)} aria-expanded={open === p.id}
              style={{ border: 0, background: 'transparent', color: '#e6e9ec', padding: 0, cursor: 'pointer', fontSize: 15, fontWeight: 600, textAlign: 'left' }}>{p.naam}</button>
            <span style={label}>{[p.vereniging, p.lidnummer && `lid ${p.lidnummer}`].filter(Boolean).join(' · ')}</span>
            {p.dossier && <span title="Betrokken bij meer incidenten" style={{ font: "700 10px 'Barlow Condensed',sans-serif", letterSpacing: '.1em', textTransform: 'uppercase', color: '#0a0c0e', background: GOUD, padding: '2px 6px' }}>Dossier · {p.incidenten} incidenten</span>}
            {(p.sancties ?? []).some(x => x.toestand === 'Actief') && <span style={{ font: "700 10px 'Barlow Condensed',sans-serif", letterSpacing: '.1em', textTransform: 'uppercase', color: '#0a0c0e', background: '#ff5f57', padding: '2px 6px' }}>Niet binnen</span>}
            {p.gemarkeerd && <span title={p.gemarkeerd.reden} style={{ font: "700 10px 'Barlow Condensed',sans-serif", letterSpacing: '.1em', textTransform: 'uppercase', color: '#c792ea', border: '1px solid #c792ea', padding: '1px 6px' }}>Gemarkeerd</span>}
          </div>
          <div style={{ marginTop: 6 }}>
            <RolKnoppen rollen={p.rollen} uit={dicht || bezig} wissel={r => {
              const nieuw = p.rollen.includes(r) ? p.rollen.filter(x => x !== r) : [...p.rollen, r];
              if (nieuw.length === 0) { setFout('Een persoon heeft minstens één rol. Ontkoppel hem als hij er niet bij hoort.'); return; }
              doe(() => inc.rollen(d.id, p.id, nieuw));
            }} />
          </div>
          {p.signalement && open !== p.id && <div style={{ ...label, marginTop: 4 }}>Signalement: {p.signalement}</div>}
          {open === p.id && <PersoonOpen d={d} p={p} bezig={bezig} doe={doe} dicht={dicht} setFout={setFout} />}
        </div>
      ))}
      {!dicht && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 6 }}>
          <input aria-label="Persoon toevoegen" value={q} onChange={e => setQ(e.target.value)} placeholder="+ Persoon toevoegen: zoek op naam, vereniging of lidnummer" style={{ ...invoer, width: '100%' }} />
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <span style={label}>Rol:</span>
            <RolKnoppen rollen={rollen} wissel={r => setRollen(rollen.includes(r) ? rollen.filter(x => x !== r) : [...rollen, r])} />
          </div>
          {treffers.map(t => (
            <button key={t.id} disabled={bezig || rollen.length === 0} onClick={() => doe(() => inc.persoonErbij(d.id, { persoon: t.id, rollen })).then(() => setQ(''))}
              style={{ display: 'flex', gap: 8, alignItems: 'center', border: '1px solid #232a31', background: '#0d1013', color: '#e6e9ec', padding: '6px 8px', cursor: 'pointer', textAlign: 'left', fontSize: 13 }}>
              {ms('person_add', 16)}<span style={{ flex: 1 }}>{t.naam} <span style={{ color: '#8a949e' }}>{[t.vereniging, t.lidnummer, t.geboortedatum].filter(Boolean).join(' · ')}</span></span>
              {(t.incidenten ?? 0) > 0 && <span style={{ color: GOUD, fontSize: 12 }}>eerder: {t.incidenten}</span>}
            </button>
          ))}
          <div style={{ display: 'flex', gap: 6 }}>
            <button disabled={bezig || rollen.length === 0} onClick={nieuw} style={knop(true)}>
              {q.trim() ? `“${q.trim()}” toevoegen` : 'Onbekende persoon toevoegen'}
            </button>
          </div>
        </div>
      )}
    </Sectie>
  );
}

function PersoonOpen({ d, p, bezig, doe, dicht, setFout }: { d: Incident; p: Incident['personen'][number]; bezig: boolean; doe: Doe; dicht: boolean; setFout: (s: string | null) => void }) {
  const [dossier, setDossier] = useState<Awaited<ReturnType<typeof inc.dossier>> | null>(null);
  const [reden, setReden] = useState('');
  useEffect(() => { inc.dossier(p.id).then(setDossier).catch(() => {}); }, [p.id, p.gemarkeerd]);
  const veld = (k: 'voornaam' | 'achternaam' | 'vereniging' | 'lidnummer' | 'geboortedatum', naam: string, type = 'text') => (
    <label style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
      <span style={label}>{naam}</span>
      <input type={type} key={String(p[k] ?? '')} defaultValue={String(p[k] ?? '')} disabled={dicht || !!p.geanonimiseerd}
        onBlur={e => { const v = e.target.value.trim(); if (v !== String(p[k] ?? '')) inc.persoonWijzig(p.id, { [k]: v || (k === 'geboortedatum' ? null : '') }).then(() => doe(() => inc.detail(d.id))).catch((x: ApiFout) => setFout(x.message)); }}
        style={invoer} />
    </label>
  );
  return (
    <div style={{ marginTop: 8, display: 'flex', flexDirection: 'column', gap: 8, borderTop: '1px solid #232a31', paddingTop: 8 }}>
      <div style={label}>Niets is verplicht: vul in wat je weet.</div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(150px,1fr))', gap: 6 }}>
        {veld('voornaam', 'Voornaam')}{veld('achternaam', 'Achternaam')}{veld('geboortedatum', 'Geboortedatum', 'date')}
        {veld('vereniging', 'Vereniging of club')}{veld('lidnummer', 'Lidnummer')}
      </div>
      <label style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
        <span style={label}>Signalement</span>
        <textarea key={p.signalement} defaultValue={p.signalement} rows={2} disabled={dicht}
          onBlur={e => { if (e.target.value.trim() !== p.signalement) inc.persoonWijzig(p.id, { signalement: e.target.value }).then(() => doe(() => inc.detail(d.id))).catch((x: ApiFout) => setFout(x.message)); }}
          placeholder="Geslacht, leeftijd, lengte, kleding, kenmerken" style={{ ...invoer, resize: 'vertical' }} />
      </label>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <label style={{ ...knop(), display: 'flex', alignItems: 'center', gap: 5 }}>
          {ms('add_a_photo', 16)}{p.foto ? 'Foto vervangen' : 'Foto van persoon'}
          <input type="file" accept="image/*" capture="environment" hidden disabled={dicht}
            onChange={async e => { const [f] = await fotos(e.target.files); if (f) inc.persoonFoto(p.id, f, d.id).then(() => doe(() => inc.detail(d.id))).catch((x: ApiFout) => setFout(x.message)); }} />
        </label>
        {p.fotoMeta && <span style={{ ...label, fontFamily: "'JetBrains Mono',monospace" }}>Gemaakt door {p.fotoMeta.door}, {wanneer(p.fotoMeta.tijd)}{p.fotoMeta.project ? `, ${p.fotoMeta.project}` : ''} · sha256 {p.fotoMeta.sha256.slice(0, 12)}…</span>}
        <span style={{ flex: 1 }} />
        {!dicht && <button disabled={bezig} onClick={() => doe(() => inc.ontkoppel(d.id, p.id))} style={knop()}>Ontkoppelen</button>}
      </div>
      {!p.geanonimiseerd && <Sancties persoon={p.id} incident={d.id} lijst={p.sancties ?? []} opNieuw={() => doe(() => inc.detail(d.id))} />}
      <div style={{ border: '1px solid #232a31', padding: '8px 10px' }}>
        <div style={{ ...sectiekop, marginBottom: 4 }}><span style={sectietitel}>{dossier?.dossier ? 'Dossier' : 'Historie'}</span>
          {dossier && <span style={label}>{dossier.incidenten} incident{dossier.incidenten === 1 ? '' : 'en'}</span>}</div>
        {dossier?.incidentenLijst.filter(i => i.id !== d.id).map(i => (
          <Link key={i.id} to={`/sak/incidenten?project=${i.projectId}&id=${i.id}`} style={{ display: 'grid', gridTemplateColumns: '120px minmax(0,1fr) auto', gap: 8, padding: '4px 0', color: '#e6e9ec', textDecoration: 'none', fontSize: 13 }}>
            <span style={{ font: "500 11px 'JetBrains Mono',monospace", color: GOUD }}>{i.nummer}</span>
            <span>{i.titel} <span style={{ color: '#8a949e' }}>· {i.rollen.map(r => ROLNAAM[r]).join(', ')}</span></span>
            <span style={label}>{wanneer(i.tijd)}</span>
          </Link>
        ))}
        {dossier && dossier.incidenten <= 1 && <div style={label}>Geen eerdere incidenten. Bij een tweede incident wordt dit een dossier.</div>}
        {dossier?.gemarkeerd ? (
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 6, fontSize: 13 }}>
            <span style={{ color: '#c792ea', flex: 1 }}>Gemarkeerd door {dossier.gemarkeerd.door}: {dossier.gemarkeerd.reden}. Blijft na de bewaartermijn bewaard.</span>
            <button disabled={bezig} onClick={() => inc.markeren(p.id, false, '').then(setDossier).catch((x: ApiFout) => setFout(x.message))} style={knop()}>Markering eraf</button>
          </div>
        ) : dossier && !p.geanonimiseerd && (
          <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
            <input aria-label="Reden markering" value={reden} onChange={e => setReden(e.target.value)} placeholder="Waarom moet dit dossier bewaard blijven?" style={{ ...invoer, flex: 1 }} />
            <button disabled={bezig || !reden.trim()} onClick={() => inc.markeren(p.id, true, reden).then(x => { setDossier(x); setReden(''); doe(() => inc.detail(d.id)); }).catch((x: ApiFout) => setFout(x.message))} style={knop()}>Dossier markeren</button>
          </div>
        )}
      </div>
    </div>
  );
}

function Verhalen({ d, bezig, doe, dicht }: { d: Incident; bezig: boolean; doe: Doe; dicht: boolean }) {
  const keuzes = [{ k: '', naam: 'Over het incident' }, ...d.personen.flatMap(p => p.rollen.map(r => ({ k: `${p.id}|${r}`, naam: `${p.naam} · ${ROLNAAM[r]}` })))];
  const [wie, setWie] = useState('');
  const [tekst, setTekst] = useState('');
  const [beelden, setBeelden] = useState<string[]>([]);
  const [aanvulling, setAanvulling] = useState<Verhaal | null>(null);
  const groepen = new Map<string, Verhaal[]>();
  for (const v of d.verhalen) {
    const k = v.persoonId ? `${v.persoonId}|${v.rol}` : '';
    groepen.set(k, [...(groepen.get(k) ?? []), v]);
  }
  const naamVan = (k: string) => keuzes.find(x => x.k === k)?.naam ?? 'Ontkoppelde persoon';
  async function opslaan() {
    const [persoon, rol] = (aanvulling ? (aanvulling.persoonId ? `${aanvulling.persoonId}|${aanvulling.rol}` : '') : wie).split('|');
    const ok = await doe(() => inc.verhaal(d.id, { id: uuid7(), persoon: persoon || null, rol: (rol as Rol) || null, tekst: tekst.trim(), fotos: beelden, aanvullingOp: aanvulling?.id ?? null }));
    if (ok) { setTekst(''); setBeelden([]); setAanvulling(null); }
  }
  return (
    <Sectie titel="Verhalen">
      {groepen.size === 0 && <div style={label}>Nog geen verhalen. Per persoon en rol schrijf je op wat die zag, zei of overkwam.</div>}
      {[...groepen.entries()].map(([k, vs]) => (
        <div key={k} style={{ marginBottom: 10 }}>
          <div style={{ fontSize: 13, fontWeight: 600, color: k.endsWith('|zorgvrager') ? BLAUW : '#e6e9ec' }}>{naamVan(k)}</div>
          {vs.map(v => (
            <div key={v.id} data-verhaal={v.id} style={{ padding: '6px 0 6px 10px', borderLeft: `2px solid ${v.aanvullingOp ? '#5b646d' : '#2c343c'}`, marginLeft: v.aanvullingOp ? 14 : 0, fontSize: 14 }}>
              <div style={{ whiteSpace: 'pre-wrap' }}>{v.aanvullingOp && <span style={{ color: '#8a949e' }}>Aanvulling: </span>}{v.tekst}</div>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', ...label }}>
                <span>{v.door}, {wanneer(v.tijd)}</span>
                {!dicht && !v.geanonimiseerd && <button onClick={() => { setAanvulling(v); setTekst(''); }} style={{ ...knop(), fontSize: 11, padding: '1px 6px' }}>Aanvullen</button>}
              </div>
              {v.fotoIds.length > 0 && (
                <div style={{ display: 'flex', gap: 6, marginTop: 4 }}>
                  {v.fotoIds.map(f => <a key={f} href={`/api/sak/incidenten/${d.id}/fotos/${f}`} target="_blank" rel="noreferrer"><img src={`/api/sak/incidenten/${d.id}/fotos/${f}`} alt="Foto bij verhaal" style={{ width: 64, height: 64, objectFit: 'cover', border: '1px solid #2c343c', display: 'block' }} /></a>)}
                </div>
              )}
            </div>
          ))}
        </div>
      ))}
      {!dicht && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: 10, border: '1px solid #232a31' }}>
          {aanvulling ? (
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 13 }}>
              <span style={{ flex: 1 }}>Aanvulling op het verhaal van {aanvulling.door}, {wanneer(aanvulling.tijd)}. Het origineel blijft staan.</span>
              <button onClick={() => setAanvulling(null)} style={knop()}>Annuleren</button>
            </div>
          ) : (
            <select aria-label="Verhaal over" value={wie} onChange={e => setWie(e.target.value)} style={invoer}>
              {keuzes.map(x => <option key={x.k} value={x.k}>{x.naam}</option>)}
            </select>
          )}
          <textarea aria-label="Verhaal" value={tekst} onChange={e => setTekst(e.target.value)} rows={3} placeholder="Wat zag of zei deze persoon? Wat is hem overkomen?" style={{ ...invoer, resize: 'vertical', fontSize: 14 }} />
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <label style={{ ...knop(), display: 'flex', alignItems: 'center', gap: 5 }}>
              {ms('add_a_photo', 16)}Foto{beelden.length ? ` (${beelden.length})` : ''}
              <input type="file" accept="image/*" multiple hidden onChange={async e => setBeelden([...beelden, ...(await fotos(e.target.files))].slice(0, 6))} />
            </label>
            <span style={{ flex: 1, ...label }}>Een verhaal pas je achteraf niet aan; een correctie is een aanvulling.</span>
            <button disabled={bezig || !tekst.trim()} onClick={opslaan} style={knop(true)}>Opslaan</button>
          </div>
        </div>
      )}
    </Sectie>
  );
}

function JaNee({ waarde, zet, uit }: { waarde: boolean | undefined; zet: (v: boolean) => void; uit: boolean }) {
  return (
    <span style={{ display: 'inline-flex', gap: 2 }}>
      {([['Ja', true], ['Nee', false]] as const).map(([n, v]) => (
        <button key={n} aria-pressed={waarde === v} disabled={uit} onClick={() => zet(v)}
          style={{ border: `1px solid ${waarde === v ? GOUD : '#2c343c'}`, background: waarde === v ? 'rgba(242,179,61,.15)' : 'transparent', color: waarde === v ? GOUD : '#8a949e', padding: '3px 10px', cursor: 'pointer', fontSize: 12 }}>{n}</button>
      ))}
    </span>
  );
}

function RapportVelden({ d, bezig, doe, dicht }: { d: Incident; bezig: boolean; doe: Doe; dicht: boolean }) {
  const r = d.rapport;
  const zet = (v: Rapport) => doe(() => inc.wijzig(d.id, { rapport: v }));
  const tekst = (k: keyof Rapport, naam: string, plaats: string, rijen = 2) => (
    <label style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
      <span style={label}>{naam}</span>
      <textarea key={String(r[k] ?? '')} defaultValue={String(r[k] ?? '')} rows={rijen} placeholder={plaats} disabled={dicht}
        onBlur={e => { if (e.target.value.trim() !== String(r[k] ?? '')) zet({ [k]: e.target.value }); }} style={{ ...invoer, resize: 'vertical' }} />
    </label>
  );
  const kort = (k: keyof Rapport, plaats: string) => (
    <input aria-label={plaats} key={String(r[k] ?? '')} defaultValue={String(r[k] ?? '')} placeholder={plaats} disabled={dicht}
      onBlur={e => { if (e.target.value.trim() !== String(r[k] ?? '')) zet({ [k]: e.target.value }); }} style={{ ...invoer, flex: 1 }} />
  );
  const rij = (naam: string, k: keyof Rapport, extra?: ReactNode) => (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
      <span style={{ ...label, minWidth: 200 }}>{naam}</span>
      <JaNee waarde={r[k] as boolean | undefined} uit={dicht || bezig} zet={v => zet({ [k]: v })} />
      {r[k] === true && extra}
    </div>
  );
  return (
    <Sectie titel="Incidentrapport" rechts={
      <span style={{ font: "700 10px 'Barlow Condensed',sans-serif", letterSpacing: '.1em', textTransform: 'uppercase', color: d.rapportNodig.length ? GOUD : '#4fd18b' }}>
        {d.rapportNodig.length ? 'Nog in te vullen' : 'Compleet'}
      </span>}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <span style={label}>Opgesteld door</span>
          {kort('opsteller', 'Naam van de opsteller')}
        </label>
        {tekst('aanleiding', 'Aanleiding', 'Wat was de directe aanleiding?')}
        {tekst('maatregelen', 'Genomen maatregelen', 'Wat heeft de beveiliging gedaan? Scheiden, verwijderen, vasthouden, EHBO…', 3)}
        {tekst('afloop', 'Afloop', 'Hoe is het geëindigd? Wie is vertrokken, overgedragen of aangehouden?')}
        {rij('Politie ingeschakeld', 'politie', <>{kort('politieReg', 'Registratienummer politie')}{kort('politieEenheid', 'Eenheid / naam agent')}</>)}
        {rij('Ambulance ter plaatse', 'ambulance', <>
          <span style={label}>Vervoerd</span><JaNee waarde={r.vervoerd} uit={dicht || bezig} zet={v => zet({ vervoerd: v })} />
          {r.vervoerd && kort('ziekenhuis', 'Naar welk ziekenhuis')}
        </>)}
        {rij('Camerabeelden veiliggesteld', 'camerabeelden')}
        {rij('Geweld toegepast door beveiliging', 'geweld')}
        {r.geweld && tekst('geweldToelichting', 'Verantwoording', 'Welk geweld, door wie, en waarom was het noodzakelijk?')}
        {tekst('nazorg', 'Nazorg / opvolging', 'Bijv. gesprek met bestuur, aangifte, contact ouders, schadeafhandeling')}
        {tekst('overig', 'Overige opmerkingen', '')}
        {d.rapportNodig.length > 0 && (
          <div style={{ padding: '8px 10px', border: `1px solid ${GOUD}`, background: 'rgba(242,179,61,.06)', fontSize: 13 }}>
            <div style={{ color: GOUD, fontWeight: 600 }}>Nodig om af te sluiten</div>
            {d.rapportNodig.map(n => <div key={n} style={{ color: '#c3cad1' }}>○ {n}</div>)}
          </div>
        )}
      </div>
    </Sectie>
  );
}

function Fotos({ d, bezig, doe, dicht }: { d: Incident; bezig: boolean; doe: Doe; dicht: boolean }) {
  return (
    <Sectie titel="Foto's" rechts={!dicht && (
      <label style={{ ...knop(), display: 'flex', alignItems: 'center', gap: 5, fontSize: 12 }}>
        {ms('add_a_photo', 15)}Foto
        <input type="file" accept="image/*" multiple hidden disabled={bezig} onChange={async e => { const f = await fotos(e.target.files); if (f.length) doe(() => inc.fotos(d.id, f)); }} />
      </label>
    )}>
      {d.fotoIds.length === 0 ? <div style={label}>Geen foto's bij het incident zelf. Foto's bij een verhaal staan bij dat verhaal.</div> : (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
          {d.fotoIds.map(f => <a key={f} href={`/api/sak/incidenten/${d.id}/fotos/${f}`} target="_blank" rel="noreferrer"><img src={`/api/sak/incidenten/${d.id}/fotos/${f}`} alt="Foto bij het incident" style={{ width: 88, height: 88, objectFit: 'cover', border: '1px solid #2c343c', display: 'block' }} /></a>)}
        </div>
      )}
    </Sectie>
  );
}

function Logboek({ d }: { d: Incident }) {
  const inzage = d.log.filter(l => l.actie === 'ingezien');
  const rest = d.log.filter(l => l.actie !== 'ingezien');
  const naam = (pid: unknown) => d.personen.find(p => p.id === pid)?.naam ?? 'persoon';
  const sub = (l: Incident['log'][number]) => {
    const x = l.details;
    if (l.actie === 'persoon.toegevoegd' || l.actie === 'persoon.rollen') return `${naam(x.persoon)}: ${(x.rollen as Rol[] ?? []).map(r => ROLNAAM[r]).join(', ')}`;
    if (l.actie === 'verhaal') return `${x.persoon ? naam(x.persoon) + ' · ' + ROLNAAM[x.rol as Rol] : 'over het incident'}${x.aanvulling ? ' (aanvulling)' : ''}`;
    if (l.actie === 'gewijzigd') return Object.entries((x.velden as Record<string, string>) ?? {}).map(([k, v]) => `${k}: ${v || '—'}`).join(' · ') + (x.toedracht ? ' · toedracht' : '');
    if (l.actie === 'rapport') return (x.velden as string[] ?? []).join(', ');
    if (l.actie === 'uitvraag') return `aan ${d.uitvragen.find(u => u.id === x.uitvraag)?.aan ?? ''}`;
    return '';
  };
  return (
    <Sectie titel="Logboek">
      {rest.map((l, i) => (
        <div key={i} style={{ display: 'grid', gridTemplateColumns: '110px minmax(0,1fr)', gap: 8, padding: '4px 0', borderBottom: '1px solid #161b20', fontSize: 13 }}>
          <span style={{ font: "500 11px 'JetBrains Mono',monospace", color: '#8a949e' }}>{wanneer(l.tijd)}</span>
          <span>{LOGTEKST[l.actie] ?? l.actie}{l.door ? ` · ${l.door}` : ''}{sub(l) && <span style={{ color: '#8a949e' }}> · {sub(l)}</span>}</span>
        </div>
      ))}
      <div style={{ ...label, marginTop: 8 }}>
        Ingezien: {inzage.length === 0 ? 'nog door niemand' : inzage.map(l => `${l.door} (${String(l.details.via)}, ${wanneer(l.tijd)})`).join(' · ')}
      </div>
    </Sectie>
  );
}
