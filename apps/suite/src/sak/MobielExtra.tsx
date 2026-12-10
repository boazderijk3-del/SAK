// SAK Mobiel: verslag gevraagd, incidenten (teamleider en EHBO), de deur en
// gevonden voorwerpen (Boaz, 08-12-2026). Geen ontwerp in het pakket: opgebouwd
// uit de onderdelen van specs/SAK Mobiel.md (kaarten, knopmaten, kopjes).
//
// AVG: de deur ziet alleen naam, vereniging, lidnummer, foto en tot wanneer.
// Geen reden, geen incident: dat hoeft het deurteam niet te weten.
import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { ApiFout, tijd } from './api';
import { fotoNaarData, mobielInc, ROLNAAM, ROLLEN, type DeurPersoon, type Incident, type IncidentRij, type Rol, type Uitvraag } from './incident-api';
import type { Teamlid } from './mobiel-api';
import { uuid7 } from './uuid7';
import type { Uitkomst } from './wachtrij';

export type Verstuur = <T>(pad: string, body: unknown, label: string) => Promise<Uitkomst<T>>;

const ms = (n: string, s: number, st: CSSProperties = {}) =>
  <span aria-hidden="true" style={{ fontFamily: "'Material Symbols Sharp'", fontSize: s, lineHeight: 1, fontFeatureSettings: "'liga'", ...st }}>{n}</span>;
const kop: CSSProperties = { font: "700 13px 'Barlow Condensed',sans-serif", letterSpacing: '.14em', textTransform: 'uppercase', color: '#8a949e' };
const veld: CSSProperties = { width: '100%', minWidth: 0, minHeight: 48, background: '#0a0c0e', border: '1px solid #2c343c', color: '#e6e9ec', padding: 10, fontSize: 16, fontFamily: 'inherit' };
const hoofdknop = (aan: boolean, kleur = '#f2b33d'): CSSProperties => ({ flex: 1, minHeight: 52, border: 0, background: aan ? kleur : '#5b646d', color: '#0a0c0e', cursor: 'pointer', font: "700 14px 'Barlow Condensed',sans-serif", letterSpacing: '.06em', textTransform: 'uppercase' });
const losknop: CSSProperties = { minHeight: 48, padding: '0 14px', border: '1px solid #2c343c', background: 'transparent', color: '#e6e9ec', cursor: 'pointer', fontSize: 14 };
const GOUD = '#f2b33d', MEDISCH = '#5cc8ff', ROOD = '#ff5f57';
const leeg: CSSProperties = { padding: 18, border: '1px dashed #2c343c', color: '#8a949e', fontSize: 15, textAlign: 'center' };
const datum = (d: string) => new Date(d + 'T12:00:00').toLocaleDateString('nl-NL', { weekday: 'short', day: 'numeric', month: 'short' });

