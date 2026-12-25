// Zoeken met AI in opgeslagen beeld (Boaz 24-12-2026; beeld_ai.py). Alleen bij een vermissing of
// incident, standaard uit per evenement. Geen gezichtsherkenning: de AI kijkt naar kleding en
// kenmerken. Elke treffer is goud (regel 4) tot een mens "klopt" of "klopt niet" zegt, en een
// beschrijving is een concept. Drie standen (regel 2): laden, leeg ("geen treffers" met wat dat
// betekent) en stuk (de reden in rood).
import { useCallback, useEffect, useMemo, useState, type CSSProperties } from 'react';
import { Link } from 'react-router-dom';
import { ApiFout } from './api';
import { beeld, type AiStand, type Bron, type Schatting, type Zoekopdracht, type ZoekVraag } from './beeld-api';
import { Afspelen } from './Beeld';
import { KOP } from './stijl';
import { useSessie } from '../sessie/sessie';

const paneel: CSSProperties = { border: '1px solid #232a31', background: '#0d1013', padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: 10, minWidth: 0 };
const invoer: CSSProperties = { background: '#0a0c0e', border: '1px solid #2c343c', color: '#e6e9ec', padding: '6px 8px', fontSize: 13, minWidth: 0, width: '100%', fontFamily: 'inherit' };
const knop = (sterk = false, kleur = '#f2b33d'): CSSProperties => ({
  background: sterk ? kleur : 'transparent', color: sterk ? '#0a0c0e' : '#e6e9ec', border: `1px solid ${sterk ? kleur : '#2c343c'}`,
  padding: '5px 10px', fontSize: 13, cursor: 'pointer', fontFamily: 'inherit', fontWeight: sterk ? 700 : 400,
});
const GOUD = '#f2b33d', ROOD = '#ff5f57', GROEN = '#4fd18b', GRIJS = '#8a949e';
const tijd = (iso: string) => new Date(iso).toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const lokaal = (d: Date) => {
  const t = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${t(d.getMonth() + 1)}-${t(d.getDate())}T${t(d.getHours())}:${t(d.getMinutes())}`;
};
const dollar = (x: number) => `$${x.toFixed(x < 1 ? 3 : 2).replace('.', ',')}`;
const LOOPT = ['beelden', 'kijkt'];

// Op de pagina Beeld zoek je; aan- en uitzetten gebeurt in Bediening (`bediening` = de link erheen).
export function BeeldAi({ pid, bronnen, bediening }: { pid: string; bronnen: Bron[]; bediening?: string }) {
  const beheerder = useSessie().gebruiker?.rollen.sak === 'beheerder';
  const [ai, setAi] = useState<AiStand | null>(null);
  const [lijst, setLijst] = useState<Zoekopdracht[] | null>(null);
  const [fout, setFout] = useState<string | null>(null);
  const laad = useCallback(() => beeld.zoekopdrachten(pid).then(x => { setLijst(x.zoekopdrachten); setAi(x.ai); setFout(null); })
    .catch((e: ApiFout) => setFout(e.message)), [pid]);
  const loopt = !!lijst?.some(z => LOOPT.includes(z.stand));
  useEffect(() => { laad(); const t = setInterval(laad, loopt ? 2500 : 10000); return () => clearInterval(t); }, [laad, loopt]);

  return (
    <section aria-label="Zoeken met AI" data-beeld-ai style={paneel}>
      <div style={KOP}>Zoeken met AI in opnames</div>
      {fout && <div role="alert" style={{ color: ROOD, fontSize: 12 }}>Zoeken met AI niet op te halen: {fout}</div>}
      {!ai && !fout && <div style={{ color: GRIJS, fontSize: 12 }}>Laden…</div>}
      {ai && (bediening
        ? <AiRegel ai={ai} bediening={bediening} />
        : <AanUit ai={ai} beheerder={beheerder} zet={aan => beeld.zetAi(pid, aan).then(setAi).catch((e: ApiFout) => setFout(e.message))} />)}
      {ai?.aan && ai.ingesteld && ai.opslag && <Vraag pid={pid} bronnen={bronnen} klaar={laad} />}
      {lijst && lijst.map(z => <Opdracht key={z.id} z={z} klaar={laad} />)}
    </section>
  );
}

function AiRegel({ ai, bediening }: { ai: AiStand; bediening: string }) {
  const naar = <Link to={bediening} style={{ color: GOUD }}>Bediening</Link>;
  if (!ai.aan) return <div data-ai="uit" style={{ fontSize: 13, color: GRIJS }}>Staat uit voor dit evenement. De beheerder zet het aan in {naar}.</div>;
  return (
    <div data-ai="aan" style={{ fontSize: 12, color: GRIJS, display: 'flex', flexDirection: 'column', gap: 4 }}>
      <span>Aan · {ai.model || 'geen model'} · deze maand {dollar(ai.maandKosten)} van ${ai.maandLimiet.toFixed(0)} · welke camera's meedoen zet je in {naar}</span>
      {!ai.ingesteld && <div role="alert" style={{ color: GOUD }}>Het taalmodel is niet ingesteld op Systeem: {ai.waarom}</div>}
      {!ai.opslag && <div role="alert" style={{ color: GOUD }}>Er is geen objectopslag gekoppeld, dus geen opgeslagen beeld om in te zoeken.</div>}
    </div>
  );
}

/** De schakelaar voor AI in beeld, voor Bediening. Drie standen: laden, aan/uit, stuk. */
export function AiSchakelaar({ pid }: { pid: string }) {
  const beheerder = useSessie().gebruiker?.rollen.sak === 'beheerder';
  const [ai, setAi] = useState<AiStand | null>(null);
  const [fout, setFout] = useState<string | null>(null);
  useEffect(() => { beeld.ai(pid).then(x => { setAi(x); setFout(null); }).catch((e: ApiFout) => setFout(e.message)); }, [pid]);
  if (fout) return <div role="alert" style={{ color: ROOD, fontSize: 13 }}>AI in beeld niet op te halen: {fout}</div>;
  if (!ai) return <div style={{ color: GRIJS, fontSize: 13 }}>Laden…</div>;
  return <AanUit ai={ai} beheerder={beheerder} zet={aan => beeld.zetAi(pid, aan).then(setAi).catch((e: ApiFout) => setFout(e.message))} />;
}

function AanUit({ ai, beheerder, zet }: { ai: AiStand; beheerder: boolean; zet: (aan: boolean) => void }) {
  const [zeker, setZeker] = useState(false);
  if (!ai.aan) return (
    <div data-ai="uit" style={{ fontSize: 13, color: GRIJS, display: 'flex', flexDirection: 'column', gap: 6 }}>
      <span>Staat uit voor dit evenement. Met AI zoek je bij een vermissing of incident in opgeslagen beeld op kleding en kenmerken, of laat je een stuk beschrijven voor het verslag. Geen gezichtsherkenning; een mens beoordeelt elke treffer.</span>
      {beheerder && (zeker
        ? <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <span style={{ flex: 1, color: '#e6e9ec' }}>Losse, verkleinde beelden van het gekozen tijdvak gaan dan naar {ai.model || 'het taalmodel van Systeem'}. Leg dat vast in de DPIA.</span>
          <button onClick={() => { zet(true); setZeker(false); }} style={knop(true)}>Zet AI in beeld aan</button>
          <button onClick={() => setZeker(false)} style={knop()}>Nee</button>
        </div>
        : <button onClick={() => setZeker(true)} style={{ ...knop(), alignSelf: 'flex-start' }}>Aanzetten…</button>)}
      {!beheerder && <span>Alleen de beheerder zet het aan.</span>}
    </div>
  );
  return (
    <div data-ai="aan" style={{ fontSize: 12, color: GRIJS, display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
      <span style={{ flex: 1 }}>Aan · {ai.model || 'geen model'} · deze maand {dollar(ai.maandKosten)} van ${ai.maandLimiet.toFixed(0)}</span>
      {beheerder && <button onClick={() => zet(false)} style={knop()}>Uitzetten</button>}
      {!ai.ingesteld && <div role="alert" style={{ width: '100%', color: GOUD }}>Het taalmodel is niet ingesteld op Systeem: {ai.waarom}</div>}
      {!ai.opslag && <div role="alert" style={{ width: '100%', color: GOUD }}>Er is geen objectopslag gekoppeld, dus geen opgeslagen beeld om in te zoeken.</div>}
    </div>
  );
}

function Vraag({ pid, bronnen, klaar }: { pid: string; bronnen: Bron[]; klaar: () => void }) {
  const [soort, setSoort] = useState<'zoek' | 'beschrijf' | 'gesproken'>('zoek');
  const [woorden, setWoorden] = useState('');
  const [reden, setReden] = useState<'vermissing' | 'incident'>('vermissing');
  const [tekst, setTekst] = useState('');
  const [kenmerk, setKenmerk] = useState<Record<string, string>>({});
  const zetKenmerk = (k: string, w: string) => setKenmerk(x => ({ ...x, [k]: w }));
  const [doel, setDoel] = useState<Doel>('persoon');
  const [kenteken, setKenteken] = useState('');
  const signalement = useMemo(() => signalementTekst(doel, kenmerk, tekst), [doel, kenmerk, tekst]);
  const [gekozen, setGekozen] = useState<Set<string>>(new Set());
  const nu = new Date();
  const [van, setVan] = useState(lokaal(new Date(nu.getTime() - 30 * 60_000)));
  const [tot, setTot] = useState(lokaal(nu));
  const [schatting, setSchatting] = useState<Schatting | null>(null);
  const [fout, setFout] = useState<string | null>(null);
  const [bezig, setBezig] = useState(false);
  const z: ZoekVraag | null = useMemo(() => {
    const ids = [...gekozen];
    if (!ids.length || !van || !tot) return null;
    return { soort, reden, vraag: soort === 'zoek' ? signalement : soort === 'gesproken' ? woorden : '', kenteken: soort === 'zoek' && doel === 'voertuig' ? kenteken : '', bronIds: soort === 'beschrijf' ? ids.slice(0, 1) : ids,
      van: new Date(van).toISOString(), tot: new Date(tot).toISOString() };
  }, [soort, reden, signalement, woorden, kenteken, doel, gekozen, van, tot]);
  useEffect(() => {
    setSchatting(null);
    if (!z) return;
    const t = setTimeout(() => beeld.schatting(pid, z).then(x => { setSchatting(x); setFout(null); }).catch((e: ApiFout) => setFout(e.message)), 400);
    return () => clearTimeout(t);
  }, [pid, z]);
  const kies = (id: string) => setGekozen(g => soort === 'beschrijf' ? new Set([id]) : new Set(g.has(id) ? [...g].filter(x => x !== id) : [...g, id]));
  const teVeel = !!schatting && (schatting.beelden > schatting.max || schatting.schatting > schatting.maandOver);
  return (
    <div data-ai-vraag style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: 13 }}>
      <div style={{ display: 'flex', gap: 6 }}>
        <select aria-label="Wat wil je" value={soort} onChange={e => { setSoort(e.target.value as 'zoek'); setGekozen(new Set()); if (e.target.value === 'beschrijf') setVan(lokaal(new Date(new Date(tot).getTime() - 2 * 60_000))); }} style={invoer}>
          <option value="zoek">Zoek in beeld: persoon, voertuig of plek</option>
          <option value="gesproken">Zoek op wat er gezegd wordt</option>
          <option value="beschrijf">Beschrijf een stuk (concept voor verslag)</option>
        </select>
        <select aria-label="Reden" value={reden} onChange={e => setReden(e.target.value as 'incident')} style={{ ...invoer, width: 140 }}>
          <option value="vermissing">Vermissing</option>
          <option value="incident">Incident</option>
        </select>
      </div>
      {soort === 'zoek' && (
        <fieldset data-signalement style={{ border: '1px solid #232a31', borderRadius: 6, padding: 8, margin: 0, display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: 6 }}>
          <legend style={{ fontSize: 12, color: GRIJS, padding: '0 4px' }}>Wat zoek je: vul in wat je weet, de rest leeg</legend>
          <div role="radiogroup" aria-label="Wat zoek je" style={{ gridColumn: '1 / -1', display: 'flex', gap: 12, flexWrap: 'wrap' }}>
            {(Object.keys(DOELEN) as Doel[]).map(d => (
              <label key={d} style={{ display: 'flex', gap: 5, alignItems: 'center', cursor: 'pointer' }}>
                <input type="radio" name="ai-doel" checked={doel === d} onChange={() => { setDoel(d); setKenmerk({}); }} />{DOELEN[d]}
              </label>))}
          </div>
          {doel === 'voertuig' && <input aria-label="Kenteken" placeholder="Kenteken of een deel, ? voor onbekend: 12-?B-3?" value={kenteken}
            onChange={e => setKenteken(e.target.value.toUpperCase().replace(/[^A-Z0-9?\- ]/g, '').slice(0, 12))} style={{ ...invoer, fontFamily: "'JetBrains Mono',monospace" }} />}
          {KENMERKEN[doel].map(k => k.keuzes
            ? <select key={k.id} aria-label={k.naam} value={kenmerk[k.id] ?? ''} onChange={e => zetKenmerk(k.id, e.target.value)} style={invoer}>
                <option value="">{k.naam}: onbekend</option>
                {k.keuzes.map(c => <option key={c} value={c}>{k.naam}: {c}</option>)}
              </select>
            : <input key={k.id} aria-label={k.naam} placeholder={k.voorbeeld} value={kenmerk[k.id] ?? ''} onChange={e => zetKenmerk(k.id, e.target.value)} style={invoer} />)}
          <textarea aria-label="Wie of wat zoek je" rows={2} value={tekst} onChange={e => setTekst(e.target.value)} style={{ ...invoer, gridColumn: '1 / -1' }}
            placeholder={VERDER[doel]} />
          <div style={{ gridColumn: '1 / -1', fontSize: 11, color: GRIJS }}>
            {doel === 'persoon' && 'Man of vrouw is een indruk: de AI laat een treffer daar nooit alleen van afhangen. Huidskleur en lengte zitten er bewust niet in. Geen gezichtsherkenning.'}
            {doel === 'voertuig' && 'Gericht zoeken op één voertuig, geen lijst van alle kentekens. Met een kenteken leest de AI de beelden op volle breedte (duurder); wat niet leesbaar is, staat als ? in de treffer.'}
            {doel === 'plek' && 'Een gebouw, bord, tent, ingang of ander herkenningspunt: om te zien welke camera waar stond en wanneer.'}
          </div>
        </fieldset>
      )}
      {soort === 'gesproken' && (<>
        <input aria-label="Welke woorden" value={woorden} onChange={e => setWoorden(e.target.value)} style={invoer}
          placeholder="Woorden of korte zinnen met komma's ertussen. Bijv.: hulp, mes, bel de politie" />
        <div style={{ fontSize: 11, color: GRIJS }}>
          Alleen camera's waar geluid mag, en alleen als wie zond de microfoon deelde. De spraakherkenner van Systeem schrijft het geluid één keer uit; het geluidsbestandje is daarna meteen weg. Letterlijk zoeken: luister zelf terug.
        </div>
      </>)}
      <div role="group" aria-label="Camera's" style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 12px' }}>
        {bronnen.length === 0 && <span style={{ color: GRIJS }}>Nog geen camera's bij dit evenement.</span>}
        {soort === 'gesproken' && bronnen.length > 0 && !bronnen.some(b => b.geluid) && <span style={{ color: GRIJS }}>Bij geen enkele camera van dit evenement mag geluid.</span>}
        {bronnen.filter(b => soort !== 'gesproken' || b.geluid).map(b => (
          <label key={b.id} style={{ display: 'flex', gap: 5, alignItems: 'center', cursor: 'pointer' }}>
            <input type={soort === 'beschrijf' ? 'radio' : 'checkbox'} name="ai-camera" checked={gekozen.has(b.id)} onChange={() => kies(b.id)} />{b.naam}
          </label>
        ))}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'auto 1fr auto 1fr', gap: 6, alignItems: 'center' }}>
        <span>Van</span><input aria-label="AI van" type="datetime-local" value={van} onChange={e => setVan(e.target.value)} style={invoer} />
        <span>Tot</span><input aria-label="AI tot" type="datetime-local" value={tot} onChange={e => setTot(e.target.value)} style={invoer} />
      </div>
      {schatting && <div data-ai-schatting style={{ fontSize: 12, color: teVeel ? ROOD : GRIJS }}>
        {schatting.beelden === 0 ? `Geen opgeslagen ${soort === 'gesproken' ? 'geluid' : 'beeld'} van die camera's in dat tijdvak.`
          : soort === 'gesproken' ? `${schatting.beelden} opnames van een minuut · ongeveer ${dollar(schatting.schatting)} met ${schatting.model} (al uitgeschreven kost niets) · deze maand nog ${dollar(schatting.maandOver)}`
          : `${schatting.beelden} beelden (elke ${soort === 'zoek' ? 5 : 2} s) · ongeveer ${dollar(schatting.schatting)} met ${schatting.model} · deze maand nog ${dollar(schatting.maandOver)}`}
        {schatting.beelden > schatting.max && ` · hooguit ${schatting.max} per keer: kies een korter tijdvak of minder camera's`}
      </div>}
      {fout && <div role="alert" style={{ fontSize: 12, color: ROOD }}>{fout}</div>}
      <button disabled={bezig || !z || !schatting || schatting.beelden === 0 || teVeel || (soort === 'zoek' && signalement.trim().length < 3 && kenteken.replace(/[?\- ]/g, '').length < 2) || (soort === 'gesproken' && woorden.trim().length < 2)}
        onClick={() => { if (!z) return; setBezig(true); beeld.zoeken(pid, z).then(() => { setFout(null); klaar(); }).catch((e: ApiFout) => setFout(e.message)).finally(() => setBezig(false)); }}
        style={{ ...knop(true), alignSelf: 'flex-start' }}>{soort === 'zoek' ? 'Zoek met AI' : soort === 'gesproken' ? 'Zoek in wat er gezegd wordt' : 'Beschrijf met AI'}</button>
    </div>
  );
}

