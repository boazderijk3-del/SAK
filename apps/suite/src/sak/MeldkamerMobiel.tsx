// Mobiele meldkamer: een uitgeklede meldkamer voor een telefoonscherm (Boaz 13-12-2026).
// Niet de standaard. Bedoeld voor nood: de grote meldkamer is onbereikbaar, of de
// centralist loopt even weg, en er moet toch aangestuurd kunnen worden.
//
// De kern, en verder niets: meldingen zien (belangrijkst eerst), hulpvragen oppakken,
// uitzetten, de voortgang volgen, een notitie, afsluiten, en berichten aan het
// personeel. Alles via dezelfde API en dezelfde stroom als de grote meldkamer, dus
// wat hier gebeurt staat daar meteen (en in het logboek, op naam).
//
// Uitgebreid (Boaz 13-12-2026): standaardtaken (ook herhalend), soort kiezen, foto's
// bekijken, en de link naar de publieke meldpagina. Ook voor een teamleider of de hoofd
// beveiliging die de meldkamer is (veld.py): die ziet alleen zijn eigen evenement.
//
// Uitgebreid (Boaz 17-12-2026): "De mobiele meldkamer moet ook whatsapp gesprekken
// binnen krijgen en pushmeldingen met geluid kunnen sturen en kunnen communiceren."
// Dus: een tabblad Gesprekken (WhatsApp en de meldpagina, zelfde paneel als de grote
// meldkamer), een geluid en een goud strookje bij een nieuw bericht, het gesprek met de
// melder in de melding zelf, reageren op een bericht van het personeel, en
// pushmeldingen per evenement (MeldkamerPush) zodat het ook met het scherm uit binnenkomt.
//
// Bewust NIET hier: incidenten, samenvoegen, herkomst, herverdelen. Daarvoor is de
// grote meldkamer; de knop staat bovenaan.
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  api, ApiFout, geleden, getiktBinnen, mmss, tijd, tijdSec, useStroom, wanneer,
  type Afloop, type Bericht, type Categorie, type Gesprek, type Melding, type MeldingDetail, type Opdrachtgever, type Personeelslid, type Prio,
} from './api';
import {
  doorTekst, isMedisch, isOpen, MEDISCH, noodPerPersoon, opBelang, PositieRegel, PRC, randKleur, RST, SanitairAntwoord,
  typeIcoon, veel, waar, NEUTRAAL, type Nood,
} from './Meldkamer';
import { snelKeuzes, TSC, VOLGORDE } from './Uitzetten';
import { Registreren } from './Registreren';
import { useGeluid } from './geluid';
import { uuid7 } from './uuid7';
import { SakSchild } from '../onderdelen/SakSchild';
import { useSessie } from '../sessie/sessie';
import { Standaardtaken } from './Standaardtaken';
import { GesprekBlok, GesprekkenPaneel, kanaalNaam, MelderAppen } from './Gesprek';
import { AiVoorstellenStrook, MeldingAiKaart } from './AiVoorstellen';
import { useNieuweBerichten } from './NieuweBerichten';
import { MeldkamerPush } from './MeldkamerPush';
import { BeeldStrook } from './BeeldStrook';

const Icoon = ({ n, s, st }: { n: string; s: number; st?: CSSProperties }) =>
  <span aria-hidden="true" style={{ fontFamily: "'Material Symbols Sharp'", fontSize: s, lineHeight: 1, fontFeatureSettings: "'liga'", ...st }}>{n}</span>;

// Duimvriendelijk: alles wat je aantikt is minstens 44 px hoog.
const knop = (kleur = '#2c343c', vol = false): CSSProperties => ({
  display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, minHeight: 44, padding: '0 14px',
  border: `1px solid ${kleur}`, background: vol ? kleur : 'transparent', color: vol ? '#0a0c0e' : kleur === '#2c343c' ? '#e6e9ec' : kleur,
  font: "700 15px Barlow, sans-serif", cursor: 'pointer', borderRadius: 'var(--sak-r-card)',
});
const invoer: CSSProperties = {
  width: '100%', minWidth: 0, boxSizing: 'border-box', background: '#0a0c0e', border: '1px solid #2c343c', color: '#e6e9ec',
  padding: '10px 10px', fontSize: 16, fontFamily: 'inherit', borderRadius: 'var(--sak-r-card)',
};
const kop: CSSProperties = { font: "700 15px Barlow, sans-serif", color: '#a3acb5', margin: '0 0 8px' };

type Tab = 'meldingen' | 'gesprekken' | 'berichten' | 'taken';
const TABS: Tab[] = ['meldingen', 'gesprekken', 'berichten', 'taken'];

