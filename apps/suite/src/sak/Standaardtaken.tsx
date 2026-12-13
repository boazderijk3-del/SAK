// Standaardtaken (Boaz 13-12-2026): klaargezet werk dat je met één tik in de lijst zet,
// en dat met een herhaling vanzelf terugkomt als nieuwe melding. Gedeeld door de grote
// en de mobiele meldkamer; `groot` maakt alles duimvriendelijk (44 px).
//
// Standen (regel 1 en 2): laden, stuk (met de fout), leeg (met wat leeg betekent), gevuld.
// Herhalen aan is groen; goud alleen waar een mens moet kijken (de vorige staat nog open).
import { useCallback, useEffect, useState, type CSSProperties } from 'react';
import { api, ApiFout, tijd, type Prio, type StandaardInvoer, type Standaardtaak } from './api';
import { uuid7 } from './uuid7';

const Icoon = ({ n, s, st }: { n: string; s: number; st?: CSSProperties }) =>
  <span aria-hidden="true" style={{ fontFamily: "'Material Symbols Sharp'", fontSize: s, lineHeight: 1, fontFeatureSettings: "'liga'", ...st }}>{n}</span>;
const GROEN = '#4fd18b', GOUD = '#f2b33d', GRIJS = '#8a949e';
const LEEG: StandaardInvoer = { titel: '', locatie: '', tekst: '', prioriteit: 'P3', elkeMin: null, van: null, tot: null };

export function herhaalTekst(t: Pick<Standaardtaak, 'elkeMin' | 'van' | 'tot'>): string | null {
  if (!t.elkeMin) return null;
  const elke = t.elkeMin % 60 === 0 ? `elk${t.elkeMin === 60 ? ' uur' : `e ${t.elkeMin / 60} uur`}` : `elke ${t.elkeMin} min`;
  return t.van && t.tot ? `${elke}, ${t.van}–${t.tot}` : elke;
}