const STAND: Record<Zoekopdracht['stand'], string> = {
  beelden: 'beeldserver leest beelden uit…', kijkt: 'AI kijkt…', klaar: 'klaar', mislukt: 'mislukt', limiet: 'maandlimiet bereikt', gestopt: 'gestopt',
};

function Opdracht({ z, klaar }: { z: Zoekopdracht; klaar: () => void }) {
  const loopt = LOOPT.includes(z.stand);
  const stuk = ['mislukt', 'limiet'].includes(z.stand);
  return (
    <div data-zoekopdracht={z.stand} data-soort={z.soort} style={{ borderTop: '1px solid #232a31', paddingTop: 8, display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13 }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'baseline' }}>
        <b style={{ flex: 1 }}>{z.soort === 'zoek' ? z.vraag : z.soort === 'gesproken' ? `Gezegd: ${z.vraag}` : 'Beschrijving'} <span style={{ color: GRIJS, fontWeight: 400 }}>· {z.reden} · {tijd(z.van)}–{tijd(z.tot)}</span></b>
        {loopt && <button onClick={() => beeld.stopZoeken(z.id).then(klaar)} style={knop()}>Stop</button>}
      </div>
      <div style={{ fontSize: 12, color: stuk ? ROOD : GRIJS }}>
        {z.soort === 'gesproken' && z.stand === 'kijkt' ? 'geluid wordt uitgeschreven…' : STAND[z.stand]}{loopt || z.stand === 'klaar' ? ` · ${z.gedaan} van ${z.beelden} ${z.soort === 'gesproken' ? 'opnames beluisterd' : 'beelden bekeken'}` : ''} · {dollar(z.kosten)}{z.door ? ` · ${z.door}` : ''}
        {z.fout && <div role="alert">{z.fout}</div>}
      </div>
      {z.soort === 'gesproken' && z.stand === 'klaar' && z.treffers.length === 0 && (
        <div data-treffers="leeg" style={{ fontSize: 12, color: GRIJS }}>Die woorden komen niet voor in wat er in {z.gedaan} opnames werd uitgeschreven. Een spraakherkenner mist woorden in lawaai: luister bij twijfel zelf terug.</div>
      )}
      {z.soort === 'zoek' && z.stand === 'klaar' && z.treffers.length === 0 && (
        <div data-treffers="leeg" style={{ fontSize: 12, color: GRIJS }}>Geen treffers in {z.gedaan} beelden. Dat zegt niet dat de persoon er niet was: de AI kan iets missen, en tussen twee beelden zit 5 seconden.</div>
      )}
      {z.treffers.length > 0 && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(190px, 1fr))', gap: 8 }}>
          {z.treffers.map(t => <TrefferKaart key={t.id} t={t} gesproken={z.soort === 'gesproken'} klaar={klaar} />)}
        </div>
      )}
      {z.beschrijving && z.beschrijving.length > 0 && (
        <div data-beschrijving style={{ border: `1px solid ${GOUD}`, padding: 8, display: 'flex', flexDirection: 'column', gap: 4 }}>
          <div style={{ color: GOUD, fontSize: 11, fontWeight: 700, letterSpacing: '.06em' }}>CONCEPT VAN DE AI · NOG NIET GECONTROLEERD</div>
          {z.beschrijving.map((r, i) => <div key={i}><span style={{ fontFamily: "'JetBrains Mono',monospace", color: GRIJS }}>{tijd(r.tijd)}</span> {r.tekst}</div>)}
          {z.twijfel && <div style={{ color: GRIJS, fontSize: 12 }}>Twijfel: {z.twijfel}</div>}
          <button onClick={() => navigator.clipboard?.writeText(z.beschrijving!.map(r => `${tijd(r.tijd)} ${r.tekst}`).join('\n'))} style={{ ...knop(), alignSelf: 'flex-start' }}>Kopieer</button>
        </div>
      )}
    </div>
  );
}

