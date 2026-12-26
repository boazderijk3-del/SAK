// Vaste camera's via het camerakastje (Boaz 26-12-2026: "alle informatie en tokens invullen bij camera
// toevoegen en geeft die dan ook alle informatie terug om alles in te kunnen stellen"; camera_kastje.py).
// Een Reolink of andere IP-camera zendt niet zelf naar buiten: het kastje op locatie leest hem op het
// netwerk ter plekke en stuurt het beeld versleuteld door. Hier: alles invullen, dan per merk wat je in
// de camera aanzet, het kastje klaarzetten, en "Test verbinding".
import { useCallback, useEffect, useState, type CSSProperties } from 'react';
import { ApiFout } from './api';
import { beeld, type Bron, type Kastje, type Kastjes, type Merk, type NieuwKastje } from './beeld-api';
import { KOP } from './stijl';

const GOUD = '#f2b33d', ROOD = '#ff5f57', GROEN = '#4fd18b', GRIJS = '#8a949e';
const invoer: CSSProperties = { background: '#0a0c0e', border: '1px solid #2c343c', color: '#e6e9ec', padding: '6px 8px', fontSize: 13, minWidth: 0, width: '100%', fontFamily: 'inherit', boxSizing: 'border-box' };
const knop = (sterk = false, kleur = GOUD): CSSProperties => ({
  border: sterk ? 0 : '1px solid #2c343c', background: sterk ? kleur : 'transparent', color: sterk ? '#0a0c0e' : '#c3cad1',
  padding: '5px 9px', cursor: 'pointer', fontSize: 13, fontWeight: sterk ? 700 : 400, whiteSpace: 'nowrap', fontFamily: 'inherit',
});
const ms = (n: string, s: number, st: CSSProperties = {}) =>
  <span aria-hidden="true" style={{ fontFamily: "'Material Symbols Sharp'", fontSize: s, lineHeight: 1, fontFeatureSettings: "'liga'", ...st }}>{n}</span>;
const tijd = (iso: string) => new Date(iso).toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const kastjeNaam = (n: string | null | undefined) => (/^kastje/i.test(n ?? '') ? n! : `Kastje ${n ?? ''}`);
const label: CSSProperties = { display: 'flex', flexDirection: 'column', gap: 3, fontSize: 12, color: GRIJS, minWidth: 0 };
const code: CSSProperties = { font: "12px 'JetBrains Mono',monospace", wordBreak: 'break-all', background: '#0a0c0e', padding: 6, color: '#e6e9ec' };

function Kopieer({ tekst, naam }: { tekst: string; naam: string }) {
  const [ok, setOk] = useState(false);
  return <button aria-label={`Kopieer ${naam}`} onClick={() => navigator.clipboard?.writeText(tekst).then(() => setOk(true)).catch(() => {})}
    style={{ ...knop(), padding: '2px 8px', fontSize: 12 }}>{ok ? 'Gekopieerd' : 'Kopieer'}</button>;
}

/** Wat ontbreekt er op de server, zodat het kastje niet kan werken? Rood, nooit stil. */
function NietKlaar({ k }: { k: Kastjes['klaar'] }) {
  const mist = [!k.mediadienst && 'er is geen mediadienst gekoppeld (BEELD_ADRES)',
    !k.srt && 'de mediadienst heeft geen SRT-wachtwoord (BEELD_SRT_WACHTWOORD), dus het kastje zendt niet: beeld gaat nooit onversleuteld over internet',
    !k.hoofdsleutel && 'SAK heeft geen hoofdsleutel (SAK_SLEUTEL), dus het wachtwoord van de camera kan niet versleuteld bewaard worden'].filter(Boolean);
  if (!mist.length) return null;
  return <div role="alert" data-kastje-niet-klaar style={{ fontSize: 13, color: ROOD }}>Het kastje kan nog niet werken: {mist.join('; ')}.</div>;
}

