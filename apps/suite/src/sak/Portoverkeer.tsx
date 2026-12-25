// Portoverkeer: live log van de portofoon (Boaz, 18-12-2026, porto.py).
// Elke uitzending (één keer de zendknop) met tijd op de seconde, kanaal,
// afspelen en de tekst van de spraakherkenner. Die tekst is goud: een voorstel
// van een machine, tot een mens hem nalas. Geen ontwerp in het pakket:
// bouwstenen van Gevonden en Materiaal.
//
// Drie standen, ook hier: gevuld, leeg ("nog geen uitzendingen"), en stuk
// (geen verbinding met de server, of het kastje is stil). Een stil kastje ziet
// er nooit uit als een rustig kanaal.
//
// Sinds 25-12-2026 (Boaz: "en dat moet ook gebeuren met de portolog") staan
// opnemen, opslag en kastjes op Bediening (PortoBediening.tsx); hier staat het
// log. Regels aanvinken en er meteen een melding van maken, of ze bij een open
// melding zetten: de melding draagt de id's van de regels, geen kopie.
import { KOP } from './stijl';
import { useCallback, useEffect, useMemo, useState, type CSSProperties } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, ApiFout, geleden, type Categorie, type Melding, type Opdrachtgever } from './api';
import { porto, type Portoverkeer as Stand, type Uitzending } from './porto-api';
import { Herkenner, invoer, knop, mb, paneel, tijd } from './PortoBediening';

const ms = (n: string, s: number, st: CSSProperties = {}) =>
  <span aria-hidden="true" style={{ fontFamily: "'Material Symbols Sharp'", fontSize: s, lineHeight: 1, fontFeatureSettings: "'liga'", ...st }}>{n}</span>;
const GOUD = '#f2b33d', ROOD = '#ff5f57', GROEN = '#4fd18b', GRIJS = '#8a949e';
const ELKE = 2000;   // ms tussen twee keer ophalen: live, zonder een eigen stroom
const sec = (ms_: number) => `${Math.max(1, Math.round(ms_ / 1000))} s`;

