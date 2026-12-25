// Portolog: de instellingen (Boaz 25-12-2026: "en dat moet ook gebeuren met de
// portolog"). Opnemen aan/uit, de opslag en de kastjes staan op Bediening; de
// pagina Portoverkeer is alleen nog het log. Wat hier stond, stond eerder rechts
// naast het log (Portoverkeer.tsx, 18-12-2026), ongewijzigd in gedrag.
import { KOP } from './stijl';
import { useCallback, useEffect, useState, type CSSProperties } from 'react';
import { Link } from 'react-router-dom';
import { ApiFout } from './api';
import { porto, type Kastje, type Portoverkeer as Stand } from './porto-api';

const GOUD = '#f2b33d', ROOD = '#ff5f57', GROEN = '#4fd18b', GRIJS = '#8a949e';
export const paneel: CSSProperties = { border: '1px solid #232a31', background: '#0d1013', padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: 10, minWidth: 0 };
export const invoer: CSSProperties = { background: '#0a0c0e', border: '1px solid #2c343c', color: '#e6e9ec', padding: '6px 8px', fontSize: 13, minWidth: 0, fontFamily: 'inherit' };
export const knop = (sterk = false, kleur = GOUD): CSSProperties => ({
  border: sterk ? 0 : '1px solid #2c343c', background: sterk ? kleur : 'transparent', color: sterk ? '#0a0c0e' : '#c3cad1',
  padding: '5px 9px', cursor: 'pointer', fontSize: 13, fontWeight: sterk ? 700 : 400, whiteSpace: 'nowrap',
});
export const tijd = (iso: string) => new Date(iso).toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
export function mb(n: number) {
  return `${(n / 1024 / 1024).toFixed(n < 10 * 1024 * 1024 ? 1 : 0).replace('.', ',')} MB`;
}

export function Herkenner({ h }: { h: Stand['herkenner'] }) {
  if (h.stand === 'aan') return <span style={{ fontSize: 12, color: GRIJS }}>Uitgeschreven door {h.door}</span>;
  return (
    <span data-herkenner={h.stand} style={{ fontSize: 12, color: h.stand === 'fout' ? ROOD : GRIJS }}>
      {h.uitleg} <Link to="/sak/systeem" style={{ color: GOUD }}>Systeem</Link>
    </span>
  );
}

export function PortoBediening({ project }: { project: string }) {
  const [stand, setStand] = useState<Stand | null>(null);
  const [fout, setFout] = useState<string | null>(null);
  const [melding, setMelding] = useState<string | null>(null);
  const [bezig, setBezig] = useState(false);
  const [nieuweNaam, setNieuweNaam] = useState('');
  const [sleutel, setSleutel] = useState<{ naam: string; sleutel: string } | null>(null);

  const laad = useCallback(() => {
    porto.overzicht(project).then(x => { setStand(x); setFout(null); }).catch((e: ApiFout) => setFout(e.message));
  }, [project]);
  useEffect(() => {
    setStand(null); laad();
    // Of een kastje leeft, verandert vanzelf: elke 5 s opnieuw.
    const t = setInterval(() => { if (document.visibilityState === 'visible') laad(); }, 5000);
    return () => clearInterval(t);
  }, [laad]);

  async function doe<T>(f: () => Promise<T>, na?: (x: T) => void) {
    setBezig(true); setMelding(null);
    try { const x = await f(); na?.(x); } catch (e) { setMelding((e as ApiFout).message); } finally { setBezig(false); laad(); }
  }

  if (!stand) return fout
    ? <div role="alert" style={{ ...paneel, borderColor: ROOD, fontSize: 13 }}>Portolog niet te laden: {fout}</div>
    : <div style={{ color: GRIJS, fontSize: 13 }}>Laden…</div>;
  const stil = stand.kastjes.filter(k => k.actief && !k.verbonden);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {fout && <div role="alert" style={{ fontSize: 13, color: ROOD }}>{fout} Wat je ziet kan verouderd zijn.</div>}
      {melding && <div role="alert" style={{ fontSize: 13, color: GOUD }}>{melding}</div>}
      <section aria-label="Opnemen" style={paneel}>
        <div style={KOP}>Opnemen voor dit evenement</div>
        <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 14, cursor: 'pointer' }}>
          <input type="checkbox" checked={stand.aan} disabled={bezig} onChange={e => {
            // Meteen tonen wat je koos; het antwoord van de server zet het daarna definitief.
            const aan = e.target.checked;
            setStand({ ...stand, aan });
            doe(() => porto.aan(stand.project.id, aan), setStand);
          }} />
          {stand.aan ? 'Aan: uitzendingen worden bewaard en uitgeschreven' : 'Uit: een kastje mag sturen, SAK bewaart niets'}
        </label>
        <Herkenner h={stand.herkenner} />
        <div data-opslag style={{ fontSize: 12, color: stand.opslag.vol ? GOUD : GRIJS }}>Audio in opslag: {mb(stand.opslag.bytes)} van {mb(stand.opslag.max)} (alle evenementen samen)</div>
        <div style={{ fontSize: 12, color: GRIJS }}>Vertel bij het inchecken dat het kanaal wordt opgenomen. Alleen de meldkamer hoort en leest het terug; elke keer afspelen staat in het logboek.</div>
      </section>

      <section aria-label="Kastjes" style={paneel}>
        <div style={KOP}>Kastjes</div>
        {stand.aan && stil.length > 0 && (
          <div role="alert" data-kastjes-stil={stil.length} style={{ fontSize: 13, color: ROOD }}>
            {stil.length === 1 ? `Kastje ${stil[0].naam} geeft geen teken van leven.` : `${stil.length} kastjes geven geen teken van leven: ${stil.map(k => k.naam).join(', ')}.`}
            {' '}Wat daar over de porto gaat, komt niet binnen. Staat een kastje niet meer aan, trek hem dan in.
          </div>
        )}
        {stand.kastjes.length === 0 && <div style={{ color: GRIJS, fontSize: 13 }}>Nog geen kastje. Een kastje is de laptop of Raspberry Pi die aan een luisterporto of het basisstation hangt.</div>}
        {stand.kastjes.map(k => <KastjeRij key={k.id} k={k} bezig={bezig} intrekken={() => doe(() => porto.intrekken(k.id))} />)}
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
            <button disabled={bezig || !nieuweNaam.trim()} style={knop(true)}
              onClick={() => doe(() => porto.nieuwKastje(project, nieuweNaam), x => { setSleutel(x); setNieuweNaam(''); })}>Kastje toevoegen</button>
          </div>
        )}
      </section>
    </div>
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
