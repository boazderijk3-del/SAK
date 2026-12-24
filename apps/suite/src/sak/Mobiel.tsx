// SAK Mobiel voor beveiligers, EHBO en teamleider: specs/SAK Mobiel.md (bindend)
// en 08-personeel-en-communicatie.md.
//
// Wat hier (nog) NIET staat: dienst starten met pincode, vergrendelen, de
// offline wachtrij, melden (behalve onveilige situaties), kaart, registers, terugkoppeling. De tabbalk heeft
// daarom alleen Taken en Berichten. Een knop die niets doet is erger dan een
// knop die er niet is. Bovenaan Taken staan de hulpknoppen (Boaz, 08-12-2026).
import { KOP } from './stijl';
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { useSessie } from '../sessie/sessie';
import { ApiFout, mmss, tijd, useStroom, type OpdrachtStatus } from './api';
import type { Verstuur } from './MobielExtra';
import { mobiel, type Hulpvraag, type Ik, type Knop, type MijnDing, type MijnStand, type MobielOpdracht } from './mobiel-api';
import { HulpKnoppen, MobielBerichten, PRIO, vanAan } from './MobielHulp';
import type { Bericht } from './api';
import { TSC, VOLGORDE } from './Uitzetten';
import { uuid7 } from './uuid7';
import { GevondenLijst, OpdrachtActies } from './MobielVerslag';
import { PushKnop, WhatsappKaart } from './MobielPush';
import { Teller } from './MobielTeller';
import { ShiftKaart } from './MobielShift';
import { Deur, GevondenKnop, MobielIncidenten, UitvraagKaarten } from './MobielExtra';
import { mobielInc, type Uitvraag } from './incident-api';
import { useWachtrij } from './wachtrij';
import { ReferentieBalk, useVerdieping } from './MobielVerdieping';
import { plekBijHulp } from './sensoren';
import { LocatieKnop } from './MobielPlek';
import { NoodknopKaart } from './MobielNoodknop';
import { BeeldKnop } from './MobielBeeld';
import { SakSchild } from '../onderdelen/SakSchild';
import type { Rechten } from './werkplekken';
import { Alarmen } from './MobielAlarmen';
import { MobielAfgehandeld, Snelkoppelingen, useToestelStand } from './MobielLeiding';
import { OnveiligMobiel } from './MobielOnveilig';
import { pakRondleidingNu, Rondleiding, RondleidingKaart, rondleidingGezien, STAPPEN_TELEFOON, zetRondleidingGezien } from '../handboek/Rondleiding';

const ms = (n: string, s: number, st: CSSProperties = {}) =>
  <span aria-hidden="true" style={{ fontFamily: "'Material Symbols Sharp'", fontSize: s, lineHeight: 1, fontFeatureSettings: "'liga'", ...st }}>{n}</span>;
const kop: CSSProperties = { ...KOP };
// De volgende stap van een eigen opdracht (stroomlijnen, Boaz 10-12-2026): één grote knop
// die meeloopt in plaats van drie statusknoppen. Ter plaatse mag je overslaan.
const VOLGENDE: Partial<Record<OpdrachtStatus, OpdrachtStatus>> = { Ontvangen: 'Onderweg', Onderweg: 'Ter plaatse' };
const BALK: OpdrachtStatus[] = ['Ontvangen', 'Onderweg', 'Ter plaatse', 'Afgerond'];
// Laatst bekende stand per toestel: zonder bereik opent de app dan met wat je
// had (de balk zegt dat het verouderd kan zijn), niet met een leeg scherm.
const bewaard = <T,>(k: string): T | null => { try { return JSON.parse(localStorage.getItem('sak-mobiel-' + k) ?? 'null'); } catch { return null; } };
const bewaar = <T,>(k: string) => (v: T) => { try { localStorage.setItem('sak-mobiel-' + k, JSON.stringify(v)); } catch { /* vol */ } return v; };
const TEAMKLEUR = (s: string) => s === 'Vrij' ? '#4fd18b' : s === 'Niet bevestigd' ? '#ff5f57' : (TSC[s as OpdrachtStatus] ?? '#8a949e');