export function Portoverkeer() {
  const [zoek, setZoek] = useSearchParams();
  const [ogs, setOgs] = useState<Opdrachtgever[] | null>(null);
  const [stand, setStand] = useState<Stand | null>(null);
  const [fout, setFout] = useState<string | null>(null);
  const [melding, setMelding] = useState<string | null>(null);
  const [bezig, setBezig] = useState(false);
  const [gekozen, setGekozen] = useState<string[]>([]);
  const [lezen, setLezen] = useState<{ id: string; tekst: string } | null>(null);
  const [spelen, setSpelen] = useState<string | null>(null);

  const projecten = useMemo(() => ogs?.flatMap(o => o.projecten.map(p => ({ ...p, og: o.naam }))) ?? [], [ogs]);
  const pid = zoek.get('project') ?? projecten[0]?.id ?? null;
  useEffect(() => { api.projecten().then(setOgs).catch((e: ApiFout) => setFout(e.message)); document.title = 'SAK · Portoverkeer'; }, []);
  const laad = useCallback(() => {
    if (pid) porto.overzicht(pid).then(x => { setStand(x); setFout(null); }).catch((e: ApiFout) => setFout(e.message));
  }, [pid]);
  useEffect(() => {
    setStand(null); setGekozen([]); laad();
    const t = setInterval(() => { if (document.visibilityState === 'visible') laad(); }, ELKE);
    return () => clearInterval(t);
  }, [laad]);

  async function doe<T>(f: () => Promise<T>, na?: (x: T) => void) {
    setBezig(true); setMelding(null);
    try { const x = await f(); na?.(x); } catch (e) { setMelding((e as ApiFout).message); } finally { setBezig(false); laad(); }
  }

  const actief = stand?.kastjes.filter(k => k.actief) ?? [];
  const stil = actief.filter(k => !k.verbonden);

  return (
    <div style={{ minHeight: '100vh', background: '#0a0c0e', color: '#e6e9ec', fontFamily: 'Barlow, sans-serif', display: 'flex', flexDirection: 'column' }}>
      <header style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px 12px', minHeight: 52, padding: '8px 14px', borderBottom: '1px solid #232a31', background: '#0d1013' }}>
        <a href="/" title="Wissel van programma" style={{ display: 'flex', alignItems: 'baseline', gap: 8, color: 'inherit', textDecoration: 'none' }}>
          <span style={{ font: "700 20px 'JetBrains Mono',monospace", color: GOUD, letterSpacing: '.06em' }}>SAK</span>
          <span style={{ font: "600 13px 'Barlow Condensed',sans-serif", letterSpacing: '.16em', textTransform: 'uppercase', color: GRIJS }}>Portoverkeer</span>
        </a>
        <select aria-label="Evenement" value={pid ?? ''} onChange={e => setZoek({ project: e.target.value }, { replace: true })} style={{ ...invoer, maxWidth: 300 }}>
          {projecten.map(p => <option key={p.id} value={p.id}>{p.og} · {p.naam}</option>)}
        </select>
        <span data-live={!fout} style={{ fontSize: 12, color: fout ? ROOD : GROEN }}>{fout ? '● Verbinding kwijt' : '● Live'}</span>
        <div style={{ flex: 1 }} />
        <Link to={pid ? `/sak/meldkamer?project=${pid}` : '/sak/meldkamer'} style={{ ...knop(), display: 'flex', alignItems: 'center', gap: 6, textDecoration: 'none' }}>{ms('notifications', 17)}Meldkamer</Link>
      </header>
      {fout && <div role="alert" style={{ padding: '8px 14px', background: 'rgba(255,95,87,.12)', borderBottom: `1px solid ${ROOD}`, fontSize: 13 }}>{fout} Wat je ziet kan verouderd zijn.</div>}
      {melding && <div role="alert" style={{ padding: '8px 14px', background: 'rgba(242,179,61,.1)', borderBottom: `1px solid ${GOUD}`, fontSize: 13 }}>{melding}</div>}
      {stand?.aan && stil.length === 1 && stil.map(k => (
        <div key={k.id} role="alert" data-kastje-stil={k.naam} style={{ padding: '8px 14px', background: 'rgba(255,95,87,.12)', borderBottom: `1px solid ${ROOD}`, fontSize: 13 }}>
          {ms('portable_wifi_off', 16, { verticalAlign: -3, marginRight: 6 })}
          Kastje <b>{k.naam}</b> geeft geen teken van leven{k.laatstGezien ? ` sinds ${tijd(k.laatstGezien)} (${geleden(k.laatstGezien)})` : ' (nog nooit verbonden)'}.
          Wat er nu over de porto gaat, komt hier niet binnen.
        </div>
      ))}
      {stand?.aan && stil.length > 1 && (
        <div role="alert" data-kastjes-stil={stil.length} style={{ padding: '8px 14px', background: 'rgba(255,95,87,.12)', borderBottom: `1px solid ${ROOD}`, fontSize: 13 }}>
          {ms('portable_wifi_off', 16, { verticalAlign: -3, marginRight: 6 })}
          {stil.length} kastjes geven geen teken van leven: {stil.map(k => k.naam).join(', ')}. Wat daar over de porto gaat, komt hier niet binnen.
          Staat een kastje niet meer aan, trek hem dan in bij Instellingen.
        </div>
      )}

      {stand?.opslag.vol && (
        <div role="alert" data-opslag-vol style={{ padding: '8px 14px', background: 'rgba(232,185,92,.12)', borderBottom: `1px solid ${GOUD}`, fontSize: 13 }}>
          {ms('database', 16, { verticalAlign: -3, marginRight: 6 })}
          De opslag voor portoverkeer is vol ({mb(stand.opslag.bytes)} van {mb(stand.opslag.max)}). Nieuwe uitzendingen worden nog uitgeschreven, maar hun audio bewaart SAK niet meer.
          Zo blijft er ruimte voor de rest van de meldkamer.
        </div>
      )}

      <main style={{ padding: 16, display: 'grid', gridTemplateColumns: 'minmax(0,2fr) minmax(280px,1fr)', gap: 16, alignItems: 'start' }}>
        <section aria-label="Live log" style={paneel}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ ...KOP, flex: 1 }}>Live log</span>
            {stand && <Herkenner h={stand.herkenner} />}
          </div>
          {!stand ? <div style={{ color: GRIJS, fontSize: 13 }}>{fout ? '' : 'Laden…'}</div>
            : !stand.aan && stand.uitzendingen.length === 0
              ? <div data-porto-uit style={{ color: GRIJS, fontSize: 13 }}>Opnemen staat uit voor dit evenement. Zet het aan bij Instellingen en sluit een kastje aan; daarna staat elke uitzending hier binnen een paar seconden.</div>
            : stand.uitzendingen.length === 0
              ? <div style={{ color: GRIJS, fontSize: 13 }}>Nog geen uitzendingen. Zodra iemand de zendknop loslaat, staat hij hier binnen een paar seconden.</div>
            : stand.uitzendingen.map(u => (
              <Regel key={u.id} u={u} pid={pid!} gekozen={gekozen.includes(u.id)}
                kies={aan => setGekozen(g => aan ? [...g.filter(x => x !== u.id), u.id] : g.filter(x => x !== u.id))} spelen={spelen === u.id} setSpelen={setSpelen} bezig={bezig}
                lezen={lezen?.id === u.id ? lezen.tekst : null} setLezen={t => setLezen(t === null ? null : { id: u.id, tekst: t })}
                opslaan={t => doe(() => porto.nalezen(u.id, t), () => setLezen(null))}
                opnieuw={() => doe(() => porto.opnieuw(u.id))} />
            ))}
        </section>

        <aside style={{ display: 'flex', flexDirection: 'column', gap: 16, position: 'sticky', top: 16 }}>
          {pid && stand && <NaarMelding pid={pid} stand={stand} gekozen={gekozen} setGekozen={setGekozen} klaar={laad} />}
          <section aria-label="Instellingen" style={paneel}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span style={{ ...KOP, flex: 1 }}>Opnemen en kastjes</span>
              <Link data-link-bediening to={`/sak/bediening?project=${pid ?? ''}&deel=porto&van=porto`} style={{ ...knop(), display: 'flex', alignItems: 'center', gap: 6, textDecoration: 'none' }}>{ms('tune', 16)}Instellingen</Link>
            </div>
            {stand && <div data-porto-stand={stand.aan ? 'aan' : 'uit'} style={{ fontSize: 13, color: stand.aan ? '#c3cad1' : GRIJS }}>
              {stand.aan ? 'Opnemen staat aan' : 'Opnemen staat uit'}
              {' · '}{actief.length === 0 ? 'geen kastje' : actief.length === 1 ? '1 kastje' : `${actief.length} kastjes`}
              {stil.length > 0 && <span style={{ color: ROOD }}>{`, ${stil.length} stil`}</span>}
            </div>}
          </section>
        </aside>
      </main>
    </div>
  );
}