export function MeldkamerMobiel() {
  const [zoek, setZoek] = useSearchParams();
  // Zelfde keuze als de grote meldkamer: wie wisselt van scherm, ziet hetzelfde evenement.
  const keuze = zoek.get('project') ?? localStorage.getItem('sak-mk-project') ?? 'all';
  const gekozen = zoek.get('m');
  const tab: Tab = TABS.find(t => t === zoek.get('tab')) ?? 'meldingen';
  // Teamleider of hoofd beveiliging als meldkamer: alleen de eigen evenementen, geen "alles".
  const { gebruiker } = useSessie();
  const centralist = ['beheerder', 'centralist', 'meldkamer'].includes(gebruiker?.rollen.sak ?? '');
  const alles = zoek.get('filter') === 'alle';
  /** `push`: een melding openen is een stap vooruit, zodat de terugknop van de telefoon terug naar de lijst gaat. */
  const zet = (k: string, v: string | null, push = false) => setZoek(p => {
    const n = new URLSearchParams(p); if (v === null) n.delete(k); else n.set(k, v); return n;
  }, { replace: !push });

  const [ogs, setOgs] = useState<Opdrachtgever[] | null>(null);
  const [lijst, setLijst] = useState<Melding[] | null>(null);
  const [fout, setFout] = useState<string | null>(null);
  const [nu, setNu] = useState(Date.now());
  const [ververs, setVervers] = useState(0);
  const projectId = keuze !== 'all' && !keuze.startsWith('o:') ? keuze : null;

  const laad = useCallback(() => {
    if (!centralist && !projectId) return;   // wacht op de keuze van het eigen evenement
    const f = keuze === 'all' ? {} : keuze.startsWith('o:') ? { opdrachtgever: keuze.slice(2) } : { project: keuze };
    api.meldingen(f).then(l => { setLijst(l); setFout(null); }).catch((e: ApiFout) => setFout(e.message));
  }, [keuze, centralist, projectId]);
  useEffect(laad, [laad]);
  useEffect(() => { api.projecten().then(setOgs).catch((e: ApiFout) => setFout(e.message)); }, []);
  useEffect(() => { const t = setInterval(() => setNu(Date.now()), 30_000); return () => clearInterval(t); }, []);
  // Een onthouden keuze die er voor dit account niet (meer) is: terug naar alles.
  useEffect(() => {
    if (!ogs) return;
    const eerste = ogs[0]?.projecten[0]?.id;
    // Vanuit het veld bestaat "alles" niet: kies het (eerste) eigen evenement.
    if (!centralist && eerste && (keuze === 'all' || keuze.startsWith('o:'))) { zet('project', eerste); return; }
    if (keuze === 'all') return;
    if (!ogs.some(o => 'o:' + o.id === keuze || o.projecten.some(p => p.id === keuze))) { localStorage.removeItem('sak-mk-project'); zet('project', null); }
  }, [ogs, keuze, centralist]); // eslint-disable-line react-hooks/exhaustive-deps
  const meldpagina = ogs?.flatMap(o => o.projecten).find(p => p.id === projectId)?.pad ?? null;

  // Berichten (één evenement).
  const [berichten, setBerichten] = useState<Bericht[] | null>(null);
  const [berFout, setBerFout] = useState<string | null>(null);
  const [personeel, setPersoneel] = useState<Personeelslid[] | null>(null);
  const laadBerichten = useCallback(() => {
    if (!projectId) { setBerichten(null); setPersoneel(null); return; }
    api.berichten(projectId).then(b => { setBerichten(b.berichten); setBerFout(null); }).catch((e: ApiFout) => setBerFout(e.message));
    api.personeel(projectId).then(setPersoneel).catch(() => {});
  }, [projectId]);
  useEffect(laadBerichten, [laadBerichten]);
  const gezienSleutel = 'sak-mk-berichten-gezien:' + (projectId ?? '');
  const [gezien, setGezien] = useState('');
  useEffect(() => { setGezien(localStorage.getItem(gezienSleutel) ?? ''); }, [gezienSleutel]);
  const ongelezen = (berichten ?? []).filter(b => !b.vanMeldkamer && b.tijd > gezien).length;
  useEffect(() => {
    if (tab !== 'berichten' || !berichten?.length) return;
    const laatst = berichten[0].tijd;
    if (laatst > gezien) { setGezien(laatst); localStorage.setItem(gezienSleutel, laatst); }
  }, [tab, berichten, gezien, gezienSleutel]);

  const verbonden = useStroom(soort => {
    if (soort === 'bericht') { laadBerichten(); return; }
    if (soort === 'hallo') laadBerichten();
    laad(); setVervers(x => x + 1);
  }, '/api/sak/stroom', ['melding', 'bericht']);
  // Een storing ziet er nooit uit als een lege lijst (CLAUDE.md, regel 2).
  const stuk = fout !== null || (lijst !== null && !verbonden);

  const nood = useMemo(() => noodPerPersoon(lijst ?? []), [lijst]);
  const noodNieuw = nood.filter(n => !n.opgepakt).length;
  const openN = lijst?.filter(isOpen).length ?? 0;
  useEffect(() => {
    document.title = berichtenIn.knipper ? `✉ ${berichtenIn.knipper}` : (noodNieuw ? '(SPOED) ' : '') + (openN ? `(${openN}) ` : '') + 'SAK · Meldkamer mobiel';
  });
  const geluid = useGeluid(lijst);

  // Een nieuw bericht van het personeel aan de meldkamer: hetzelfde tikje als bij een gesprek.
  const laatsteIn = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (!berichten) return;
    const nieuwste = berichten.find(b => !b.vanMeldkamer)?.id ?? null;
    if (laatsteIn.current !== undefined && nieuwste && nieuwste !== laatsteIn.current && geluid.aan) geluid.speel('bericht');
    laatsteIn.current = nieuwste;
  }, [berichten]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { laatsteIn.current = undefined; }, [projectId]);

  // Gesprekken (WhatsApp, meldpagina): geluid en een goud strookje bij een nieuw bericht.
  const [toonGesprek, setToonGesprek] = useState<{ id: string; n: number } | null>(null);
  const zichtbareProjecten = useMemo(() => {
    if (!ogs) return null;
    const og = keuze.startsWith('o:') ? ogs.filter(o => 'o:' + o.id === keuze) : ogs;
    const alle = og.flatMap(o => o.projecten.map(p => p.id));
    return new Set(projectId ? [projectId] : alle);
  }, [ogs, keuze, projectId]);
  function openGesprek(g: Gesprek) {
    setZoek(p => {
      const x = new URLSearchParams(p);
      if (g.projectId && g.projectId !== projectId) { localStorage.setItem('sak-mk-project', g.projectId); x.set('project', g.projectId); }
      if (g.meldingId) { x.delete('tab'); x.set('m', g.meldingId); } else { x.set('tab', 'gesprekken'); x.delete('m'); }
      return x;
    }, { replace: false });
    if (!g.meldingId) setToonGesprek({ id: g.id, n: Date.now() });
  }
  const berichtenIn = useNieuweBerichten({ projecten: zichtbareProjecten, ververs, speel: geluid.speel, geluidAan: geluid.aan, open: openGesprek });
  const gesNieuw = projectId ? berichtenIn.ongelezenPer(projectId) : berichtenIn.totaal;
  const strookje = tab === 'gesprekken' ? null : berichtenIn.kaartjes[0] ?? null;

  const [oppakFout, setOppakFout] = useState<string | null>(null);
  async function oppakken(n: Nood) {
    setOppakFout(null);
    for (const m of n.meldingen.filter(x => x.status === 'Nieuw')) {
      try { await api.behandelen(m.id); }
      catch (e) { if ((e as ApiFout).status !== 409) setOppakFout((e as ApiFout).message); }
    }
    laad(); zet('m', n.meldingen[0].id, true);
  }

  const rijen = useMemo(() => {
    const r = (lijst ?? []).filter(alles ? () => true : isOpen);
    return alles ? r : [...r].sort(opBelang);
  }, [lijst, alles]);

  const [melden, setMelden] = useState<{ categorieen: Categorie[]; plekken: string[] } | null>(null);
  function openMelden() {
    if (!projectId) return;
    api.dashboard(projectId).then(d => setMelden({ categorieen: d.categorieen, plekken: d.plekken })).catch((e: ApiFout) => setFout(e.message));
  }

  return (
    <div data-meldkamer-mobiel style={{ minHeight: '100dvh', display: 'flex', flexDirection: 'column', background: '#0a0c0e', color: '#e6e9ec', fontFamily: 'Barlow, sans-serif', overflowX: 'hidden' }}>
      <header style={{ position: 'sticky', top: 0, zIndex: 5, background: '#0d1013', borderBottom: '1px solid #232a31', padding: '8px 12px', display: 'flex', flexDirection: 'column', gap: 8 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <a href="/" title="Wissel van programma" style={{ display: 'flex', alignItems: 'baseline', gap: 6, color: 'inherit', textDecoration: 'none', minWidth: 0 }}>
            <SakSchild h={20} />
            <span style={{ font: "700 19px 'JetBrains Mono',monospace", color: '#f2b33d', letterSpacing: '.06em' }}>SAK</span>
            <span style={{ font: "600 12px 'Barlow Condensed',sans-serif", letterSpacing: '.14em', textTransform: 'uppercase', color: '#8a949e', whiteSpace: 'nowrap' }}>Meldkamer mobiel</span>
          </a>
          <span style={{ flex: 1 }} />
          <span data-verbinding={verbonden ? 'ok' : 'kwijt'} title={verbonden ? 'Live verbonden' : 'Geen live verbinding'}
            style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 12, color: verbonden ? '#4fd18b' : '#ff5f57' }}>
            <span style={{ width: 8, height: 8, borderRadius: 4, background: verbonden ? '#4fd18b' : '#ff5f57' }} />{verbonden ? 'Live' : 'Offline'}
          </span>
          <button onClick={geluid.wissel} aria-pressed={geluid.aan} aria-label={geluid.aan ? 'Geluid uitzetten' : 'Geluid aanzetten'}
            style={{ ...knop(geluid.aan && !geluid.toegestaan ? '#f2b33d' : '#2c343c'), minHeight: 36, padding: '0 8px' }}>
            <Icoon n={geluid.aan ? 'volume_up' : 'volume_off'} s={20} />
          </button>
          {meldpagina && (
            <a href={meldpagina} target="_blank" rel="noreferrer" title="Publieke meldpagina" aria-label="Publieke meldpagina" data-link-meldpagina
              style={{ ...knop(), minHeight: 36, padding: '0 8px', textDecoration: 'none' }}>
              <Icoon n="qr_code_2" s={20} />
            </a>
          )}
          {centralist ? (
            <Link to={'/sak/meldkamer' + (keuze !== 'all' ? `?project=${keuze}` : '')} title="Naar de grote meldkamer"
              style={{ ...knop(), minHeight: 36, padding: '0 8px', textDecoration: 'none' }}>
              <Icoon n="desktop_windows" s={20} />
            </Link>
          ) : (
            <Link to="/sak/mobiel" title="Terug naar je eigen app" aria-label="Terug naar je eigen app"
              style={{ ...knop(), minHeight: 36, padding: '0 8px', textDecoration: 'none' }}>
              <Icoon n="badge" s={20} />
            </Link>
          )}
        </div>
        <select value={keuze} aria-label="Project"
          onChange={e => { localStorage.setItem('sak-mk-project', e.target.value); setMelden(null); setZoek(p => { const n = new URLSearchParams(p); n.set('project', e.target.value); n.delete('m'); return n; }, { replace: true }); }}
          style={{ ...invoer, padding: '8px 10px', fontSize: 15 }}>
          {centralist && <option value="all">Alle opdrachtgevers</option>}
          {ogs?.map(o => [
            ...(centralist ? [<option key={o.id} value={'o:' + o.id}>{o.naam + ' · alles'}</option>] : []),
            ...o.projecten.map(p => <option key={p.id} value={p.id}>{'— ' + p.naam}</option>),
          ])}
        </select>
      </header>

      {stuk && (
        <div role="alert" style={{ display: 'flex', gap: 8, padding: '10px 12px', background: 'rgba(255,95,87,.12)', borderBottom: '1px solid #ff5f57', color: '#ff5f57', fontSize: 14 }}>
          <Icoon n="wifi_off" s={20} />
          <span><b>Verbinding kwijt.</b> <span style={{ color: '#e6e9ec' }}>{fout ?? 'Nieuwe meldingen komen nu niet binnen.'} Dit is geen lege lijst: wat je ziet kan verouderd zijn. Opnieuw verbinden gaat vanzelf.</span></span>
        </div>
      )}

      {/* Hulpvragen: altijd bovenaan, ook in een geopende melding. */}
      {nood.map(n => {
        const ehbo = n.ehbo && !n.spoed, c = ehbo ? MEDISCH : '#ff5f57';
        const titel = n.spoed && n.ehbo ? 'Spoed en EHBO' : ehbo ? 'EHBO gevraagd' : 'Spoed: hulp nodig';
        const eerste = n.meldingen[n.meldingen.length - 1];
        return (
          <div key={n.sleutel} data-nood={n.meldingen[0].id} data-opgepakt={n.opgepakt || undefined}
            style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 12px', borderBottom: `2px solid ${c}`, background: n.opgepakt ? 'rgba(255,255,255,.03)' : ehbo ? 'rgba(92,200,255,.14)' : 'rgba(255,95,87,.16)' }}>
            <button onClick={() => zet('m', n.meldingen[0].id, true)} aria-label={`${titel}: ${n.naam}`}
              style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2, border: 0, background: 'transparent', color: 'inherit', textAlign: 'left', padding: 0, cursor: 'pointer' }}>
              <span style={{ display: 'flex', alignItems: 'center', gap: 6, font: "700 13px 'Barlow Condensed',sans-serif", letterSpacing: '.1em', textTransform: 'uppercase', color: c }}>
                <Icoon n={ehbo ? 'medical_services' : 'e911_emergency'} s={18} />{titel}
                <span style={{ font: "600 11px 'JetBrains Mono',monospace", color: '#c3cad1', letterSpacing: 0 }}>{geleden(eerste.tijd, nu)}</span>
              </span>
              <span style={{ fontSize: 14, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {n.naam} · {n.waar}{n.meldingen.length > 1 ? ` · ${n.meldingen.length}× gedrukt` : ''}
              </span>
            </button>
            {n.opgepakt
              ? <span style={{ font: "700 12px Barlow, sans-serif", color: NEUTRAAL, maxWidth: 110, textAlign: 'right' }}>Opgepakt · {n.opgepakt}</span>
              : <button onClick={() => oppakken(n)} style={{ ...knop(c, true), padding: '0 12px' }}><Icoon n="pan_tool" s={18} />Oppakken</button>}
          </div>
        );
      })}
      {oppakFout && <div role="alert" style={{ padding: '6px 12px', color: '#ff5f57', fontSize: 14 }}>Oppakken lukte niet: {oppakFout}</div>}

      {/* Nieuw bericht in een gesprek: goud, tot iemand het opent of op Later drukt. */}
      {strookje && (
        <div data-nieuw-gesprek={strookje.id} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 12px', borderBottom: '2px solid #f2b33d', background: 'rgba(242,179,61,.12)' }}>
          <Icoon n={strookje.kanaal === 'whatsapp' ? 'chat' : 'language'} s={20} st={{ color: strookje.kanaal === 'whatsapp' ? '#25d366' : '#f2b33d' }} />
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ font: "700 12px 'Barlow Condensed',sans-serif", letterSpacing: '.1em', textTransform: 'uppercase', color: '#f2b33d' }}>
              {strookje.kanaal === 'whatsapp' ? 'Nieuw WhatsApp-bericht' : 'Nieuw bericht van een melder'}
              {berichtenIn.kaartjes.length > 1 ? ` · +${berichtenIn.kaartjes.length - 1}` : ''}
            </div>
            <div style={{ fontSize: 14, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{kanaalNaam(strookje)}: {strookje.laatsteIn?.tekst}</div>
          </div>
          <button onClick={() => openGesprek(strookje)} style={{ ...knop('#f2b33d', true), padding: '0 12px' }}>Openen</button>
          <button onClick={() => berichtenIn.later(strookje)} aria-label="Later" style={{ ...knop(), padding: '0 8px', border: 0, color: '#8a949e' }}><Icoon n="close" s={18} /></button>
        </div>
      )}

      <main style={{ flex: 1, minHeight: 0, paddingBottom: 72 }}>
        {tab === 'meldingen' && gekozen
          ? <MobielDetail key={gekozen} id={gekozen} ververs={ververs} opGewijzigd={laad} terug={() => zet('m', null)} />
          : tab === 'meldingen' ? (
            <div style={{ padding: '10px 12px', display: 'flex', flexDirection: 'column', gap: 8 }}>
              {projectId && <MeldkamerPush project={projectId} />}
              {/* Camerabeeld ook onderweg (Boaz 24-12-2026): live meekijken en opnames, op de pagina Beeld. */}
              {projectId && <BeeldStrook project={projectId} mobiel />}
              {/* AI-voorstellen uit WhatsApp en de meldpagina's, ook onderweg (Boaz 18-12-2026). */}
              {projectId && <AiVoorstellenStrook project={projectId} ververs={ververs} groot kies={id => zet('m', id)}
                openGesprek={id => openGesprek({ id, projectId, meldingId: null } as Gesprek)} />}
              <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                {([['open', 'Open', lijst?.filter(isOpen).length], ['alle', 'Alle', lijst?.length]] as const).map(([k, label, n]) => {
                  const on = (k === 'alle') === alles;
                  return (
                    <button key={k} onClick={() => zet('filter', k === 'alle' ? 'alle' : null)} aria-pressed={on}
                      style={{ ...knop(on ? '#f2b33d' : '#2c343c'), minHeight: 36, padding: '0 12px', fontSize: 14 }}>
                      {label} <span style={{ fontFamily: "'JetBrains Mono',monospace", color: '#8a949e' }}>{lijst ? n : '–'}</span>
                    </button>
                  );
                })}
                <span style={{ flex: 1 }} />
                <span style={{ fontSize: 12, color: '#8a949e' }}>{alles ? 'Nieuwste eerst' : 'Belangrijkst eerst'}</span>
              </div>
              {melden && projectId && (
                <div style={{ border: '1px solid #232a31', padding: 10, background: '#0d1013' }}>
                  <Registreren project={projectId} categorieen={melden.categorieen} plekken={melden.plekken} sluit={() => setMelden(null)}
                    klaar={id => { setMelden(null); laad(); zet('m', id, true); }} />
                </div>
              )}
              {lijst === null && !fout && <div style={{ padding: '16px 4px', color: '#8a949e' }}>Meldingen laden…</div>}
              {lijst !== null && rijen.length === 0 && (
                <div style={{ padding: '16px 4px', color: '#8a949e' }}>
                  {alles ? 'Nog geen meldingen voor deze keuze.' : 'Geen open meldingen. Nieuwe meldingen verschijnen hier vanzelf.'}
                </div>
              )}
              {rijen.map(m => <MeldingRij key={m.id} m={m} nu={nu} kies={() => zet('m', m.id, true)} />)}
            </div>
          ) : tab === 'gesprekken' ? (
            projectId
              ? <div data-mobiel-gesprekken style={{ display: 'flex', flexDirection: 'column', minHeight: 'calc(100dvh - 190px)' }}>
                  <GesprekkenPaneel project={projectId} meldingen={lijst ?? []} ververs={ververs} toon={toonGesprek}
                    kies={id => setZoek(p => { const x = new URLSearchParams(p); x.delete('tab'); x.set('m', id); return x; })}
                    sluit={() => setZoek(p => { const x = new URLSearchParams(p); x.delete('tab'); return x; }, { replace: true })} />
                </div>
              : <div style={{ padding: '16px 12px', color: '#8a949e' }}>Gesprekken horen bij één evenement. Kies er bovenaan een.</div>
          ) : tab === 'taken' ? (
            <div style={{ padding: '10px 12px', display: 'flex', flexDirection: 'column', gap: 8 }}>
              <h2 style={{ ...kop, margin: 0 }}>Standaardtaken</h2>
              {projectId
                ? <StandaardMobiel projectId={projectId} gezet={id => { laad(); setZoek(p => { const x = new URLSearchParams(p); x.delete('tab'); x.set('m', id); return x; }); }} />
                : <div style={{ color: '#8a949e', fontSize: 14 }}>Kies eerst één evenement bovenaan.</div>}
            </div>
          ) : (
            <MobielBerichten projectId={projectId} berichten={berichten} fout={berFout} personeel={personeel ?? []} gezien={gezien}
              klaar={b => setBerichten(b)} />
          )}
      </main>

      {/* Onderbalk: vier tabbladen en snel melden. */}
      <nav aria-label="Meldkamer mobiel" style={{ position: 'fixed', left: 0, right: 0, bottom: 0, zIndex: 6, display: 'grid', gridTemplateColumns: 'repeat(5, minmax(0,1fr))', background: '#0d1013', borderTop: '1px solid #232a31', paddingBottom: 'env(safe-area-inset-bottom)' }}>
        {([['meldingen', 'notifications', 'Meldingen', openN, '#f2d64b'], ['gesprekken', 'chat', 'Gesprekken', gesNieuw, '#f2b33d'], ['berichten', 'forum', 'Berichten', ongelezen, '#f2b33d'], ['taken', 'event_repeat', 'Standaard', 0, '#f2b33d']] as const).map(([t, ic, label, n, kl]) => (
          <button key={t} onClick={() => setZoek(p => { const x = new URLSearchParams(p); if (t !== 'meldingen') x.set('tab', t); else x.delete('tab'); x.delete('m'); return x; }, { replace: true })}
            aria-current={tab === t ? 'page' : undefined}
            style={{ position: 'relative', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2, minHeight: 58, border: 0, borderRadius: 0, borderTop: `2px solid ${tab === t ? '#f2b33d' : 'transparent'}`, background: 'transparent', color: tab === t ? '#f2b33d' : '#c3cad1', cursor: 'pointer', fontSize: 12, justifyContent: 'center' }}>
            <Icoon n={ic} s={24} />{label}
            {n > 0 && <span data-teller={t} style={{ position: 'absolute', top: 6, left: 'calc(50% + 8px)', minWidth: 18, padding: '0 4px', background: kl, color: '#0a0c0e', font: "700 11px 'JetBrains Mono',monospace", textAlign: 'center' }}>{n}</span>}
          </button>
        ))}
        <button onClick={() => { setZoek(p => { const x = new URLSearchParams(p); x.delete('tab'); x.delete('m'); return x; }, { replace: true }); openMelden(); }}
          disabled={!projectId} title={projectId ? 'Melding registreren' : 'Kies eerst één evenement bovenaan'}
          style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 2, minHeight: 58, border: 0, borderRadius: 0, borderTop: '2px solid transparent', background: 'transparent', color: projectId ? '#f2b33d' : '#5b646d', cursor: projectId ? 'pointer' : 'default', fontSize: 12 }}>
          <Icoon n="add_circle" s={24} />Melding
        </button>
      </nav>
    </div>
  );
}