function TrefferKaart({ t, klaar, gesproken }: { t: Zoekopdracht['treffers'][number]; klaar: () => void; gesproken: boolean }) {
  const [fout, setFout] = useState(false);
  const [kijk, setKijk] = useState(false);
  const kleur = t.oordeel === 'klopt' ? GROEN : t.oordeel === 'klopt niet' ? GRIJS : GOUD;
  const zet = (o: 'klopt' | 'klopt niet' | null) => beeld.oordeel(t.id, o).then(klaar);
  return (
    <div data-treffer={t.oordeel ?? 'open'} style={{ border: `1px solid ${kleur}`, display: 'flex', flexDirection: 'column', fontSize: 12 }}>
      {kijk ? <Afspelen src={beeld.bekijk(t.opnameId)} opname={t.opnameId} bron={t.bronId} begin={t.opnameBegin} naam={`${t.bron}, ${tijd(t.opnameBegin)}`} />
        : gesproken ? null
        : fout ? <div style={{ aspectRatio: '16/9', display: 'grid', placeItems: 'center', color: GRIJS }}>Beeld niet te laden</div>
        : <img src={beeld.trefferBeeld(t.id)} alt={`Treffer ${t.bron} ${tijd(t.tijd)}`} onError={() => setFout(true)} style={{ width: '100%', aspectRatio: '16/9', objectFit: 'cover', background: '#000' }} />}
      <div style={{ padding: 6, display: 'flex', flexDirection: 'column', gap: 4 }}>
        <div><b>{t.bron}</b> · <span style={{ fontFamily: "'JetBrains Mono',monospace" }}>{tijd(t.tijd)}</span> · <span style={{ color: kleur }}>{t.oordeel ?? t.mate}</span></div>
        {t.waarom && <div style={{ color: GRIJS }}>{t.waarom}</div>}
        <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
          {t.oordeel
            ? <><span style={{ color: GRIJS, flex: 1 }}>{t.oordeelDoor}</span><button onClick={() => zet(null)} style={knop()}>Opnieuw</button></>
            : <><button onClick={() => zet('klopt')} style={knop(true, GROEN)}>Klopt</button><button onClick={() => zet('klopt niet')} style={knop()}>Klopt niet</button></>}
          <button onClick={() => setKijk(k => !k)} style={knop()}>{kijk ? 'Sluit' : gesproken ? 'Luister terug' : 'Bekijk die minuut'}</button>
        </div>
      </div>
    </div>
  );
}