function Regel({ u, pid, gekozen, kies, spelen, setSpelen, lezen, setLezen, opslaan, opnieuw, bezig }: {
  u: Uitzending; pid: string; gekozen: boolean; kies: (aan: boolean) => void; spelen: boolean; setSpelen: (x: string | null) => void; bezig: boolean;
  lezen: string | null; setLezen: (t: string | null) => void; opslaan: (t: string) => void; opnieuw: () => void;
}) {
  const nagelezen = u.nagelezen != null;
  const tekst = u.nagelezen ?? u.tekst;
  return (
    <div data-uitzending={u.id} data-stand={u.tekstStand} data-nagelezen={nagelezen}
      style={{ display: 'flex', gap: 10, borderTop: '1px solid #232a31', paddingTop: 8, background: gekozen ? 'rgba(230,233,236,.04)' : undefined }}>
      <input type="checkbox" aria-label={`Kies ${tijd(u.begin)}`} checked={gekozen} onChange={e => kies(e.target.checked)} style={{ alignSelf: 'flex-start', marginTop: 3 }} />
      <div style={{ width: 86, flex: 'none', display: 'flex', flexDirection: 'column', gap: 2 }}>
        <span style={{ font: "600 13px 'JetBrains Mono',monospace" }}>{tijd(u.begin)}</span>
        <span style={{ fontSize: 12, color: GRIJS }}>{sec(u.duurMs)}{u.kanaal ? ` · k${u.kanaal}` : ''}</span>
      </div>
      <div style={{ flex: 1, minWidth: 0, fontSize: 14, display: 'flex', flexDirection: 'column', gap: 4 }}>
        {lezen != null ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <textarea aria-label="Tekst nalezen" value={lezen} onChange={e => setLezen(e.target.value)} rows={3} style={{ ...invoer, fontSize: 14 }} />
            <div style={{ display: 'flex', gap: 6 }}>
              <button disabled={bezig || !lezen.trim()} onClick={() => opslaan(lezen)} style={knop(true, GROEN)}>Opslaan als nagelezen</button>
              <button onClick={() => setLezen(null)} style={knop()}>Annuleren</button>
            </div>
          </div>
        ) : u.tekstStand === 'wacht' && !nagelezen ? <span style={{ color: GRIJS }}>Wordt uitgeschreven…</span>
          : u.tekstStand === 'mislukt' && !nagelezen ? <span style={{ color: ROOD }}>Uitschrijven lukte niet: {u.tekstFout}</span>
          : u.tekstStand === 'uit' && !nagelezen ? <span style={{ color: GRIJS }}>Niet uitgeschreven: er was geen spraakherkenner ingesteld.</span>
          : tekst ? (
            <div style={{ borderLeft: `3px solid ${nagelezen ? 'transparent' : GOUD}`, paddingLeft: nagelezen ? 0 : 8 }}>
              <span style={{ color: nagelezen ? '#e6e9ec' : '#f5dfae' }}>{tekst}</span>
            </div>
          ) : <span style={{ color: GRIJS }}>Geen woorden verstaan.</span>}
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6, fontSize: 12, color: GRIJS }}>
          {u.meldingen.map(m => (
            <Link key={m.id} data-bij-melding={m.nummer} to={`/sak/meldkamer?project=${pid}&m=${m.id}&tab=porto`}
              style={{ border: '1px solid #2c343c', padding: '0 6px', color: '#e6e9ec', textDecoration: 'none', font: "600 12px 'JetBrains Mono',monospace" }}>
              {ms('link', 12, { verticalAlign: -2, marginRight: 3 })}{m.nummer}
            </Link>
          ))}
          {u.roepnamen.map(r => <span key={r.roepnaam} data-roepnaam={r.roepnaam} style={{ border: '1px solid #2c343c', padding: '0 6px', color: '#c3cad1', font: "600 12px 'JetBrains Mono',monospace" }}>{r.roepnaam}</span>)}
          {!u.audio && u.tekstStand === 'klaar' && <span data-geen-audio>Audio niet bewaard ·</span>}
          <span>{nagelezen ? `Nagelezen door ${u.nagelezenDoor ?? 'onbekend'}` : u.tekstStand === 'klaar' ? 'Voorstel, nog niet nagelezen' : ''}</span>
          <span style={{ flex: 1 }} />
          {u.kastje && <span>{u.kastje}</span>}
        </div>
        {spelen && u.audio && <audio controls autoPlay src={porto.audio(u.id)} style={{ width: '100%', height: 32 }} />}
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 4, flex: 'none' }}>
        {u.audio && <button aria-label={`Afspelen ${tijd(u.begin)}`} onClick={() => setSpelen(spelen ? null : u.id)} style={knop()}>{ms(spelen ? 'stop' : 'play_arrow', 16, { verticalAlign: -3 })}</button>}
        {lezen == null && (u.tekstStand === 'klaar' || nagelezen) && <button onClick={() => setLezen(tekst ?? '')} style={knop()}>{nagelezen ? 'Aanpassen' : 'Nalezen'}</button>}
        {!nagelezen && u.audio && (u.tekstStand === 'mislukt' || u.tekstStand === 'uit') && <button disabled={bezig} onClick={opnieuw} style={knop()}>Opnieuw</button>}
      </div>
    </div>
  );
}