/** Het formulier: camera, netwerk ter plekke, kastje. Daarna: instellen en testen. */
export function KastjeCamera({ pid, klaar, sluit }: { pid: string; klaar: () => void; sluit: () => void }) {
  const [info, setInfo] = useState<Kastjes | null>(null);
  const [fout, setFout] = useState<string | null>(null);
  const [naam, setNaam] = useState(''), [positie, setPositie] = useState('');
  const [merk, setMerk] = useState<Merk>('reolink');
  const [adres, setAdres] = useState(''), [poort, setPoort] = useState(554);
  const [pad, setPad] = useState(''), [eigenPad, setEigenPad] = useState('');
  const [gebruiker, setGebruiker] = useState('sak'), [wachtwoord, setWachtwoord] = useState('');
  const [geluid, setGeluid] = useState(false);
  const [kastjeId, setKastjeId] = useState('');
  const [nieuwKastje, setNieuwKastje] = useState<NieuwKastje | null>(null);
  const [kastjeNaam, setKastjeNaam] = useState('');
  const [bezig, setBezig] = useState(false);
  const [gemaakt, setGemaakt] = useState<string | null>(null);
  const laad = useCallback(() => beeld.kastjes(pid).then(i => {
    setInfo(i);
    setPad(p => p || i.merken.reolink.paden[0]?.pad || '');      // het merk staat bij het openen op Reolink
    setKastjeId(k => k || i.kastjes.find(x => x.actief)?.id || '');
  }).catch((e: ApiFout) => setFout(e.message)), [pid]);
  useEffect(() => { laad(); }, [laad]);
  // Alleen bij een ander merk de poort en het pad van dat merk invullen. Niet bij elke nieuwe lijst:
  // een nieuw kastje maken laadt de lijst opnieuw en zette zo een ingetypte poort terug op 554.
  const kiesMerk = (x: Merk) => {
    setMerk(x);
    if (info) { setPoort(info.merken[x].poort); setPad(info.merken[x].paden[0]?.pad ?? ''); }
  };
  if (gemaakt) return <CameraInstellen pid={pid} bronId={gemaakt} nieuwKastje={nieuwKastje} sluit={sluit} />;
  if (!info) return fout ? <div role="alert" style={{ color: ROOD, fontSize: 13 }}>{fout}</div> : <div style={{ color: GRIJS, fontSize: 13 }}>Laden…</div>;
  const m = info.merken[merk];
  const actief = info.kastjes.filter(k => k.actief);
  const echtPad = pad === '' && m.paden.length ? m.paden[0].pad : (pad === '__eigen' ? eigenPad : pad);
  async function maakKastje() {
    setBezig(true); setFout(null);
    try { const k = await beeld.nieuwKastje(pid, kastjeNaam || 'Camerakastje'); setNieuwKastje(k); setKastjeId(k.id); await laad(); }
    catch (e) { setFout((e as ApiFout).message); } finally { setBezig(false); }
  }
  async function voegToe() {
    setBezig(true); setFout(null);
    try {
      const n = await beeld.nieuw(pid, { naam, soort: 'vast', positie, dragerId: null, geluid,
        lan: { kastjeId, merk, adres, poort, pad: echtPad, gebruiker, wachtwoord: wachtwoord || undefined } });
      setGemaakt(n.id); klaar();
    } catch (e) { setFout((e as ApiFout).message); } finally { setBezig(false); }
  }
  const kan = naam.trim() && adres.trim() && kastjeId && !bezig;
  return (
    <div data-kastje-form style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      <NietKlaar k={info.klaar} />
      <div style={{ fontSize: 13, color: GRIJS }}>Voor een camera die zijn beeld alleen op het netwerk ter plekke aanbiedt, zoals een Reolink. Een klein kastje (Raspberry Pi of oude laptop) naast de router leest de camera en stuurt het beeld versleuteld naar SAK.</div>
      <div style={{ ...KOP, fontSize: 13 }}>Camera</div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 8 }}>
        <label style={label}>Naam (staat op de tegel)<input value={naam} onChange={e => setNaam(e.target.value)} placeholder="Bijv. Ingang Breestraat" style={invoer} /></label>
        <label style={label}>Positie<input value={positie} onChange={e => setPositie(e.target.value)} placeholder="Bijv. Hek noord, op 3 m" style={invoer} /></label>
        <label style={label}>Merk
          <select value={merk} onChange={e => kiesMerk(e.target.value as Merk)} style={invoer}>
            {(Object.keys(info.merken) as Merk[]).map(x => <option key={x} value={x}>{info.merken[x].naam}</option>)}
          </select></label>
      </div>
      <div style={{ ...KOP, fontSize: 13 }}>Op het netwerk ter plekke</div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 8 }}>
        <label style={label}>IP-adres van de camera<input value={adres} onChange={e => setAdres(e.target.value)} placeholder="192.168.1.50" inputMode="decimal" style={invoer} /></label>
        <label style={label}>RTSP-poort<input type="number" value={poort} min={1} max={65535} onChange={e => setPoort(Number(e.target.value) || 554)} style={invoer} /></label>
        <label style={label}>Stream
          {m.paden.length
            ? <select value={pad} onChange={e => setPad(e.target.value)} style={invoer}>
                {m.paden.map(p => <option key={p.pad} value={p.pad}>{p.naam}</option>)}
                <option value="__eigen">Ander pad…</option>
              </select>
            : <input value={eigenPad} onChange={e => { setEigenPad(e.target.value); setPad('__eigen'); }} placeholder="Pad uit de handleiding" style={invoer} />}
        </label>
        {pad === '__eigen' && m.paden.length > 0 && <label style={label}>Pad<input value={eigenPad} onChange={e => setEigenPad(e.target.value)} placeholder="bijv. live/ch0" style={invoer} /></label>}
        <label style={label}>Gebruikersnaam<input value={gebruiker} onChange={e => setGebruiker(e.target.value)} autoComplete="off" style={invoer} /></label>
        <label style={label}>Wachtwoord van de camera<input type="password" value={wachtwoord} onChange={e => setWachtwoord(e.target.value)} autoComplete="new-password" style={invoer} /></label>
      </div>
      <div style={{ fontSize: 12, color: GRIJS }}>SAK bewaart het wachtwoord versleuteld en geeft het alleen aan het kastje. Je ziet het hier daarna niet meer terug.</div>
      <label style={{ display: 'flex', gap: 8, fontSize: 13, alignItems: 'flex-start', cursor: 'pointer' }}>
        <input type="checkbox" checked={geluid} onChange={e => setGeluid(e.target.checked)} style={{ marginTop: 3 }} />
        <span>Geluid toestaan<span style={{ display: 'block', color: GRIJS, fontSize: 12 }}>Een vaste camera neemt iedereen op die erlangs loopt: alleen als dat besproken en aangekondigd is.</span></span>
      </label>
      <div style={{ ...KOP, fontSize: 13 }}>Kastje</div>
      {actief.length > 0 && (
        <label style={label}>Welk kastje leest deze camera
          <select value={kastjeId} onChange={e => setKastjeId(e.target.value)} style={invoer} aria-label="Kastje">
            {actief.map(k => <option key={k.id} value={k.id}>{k.naam} · {k.online ? 'verbonden' : k.gezien ? `stil sinds ${tijd(k.gezien)}` : 'nog nooit verbonden'}</option>)}
          </select></label>)}
      {nieuwKastje ? <KastjeSleutel k={nieuwKastje} /> : (
        <div style={{ display: 'flex', gap: 6, alignItems: 'flex-end', flexWrap: 'wrap' }}>
          <label style={{ ...label, flex: 1 }}>{actief.length ? 'Of een nieuw kastje' : 'Nog geen kastje: maak er een'}
            <input value={kastjeNaam} onChange={e => setKastjeNaam(e.target.value)} placeholder="Bijv. Kastje hoofdpodium" style={invoer} /></label>
          <button disabled={bezig} onClick={maakKastje} style={knop(!actief.length)} data-kastje-maken>Nieuw kastje</button>
        </div>)}
      {fout && <div role="alert" style={{ fontSize: 13, color: ROOD }}>{fout}</div>}
      <button disabled={!kan} onClick={voegToe} style={{ ...knop(true), opacity: kan ? 1 : 0.5 }} data-kastje-toevoegen>Camera toevoegen</button>
    </div>
  );
}