// Signalement in vaste velden (Boaz 24-12-2026: haar, jas, schoenen, soort broek, outfit, man/vrouw,
// postuur; daarna ook voertuigen, kentekens, gebouwen). Geen huidskleur (bijzonder persoonsgegeven:
// eerst langs een privacyjurist) en geen lengte (Boaz denkt nog na hoe die te schatten). Wordt één
// leesbare tekst: die staat ook in het logboek. Een kenteken gaat apart mee (volle breedte).
type Doel = 'persoon' | 'voertuig' | 'plek';
const DOELEN: Record<Doel, string> = { persoon: 'Persoon', voertuig: 'Voertuig', plek: 'Gebouw of plek' };
const VERDER: Record<Doel, string> = {
  persoon: 'Verder: outfit, opvallend voorwerp, wat iemand bij zich had. Bijv.: geel festivalbandje, draagt een grote knuffel',
  voertuig: 'Verder: deuk, imperiaal, beschadiging, wie erin of eruit stapte',
  plek: 'Wat zoek je? Bijv.: de witte tent met het rode dak, het hek bij de zuidingang, het bord "Uitgang"',
};
type Kenmerk = { id: string; naam: string; keuzes?: string[]; voorbeeld?: string };
const KENMERKEN: Record<Doel, Kenmerk[]> = {
  persoon: [
    { id: 'indruk', naam: 'Indruk', keuzes: ['man', 'vrouw'] },
    { id: 'leeftijd', naam: 'Leeftijd', keuzes: ['kind', 'tiener', 'volwassene', 'oudere'] },
    { id: 'postuur', naam: 'Postuur', keuzes: ['slank', 'gemiddeld', 'fors'] },
    { id: 'haar', naam: 'Haar', voorbeeld: 'Haar: blond, lang, staart' },
    { id: 'boven', naam: 'Jas of bovenkleding', voorbeeld: 'Jas: rode regenjas' },
    { id: 'broek', naam: 'Broek', keuzes: ['spijkerbroek', 'trainingsbroek', 'korte broek', 'rok of jurk', 'nette broek', 'legging'] },
    { id: 'broekkleur', naam: 'Kleur broek', voorbeeld: 'Kleur broek: zwart' },
    { id: 'schoenen', naam: 'Schoenen', voorbeeld: 'Schoenen: witte sneakers' },
    { id: 'tas', naam: 'Tas of pet', voorbeeld: 'Tas/pet: blauwe rugzak' },
  ],
  voertuig: [
    { id: 'voertuig', naam: 'Soort voertuig', keuzes: ['personenauto', 'bestelbus', 'vrachtwagen', 'motor of scooter', 'fiets', 'busje of camper'] },
    { id: 'kleur', naam: 'Kleur', voorbeeld: 'Kleur: donkerblauw' },
    { id: 'merk', naam: 'Merk of model (indruk)', voorbeeld: 'Merk: Volkswagen Golf' },
    { id: 'opschrift', naam: 'Opschrift of sticker', voorbeeld: 'Opschrift: bedrijfsnaam op de zijkant' },
  ],
  plek: [],
};

export function signalementTekst(doel: Doel, k: Record<string, string>, verder: string): string {
  const delen = KENMERKEN[doel].filter(x => (k[x.id] ?? '').trim()).map(x => `${x.naam.toLowerCase()}: ${k[x.id].trim()}`);
  if (verder.trim()) delen.push(verder.trim());
  const tekst = delen.join('; ');
  return (doel === 'persoon' || !tekst ? tekst : `${DOELEN[doel].toLowerCase()}: ${tekst}`).slice(0, 600);
}