export function Mobiel() {
  const { gebruiker } = useSessie();
  const meldkamerRol = gebruiker?.rollen.sak === 'beheerder' || gebruiker?.rollen.sak === 'centralist';
  const [ik, setIk] = useState<Ik | null>(() => bewaard<Ik>('ik'));
  const [stand, setStand] = useState<MijnStand | null>(() => bewaard<MijnStand>('stand'));
  const [fout, setFout] = useState<string | null>(null);
  const [geenToegang, setGeenToegang] = useState(false);
  const [spullen, setSpullen] = useState<MijnDing[] | null>(null);
  const [kapot, setKapot] = useState<{ id: string; tekst: string; opdracht: string } | null>(null);
  const [taak, setTaak] = useState<{ titel: string; locatie: string; aan: string[]; standaardtaakId?: string | null } | null>(null);
  const [standaard, setStandaard] = useState<{ id: string; titel: string; locatie: string }[]>([]);
  const [verdeel, setVerdeel] = useState<{ id: string; aan: string[] } | null>(null);
  const [vraag, setVraag] = useState<{ id: string; status: OpdrachtStatus | null; reden: string } | null>(null);
  const [bezig, setBezig] = useState(false);
  const [nu, setNu] = useState(Date.now());
  const [tab, setTab] = useState<'taken' | 'ber' | 'inc' | 'deur' | 'af'>('taken');
  const [uitvragen, setUitvragen] = useState<Uitvraag[] | null>(null);
  const [ververs, setVervers] = useState(0);
  const [hulp, setHulp] = useState<Hulpvraag[] | null>(null);
  const [berichten, setBerichten] = useState<Bericht[] | null>(() => bewaard<Bericht[]>('berichten'));
  // Tot wanneer de berichten gelezen zijn: per toestel, niet op de server.
  const [gezien, setGezien] = useState(() => localStorage.getItem('sak-berichten-gezien') ?? '');
  // Rondleiding (handboek): de kaart tot je hem start of wegtikt; "opnieuw doen" in het handboek start hem meteen.
  const [rondleiding, setRondleiding] = useState<'kaart' | 'bezig' | null>(() => pakRondleidingNu() ? 'bezig' : rondleidingGezien() ? null : 'kaart');

  const weg = (e: ApiFout) => { if (e.status === 401 || e.status === 403) setGeenToegang(true); setFout(e.message); };
  const laadBerichten = useCallback(() => { mobiel.berichten().then(setBerichten).catch(weg); }, []);
  const laad = useCallback(() => {
    mobiel.stand().then(s => { setStand(s); setFout(null); }).catch(weg);
    mobiel.materiaal().then(m => setSpullen(m.materiaal)).catch(() => {});
    mobiel.hulp().then(setHulp).catch(weg);
    mobielInc.mijnUitvragen().then(setUitvragen).catch(() => {});
    setVervers(n => n + 1);
    laadBerichten();
  }, [laadBerichten]);
  // Elke stand die op het scherm komt (ook een tik zonder bereik) is de laatst bekende.
  useEffect(() => { if (stand) bewaar<MijnStand>('stand')(stand); }, [stand]);
  useEffect(() => { if (berichten) bewaar<Bericht[]>('berichten')(berichten); }, [berichten]);
  const wacht = useWachtrij(laad);
  // Het puntje in Beheer: staan meldingen en locatie aan op deze telefoon?
  useToestelStand(ik !== null && ik.plekken.length > 0);
  const verd = useVerdieping();
  // Seintjes komen in vlagen (de centralist zet vijf opdrachten uit): bundel ze
  // 300 ms en haal alleen op wat veranderde. Met 80 telefoons scheelt dat
  // honderden verzoeken per druk op een knop (belastingtest 09-12-2026).
  const vlaag = useRef<{ t: number | null; wat: Set<string>; eerder: boolean }>({ t: null, wat: new Set(), eerder: false });
  const opSein = useCallback((soort: string, data?: string) => {
    let d: unknown = null;
    try { d = data ? JSON.parse(data) : null; } catch { /* dan alles */ }
    const o = (d && typeof d === 'object' ? d : {}) as Record<string, unknown>;
    if (soort === 'opdracht' && verd.opSein(o)) return;
    const wat = vlaag.current.wat;
    if (soort === 'bericht') wat.add('berichten');
    else if (soort !== 'opdracht') wat.add('alles');
    else if ('hulp' in o) wat.add('hulp');
    else if ('materiaal' in o) wat.add('materiaal');
    else if ('uitvraag' in o) wat.add('uitvragen');
    else if ('toegewezen' in o) wat.add('stand');
    else wat.add('alles');
    if (vlaag.current.t !== null) return;
    // Opnieuw verbonden (na een herstart van de server doen ALLE telefoons dat
    // tegelijk): wacht een willekeurig stukje van 2 s, zodat ze niet in één klap ophalen.
    const opnieuw = soort === 'hallo' && vlaag.current.eerder;
    if (soort === 'hallo') vlaag.current.eerder = true;
    vlaag.current.t = window.setTimeout(() => {
      const w = new Set(wat);
      wat.clear();
      vlaag.current.t = null;
      if (w.has('alles')) { laad(); return; }
      if (w.has('stand')) { mobiel.stand().then(s => { setStand(s); setFout(null); }).catch(weg); setVervers(n => n + 1); }
      if (w.has('hulp')) mobiel.hulp().then(setHulp).catch(weg);
      if (w.has('materiaal')) mobiel.materiaal().then(m => setSpullen(m.materiaal)).catch(() => {});
      if (w.has('uitvragen')) { mobielInc.mijnUitvragen().then(setUitvragen).catch(() => {}); setVervers(n => n + 1); }
      if (w.has('berichten')) laadBerichten();
    }, opnieuw ? 300 + Math.random() * 2000 : 300);
  }, [laad, laadBerichten, verd.opSein]); // eslint-disable-line react-hooks/exhaustive-deps
  const verbonden = useStroom(opSein, '/api/mobiel/stroom', ['opdracht', 'bericht']);
  useEffect(() => { if (verbonden) void wacht.leeg(); }, [verbonden]); // eslint-disable-line react-hooks/exhaustive-deps
  const laadIk = useCallback(() => { mobiel.ik().then(bewaar('ik')).then(setIk).catch(weg); }, []);
  useEffect(laadIk, [laadIk]);
  // Aangemeld maar nog geen rol: kijk elke 10 s of beheer hem al geplaatst heeft.
  const wachtOpRol = ik !== null && ik.plekken.length > 0 && ik.plekken.every(p => p.rol === null);
  useEffect(() => {
    if (!wachtOpRol) return;
    const t = setInterval(laadIk, 10_000);
    return () => clearInterval(t);
  }, [wachtOpRol, laadIk]);
  useEffect(laad, [laad]);
  useEffect(() => { const t = setInterval(() => setNu(Date.now()), 1000); return () => clearInterval(t); }, []);
  useEffect(() => { document.title = 'SAK · Mobiel'; }, []);

  const verschil = useMemo(() => stand ? new Date(stand.serverTijd).getTime() - Date.now() : 0, [stand]);
  const verstreken = (o: MobielOpdracht) => nu + verschil - new Date(o.uitgezetOp).getTime();

  async function doe(f: () => Promise<MijnStand>) {
    setBezig(true);
    try { setStand(await f()); setFout(null); }
    catch (e) { setFout((e as ApiFout).message); }
    finally { setBezig(false); }
  }

  const plek = ik?.plekken[0];
  const nieuw = (stand?.opdrachten ?? []).filter(o => o.status === 'Uitgezet');   // oudste eerst (server)
  const ack = nieuw[0];
  const lopend = (stand?.opdrachten ?? []).filter(o => o.status !== 'Uitgezet' && o.status !== 'Afgerond');
  const stuk = fout !== null || (stand !== null && !verbonden);
  const ongelezen = (berichten ?? []).filter(b => b.vanId !== ik?.id && b.tijd > gezien);
  const aantalOngelezen = ongelezen.length;
  // Een nieuw bericht laat het toestel trillen (waar dat kan).
  const [vorigAantal, setVorigAantal] = useState(0);
  useEffect(() => {
    if (aantalOngelezen > vorigAantal) navigator.vibrate?.(ongelezen.some(b => b.prioriteit === 'P1') ? [300, 120, 300, 120, 300] : [200, 100, 200]);
    setVorigAantal(aantalOngelezen);
  }, [aantalOngelezen]); // eslint-disable-line react-hooks/exhaustive-deps
  // Op de tab Berichten is alles wat binnenkomt gelezen.
  useEffect(() => {
    if (tab !== 'ber' || !berichten?.length) return;
    const laatst = berichten[0].tijd;
    if (laatst > gezien) { setGezien(laatst); localStorage.setItem('sak-berichten-gezien', laatst); }
  }, [tab, berichten, gezien]);

  // Status van een eigen opdracht: bij geen bereik meteen op het scherm, en in de wachtrij.
  async function zetStatus(id: string, status: OpdrachtStatus, titel: string) {
    setBezig(true);
    try {
      const u = await wacht.verstuur<MijnStand>(`/api/mobiel/opdrachten/${id}/status`, { status }, `${titel}: ${status}`);
      if (u.klaar) setStand(u.data);
      else setStand(s => s && { ...s, opdrachten: s.opdrachten.map(o => o.id === id ? { ...o, status } : o) });
      setFout(null);
    } catch (e) { setFout((e as ApiFout).message); }
    finally { setBezig(false); }
  }
  async function vraagHulp(knop: Knop, reden: string | null, tekst: string): Promise<boolean> {
    setBezig(true);
    // Verdieping (alleen in de app) en GPS: meten op het moment van de tik, versturen ná de hulpvraag.
    const meting = knop === 'sanitair' ? null : plekBijHulp(verd.startMeting());
    const id = uuid7();
    try {
      const u = await wacht.verstuur<{ hulp: Hulpvraag[] }>('/api/mobiel/hulp', { id, knop, reden, tekst }, `Hulpknop ${knop}`);
      if (u.klaar) setHulp(u.data.hulp);
      setFout(null);
      if (meting) void meting.then(m => wacht.verstuur(`/api/mobiel/hulp/${id}/positie`, m, 'Plek bij hulpknop')).catch(() => {});
      return true;
    }
    catch (e) { setFout((e as ApiFout).message); return false; }
    finally { setBezig(false); }
  }
  async function sluitHulp(id: string) {
    setBezig(true);
    try { setHulp(await mobiel.sluitHulp(id)); setFout(null); }
    catch (e) { setFout((e as ApiFout).message); }
    finally { setBezig(false); }
  }
  async function stuur(tekst: string, antwoordOp: string | null = null, media: string[] = []): Promise<boolean> {
    setBezig(true);
    try {
      // Foto's en filmpjes zijn al geüpload en dus alleen met verbinding; tekst kan wachten.
      if (media.length) { setBerichten(await mobiel.stuur(uuid7(), tekst, antwoordOp, media)); setFout(null); return true; }
      const u = await wacht.verstuur<{ berichten: Bericht[] }>('/api/mobiel/berichten', { id: uuid7(), tekst, antwoordOp, media: [] }, `Bericht: ${tekst.slice(0, 40)}`);
      if (u.klaar) setBerichten(u.data.berichten);
      setFout(null); return true;
    }
    catch (e) { setFout((e as ApiFout).message); return false; }
    finally { setBezig(false); }
  }

  // Incidenten alleen voor teamleider en EHBO (de server bepaalt wat ze zien). De deur en de lijst met
  // gevonden voorwerpen per werkplek (werkplekken.py): schoonmaak of stroom ziet geen deurlijst.
  const leiding = (ik?.plekken ?? []).some(p => p.rol === 'Teamleider' || p.rol === 'Hoofd beveiliging');
  const magInc = leiding || (ik?.plekken ?? []).some(p => p.rol === 'EHBO');
  const recht = (r: keyof Rechten) => (ik?.plekken ?? []).some(p => p.rol && (p.rechten ? !!p.rechten[r] : r !== 'alarmen'));
  const magDeur = recht('deur');
  const openVerslag = (uitvragen ?? []).filter(u => !u.antwoord).length;
  const tabs: ['taken' | 'ber' | 'inc' | 'deur' | 'af', string, string, number][] = [
    ['taken', 'task_alt', 'Taken', (stand?.opdrachten.length ?? 0) + (stand?.nietBevestigd.length ?? 0) + openVerslag],
    ['ber', 'forum', 'Berichten', aantalOngelezen],
    ...(magInc ? [['inc', 'folder_shared', 'Incidenten', 0] as ['inc', string, string, number]] : []),
    ...(magDeur ? [['deur', 'door_front', 'Deur', 0] as ['deur', string, string, number]] : []),
    // Teamleider en hoofd beveiliging: afgehandelde meldingen met notities (Boaz 13-12-2026).
    ...(leiding ? [['af', 'fact_check', 'Afgehandeld', 0] as ['af', string, string, number]] : []),
  ];

  if (geenToegang || wachtOpRol) {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#050607', color: '#e6e9ec', fontFamily: 'Barlow, sans-serif', padding: 20 }}>
        <div role={geenToegang ? 'alert' : 'status'} style={{ maxWidth: 400, display: 'flex', flexDirection: 'column', gap: 14, textAlign: 'center', alignItems: 'center' }}>
          {ms(geenToegang ? 'person_off' : 'hourglass_top', 44, { color: geenToegang ? '#ff5f57' : '#f2b33d' })}
          {geenToegang ? (
            <>
              <div style={{ fontSize: 22, fontWeight: 700 }}>{meldkamerRol ? 'Niet ingedeeld als personeel' : 'Geen toegang'}</div>
              {meldkamerRol ? (
                // Beheerder of centralist zonder plek als personeel (Boaz 13-12-2026): dit is de app voor
                // beveiligers. Wijs de mobiele meldkamer aan, en hoe je deze app zelf kunt proberen.
                <>
                  <div style={{ fontSize: 16, color: '#c3cad1', lineHeight: 1.45 }}>
                    Dit is de app voor beveiligers, en je staat (nog) niet als personeel in een project. Als {gebruiker?.rollen.sak} wil je waarschijnlijk de meldkamer.
                  </div>
                  <a href="/sak/meldkamer/mobiel" data-naar-meldkamer-mobiel
                    style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: 48, padding: '0 18px', background: '#f2b33d', color: '#0a0c0e', textDecoration: 'none', font: "700 16px Barlow, sans-serif", borderRadius: 'var(--sak-r-card)' }}>
                    {ms('smartphone', 20)}Open de mobiele meldkamer
                  </a>
                  <div style={{ fontSize: 14, color: '#8a949e', lineHeight: 1.45 }}>
                    Deze app zelf proberen? Zet jezelf in Beheer bij “Vast account toevoegen” (soort Personeel, je eigen e-mailadres) en geef jezelf een rol. Je blijft dan gewoon {gebruiker?.rollen.sak}.
                  </div>
                </>
              ) : (
                <div style={{ fontSize: 16, color: '#c3cad1', lineHeight: 1.45 }}>
                  {fout ?? 'Je toegang is ingetrokken of verlopen.'} Meld je bij de centralist. Scan daarna de QR-code van de dienst opnieuw.
                </div>
              )}
            </>
          ) : (
            <>
              <div style={{ fontSize: 22, fontWeight: 700 }}>Je bent aangemeld, {ik!.naam}</div>
              <div style={{ fontSize: 16, color: '#c3cad1', lineHeight: 1.45 }}>
                Bij {ik!.plekken[0].project}. De centralist geeft je zo een rol en een positie. Dit scherm gaat dan vanzelf verder.
              </div>
            </>
          )}
        </div>
      </div>
    );
  }

  return (
    <div style={{ height: '100vh', display: 'flex', justifyContent: 'center', background: '#050607', color: '#e6e9ec', fontFamily: 'Barlow, sans-serif' }}>
      <div style={{ position: 'relative', width: '100%', maxWidth: 440, height: '100%', display: 'flex', flexDirection: 'column', background: '#0a0c0e', borderLeft: '1px solid #161b20', borderRight: '1px solid #161b20' }}>
        <header style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 14px', borderBottom: '1px solid #232a31', background: '#0d1013', flex: 'none' }}>
          <span style={{ display: 'flex', alignItems: 'center', gap: 6, flex: 'none' }}>
            <SakSchild h={22} />
            <span style={{ font: "700 18px 'JetBrains Mono',monospace", color: '#f2b33d' }}>SAK</span>
          </span>
          <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
            <span style={{ fontSize: 15, fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {ik?.naam ?? gebruiker?.naam}{plek?.rol ? ` · ${plek.rol}` : ''}
            </span>
            <span style={{ fontSize: 12, color: '#8a949e', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{plek?.project ?? ' '}</span>
          </div>
          {plek?.roepnaam ? (
            // Roepnaam voor de portofoon (roepnamen.py): zo meld je je op het kanaal.
            <span data-roepnaam title={plek.post ? `Roepnaam · post ${plek.post}` : 'Roepnaam'}
              style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', flex: 'none', maxWidth: 130 }}>
              <span style={{ font: "600 9px 'JetBrains Mono',monospace", color: '#8a949e', letterSpacing: '.08em' }}>ROEPNAAM</span>
              <span style={{ font: "700 15px 'JetBrains Mono',monospace", color: '#e6e9ec', border: '1px solid #3a434c', padding: '1px 6px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', maxWidth: '100%' }}>{plek.roepnaam}</span>
            </span>
          ) : plek?.post && <span style={{ font: "600 11px 'JetBrains Mono',monospace", color: '#8a949e' }}>{plek.post}</span>}
          <span data-rondleiding="verbinding" title={verbonden ? 'Verbonden met de meldkamer' : 'Geen verbinding met de meldkamer'}
            style={{ display: 'flex', alignItems: 'center', gap: 5, font: "600 11px 'JetBrains Mono',monospace", color: verbonden ? '#4fd18b' : '#f2b33d' }}>
            <span style={{ width: 8, height: 8, borderRadius: '50%', background: verbonden ? '#4fd18b' : '#f2b33d' }} />
            {verbonden ? 'ONLINE' : 'OFFLINE'}
          </span>
          <a href="/sak/handboek#telefoon" data-rondleiding="hulpvraag" aria-label="Handboek en rondleiding" title="Handboek en rondleiding"
            style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width: 36, height: 36, margin: '-6px -6px -6px 0', color: '#8a949e', textDecoration: 'none', flex: 'none' }}>
            {ms('help', 22)}
          </a>
        </header>

        {verd.referentie && <ReferentieBalk verdieping={verd.referentie.referentieVerdieping} laatst={verd.laatst} />}
        {stuk && (
          <div role="alert" style={{ display: 'flex', alignItems: 'flex-start', gap: 10, padding: '10px 14px', background: 'rgba(242,179,61,.1)', borderBottom: '1px solid #f2b33d', fontSize: 14, lineHeight: 1.4, flex: 'none' }}>
            {ms('cloud_off', 22, { color: '#f2b33d' })}
            <span>Geen verbinding. {fout ?? 'Nieuwe opdrachten komen nu niet binnen.'} Wat je ziet kan verouderd zijn; gebruik de portofoon. Wat je nu doet, gaat vanzelf zodra er weer bereik is.</span>
          </div>
        )}
        {wacht.items.length > 0 && (
          <div role="status" data-wachtrij={wacht.items.length} style={{ padding: '8px 14px', borderBottom: `1px solid ${wacht.items.some(i => i.label.startsWith('Hulpknop rood')) ? '#ff5f57' : '#f2b33d'}`, background: wacht.items.some(i => i.label.startsWith('Hulpknop rood')) ? 'rgba(255,95,87,.14)' : 'rgba(242,179,61,.06)', fontSize: 13, flex: 'none', display: 'flex', flexDirection: 'column', gap: 3 }}>
            <span style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700, color: '#f2b33d' }}>
              {ms('schedule_send', 18)}{wacht.items.length === 1 ? '1 actie wacht' : `${wacht.items.length} acties wachten`} op verbinding
            </span>
            {wacht.items.slice(0, 4).map(i => <span key={i.id} style={{ color: '#c3cad1' }}>· {i.label} <span style={{ color: '#8a949e' }}>({tijd(i.tijd)})</span></span>)}
            {wacht.items.some(i => i.label.startsWith('Hulpknop rood')) && (
              <span style={{ color: '#ff5f57', fontWeight: 700, fontSize: 15 }}>Je spoedmelding is nog NIET aangekomen. Roep het om via de portofoon.</span>
            )}
          </div>
        )}
        {wacht.mislukt.length > 0 && (
          <div role="alert" style={{ padding: '8px 14px', borderBottom: '1px solid #ff5f57', background: 'rgba(255,95,87,.08)', fontSize: 13, flex: 'none', display: 'flex', flexDirection: 'column', gap: 3 }}>
            <span style={{ fontWeight: 700, color: '#ff5f57' }}>Niet doorgekomen (later geweigerd door de server)</span>
            {wacht.mislukt.slice(0, 4).map(m => <span key={m.id}>· {m.label}: {m.fout}</span>)}
            <button onClick={wacht.wegMislukt} style={{ alignSelf: 'flex-start', marginTop: 2, minHeight: 36, border: '1px solid #2c343c', background: 'transparent', color: '#e6e9ec', padding: '0 10px', cursor: 'pointer' }}>Gezien</button>
          </div>
        )}

        <main style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: 14, display: 'flex', flexDirection: 'column', gap: 14 }}>
          <PushKnop volledig={tab === 'taken'} />
          <WhatsappKaart volledig={tab === 'taken'} />
          <LocatieKnop volledig={tab === 'taken'} />
          <NoodknopKaart volledig={tab === 'taken'} />
          {tab === 'ber' ? (
            <MobielBerichten berichten={berichten} ikId={ik?.id ?? null} gezien={gezien} bezig={bezig} stuur={stuur} positie={plek?.post ?? ''} />
          ) : tab === 'inc' ? (
            <MobielIncidenten team={stand?.team ?? null} ikId={ik?.id ?? null} ververs={ververs} />
          ) : tab === 'af' && leiding ? (
            <MobielAfgehandeld ververs={ververs} />
          ) : tab === 'deur' && magDeur ? (
            <><Teller positie={plek?.post ?? ''} verstuur={wacht.verstuur} /><Deur /></>
          ) : <>
          {rondleiding === 'kaart' && (
            <RondleidingKaart start={() => setRondleiding('bezig')} later={() => { zetRondleidingGezien('later'); setRondleiding(null); }} />
          )}
          {recht('alarmen') && <Alarmen signaal={hulp} ververs={laad} />}
          <Snelkoppelingen plek={plek} />
          <div data-rondleiding="shift" style={{ display: 'contents' }}><ShiftKaart verstuur={wacht.verstuur} ververs={ververs} /></div>
          {aantalOngelezen > 0 && (
            <button onClick={() => setTab('ber')} data-nieuwbericht
              style={{ flex: 'none', display: 'flex', alignItems: 'center', gap: 10, width: '100%', minHeight: 56, border: `2px solid ${ongelezen.some(b => b.prioriteit === 'P1') ? PRIO.P1 : '#f2b33d'}`, background: 'rgba(242,179,61,.08)', color: '#e6e9ec', padding: '10px 12px', cursor: 'pointer', textAlign: 'left' }}>
              {ms('forum', 24, { color: '#f2b33d' })}
              <span style={{ flex: 1, minWidth: 0 }}>
                <span style={{ display: 'block', font: "700 15px Barlow, sans-serif", color: '#f2b33d' }}>
                  {aantalOngelezen === 1 ? '1 nieuw bericht' : `${aantalOngelezen} nieuwe berichten`} · {vanAan(ongelezen[0], ik?.id ?? null)}
                </span>
                <span style={{ display: 'block', fontSize: 15, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{ongelezen[0].tekst || (ongelezen[0].media?.length ? 'Foto of filmpje' : '')}</span>
              </span>
            </button>
          )}
          {lopend.length > 0 && <>
            <div style={kop} data-rondleiding="acties">Mijn acties</div>
            {lopend.map(t => (
              <OpdrachtKaart key={t.id} t={t} bezig={bezig} zetStatus={zetStatus} verstuur={wacht.verstuur} setStand={setStand} />
            ))}
          </>}
          <UitvraagKaarten verstuur={wacht.verstuur} uitvragen={uitvragen} bijgewerkt={() => mobielInc.mijnUitvragen().then(setUitvragen).catch(() => {})} />
          <div data-rondleiding="hulp" style={{ display: 'contents' }}><HulpKnoppen hulp={hulp} positie={plek?.post ?? ''} bezig={bezig} verstuur={vraagHulp} sluit={sluitHulp} compact={lopend.length > 0} /></div>
          {stand?.team && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ display: 'flex', alignItems: 'center' }}>
                <span style={{ ...kop, flex: 1 }}>Mijn team{plek?.groep ? ` · ${plek.groep}` : ''}</span>
                {!taak && (
                  <button onClick={() => { setTaak({ titel: '', locatie: '', aan: [] }); mobiel.standaardtaken().then(setStandaard).catch(() => {}); }}
                    style={{ minHeight: 40, border: '1px solid #f2b33d', background: 'transparent', color: '#f2b33d', padding: '0 12px', cursor: 'pointer', fontSize: 14, fontWeight: 600 }}>
                    + Taak uitzetten
                  </button>
                )}
              </div>
              {taak && (
                <form aria-label="Taak uitzetten" onSubmit={async e => {
                  e.preventDefault();
                  await doe(() => mobiel.taak({ id: uuid7(), meldingId: uuid7(), titel: taak.titel, locatie: taak.locatie, toegewezen: taak.aan, standaardtaakId: taak.standaardtaakId ?? null }));
                  setTaak(null);
                }} style={{ border: '1px dashed #f2b33d', padding: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {standaard.length > 0 && (
                    <div role="group" aria-label="Standaardtaken" style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                      {standaard.map(s => (
                        <button type="button" key={s.id} aria-pressed={taak.standaardtaakId === s.id}
                          onClick={() => setTaak({ ...taak, titel: s.titel, locatie: s.locatie, standaardtaakId: s.id })}
                          style={{ minHeight: 40, padding: '0 10px', border: `1px solid ${taak.standaardtaakId === s.id ? '#e6e9ec' : '#2c343c'}`, background: taak.standaardtaakId === s.id ? '#232a31' : 'transparent', color: '#e6e9ec', cursor: 'pointer', fontSize: 14 }}>
                          {s.titel}
                        </button>
                      ))}
                    </div>
                  )}
                  <input aria-label="Taak" placeholder="Wat moet er gebeuren?" value={taak.titel} maxLength={200}
                    onChange={e => setTaak({ ...taak, titel: e.target.value, standaardtaakId: null })}
                    style={{ width: '100%', minWidth: 0, minHeight: 48, background: '#0a0c0e', border: '1px solid #2c343c', color: '#e6e9ec', padding: '0 10px', fontSize: 16 }} />
                  <input aria-label="Waar" placeholder="Waar? (optioneel)" value={taak.locatie} maxLength={200}
                    onChange={e => setTaak({ ...taak, locatie: e.target.value })}
                    style={{ width: '100%', minWidth: 0, minHeight: 44, background: '#0a0c0e', border: '1px solid #2c343c', color: '#e6e9ec', padding: '0 10px', fontSize: 15 }} />
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                    {stand.team.map(t => {
                      const on = taak.aan.includes(t.id);
                      return (
                        <button type="button" key={t.id} aria-pressed={on} onClick={() => setTaak({ ...taak, aan: on ? taak.aan.filter(x => x !== t.id) : [...taak.aan, t.id] })}
                          style={{ minHeight: 44, padding: '0 12px', border: `2px solid ${on ? '#f2b33d' : '#2c343c'}`, background: on ? '#f2b33d' : 'transparent', color: on ? '#0a0c0e' : '#e6e9ec', cursor: 'pointer', fontSize: 14 }}>
                          {t.id === ik?.id ? 'Ikzelf' : t.naam}
                        </button>
                      );
                    })}
                  </div>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button type="submit" disabled={bezig || !taak.titel.trim() || !taak.aan.length}
                      style={{ flex: 1, minHeight: 48, border: 0, background: taak.titel.trim() && taak.aan.length ? '#f2b33d' : '#5b646d', color: '#0a0c0e', cursor: 'pointer', font: "700 15px Barlow, sans-serif" }}>
                      Uitzetten
                    </button>
                    <button type="button" onClick={() => setTaak(null)}
                      style={{ minHeight: 48, padding: '0 14px', border: '1px solid #2c343c', background: 'transparent', color: '#e6e9ec', cursor: 'pointer' }}>Annuleer</button>
                  </div>
                  <div style={{ fontSize: 12, color: '#8a949e' }}>Geef het ook door via de portofoon. De meldkamer ziet de taak ook.</div>
                </form>
              )}
              {stand.nietBevestigd.map(e => (
                <div key={e.id} style={{ border: '2px solid #ff5f57', background: 'rgba(255,95,87,.08)', padding: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    {ms('notification_important', 20, { color: '#ff5f57' })}
                    <span style={{ font: "700 15px Barlow, sans-serif", color: '#ff5f57' }}>Niet bevestigd</span>
                    <span style={{ flex: 1 }} />
                    <span style={{ font: "700 14px 'JetBrains Mono',monospace", color: '#ff5f57' }}>{mmss(verstreken(e))}</span>
                  </div>
                  <div style={{ fontSize: 17, fontWeight: 700, lineHeight: 1.25 }}>{e.titel}</div>
                  <div style={{ fontSize: 13, color: '#c3cad1' }}>→ {e.toegewezen.map(t => t.naam).join(', ')} · {e.melding.nummer}</div>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
                    <button disabled={bezig} onClick={() => doe(() => mobiel.bevestigd(e.id))}
                      style={{ minHeight: 52, border: '2px solid #f2b33d', background: 'transparent', color: '#f2b33d', cursor: 'pointer', font: "700 14px Barlow, sans-serif" }}>
                      Bevestigd via portofoon
                    </button>
                    <button disabled={bezig} onClick={() => doe(() => mobiel.overnemen(e.id))}
                      style={{ minHeight: 52, border: 0, background: '#f2b33d', color: '#0a0c0e', cursor: 'pointer', font: "700 14px Barlow, sans-serif" }}>
                      Overnemen
                    </button>
                  </div>
                </div>
              ))}
              <div style={{ display: 'flex', flexDirection: 'column', borderTop: '1px solid #232a31' }}>
                {stand.team.filter(t => t.id !== ik?.id).map(r => (
                  <div key={r.id} style={{ display: 'flex', alignItems: 'center', gap: 10, minHeight: 52, padding: '6px 0', borderBottom: '1px solid #232a31' }}>
                    <span style={{ width: 10, height: 10, borderRadius: '50%', background: TEAMKLEUR(r.status), flex: 'none' }} />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: 15, fontWeight: 600 }}>{r.naam}</div>
                      <div style={{ fontSize: 12, color: '#8a949e', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {[r.rol, r.post, r.opdracht].filter(Boolean).join(' · ')}
                      </div>
                    </div>
                    <span style={{ font: "700 13px Barlow, sans-serif", color: TEAMKLEUR(r.status), textAlign: 'right' }}>{r.status}</span>
                  </div>
                ))}
                {stand.team.length <= 1 && <div style={{ padding: '12px 0', fontSize: 14, color: '#8a949e' }}>Er staat nog niemand anders in je team.</div>}
              </div>
              {(stand.teamOpdrachten ?? []).length > 0 && (
                <>
                  <div style={kop}>Opdrachten van het team</div>
                  {stand.teamOpdrachten!.map(o => {
                    const huidig = VOLGORDE.indexOf(o.status), open = vraag?.id === o.id;
                    return (
                      <div key={o.id} data-teamopdracht={o.id} style={{ border: '1px solid #232a31', borderLeft: `3px solid ${TSC[o.status]}`, background: '#12161a', padding: 10, display: 'flex', flexDirection: 'column', gap: 6 }}>
                        <div style={{ display: 'flex', gap: 8, alignItems: 'baseline' }}>
                          <span style={{ flex: 1, fontSize: 15, fontWeight: 600 }}>{o.titel}</span>
                          <span style={{ font: "700 13px Barlow, sans-serif", color: TSC[o.status] }}>{o.status}</span>
                        </div>
                        <div style={{ fontSize: 13, color: '#8a949e' }}>→ {o.toegewezen.map(t => t.naam).join(', ')} · {o.melding.nummer}</div>
                        {!o.vanCentralist && o.status !== 'Afgerond' && verdeel?.id !== o.id && (
                          <button onClick={() => setVerdeel({ id: o.id, aan: o.toegewezen.map(t => t.id) })}
                            style={{ alignSelf: 'flex-start', minHeight: 44, border: '1px solid #2c343c', background: 'transparent', color: '#e6e9ec', padding: '0 12px', cursor: 'pointer', fontSize: 14 }}>
                            Herverdelen
                          </button>
                        )}
                        {verdeel?.id === o.id && (
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                              {(stand.team ?? []).map(t => {
                                const on = verdeel.aan.includes(t.id);
                                return (
                                  <button key={t.id} aria-pressed={on} onClick={() => setVerdeel({ ...verdeel, aan: on ? verdeel.aan.filter(x => x !== t.id) : [...verdeel.aan, t.id] })}
                                    style={{ minHeight: 44, padding: '0 12px', border: `2px solid ${on ? '#f2b33d' : '#2c343c'}`, background: on ? '#f2b33d' : 'transparent', color: on ? '#0a0c0e' : '#e6e9ec', cursor: 'pointer', fontSize: 14 }}>
                                    {t.id === ik?.id ? 'Ikzelf' : t.naam}
                                  </button>
                                );
                              })}
                            </div>
                            <div style={{ display: 'flex', gap: 6 }}>
                              <button disabled={bezig || !verdeel.aan.length}
                                onClick={async () => { await doe(() => mobiel.herverdelen(o.id, verdeel.aan)); setVerdeel(null); }}
                                style={{ flex: 1, minHeight: 48, border: 0, background: '#f2b33d', color: '#0a0c0e', cursor: 'pointer', font: "700 15px Barlow, sans-serif" }}>
                                Opnieuw uitzetten
                              </button>
                              <button onClick={() => setVerdeel(null)}
                                style={{ minHeight: 48, padding: '0 14px', border: '1px solid #2c343c', background: 'transparent', color: '#e6e9ec', cursor: 'pointer' }}>Annuleer</button>
                            </div>
                          </div>
                        )}
                        {o.verzoek ? (
                          <div style={{ fontSize: 13, color: '#f2b33d' }}>Verzoek naar {o.verzoek.status} ligt bij de centralist.</div>
                        ) : huidig > 0 && !open ? (
                          <button onClick={() => setVraag({ id: o.id, status: null, reden: '' })}
                            style={{ alignSelf: 'flex-start', minHeight: 44, border: '1px solid #2c343c', background: 'transparent', color: '#e6e9ec', padding: '0 12px', cursor: 'pointer', fontSize: 14 }}>
                            Terugzetten vragen
                          </button>
                        ) : null}
                        {open && (
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                            <div style={{ fontSize: 13, color: '#8a949e' }}>Terug naar:</div>
                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                              {VOLGORDE.slice(0, huidig).map(v => (
                                <button key={v} aria-pressed={vraag.status === v} onClick={() => setVraag({ ...vraag, status: v })}
                                  style={{ minHeight: 44, padding: '0 12px', border: `2px solid ${vraag.status === v ? TSC[v] : '#2c343c'}`, background: vraag.status === v ? TSC[v] : 'transparent', color: vraag.status === v ? '#0a0c0e' : '#e6e9ec', cursor: 'pointer', fontSize: 14 }}>
                                  {v}
                                </button>
                              ))}
                            </div>
                            <input aria-label="Reden" value={vraag.reden} maxLength={500} placeholder="Waarom? (optioneel)"
                              onChange={e => setVraag({ ...vraag, reden: e.target.value })}
                              style={{ width: '100%', minWidth: 0, minHeight: 44, background: '#0a0c0e', border: '1px solid #2c343c', color: '#e6e9ec', padding: '0 10px', fontSize: 15 }} />
                            <div style={{ display: 'flex', gap: 6 }}>
                              <button disabled={bezig || !vraag.status}
                                onClick={async () => { await doe(() => mobiel.terugzetverzoek(o.id, vraag.status!, vraag.reden)); setVraag(null); }}
                                style={{ flex: 1, minHeight: 48, border: 0, background: vraag.status ? '#f2b33d' : '#5b646d', color: '#0a0c0e', cursor: 'pointer', font: "700 15px Barlow, sans-serif" }}>
                                Vraag de centralist
                              </button>
                              <button onClick={() => setVraag(null)}
                                style={{ minHeight: 48, padding: '0 14px', border: '1px solid #2c343c', background: 'transparent', color: '#e6e9ec', cursor: 'pointer' }}>Annuleer</button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </>
              )}
            </div>
          )}

          {spullen !== null && spullen.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={kop}>Mijn spullen</div>
              {spullen.map(d => (
                <div key={d.id} data-mijnding={d.code} style={{ border: '1px solid #232a31', background: '#12161a', padding: 10, display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span style={{ flex: 1, fontSize: 15, fontWeight: 600 }}>{d.soort} <span style={{ fontFamily: "'JetBrains Mono',monospace" }}>{d.code}</span></span>
                    {d.staat === 'Defect'
                      ? <span style={{ fontSize: 13, color: '#ff5f57', fontWeight: 600 }}>Kapot gemeld</span>
                      : kapot?.id !== d.id && (
                        <button onClick={() => setKapot({ id: d.id, tekst: '', opdracht: '' })}
                          style={{ minHeight: 40, border: '1px solid #2c343c', background: 'transparent', color: '#e6e9ec', padding: '0 12px', cursor: 'pointer', fontSize: 14 }}>
                          Kapot melden
                        </button>
                      )}
                  </div>
                  {kapot?.id === d.id && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                      <input aria-label="Wat is er kapot" placeholder="Wat is er kapot?" value={kapot.tekst} maxLength={1000}
                        onChange={e => setKapot({ ...kapot, tekst: e.target.value })}
                        style={{ width: '100%', minWidth: 0, minHeight: 44, background: '#0a0c0e', border: '1px solid #2c343c', color: '#e6e9ec', padding: '0 10px', fontSize: 15 }} />
                      {(stand?.opdrachten ?? []).length > 0 && (
                        <select aria-label="Bij opdracht" value={kapot.opdracht} onChange={e => setKapot({ ...kapot, opdracht: e.target.value })}
                          style={{ width: '100%', minHeight: 44, background: '#0a0c0e', border: '1px solid #2c343c', color: '#e6e9ec', padding: '0 8px', fontSize: 15 }}>
                          <option value="">Niet bij een opdracht</option>
                          {stand!.opdrachten.map(o => <option key={o.id} value={o.id}>Bij: {o.titel}</option>)}
                        </select>
                      )}
                      <div style={{ display: 'flex', gap: 6 }}>
                        <button disabled={bezig || !kapot.tekst.trim()} onClick={async () => {
                          setBezig(true);
                          try {
                            const u = await wacht.verstuur<{ materiaal: MijnDing[] }>(`/api/mobiel/materiaal/${d.id}/kapot`, { omschrijving: kapot.tekst, opdrachtId: kapot.opdracht || null }, `${d.soort} ${d.code} kapot`);
                            if (u.klaar) setSpullen(u.data.materiaal);
                            else setSpullen(sp => sp && sp.map(x => x.id === d.id ? { ...x, staat: 'Defect' } : x));
                            setKapot(null); setFout(null);
                          }
                          catch (e) { setFout((e as ApiFout).message); }
                          finally { setBezig(false); }
                        }} style={{ flex: 1, minHeight: 48, border: 0, background: kapot.tekst.trim() ? '#ff5f57' : '#5b646d', color: '#0a0c0e', cursor: 'pointer', font: "700 15px Barlow, sans-serif" }}>
                          Meld kapot
                        </button>
                        <button onClick={() => setKapot(null)} style={{ minHeight: 48, padding: '0 14px', border: '1px solid #2c343c', background: 'transparent', color: '#e6e9ec', cursor: 'pointer' }}>Annuleer</button>
                      </div>
                      <div style={{ fontSize: 12, color: '#8a949e' }}>Lever het daarna in bij beheer. Het gaat niet meer uit tot het gemaakt of vervangen is.</div>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}

          {lopend.length === 0 && <>
            <div style={kop} data-rondleiding="acties">Mijn acties</div>
            {stand === null && !fout && <div style={{ fontSize: 15, color: '#8a949e' }}>Opdrachten laden…</div>}
            {stand !== null && (
              <div className="sak-kaart" style={{ padding: 18, border: '1px dashed #2c343c', color: '#8a949e', fontSize: 15, textAlign: 'center' }}>Geen acties voor jou. Blijf op je post.</div>
            )}
          </>}
          <BeeldKnop projectId={plek?.projectId} />
          {/* Melden mag iedereen (Boaz 17-12-2026); de lijst zien en afvinken alleen met het recht. */}
          <OnveiligMobiel lijst={recht('onveilig')} verstuur={wacht.verstuur} positie={plek?.post ?? ''} ververs={ververs} />
          {recht('gevonden_toevoegen') && <GevondenKnop verstuur={wacht.verstuur} positie={plek?.post ?? ''} />}
          {recht('gevonden') && <GevondenLijst />}
          </>}
        </main>

        <nav aria-label="Tabbladen" data-rondleiding="tabs" style={{ flex: 'none', display: 'grid', gridTemplateColumns: `repeat(${tabs.length},1fr)`, background: '#0d1013', borderTop: '1px solid #232a31', padding: '0 4px 6px' }}>
          {tabs.map(([k, ic, label, n]) => (
            <button key={k} onClick={() => setTab(k)} aria-current={tab === k ? 'page' : undefined}
              style={{ position: 'relative', minHeight: 62, border: 0, background: 'transparent', color: tab === k ? '#f2b33d' : '#8a949e', cursor: 'pointer', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 3 }}>
              {ms(ic, 26)}
              <span style={{ font: "700 12px Barlow, sans-serif" }}>{label}</span>
              {n > 0 && (
                <span aria-label={`${n} nieuw`} style={{ position: 'absolute', top: 6, right: '30%', minWidth: 18, height: 18, padding: '0 4px', borderRadius: 9, background: '#ff5f57', color: '#0a0c0e', font: "700 11px 'JetBrains Mono',monospace", display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{n}</span>
              )}
            </button>
          ))}
        </nav>

        {/* Een nieuwe opdracht gaat altijd voor: dan geen rondleiding eroverheen. */}
        {rondleiding === 'bezig' && !ack && (
          <Rondleiding stappen={STAPPEN_TELEFOON} klaar={() => { zetRondleidingGezien('klaar'); setRondleiding(null); setTab('taken'); }} />
        )}
        {ack && (
          // Neemt het hele scherm over en is niet weg te klikken zonder Ontvangen (08-…).
          <div role="alertdialog" aria-label="Nieuwe opdracht" style={{ position: 'absolute', inset: 0, zIndex: 8, background: '#0a0c0e', display: 'flex', flexDirection: 'column' }}>
            {(() => {
              const el = verstreken(ack), laat = el > ack.termijnS * 1000 || ack.doorgezetOp !== null;
              return (
                <>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '14px 16px', background: laat ? '#ff5f57' : ack.melding.type === 'Onwel' ? '#5cc8ff' : '#f2d64b', color: '#0a0c0e', flex: 'none' }}>
                    {ms('campaign', 26)}
                    <span style={{ flex: 1, font: "700 21px Barlow, sans-serif" }}>Nieuwe opdracht</span>
                    <span style={{ font: "700 18px 'JetBrains Mono',monospace" }}>{laat ? '+' + mmss(el - ack.termijnS * 1000) : mmss(ack.termijnS * 1000 - el)}</span>
                  </div>
                  <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '18px 16px', display: 'flex', flexDirection: 'column', gap: 12 }}>
                    <div style={{ font: "600 12px 'JetBrains Mono',monospace", color: '#8a949e' }}>{ack.melding.nummer} · van {ack.uitgezetDoor} · {tijd(ack.uitgezetOp)}</div>
                    <div style={{ fontSize: 26, fontWeight: 700, lineHeight: 1.15, textWrap: 'pretty' } as CSSProperties}>{ack.titel}</div>
                    {/* Bij een taak van de teamleider is de tekst de titel: niet twee keer. */}
                    {ack.melding.tekst && ack.melding.tekst !== ack.titel && (
                      <div style={{ fontSize: 16, color: '#c3cad1', lineHeight: 1.4 }}>{ack.melding.tekst}</div>
                    )}
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 16 }}>
                      {ms('location_on', 22, { color: '#f2b33d' })}{ack.melding.locatie || 'Locatie onbekend'}
                    </div>
                    <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8, fontSize: 14, color: '#8a949e', lineHeight: 1.45 }}>
                      {ms('settings_input_antenna', 20)}
                      <span>Ook via de portofoon doorgegeven. Druk op Ontvangen, dan staat vast dat je hem hebt.</span>
                    </div>
                    {laat && (
                      <div style={{ padding: 12, border: '2px solid #ff5f57', fontSize: 15, lineHeight: 1.45 }}>
                        {ack.doorgezetNaar
                          ? `Niet binnen 3 minuten bevestigd. De opdracht is doorgezet naar teamleider ${ack.doorgezetNaar.naam}. Bevestig alsnog, dan weet de meldkamer dat je hem hebt.`
                          : 'Niet binnen 3 minuten bevestigd. Bevestig alsnog, dan weet de meldkamer dat je hem hebt.'}
                      </div>
                    )}
                    {fout && <div role="alert" style={{ color: '#ff5f57', fontSize: 14 }}>{fout}</div>}
                  </div>
                  <div style={{ padding: '14px 16px 20px', borderTop: '1px solid #232a31', display: 'flex', flexDirection: 'column', gap: 8, flex: 'none' }}>
                    {/* Ontvangen en meteen op weg: één druk, twee tijden in het logboek (stroomlijnen 10-12-2026). */}
                    <button disabled={bezig} onClick={async () => { const a = ack; await zetStatus(a.id, 'Ontvangen', a.titel); await zetStatus(a.id, 'Onderweg', a.titel); }}
                      style={{ width: '100%', minHeight: 72, border: 0, background: '#f2b33d', color: '#0a0c0e', cursor: 'pointer', fontSize: 23, fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 10 }}>
                      {ms('directions_run', 28)}Ontvangen, ik ga
                    </button>
                    <button disabled={bezig} onClick={() => zetStatus(ack.id, 'Ontvangen', ack.titel)}
                      style={{ width: '100%', minHeight: 48, border: '1px solid #2c343c', background: 'transparent', color: '#e6e9ec', cursor: 'pointer', fontSize: 16 }}>
                      Alleen ontvangen, ik kan nog niet weg
                    </button>
                    {nieuw.length > 1 && (
                      <div style={{ textAlign: 'center', fontSize: 13, color: '#8a949e' }}>
                        Daarna nog {nieuw.length - 1} nieuwe {nieuw.length - 1 === 1 ? 'opdracht' : 'opdrachten'}
                      </div>
                    )}
                  </div>
                </>
              );
            })()}
          </div>
        )}
      </div>
    </div>
  );
}

/** Een lopende eigen opdracht: wat en waar, een balk met de stappen, en één knop
 *  voor de volgende stap. Afronden opent het blad met de afloop. */
function OpdrachtKaart({ t, bezig, zetStatus, verstuur, setStand }: {
  t: MobielOpdracht; bezig: boolean; zetStatus: (id: string, s: OpdrachtStatus, titel: string) => Promise<void>;
  verstuur: Verstuur; setStand: React.Dispatch<React.SetStateAction<MijnStand | null>>;
}) {
  const [afronden, setAfronden] = useState(false);
  const col = TSC[t.status];
  const volgende = VOLGENDE[t.status];
  const hier = BALK.indexOf(t.status);
  // De titel is vaak "type · plek": dan niet nog een keer eronder.
  const extra = t.melding.tekst && t.melding.tekst !== t.titel ? t.melding.tekst : '';
  return (
    <div data-opdracht={t.id} className="sak-kaart" style={{ background: '#12161a', boxShadow: `inset 0 0 0 2px ${col}`, padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <span style={{ font: "600 12px 'JetBrains Mono',monospace", color: '#8a949e', flex: 1 }}>{t.melding.nummer} · {tijd(t.uitgezetOp)}</span>
        <span data-status={t.status} className="sak-pill" style={{ fontSize: 13, fontWeight: 700, padding: '3px 10px', color: col, background: col + '26' }}>{t.status}</span>
      </div>
      <div style={{ fontSize: 21, fontWeight: 700, lineHeight: 1.2 }}>{t.titel}</div>
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 6, fontSize: 15, color: '#c3cad1', lineHeight: 1.35 }}>
        {ms('location_on', 20, { color: '#f2b33d' })}
        <span>{t.melding.locatie || 'Locatie onbekend'}{extra ? ` · ${extra}` : ''}</span>
      </div>
      <div aria-hidden="true" style={{ display: 'flex', gap: 4 }}>
        {BALK.map((s, i) => <i key={s} style={{ flex: 1, height: 4, borderRadius: 2, background: i <= hier ? TSC[s] : '#232a31' }} />)}
      </div>
      {!afronden && (
        volgende ? (
          <div style={{ display: 'flex', gap: 6 }}>
            <button disabled={bezig} onClick={() => zetStatus(t.id, volgende, t.titel)}
              style={{ flex: 2, minHeight: 60, border: 0, background: TSC[volgende], color: '#0a0c0e', cursor: 'pointer', fontSize: 19, fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
              {ms(volgende === 'Onderweg' ? 'directions_run' : 'where_to_vote', 24)}{volgende}
            </button>
            <button disabled={bezig} onClick={() => setAfronden(true)}
              style={{ flex: 1, minHeight: 60, border: '1px solid #2c343c', background: 'transparent', color: '#e6e9ec', cursor: 'pointer', fontSize: 16 }}>
              Afronden
            </button>
          </div>
        ) : (
          <button disabled={bezig} onClick={() => setAfronden(true)}
            style={{ width: '100%', minHeight: 60, border: 0, background: TSC.Afgerond, color: '#0a0c0e', cursor: 'pointer', fontSize: 19, fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
            {ms('task_alt', 24)}Afronden
          </button>
        )
      )}
      <OpdrachtActies id={t.id} titel={t.titel} verstuur={verstuur} open={afronden} sluit={() => setAfronden(false)} klaar={(s, wachtend, afgerond) => {
        if (s) setStand(s);
        else if (wachtend && afgerond) setStand(x => x && { ...x, opdrachten: x.opdrachten.map(o => o.id === t.id ? { ...o, status: 'Afgerond' } : o) });
      }} />
    </div>
  );
}
