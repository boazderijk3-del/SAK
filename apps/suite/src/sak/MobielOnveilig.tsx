// Onveilige situaties op de telefoon (Boaz 15-12-2026): melden, en de open
// situaties afvinken. De lijst volgt specs/SAK Mobiel.md, "Onveilige situaties ·
// afvinken" (gele rand, plek, hoe lang geleden, wat, foto's, groene knop
// Opgelost). Melden heeft geen ontwerp in het pakket: zelfde onderdelen als
// "Gevonden voorwerp melden".
//
// Wat hier staat, staat ook op de lijst in de meldkamer (/sak/onveilig): het
// is een gewone melding van het type Onveilige situatie. Melden en afvinken
// gaan via de wachtrij, dus ook zonder bereik.
import { KOP } from './stijl';
import { useCallback, useEffect, useState, type CSSProperties } from 'react';
import { ApiFout } from './api';
import { FotoKnop, type Verstuur } from './MobielExtra';
import { mobiel, type OnveiligeSituatie } from './mobiel-api';
import { uuid7 } from './uuid7';

const ms = (n: string, s: number, st: CSSProperties = {}) =>
  <span aria-hidden="true" style={{ fontFamily: "'Material Symbols Sharp'", fontSize: s, lineHeight: 1, fontFeatureSettings: "'liga'", ...st }}>{n}</span>;
const kop: CSSProperties = { ...KOP, marginTop: 6 };
const veld: CSSProperties = { width: '100%', minWidth: 0, minHeight: 48, background: '#0a0c0e', border: '1px solid #2c343c', color: '#e6e9ec', padding: 10, fontSize: 16, fontFamily: 'inherit' };
const losknop: CSSProperties = { minHeight: 48, padding: '0 14px', border: '1px solid #2c343c', background: 'transparent', color: '#e6e9ec', cursor: 'pointer', fontSize: 14 };
const GEEL = '#f2d64b', GROEN = '#4fd18b', GOUD = '#f2b33d', ROOD = '#ff5f57';

function geleden(iso: string, nu: number): string {
  const min = Math.max(0, Math.floor((nu - new Date(iso).getTime()) / 60000));
  if (min < 1) return 'net';
  if (min < 60) return `${min} min`;
  const u = Math.floor(min / 60);
  return u < 24 ? `${u} u ${min % 60} min` : `${Math.floor(u / 24)} d`;
}

