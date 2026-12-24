// Portoverkeer: live log van de portofoon (Boaz, 18-12-2026, porto.py).
// Elke uitzending (één keer de zendknop) met tijd op de seconde, kanaal,
// afspelen en de tekst van de spraakherkenner. Die tekst is goud: een voorstel
// van een machine, tot een mens hem nalas. Geen ontwerp in het pakket:
// bouwstenen van Gevonden en Materiaal.
//
// Drie standen, ook hier: gevuld, leeg ("nog geen uitzendingen"), en stuk
// (geen verbinding met de server, of het kastje is stil). Een stil kastje ziet
// er nooit uit als een rustig kanaal.
import { KOP } from './stijl';
import { useCallback, useEffect, useMemo, useState, type CSSProperties } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, ApiFout, geleden, type Opdrachtgever } from './api';
import { porto, type Kastje, type Portoverkeer as Stand, type Uitzending } from './porto-api';

const ms = (n: string, s: number, st: CSSProperties = {}) =>
  <span aria-hidden="true" style={{ fontFamily: "'Material Symbols Sharp'", fontSize: s, lineHeight: 1, fontFeatureSettings: "'liga'", ...st }}>{n}</span>;
const paneel: CSSProperties = { border: '1px solid #232a31', background: '#0d1013', padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: 10, minWidth: 0 };
const invoer: CSSProperties = { background: '#0a0c0e', border: '1px solid #2c343c', color: '#e6e9ec', padding: '6px 8px', fontSize: 13, minWidth: 0, fontFamily: 'inherit' };
const knop = (sterk = false, kleur = '#f2b33d'): CSSProperties => ({
  border: sterk ? 0 : '1px solid #2c343c', background: sterk ? kleur : 'transparent', color: sterk ? '#0a0c0e' : '#c3cad1',
  padding: '5px 9px', cursor: 'pointer', fontSize: 13, fontWeight: sterk ? 700 : 400, whiteSpace: 'nowrap',
});
const GOUD = '#f2b33d', ROOD = '#ff5f57', GROEN = '#4fd18b', GRIJS = '#8a949e';
const ELKE = 2000;   // ms tussen twee keer ophalen: live, zonder een eigen stroom

const tijd = (iso: string) => new Date(iso).toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const sec = (ms_: number) => `${Math.max(1, Math.round(ms_ / 1000))} s`;

export function Portoverkeer() {
  const [zoek, setZoek] = useSearchParams();
  const [ogs, setOgs] = useState<Opdrachtgever[] | null>(null);
  const [stand, setStand] = useState<Stand | null>(null);
  const [fout, setFout] = useState<string | null>(null);
  const [melding, setMelding] = useState<string | null>(null);
  const [bezig, setBezig] = useState(false);
  const [nieuweNaam, setNieuweNaam] = useState('');
  const [sleutel, setSleutel] = useState<{ naam: string; sleutel: string } | null>(null);
  const [lezen, setLezen] = useState<{ id: string; tekst: string } | null>(null);
  const [spelen, setSpelen] = useState<string | null>(null);

  const projecten = useMemo(() => ogs?.flatMap(o => o.projecten.map(p => ({ ...p, og: o.naam }))) ?? [], [ogs]);
  const pid = zoek.get('project') ?? projecten[0]?.id ?? null;
  useEffect(() => { api.projecten().then(setOgs).catch((e: ApiFout) => setFout(e.message)); document.title = 'SAK · Portoverkeer'; }, []);
  const laad = useCallback(() => {
    if (pid) porto.overzicht(pid).then(x => { setStand(x); setFout(null); }).catch((e: ApiFout) => setFout(e.message));
  }, [pid]);
  useEffect(() => {
    setStand(null); laad();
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
          Staat een kastje niet meer aan, trek hem dan rechts in.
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
              ? <div data-porto-uit style={{ color: GRIJS, fontSize: 13 }}>Opnemen staat uit voor dit evenement. Zet het rechts aan en sluit een kastje aan; daarna staat elke uitzending hier binnen een paar seconden.</div>
            : stand.uitzendingen.length === 0
              ? <div style={{ color: GRIJS, fontSize: 13 }}>Nog geen uitzendingen. Zodra iemand de zendknop loslaat, staat hij hier binnen een paar seconden.</div>
            : stand.uitzendingen.map(u => (
              <Regel key={u.id} u={u} spelen={spelen === u.id} setSpelen={setSpelen} bezig={bezig}
                lezen={lezen?.id === u.id ? lezen.tekst : null} setLezen={t => setLezen(t === null ? null : { id: u.id, tekst: t })}
                opslaan={t => doe(() => porto.nalezen(u.id, t), () => setLezen(null))}
                opnieuw={() => doe(() => porto.opnieuw(u.id))} />
            ))}
        </section>

        <aside style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <section aria-label="Opnemen" style={paneel}>
            <div style={KOP}>Opnemen voor dit evenement</div>
            {stand && (
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 14, cursor: 'pointer' }}>
                <input type="checkbox" checked={stand.aan} disabled={bezig} onChange={e => {
                  // Meteen tonen wat je koos; het antwoord van de server zet het daarna definitief.
                  const aan = e.target.checked;
                  setStand({ ...stand, aan });
                  doe(() => porto.aan(stand.project.id, aan), setStand);
                }} />
                {stand.aan ? 'Aan: uitzendingen worden bewaard en uitgeschreven' : 'Uit: een kastje mag sturen, SAK bewaart niets'}
              </label>
            )}
            {stand && <div data-opslag style={{ fontSize: 12, color: stand.opslag.vol ? GOUD : GRIJS }}>Audio in opslag: {mb(stand.opslag.bytes)} van {mb(stand.opslag.max)} (alle evenementen samen)</div>}
            <div style={{ fontSize: 12, color: GRIJS }}>Vertel bij het inchecken dat het kanaal wordt opgenomen. Alleen de meldkamer hoort en leest het terug; elke keer afspelen staat in het logboek.</div>
          </section>

          <section aria-label="Kastjes" style={paneel}>
            <div style={KOP}>Kastjes</div>
            {stand && stand.kastjes.length === 0 && <div style={{ color: GRIJS, fontSize: 13 }}>Nog geen kastje. Een kastje is de laptop of Raspberry Pi die aan een luisterporto of het basisstation hangt.</div>}
            {stand?.kastjes.map(k => <KastjeRij key={k.id} k={k} bezig={bezig} intrekken={() => doe(() => porto.intrekken(k.id))} />)}
            {sleutel ? (
              <div data-sleutel style={{ border: `1px solid ${GOUD}`, padding: 10, fontSize: 13, display: 'flex', flexDirection: 'column', gap: 6 }}>
                <b>Sleutel voor {sleutel.naam}</b>
                <code style={{ font: "12px 'JetBrains Mono',monospace", wordBreak: 'break-all', background: '#0a0c0e', padding: 6 }}>{sleutel.sleutel}</code>
                <span style={{ color: GRIJS }}>Deze sleutel zie je maar één keer. Zet hem op het kastje (zie de uitleg bij het kastje-script) en sluit dit dan.</span>
                <button onClick={() => { navigator.clipboard?.writeText(sleutel.sleutel).catch(() => {}); }} style={knop()}>Kopiëren</button>
                <button onClick={() => setSleutel(null)} style={knop(true)}>Ik heb hem opgeslagen</button>
              </div>
            ) : (
              <div style={{ display: 'flex', gap: 6 }}>
                <input aria-label="Naam nieuw kastje" value={nieuweNaam} onChange={e => setNieuweNaam(e.target.value)} placeholder="Bijv. Meldkamer kanaal 1" style={{ ...invoer, flex: 1 }} />
                <button disabled={bezig || !pid || !nieuweNaam.trim()} style={knop(true)}
                  onClick={() => doe(() => porto.nieuwKastje(pid!, nieuweNaam), x => { setSleutel(x); setNieuweNaam(''); })}>Kastje toevoegen</button>
              </div>
            )}
          </section>
        </aside>
      </main>
    </div>
  );
}