/** De sleutel van een nieuw kastje: één keer, met wat je op het kastje intypt. */
export function KastjeSleutel({ k }: { k: NieuwKastje }) {
  const dienst = `[Unit]\nDescription=SAK camerakastje\nAfter=network-online.target\n\n[Service]\nExecStart=/usr/bin/python3 /home/pi/kastje.py --sak ${k.sak} --sleutel ${k.sleutel}\nRestart=always\nUser=pi\n\n[Install]\nWantedBy=multi-user.target`;
  return (
    <div data-kastje-sleutel style={{ border: `1px solid ${GOUD}`, padding: 10, fontSize: 13, display: 'flex', flexDirection: 'column', gap: 6 }}>
      <b>{k.naam}: zet dit op het kastje</b>
      <span style={{ color: GRIJS }}>Je ziet de sleutel maar één keer. Het kastje heeft Python 3 en ffmpeg nodig (op een Pi: <code>sudo apt install ffmpeg</code>) en zit op hetzelfde netwerk als de camera's.</span>
      <span style={{ color: GRIJS }}>1. Script ophalen <Kopieer tekst={k.ophalen} naam="ophalen" /></span>
      <code style={code}>{k.ophalen}</code>
      <span style={{ color: GRIJS }}>2. Starten <Kopieer tekst={k.starten} naam="starten" /></span>
      <code style={code} data-kastje-starten>{k.starten}</code>
      <details style={{ color: GRIJS }}>
        <summary style={{ cursor: 'pointer' }}>Vanzelf starten na stroomuitval (Pi)</summary>
        <span>Zet dit in <code>/etc/systemd/system/sak-kastje.service</code> en doe <code>sudo systemctl enable --now sak-kastje</code>.</span>
        <pre style={{ ...code, whiteSpace: 'pre-wrap' }}>{dienst}</pre>
      </details>
    </div>
  );
}