/** lijst=false: alleen melden (extern, of zonder rol). Zien en afvinken vraagt het recht onveilig. */
export function OnveiligMobiel({ lijst: magLijst, verstuur, positie, ververs }: { lijst: boolean; verstuur: Verstuur; positie: string; ververs: number }) {
  const [lijst, setLijst] = useState<OnveiligeSituatie[] | null>(null);
  const [stuk, setStuk] = useState<string | null>(null);
  const [weg, setWeg] = useState<string[]>([]);          // afgevinkt, wacht nog op bereik
  const [open, setOpen] = useState<{ locatie: string; tekst: string; fotos: string[] } | null>(null);
  const [bezig, setBezig] = useState(false);
  const [fout, setFout] = useState<string | null>(null);
  const [gemeld, setGemeld] = useState<string | null>(null);
  const [nu, setNu] = useState(Date.now());

  const laad = useCallback(() => {
    if (!magLijst) return;
    mobiel.onveilig().then(d => { setLijst(d.situaties); setStuk(null); })
      .catch((e: ApiFout | Error) => setStuk(e instanceof ApiFout ? e.message : 'Geen verbinding.'));
  }, [magLijst]);
  // Opnieuw bij elke ververs van Taken, en elke minuut: een nieuwe melding van een ander geeft geen seintje.
  useEffect(laad, [laad, ververs]);
  useEffect(() => { const t = setInterval(() => { laad(); setNu(Date.now()); }, 60_000); return () => clearInterval(t); }, [laad]);

  async function melden() {
    if (!open) return;
    setBezig(true);
    try {
      const x = await verstuur<{ nummer: string; situaties: OnveiligeSituatie[] }>('/api/mobiel/onveilig', { id: uuid7(), ...open }, `Onveilig: ${open.locatie}`);
      if (x.klaar) { if (magLijst) setLijst(x.data.situaties); setGemeld(`Onveilige situatie ${x.data.nummer} staat bij de meldkamer.`); }
      else setGemeld('Onveilige situatie wacht op verbinding en gaat vanzelf naar de meldkamer.');
      setOpen(null); setFout(null);
    } catch (e) { setFout((e as ApiFout).message); }
    finally { setBezig(false); }
  }

  async function opgelost(id: string) {
    setFout(null);
    try {
      const x = await verstuur<{ situaties: OnveiligeSituatie[] }>(`/api/mobiel/onveilig/${id}/opgelost`, {}, 'Onveilige situatie opgelost');
      if (x.klaar) setLijst(x.data.situaties);
      else setWeg(w => [...w, id]);
    } catch (e) { setFout((e as ApiFout).message); laad(); }
  }

  const zichtbaar = (lijst ?? []).filter(u => !weg.includes(u.id));
  return (
    <section aria-label="Onveilige situaties" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {magLijst ? <div style={kop}>Onveilige situaties · afvinken</div> : <div style={kop}>Onveilige situaties</div>}
      {!magLijst ? null : stuk && lijst === null ? (
        <div role="alert" style={{ fontSize: 14, color: ROOD }}>Lijst niet opgehaald: {stuk}</div>
      ) : lijst === null ? (
        <div style={{ fontSize: 14, color: '#8a949e' }}>Laden…</div>
      ) : zichtbaar.length === 0 ? (
        <div style={{ fontSize: 14, color: '#8a949e' }}>Niets open.</div>
      ) : zichtbaar.map(u => (
        <div key={u.id} data-onveilig={u.nummer} style={{ border: `1px solid ${GEEL}`, background: '#12161a', padding: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            {ms('warning', 20, { color: GEEL })}
            <span style={{ flex: 1, fontSize: 15, fontWeight: 600 }}>{u.locatie || 'Plek onbekend'}</span>
            <span style={{ font: "500 12px 'JetBrains Mono',monospace", color: '#8a949e' }}>{geleden(u.tijd, nu)}</span>
          </div>
          {u.omschrijving && <div style={{ fontSize: 15, color: '#c3cad1' }}>{u.omschrijving}</div>}
          {u.fotos.length > 0 && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {u.fotos.map((f, i) => <img key={f} src={f} alt={`Foto ${i + 1} bij ${u.nummer}`} style={{ width: 56, height: 56, objectFit: 'cover', border: '1px solid #2c343c' }} />)}
            </div>
          )}
          <button onClick={() => opgelost(u.id)} aria-label={`${u.nummer} opgelost`}
            style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, minHeight: 52, border: 0, background: GROEN, color: '#0a0c0e', cursor: 'pointer', font: "700 15px 'Barlow Condensed',sans-serif", letterSpacing: '.08em', textTransform: 'uppercase' }}>
            {ms('check_box', 22)}Opgelost
          </button>
        </div>
      ))}
      {magLijst && stuk && lijst !== null && <div role="status" style={{ fontSize: 13, color: GOUD }}>Laatst bekende lijst: {stuk}</div>}
      {weg.length > 0 && <div role="status" style={{ fontSize: 13, color: GOUD }}>Afgevinkt, wacht op verbinding.</div>}
      {gemeld && !open && <div role="status" style={{ fontSize: 14, color: gemeld.includes('wacht') ? GOUD : GROEN }}>{gemeld}</div>}
      {fout && !open && <div role="alert" style={{ color: ROOD, fontSize: 14 }}>{fout}</div>}

      {!open ? (
        <button onClick={() => { setGemeld(null); setFout(null); setOpen({ locatie: positie, tekst: '', fotos: [] }); }}
          style={{ ...losknop, display: 'flex', alignItems: 'center', gap: 8, minHeight: 52, borderColor: GEEL }}>{ms('warning', 22, { color: GEEL })}Onveilige situatie melden</button>
      ) : (
        <form aria-label="Onveilige situatie melden" onSubmit={e => { e.preventDefault(); void melden(); }}
          style={{ border: `1px dashed ${GEEL}`, padding: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={{ ...KOP }}>Onveilige situatie melden</div>
          <input aria-label="Waar" value={open.locatie} maxLength={200} placeholder="Waar is het?"
            onChange={e => setOpen({ ...open, locatie: e.target.value })} style={veld} />
          <textarea aria-label="Wat is er onveilig" value={open.tekst} maxLength={2000} rows={3}
            placeholder="Wat is er onveilig? Bijv. glas op de vloer, nooduitgang geblokkeerd, kabel over de trap"
            onChange={e => setOpen({ ...open, tekst: e.target.value })} style={{ ...veld, resize: 'vertical' }} />
          <FotoKnop fotos={open.fotos} setFotos={f => setOpen({ ...open, fotos: f })} setFout={setFout} max={4} tekst="Foto maken" />
          {fout && <div role="alert" style={{ color: ROOD, fontSize: 14 }}>{fout}</div>}
          <div style={{ display: 'flex', gap: 6 }}>
            {(() => { const kan = !bezig && !!open.locatie.trim() && (!!open.tekst.trim() || open.fotos.length > 0); return (
              <button type="submit" disabled={!kan}
                style={{ flex: 1, minHeight: 52, border: 0, background: kan ? GEEL : '#5b646d', color: '#0a0c0e', cursor: 'pointer', font: '700 15px Barlow, sans-serif' }}>Naar de meldkamer</button>
            ); })()}
            <button type="button" onClick={() => setOpen(null)} style={losknop}>Annuleer</button>
          </div>
        </form>
      )}
    </section>
  );
}