/** Foto's van het toestel: camera of galerij, verkleind. */
export function FotoKnop({ fotos, setFotos, setFout, max = 6, tekst = "Foto's" }: {
  fotos: string[]; setFotos: (f: string[]) => void; setFout: (f: string | null) => void; max?: number; tekst?: string;
}) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
      <input ref={ref} hidden type="file" accept="image/*" capture="environment" multiple aria-label="Foto kiezen"
        onChange={async e => {
          const lijst = Array.from(e.target.files ?? []).slice(0, max - fotos.length);
          e.target.value = '';
          try { setFotos([...fotos, ...(await Promise.all(lijst.map(f => fotoNaarData(f, 1600, { origineel: true }))))]); setFout(null); }
          catch (x) { setFout((x as Error).message); }
        }} />
      <button type="button" disabled={fotos.length >= max} onClick={() => ref.current?.click()}
        style={{ ...losknop, display: 'flex', alignItems: 'center', gap: 6 }}>{ms('add_a_photo', 20)}{tekst}</button>
      {fotos.map((f, i) => (
        <span key={i} style={{ position: 'relative' }}>
          <img src={f} alt={`Foto ${i + 1}`} style={{ width: 56, height: 56, objectFit: 'cover', border: '1px solid #2c343c', display: 'block' }} />
          <button type="button" aria-label={`Foto ${i + 1} weghalen`} onClick={() => setFotos(fotos.filter((_, j) => j !== i))}
            style={{ position: 'absolute', top: -6, right: -6, width: 22, height: 22, borderRadius: 11, border: 0, background: '#0a0c0e', color: '#e6e9ec', cursor: 'pointer', padding: 0 }}>{ms('close', 14)}</button>
        </span>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- verslag gevraagd

/** Bovenaan Taken: goud zolang er nog een verslag van je gevraagd wordt (goud = hier moet een mens naar kijken). */
export function UitvraagKaarten({ uitvragen, bijgewerkt, verstuur }: { uitvragen: Uitvraag[] | null; bijgewerkt: () => void; verstuur: Verstuur }) {
  const [wachtend, setWachtend] = useState<string[]>([]);
  const [open, setOpen] = useState<{ id: string; gezien: string; gedaan: string; afhandeling: string; fotos: string[] } | null>(null);
  const [bezig, setBezig] = useState(false);
  const [fout, setFout] = useState<string | null>(null);
  const openstaand = (uitvragen ?? []).filter(u => !u.antwoord && !wachtend.includes(u.id));
  const klaar = (uitvragen ?? []).filter(u => u.antwoord);
  if (!openstaand.length && !klaar.length && !wachtend.length) return null;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      {openstaand.length > 0 && <div style={{ ...kop, color: GOUD }}>Verslag gevraagd</div>}
      {openstaand.map(u => (
        <div key={u.id} data-uitvraag={u.id} style={{ border: `2px solid ${GOUD}`, background: 'rgba(242,179,61,.06)', padding: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            {ms('edit_note', 22, { color: GOUD })}
            <span style={{ flex: 1, fontSize: 15, fontWeight: 700 }}>{u.over}</span>
            <span style={{ font: "600 12px 'JetBrains Mono',monospace", color: '#8a949e' }}>{tijd(u.tijd)}</span>
          </div>
          <div style={{ fontSize: 13, color: '#c3cad1' }}>Gevraagd door {u.door}. Liefst vóór het einde van je dienst.</div>
          {u.vraag && <div style={{ fontSize: 15, lineHeight: 1.4 }}>{u.vraag}</div>}
          {open?.id === u.id ? (
            <form aria-label="Verslag schrijven" onSubmit={async e => {
              e.preventDefault();
              setBezig(true);
              try {
                const x = await verstuur(`/api/mobiel/uitvragen/${u.id}`, { gezien: open.gezien, gedaan: open.gedaan, afhandeling: open.afhandeling, fotos: open.fotos }, `Verslag ${u.over}`);
                if (!x.klaar) setWachtend(w => [...w, u.id]);
                setOpen(null); setFout(null); bijgewerkt();
              }
              catch (x) { setFout((x as ApiFout).message); }
              finally { setBezig(false); }
            }} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {([['gezien', 'Wat heb je gezien?'], ['gedaan', 'Wat heb je gedaan?'], ['afhandeling', 'Hoe is het afgehandeld?']] as const).map(([k, label]) => (
                <label key={k} style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 13, color: '#8a949e' }}>
                  {label}
                  <textarea value={open[k]} maxLength={4000} rows={3} onChange={e => setOpen({ ...open, [k]: e.target.value })} style={{ ...veld, resize: 'vertical' }} />
                </label>
              ))}
              <FotoKnop fotos={open.fotos} setFotos={f => setOpen({ ...open, fotos: f })} setFout={setFout} />
              {fout && <div role="alert" style={{ color: ROOD, fontSize: 14 }}>{fout}</div>}
              <div style={{ display: 'flex', gap: 6 }}>
                <button type="submit" disabled={bezig || !(open.gezien.trim() || open.gedaan.trim() || open.afhandeling.trim())}
                  style={hoofdknop(!!(open.gezien.trim() || open.gedaan.trim() || open.afhandeling.trim()))}>Verslag versturen</button>
                <button type="button" onClick={() => setOpen(null)} style={losknop}>Later</button>
              </div>
            </form>
          ) : (
            <button onClick={() => setOpen({ id: u.id, gezien: '', gedaan: '', afhandeling: '', fotos: [] })} style={hoofdknop(true)}>Verslag schrijven</button>
          )}
        </div>
      ))}
      {(uitvragen ?? []).filter(u => !u.antwoord && wachtend.includes(u.id)).map(u => (
        <div key={u.id} data-uitvraag={u.id} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 10px', border: `1px dashed ${GOUD}`, fontSize: 14, color: '#c3cad1' }}>
          {ms('schedule_send', 18, { color: GOUD })}
          <span style={{ flex: 1, minWidth: 0 }}>Verslag wacht op verbinding · {u.over}</span>
        </div>
      ))}
      {klaar.map(u => (
        <div key={u.id} data-uitvraag={u.id} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 10px', border: '1px solid #232a31', fontSize: 14, color: '#8a949e' }}>
          {ms('check_circle', 18, { color: '#4fd18b' })}
          <span style={{ flex: 1, minWidth: 0 }}>Verslag verstuurd · {u.over}</span>
          <span style={{ font: "600 12px 'JetBrains Mono',monospace" }}>{tijd(u.antwoord!.tijd)}</span>
        </div>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- incidenten

/** Teamleider: alle incidenten van zijn evenement, zonder letsel (geen zorgvragers). EHBO: alleen de medische, en daarvan alleen de zorgvragers. */
export function MobielIncidenten({ team, ikId, ververs }: { team: Teamlid[] | null; ikId: string | null; ververs: number }) {
  const [lijst, setLijst] = useState<IncidentRij[] | null>(null);
  const [fout, setFout] = useState<string | null>(null);
  const [open, setOpen] = useState<Incident | null>(null);
  const laad = useCallback(() => {
    mobielInc.lijst().then(l => { setLijst(l); setFout(null); }).catch(e => setFout((e as ApiFout).message));
  }, []);
  useEffect(laad, [laad, ververs]);
  useEffect(() => { if (open) mobielInc.detail(open.id).then(setOpen).catch(() => {}); }, [ververs]); // eslint-disable-line react-hooks/exhaustive-deps

  if (open) return <IncidentOpen inc={open} setInc={setOpen} team={team} ikId={ikId} terug={() => { setOpen(null); laad(); }} />;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={kop}>Incidenten</div>
      {fout && <div role="alert" style={{ padding: 12, border: `2px solid ${ROOD}`, fontSize: 15 }}>Incidenten konden niet worden geladen. {fout}</div>}
      {lijst === null && !fout && <div style={{ fontSize: 15, color: '#8a949e' }}>Incidenten laden…</div>}
      {lijst !== null && lijst.length === 0 && <div style={leeg}>Nog geen incidenten in dit evenement die voor jou zijn.</div>}
      {(lijst ?? []).map(i => (
        <button key={i.id} data-incident={i.id} onClick={() => mobielInc.detail(i.id).then(setOpen).catch(e => setFout((e as ApiFout).message))}
          style={{ display: 'flex', flexDirection: 'column', gap: 4, textAlign: 'left', width: '100%', border: '1px solid #232a31', borderLeft: `3px solid ${i.medisch ? MEDISCH : i.status === 'Lopend' ? GOUD : '#4fd18b'}`, background: '#12161a', color: '#e6e9ec', padding: 10, cursor: 'pointer' }}>
          <span style={{ display: 'flex', gap: 8, font: "600 12px 'JetBrains Mono',monospace", color: '#8a949e' }}>
            <span>{i.nummer}</span><span style={{ flex: 1 }}>{tijd(i.tijd)}</span><span>{i.status}</span>
          </span>
          <span style={{ fontSize: 16, fontWeight: 600 }}>{i.titel || i.sub || 'Zonder titel'}</span>
          <span style={{ fontSize: 13, color: '#8a949e' }}>{[i.sub, i.reden].filter(Boolean).join(' · ')}</span>
        </button>
      ))}
    </div>
  );
}

function IncidentOpen({ inc, setInc, team, ikId, terug }: {
  inc: Incident; setInc: (i: Incident) => void; team: Teamlid[] | null; ikId: string | null; terug: () => void;
}) {
  const ehbo = inc.zicht === 'ehbo';
  const [verhaal, setVerhaal] = useState<{ persoon: string | null; rol: Rol | null; tekst: string; fotos: string[] } | null>(null);
  const [vraag, setVraag] = useState<{ aan: string[]; vraag: string } | null>(null);
  const [bezig, setBezig] = useState(false);
  const [fout, setFout] = useState<string | null>(null);
  const naam = (pid: string | null) => inc.personen.find(p => p.id === pid)?.naam ?? 'Algemeen';
  async function doe(f: () => Promise<unknown>) {
    setBezig(true);
    try { await f(); setFout(null); return true; } catch (x) { setFout((x as ApiFout).message); return false; } finally { setBezig(false); }
  }
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <button onClick={terug} style={{ ...losknop, alignSelf: 'flex-start', display: 'flex', alignItems: 'center', gap: 6 }}>{ms('arrow_back', 18)}Alle incidenten</button>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 4, borderLeft: `3px solid ${inc.medisch ? MEDISCH : GOUD}`, paddingLeft: 10 }}>
        <span style={{ font: "600 12px 'JetBrains Mono',monospace", color: '#8a949e' }}>{inc.nummer} · {tijd(inc.tijd)} · {inc.status}</span>
        <span style={{ fontSize: 20, fontWeight: 700, lineHeight: 1.2 }}>{inc.titel || inc.sub || 'Zonder titel'}</span>
        <span style={{ fontSize: 14, color: '#c3cad1' }}>{[inc.hoofd, inc.sub, inc.reden].filter(Boolean).join(' · ')}</span>
      </div>
      {!ehbo && inc.toedracht && <div style={{ fontSize: 15, lineHeight: 1.45, whiteSpace: 'pre-wrap' }}>{inc.toedracht}</div>}
      {ehbo && <div style={{ fontSize: 13, color: '#8a949e' }}>Als EHBO zie je alleen de zorgvragers en hun verhaal.</div>}
      {inc.zicht === 'teamleider' && <div style={{ fontSize: 13, color: '#8a949e' }}>Letsel en zorgvragers zie je niet: dat is voor EHBO en de meldkamer.</div>}

      <div style={kop}>{ehbo ? 'Zorgvragers' : 'Betrokkenen'}</div>
      {inc.personen.length === 0 && <div style={leeg}>Nog niemand aan dit incident gekoppeld.</div>}
      {inc.personen.map(p => (
        <div key={p.id} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 0', borderBottom: '1px solid #232a31' }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 15, fontWeight: 600 }}>{p.naam || 'Onbekend'}</div>
            <div style={{ fontSize: 12, color: '#8a949e' }}>{p.rollen.map(r => ROLNAAM[r]).join(', ')}{p.vereniging ? ` · ${p.vereniging}` : ''}</div>
          </div>
          {(p.sancties ?? []).some(s => s.toestand === 'Actief' && s.soort !== 'Boete') && !ehbo &&
            <span style={{ font: "700 11px 'Barlow Condensed',sans-serif", letterSpacing: '.08em', textTransform: 'uppercase', color: ROOD, border: `1px solid ${ROOD}`, padding: '2px 6px' }}>Niet binnen</span>}
        </div>
      ))}

      <div style={kop}>Verhalen</div>
      {inc.verhalen.length === 0 && <div style={leeg}>Nog geen verhalen.</div>}
      {inc.verhalen.map(v => (
        <div key={v.id} style={{ border: '1px solid #232a31', background: '#12161a', padding: 10, display: 'flex', flexDirection: 'column', gap: 4 }}>
          <span style={{ font: "600 12px 'JetBrains Mono',monospace", color: '#8a949e' }}>{tijd(v.tijd)} · {naam(v.persoonId)}{v.rol ? ` (${ROLNAAM[v.rol]})` : ''} · {v.door ?? ''}</span>
          <span style={{ fontSize: 15, lineHeight: 1.4, whiteSpace: 'pre-wrap' }}>{v.tekst}</span>
          {v.fotoIds.length > 0 && (
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {v.fotoIds.map(f => <img key={f} src={`/api/mobiel/incidenten/${inc.id}/fotos/${f}`} alt="Foto bij verhaal" style={{ width: 72, height: 72, objectFit: 'cover', border: '1px solid #2c343c' }} />)}
            </div>
          )}
        </div>
      ))}
      {verhaal ? (
        <div style={{ border: `1px dashed ${GOUD}`, padding: 10, display: 'flex', flexDirection: 'column', gap: 8 }}>
          <select aria-label="Over wie" value={verhaal.persoon ?? ''} onChange={e => {
            const p = inc.personen.find(x => x.id === e.target.value);
            setVerhaal({ ...verhaal, persoon: p?.id ?? null, rol: ehbo ? 'zorgvrager' : (p?.rollen[0] ?? null) });
          }} style={veld}>
            {!ehbo && <option value="">Algemeen (niet over één persoon)</option>}
            {inc.personen.map(p => <option key={p.id} value={p.id}>{p.naam || 'Onbekend'}</option>)}
          </select>
          {!ehbo && verhaal.persoon && (
            <select aria-label="Als" value={verhaal.rol ?? ''} onChange={e => setVerhaal({ ...verhaal, rol: (e.target.value || null) as Rol | null })} style={veld}>
              {ROLLEN.filter(r => inc.personen.find(p => p.id === verhaal.persoon)?.rollen.includes(r)).map(r => <option key={r} value={r}>{ROLNAAM[r]}</option>)}
            </select>
          )}
          <textarea aria-label="Verhaal" rows={4} maxLength={8000} value={verhaal.tekst} placeholder="Wat is er gebeurd, wat heb je gedaan?"
            onChange={e => setVerhaal({ ...verhaal, tekst: e.target.value })} style={{ ...veld, resize: 'vertical' }} />
          <FotoKnop fotos={verhaal.fotos} setFotos={f => setVerhaal({ ...verhaal, fotos: f })} setFout={setFout} />
          <div style={{ display: 'flex', gap: 6 }}>
            <button disabled={bezig || !verhaal.tekst.trim() || (ehbo && !verhaal.persoon)} style={hoofdknop(!!verhaal.tekst.trim())}
              onClick={async () => { if (await doe(async () => setInc(await mobielInc.verhaal(inc.id, { id: uuid7(), ...verhaal, tekst: verhaal.tekst.trim() })))) setVerhaal(null); }}>
              Verhaal opslaan
            </button>
            <button onClick={() => setVerhaal(null)} style={losknop}>Annuleer</button>
          </div>
        </div>
      ) : (ehbo && inc.personen.length === 0) ? null : (
        <button onClick={() => {
          const p = ehbo ? inc.personen[0] : undefined;
          setVerhaal({ persoon: p?.id ?? null, rol: ehbo ? 'zorgvrager' : null, tekst: '', fotos: [] });
        }} style={{ ...losknop, alignSelf: 'flex-start' }}>+ Verhaal toevoegen</button>
      )}

      {!ehbo && team && (
        <>
          <div style={kop}>Verslag vragen</div>
          {inc.uitvragen.map(u => (
            <div key={u.id} style={{ display: 'flex', gap: 8, fontSize: 14, padding: '6px 0', borderBottom: '1px solid #232a31' }}>
              {ms(u.antwoord ? 'check_circle' : 'hourglass_top', 18, { color: u.antwoord ? '#4fd18b' : GOUD })}
              <span style={{ flex: 1 }}>{u.aan}</span>
              <span style={{ color: u.antwoord ? '#4fd18b' : GOUD }}>{u.antwoord ? 'Ontvangen' : 'Wacht'}</span>
            </div>
          ))}
          {vraag ? (
            <div style={{ border: `1px dashed ${GOUD}`, padding: 10, display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {team.filter(t => t.id !== ikId).map(t => {
                  const on = vraag.aan.includes(t.id);
                  return (
                    <button key={t.id} aria-pressed={on} onClick={() => setVraag({ ...vraag, aan: on ? vraag.aan.filter(x => x !== t.id) : [...vraag.aan, t.id] })}
                      style={{ minHeight: 44, padding: '0 12px', border: `2px solid ${on ? GOUD : '#2c343c'}`, background: on ? GOUD : 'transparent', color: on ? '#0a0c0e' : '#e6e9ec', cursor: 'pointer', fontSize: 14 }}>
                      {t.naam}
                    </button>
                  );
                })}
              </div>
              <input aria-label="Vraag" value={vraag.vraag} maxLength={1000} placeholder="Waar moet het verslag over gaan? (optioneel)"
                onChange={e => setVraag({ ...vraag, vraag: e.target.value })} style={veld} />
              <div style={{ display: 'flex', gap: 6 }}>
                <button disabled={bezig || !vraag.aan.length} style={hoofdknop(vraag.aan.length > 0)}
                  onClick={async () => { if (await doe(async () => { await mobielInc.uitvraag({ incident: inc.id, ...vraag }); setInc(await mobielInc.detail(inc.id)); })) setVraag(null); }}>
                  Vraag om verslag
                </button>
                <button onClick={() => setVraag(null)} style={losknop}>Annuleer</button>
              </div>
            </div>
          ) : (
            <button onClick={() => setVraag({ aan: [], vraag: '' })} style={{ ...losknop, alignSelf: 'flex-start' }}>+ Verslag vragen aan mijn team</button>
          )}
        </>
      )}
      {fout && <div role="alert" style={{ color: ROOD, fontSize: 14 }}>{fout}</div>}
    </div>
  );
}

// ---------------------------------------------------------------- de deur

export function Deur() {
  const [q, setQ] = useState('');
  const [uit, setUit] = useState<{ personen: DeurPersoon[]; vandaag: string } | null>(null);
  const [fout, setFout] = useState<string | null>(null);
  const [zoekt, setZoekt] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => {
      setZoekt(true);
      mobielInc.deur(q.trim()).then(d => { setUit(d); setFout(null); }).catch(e => setFout((e as ApiFout).message)).finally(() => setZoekt(false));
    }, q ? 350 : 0);
    return () => clearTimeout(t);
  }, [q]);
  const binnen = (uit?.personen ?? []).filter(p => p.nietBinnen);
  const boete = (uit?.personen ?? []).filter(p => !p.nietBinnen);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={kop}>Deur · wie mag er niet in{uit ? ` · ${datum(uit.vandaag)}` : ''}</div>
      <input aria-label="Zoek op naam of lidnummer" type="search" value={q} onChange={e => setQ(e.target.value)} placeholder="Zoek op naam of lidnummer…" style={{ ...veld, minHeight: 56, fontSize: 18 }} />
      {fout && <div role="alert" style={{ padding: 12, border: `2px solid ${ROOD}`, fontSize: 15 }}>De lijst kon niet worden geladen. {fout} Vraag het na bij de meldkamer.</div>}
      {uit === null && !fout && <div style={{ fontSize: 15, color: '#8a949e' }}>Lijst laden…</div>}
      {uit !== null && !fout && uit.personen.length === 0 && (
        <div style={{ ...leeg, borderColor: '#4fd18b', color: '#c3cad1' }}>
          {q.trim() ? `Niemand met een lopende sanctie gevonden voor "${q.trim()}". Geen treffer betekent: geen ontzegging bekend.` : 'Er staat vanavond niemand op de lijst.'}
        </div>
      )}
      {binnen.map(p => <DeurKaart key={p.id} p={p} />)}
      {boete.length > 0 && <div style={kop}>Mag binnen · boete open</div>}
      {boete.map(p => <DeurKaart key={p.id} p={p} />)}
      {zoekt && uit && <div style={{ fontSize: 12, color: '#8a949e' }}>Zoeken…</div>}
      <div style={{ fontSize: 12, color: '#6b757f', lineHeight: 1.4 }}>Je ziet alleen wie nu een sanctie heeft, niet waarom. Twijfel je, bel de meldkamer. Elke zoekopdracht wordt vastgelegd.</div>
    </div>
  );
}

function DeurKaart({ p }: { p: DeurPersoon }) {
  const k = p.nietBinnen ? ROOD : '#ff9f43';
  return (
    <div data-deur={p.id} style={{ display: 'flex', gap: 10, border: `2px solid ${k}`, background: p.nietBinnen ? 'rgba(255,95,87,.08)' : 'transparent', padding: 10 }}>
      {p.foto
        ? <img src={p.foto} alt={`Foto van ${p.naam}`} style={{ width: 72, height: 72, objectFit: 'cover', border: '1px solid #2c343c', flex: 'none' }} />
        : <span style={{ width: 72, height: 72, flex: 'none', display: 'flex', alignItems: 'center', justifyContent: 'center', border: '1px solid #2c343c', color: '#5b646d' }}>{ms('person', 32)}</span>}
      <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 3 }}>
        <span style={{ fontSize: 17, fontWeight: 700 }}>{p.naam}</span>
        <span style={{ fontSize: 13, color: '#c3cad1' }}>{[p.vereniging, p.lidnummer && `lid ${p.lidnummer}`].filter(Boolean).join(' · ')}</span>
        <span style={{ font: "700 14px 'Barlow Condensed',sans-serif", letterSpacing: '.08em', textTransform: 'uppercase', color: k }}>
          {p.nietBinnen ? 'Niet binnen' : 'Boete open'}
        </span>
        {p.sancties.filter(s => s.soort !== 'Boete open').map((s, i) => (
          <span key={i} style={{ fontSize: 13, color: '#c3cad1' }}>{s.soort}{s.soort === 'Royement' ? ' · voorgoed' : s.tot ? ` · t/m ${datum(s.tot)}` : ''}</span>
        ))}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- gevonden voorwerp

// Zelfde lijst als gevonden.py (SOORTEN); de server weigert iets anders.
const SOORTEN = ['Telefoon', 'Sleutels', 'Portemonnee', 'ID / Pasjes', 'Sieraden', 'Elektronica', 'Tas', 'Kleding', 'Overig'];

export function GevondenKnop({ positie, verstuur }: { positie: string; verstuur: Verstuur }) {
  const [open, setOpen] = useState<{ soort: string; omschrijving: string; vindplaats: string; fotos: string[] } | null>(null);
  const [bezig, setBezig] = useState(false);
  const [fout, setFout] = useState<string | null>(null);
  const [gemeld, setGemeld] = useState<string | null>(null);
  const [wachtGevonden, setWachtGevonden] = useState(false);
  if (!open) return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      {gemeld && <div role="status" style={{ fontSize: 14, color: '#4fd18b' }}>Gevonden voorwerp {gemeld} staat in het register. Lever het in bij de meldkamer.</div>}
      {wachtGevonden && <div role="status" style={{ fontSize: 14, color: GOUD }}>Gevonden voorwerp wacht op verbinding en gaat vanzelf naar het register. Lever het in bij de meldkamer.</div>}
      <button onClick={() => { setGemeld(null); setWachtGevonden(false); setOpen({ soort: '', omschrijving: '', vindplaats: positie, fotos: [] }); }}
        style={{ ...losknop, display: 'flex', alignItems: 'center', gap: 8, minHeight: 52 }}>{ms('inventory_2', 22)}Gevonden voorwerp melden</button>
    </div>
  );
  return (
    <form aria-label="Gevonden voorwerp" onSubmit={async e => {
      e.preventDefault();
      setBezig(true);
      try {
        const x = await verstuur<{ nummer: string }>('/api/mobiel/gevonden', { id: uuid7(), ...open }, `Gevonden: ${open.soort}`);
        setGemeld(x.klaar ? x.data.nummer : null); setWachtGevonden(!x.klaar); setOpen(null); setFout(null);
      }
      catch (x) { setFout((x as ApiFout).message); }
      finally { setBezig(false); }
    }} style={{ border: '1px dashed #2c343c', padding: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={kop}>Gevonden voorwerp</div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
        {SOORTEN.map(s => (
          <button type="button" key={s} aria-pressed={open.soort === s} onClick={() => setOpen({ ...open, soort: s })}
            style={{ minHeight: 44, padding: '0 12px', border: `2px solid ${open.soort === s ? GOUD : '#2c343c'}`, background: open.soort === s ? GOUD : 'transparent', color: open.soort === s ? '#0a0c0e' : '#e6e9ec', cursor: 'pointer', fontSize: 14 }}>{s}</button>
        ))}
      </div>
      <FotoKnop fotos={open.fotos} setFotos={f => setOpen({ ...open, fotos: f })} setFout={setFout} max={4} tekst="Foto maken" />
      <input aria-label="Omschrijving" value={open.omschrijving} maxLength={1000} placeholder="Omschrijving (kleur, merk, hoesje…)"
        onChange={e => setOpen({ ...open, omschrijving: e.target.value })} style={veld} />
      <input aria-label="Gevonden bij" value={open.vindplaats} maxLength={200} placeholder="Waar gevonden?"
        onChange={e => setOpen({ ...open, vindplaats: e.target.value })} style={veld} />
      {fout && <div role="alert" style={{ color: ROOD, fontSize: 14 }}>{fout}</div>}
      <div style={{ display: 'flex', gap: 6 }}>
        <button type="submit" disabled={bezig || !open.soort} style={hoofdknop(!!open.soort)}>Opslaan</button>
        <button type="button" onClick={() => setOpen(null)} style={losknop}>Annuleer</button>
      </div>
    </form>
  );
}