/** Na het toevoegen (en later vanuit Bediening): wat je in de camera aanzet, of het kastje er is, en Test verbinding. */
export function CameraInstellen({ pid, bronId, nieuwKastje, sluit }: { pid: string; bronId: string; nieuwKastje?: NieuwKastje | null; sluit?: () => void }) {
  const [b, setB] = useState<Bron | null>(null);
  const [info, setInfo] = useState<Kastjes | null>(null);
  const [fout, setFout] = useState<string | null>(null);
  const laad = useCallback(() => beeld.overzicht(pid).then(o => { setB(o.bronnen.find(x => x.id === bronId) ?? null); setFout(null); })
    .catch((e: ApiFout) => setFout(e.message)), [pid, bronId]);
  useEffect(() => { laad(); beeld.kastjes(pid).then(setInfo).catch(() => {}); const t = setInterval(laad, 3000); return () => clearInterval(t); }, [laad, pid]);
  if (!b) return fout ? <div role="alert" style={{ color: ROOD, fontSize: 13 }}>{fout}</div> : <div style={{ color: GRIJS, fontSize: 13 }}>Laden…</div>;
  const merk = b.lan?.merk ?? 'anders';
  const stappen = info?.merken[merk]?.stappen ?? [];
  const t = b.test;
  const testLoopt = !!t?.gevraagd;
  const testTeLang = testLoopt && Date.now() - new Date(t!.gevraagd!).getTime() > 90_000;
  const s = b.kastjeStand;
  return (
    <div data-camera-instellen={b.naam} style={{ display: 'flex', flexDirection: 'column', gap: 10, fontSize: 13 }}>
      {fout && <div role="alert" style={{ color: ROOD }}>Bijwerken lukt niet: {fout}</div>}
      <div><b>{b.naam}</b>{b.lan && <span style={{ color: GRIJS }}> · {info?.merken[merk]?.naam ?? merk} op {b.lan.adres}:{b.lan.poort}{b.lan.wachtwoord ? ' · wachtwoord bewaard' : ' · geen wachtwoord'}</span>}</div>
      {nieuwKastje && <KastjeSleutel k={nieuwKastje} />}
      {stappen.length > 0 && <div>
        <div style={{ ...KOP, fontSize: 13, marginBottom: 4 }}>In de camera</div>
        <ol data-merk-stappen style={{ margin: 0, paddingLeft: 18, display: 'flex', flexDirection: 'column', gap: 3, color: '#c3cad1' }}>
          {stappen.map(x => <li key={x}>{x}</li>)}
        </ol>
      </div>}
      <div style={{ ...KOP, fontSize: 13 }}>Verbinding</div>
      <div data-kastje-online={b.kastje?.online ? 'ja' : 'nee'} style={{ color: b.kastje?.online ? GROEN : GOUD }}>
        {ms(b.kastje?.online ? 'check_circle' : 'schedule', 15, { verticalAlign: -3, marginRight: 4 })}
        {kastjeNaam(b.kastje?.naam)}: {b.kastje?.online ? 'verbonden' : b.kastje?.gezien ? `stil sinds ${tijd(b.kastje.gezien)}. Staat het aan en heeft het internet?` : 'nog nooit verbonden. Start het script op het kastje.'}
      </div>
      {s && <div data-kastje-stand={s.stand} style={{ color: s.stand === 'zendt' ? GROEN : s.stand === 'fout' ? ROOD : GRIJS }}>
        {s.stand === 'zendt' ? 'Het kastje zendt deze camera.' : s.stand === 'wacht' ? 'Het kastje maakt verbinding met de camera…'
          : s.stand === 'uit' ? `Het kastje zendt deze camera niet${s.fout ? `: ${s.fout}` : '.'}` : `Het kastje krijgt geen beeld: ${s.fout || 'onbekende fout'}`}
      </div>}
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
        <button data-test-verbinding disabled={testLoopt && !testTeLang} onClick={() => beeld.testVerbinding(b.id).then(o => setB(o.bronnen.find(x => x.id === b.id) ?? b)).catch((e: ApiFout) => setFout(e.message))}
          style={knop(!testLoopt)}>{testLoopt && !testTeLang ? 'Testen…' : 'Test verbinding'}</button>
        {testLoopt && !testTeLang && <span style={{ color: GRIJS }}>Het kastje probeert de camera te lezen (binnen ~10 s).</span>}
        {testTeLang && <span role="alert" style={{ color: ROOD }}>Geen uitslag: het kastje antwoordt niet. Staat het aan?</span>}
      </div>
      {t?.uitslag && !testLoopt && (t.uitslag.ok
        ? <div data-test-uitslag="ok" style={{ color: GROEN }}>{ms('check_circle', 15, { verticalAlign: -3, marginRight: 4 })}
            Beeld binnen{t.uitslag.breed ? `: ${t.uitslag.breed}×${t.uitslag.hoog}` : ''}, {t.uitslag.codec.toUpperCase()}{t.uitslag.geluid ? `, geluid ${t.uitslag.geluid}` : ', geen geluid'}{t.op ? ` (${tijd(t.op)})` : ''}.
            {t.uitslag.let_op && <span style={{ display: 'block', color: GOUD }}>{t.uitslag.let_op}</span>}</div>
        : <div data-test-uitslag="fout" role="alert" style={{ color: ROOD }}>{ms('error', 15, { verticalAlign: -3, marginRight: 4 })}Test mislukt: {t.uitslag.fout}</div>)}
      {sluit && <button onClick={sluit} style={knop()}>Klaar</button>}
    </div>
  );
}

