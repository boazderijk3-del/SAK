// Publieke meldpagina. Opbouw en stijlen letterlijk uit
// docs/handoff/sak/specs/SAK Publiek melden Club HiFi.md (bindend); gedrag uit
// docs/handoff/sak/09-publieke-meldpagina.md en de logica van het prototype.
// Kleuren, naam, plekken en kaartmidden komen uit het thema van de opdrachtgever.
import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { PinKiezer, type Geo } from './PinKiezer';
import { uuid7 } from './uuid7';
import { MelderGesprek, bewaarSleutel, bewaardeSleutel } from './Gesprek';

type Thema = {
  naam: string;
  kleur: { primair: string; inkt: string; tekst2: string; hulp: string; vlak: string; rand: string; uit: string };
  verloop: string;
  kopKleur: string;
  toon112: boolean;
  plekken: string[];
  /** Optioneel: wie de meldingen aanneemt. Niet in de spec; toegevoegd voor Sine Regno (Boaz, 08-12-2026). */
  beveiliging?: string;
  /** Optioneel: welke plekken de melder kan kiezen. Zonder: allebei. Minerva bij
      Sine Regno alleen 'onderweg': de pagina is daar voor de buurt (Boaz, 18-12-2026). */
  plaatsen?: Plaats[];
  /** Optioneel: welke soorten de pagina toont, in deze volgorde. Zonder: alle acht. */
  soorten?: string[];
  /** Optioneel: waar de melder terecht kan voor wat deze pagina niet aanneemt. */
  verwijzing?: { tekst: string; url: string };
  kaartMidden: Geo;
  bewaartermijn: string;
};
type Plaats = 'club' | 'onderweg';
type PaginaData = { project: string; opdrachtgever: string; thema: Thema; logo: string | null; sfeerfoto: string | null };

// [sub, icoon, titel, voorbeeld] — volgorde, iconen en teksten uit het prototype.
const SOORTEN: [string, string, string, string][] = [
  ['Lastiggevallen', 'front_hand', 'Lastiggevallen of ongewenst aangeraakt', 'Iemand blijft aandringen, komt te dichtbij of raakt je aan zonder dat je dat wilt'],
  ['Nageroepen of gevolgd', 'directions_walk', 'Nageroepen of gevolgd', 'Iemand roept of fluit je na, of loopt je achterna'],
  ['Iets in een drankje', 'local_bar', 'Iets in een drankje', 'Je denkt dat er iets in jouw drankje of dat van een ander is gedaan'],
  ['Ruzie of agressie', 'sports_mma', 'Ruzie of agressie', 'Een ruzie die uit de hand loopt, iemand die dreigt of duwt'],
  ['Onwel', 'medical_services', 'Iemand is onwel', 'Flauwgevallen, te veel gedronken of gewond'],
  ['Onveilige situatie', 'warning', 'Onveilige situatie', 'Glas op de vloer, een geblokkeerde uitgang, het wordt te druk'],
  ['Overlast in de buurt', 'home', 'Overlast in de buurt', 'Kots, glas of lawaai op straat, bijvoorbeeld na een feest'],
  ['Iets anders', 'flag', 'Iets anders', 'Je weet niet goed wat het is, maar het voelt niet goed'],
];

const ms = (size: number, extra: CSSProperties = {}): CSSProperties =>
  ({ fontFamily: "'Material Symbols Sharp'", fontSize: size, lineHeight: 1, fontFeatureSettings: "'liga'", ...extra });

function padUitUrl(): [string, string] | null {
  const d = location.pathname.split('/').filter(Boolean);
  return d.length === 2 ? [d[0], d[1]] : null;
}

/** Verklein tot max 1100 px (09-…), jpeg. */
function verklein(f: File, max = 1100): Promise<string> {
  return new Promise((res, rej) => {
    const fr = new FileReader();
    fr.onerror = rej;
    fr.onload = () => {
      const img = new Image();
      img.onerror = rej;
      img.onload = () => {
        const k = Math.min(1, max / Math.max(img.width, img.height));
        const c = document.createElement('canvas');
        c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
        c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
        res(c.toDataURL('image/jpeg', 0.82));
      };
      img.src = fr.result as string;
    };
    fr.readAsDataURL(f);
  });
}