function MeldingRij({ m, nu, kies }: { m: Melding; nu: number; kies: () => void }) {
  const [icon, col] = typeIcoon(m), med = isMedisch(m);
  return (
    <button onClick={kies} data-melding={m.nummer}
      style={{ display: 'flex', flexDirection: 'column', gap: 4, width: '100%', boxSizing: 'border-box', border: `1px solid ${med ? MEDISCH : '#232a31'}`, borderLeft: `4px solid ${randKleur(m)}`, background: m.status === 'Nieuw' ? (med ? 'rgba(92,200,255,.07)' : 'rgba(242,214,75,.05)') : '#12161a', color: '#e6e9ec', padding: '10px 12px', textAlign: 'left', cursor: 'pointer', borderRadius: 'var(--sak-r-card)' }}>
      <span style={{ display: 'flex', alignItems: 'center', gap: 6, width: '100%' }}>
        <Icoon n={icon} s={18} st={{ color: col }} />
        <span style={{ fontSize: 16, fontWeight: 700, flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{m.type}</span>
        <span className="sak-pill" style={{ font: "700 11px 'JetBrains Mono',monospace", padding: '1px 7px', background: PRC[m.prioriteit], color: '#0a0c0e' }}>{m.prioriteit}</span>
        <span style={{ font: "500 12px 'JetBrains Mono',monospace", color: '#8a949e' }}>{geleden(m.tijd, nu)}</span>
      </span>
      <span style={{ fontSize: 13, color: '#8a949e', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', width: '100%' }}>{m.nummer} · {waar(m)}</span>
      {m.tekst && <span style={{ fontSize: 14, color: '#c3cad1', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{m.tekst}</span>}
      <span style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
        <span className="sak-pill" style={{ fontSize: 12, fontWeight: 700, padding: '1px 8px', background: RST[m.status] + '26', color: RST[m.status] }}>{m.status}</span>
        {m.bron !== 'medewerker' && <span className="sak-pill" style={{ fontSize: 12, fontWeight: 700, padding: '1px 8px', background: 'rgba(199,146,234,.18)', color: '#c792ea' }}>{m.bron === 'whatsapp' ? 'WhatsApp' : 'Publiek'}</span>}
        {(m.aantal ?? 1) > 1 && <span style={{ font: "700 12px 'JetBrains Mono',monospace", color: veel(m) ? '#f2b33d' : '#c3cad1' }}>{m.aantal}× gemeld</span>}
        {!m.categorieNaam && <span style={{ fontSize: 12, color: '#f2b33d' }}>Nog geen soort</span>}
      </span>
    </button>
  );
}

/** Standaardtaken op de telefoon: dezelfde lijst als de grote meldkamer, duimvriendelijk. */
function StandaardMobiel({ projectId, gezet }: { projectId: string; gezet: (id: string) => void }) {
  const [plekken, setPlekken] = useState<string[]>([]);
  useEffect(() => { api.dashboard(projectId).then(d => setPlekken(d.plekken)).catch(() => {}); }, [projectId]);
  return <Standaardtaken project={projectId} plekken={plekken} groot gezet={gezet} />;
}

function Blok({ titel, children, extra }: { titel: string; children: ReactNode; extra?: ReactNode }) {
  return (
    <section style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: '12px 12px', borderTop: '1px solid #232a31' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}><h2 style={{ ...kop, flex: 1, margin: 0 }}>{titel}</h2>{extra}</div>
      {children}
    </section>
  );
}

/** Soort van de melding (audit punt 4). Geen soort = goud: daar moet een mens naar kijken. */
function SoortKiezen({ r, bezig, doe }: { r: MeldingDetail; bezig: boolean; doe: (f: () => Promise<MeldingDetail>) => Promise<boolean> }) {
  const [soorten, setSoorten] = useState<{ sleutel: string; naam: string; icoon: string }[] | null>(null);
  const [open, setOpen] = useState(false);
  if (r.type === 'Taak' || (r.soort ?? '').startsWith('hulp-')) return null;
  const toon = () => { setOpen(!open); if (!soorten) api.soorten(r.id).then(setSoorten).catch(() => setSoorten([])); };
  return (
    <div data-soort style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <button onClick={toon} aria-expanded={open}
        style={{ ...knop(r.categorieNaam ? '#2c343c' : '#f2b33d'), justifyContent: 'flex-start' }}>
        <Icoon n="sell" s={18} />{r.categorieNaam ? `Soort: ${r.categorieNaam}` : 'Nog geen soort: kies er een'}
      </button>
      {open && (
        <div role="group" aria-label="Soort kiezen" style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
          {soorten === null && <span style={{ color: '#8a949e', fontSize: 14 }}>Laden…</span>}
          {soorten?.map(x => (
            <button key={x.sleutel} disabled={bezig} aria-pressed={r.categorie === x.sleutel}
              onClick={async () => { if (await doe(() => api.soortZetten(r.id, x.sleutel))) setOpen(false); }}
              style={{ ...knop(r.categorie === x.sleutel ? '#e6e9ec' : '#2c343c', r.categorie === x.sleutel), fontSize: 14 }}>
              <Icoon n={x.icoon} s={16} />{x.naam}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

const VIA = ['Portofoon', 'Telefoon', 'Mondeling', 'Eigen waarneming', 'Camerabeelden', 'Anders'];

function MobielDetail({ id, ververs, opGewijzigd, terug }: { id: string; ververs: number; opGewijzigd: () => void; terug: () => void }) {
  const [r, setR] = useState<MeldingDetail | null>(null);
  const [fout, setFout] = useState<string | null>(null);
  const [bezig, setBezig] = useState(false);
  const [team, setTeam] = useState<Personeelslid[] | null>(null);
  const [keuzes, setKeuzes] = useState<Afloop[]>([]);
  const [kiezen, setKiezen] = useState(false);
  const [aan, setAan] = useState<string[]>([]);
  const [notitie, setNotitie] = useState('');
  const [via, setVia] = useState('Portofoon');
  const [sluiten, setSluiten] = useState(false);
  const [toelichting, setToelichting] = useState('');
  const [nu, setNu] = useState(Date.now());

  useEffect(() => { api.afloop().then(setKeuzes).catch(() => {}); }, []);
  useEffect(() => { api.melding(id).then(d => { setR(d); setFout(null); }).catch((e: ApiFout) => setFout(e.message)); }, [id, ververs]);
  const projectVan = r?.projectId, aantal = r?.opdrachten.length;
  useEffect(() => { if (projectVan) api.personeel(projectVan).then(setTeam).catch(() => {}); }, [projectVan, aantal]);
  const wacht = r?.opdrachten.some(o => o.status === 'Uitgezet');
  useEffect(() => { if (!wacht) return; const t = setInterval(() => setNu(Date.now()), 1000); return () => clearInterval(t); }, [wacht]);
  useEffect(() => { window.scrollTo(0, 0); }, [id]);

  async function doe(f: () => Promise<MeldingDetail>): Promise<boolean> {
    setBezig(true);
    try { setR(await f()); setFout(null); opGewijzigd(); return true; }
    catch (e) { setFout((e as ApiFout).message); return false; }
    finally { setBezig(false); }
  }

  const open = r ? isOpen(r) : false;
  const snel = useMemo(() => r && open ? snelKeuzes(r, team) : [], [r, open, team]);
  const verschil = useMemo(() => r ? new Date(r.serverTijd).getTime() - Date.now() : 0, [r]);

  const terugKnop = (
    <button onClick={terug} style={{ ...knop(), border: 0, justifyContent: 'flex-start', padding: '0 12px', color: '#f2b33d' }}>
      <Icoon n="arrow_back" s={20} />Meldingen
    </button>
  );
  if (!r) return (
    <div>{terugKnop}
      {fout ? <div role="alert" style={{ padding: '8px 12px', color: '#ff5f57' }}>{fout}</div> : <div style={{ padding: '8px 12px', color: '#8a949e' }}>Melding laden…</div>}
    </div>
  );

  const [icon, col] = typeIcoon(r);
  const titel = `${r.type} · ${r.locatie || 'locatie onbekend'}`;
  const uitzetten = (ids: string[]) => doe(() => api.uitzetten(r.id, { id: uuid7(), titel, toegewezen: ids }));
  const c = r.contact;
  const vrij = (team ?? []).filter(p => p.id !== r.doorId);

  return (
    <div data-mobiel-detail={r.nummer}>
      {terugKnop}
      <div style={{ padding: '0 12px 12px', display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10 }}>
          <span aria-hidden="true" style={{ width: 40, height: 40, flex: 'none', display: 'flex', alignItems: 'center', justifyContent: 'center', background: col, color: '#0a0c0e', borderRadius: 'var(--sak-r-card)' }}><Icoon n={icon} s={22} /></span>
          <div style={{ flex: 1, minWidth: 0 }}>
            <h1 style={{ font: "700 22px Barlow, sans-serif", lineHeight: 1.15, margin: 0 }}>{r.type}</h1>
            <div style={{ font: "500 12px 'JetBrains Mono',monospace", color: '#8a949e' }}>{r.nummer} · {wanneer(r.tijd)}</div>
            <div style={{ fontSize: 13, color: '#8a949e' }}>{doorTekst(r)}{r.kanaalNaam ? ` · via ${r.kanaalNaam.toLowerCase()}` : ''}</div>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 4 }}>
            <span className="sak-pill" style={{ font: "700 12px 'JetBrains Mono',monospace", padding: '3px 9px', background: PRC[r.prioriteit], color: '#0a0c0e' }}>{r.prioriteit}</span>
            <span className="sak-pill" style={{ fontSize: 12, fontWeight: 700, padding: '2px 9px', background: RST[r.status] + '26', color: RST[r.status], whiteSpace: 'nowrap' }}>{r.status}</span>
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 15 }}>
          <Icoon n="location_on" s={18} st={{ color: '#8a949e' }} />{r.locatie || 'Locatie onbekend'}
        </div>
        {r.positie && <PositieRegel p={r.positie} />}
        {r.bron === 'medewerker' && getiktBinnen(r.voorvalTijd, r.tijd) && (
          <div style={{ font: "600 13px 'JetBrains Mono',monospace", color: '#f2b33d' }}>{getiktBinnen(r.voorvalTijd, r.tijd)!.replace('getikt', 'Getikt')}</div>
        )}
        {r.bron !== 'medewerker' && (
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', padding: '8px 10px', border: '1px solid #c792ea', background: 'rgba(199,146,234,.07)', fontSize: 14 }}>
            <Icoon n={'naam' in c ? 'call' : 'visibility_off'} s={18} st={{ color: '#c792ea' }} />
            {'naam' in c
              ? <span>Melder: {c.naam || 'onbekend'} · <a href={`tel:${c.telefoon}`} style={{ color: '#f2b33d' }}>{c.telefoon}</a></span>
              : <span>Anonieme melding: melder is niet te bereiken</span>}
          </div>
        )}
        {r.ai && <MeldingAiKaart r={r} bezig={bezig} doe={doe} groot />}
        {r.tekst && <div style={{ fontSize: 16, lineHeight: 1.45 }}>{r.tekst}</div>}
        {r.fotoIds.length > 0 && (
          <div data-fotos style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0,1fr))', gap: 6 }}>
            {r.fotoIds.map(f => (
              <a key={f} href={`/api/sak/meldingen/${r.id}/fotos/${f}`} target="_blank" rel="noreferrer" aria-label="Foto groot openen">
                <img src={`/api/sak/meldingen/${r.id}/fotos/${f}`} alt="Foto bij de melding" loading="lazy"
                  style={{ width: '100%', aspectRatio: '1', objectFit: 'cover', display: 'block', border: '1px solid #232a31' }} />
              </a>
            ))}
          </div>
        )}
        <SoortKiezen r={r} bezig={bezig} doe={doe} />
        {r.status === 'Opgelost' && r.opgelost && (
          <div style={{ padding: '8px 10px', border: '1px solid #4fd18b', background: 'rgba(79,209,139,.07)', fontSize: 14 }}>
            {r.opgelost.via === 'medewerker' ? 'Afgerond door' : 'Opgelost door'} {r.opgelost.naam} om {wanneer(r.opgelost.tijd)}
            {r.afloopNaam ? ` · ${r.afloopNaam}` : ''}{r.opgelost.notitie ? `: ${r.opgelost.notitie}` : ''}
          </div>
        )}
        {fout && <div role="alert" style={{ color: '#ff5f57', fontSize: 14 }}>{fout}</div>}
        {open && r.status === 'Nieuw' && (
          <button disabled={bezig} onClick={() => doe(() => api.behandelen(r.id))} style={knop(NEUTRAAL)}>
            <Icoon n="pan_tool" s={18} />In behandeling nemen
          </button>
        )}
      </div>

      {r.soort === 'hulp-sanitair' && open && (
        <div style={{ padding: '0 12px 12px' }}><SanitairAntwoord bezig={bezig} antwoord={async (ok, t) => { await doe(() => api.sanitair(r.id, ok, t)); }} /></div>
      )}

      {open && (
        <Blok titel="Uitzetten">
          {snel.length > 0 && (
            <div role="group" aria-label="Snel uitzetten" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {snel.map(x => (
                <button key={x.label + x.ids.join()} disabled={bezig} onClick={() => uitzetten(x.ids)}
                  style={{ ...knop('#f2b33d'), background: 'rgba(242,179,61,.12)', justifyContent: 'flex-start', textAlign: 'left' }}>
                  <Icoon n="bolt" s={18} />
                  <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{x.namen}</span>
                  <span style={{ fontWeight: 400, fontSize: 13, opacity: .85 }}>{x.label === 'Vrij' ? 'vrij' : x.label.replace(/^Op /, 'op ')}</span>
                </button>
              ))}
            </div>
          )}
          {!kiezen
            ? <button onClick={() => setKiezen(true)} style={knop()}><Icoon n="group_add" s={18} />Zelf kiezen wie</button>
            : (
              <div data-uitzetten style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                {team === null && <div style={{ color: '#8a949e', fontSize: 14 }}>Personeel laden…</div>}
                {team !== null && vrij.length === 0 && <div style={{ color: '#8a949e', fontSize: 14 }}>Geen personeel ingecheckt voor dit evenement.</div>}
                {vrij.map(p => {
                  const on = aan.includes(p.id);
                  return (
                    <label key={p.id} style={{ display: 'flex', alignItems: 'center', gap: 10, minHeight: 44, padding: '4px 8px', border: `1px solid ${on ? '#f2b33d' : '#232a31'}`, background: on ? 'rgba(242,179,61,.08)' : 'transparent', cursor: 'pointer' }}>
                      <input type="checkbox" checked={on} onChange={() => setAan(on ? aan.filter(x => x !== p.id) : [...aan, p.id])} style={{ width: 20, height: 20, accentColor: '#f2b33d' }} />
                      <span style={{ flex: 1, minWidth: 0 }}>
                        <span style={{ display: 'block', fontSize: 15 }}>{p.naam}</span>
                        <span style={{ display: 'block', fontSize: 12, color: '#8a949e' }}>{[p.rol, p.post, p.groep].filter(Boolean).join(' · ')}</span>
                      </span>
                      <span style={{ fontSize: 12, color: p.status === 'Vrij' ? '#4fd18b' : '#8a949e', textAlign: 'right' }}>{p.opdracht ?? p.status}</span>
                    </label>
                  );
                })}
                <div style={{ display: 'flex', gap: 6, marginTop: 4 }}>
                  <button disabled={bezig || !aan.length} onClick={async () => { if (await uitzetten(aan)) { setAan([]); setKiezen(false); } }}
                    style={{ ...knop('#f2b33d', aan.length > 0), flex: 1, opacity: aan.length ? 1 : .5 }}>
                    Uitzetten{aan.length ? ` naar ${aan.length}` : ''}
                  </button>
                  <button onClick={() => { setKiezen(false); setAan([]); }} style={knop()}>Annuleer</button>
                </div>
              </div>
            )}
        </Blok>
      )}

      <Blok titel="Uitgezet naar" extra={<span style={{ font: "500 12px 'JetBrains Mono',monospace", color: '#8a949e' }}>{r.opdrachten.length}</span>}>
        {r.opdrachten.length === 0 && <div style={{ fontSize: 14, color: '#8a949e' }}>
          {(r.whatsappTaken ?? []).length ? `Geen opdracht in de app; ${(r.whatsappTaken ?? []).length} taak/taken via WhatsApp (zie Taken via WhatsApp).` : 'Nog niemand naar deze melding gestuurd.'}
        </div>}
        {r.opdrachten.map(o => {
          const verstreken = nu + verschil - new Date(o.uitgezetOp).getTime();
          const teLaat = o.doorgezetOp !== null || verstreken > o.termijnS * 1000;
          const loopt = o.status !== 'Afgerond' && o.status !== 'Ingetrokken';
          return (
            <div key={o.id} data-opdracht={o.id} style={{ border: '1px solid #232a31', borderLeft: `4px solid ${TSC[o.status]}`, background: '#0d1013', padding: '8px 10px', display: 'flex', flexDirection: 'column', gap: 4 }}>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <span style={{ flex: 1, fontSize: 15, fontWeight: 600 }}>{o.toegewezen.map(t => t.naam).join(', ')}</span>
                <span style={{ fontSize: 13, fontWeight: 700, color: TSC[o.status] }}>{o.status}</span>
              </div>
              <div style={{ font: "500 11px 'JetBrains Mono',monospace", color: '#8a949e' }}>
                {VOLGORDE.filter(v => o.tijden[v]).map(v => `${v} ${tijdSec(o.tijden[v]!)}`).join(' · ')}
              </div>
              {o.status === 'Uitgezet' && (
                <div style={{ fontSize: 13, color: teLaat ? '#ff5f57' : '#f2d64b' }}>
                  {!teLaat ? `Wacht op ontvangst · nog ${mmss(o.termijnS * 1000 - verstreken)}`
                    : `Niet bevestigd na ${mmss(verstreken)}${o.doorgezetNaar ? ` · doorgezet naar ${o.doorgezetNaar.naam}` : ''}`}
                </div>
              )}
              {o.verzoek && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: 8, border: '1px solid #f2b33d' }}>
                  <span style={{ fontSize: 14, color: '#f2b33d' }}>{o.verzoek.naam} vraagt terug te zetten naar {o.verzoek.status}{o.verzoek.reden ? `: ${o.verzoek.reden}` : ''}</span>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button disabled={bezig} onClick={() => doe(() => api.opdrachtStatus(o.id, o.verzoek!.status))} style={{ ...knop('#f2b33d', true), flex: 1 }}>Terugzetten</button>
                    <button disabled={bezig} onClick={() => doe(() => api.verzoekAfwijzen(o.id))} style={{ ...knop(), flex: 1 }}>Afwijzen</button>
                  </div>
                </div>
              )}
              {loopt && (
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                  {o.status !== 'Ter plaatse' && (
                    <button disabled={bezig} onClick={() => doe(() => api.opdrachtStatus(o.id, 'Ter plaatse'))} style={{ ...knop('#c792ea'), minHeight: 38, fontSize: 14, flex: 1 }}>Ter plaatse</button>
                  )}
                  <button disabled={bezig} onClick={() => doe(() => api.opdrachtStatus(o.id, 'Afgerond'))} style={{ ...knop('#4fd18b'), minHeight: 38, fontSize: 14, flex: 1 }}>Afgerond</button>
                  <button disabled={bezig} onClick={() => doe(() => api.opdrachtIntrekken(o.id))} style={{ ...knop(), minHeight: 38, fontSize: 14, flex: 1 }}>Intrekken</button>
                </div>
              )}
            </div>
          );
        })}
      </Blok>

      <Blok titel="Notitie">
        <select aria-label="Hoe kwam dit binnen" value={via} onChange={e => setVia(e.target.value)} style={invoer}>
          {VIA.map(v => <option key={v}>{v}</option>)}
        </select>
        <textarea aria-label="Notitie" value={notitie} onChange={e => setNotitie(e.target.value)} rows={2} maxLength={2000}
          placeholder="Bv. vriendin is bij haar, ambulance gebeld…" style={{ ...invoer, resize: 'vertical' }} />
        <button disabled={bezig || !notitie.trim()} style={{ ...knop(), opacity: notitie.trim() ? 1 : .5 }}
          onClick={async () => { if (await doe(() => api.notitie(r.id, notitie.trim(), via))) { setNotitie(''); setVia('Portofoon'); } }}>
          Notitie toevoegen
        </button>
        <Laatste r={r} />
      </Blok>

      {open && (
        <Blok titel="Afsluiten">
          {!sluiten
            ? <button onClick={() => setSluiten(true)} style={{ ...knop('#4fd18b'), background: 'rgba(79,209,139,.12)' }}><Icoon n="task_alt" s={18} />Afsluiten…</button>
            : (
              <div role="region" aria-label="Afsluiten" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <textarea aria-label="Afhandeling" value={toelichting} onChange={e => setToelichting(e.target.value)} rows={2}
                  placeholder="Toelichting (mag leeg)" style={{ ...invoer, resize: 'vertical' }} />
                <div style={{ fontSize: 13, color: '#8a949e' }}>Hoe liep het af? Eén tik sluit de melding.</div>
                <div role="group" aria-label="Hoe liep het af" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {keuzes.map(k => (
                    <button key={k.sleutel} disabled={bezig} data-afloop={k.sleutel} onClick={() => doe(() => api.oplossen(r.id, toelichting.trim(), k.sleutel))}
                      style={{ ...knop(), justifyContent: 'flex-start' }}>{k.naam}</button>
                  ))}
                  <button disabled={bezig} onClick={() => doe(() => api.oplossen(r.id, toelichting.trim(), null))} style={{ ...knop(), justifyContent: 'flex-start', color: '#c3cad1' }}>Zonder afloop sluiten</button>
                  {(r.bron === 'publiek' || r.bron === 'whatsapp') && (<>
                    <button disabled={bezig} onClick={() => doe(() => api.afwijzen(r.id))} style={{ ...knop(), justifyContent: 'flex-start', color: '#8a949e' }}>Afwijzen: geen echte melding</button>
                    <button disabled={bezig} onClick={() => doe(() => api.afwijzen(r.id, 'vals'))} style={{ ...knop(), justifyContent: 'flex-start', color: '#ff5f57' }}>Afwijzen: valse melding (grap)</button>
                  </>)}
                  <button onClick={() => setSluiten(false)} style={{ ...knop(), border: 0, color: '#8a949e' }}>Annuleer</button>
                </div>
              </div>
            )}
        </Blok>
      )}
      {r.status === 'Opgelost' && (
        <Blok titel="Heropenen">
          <button disabled={bezig} onClick={() => doe(() => api.heropenen(r.id, 'Heropend via de mobiele meldkamer'))} style={knop('#f2b33d')}>
            <Icoon n="restart_alt" s={18} />Weer open zetten
          </button>
        </Blok>
      )}
      {(r.gesprekken?.length || (r.bron !== 'medewerker' && 'naam' in c && c.telefoon)) ? (
        <div data-mobiel-gesprek style={{ padding: '12px', borderTop: '1px solid #232a31', display: 'flex', flexDirection: 'column', gap: 8 }}>
          <GesprekBlok gesprekken={r.gesprekken ?? []} sectiekop={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }} sectietitel={kop}
            ververs={() => { api.melding(r.id).then(setR).catch(() => {}); }} />
          {r.bron !== 'medewerker' && <MelderAppen r={r} ververs={() => { api.melding(r.id).then(setR).catch(() => {}); }} />}
        </div>
      ) : null}
      <div style={{ padding: '12px', fontSize: 13, color: '#8a949e', borderTop: '1px solid #232a31' }}>
        Incident, samenvoegen, herkomst en herverdelen:{' '}
        <Link to={`/sak/meldkamer?project=${r.projectId}&m=${r.id}`} style={{ color: '#f2b33d' }}>open in de grote meldkamer</Link>.
      </div>
    </div>
  );
}

/** De laatste drie regels van het logboek, kort. De hele tijdlijn staat op de grote meldkamer. */
const LOGNAAM: Record<string, string> = {
  binnengekomen: 'Binnengekomen', in_behandeling: 'In behandeling genomen', notitie: 'Notitie', opgelost: 'Opgelost', heropend: 'Heropend',
  afgewezen: 'Afgewezen', 'opdracht.uitgezet': 'Uitgezet', 'opdracht.status': 'Status', 'opdracht.ingetrokken': 'Opdracht ingetrokken',
  'opdracht.doorgezet': 'Niet bevestigd, doorgezet', 'opdracht.verslag': 'Verslag', 'gesprek.in': 'Bericht van de melder',
  'gesprek.uit': 'Antwoord aan de melder', samengevoegd: 'Samengevoegd', soort: 'Soort gewijzigd', prioriteit: 'Prioriteit gewijzigd',
};
function Laatste({ r }: { r: MeldingDetail }) {
  const regels = r.logboek.slice(-3);
  if (!regels.length) return null;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 2, marginTop: 4 }}>
      <div style={{ fontSize: 12, color: '#8a949e' }}>Laatst in het logboek</div>
      {regels.map((l, i) => {
        const d = l.details;
        const wat = l.actie === 'notitie' ? `Notitie: ${String(d.tekst ?? '')}`
          : l.actie === 'opdracht.status' ? `${String(d.status ?? '')}: ${String(d.titel ?? '')}`
          : (LOGNAAM[l.actie] ?? l.actie);
        return (
          <div key={i} style={{ display: 'grid', gridTemplateColumns: '64px minmax(0,1fr)', gap: 6, fontSize: 13 }}>
            <span style={{ fontFamily: "'JetBrains Mono',monospace", color: '#c3cad1' }}>{tijdSec(l.tijd)}</span>
            <span style={{ color: '#c3cad1', overflowWrap: 'anywhere' }}>{wat}{l.door ? <span style={{ color: '#8a949e' }}> · {l.door}</span> : null}</span>
          </div>
        );
      })}
    </div>
  );
}