export function Standaardtaken({ project, plekken, groot = false, gezet }: {
  project: string; plekken: string[]; groot?: boolean; gezet: (meldingId: string) => void;
}) {
  const [taken, setTaken] = useState<Standaardtaak[] | null>(null);
  const [fout, setFout] = useState<string | null>(null);
  const [bezig, setBezig] = useState(false);
  const [bewerk, setBewerk] = useState<{ id: string | null; t: StandaardInvoer } | null>(null);

  const laad = useCallback(() => {
    api.standaardtaken(project).then(t => { setTaken(t); setFout(null); }).catch((e: ApiFout) => setFout(e.message));
  }, [project]);
  useEffect(laad, [laad]);
  // De volgende herhaling en "laatst" veranderen buiten dit scherm: elke halve minuut bij.
  useEffect(() => { const t = setInterval(laad, 30_000); return () => clearInterval(t); }, [laad]);

  async function doe(f: () => Promise<Standaardtaak[]>) {
    setBezig(true);
    try { setTaken(await f()); setFout(null); return true; }
    catch (e) { setFout((e as ApiFout).message); return false; }
    finally { setBezig(false); }
  }
  async function zet(t: Standaardtaak) {
    setBezig(true);
    try { const d = await api.standaardZetten(t.id, uuid7()); setFout(null); gezet(d.id); laad(); }
    catch (e) { setFout((e as ApiFout).message); }
    finally { setBezig(false); }
  }

  const h = groot ? 44 : 30, fs = groot ? 15 : 13;
  const knop = (kleur = '#2c343c', vol = false): CSSProperties => ({
    display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 5, minHeight: h, padding: groot ? '0 12px' : '0 9px',
    border: `1px solid ${kleur}`, background: vol ? kleur : 'transparent', color: vol ? '#0a0c0e' : kleur === '#2c343c' ? '#c3cad1' : kleur,
    cursor: 'pointer', fontSize: fs, fontWeight: 700, whiteSpace: 'nowrap', borderRadius: 'var(--sak-r-card)',
  });
  const invoer: CSSProperties = { width: '100%', minWidth: 0, boxSizing: 'border-box', background: '#0a0c0e', border: '1px solid #2c343c',
    color: '#e6e9ec', padding: groot ? '10px' : '6px 8px', fontSize: groot ? 16 : 13, fontFamily: 'inherit' };

  return (
    <div role="region" aria-label="Standaardtaken" data-standaardtaken style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      {fout && <div role="alert" style={{ fontSize: 13, color: '#ff5f57' }}>Standaardtaken: {fout}</div>}
      {!taken && !fout && <div style={{ fontSize: 13, color: GRIJS }}>Laden…</div>}
      {taken && taken.length === 0 && !bewerk && (
        <div style={{ fontSize: 13, color: GRIJS, lineHeight: 1.4 }}>
          Nog geen standaardtaken voor dit evenement. Zet hier werk klaar dat vaker terugkomt, zoals een ronde langs de toiletten of de nooduitgangen.
        </div>
      )}
      {taken?.map(t => {
        const herhaal = herhaalTekst(t);
        const open = t.laatst && (t.laatst.status === 'Nieuw' || t.laatst.status === 'In behandeling');
        return (
          <div key={t.id} data-standaardtaak={t.titel} style={{ border: '1px solid #232a31', background: '#0a0c0e', padding: groot ? 10 : 8, display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
              <Icoon n={t.elkeMin ? 'event_repeat' : 'checklist'} s={groot ? 20 : 17} st={{ color: t.herhalen ? GROEN : GRIJS, marginTop: 1 }} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: groot ? 16 : 14, fontWeight: 600, lineHeight: 1.25 }}>{t.titel}</div>
                <div style={{ fontSize: 12, color: GRIJS, lineHeight: 1.35 }}>
                  {[t.prioriteit !== 'P3' ? t.prioriteit : null, t.locatie || null, herhaal].filter(Boolean).join(' · ') || 'Eenmalig, wanneer je wil'}
                </div>
                <div style={{ fontSize: 12, lineHeight: 1.35, color: t.herhalen ? GROEN : GRIJS }} data-herhaal={t.herhalen ? 'aan' : 'uit'}>
                  {!t.elkeMin ? null : t.herhalen
                    ? (open ? <span style={{ color: GOUD }}>Herhalen aan · wacht tot {t.laatst!.nummer} klaar is</span>
                            : `Herhalen aan · volgende ${t.volgende ? tijd(t.volgende) : 'zo'}`)
                    : 'Herhalen uit'}
                </div>
                {t.laatst && <div style={{ fontSize: 12, color: GRIJS }}>Laatst {t.laatst.nummer} om {tijd(t.laatst.tijd)} · {t.laatst.status.toLowerCase()}</div>}
              </div>
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              <button disabled={bezig} onClick={() => zet(t)} style={{ ...knop('#e6e9ec', true), flex: groot ? 1 : undefined }}>
                <Icoon n="playlist_add" s={groot ? 18 : 16} />In de lijst
              </button>
              {t.elkeMin && (
                <button disabled={bezig} aria-pressed={t.herhalen} onClick={() => doe(() => api.standaardHerhalen(t.id, !t.herhalen))}
                  style={{ ...knop(t.herhalen ? GROEN : '#2c343c'), flex: groot ? 1 : undefined }}>
                  <Icoon n={t.herhalen ? 'pause' : 'autorenew'} s={groot ? 18 : 16} />{t.herhalen ? 'Herhalen stoppen' : 'Herhalen starten'}
                </button>
              )}
              <button disabled={bezig} aria-label={`${t.titel} bewerken`} onClick={() => setBewerk({ id: t.id, t: { titel: t.titel, locatie: t.locatie, tekst: t.tekst, prioriteit: t.prioriteit, elkeMin: t.elkeMin, van: t.van, tot: t.tot } })}
                style={knop()}><Icoon n="edit" s={16} /></button>
            </div>
            {bewerk?.id === t.id && <Formulier bewerk={bewerk} setBewerk={setBewerk} plekken={plekken} invoer={invoer} knop={knop} bezig={bezig}
              opslaan={() => doe(() => api.standaardWijzig(t.id, bewerk.t)).then(ok => ok && setBewerk(null))}
              weg={() => doe(() => api.standaardWeg(t.id)).then(ok => ok && setBewerk(null))} />}
          </div>
        );
      })}
      {bewerk?.id === null
        ? <Formulier bewerk={bewerk} setBewerk={setBewerk} plekken={plekken} invoer={invoer} knop={knop} bezig={bezig}
            opslaan={() => doe(() => api.standaardNieuw(project, bewerk.t)).then(ok => ok && setBewerk(null))} />
        : <button disabled={bezig || !taken} onClick={() => setBewerk({ id: null, t: { ...LEEG } })} style={{ ...knop(), alignSelf: 'flex-start' }}>
            + Standaardtaak klaarzetten
          </button>}
    </div>
  );
}