/** Bediening: de kastjes van dit evenement, of ze er zijn, en intrekken. */
export function KastjesBediening({ pid, bronnen }: { pid: string; bronnen: Bron[] }) {
  const [info, setInfo] = useState<Kastjes | null>(null);
  const [fout, setFout] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [nieuw, setNieuw] = useState<NieuwKastje | null>(null), [naam, setNaam] = useState('');
  const laad = useCallback(() => beeld.kastjes(pid).then(i => { setInfo(i); setFout(null); }).catch((e: ApiFout) => setFout(e.message)), [pid]);
  useEffect(() => { laad(); const t = setInterval(laad, 10_000); return () => clearInterval(t); }, [laad]);
  if (!info) return fout ? <div role="alert" style={{ color: ROOD, fontSize: 13 }}>Camerakastjes laden lukt niet: {fout}</div> : null;
  const camera = (k: Kastje) => bronnen.filter(b => b.kastje?.id === k.id && b.actief);
  return (
    <div data-kastjes style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: 13 }}>
      <div style={{ ...KOP, fontSize: 13 }}>Camerakastjes</div>
      <NietKlaar k={info.klaar} />
      {fout && <div role="alert" style={{ color: ROOD }}>Bijwerken lukt niet: {fout}</div>}
      {!info.kastjes.length && <div data-kastjes-leeg style={{ color: GRIJS }}>Nog geen kastje. Een kastje is nodig voor vaste camera's die niet zelf zenden, zoals een Reolink; maak het hier of bij Camera toevoegen.</div>}
      {info.kastjes.map(k => (
        <div key={k.id} data-kastje={k.naam} style={{ border: '1px solid #232a31', padding: 8, display: 'flex', flexDirection: 'column', gap: 6, opacity: k.actief ? 1 : 0.6 }}>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            {ms('router', 16, { color: !k.actief ? GRIJS : k.online ? GROEN : GOUD })}
            <b style={{ flex: 1, minWidth: 0 }}>{k.naam}</b>
            <span data-kastje-staat={!k.actief ? 'ingetrokken' : k.online ? 'verbonden' : 'stil'} style={{ color: !k.actief ? GRIJS : k.online ? GROEN : GOUD }}>
              {!k.actief ? 'Ingetrokken' : k.online ? 'Verbonden' : k.gezien ? `Stil sinds ${tijd(k.gezien)}` : 'Nog nooit verbonden'}</span>
            <span style={{ color: GRIJS }}>{k.cameras} camera{k.cameras === 1 ? '' : "'s"}</span>
            {k.actief && <button onClick={() => { if (confirm(`${k.naam} intrekken? Het kastje zendt dan niets meer en heeft een nieuwe sleutel nodig.`)) beeld.kastjeIntrekken(k.id).then(setInfo).catch((e: ApiFout) => setFout(e.message)); }}
              style={{ ...knop(), color: ROOD }}>Intrekken</button>}
          </div>
          {camera(k).map(b => (
            <div key={b.id} data-kastje-camera={b.naam} style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', paddingLeft: 24 }}>
              <span style={{ flex: 1, minWidth: 0 }}>{b.naam} <span style={{ color: GRIJS }}>· {b.lan?.adres}</span></span>
              <span data-kastje-camera-stand={b.kastjeStand?.stand ?? 'onbekend'} style={{ color: b.kastjeStand?.stand === 'zendt' ? GROEN : b.kastjeStand?.stand === 'fout' ? ROOD : GRIJS, minWidth: 0 }}>
                {b.kastjeStand?.stand === 'zendt' ? 'Zendt' : b.kastjeStand?.stand === 'fout' ? `Fout: ${b.kastjeStand.fout}` : b.kastjeStand?.stand === 'wacht' ? 'Verbinden…' : b.kastjeStand?.stand === 'uit' ? 'Niet gezonden' : 'Nog niets gemeld'}</span>
              <button onClick={() => setOpen(o => o === b.id ? null : b.id)} aria-expanded={open === b.id} style={knop()}>Instellen en testen</button>
              {open === b.id && <div style={{ width: '100%', borderTop: '1px solid #232a31', paddingTop: 8 }}><CameraInstellen pid={pid} bronId={b.id} /></div>}
            </div>))}
        </div>))}
      {nieuw ? <KastjeSleutel k={nieuw} /> : (
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <input aria-label="Naam nieuw kastje" value={naam} onChange={e => setNaam(e.target.value)} placeholder="Bijv. Kastje hoofdpodium" style={{ ...invoer, flex: 1, width: 'auto' }} />
          <button onClick={() => beeld.nieuwKastje(pid, naam || 'Camerakastje').then(k => { setNieuw(k); setNaam(''); laad(); }).catch((e: ApiFout) => setFout(e.message))} style={knop()}>Nieuw kastje</button>
        </div>)}
    </div>
  );
}