function mb(n: number) {
  return `${(n / 1024 / 1024).toFixed(n < 10 * 1024 * 1024 ? 1 : 0).replace('.', ',')} MB`;
}

function Herkenner({ h }: { h: Stand['herkenner'] }) {
  if (h.stand === 'aan') return <span style={{ fontSize: 12, color: GRIJS }}>Uitgeschreven door {h.door}</span>;
  return (
    <span data-herkenner={h.stand} style={{ fontSize: 12, color: h.stand === 'fout' ? ROOD : GRIJS }}>
      {h.uitleg} <Link to="/sak/systeem" style={{ color: GOUD }}>Systeem</Link>
    </span>
  );
}

function KastjeRij({ k, bezig, intrekken }: { k: Kastje; bezig: boolean; intrekken: () => void }) {
  const [zeker, setZeker] = useState(false);
  const kleur = !k.actief ? '#5b646d' : k.verbonden ? GROEN : ROOD;
  return (
    <div data-kastje={k.naam} style={{ borderTop: '1px solid #232a31', paddingTop: 8, fontSize: 13, display: 'flex', flexDirection: 'column', gap: 4 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <span style={{ color: kleur }}>●</span>
        <b style={{ flex: 1, color: k.actief ? undefined : '#5b646d' }}>{k.naam}</b>
        {k.actief && (zeker
          ? <><button disabled={bezig} onClick={intrekken} style={knop(true, ROOD)}>Intrekken</button><button onClick={() => setZeker(false)} style={knop()}>Nee</button></>
          : <button onClick={() => setZeker(true)} style={knop()}>Intrekken…</button>)}
      </div>
      <div style={{ color: GRIJS }}>
        {!k.actief ? 'Ingetrokken: SAK weigert zijn uitzendingen.'
          : k.verbonden ? `Verbonden${k.stand.wachtrij ? ` · ${k.stand.wachtrij} wachten nog op versturen` : ''}${k.stand.niveau != null ? ` · geluid ${Math.round(k.stand.niveau * 100)}%` : ''}`
          : k.laatstGezien ? `Stil sinds ${tijd(k.laatstGezien)}` : 'Nog nooit verbonden'}
        {k.laatsteUitzending ? ` · laatste uitzending ${tijd(k.laatsteUitzending)}` : ''}
      </div>
    </div>
  );
}

function Regel({ u, spelen, setSpelen, lezen, setLezen, opslaan, opnieuw, bezig }: {
  u: Uitzending; spelen: boolean; setSpelen: (x: string | null) => void; bezig: boolean;
  lezen: string | null; setLezen: (t: string | null) => void; opslaan: (t: string) => void; opnieuw: () => void;
}) {
  const nagelezen = u.nagelezen != null;
  const tekst = u.nagelezen ?? u.tekst;
  return (
    <div data-uitzending={u.id} data-stand={u.tekstStand} data-nagelezen={nagelezen}
      style={{ display: 'flex', gap: 10, borderTop: '1px solid #232a31', paddingTop: 8 }}>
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