function MobielBerichten({ projectId, berichten, fout, personeel, gezien, klaar }: {
  projectId: string | null; berichten: Bericht[] | null; fout: string | null; personeel: Personeelslid[]; gezien: string;
  klaar: (b: Bericht[]) => void;
}) {
  const [aan, setAan] = useState('iedereen');
  const [prio, setPrio] = useState<Prio | null>(null);
  const [tekst, setTekst] = useState('');
  const [bezig, setBezig] = useState(false);
  const [stuurFout, setStuurFout] = useState<string | null>(null);
  const [reageer, setReageer] = useState<{ op: string; bij: string; tekst: string } | null>(null);
  const groepen = useMemo(() => {
    const g = new Map<string, string>();
    for (const p of personeel) if (p.groepId && p.groep) g.set(p.groepId, p.groep);
    return [...g.entries()];
  }, [personeel]);

  if (!projectId) return <div style={{ padding: '16px 12px', color: '#8a949e' }}>Berichten horen bij één evenement. Kies er bovenaan een.</div>;

  async function stuur() {
    if (!tekst.trim() || !projectId) return;
    const [soort, id] = aan.includes(':') ? aan.split(':') : [aan, null];
    setBezig(true);
    try {
      const b = await api.stuurBericht({ id: uuid7(), project: projectId, aan: soort as 'iedereen' | 'groep' | 'persoon', aanId: id, tekst: tekst.trim(), prioriteit: prio });
      klaar(b.berichten); setTekst(''); setPrio(null); setStuurFout(null);
    } catch (e) { setStuurFout((e as ApiFout).message); }
    finally { setBezig(false); }
  }
  /** Reageren op een bericht van het personeel: de server stuurt het naar wie het schreef, in dezelfde draad. */
  async function antwoord() {
    if (!reageer?.tekst.trim() || !projectId) return;
    setBezig(true);
    try {
      const b = await api.stuurBericht({ id: uuid7(), project: projectId, aan: 'persoon', aanId: null, tekst: reageer.tekst.trim(), prioriteit: null, antwoordOp: reageer.op });
      klaar(b.berichten); setReageer(null); setStuurFout(null);
    } catch (e) { setStuurFout((e as ApiFout).message); }
    finally { setBezig(false); }
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column' }}>
      <form aria-label="Nieuw bericht" onSubmit={e => { e.preventDefault(); stuur(); }} style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: 12, borderBottom: '1px solid #232a31', background: '#0d1013' }}>
        <select aria-label="Aan" value={aan} onChange={e => setAan(e.target.value)} style={invoer}>
          <option value="iedereen">Aan iedereen</option>
          {groepen.length > 0 && <optgroup label="Groep">{groepen.map(([id, naam]) => <option key={id} value={`groep:${id}`}>{naam}</option>)}</optgroup>}
          {personeel.length > 0 && <optgroup label="Persoon">{personeel.map(p => <option key={p.id} value={`persoon:${p.id}`}>{p.naam}{p.rol ? ` (${p.rol})` : ''}</option>)}</optgroup>}
        </select>
        <textarea aria-label="Bericht" value={tekst} onChange={e => setTekst(e.target.value)} rows={3} maxLength={1000} placeholder="Bericht aan het personeel" style={{ ...invoer, resize: 'vertical' }} />
        <div role="group" aria-label="Prioriteit" style={{ display: 'flex', gap: 6 }}>
          {([null, 'P1', 'P2', 'P3'] as const).map(p => (
            <button type="button" key={p ?? 'geen'} onClick={() => setPrio(p)} aria-pressed={prio === p}
              style={{ ...knop(p ? PRC[p] : '#8a949e', prio === p), flex: 1, minHeight: 38, fontSize: 14 }}>{p ?? 'Geen'}</button>
          ))}
        </div>
        {stuurFout && <div role="alert" style={{ color: '#ff5f57', fontSize: 14 }}>{stuurFout}</div>}
        <button type="submit" disabled={bezig || !tekst.trim()} style={{ ...knop('#f2b33d', !!tekst.trim()), opacity: tekst.trim() ? 1 : .5 }}>
          <Icoon n="send" s={18} />Versturen
        </button>
      </form>
      {fout && <div role="alert" style={{ padding: '8px 12px', color: '#ff5f57' }}>Berichten ophalen lukte niet: {fout}. Wat hieronder staat kan verouderd zijn.</div>}
      {berichten === null && !fout && <div style={{ padding: '12px', color: '#8a949e' }}>Berichten laden…</div>}
      {berichten !== null && berichten.length === 0 && <div style={{ padding: '12px', color: '#8a949e' }}>Nog geen berichten voor dit evenement.</div>}
      {(berichten ?? []).slice(0, 50).map(b => (
        <div key={b.id} data-bericht={b.id} style={{ padding: '10px 12px', borderBottom: '1px solid #161b20', borderLeft: `4px solid ${b.prioriteit ? PRC[b.prioriteit] : b.vanMeldkamer ? '#2c343c' : '#f2b33d'}`, background: !b.vanMeldkamer && b.tijd > gezien ? 'rgba(242,179,61,.06)' : 'transparent' }}>
          <div style={{ display: 'flex', gap: 6, alignItems: 'baseline', fontSize: 13, color: '#8a949e' }}>
            <span style={{ fontFamily: "'JetBrains Mono',monospace", color: '#c3cad1' }}>{tijd(b.tijd)}</span>
            <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{b.van} → {b.aanNaam}</span>
            {b.prioriteit && <span style={{ font: "700 11px 'JetBrains Mono',monospace", color: PRC[b.prioriteit] }}>{b.prioriteit}</span>}
          </div>
          <div style={{ fontSize: 15, marginTop: 2, overflowWrap: 'anywhere' }}>{b.tekst}</div>
          {b.media.length > 0 && <div style={{ fontSize: 12, color: '#8a949e' }}>{b.media.length} bijlage(n): te zien op de grote meldkamer</div>}
          {!b.vanMeldkamer && (reageer?.bij === b.id && reageer ? (
            <form aria-label="Reactie" onSubmit={e => { e.preventDefault(); antwoord(); }} style={{ display: 'flex', gap: 6, marginTop: 6 }}>
              <input aria-label="Reactie" autoFocus value={reageer.tekst} maxLength={1000} placeholder={`Reactie aan ${b.van}`}
                onChange={e => setReageer({ ...reageer, tekst: e.target.value })} style={{ ...invoer, flex: 1 }} />
              <button type="submit" aria-label="Reactie versturen" disabled={bezig || !reageer.tekst.trim()} style={{ ...knop('#f2b33d', !!reageer.tekst.trim()), padding: '0 10px' }}><Icoon n="send" s={18} /></button>
              <button type="button" aria-label="Annuleer" onClick={() => setReageer(null)} style={{ ...knop(), border: 0, padding: '0 6px', color: '#8a949e' }}><Icoon n="close" s={18} /></button>
            </form>
          ) : (
            <button onClick={() => setReageer({ op: b.antwoordOp ?? b.id, bij: b.id, tekst: '' })}
              style={{ ...knop(), minHeight: 36, marginTop: 6, padding: '0 10px', fontSize: 13, color: '#f2b33d', borderColor: '#2c343c' }}>
              <Icoon n="reply" s={16} />Reageer
            </button>
          ))}
        </div>
      ))}
    </div>
  );
}