export function Pagina() {
  const [data, setData] = useState<PaginaData | null>(null);
  const [laadFout, setLaadFout] = useState<string | null>(null);

  useEffect(() => {
    const p = padUitUrl();
    if (!p) { setLaadFout('Deze meldpagina bestaat niet.'); return; }
    fetch(`/api/publiek/${p[0]}/${p[1]}`)
      .then(async r => {
        if (r.ok) return r.json();
        const d = await r.json().catch(() => null);
        throw new Error(d?.detail?.fout ?? 'storing');
      })
      .then((d: PaginaData) => { setData(d); document.title = `Melden · ${d.thema.naam}`; })
      // Een storing ziet er niet uit als een lege pagina (regel 2).
      .catch((e: Error) => setLaadFout(e.message === 'storing' || e.message.startsWith('Failed')
        ? 'De meldpagina kan nu niet worden geladen. Probeer het zo opnieuw. Voel je je niet veilig? Loop naar de beveiliging of de bar.'
        : e.message));
  }, []);

  if (laadFout) return <Melding tekst={laadFout} />;
  if (!data) return null;
  return <Formulier d={data} />;
}

function Melding({ tekst }: { tekst: string }) {
  return (
    <div style={{ maxWidth: 480, margin: '0 auto', padding: '48px 20px', fontSize: 17, lineHeight: 1.5, color: '#1d2b4a' }} role="alert">
      {tekst}
    </div>
  );
}

function Kopje({ children }: { children: ReactNode }) {
  return (
    <div style={{ display: 'flex', alignItems: 'stretch', gap: 10 }}>
      <span style={{ width: 6, background: 'var(--primair)' }} />
      <span style={{ font: '700 20px Ubuntu,sans-serif', textTransform: 'uppercase' }}>{children}</span>
    </div>
  );
}

// width/minWidth: niet in de spec, wel nodig. Zonder krijgt een <input> zijn
// standaardbreedte (size=20) en duwt hij in het raster naast "Voornaam" de
// pagina op een telefoon van 402 breed horizontaal uit beeld.
const invoer: CSSProperties = {
  width: '100%', minWidth: 0,
  minHeight: 52, border: '2px solid var(--rand)', background: '#fff', color: 'var(--inkt)', padding: '10px 12px', fontSize: 16,
};