// Van het log naar een melding, zonder op de AI te wachten (ontwerp: artboard Portolog).
// Twee wegen: een nieuwe melding van de gekozen regels, of de regels bij een open melding.
function NaarMelding({ pid, stand, gekozen, setGekozen, klaar }: {
  pid: string; stand: Stand; gekozen: string[]; setGekozen: (g: string[]) => void; klaar: () => void;
}) {
  const [stap, setStap] = useState<null | 'nieuw' | 'bij'>(null);
  const [soorten, setSoorten] = useState<Categorie[] | null>(null);
  const [open, setOpen] = useState<Melding[] | null>(null);
  const [laadFout, setLaadFout] = useState<string | null>(null);
  const [soort, setSoort] = useState('');
  const [prio, setPrio] = useState('');
  const [plek, setPlek] = useState('');
  const [tekst, setTekst] = useState('');
  const [bij, setBij] = useState('');
  const [bezig, setBezig] = useState(false);
  const [fout, setFout] = useState<string | null>(null);
  const [gedaan, setGedaan] = useState<{ id: string; nummer: string; nieuw: boolean } | null>(null);

  const regels = stand.uitzendingen.filter(u => gekozen.includes(u.id)).sort((a, b) => a.begin.localeCompare(b.begin));
  useEffect(() => { setStap(null); setSoorten(null); setOpen(null); setGedaan(null); }, [pid]);
  useEffect(() => {
    if (stap === 'nieuw' && !soorten) api.dashboard(pid).then(d => setSoorten(d.categorieen)).catch((e: ApiFout) => setLaadFout(e.message));
    if (stap === 'bij' && !open) api.meldingen({ project: pid })
      .then(l => setOpen(l.filter(m => m.status === 'Nieuw' || m.status === 'In behandeling')))
      .catch((e: ApiFout) => setLaadFout(e.message));
  }, [stap, pid, soorten, open]);

  async function doe(f: () => Promise<{ id: string; nummer: string }>, nieuw: boolean) {
    setBezig(true); setFout(null);
    try {
      const m = await f();
      setGedaan({ ...m, nieuw }); setGekozen([]); setStap(null); setTekst(''); setPlek(''); setSoort(''); setPrio(''); setBij(''); setOpen(null);
    } catch (e) { setFout((e as ApiFout).message); } finally { setBezig(false); klaar(); }
  }

  return (
    <section aria-label="Naar een melding" style={{ ...paneel, borderColor: gekozen.length ? '#5b646d' : '#232a31' }}>
      <div style={KOP}>Van het log naar een melding</div>
      {gedaan && <div data-gedaan style={{ fontSize: 13, color: GROEN }}>
        {gedaan.nieuw ? 'Melding ' : 'Bij melding '}<Link to={`/sak/meldkamer?project=${pid}&m=${gedaan.id}`} style={{ color: GROEN, fontWeight: 700 }}>{gedaan.nummer}</Link>{gedaan.nieuw ? ' gemaakt.' : ' gezet.'}
      </div>}
      {regels.length === 0 ? (
        <div style={{ fontSize: 13, color: GRIJS }}>Vink links één of meer regels aan. Daarna maak je er meteen een melding van, of zet je ze bij een open melding.</div>
      ) : (
        <>
          <div data-gekozen={regels.length} style={{ fontSize: 13 }}>
            <b>{regels.length === 1 ? '1 regel' : `${regels.length} regels`} gekozen</b>
            <span style={{ color: GRIJS }}>{` · ${tijd(regels[0].begin)}${regels.length > 1 ? `–${tijd(regels[regels.length - 1].begin)}` : ''}`}</span>
            <button onClick={() => setGekozen([])} style={{ ...knop(), marginLeft: 8, padding: '1px 6px', fontSize: 12 }}>Wissen</button>
          </div>
          {stap === null && (
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              <button onClick={() => { setStap('nieuw'); setGedaan(null); setTekst(regels.map(u => u.nagelezen ?? u.tekst ?? '').filter(Boolean).join(' ').slice(0, 300)); }} style={knop(true)}>+ Melding hiervan</button>
              <button onClick={() => { setStap('bij'); setGedaan(null); }} style={knop()}>Bij een open melding…</button>
            </div>
          )}
          {laadFout && <div role="alert" style={{ fontSize: 13, color: ROOD }}>Niet te laden: {laadFout}</div>}
          {stap === 'nieuw' && (
            <div data-nieuwe-melding style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: 13 }}>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>Soort
                <select aria-label="Soort" value={soort} onChange={e => { setSoort(e.target.value); const c = soorten?.find(x => x.sleutel === e.target.value); if (c && !prio) setPrio(c.prioriteit); }} style={invoer}>
                  <option value="">{soorten ? 'Kies een soort' : 'Laden…'}</option>
                  {soorten?.map(c => <option key={c.sleutel} value={c.sleutel}>{c.naam}</option>)}
                </select>
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>Prioriteit
                <select aria-label="Prioriteit" value={prio} onChange={e => setPrio(e.target.value)} style={invoer}>
                  <option value="">Zoals bij de soort</option><option>P1</option><option>P2</option><option>P3</option>
                </select>
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>Plek
                <input aria-label="Plek" value={plek} maxLength={200} onChange={e => setPlek(e.target.value)} placeholder="Waar, zoals gezegd over de porto" style={invoer} />
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>Wat er is
                <textarea aria-label="Wat er is" value={tekst} maxLength={1000} rows={3} onChange={e => setTekst(e.target.value)} style={{ ...invoer, resize: 'vertical' }} />
              </label>
              <span style={{ color: GRIJS, fontSize: 12 }}>De regels zelf gaan mee als bron, met hun tijden; de melding houdt hun id's bij.</span>
              {fout && <div role="alert" style={{ color: ROOD }}>{fout}</div>}
              <div style={{ display: 'flex', gap: 6 }}>
                <button disabled={bezig || !soort || !tekst.trim()} style={knop(true)}
                  onClick={() => doe(() => porto.melding(pid, { uitzendingen: regels.map(u => u.id), soort, prioriteit: prio || null, plek, tekst }), true)}>Melding maken</button>
                <button onClick={() => setStap(null)} style={knop()}>Annuleren</button>
              </div>
            </div>
          )}
          {stap === 'bij' && (
            <div data-bij-open style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: 13 }}>
              {open && open.length === 0 ? <div style={{ color: GRIJS }}>Geen open meldingen bij dit evenement.</div> : (
                <label style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>Open melding
                  <select aria-label="Open melding" value={bij} onChange={e => setBij(e.target.value)} style={invoer}>
                    <option value="">{open ? 'Kies een melding' : 'Laden…'}</option>
                    {open?.map(m => <option key={m.id} value={m.id}>{m.nummer} · {m.categorieNaam ?? m.type} · {m.locatie} ({geleden(m.tijd)})</option>)}
                  </select>
                </label>
              )}
              {fout && <div role="alert" style={{ color: ROOD }}>{fout}</div>}
              <div style={{ display: 'flex', gap: 6 }}>
                <button disabled={bezig || !bij} style={knop(true)} onClick={() => doe(() => porto.koppel(bij, regels.map(u => u.id)), false)}>Erbij zetten</button>
                <button onClick={() => setStap(null)} style={knop()}>Annuleren</button>
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
}