function Formulier({ bewerk, setBewerk, plekken, invoer, knop, bezig, opslaan, weg }: {
  bewerk: { id: string | null; t: StandaardInvoer }; setBewerk: (b: { id: string | null; t: StandaardInvoer } | null) => void;
  plekken: string[]; invoer: CSSProperties; knop: (k?: string, vol?: boolean) => CSSProperties; bezig: boolean;
  opslaan: () => void; weg?: () => void;
}) {
  const t = bewerk.t;
  const zet = (x: Partial<StandaardInvoer>) => setBewerk({ ...bewerk, t: { ...t, ...x } });
  const [venster, setVenster] = useState(!!(t.van && t.tot));
  return (
    <form aria-label={bewerk.id ? 'Standaardtaak bewerken' : 'Nieuwe standaardtaak'} data-standaardtaak-formulier
      onSubmit={e => { e.preventDefault(); opslaan(); }}
      style={{ border: '1px dashed #2c343c', padding: 10, display: 'flex', flexDirection: 'column', gap: 8, background: '#0d1013' }}>
      <input aria-label="Wat moet er gebeuren" placeholder="Wat moet er gebeuren? Bijv. Rondje toiletten" value={t.titel} maxLength={200}
        onChange={e => zet({ titel: e.target.value })} style={invoer} />
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) auto', gap: 6 }}>
        <input aria-label="Plek" list="sak-standaard-plekken" placeholder="Plek (mag leeg)" value={t.locatie} maxLength={200}
          onChange={e => zet({ locatie: e.target.value })} style={invoer} />
        <datalist id="sak-standaard-plekken">{plekken.map(p => <option key={p} value={p} />)}</datalist>
        <div role="group" aria-label="Prioriteit" style={{ display: 'flex', gap: 3 }}>
          {(['P1', 'P2', 'P3'] as Prio[]).map(p => (
            <button type="button" key={p} aria-pressed={t.prioriteit === p} onClick={() => zet({ prioriteit: p })}
              style={{ ...knop(t.prioriteit === p ? '#e6e9ec' : '#2c343c', t.prioriteit === p), padding: '0 8px' }}>{p}</button>
          ))}
        </div>
      </div>
      <input aria-label="Toelichting" placeholder="Toelichting (mag leeg)" value={t.tekst} maxLength={2000}
        onChange={e => zet({ tekst: e.target.value })} style={invoer} />
      <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: '#c3cad1', flexWrap: 'wrap' }}>
        <input type="checkbox" checked={t.elkeMin !== null} onChange={e => zet({ elkeMin: e.target.checked ? 30 : null, ...(e.target.checked ? {} : { van: null, tot: null }) })} />
        Komt vanzelf terug, elke
        <input aria-label="Elke hoeveel minuten" type="number" min={5} max={1440} step={5} disabled={t.elkeMin === null}
          value={t.elkeMin ?? ''} onChange={e => zet({ elkeMin: e.target.value ? Number(e.target.value) : 30 })}
          style={{ ...invoer, width: 80 }} />
        minuten
      </label>
      {t.elkeMin !== null && (
        <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: '#c3cad1', flexWrap: 'wrap' }}>
          <input type="checkbox" checked={venster} onChange={e => { setVenster(e.target.checked); zet(e.target.checked ? { van: '22:00', tot: '04:00' } : { van: null, tot: null }); }} />
          Alleen tussen
          <input aria-label="Van" type="time" disabled={!venster} value={t.van ?? ''} onChange={e => zet({ van: e.target.value || null })} style={{ ...invoer, width: 110 }} />
          en
          <input aria-label="Tot" type="time" disabled={!venster} value={t.tot ?? ''} onChange={e => zet({ tot: e.target.value || null })} style={{ ...invoer, width: 110 }} />
        </label>
      )}
      {t.elkeMin !== null && (
        <div style={{ fontSize: 12, color: '#8a949e', lineHeight: 1.4 }}>
          Met Herhalen starten komt hij meteen in de lijst en daarna elke {t.elkeMin} minuten. Staat de vorige nog open, dan komt er geen tweede bij.
        </div>
      )}
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        <button type="submit" disabled={bezig || !t.titel.trim()} style={knop(t.titel.trim() ? '#f2b33d' : '#5b646d', true)}>
          {bewerk.id ? 'Opslaan' : 'Klaarzetten'}
        </button>
        <button type="button" onClick={() => setBewerk(null)} style={knop()}>Annuleer</button>
        {weg && <button type="button" disabled={bezig} onClick={weg} style={{ ...knop('#ff5f57'), marginLeft: 'auto' }}>Weghalen</button>}
      </div>
    </form>
  );
}