function Formulier({ d }: { d: PaginaData }) {
  const t = d.thema, k = t.kleur;
  const clubName = t.naam;
  const NAVY = k.inkt, BLUE = k.primair, LINE = k.rand;
  const plaatsen: Plaats[] = t.plaatsen?.length ? t.plaatsen : ['club', 'onderweg'];
  // Alleen de buurt: geen keuze "In de club", en geen tekst die naar de bar verwijst.
  const buurt = !plaatsen.includes('club');
  const soorten = t.soorten?.length
    ? t.soorten.map(v => SOORTEN.find(s => s[0] === v)).filter(Boolean) as typeof SOORTEN
    : SOORTEN;
  const pick = (on: boolean, a?: string) => ({ bg: on ? a || NAVY : '#fff', fg: on ? '#fff' : NAVY, bd: on ? a || NAVY : LINE });

  const [id, setId] = useState(uuid7);
  const [type, setType] = useState('');
  const [place, setPlace] = useState<Plaats>(plaatsen[0]);
  const [loc, setLoc] = useState('');
  const [geo, setGeo] = useState<Geo | null>(null);
  const [gpsErr, setGpsErr] = useState('');
  const [when, setWhen] = useState<'nu' | 'vannacht' | 'anders'>('nu');
  const [date, setDate] = useState('');
  const [text, setText] = useState('');
  const [photos, setPhotos] = useState<string[]>([]);
  const [contact, setContact] = useState(true);   // "Ja, neem contact op" is standaard gekozen
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [done, setDone] = useState<string | null>(null);
  // Chat na het melden: de sleutel staat alleen op deze telefoon (Gesprek.tsx).
  const [gesprek, setGesprek] = useState<{ sleutel: string; nummer: string } | null>(bewaardeSleutel);
  const [gesprekOpen, setGesprekOpen] = useState(false);
  const [doneRoute, setDoneRoute] = useState(false);
  const [doneContact, setDoneContact] = useState(true);
  const [tried, setTried] = useState(false);
  const [bezig, setBezig] = useState(false);
  const [verzendFout, setVerzendFout] = useState('');

  const miss = [
    !type && 'wat er is gebeurd',
    place === 'onderweg' && !geo && !loc.trim() && 'waar het was',
    place === 'onderweg' && when === 'anders' && !date && 'de datum',
    !(text.trim() || photos.length) && 'wat je zag (of een foto)',
    contact && !phone.trim() && 'je 06-nummer',
  ].filter(Boolean) as string[];
  const ok = !miss.length;

  function useGps() {
    if (!navigator.geolocation) { setGpsErr('Locatie is niet beschikbaar. Tik op de kaart.'); return; }
    navigator.geolocation.getCurrentPosition(
      p => { setGeo({ lat: p.coords.latitude, lng: p.coords.longitude }); setGpsErr(''); },
      () => setGpsErr('Geen toegang tot je locatie. Tik op de kaart.'),
      { enableHighAccuracy: true, timeout: 8000 });
  }

  async function send() {
    if (!ok) { setTried(true); return; }
    if (bezig) return;
    setBezig(true); setVerzendFout('');
    try {
      const r = await fetch(`/api/publiek/${location.pathname.split('/').filter(Boolean).join('/')}/melding`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id, sub: type, plaats: place, locatie: loc, geo: place === 'onderweg' ? geo : null,
          wanneer: when, datum: date, tekst: text, fotos: photos,
          contact: contact ? { anon: false, naam: name, telefoon: phone } : { anon: true },
        }),
      });
      const j = await r.json().catch(() => null);
      if (!r.ok) {
        setVerzendFout(j?.detail?.fout ?? 'Versturen lukte niet. Probeer het opnieuw.');
        return;
      }
      setDone(j.nummer); setDoneRoute(place === 'onderweg'); setDoneContact(contact); setTried(false);
      if (j.gesprek) { bewaarSleutel(j.gesprek, j.nummer); setGesprek({ sleutel: j.gesprek, nummer: j.nummer }); }
      window.scrollTo(0, 0);
    } catch {
      // Netwerk weg. De melding is NIET verstuurd en dat moet de melder weten.
      // Opnieuw drukken stuurt hetzelfde id: geen dubbele melding.
      setVerzendFout('Versturen lukte niet: geen verbinding. Je melding staat er nog. Probeer het opnieuw zodra je bereik hebt.');
    } finally {
      setBezig(false);
    }
  }

  function again() {
    setId(uuid7()); setType(''); setPlace(plaatsen[0]); setLoc(''); setGeo(null); setWhen('nu'); setDate(''); setText(''); setPhotos([]);
    setDone(null); setTried(false); setVerzendFout('');
  }

  const vars = {
    '--primair': k.primair, '--inkt': k.inkt, '--tekst2': k.tekst2, '--hulp': k.hulp,
    '--vlak': k.vlak, '--rand': k.rand,
  } as CSSProperties;

  const after = [
    { icon: 'visibility', text: 'De beveiliging heeft je melding binnen en kijkt wat er nodig is.' },
    doneContact
      ? { icon: 'call', text: 'Hebben we nog vragen? Dan nemen we contact met je op via het nummer dat je gaf, of via de chat hieronder.' }
      : { icon: 'visibility_off', text: gesprek ? 'Je hebt anoniem gemeld. We kunnen je niet terugbellen, maar je kunt hieronder wel met ons chatten.' : 'Je hebt anoniem gemeld. We kunnen je daarom niet terugbellen.' },
    doneRoute
      ? { icon: 'map', text: 'Je melding telt anoniem mee op de meldkaart. Zo ziet iedereen welke plekken je beter kunt mijden.' }
      : { icon: 'shield', text: 'Ben je nog in de club en voel je je niet veilig? Loop naar de beveiliging of de bar.' },
  ];
  const privacy = [
    { icon: 'lock', text: t.beveiliging ? `Alleen ${t.beveiliging}, de beveiliging van ${clubName}, ziet je melding en je gegevens.` : `Alleen de beveiliging van ${clubName} ziet je melding en je gegevens.` },
    { icon: 'visibility_off', text: 'Anoniem melden? Dan slaan we geen naam, nummer of locatie van je telefoon op.' },
    { icon: 'map', text: 'Op de openbare meldkaart staat nooit je precieze plek. Meldingen worden samengevoegd per blok van ongeveer 150 meter en pas getoond vanaf 3 meldingen.' },
    { icon: 'schedule', text: `Na ${t.bewaartermijn} halen we je naam en nummer van de melding en uit de chat. Het rapport van de beveiliging bewaren we zoals de wet dat vraagt; de melding zelf gebruiken we voor statistiek en om van te leren.` },
  ];

  return (
    <div style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column', background: '#fff', color: NAVY, ...vars }}>
      {/* Kop */}
      <div style={{ position: 'relative', height: 400, overflow: 'hidden', background: t.kopKleur, flex: 'none' }}>
        {d.sfeerfoto && <img src={d.sfeerfoto} alt="" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover' }} />}
        <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none', background: `linear-gradient(${t.verloop})` }} />
        <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none', background: 'rgba(220,228,238,.55)', clipPath: 'polygon(0 72%,22% 92%,48% 74%,86% 52%,100% 64%,100% 100%,0 100%)' }} />
        <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none', background: '#fff', clipPath: 'polygon(0 100%,38% 84%,66% 94%,100% 82%,100% 100%)' }} />
        <div style={{ position: 'relative', maxWidth: 480, margin: '0 auto', padding: '18px 20px 0', display: 'flex', flexDirection: 'column', gap: 56 }}>
          {d.logo
            ? <img src={d.logo} alt={clubName} style={{ width: 100, height: 64, objectFit: 'contain', flex: 'none', alignSelf: 'flex-start' }} />
            : <div style={{ width: 100, height: 64, flex: 'none' }} />}
          <div style={{ display: 'flex', gap: 18, pointerEvents: 'none' }}>
            <div style={{ width: 10, background: '#fff', flex: 'none' }} />
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, minWidth: 0 }}>
              <h1 style={{ margin: 0, font: '700 54px/0.95 Ubuntu,sans-serif', color: '#fff', textTransform: 'uppercase', letterSpacing: '-.01em', textShadow: '4px 4px 0 #14161c' }}>{clubName}</h1>
              <div style={{ font: '700 22px/1.12 Ubuntu,sans-serif', color: '#fff', textTransform: 'uppercase', textWrap: 'balance', textShadow: '2px 2px 0 rgba(20,22,28,.55)' } as CSSProperties}>
                Voelt iets niet goed? Laat het ons weten.
              </div>
            </div>
          </div>
        </div>
      </div>

      <div style={{ width: '100%', maxWidth: 480, margin: '0 auto', padding: '4px 20px 48px', display: 'flex', flexDirection: 'column', gap: 30 }}>
        <div style={{ fontSize: 17, lineHeight: 1.5, color: k.tekst2, textWrap: 'pretty' } as CSSProperties}>
          {buurt
            ? <>Op straat of bij jou in de buurt van {clubName}: als iets niet klopt, willen we het weten. Ook als het klein lijkt.</>
            : <>In de club, onderweg naar huis of bij jou in de buurt: als iets niet klopt, willen we het weten. Ook als het klein lijkt.</>} {t.beveiliging
            ? <>Je melding gaat direct naar de beveiliging van {t.beveiliging}, die hier vanavond rondloopt.</>
            : <>De crew van {clubName} leest elke melding.</>}
        </div>

        {!done && gesprek && (gesprekOpen
          ? <MelderGesprek key={gesprek.sleutel} sleutel={gesprek.sleutel} k={k} beveiliging={t.beveiliging} />
          : (
            <button onClick={() => setGesprekOpen(true)}
              style={{ display: 'flex', alignItems: 'center', gap: 12, padding: 14, border: `2px solid ${NAVY}`, background: '#fff', color: NAVY, cursor: 'pointer', fontSize: 16, textAlign: 'left' }}>
              <span aria-hidden="true" style={ms(24, { color: BLUE })}>forum</span>
              <span style={{ flex: 1 }}>Verder met je gesprek over melding {gesprek.nummer}</span>
              <span aria-hidden="true" style={ms(22)}>chevron_right</span>
            </button>
          ))}

        {t.toon112 && <Bel112 />}

        {t.verwijzing && <Verwijzing v={t.verwijzing} buurt={buurt} />}

        {!done && <>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <Kopje>Zo werkt het</Kopje>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
              {[
                ['1', 'Jij meldt het', buurt
                  ? 'Klopt er iets niet op straat of bij jou in de buurt, of geeft iets je een vervelend gevoel? Meld het, ook als het klein lijkt.'
                  : 'Klopt er iets niet of geeft iets je een vervelend gevoel? Meld het, in de club of onderweg naar huis. Voel je je op dit moment niet veilig? Loop dan naar de beveiliging of de bar.'],
                ['2', 'Wij kijken wat er nodig is', 'We bekijken wat er nodig is om jou te helpen, of om te voorkomen dat het nog eens gebeurt.'],
                ['3', 'Er komt actie', 'De beveiliging grijpt in, we houden een plek of persoon extra in de gaten, of we zorgen ervoor dat het de volgende keer niet meer gebeurt.'],
              ].map(([n, kop, tekst]) => (
                <div key={n} style={{ display: 'flex', gap: 16, padding: 16, background: k.vlak }}>
                  <span style={{ font: '700 34px/1 Ubuntu,sans-serif', color: BLUE, width: 24, flex: 'none' }}>{n}</span>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                    <span style={{ fontSize: 16, fontWeight: 700 }}>{kop}</span>
                    <span style={{ fontSize: 14, lineHeight: 1.45, color: k.tekst2 }}>{tekst}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 28 }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <Kopje>Wat is er gebeurd?</Kopje>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {soorten.map(([v, icon, label, example]) => {
                  const on = type === v, c = pick(on, BLUE);
                  return (
                    <button key={v} aria-pressed={on} onClick={() => setType(v)}
                      style={{ minHeight: 64, display: 'flex', alignItems: 'center', gap: 14, border: `2px solid ${c.bd}`, background: c.bg, color: c.fg, padding: '10px 14px', cursor: 'pointer', textAlign: 'left' }}>
                      <span aria-hidden="true" style={ms(28, { flex: 'none' })}>{icon}</span>
                      <span style={{ display: 'flex', flexDirection: 'column', gap: 3, minWidth: 0 }}>
                        <span style={{ fontSize: 16, fontWeight: 700 }}>{label}</span>
                        <span style={{ fontSize: 13, lineHeight: 1.35, color: on ? '#dbe6f5' : k.hulp }}>{example}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
              {!buurt && <div style={{ fontSize: 13, lineHeight: 1.45, color: k.hulp }}>
                Jas kwijt of een vraag over de muziek? Daarvoor kun je terecht bij de garderobe of de bar.
              </div>}
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <Kopje>Waar was het?</Kopje>
              {plaatsen.length > 1 && <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                {([['club', 'nightlife', 'In de club'], ['onderweg', 'directions_walk', 'Op straat']] as const).filter(([v]) => plaatsen.includes(v)).map(([v, icon, label]) => {
                  const c = pick(place === v);
                  return (
                    <button key={v} aria-pressed={place === v} onClick={() => { setPlace(v); setLoc(''); }}
                      style={{ minHeight: 56, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, border: `2px solid ${c.bd}`, background: c.bg, color: c.fg, cursor: 'pointer', fontSize: 15, fontWeight: 700 }}>
                      <span aria-hidden="true" style={ms(22)}>{icon}</span>{label}
                    </button>
                  );
                })}
              </div>}
              {place === 'club' && <>
                {/* Tot acht plekken als knoppen (spec). Meer past niet op een telefoon
                    zonder eindeloos scrollen: dan een keuzelijst, in de volgorde van de klant. */}
                {t.plekken.length > 8 ? (
                  <select aria-label="Plek" value={t.plekken.includes(loc) ? loc : ''} onChange={e => setLoc(e.target.value)}
                    style={{ ...invoer, minHeight: 48, fontWeight: t.plekken.includes(loc) ? 700 : 400, color: t.plekken.includes(loc) ? k.inkt : k.hulp }}>
                    <option value="">Kies de plek</option>
                    {t.plekken.map(l => <option key={l} value={l}>{l}</option>)}
                  </select>
                ) : <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  {t.plekken.map(l => {
                    const c = pick(loc === l, BLUE);
                    return (
                      <button key={l} aria-pressed={loc === l} onClick={() => setLoc(loc === l ? '' : l)}
                        style={{ minHeight: 44, padding: '0 14px', border: `2px solid ${c.bd}`, background: c.bg, color: c.fg, cursor: 'pointer', fontSize: 14, fontWeight: 500 }}>{l}</button>
                    );
                  })}
                </div>}
                <input value={t.plekken.length > 8 && t.plekken.includes(loc) ? '' : loc} onChange={e => setLoc(e.target.value)} placeholder="Of beschrijf de plek" style={invoer} />
              </>}
              {place === 'onderweg' && <>
                {/* Audit 11 (Boaz, 10-12-2026): buiten de feestlocatie wél 112, binnen loopt het via de beveiliging. */}
                {!t.toon112 && <Bel112 />}
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <div style={{ fontSize: 14, lineHeight: 1.45, color: k.tekst2 }}>Tik op de kaart waar het gebeurde. Ongeveer is goed genoeg.</div>
                  <PinKiezer midden={t.kaartMidden} geo={geo} kleur={BLUE} onKies={g => { setGeo(g); setGpsErr(''); }} />
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                    <button onClick={useGps}
                      style={{ minHeight: 44, display: 'flex', alignItems: 'center', gap: 6, padding: '0 14px', border: `2px solid ${NAVY}`, background: '#fff', color: NAVY, cursor: 'pointer', fontSize: 14, fontWeight: 700 }}>
                      <span aria-hidden="true" style={ms(20)}>my_location</span>Ik ben er nu
                    </button>
                    <span style={{ fontSize: 13, color: gpsErr ? '#b23a3a' : geo ? '#2c7a4b' : k.hulp }}>
                      {gpsErr || (geo ? 'Plek gekozen' : 'Nog geen plek gekozen')}
                    </span>
                  </div>
                  <input value={loc} onChange={e => setLoc(e.target.value)} placeholder="Straat of herkenningspunt (mag)" style={invoer} />
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8, paddingTop: 8 }}>
                  <span style={{ fontSize: 15, fontWeight: 700 }}>Wanneer?</span>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,minmax(0,1fr))', gap: 6 }}>
                    {([['nu', 'Net'], ['vannacht', 'Eerder vannacht'], ['anders', 'Andere dag']] as const).map(([v, label]) => {
                      const c = pick(when === v, BLUE);
                      return (
                        <button key={v} aria-pressed={when === v} onClick={() => setWhen(v)}
                          style={{ minHeight: 48, border: `2px solid ${c.bd}`, background: c.bg, color: c.fg, cursor: 'pointer', fontSize: 14, fontWeight: 500 }}>{label}</button>
                      );
                    })}
                  </div>
                  {when === 'anders' && <input type="date" value={date} onChange={e => setDate(e.target.value)} style={invoer} />}
                </div>
              </>}
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <Kopje>Vertel wat je zag</Kopje>
              <textarea value={text} onChange={e => setText(e.target.value)} rows={4}
                placeholder="Wat gebeurde er? Hoe zag de persoon eruit, en welke kant ging hij of zij op?"
                style={{ border: '2px solid var(--rand)', background: '#fff', color: NAVY, padding: '10px 12px', fontSize: 16, lineHeight: 1.4, resize: 'vertical' }} />
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                {photos.map((src, i) => <img key={i} src={src} alt="" style={{ width: 48, height: 48, objectFit: 'cover', border: `2px solid ${LINE}` }} />)}
                <label style={{ minHeight: 48, display: 'flex', alignItems: 'center', gap: 8, border: '2px solid var(--rand)', background: '#fff', padding: '0 16px', cursor: 'pointer', fontSize: 14, fontWeight: 500 }}>
                  <input type="file" accept="image/*" capture="environment" multiple style={{ display: 'none' }}
                    onChange={e => {
                      const fs = Array.from(e.target.files ?? []); e.target.value = '';
                      Promise.all(fs.map(f => verklein(f))).then(src => setPhotos(p => [...p, ...src].slice(0, 6)));
                    }} />
                  <span aria-hidden="true" style={ms(22)}>photo_camera</span>
                  Foto toevoegen (mag)
                </label>
              </div>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <Kopje>Mogen we je nog iets vragen?</Kopje>
              <div style={{ fontSize: 14, lineHeight: 1.5, color: k.tekst2 }}>
                Soms hebben we nog vragen over een melding. Met je gegevens kunnen we contact met je opnemen. Zonder gegevens kan dat niet, maar je melding telt natuurlijk wel mee.
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                {([[true, 'Ja, neem contact op'], [false, 'Liever anoniem']] as const).map(([v, label]) => {
                  const c = pick(contact === v);
                  return (
                    <button key={label} aria-pressed={contact === v} onClick={() => setContact(v)}
                      style={{ minHeight: 52, border: `2px solid ${c.bd}`, background: c.bg, color: c.fg, cursor: 'pointer', fontSize: 15, fontWeight: 700 }}>{label}</button>
                  );
                })}
              </div>
              {contact && <>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.3fr', gap: 8 }}>
                  <input value={name} onChange={e => setName(e.target.value)} placeholder="Voornaam" style={invoer} />
                  <input value={phone} onChange={e => setPhone(e.target.value)} type="tel" placeholder="06-nummer" style={invoer} />
                </div>
                <div style={{ fontSize: 13, color: k.hulp }}>Alleen de beveiliging ziet je gegevens. We gebruiken ze alleen voor deze melding.</div>
              </>}
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <button onClick={send} disabled={bezig}
                style={{ minHeight: 62, border: 0, background: ok ? BLUE : k.uit, color: '#fff', cursor: 'pointer', font: '700 20px Ubuntu,sans-serif', textTransform: 'uppercase', boxShadow: '4px 4px 0 #14161c' }}>
                Melding versturen
              </button>
              {!ok && tried && (
                <div style={{ fontSize: 13, color: k.hulp, textAlign: 'center', paddingTop: 6 }}>{'Vul nog in: ' + miss.join(', ') + '.'}</div>
              )}
              {verzendFout && (
                <div role="alert" style={{ fontSize: 14, color: '#b23a3a', textAlign: 'center', paddingTop: 6 }}>{verzendFout}</div>
              )}
            </div>
          </div>
        </>}

        {done && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
            <div style={{ display: 'flex', gap: 16, paddingTop: 6 }}>
              <div style={{ width: 10, background: BLUE, flex: 'none' }} />
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <div style={{ font: '700 32px/1 Ubuntu,sans-serif', textTransform: 'uppercase', textWrap: 'balance' } as CSSProperties}>Dankjewel voor je melding</div>
                <div style={{ font: '500 14px Ubuntu,sans-serif', letterSpacing: '.06em', textTransform: 'uppercase', color: k.hulp }}>Meldnummer {done}</div>
              </div>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', background: k.vlak }}>
              {after.map(a => (
                <div key={a.icon} style={{ display: 'flex', gap: 12, padding: 14, borderBottom: '2px solid #fff' }}>
                  <span aria-hidden="true" style={ms(22, { color: BLUE, flex: 'none' })}>{a.icon}</span>
                  <span style={{ fontSize: 15, lineHeight: 1.45 }}>{a.text}</span>
                </div>
              ))}
            </div>
            {gesprek && <MelderGesprek key={gesprek.sleutel} sleutel={gesprek.sleutel} k={k} beveiliging={t.beveiliging} />}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr', gap: 8 }}>
              {/* "Bekijk de meldkaart" komt terug zodra de meldkaart er is (M3c). */}
              <button onClick={again}
                style={{ minHeight: 52, padding: '0 12px', border: `2px solid ${NAVY}`, background: 'transparent', color: NAVY, cursor: 'pointer', fontSize: 14, fontWeight: 700, textTransform: 'uppercase' }}>
                Nog iets melden
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Voet */}
      <div style={{ marginTop: 'auto', position: 'relative', background: NAVY, color: '#fff', padding: '60px 0 36px', clipPath: 'polygon(0 22px,34% 0,72% 30px,100% 8px,100% 100%,0 100%)' }}>
        <div style={{ maxWidth: 480, margin: '0 auto', padding: '0 20px', display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ font: '700 18px Ubuntu,sans-serif', textTransform: 'uppercase' }}>Wat we met je melding doen</div>
          {privacy.map(p => (
            <div key={p.icon} style={{ display: 'flex', gap: 10, fontSize: 14, lineHeight: 1.5, color: '#d3dae6' }}>
              <span aria-hidden="true" style={ms(18, { lineHeight: 1.3, color: '#7fd3d6', flex: 'none' })}>{p.icon}</span>
              <span>{p.text}</span>
            </div>
          ))}
          <div style={{ fontSize: 12, color: '#8b97ab', lineHeight: 1.5, paddingTop: 12 }}>{t.beveiliging ? <>Beveiliging: {t.beveiliging}, voor {clubName}.</> : <>Beveiliging van {clubName}.</>} Meldingen worden verwerkt met SAK.</div>
        </div>
      </div>
    </div>
  );
}

// Verwijzing naar een andere meldplek (Minerva, 18-12-2026: de QR van deze
// pagina gaat alleen naar buurtbewoners; de rest via veiliguit-veiligthuis.nl).
// Een gewone link, geen knop.
function Verwijzing({ v, buurt }: { v: { tekst: string; url: string }; buurt: boolean }) {
  return (
    <div data-verwijzing style={{ display: 'flex', alignItems: 'flex-start', gap: 12, padding: 14, background: 'var(--vlak)', fontSize: 15, lineHeight: 1.45 }}>
      <span aria-hidden="true" style={ms(24, { color: 'var(--primair)', flex: 'none' })}>info</span>
      <span>
        {buurt ? 'Deze meldpagina is voor de buurt. ' : ''}Wil je iets anders melden? Dat kan op{' '}
        <a href={v.url} style={{ color: 'var(--inkt)', fontWeight: 700 }}>{v.tekst}</a>.
      </span>
    </div>
  );
}

// PU2: tel:112-link, stijl uit specs/SAK Publiek melden.md (de neutrale versie heeft hem).
// Met toon112 = true altijd onder de intro; anders alleen bij een melding op straat
// (Boaz: niet elke dronken student hoeft binnen een ambulance te bellen, de beveiliging is er).
function Bel112() {
  return (
    <a href="tel:112" data-bel112 style={{ display: 'flex', alignItems: 'center', gap: 12, padding: 14, background: '#16191c', color: '#fff', textDecoration: 'none', fontSize: 16 }}>
      <span aria-hidden="true" style={ms(26, { color: '#ff6b5e' })}>call</span>
      <span style={{ flex: 1 }}>Levensgevaar? Bel eerst <strong>112</strong>.</span>
      <span aria-hidden="true" style={ms(22, { color: '#8a8f94' })}>chevron_right</span>
    </a>
  );
}
