// Beheer: personeel, inchecken en posities per evenement (voorstel beheer,
// besloten met Boaz op 08-12-2026). Geen ontwerp in het pakket: opgebouwd uit
// de bouwstenen van de meldkamer en het dashboard.
//
// Regels die hier zichtbaar zijn:
// - "Wacht op rol" is goud: hier moet een mens (beheer of centralist) naar kijken.
// - Een lege lijst zegt wat leeg betekent; een fout is een rode balk, geen leegte.
// - Intrekken vraagt één extra klik, geen browservenster.
import { KOP } from './stijl';
import { memo, useCallback, useEffect, useMemo, useState, type CSSProperties } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api, ApiFout, beheer, geleden, tijd, wanneer, type Beheer as B, type BeheerPersoon, type Groep, type LijstRegel, type NieuwAccount, type Opdrachtgever, type RuimteStand } from './api';
import { uuid7 } from './uuid7';
import { TelefoonBeheer, WhatsappBeheer } from './Gesprek';
import { AlgemeneTelling, EvenementGegevens } from './Evenement';
import { VerdiepingBeheer } from './BeheerVerdieping';

const ms = (n: string, s: number, st: CSSProperties = {}) =>
  <span aria-hidden="true" style={{ fontFamily: "'Material Symbols Sharp'", fontSize: s, lineHeight: 1, fontFeatureSettings: "'liga'", ...st }}>{n}</span>;
const paneel: CSSProperties = { border: '1px solid #232a31', background: '#0d1013', padding: '14px 16px', display: 'flex', flexDirection: 'column', gap: 10, minWidth: 0 };
const kop: CSSProperties = { ...KOP };
const invoer: CSSProperties = { background: '#0a0c0e', border: '1px solid #2c343c', color: '#e6e9ec', padding: '6px 8px', fontSize: 13, minWidth: 0 };
const knop = (sterk = false, kleur = '#f2b33d'): CSSProperties => ({
  border: sterk ? 0 : '1px solid #2c343c', background: sterk ? kleur : 'transparent', color: sterk ? '#0a0c0e' : '#c3cad1',
  padding: '6px 10px', cursor: 'pointer', fontSize: 13, fontWeight: sterk ? 700 : 400, whiteSpace: 'nowrap',
});
// Klaargezet is teal: informatie, er hoeft niemand iets mee tot hij scant. Goud blijft voor Wacht op rol.
const STANDKLEUR: Record<BeheerPersoon['stand'], string> = { 'Wacht op rol': '#f2b33d', Klaargezet: '#35d0c4', Actief: '#4fd18b', Ingetrokken: '#5b646d' };
type Filter = 'Wacht op rol' | 'Klaargezet' | 'Actief' | 'Ingetrokken' | 'Alles';
type Tab = 'personeel' | 'inchecken' | 'indeling' | 'diensten' | 'evenement' | 'koppelingen';
// Twee of drie panelen naast elkaar waar het past, onder elkaar op een smal scherm.
const rooster: CSSProperties = { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 420px), 1fr))', gap: 16, alignItems: 'start' };

export function Beheer() {
  const [zoek, setZoek] = useSearchParams();
  const [ogs, setOgs] = useState<Opdrachtgever[] | null>(null);
  const [d, setD] = useState<B | null>(null);
  const [fout, setFout] = useState<string | null>(null);
  const [melding, setMelding] = useState<string | null>(null);
  const [bezig, setBezig] = useState(false);
  const [filter, setFilter] = useState<Filter>('Alles');
  const [intrekken, setIntrekken] = useState<{ id: string; reden: string } | null>(null);
  const [einde, setEinde] = useState(false);
  const [nieuw, setNieuw] = useState<{ naam: string; email: string; soort: string; rol: string }>({ naam: '', email: '', soort: 'personeel', rol: '' });
  const [account, setAccount] = useState<(NieuwAccount & { naam: string }) | null>(null);
  const [positie, setPositie] = useState<{ naam: string; soort: 'Post' | 'Ruimte' }>({ naam: '', soort: 'Post' });
  const [groepNaam, setGroepNaam] = useState('');

  const projecten = useMemo(() => ogs?.flatMap(o => o.projecten.map(p => ({ ...p, og: o.naam }))) ?? [], [ogs]);
  const pid = zoek.get('project') ?? projecten[0]?.id ?? null;

  const [ruimte, setRuimte] = useState<RuimteStand | null>(null);
  useEffect(() => { api.projectenEnRuimte().then(x => { setOgs(x.opdrachtgevers); setRuimte(x.ruimte); }).catch((e: ApiFout) => setFout(e.message)); }, []);
  const laad = useCallback(() => {
    if (!pid) return;
    beheer.overzicht(pid).then(x => { setD(x); setFout(null); }).catch((e: ApiFout) => setFout(e.message));
  }, [pid]);
  useEffect(laad, [laad]);
  // Nieuwe aanmeldingen komen zonder seintje binnen: elke 10 s opnieuw ophalen.
  useEffect(() => { const t = setInterval(laad, 10_000); return () => clearInterval(t); }, [laad]);
  useEffect(() => { document.title = (d ? d.project.naam + ' · ' : '') + 'SAK · Beheer'; }, [d]);

  async function doe<T>(f: () => Promise<T>, na?: (x: T) => void) {
    setBezig(true); setMelding(null);
    try {
      const x = await f();
      if (na) na(x);
      laad();
      setFout(null);
      return true;
    } catch (e) { setMelding((e as ApiFout).message); return false; }
    finally { setBezig(false); }
  }
  const zetPersoneel = (x: { personeel: BeheerPersoon[] }) => setD(o => o && { ...o, personeel: x.personeel });
  const plek = (p: BeheerPersoon) => ({ rol: p.rol, positieId: p.positieId, groepId: p.groepId });

  const wachten = d?.personeel.filter(p => p.stand === 'Wacht op rol').length ?? 0;
  const lijst = (d?.personeel ?? []).filter(p => filter === 'Alles' || p.stand === filter);
  const posities = d?.posities ?? [];
  const inchecklink = d?.toegang ? `${window.location.origin}/inchecken/${d.toegang.code}` : '';
  // Beheer vanuit het veld (veld.py): de hoofd beveiliging deelt personeel in, de service
  // medewerker checkt alleen in en uit. De rest van Beheer blijft van beheerder en centralist.
  const rol = d?.ik.rol;
  const centralist = rol === 'beheerder' || rol === 'centralist';

  // Indeling in tabbladen (Boaz 15-12-2026: "1 lange sliert aan opties"). Het
  // tabblad staat in de URL, zodat herladen en een link op dezelfde plek uitkomen.
  const tabs: { id: Tab; naam: string; icoon: string; teller?: number }[] = [
    { id: 'personeel', naam: 'Personeel', icoon: 'group', teller: wachten },
    { id: 'inchecken', naam: 'Aanmelden en accounts', icoon: 'qr_code_2' },
    { id: 'indeling', naam: 'Groepen en posities', icoon: 'account_tree' },
    { id: 'diensten', naam: 'Diensten en uren', icoon: 'schedule' },
    ...(centralist ? [
      { id: 'evenement' as Tab, naam: 'Evenement', icoon: 'event' },
      { id: 'koppelingen' as Tab, naam: 'Koppelingen', icoon: 'hub' },
    ] : []),
  ];
  const gevraagd = zoek.get('tab') as Tab | null;
  const tab: Tab = tabs.some(t => t.id === gevraagd) ? gevraagd! : 'personeel';
  function kiesTab(t: Tab) {
    const z = new URLSearchParams(zoek);
    z.set('tab', t);
    if (pid) z.set('project', pid);
    setZoek(z, { replace: true });
  }

  return (
    <div style={{ minHeight: '100vh', background: '#0a0c0e', color: '#e6e9ec', fontFamily: 'Barlow, sans-serif', display: 'flex', flexDirection: 'column' }}>
      <header style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px 12px', minHeight: 52, padding: '8px 14px', borderBottom: '1px solid #232a31', background: '#0d1013' }}>
        <a href="/" title="Wissel van programma" style={{ display: 'flex', alignItems: 'baseline', gap: 8, color: 'inherit', textDecoration: 'none' }}>
          <span style={{ font: "700 20px 'JetBrains Mono',monospace", color: '#f2b33d', letterSpacing: '.06em' }}>SAK</span>
          <span style={{ font: "600 13px 'Barlow Condensed',sans-serif", letterSpacing: '.16em', textTransform: 'uppercase', color: '#8a949e' }}>Beheer</span>
        </a>
        <select aria-label="Evenement" value={pid ?? ''} onChange={e => { const z = new URLSearchParams(zoek); z.set('project', e.target.value); setZoek(z, { replace: true }); }}
          style={{ ...invoer, maxWidth: 300 }}>
          {projecten.map(p => <option key={p.id} value={p.id}>{p.og} · {p.naam}</option>)}
        </select>
        <div style={{ flex: 1 }} />
        {d && !centralist && <a href="/sak/mobiel" style={{ ...knop(), display: 'flex', alignItems: 'center', gap: 6, textDecoration: 'none' }}>{ms('badge', 17)}Mijn app</a>}
        {(!d || centralist) && <>
        <Link to="/sak/opdrachten" style={{ ...knop(), display: 'flex', alignItems: 'center', gap: 6, textDecoration: 'none' }}>{ms('add_business', 17)}Opdrachten</Link>
        {ruimte?.systeem && <Link to="/sak/website" style={{ ...knop(), display: 'flex', alignItems: 'center', gap: 6, textDecoration: 'none' }}>{ms('language', 17)}Website</Link>}
        </>}
        {/* Ruimtes (ruimte.py): Systeem geldt voor de hele installatie, dus niet voor elke beheerder. */}
        {ruimte?.systeem && (
          <Link to="/sak/systeem" style={{ ...knop(), display: 'flex', alignItems: 'center', gap: 6, textDecoration: 'none' }}>{ms('key', 17)}Systeem</Link>
        )}
        {ruimte && (ruimte.superadmin || rol === 'beheerder' || !d) && (
          <Link to="/sak/ruimtes" title={ruimte.naam} style={{ ...knop(), display: 'flex', alignItems: 'center', gap: 6, textDecoration: 'none' }}>
            {ms('domain', 17)}{ruimte.superadmin ? 'Ruimtes' : 'Ruimte'}
          </Link>
        )}
        {rol !== 'service' && (
        <Link to={pid ? `/sak/materiaal?project=${pid}` : '/sak/materiaal'} style={{ ...knop(), display: 'flex', alignItems: 'center', gap: 6, textDecoration: 'none' }}>
          {ms('settings_input_antenna', 17)}Materiaal
        </Link>
        )}
        {rol !== 'service' && (
          <Link to={!centralist && d ? `/sak/meldkamer/mobiel?project=${pid}` : pid ? `/sak/meldkamer?project=${pid}` : '/sak/meldkamer'} style={{ ...knop(), display: 'flex', alignItems: 'center', gap: 6, textDecoration: 'none' }}>
            {ms('notifications', 17)}Meldkamer
          </Link>
        )}
      </header>

      {fout && (
        <div role="alert" style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 14px', background: 'rgba(255,95,87,.12)', borderBottom: '1px solid #ff5f57', color: '#ff5f57', fontSize: 13 }}>
          {ms('error', 18)}<span style={{ color: '#e6e9ec' }}>{fout} Wat je ziet kan verouderd zijn.</span>
        </div>
      )}
      {melding && (
        <div role="alert" style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 14px', background: 'rgba(242,179,61,.1)', borderBottom: '1px solid #f2b33d', fontSize: 13 }}>
          {ms('info', 18, { color: '#f2b33d' })}<span style={{ flex: 1 }}>{melding}</span>
          <button onClick={() => setMelding(null)} style={knop()} aria-label="Sluit melding">Sluit</button>
        </div>
      )}

      {!d ? (
        <div style={{ padding: 24, color: '#8a949e' }}>{fout ? '' : projecten.length || !ogs ? 'Beheer laden…' : 'Er is nog geen actief evenement.'}</div>
      ) : rol === 'service' ? (
        <ServiceBeheer d={d} inchecklink={inchecklink} />
      ) : (
        <>
        <nav role="tablist" aria-label="Onderdelen van Beheer" data-beheer-tabs
          style={{ display: 'flex', flexWrap: 'wrap', gap: 4, padding: '8px 14px 0', borderBottom: '1px solid #232a31', background: '#0d1013', position: 'sticky', top: 0, zIndex: 5 }}>
          {tabs.map(t => (
            <button key={t.id} role="tab" aria-selected={tab === t.id} data-tab={t.id} onClick={() => kiesTab(t.id)}
              style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '8px 12px', border: 0, borderBottom: `2px solid ${tab === t.id ? '#f2b33d' : 'transparent'}`,
                background: 'transparent', color: tab === t.id ? '#e6e9ec' : '#8a949e', cursor: 'pointer', fontSize: 14, fontWeight: tab === t.id ? 700 : 500 }}>
              {ms(t.icoon, 18)}{t.naam}
              {t.teller ? <span style={{ background: '#f2b33d', color: '#0a0c0e', fontSize: 11, fontWeight: 700, padding: '1px 7px', borderRadius: 999 }}>{t.teller}</span> : null}
            </button>
          ))}
        </nav>
        <main role="tabpanel" aria-label={tabs.find(t => t.id === tab)?.naam} style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 16, minWidth: 0 }}>
          {tab === 'personeel' && <>
              {/* Personeel */}
              <section style={paneel} aria-label="Personeel">
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                  <span style={{ ...kop, flex: 1 }}>Personeel · {d.project.naam}</span>
                  {(['Wacht op rol', 'Klaargezet', 'Actief', 'Ingetrokken', 'Alles'] as Filter[]).map(f => {
                    const n = f === 'Alles' ? d.personeel.length : d.personeel.filter(p => p.stand === f).length;
                    if (f === 'Klaargezet' && n === 0 && filter !== f) return null;
                    const kleur = f === 'Wacht op rol' && n > 0 ? '#f2b33d' : '#e6e9ec';
                    return (
                      <button key={f} aria-pressed={filter === f} onClick={() => setFilter(f)}
                        style={{ ...knop(filter === f, kleur), color: filter === f ? '#0a0c0e' : (f === 'Wacht op rol' && n > 0 ? '#f2b33d' : '#c3cad1') }}>
                        {f} ({n})
                      </button>
                    );
                  })}
                </div>
                <Roepnamen d={d} bezig={bezig}
                  voorstellen={() => doe(() => beheer.roepnamenVoorstellen(d.project.id), x => {
                    zetPersoneel(x);
                    setMelding(x.gezet ? `${x.gezet} ${x.gezet === 1 ? 'roepnaam' : 'roepnamen'} toegewezen. Pas aan waar nodig.` : 'Iedereen met een rol heeft al een roepnaam.');
                  })} />
                {wachten > 0 && filter !== 'Wacht op rol' && (
                  <div style={{ fontSize: 13, color: '#f2b33d' }}>{wachten} {wachten === 1 ? 'persoon wacht' : 'mensen wachten'} op een rol. Zonder rol krijgen ze geen opdrachten.</div>
                )}
                {d.personeel.length === 0 ? (
                  <div style={{ padding: 14, border: '1px dashed #2c343c', color: '#8a949e', fontSize: 14 }}>
                    Nog niemand in dit evenement. Laat mensen de QR-code scannen, lees een lijst in, of voeg een vast account toe (Aanmelden en accounts).
                  </div>
                ) : lijst.length === 0 ? (
                  <div style={{ padding: 14, border: '1px dashed #2c343c', color: '#8a949e', fontSize: 14 }}>Niemand met de stand {filter.toLowerCase()}.</div>
                ) : (
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                    <thead>
                      <tr style={{ textAlign: 'left', color: '#8a949e' }}>
                        {['Naam', 'Stand', 'Rol', 'Groep', 'Positie', 'Roepnaam', 'Gescand', 'Telefoon', ''].map(h => <th key={h} style={{ padding: '6px 6px', borderBottom: '1px solid #232a31', fontWeight: 500 }}>{h}</th>)}
                      </tr>
                    </thead>
                    <tbody>
                      {lijst.map(p => {
                        const uit = p.stand === 'Ingetrokken';
                        return (
                          <tr key={p.id} data-persoon={p.naam} style={{ borderBottom: '1px solid #1a2026', opacity: uit ? 0.6 : 1 }}>
                            <td style={{ padding: '7px 6px' }}>
                              <div style={{ fontWeight: 600, fontSize: 14 }}>{p.naam}</div>
                              <div style={{ color: '#8a949e', fontSize: 12 }}>{p.stand === 'Klaargezet' ? 'Uit de lijst, nog niet gescand' : p.soort === 'project' ? 'Projectaccount' : p.email}</div>
                            </td>
                            <td style={{ padding: '7px 6px', color: STANDKLEUR[p.stand], fontWeight: 600 }}>
                              {p.stand}
                              {p.ingetrokken && <div style={{ color: '#8a949e', fontWeight: 400, fontSize: 12 }}>door {p.ingetrokken.naam}{p.ingetrokken.reden ? ': ' + p.ingetrokken.reden : ''}</div>}
                            </td>
                            <td style={{ padding: '7px 6px' }}>
                              <select aria-label={`Rol van ${p.naam}`} disabled={bezig || uit} value={p.rol ?? ''}
                                onChange={e => doe(() => beheer.plaatsen(d.project.id, p.id, { ...plek(p), rol: e.target.value || null }), zetPersoneel)}
                                style={{ ...invoer, borderColor: p.stand === 'Wacht op rol' ? '#f2b33d' : '#2c343c', width: '100%' }}>
                                <option value="">Kies een rol…</option>
                                <RolOpties d={d} />
                              </select>
                            </td>
                            <td style={{ padding: '7px 6px' }}>
                              <select aria-label={`Groep van ${p.naam}`} disabled={bezig || uit} value={p.groepId ?? ''}
                                onChange={e => doe(() => beheer.plaatsen(d.project.id, p.id, { ...plek(p), groepId: e.target.value || null }), zetPersoneel)}
                                style={{ ...invoer, width: '100%' }}>
                                <option value="">Geen groep</option>
                                {d.groepen.map(x => <option key={x.id} value={x.id}>{x.naam}</option>)}
                              </select>
                            </td>
                            <td style={{ padding: '7px 6px' }}>
                              <select aria-label={`Positie van ${p.naam}`} disabled={bezig || uit} value={p.positieId ?? ''}
                                onChange={e => doe(() => beheer.plaatsen(d.project.id, p.id, { ...plek(p), positieId: e.target.value || null }), zetPersoneel)}
                                style={{ ...invoer, width: '100%' }}>
                                <option value="">{p.positie && !p.positieId ? p.positie : 'Geen positie'}</option>
                                {(['Post', 'Ruimte'] as const).map(s => posities.some(x => x.soort === s) && (
                                  <optgroup key={s} label={s === 'Post' ? 'Posten' : 'Ruimtes'}>
                                    {posities.filter(x => x.soort === s).map(x => <option key={x.id} value={x.id}>{x.naam}</option>)}
                                  </optgroup>
                                ))}
                              </select>
                            </td>
                            <td style={{ padding: '7px 6px' }}>
                              <RoepnaamVeld naam={p.naam} roepnaam={p.roepnaam} disabled={bezig || uit}
                                zet={x => doe(() => beheer.roepnaam(d.project.id, p.id, x), zetPersoneel)} />
                            </td>
                            <td style={{ padding: '7px 6px', color: '#8a949e', whiteSpace: 'nowrap' }} title={p.laatstGescand ? wanneer(p.laatstGescand) : undefined}>
                              {p.laatstGescand ? geleden(p.laatstGescand) : '—'}
                            </td>
                            <td data-telefoon={p.online ? 'online' : 'offline'} style={{ padding: '7px 6px', whiteSpace: 'nowrap', color: p.online ? '#4fd18b' : uit ? '#5b646d' : p.laatstVerbonden ? '#f2b33d' : '#8a949e' }}
                              title={p.laatstVerbonden ? `Laatst verbonden ${wanneer(p.laatstVerbonden)}` : 'Nog nooit ingelogd'}>
                              {p.online ? '● online' : p.laatstVerbonden ? `○ ${geleden(p.laatstVerbonden)}` : '—'}
                              <Toestel p={p} />
                            </td>
                            <td style={{ padding: '7px 6px', textAlign: 'right' }}>
                              {uit ? (
                                <button disabled={bezig} onClick={() => doe(() => beheer.herstellen(d.project.id, p.id), zetPersoneel)} style={knop()}>Herstellen</button>
                              ) : p.id === d.ik.id ? null : intrekken?.id === p.id ? (
                                <div style={{ display: 'flex', gap: 4, justifyContent: 'flex-end' }}>
                                  <input aria-label="Reden" placeholder="Reden (optioneel)" value={intrekken.reden} maxLength={300}
                                    onChange={e => setIntrekken({ ...intrekken, reden: e.target.value })} style={{ ...invoer, width: 140 }} />
                                  <button disabled={bezig} style={knop(true, '#ff5f57')}
                                    onClick={async () => { if (await doe(() => beheer.intrekken(d.project.id, p.id, intrekken.reden), zetPersoneel)) setIntrekken(null); }}>
                                    Nu intrekken
                                  </button>
                                  <button onClick={() => setIntrekken(null)} style={knop()}>Nee</button>
                                </div>
                              ) : (
                                <button disabled={bezig} onClick={() => setIntrekken({ id: p.id, reden: '' })} style={knop()}>Intrekken</button>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                )}
                <div style={{ fontSize: 12, color: '#6b757f', lineHeight: 1.45 }}>
                  Intrekken werkt meteen: een projectaccount is direct uitgelogd, ook op een telefoon die al ingelogd is. Een vast account verliest alleen zijn plek in dit evenement.
                </div>
              </section>

          </>}

          {tab === 'inchecken' && <div style={rooster}>
              {/* Inchecken */}
              <section style={paneel} aria-label="Inchecken">
                <div style={kop}>Inchecken</div>
                {!d.toegang ? (
                  <>
                    <div style={{ fontSize: 13, color: '#8a949e', lineHeight: 1.45 }}>Nog geen dienstcode. Maak er een, dan kunnen mensen zich met hun telefoon aanmelden.</div>
                    <button disabled={bezig} onClick={() => doe(() => beheer.toegang(d.project.id, { open: true }))} style={{ ...knop(true), alignSelf: 'flex-start' }}>Dienstcode maken</button>
                  </>
                ) : (
                  <>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      <span data-dienstcode style={{ font: "700 26px 'JetBrains Mono',monospace", letterSpacing: '.12em', color: '#f2b33d' }}>{d.toegang.code}</span>
                      <span style={{ flex: 1 }} />
                      <span style={{ fontSize: 13, fontWeight: 600, color: d.toegang.open ? '#4fd18b' : '#ff5f57' }}>{d.toegang.open ? 'Aanmelden open' : 'Aanmelden dicht'}</span>
                    </div>
                    <img src={beheer.qrAdres(d.project.id, d.toegang.code)} alt={`QR-code voor ${inchecklink}`}
                      style={{ width: 200, height: 200, background: '#fff', alignSelf: 'center', opacity: d.toegang.open ? 1 : 0.4 }} />
                    <div style={{ font: "500 11px 'JetBrains Mono',monospace", color: '#8a949e', wordBreak: 'break-all', textAlign: 'center' }}>{inchecklink}</div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                      <button disabled={bezig} onClick={() => doe(() => beheer.toegang(d.project.id, { open: !d.toegang!.open }))} style={knop()}>
                        {d.toegang.open ? 'Aanmelden dicht' : 'Aanmelden open'}
                      </button>
                      <button disabled={bezig} onClick={() => doe(() => beheer.toegang(d.project.id, { nieuweCode: true }))} style={knop()}>Nieuwe code</button>
                      <a href={beheer.qrAdres(d.project.id, d.toegang.code)} target="_blank" rel="noreferrer" style={{ ...knop(), textDecoration: 'none' }}>QR los openen</a>
                    </div>
                    <div style={{ fontSize: 12, color: '#6b757f', lineHeight: 1.45 }}>
                      Nieuwe code: de oude QR werkt niet meer. Wie al is aangemeld komt met de nieuwe code en zijn eigen pincode weer binnen.
                      Aanmelden dicht: wie klaarstaat uit een lijst kan zich nog wel aanmelden, onbekende namen niet.
                    </div>
                    <div style={{ borderTop: '1px solid #232a31', paddingTop: 10 }}>
                      {einde ? (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                          <div style={{ fontSize: 13, color: '#ff5f57' }}>Alle projectaccounts van dit evenement intrekken en aanmelden dichtzetten?</div>
                          <div style={{ display: 'flex', gap: 6 }}>
                            <button disabled={bezig} style={knop(true, '#ff5f57')}
                              onClick={() => doe(() => beheer.allesIntrekken(d.project.id), x => { setEinde(false); setMelding(`${x.ingetrokken} projectaccounts ingetrokken.`); })}>
                              Ja, alles intrekken
                            </button>
                            <button onClick={() => setEinde(false)} style={knop()}>Nee</button>
                          </div>
                        </div>
                      ) : (
                        <button onClick={() => setEinde(true)} style={knop()}>Einde project: alle projectaccounts intrekken</button>
                      )}
                    </div>
                  </>
                )}
              </section>

              {centralist && <LijstInlezen pid={d.project.id} klaar={(x, tekst) => { zetPersoneel(x); setMelding(tekst); }} />}

              {/* Vast account */}
              <section style={paneel} aria-label="Vast account toevoegen">
                <div style={kop}>Vast account toevoegen</div>
                <div style={{ fontSize: 13, color: '#8a949e', lineHeight: 1.45 }}>
                  Voor vaste medewerkers, centralisten en beheerders: e-mail, wachtwoord en tweestaps. Bestaat het adres al, dan komt dat account in dit evenement.
                </div>
                <form onSubmit={async e => {
                  e.preventDefault();
                  const naam = nieuw.naam;
                  await doe(() => beheer.vast(d.project.id, { ...nieuw, rol: nieuw.rol || null }), x => {
                    zetPersoneel(x);
                    setAccount(x.nieuw ? { ...x.nieuw, naam } : null);
                    setMelding(x.bestond ? `${naam} had al een account en staat nu in dit evenement.` : null);
                    setNieuw({ naam: '', email: '', soort: 'personeel', rol: '' });
                  });
                }} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 6 }}>
                  <input aria-label="Naam" placeholder="Naam" value={nieuw.naam} onChange={e => setNieuw({ ...nieuw, naam: e.target.value })} style={invoer} />
                  <input aria-label="E-mail" placeholder="E-mail" type="email" value={nieuw.email} onChange={e => setNieuw({ ...nieuw, email: e.target.value })} style={invoer} />
                  <select aria-label="Soort account" value={nieuw.soort} onChange={e => setNieuw({ ...nieuw, soort: e.target.value })} style={invoer}>
                    <option value="personeel">Personeel</option>
                    {d.ik.rol === 'beheerder' && <option value="centralist">Centralist</option>}
                    {d.ik.rol === 'beheerder' && <option value="beheerder">Beheerder</option>}
                  </select>
                  <select aria-label="Rol in het evenement" value={nieuw.rol} onChange={e => setNieuw({ ...nieuw, rol: e.target.value })} style={invoer}>
                    <option value="">{nieuw.soort === 'personeel' ? 'Rol later' : 'Geen rol op de vloer'}</option>
                    <RolOpties d={d} />
                  </select>
                  <button type="submit" disabled={bezig || nieuw.naam.trim().length < 2 || !nieuw.email.includes('@')} style={knop(true)}>Toevoegen</button>
                </form>
                {account && (
                  <div role="status" style={{ display: 'flex', gap: 14, alignItems: 'flex-start', padding: 12, border: '1px solid #f2b33d' }}>
                    <div style={{ background: '#fff', padding: 4, flex: 'none' }} dangerouslySetInnerHTML={{ __html: account.qr }} />
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, lineHeight: 1.45 }}>
                      <div style={{ fontWeight: 700, fontSize: 14 }}>Account voor {account.naam} staat klaar</div>
                      <div>Tijdelijk wachtwoord: <code style={{ font: "600 14px 'JetBrains Mono',monospace", color: '#f2b33d' }}>{account.wachtwoord}</code></div>
                      <div style={{ color: '#c3cad1' }}>Laat {account.naam} de QR scannen met een authenticator-app (tweestaps). Je ziet dit maar één keer: geef het nu door, niet via e-mail.</div>
                      <button onClick={() => setAccount(null)} style={{ ...knop(), alignSelf: 'flex-start' }}>Doorgegeven, sluiten</button>
                    </div>
                  </div>
                )}
              </section>

              {/* Android-app: downloadpagina /app (docs/android.md) */}
              <section style={paneel} aria-label="App op de telefoon">
                <div style={kop}>App op de telefoon</div>
                <img src="/app/qr.svg" alt={`QR-code voor ${location.origin}/app`}
                  style={{ width: 160, height: 160, background: '#fff', alignSelf: 'center' }} />
                <div style={{ font: "500 11px 'JetBrains Mono',monospace", color: '#8a949e', textAlign: 'center' }}>{location.origin}/app</div>
                <div style={{ fontSize: 12, color: '#6b757f', lineHeight: 1.45 }}>
                  Laat de QR scannen: Android krijgt de app, iPhone de uitleg voor het beginscherm. In de app zijn nog geen pushmeldingen; op de dienst blijft Chrome met meldingen aan de veilige keuze.
                </div>
                <a href="/app" target="_blank" rel="noreferrer" style={{ ...knop(), textDecoration: 'none', alignSelf: 'flex-start' }}>Downloadpagina openen</a>
              </section>

              {/* Scanlog */}
              <section style={paneel} aria-label="Scanlog">
                <div style={kop}>Wie scande wanneer</div>
                {d.scans.length === 0 ? (
                  <div style={{ fontSize: 13, color: '#8a949e' }}>Nog niemand gescand.</div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', maxHeight: 320, overflowY: 'auto' }}>
                    {d.scans.map((s, i) => (
                      <div key={i} style={{ display: 'flex', gap: 10, padding: '4px 0', borderBottom: '1px solid #1a2026', fontSize: 13 }}>
                        <span style={{ font: "500 12px 'JetBrains Mono',monospace", color: '#8a949e', width: 44 }}>{tijd(s.tijd)}</span>
                        <span style={{ flex: 1 }}>{s.naam}</span>
                        <span style={{ color: s.soort === 'aangemeld' ? '#f2b33d' : '#8a949e' }}>{s.soort === 'aangemeld' ? 'Aangemeld' : 'Ingecheckt'}</span>
                      </div>
                    ))}
                  </div>
                )}
              </section>
          </div>}

          {tab === 'indeling' && <div style={rooster}>
              {/* Groepen */}
              <section style={paneel} aria-label="Groepen">
                <div style={kop}>Groepen</div>
                <div style={{ fontSize: 12, color: '#6b757f', lineHeight: 1.45 }}>
                  Een teamleider zet uit binnen zijn eigen groep; de centralist overal. Niet bevestigd na 3 minuten gaat naar de teamleider van de groep.
                  Met een WhatsApp-code meldt een team zich zelf aan: wie het nummer van SAK appt met de code (bijv. "0101 Fatima de Wit"), komt met naam en nummer in die groep en krijgt de taken via WhatsApp.
                </div>
                {d.groepen.length === 0 ? (
                  <div style={{ fontSize: 13, color: '#8a949e' }}>Nog geen groepen. Zonder groep werkt een teamleider voor het hele evenement.</div>
                ) : d.groepen.map(x => (
                  <div key={x.id} data-groep={x.naam} style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, borderBottom: '1px solid #1a2026', padding: '4px 0', fontSize: 13 }}>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontWeight: 600 }}>{x.naam} <span style={{ color: '#8a949e', fontWeight: 400 }}>· {x.leden}</span></div>
                      <div style={{ fontSize: 12, color: x.teamleiders.length ? '#8a949e' : '#f2b33d' }}>
                        {x.teamleiders.length ? 'Teamleider: ' + x.teamleiders.join(', ') : 'Nog geen teamleider'}
                      </div>
                      {x.whatsappCode && (
                        <div data-groepscode={x.whatsappCode} style={{ fontSize: 12, color: '#8a949e', display: 'flex', alignItems: 'center', gap: 4 }}>
                          {ms('chat', 14)} WhatsApp-code <b style={{ color: '#e6e9ec', fontFamily: 'monospace', letterSpacing: 1 }}>{x.whatsappCode}</b>
                          · {x.whatsapp ? `${x.whatsapp} aangemeld` : 'nog niemand aangemeld'}
                        </div>
                      )}
                    </div>
                    <GroepCode groep={x} werkplekken={d.werkplekken} bezig={bezig}
                      opslaan={(code, werkplek) => doe(() => beheer.groepCode(d.project.id, x.id, code, werkplek), setD)} />
                    <button aria-label={`Groep ${x.naam} opheffen`} disabled={bezig} onClick={() => doe(() => beheer.groepWeg(d.project.id, x.id), setD)}
                      style={{ border: 0, background: 'transparent', color: '#8a949e', cursor: 'pointer', display: 'flex' }}>{ms('close', 16)}</button>
                  </div>
                ))}
                <form onSubmit={async e => { e.preventDefault(); if (await doe(() => beheer.groep(d.project.id, groepNaam), setD)) setGroepNaam(''); }}
                  style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) auto', gap: 6 }}>
                  <input aria-label="Nieuwe groep" placeholder="Bijv. Team Ingang" value={groepNaam} maxLength={60}
                    onChange={e => setGroepNaam(e.target.value)} style={invoer} />
                  <button type="submit" disabled={bezig || !groepNaam.trim()} style={knop(true)}>Toevoegen</button>
                </form>
              </section>

              {/* Posities */}
              <section style={paneel} aria-label="Posities">
                <div style={kop}>Posities en ruimtes</div>
                {posities.length === 0 && (
                  <div style={{ fontSize: 13, color: '#8a949e' }}>Nog geen posities. Voeg ze toe, of neem de plekken van de meldpagina over.</div>
                )}
                {(['Post', 'Ruimte'] as const).map(s => posities.some(x => x.soort === s) && (
                  <div key={s} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                    <div style={{ fontSize: 12, color: '#8a949e' }}>{s === 'Post' ? 'Posten' : 'Ruimtes'}</div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                      {posities.filter(x => x.soort === s).map(x => (
                        <span key={x.id} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, border: '1px solid #2c343c', padding: '2px 4px 2px 8px', fontSize: 12 }}>
                          {x.naam}
                          <button aria-label={`${x.naam} verwijderen`} disabled={bezig} onClick={() => doe(() => beheer.positieWeg(d.project.id, x.id), setD)}
                            style={{ border: 0, background: 'transparent', color: '#8a949e', cursor: 'pointer', padding: 0, display: 'flex' }}>{ms('close', 14)}</button>
                        </span>
                      ))}
                    </div>
                  </div>
                ))}
                <form onSubmit={async e => { e.preventDefault(); if (await doe(() => beheer.positie(d.project.id, positie.naam, positie.soort), setD)) setPositie({ ...positie, naam: '' }); }}
                  style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) auto auto', gap: 6 }}>
                  <input aria-label="Nieuwe positie" placeholder="Bijv. Hoofdingang" value={positie.naam} maxLength={80}
                    onChange={e => setPositie({ ...positie, naam: e.target.value })} style={invoer} />
                  <select aria-label="Soort positie" value={positie.soort} onChange={e => setPositie({ ...positie, soort: e.target.value as 'Post' | 'Ruimte' })} style={invoer}>
                    <option value="Post">Post</option><option value="Ruimte">Ruimte</option>
                  </select>
                  <button type="submit" disabled={bezig || !positie.naam.trim()} style={knop(true)}>Toevoegen</button>
                </form>
                <button disabled={bezig} onClick={() => doe(() => beheer.positiesVanMeldpagina(d.project.id), setD)} style={{ ...knop(), alignSelf: 'flex-start' }}>
                  Plekken van de meldpagina overnemen
                </button>
              </section>

              <VeldMeldkamer pid={d.project.id} />
          </div>}

          {tab === 'diensten' && <div style={rooster}>
              {centralist && <Diensten pid={d.project.id} />}
              <Shifts pid={d.project.id} personeel={d.personeel.filter(x => x.stand === 'Actief').map(x => ({ id: x.id, naam: x.naam }))} />
              <Uren pid={d.project.id} />
          </div>}

          {tab === 'evenement' && centralist && <div style={rooster}>
              <EvenementGegevens pid={d.project.id} />
              <AlgemeneTelling pid={d.project.id} />
              <Oefening pid={d.project.id} />
          </div>}

          {tab === 'koppelingen' && centralist && <div style={rooster}>
              {ruimte?.systeem && <TelefoonBeheer paneel={paneel} kop={kop} projecten={projecten.map(p => ({ id: p.id, naam: `${p.og} · ${p.naam}` }))} />}
              {ruimte?.systeem
                ? <WhatsappBeheer paneel={paneel} kop={kop} projecten={projecten.map(p => ({ id: p.id, naam: `${p.og} · ${p.naam}` }))} />
                : <section style={paneel} aria-label="WhatsApp">
                    <span style={kop}>WhatsApp</span>
                    <span style={{ fontSize: 13, color: '#9aa4ad' }}>Het WhatsApp-nummer en de sjablonen zijn van SAK zelf, niet van één bedrijf. Wil je ze aanpassen? Vraag het de beheerder van SAK.</span>
                  </section>}
              <VerdiepingBeheer pid={d.project.id} personeel={d.personeel.filter(x => x.stand === 'Actief').map(x => ({ id: x.id, naam: x.naam }))} />
          </div>}
        </main>
        </>
      )}
    </div>
  );
}

type UrenRij = { gebruikerId: string; naam: string; rol: string | null; shifts: number; afgesloten: number; minuten: number; lopend: number; vergeten: number };

/** Audit 19 (Boaz 10-12-2026): uren per persoon voor het beveiligingsbedrijf. Nooit in het klantrapport.
 *  Alleen afgesloten shifts tellen; wat nog loopt of vergeten is staat er apart bij. */
function Uren({ pid }: { pid: string }) {
  const [rijen, setRijen] = useState<UrenRij[] | null>(null);
  const [fout, setFout] = useState<string | null>(null);
  useEffect(() => {
    fetch(`/api/sak/beheer/${pid}/uren`, { credentials: 'same-origin' })
      .then(async r => { const x = await r.json().catch(() => null); if (!r.ok) throw new ApiFout(r.status, x?.detail?.fout ?? `Fout ${r.status}`); return x as { uren: UrenRij[] }; })
      .then(x => { setRijen(x.uren); setFout(null); })
      .catch(e => setFout(e instanceof ApiFout ? e.message : 'Geen verbinding met de server.'));
  }, [pid]);
  const u = (m: number) => `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;
  return (
    <section style={paneel} aria-label="Urenoverzicht">
      <div style={{ ...kop, display: 'flex', alignItems: 'center', gap: 8 }}>
        <span style={{ flex: 1 }}>Urenoverzicht · alleen voor de beveiliging</span>
        <a href={`/api/sak/beheer/${pid}/uren.csv`} style={{ color: '#c3cad1', fontSize: 12, textTransform: 'none', letterSpacing: 0 }}>Exporteren (CSV)</a>
      </div>
      {fout && <div role="alert" style={{ color: '#ff5f57', fontSize: 13 }}>Uren konden niet worden geladen: {fout}</div>}
      {!rijen && !fout && <div style={{ fontSize: 13, color: '#8a949e' }}>Laden…</div>}
      {rijen && rijen.length === 0 && <div style={{ fontSize: 13, color: '#8a949e' }}>Nog geen shifts, dus nog geen uren.</div>}
      {rijen && rijen.map(r => (
        <div key={r.gebruikerId} data-uren={r.naam} style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) 70px minmax(0,1.2fr)', gap: 8, fontSize: 13, padding: '4px 0', borderTop: '1px solid #161b20' }}>
          <span>{r.naam}{r.rol ? <span style={{ color: '#8a949e' }}> · {r.rol}</span> : null}</span>
          <span style={{ fontFamily: "'JetBrains Mono',monospace" }}>{u(r.minuten)}</span>
          <span style={{ color: '#8a949e' }}>
            {r.afgesloten} van {r.shifts} shift{r.shifts === 1 ? '' : 's'} afgesloten
            {r.lopend > 0 && <span style={{ color: '#c3cad1' }}> · loopt nog</span>}
            {r.vergeten > 0 && <span style={{ color: '#e8b04a' }}> · {r.vergeten}× vergeten af te sluiten (telt niet mee)</span>}
          </span>
        </div>
      ))}
    </section>
  );
}

type Shift = {
  id: string; gebruikerId: string; naam: string; begin: string; beginVia: string; einde: string | null; eindeVia: string | null;
  eindeDoor: string | null; vergeten: boolean; minuten: number | null;
  correcties: { tijd: string; naam: string; veld: string; oud: string | null; nieuw: string; reden: string }[];
};
const lokaal = (iso: string | null) => {
  if (!iso) return '';
  const d = new Date(iso); d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 16);
};
const uren = (m: number) => `${Math.floor(m / 60)}u${String(m % 60).padStart(2, '0')}`;

/** Shifts (Boaz 09-12-2026): begin en einde per medewerker. Begint bij
 *  inchecken of "Begin shift" op de telefoon, eindigt met "Einde shift". De
 *  meldkamer kan afsluiten en verbeteren, altijd met reden. Alleen voor het
 *  beveiligersrapport: deze tijden gaan niet naar de klant. */
function Shifts({ pid, personeel, service = false }: { pid: string; personeel: { id: string; naam: string }[]; service?: boolean }) {
  const [lijst, setLijst] = useState<Shift[] | null>(null);
  const [fout, setFout] = useState<string | null>(null);
  const [bezig, setBezig] = useState(false);
  const [verbeter, setVerbeter] = useState<{ id: string; begin: string; einde: string; reden: string } | null>(null);
  const [starten, setStarten] = useState('');
  const haal = useCallback(async (pad = `/api/sak/beheer/${pid}/shifts`, init?: RequestInit) => {
    setBezig(true);
    try {
      const r = await fetch(pad, { credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, ...init });
      const x = await r.json().catch(() => null);
      if (!r.ok) throw new ApiFout(r.status, x?.detail?.fout ?? `Fout ${r.status}`);
      setLijst(x.shifts); setFout(null); return true;
    } catch (e) { setFout(e instanceof ApiFout ? e.message : 'Geen verbinding met de server.'); return false; }
    finally { setBezig(false); }
  }, [pid]);
  useEffect(() => { void haal(); }, [haal]);
  const dt = (iso: string) => new Date(iso).toLocaleDateString('nl-NL', { weekday: 'short', day: 'numeric', month: 'short' }) + ' ' + tijd(iso);
  const rijen = [...(lijst ?? [])].reverse();
  const bezigNu = rijen.filter(x => !x.einde && !x.vergeten).length;
  return (
    <section style={paneel} aria-label="Shifts">
      <div style={kop}>Shifts · begin en einde</div>
      <div style={{ fontSize: 13, color: '#c3cad1', lineHeight: 1.45 }}>
        Een shift begint bij inchecken of met Begin shift op de telefoon, en eindigt met Einde shift. Na het einde krijgt iemand geen taken meer.
        Deze tijden staan in het beveiligersrapport, niet bij de klant.
      </div>
      {fout && <div role="alert" style={{ color: '#ff5f57', fontSize: 13 }}>{fout}</div>}
      {lijst === null && !fout && <div style={{ fontSize: 13, color: '#8a949e' }}>Laden…</div>}
      {lijst && <div style={{ fontSize: 13 }}>{bezigNu === 1 ? '1 persoon in shift' : `${bezigNu} mensen in shift`}</div>}
      {lijst && lijst.length === 0 && <div style={{ fontSize: 13, color: '#8a949e' }}>Nog geen shifts in dit evenement.</div>}
      {rijen.map(x => (
        <div key={x.id} data-shift={x.naam} style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: '6px 0', borderBottom: '1px solid #1a2026', fontSize: 13 }}>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
            <span style={{ flex: 1, minWidth: 200 }}>
              <b>{x.naam}</b> · {dt(x.begin)} – {x.einde ? tijd(x.einde) : x.vergeten
                ? <span style={{ color: '#f2b33d' }}>einde niet geregistreerd</span> : <span style={{ color: '#4fd18b' }}>bezig</span>}
              {x.minuten !== null && <span style={{ color: '#8a949e' }}> · {uren(x.minuten)}</span>}
              {x.eindeVia === 'meldkamer' && <span style={{ color: '#8a949e' }}> · afgesloten door {x.eindeDoor}</span>}
              {x.correcties.length > 0 && <span style={{ color: '#8a949e' }}> · {x.correcties.length}× verbeterd</span>}
            </span>
            {!x.einde && !x.vergeten && <button disabled={bezig} style={knop()} onClick={() => haal(`/api/sak/shifts/${x.id}/einde`, { method: 'POST' })}>Einde shift</button>}
            {!service && verbeter?.id !== x.id && <button disabled={bezig} style={knop()} onClick={() => setVerbeter({ id: x.id, begin: lokaal(x.begin), einde: lokaal(x.einde), reden: '' })}>Verbeteren</button>}
          </div>
          {x.correcties.map((c, i) => (
            <div key={i} style={{ fontSize: 12, color: '#8a949e' }}>
              {c.veld} {c.oud ? tijd(c.oud) : 'leeg'} → {tijd(c.nieuw)} door {c.naam}: {c.reden}
            </div>
          ))}
          {verbeter?.id === x.id && (
            <form aria-label={`Verbeter shift ${x.naam}`} style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}
              onSubmit={async e => {
                e.preventDefault();
                const body: Record<string, string> = { reden: verbeter.reden };
                if (verbeter.begin && verbeter.begin !== lokaal(x.begin)) body.begin = new Date(verbeter.begin).toISOString();
                if (verbeter.einde && verbeter.einde !== lokaal(x.einde)) body.einde = new Date(verbeter.einde).toISOString();
                if (await haal(`/api/sak/shifts/${x.id}/correctie`, { method: 'POST', body: JSON.stringify(body) })) setVerbeter(null);
              }}>
              <label style={{ display: 'flex', gap: 4, alignItems: 'center' }}>Begin
                <input type="datetime-local" aria-label="Begin" value={verbeter.begin} onChange={e => setVerbeter({ ...verbeter, begin: e.target.value })} style={invoer} /></label>
              <label style={{ display: 'flex', gap: 4, alignItems: 'center' }}>Einde
                <input type="datetime-local" aria-label="Einde" value={verbeter.einde} disabled={!x.einde && !x.vergeten}
                  onChange={e => setVerbeter({ ...verbeter, einde: e.target.value })} style={invoer} /></label>
              <input aria-label="Reden" placeholder="Reden (verplicht)" value={verbeter.reden} maxLength={300}
                onChange={e => setVerbeter({ ...verbeter, reden: e.target.value })} style={{ ...invoer, flex: 1, minWidth: 160 }} />
              <button type="submit" disabled={bezig || !verbeter.reden.trim()} style={knop(true)}>Opslaan</button>
              <button type="button" onClick={() => setVerbeter(null)} style={knop()}>Annuleer</button>
            </form>
          )}
        </div>
      ))}
      {personeel.length > 0 && (
        <form style={{ display: 'flex', gap: 6 }} onSubmit={async e => {
          e.preventDefault();
          if (starten && await haal(undefined, { method: 'POST', body: JSON.stringify({ id: uuid7(), gebruiker: starten }) })) setStarten('');
        }}>
          <select aria-label="Shift starten voor" value={starten} onChange={e => setStarten(e.target.value)} style={{ ...invoer, flex: 1 }}>
            <option value="">Shift starten voor… (telefoon kwijt of leeg)</option>
            {personeel.map(p => <option key={p.id} value={p.id}>{p.naam}</option>)}
          </select>
          <button type="submit" disabled={bezig || !starten} style={knop()}>Start</button>
        </form>
      )}
    </section>
  );
}

type OefenStand = {
  id: string; gestart: string; door: string; duurMin: number; gestopt: { naam: string; tijd: string } | null; loopt: boolean;
  stappen: { tijd: string; soort: string; locatie: string; verstuurd: string | null; melding: string | null }[];
};

/** Generale repetitie: de server stuurt over de gekozen tijd zeven oefenmeldingen
 *  naar de meldkamer, alsof ze via de meldpagina binnenkomen ("OEFENING ·"). */
function Oefening({ pid }: { pid: string }) {
  const [o, setO] = useState<OefenStand | null | undefined>(undefined);
  const [duur, setDuur] = useState(30);
  const [fout, setFout] = useState<string | null>(null);
  const [bezig, setBezig] = useState(false);
  const pad = `/api/sak/beheer/${pid}/oefening`;
  const haal = useCallback(async (init?: RequestInit) => {
    try {
      const r = await fetch(pad, { credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, ...init });
      const x = await r.json().catch(() => null);
      if (!r.ok) throw new ApiFout(r.status, x?.detail?.fout ?? `Fout ${r.status}`);
      setO(x.oefening); setFout(null);
    } catch (e) { setFout(e instanceof ApiFout ? e.message : 'Geen verbinding met de server.'); }
  }, [pad]);
  useEffect(() => { void haal(); }, [haal]);
  useEffect(() => { if (!o?.loopt) return; const t = setInterval(() => void haal(), 10_000); return () => clearInterval(t); }, [o?.loopt, haal]);
  return (
    <section style={paneel} aria-label="Generale repetitie">
      <div style={kop}>Generale repetitie</div>
      <div style={{ fontSize: 13, color: '#c3cad1', lineHeight: 1.45 }}>
        Zeven oefenmeldingen komen verspreid binnen alsof een bezoeker ze via de meldpagina stuurt: onwel, ruzie, iets in een drankje, twee keer dezelfde
        geblokkeerde nooduitgang. Ze beginnen met <b>OEFENING</b>. Draai het het liefst in een aparte oefenopdracht, dan blijven de cijfers van het echte feest schoon.
      </div>
      {fout && <div role="alert" style={{ color: '#ff5f57', fontSize: 13 }}>{fout}</div>}
      {o === undefined && !fout && <div style={{ fontSize: 13, color: '#8a949e' }}>Laden…</div>}
      {o && (
        <div style={{ display: 'flex', flexDirection: 'column' }}>
          <div style={{ fontSize: 12, color: '#8a949e', marginBottom: 4 }}>
            {o.loopt ? 'Loopt' : o.gestopt ? `Gestopt door ${o.gestopt.naam}` : 'Klaar'} · gestart {tijd(o.gestart)} door {o.door} · {o.duurMin} min
          </div>
          {o.stappen.map((x, i) => (
            <div key={i} data-oefenstap={i} style={{ display: 'flex', gap: 10, padding: '4px 0', borderBottom: '1px solid #1a2026', fontSize: 13, color: x.verstuurd ? '#e6e9ec' : '#8a949e' }}>
              <span style={{ font: "500 12px 'JetBrains Mono',monospace", width: 44 }}>{tijd(x.tijd)}</span>
              <span style={{ flex: 1 }}>{x.soort} · {x.locatie}</span>
              <span style={{ color: x.melding ? '#4fd18b' : '#8a949e' }}>{x.melding ?? (o.loopt ? 'komt nog' : '—')}</span>
            </div>
          ))}
        </div>
      )}
      {o?.loopt ? (
        <button disabled={bezig} style={{ ...knop(), alignSelf: 'flex-start', borderColor: '#ff5f57', color: '#ff5f57' }}
          onClick={async () => { setBezig(true); await fetch(`${pad}/stoppen`, { method: 'POST', credentials: 'same-origin' }).catch(() => {}); await haal(); setBezig(false); }}>
          Oefening stoppen
        </button>
      ) : (
        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          <select aria-label="Duur van de oefening" value={duur} onChange={e => setDuur(Number(e.target.value))} style={invoer}>
            {[15, 30, 45, 60, 90].map(m => <option key={m} value={m}>{m} minuten</option>)}
          </select>
          <button disabled={bezig} style={knop(true)} onClick={async () => { setBezig(true); await haal({ method: 'POST', body: JSON.stringify({ duur }) }); setBezig(false); }}>
            Oefening starten
          </button>
        </div>
      )}
    </section>
  );
}

type OpenPunten = {
  meldingen: { id: string; nummer: string; type: string; locatie: string; status: string; tijd: string; soort: string; opdrachten: number }[];
  shifts: { id: string; naam: string; begin: string }[];
  materiaal: { soort: string; code: string; aan: string; sinds: string }[];
  uitvragen: { id: string; aan: string; vraag: string; tijd: string; over: string }[];
  aantal: number;
};

/** Einde dienst (audit punt 5, Boaz 10-12-2026): alles wat nog open staat langslopen
 *  en afsluiten vóór het dienstrapport wordt vastgelegd. Niets gaat stil dicht: een
 *  melding sluit je met een afloop, een shift met Einde shift; wat bewust open blijft,
 *  staat met de reden in het rapport. */
function Langslopen({ did, pid, sluit, annuleer }: {
  did: string; pid: string; sluit: (b: { openLaten: boolean; reden: string }) => Promise<void>; annuleer: () => void;
}) {
  const [o, setO] = useState<OpenPunten | null>(null);
  const [keuzes, setKeuzes] = useState<{ sleutel: string; naam: string }[]>([]);
  const [fout, setFout] = useState<string | null>(null);
  const [bezig, setBezig] = useState(false);
  const [reden, setReden] = useState('');
  const laad = useCallback(() => {
    fetch(`/api/sak/diensten/${did}/open`, { credentials: 'same-origin' })
      .then(async r => { if (!r.ok) throw new Error(`Fout ${r.status}`); setO(await r.json()); setFout(null); })
      .catch(e => setFout(`Open punten konden niet worden geladen (${(e as Error).message}). Sluiten kan pas als ze er zijn.`));
  }, [did]);
  useEffect(() => { laad(); api.afloop().then(setKeuzes).catch(() => {}); }, [laad]);
  const doe = async (f: () => Promise<unknown>) => {
    setBezig(true);
    try { await f(); } catch (e) { setFout((e as ApiFout).message ?? 'Mislukt'); }
    finally { setBezig(false); laad(); }
  };
  const post = (pad: string) => fetch(pad, { method: 'POST', credentials: 'same-origin' }).then(r => { if (!r.ok) throw new ApiFout(r.status, `Fout ${r.status}`); });
  const kopje = (t: string, n: number) => (
    <div style={{ font: "700 13px Barlow, sans-serif", color: n ? '#f2b33d' : '#4fd18b', marginTop: 8 }}>
      {t} · {n ? `${n} open` : 'niets open'}
    </div>
  );
  return (
    <div role="region" aria-label="Langslopen" style={{ border: '1px solid #f2b33d', padding: 12, display: 'flex', flexDirection: 'column', gap: 6 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <span style={{ font: "700 15px Barlow, sans-serif", flex: 1 }}>Einde dienst: langslopen</span>
        <button onClick={annuleer} style={knop()}>Terug</button>
      </div>
      {fout && <div role="alert" style={{ color: '#ff5f57', fontSize: 13 }}>{fout}</div>}
      {!o && !fout && <div style={{ fontSize: 13, color: '#8a949e' }}>Open punten laden…</div>}
      {o && (
        <>
          {kopje('Meldingen', o.meldingen.length)}
          {o.meldingen.map(m => (
            <div key={m.id} data-open-melding={m.nummer} style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center', fontSize: 13, padding: '4px 0', borderBottom: '1px solid #1a2026' }}>
              <Link to={`/sak/meldkamer?project=${pid}&m=${m.id}`} style={{ color: '#f2b33d', fontFamily: "'JetBrains Mono',monospace" }}>{m.nummer}</Link>
              <span style={{ flex: '1 1 200px' }}>{m.type} · {m.locatie || 'plek onbekend'} · {m.status}{m.opdrachten ? ` · ${m.opdrachten} opdracht(en) lopen nog` : ''}</span>
              {keuzes.map(k => (
                <button key={k.sleutel} disabled={bezig} onClick={() => doe(() => api.oplossen(m.id, '', k.sleutel))}
                  style={{ ...knop(), padding: '3px 7px', fontSize: 11 }}>{k.naam}</button>
              ))}
            </div>
          ))}
          {kopje('Mensen nog in dienst', o.shifts.length)}
          {o.shifts.length > 0 && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
              {o.shifts.map(s => (
                <button key={s.id} disabled={bezig} onClick={() => doe(() => post(`/api/sak/shifts/${s.id}/einde`))} style={{ ...knop(), fontSize: 12 }}>
                  Einde shift: {s.naam} (sinds {tijd(s.begin)})
                </button>
              ))}
              {o.shifts.length > 1 && (
                <button disabled={bezig} onClick={() => doe(async () => { for (const s of o.shifts) await post(`/api/sak/shifts/${s.id}/einde`); })}
                  style={{ ...knop(true), fontSize: 12 }}>Iedereen uit dienst</button>
              )}
            </div>
          )}
          {kopje('Materiaal nog uitgegeven', o.materiaal.length)}
          {o.materiaal.map((m, i) => (
            <div key={i} style={{ fontSize: 13 }}>{m.soort} {m.code} · bij {m.aan} sinds {tijd(m.sinds)}</div>
          ))}
          {o.materiaal.length > 0 && <Link to={`/sak/materiaal?project=${pid}`} style={{ color: '#f2b33d', fontSize: 13 }}>Innemen in Materiaal</Link>}
          {kopje('Verslagen nog niet binnen', o.uitvragen.length)}
          {o.uitvragen.map(u => (
            <div key={u.id} style={{ fontSize: 13 }}>{u.over} · gevraagd aan {u.aan} om {tijd(u.tijd)}{u.vraag ? `: ${u.vraag}` : ''}</div>
          ))}
          <div style={{ borderTop: '1px solid #232a31', marginTop: 8, paddingTop: 8, display: 'flex', flexDirection: 'column', gap: 6 }}>
            {o.aantal === 0 ? (
              <button disabled={bezig} onClick={() => sluit({ openLaten: false, reden: '' })} style={{ ...knop(true), alignSelf: 'flex-start' }}>
                Alles is langsgelopen: dienst sluiten en rapport vastleggen
              </button>
            ) : (
              <>
                <div style={{ fontSize: 13, color: '#f2b33d' }}>Er staan nog {o.aantal} punten open. Sluit ze hierboven, of leg vast waarom ze open blijven: dat komt in het rapport.</div>
                <div style={{ display: 'flex', gap: 6 }}>
                  <input aria-label="Waarom blijft dit open" value={reden} onChange={e => setReden(e.target.value)} maxLength={500}
                    placeholder="Bijv. EHBO nog bezig, verslag komt morgen" style={{ ...invoer, flex: 1 }} />
                  <button disabled={bezig || !reden.trim()} onClick={() => sluit({ openLaten: true, reden: reden.trim() })}
                    style={{ ...knop(), borderColor: '#ff5f57', color: reden.trim() ? '#ff5f57' : '#5b646d' }}>
                    Sluiten met {o.aantal} open
                  </button>
                </div>
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
}

type Dienst = { id: string; naam: string; geopend: string; geopendDoor: string; gesloten: string | null; geslotenDoor: string | null; meldingen: number };

/** Diensten (Boaz 09-12-2026): op een vaste locatie een dienst openen en
 *  sluiten. Bij sluiten wordt het rapport van die dienst vastgelegd. */
function Diensten({ pid }: { pid: string }) {
  const [st, setSt] = useState<{ open: Dienst | null; diensten: Dienst[] } | null>(null);
  const [naam, setNaam] = useState('');
  const [fout, setFout] = useState<string | null>(null);
  const [bezig, setBezig] = useState(false);
  const [langs, setLangs] = useState(false);
  const haal = useCallback(async (pad = `/api/sak/beheer/${pid}/diensten`, init?: RequestInit) => {
    try {
      const r = await fetch(pad, { credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, ...init });
      const x = await r.json().catch(() => null);
      if (!r.ok) throw new ApiFout(r.status, x?.detail?.fout ?? `Fout ${r.status}`);
      setSt(x); setFout(null);
    } catch (e) { setFout(e instanceof ApiFout ? e.message : 'Geen verbinding met de server.'); }
  }, [pid]);
  useEffect(() => { void haal(); }, [haal]);
  const dt = (iso: string) => new Date(iso).toLocaleDateString('nl-NL', { weekday: 'short', day: 'numeric', month: 'short' }) + ' ' + tijd(iso);
  const klaar = (st?.diensten ?? []).filter(x => x.gesloten);
  return (
    <section style={paneel} aria-label="Diensten">
      <div style={kop}>Diensten</div>
      <div style={{ fontSize: 13, color: '#c3cad1', lineHeight: 1.45 }}>
        Open een dienst aan het begin van de avond en sluit hem aan het eind. Bij sluiten wordt het rapport van die dienst vastgelegd zoals het toen was.
      </div>
      {fout && <div role="alert" style={{ color: '#ff5f57', fontSize: 13 }}>{fout}</div>}
      {st === null && !fout && <div style={{ fontSize: 13, color: '#8a949e' }}>Laden…</div>}
      {st?.open ? (
        <div data-dienst-open style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', border: '1px solid #4fd18b', padding: 10 }}>
          <span style={{ color: '#4fd18b', fontWeight: 700 }}>● Dienst open</span>
          <span style={{ fontSize: 13 }}>{st.open.naam || 'Zonder naam'} · sinds {dt(st.open.geopend)} · {st.open.geopendDoor} · {st.open.meldingen} melding(en)</span>
          <span style={{ flex: 1 }} />
          <Link to={`/sak/rapport?dienst=${st.open.id}`} style={{ ...knop(), textDecoration: 'none' }}>Rapport tot nu</Link>
          <button disabled={bezig || langs} style={{ ...knop(), borderColor: '#ff5f57', color: '#ff5f57' }} onClick={() => setLangs(true)}>
            Dienst sluiten
          </button>
        </div>
      ) : null}
      {st?.open && langs ? (
        <Langslopen did={st.open.id} pid={pid} annuleer={() => setLangs(false)}
          sluit={async (body) => { setBezig(true); await haal(`/api/sak/diensten/${st.open!.id}/sluiten`, { method: 'POST', body: JSON.stringify(body) }); setBezig(false); setLangs(false); }} />
      ) : null}
      {st && !st.open && (
        <form onSubmit={async e => { e.preventDefault(); setBezig(true); await haal(undefined, { method: 'POST', body: JSON.stringify({ id: uuid7(), naam }) }); setNaam(''); setBezig(false); }}
          style={{ display: 'flex', gap: 6 }}>
          <input aria-label="Naam van de dienst" value={naam} onChange={e => setNaam(e.target.value)} maxLength={100} placeholder="Bijv. vrijdagavond, dag 2" style={{ ...invoer, flex: 1 }} />
          <button type="submit" disabled={bezig} style={knop(true)}>Dienst openen</button>
        </form>
      )}
      {st && (klaar.length === 0
        ? <div style={{ fontSize: 13, color: '#8a949e' }}>Nog geen gesloten diensten.</div>
        : <div style={{ display: 'flex', flexDirection: 'column' }}>
            {klaar.map(x => (
              <div key={x.id} data-dienst={x.id} style={{ display: 'flex', gap: 10, padding: '5px 0', borderBottom: '1px solid #1a2026', fontSize: 13, alignItems: 'center' }}>
                <span style={{ flex: 1 }}>{x.naam || 'Dienst'} · {dt(x.geopend)} – {tijd(x.gesloten!)} · {x.meldingen} melding(en)</span>
                <Link to={`/sak/rapport?dienst=${x.id}`} style={{ color: '#f2b33d' }}>Rapport</Link>
              </div>
            ))}
          </div>)}
    </section>
  );
}

/** De rollen per werkplek (Boaz 13-12-2026): beveiliging, zorg, schoonmaak, site crew, … en extern.
 *  Een server van vóór de werkplekken stuurt alleen `rollen`: dan de platte lijst.
 *  Gememoïseerd: deze lijst staat in elke rij van de personeelstabel (honderden), en
 *  verandert bijna nooit; zonder memo tekent elke opslag in Beheer alles opnieuw. */
/** Roepnaam voor de portofoon (roepnamen.py). Opslaan bij Enter of als je het veld verlaat. */
function RoepnaamVeld({ naam, roepnaam, disabled, zet }: {
  naam: string; roepnaam: string | null; disabled: boolean; zet: (x: string | null) => Promise<boolean>;
}) {
  const [x, setX] = useState(roepnaam ?? '');
  const [bezig, setBezig] = useState(false);
  // Van de server (of een ander scherm) gewijzigd: overnemen, tenzij je aan het typen bent.
  useEffect(() => { if (!bezig) setX(roepnaam ?? ''); }, [roepnaam, bezig]);
  async function bewaar() {
    const nieuw = x.trim().replace(/\s+/g, ' ');
    if (nieuw === (roepnaam ?? '')) return;
    setBezig(true);
    if (!(await zet(nieuw || null))) setX(roepnaam ?? '');
    setBezig(false);
  }
  return (
    <input aria-label={`Roepnaam van ${naam}`} data-roepnaam={roepnaam ?? ''} value={x} maxLength={24} disabled={disabled}
      placeholder="Geen" onChange={e => setX(e.target.value)} onBlur={bewaar}
      onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') setX(roepnaam ?? ''); }}
      style={{ ...invoer, width: '100%', minWidth: 90, fontFamily: "'JetBrains Mono',monospace", borderColor: roepnaam ? '#2c343c' : '#232a31' }} />
  );
}

/** Wie nog geen roepnaam heeft, en de knop die ze volgens de ontologie (roepnamen.json) toewijst. */
function Roepnamen({ d, bezig, voorstellen }: { d: B; bezig: boolean; voorstellen: () => void }) {
  const zonder = d.personeel.filter(p => p.stand === 'Actief' && !p.roepnaam).length;
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', fontSize: 13, color: '#8a949e' }}>
      {ms('settings_input_antenna', 17)}
      <span style={{ flex: 1, minWidth: 200 }}>
        {zonder === 0 ? 'Iedereen met een rol heeft een roepnaam.' : `${zonder} ${zonder === 1 ? 'persoon heeft' : 'mensen hebben'} nog geen roepnaam.`}
        {' '}Een vaste post geeft zijn naam (Deur 1), anders per rol een nummer (Unit 3, EHBO 1). De beveiliger ziet hem bovenaan de app.
      </span>
      <button disabled={bezig || zonder === 0} onClick={voorstellen} style={knop()}>Roepnamen voorstellen</button>
    </div>
  );
}

const RolOpties = memo(function RolOpties({ d }: { d: B }) {
  if (!d.werkplekken?.length) return <>{d.rollen.map(r => <option key={r} value={r}>{r}</option>)}</>;
  return <>{d.werkplekken.map(w => (
    <optgroup key={w.id} label={w.naam}>{w.rollen.map(r => <option key={r} value={r}>{r}</option>)}</optgroup>
  ))}</>;
}, (a, b) => JSON.stringify([a.d.rollen, a.d.werkplekken]) === JSON.stringify([b.d.rollen, b.d.werkplekken]));


/** Het puntje (Boaz 13-12-2026): groen = meldingen aan; groen vinkje = locatie mag mee bij de hulpknop.
 *  Goud alleen bij geweigerd: dan moet iemand het op die telefoon weer aanzetten. Onbekend = niets. */
const TOESTEL_KLEUR = { aan: '#4fd18b', geweigerd: '#f2b33d', uit: '#5b646d', onbekend: '#5b646d' } as const;
function Toestel({ p }: { p: BeheerPersoon }) {
  const m = p.meldingen ?? 'uit', l = p.locatie ?? 'onbekend';
  const tekst = `Meldingen ${m === 'aan' ? 'aan' : m === 'geweigerd' ? 'geweigerd op de telefoon' : 'uit'} · Locatie ${l === 'aan' ? 'aan' : l === 'geweigerd' ? 'geweigerd op de telefoon' : l === 'uit' ? 'nog niet gegeven' : 'onbekend'}`;
  return (
    <span data-meldingen={m} data-locatie={l} title={tekst} aria-label={tekst}
      style={{ display: 'inline-flex', alignItems: 'center', gap: 3, marginLeft: 6, verticalAlign: 'middle' }}>
      <span style={{ width: 8, height: 8, borderRadius: '50%', background: m === 'aan' ? TOESTEL_KLEUR.aan : 'transparent', border: `1.5px solid ${TOESTEL_KLEUR[m]}` }} />
      {l !== 'onbekend' && ms(l === 'aan' ? 'check' : l === 'geweigerd' ? 'location_off' : 'location_disabled', 14, { color: TOESTEL_KLEUR[l] })}
    </span>
  );
}

/** Teamleider als meldkamer bij een kleine ploeg (veld.py). Uit tot iemand hem aanzet. */
function VeldMeldkamer({ pid }: { pid: string }) {
  const [stand, setStand] = useState<{ teamleiders: boolean; gewijzigd: string | null; door: string | null } | null>(null);
  const [fout, setFout] = useState<string | null>(null);
  const [bezig, setBezig] = useState(false);
  useEffect(() => { beheer.veld(pid).then(setStand).catch((e: ApiFout) => setFout(e.message)); }, [pid]);
  async function zet(aan: boolean) {
    setBezig(true);
    try { setStand(await beheer.veldZetten(pid, aan)); setFout(null); }
    catch (e) { setFout((e as ApiFout).message); }
    finally { setBezig(false); }
  }
  return (
    <section style={paneel} aria-label="Teamleider als meldkamer">
      <div style={kop}>Kleine ploeg: teamleider als meldkamer</div>
      <div style={{ fontSize: 12, color: '#6b757f', lineHeight: 1.45 }}>
        Aan: teamleiders van dit evenement krijgen in hun app de knop Meldkamer, met de mobiele meldkamer van alleen dit evenement:
        meldingen aannemen, uitzetten, afsluiten, berichten, standaardtaken, en de contactgegevens van melders. De hoofd beveiliging heeft dit altijd.
      </div>
      {fout && <div role="alert" style={{ fontSize: 13, color: '#ff5f57' }}>{fout}</div>}
      {!stand && !fout && <div style={{ fontSize: 13, color: '#8a949e' }}>Laden…</div>}
      {stand && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <span data-veldmeldkamer={stand.teamleiders ? 'aan' : 'uit'} style={{ fontSize: 13, fontWeight: 600, color: stand.teamleiders ? '#4fd18b' : '#8a949e' }}>
            {stand.teamleiders ? 'Aan' : 'Uit'}{stand.door ? ` · gezet door ${stand.door}` : ''}
          </span>
          <span style={{ flex: 1 }} />
          <button disabled={bezig} onClick={() => zet(!stand.teamleiders)} style={knop(!stand.teamleiders)}>
            {stand.teamleiders ? 'Uitzetten' : 'Teamleiders mogen meldkamer zijn'}
          </button>
        </div>
      )}
    </section>
  );
}

/** Service medewerker (Boaz 13-12-2026): personeel in- en uitchecken, en naar Materiaal voor de spullen.
 *  Eén kolom: dit wordt op een telefoon of tablet bij de ingang gebruikt. */
// Een Excel- of CSV-lijst inlezen (klaarzetten.py, Boaz 17-12-2026). Eerst ziet Beheer
// per regel wat SAK ermee doet; pas na de knop staat er iets klaar.
const LIJSTKLEUR: Record<LijstRegel['status'], string> = { nieuw: '#4fd18b', bijwerken: '#35d0c4', fout: '#ff5f57' };
function LijstInlezen({ pid, klaar }: { pid: string; klaar: (x: { personeel: BeheerPersoon[] }, tekst: string) => void }) {
  const [lijst, setLijst] = useState<{ bestand: string; rijen: LijstRegel[]; kolommen: Record<string, string>; genegeerd: string[] } | null>(null);
  const [fout, setFout] = useState<string | null>(null);
  const [bezig, setBezig] = useState(false);
  const [sleutel, setSleutel] = useState(0);   // om hetzelfde bestand opnieuw te kunnen kiezen

  async function lees(f: File | undefined) {
    if (!f) return;
    setBezig(true); setFout(null); setLijst(null);
    try { setLijst({ bestand: f.name, ...await beheer.lijstLezen(pid, f) }); }
    catch (e) { setFout((e as ApiFout).message); }
    finally { setBezig(false); setSleutel(k => k + 1); }
  }
  const goed = lijst?.rijen.filter(r => r.status !== 'fout') ?? [];
  const tel = (s: LijstRegel['status']) => lijst?.rijen.filter(r => r.status === s).length ?? 0;
  async function zet() {
    setBezig(true); setFout(null);
    try {
      const x = await beheer.klaarzetten(pid, goed);
      klaar(x, `${x.nieuw} ${x.nieuw === 1 ? 'account' : 'accounts'} klaargezet${x.bijgewerkt ? `, ${x.bijgewerkt} bijgewerkt` : ''}. Ze staan bij Personeel als Klaargezet tot ze scannen.`);
      setLijst(null);
    } catch (e) { setFout((e as ApiFout).message); }
    finally { setBezig(false); }
  }
  const KOPNAAM: Record<string, string> = { naam: 'Naam', voornaam: 'Voornaam', tussenvoegsel: 'Tussenvoegsel', achternaam: 'Achternaam', rol: 'Rol', groep: 'Groep', positie: 'Positie', roepnaam: 'Roepnaam' };
  return (
    <section style={{ ...paneel, gridColumn: '1 / -1' }} aria-label="Lijst inlezen">
      <div style={kop}>Lijst inlezen (Excel of CSV)</div>
      <div style={{ fontSize: 13, color: '#8a949e', lineHeight: 1.45 }}>
        Zet iedereen vooraf klaar met rol, groep, positie en roepnaam. Wie op de lijst staat, scant de QR, vult dezelfde naam in en kiest een pincode: dan is hij meteen ingedeeld en ziet hij zijn roepnaam in de app.
        Kolommen: Naam (of Voornaam, Tussenvoegsel, Achternaam), Rol, Groep, Positie, Roepnaam. Andere kolommen slaat SAK over.
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
        <label style={{ ...knop(true), display: 'flex', alignItems: 'center', gap: 6, opacity: bezig ? 0.6 : 1 }}>
          {ms('upload_file', 17)}Bestand kiezen
          <input key={sleutel} type="file" aria-label="Lijst kiezen" accept=".xlsx,.csv,.txt,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            disabled={bezig} onChange={e => lees(e.target.files?.[0])} style={{ display: 'none' }} />
        </label>
        <a href={beheer.sjabloonAdres(pid)} style={{ ...knop(), display: 'flex', alignItems: 'center', gap: 6, textDecoration: 'none' }}>{ms('download', 17)}Sjabloon downloaden</a>
        {bezig && <span style={{ fontSize: 13, color: '#8a949e' }}>Bezig…</span>}
      </div>
      {fout && <div role="alert" style={{ padding: '8px 10px', border: '1px solid #ff5f57', color: '#ff5f57', fontSize: 13 }}>{fout}</div>}
      {lijst && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }} data-lijst>
          <div style={{ fontSize: 13, lineHeight: 1.5 }}>
            <b>{lijst.bestand}</b>: <span style={{ color: LIJSTKLEUR.nieuw }}>{tel('nieuw')} nieuw</span>
            {' · '}<span style={{ color: LIJSTKLEUR.bijwerken }}>{tel('bijwerken')} bijwerken</span>
            {' · '}<span style={{ color: tel('fout') ? LIJSTKLEUR.fout : '#8a949e' }}>{tel('fout')} niet mogelijk</span>
            <div style={{ color: '#8a949e' }}>
              Gelezen: {Object.entries(lijst.kolommen).map(([v, k]) => `${k} als ${KOPNAAM[v] ?? v}`).join(', ')}.
              {lijst.genegeerd.length > 0 && ` Overgeslagen: ${lijst.genegeerd.join(', ')}.`}
            </div>
          </div>
          <div style={{ overflowX: 'auto', maxHeight: 420, overflowY: 'auto', border: '1px solid #1a2026' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
              <thead>
                <tr style={{ textAlign: 'left', color: '#8a949e', position: 'sticky', top: 0, background: '#0d1013' }}>
                  {['Regel', 'Naam', 'Rol', 'Groep', 'Positie', 'Roepnaam', 'Wat SAK doet'].map(h => <th key={h} style={{ padding: '6px', borderBottom: '1px solid #232a31', fontWeight: 500 }}>{h}</th>)}
                </tr>
              </thead>
              <tbody>
                {lijst.rijen.map((r, i) => {
                  const nieuwtje = <span style={{ marginLeft: 6, fontSize: 11, color: '#35d0c4' }}>nieuw</span>;
                  return (
                    <tr key={i} data-regel={r.naam} style={{ borderBottom: '1px solid #1a2026', opacity: r.status === 'fout' ? 0.75 : 1 }}>
                      <td style={{ padding: '6px', color: '#8a949e' }}>{r.regel}</td>
                      <td style={{ padding: '6px', fontWeight: 600 }}>{r.naam || '—'}</td>
                      <td style={{ padding: '6px' }}>{r.rol ?? <span style={{ color: '#8a949e' }}>—</span>}</td>
                      <td style={{ padding: '6px' }}>{r.groep ?? '—'}{r.nieuweGroep && nieuwtje}</td>
                      <td style={{ padding: '6px' }}>{r.positie ?? '—'}{r.nieuwePositie && nieuwtje}</td>
                      <td style={{ padding: '6px', fontFamily: "'JetBrains Mono',monospace" }}>{r.roepnaam ?? '—'}</td>
                      <td style={{ padding: '6px' }}>
                        <span style={{ color: LIJSTKLEUR[r.status], fontWeight: 600 }}>{r.status === 'fout' ? 'Niet mogelijk' : r.status === 'nieuw' ? 'Nieuw' : 'Bijwerken'}</span>
                        {r.meldingen.map((m, j) => (
                          // De eerste melding van een fout is de reden (rood); de rest moet een mens nog bekijken (goud).
                          <div key={j} style={{ fontSize: 12, color: r.status === 'fout' && j === 0 ? '#ff5f57' : r.status === 'bijwerken' && j === 0 ? '#8a949e' : '#f2b33d' }}>{m}</div>
                        ))}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
            <button disabled={bezig || goed.length === 0} onClick={zet} style={knop(true)}>
              {goed.length === 0 ? 'Niets om klaar te zetten' : `${goed.length} ${goed.length === 1 ? 'persoon' : 'mensen'} klaarzetten`}
            </button>
            <button disabled={bezig} onClick={() => setLijst(null)} style={knop()}>Annuleren</button>
            {tel('fout') > 0 && <span style={{ fontSize: 12, color: '#8a949e' }}>Regels die niet mogelijk zijn, slaat SAK over. Pas ze aan in het bestand en lees het opnieuw in.</span>}
          </div>
        </div>
      )}
    </section>
  );
}

function ServiceBeheer({ d, inchecklink }: { d: B; inchecklink: string }) {
  return (
    <main style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 12, maxWidth: 640, width: '100%', margin: '0 auto', boxSizing: 'border-box' }}>
      <Link to={`/sak/materiaal?project=${d.project.id}`} data-snel="spullen"
        style={{ ...knop(), display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, minHeight: 48, textDecoration: 'none', fontSize: 15 }}>
        {ms('settings_input_antenna', 20)}Spullen uitgeven en innemen
      </Link>
      {d.toegang && (
        <section style={paneel} aria-label="Inchecken">
          <div style={kop}>Nieuw personeel: laat deze QR scannen</div>
          {d.toegang.open ? (
            <>
              <img src={beheer.qrAdres(d.project.id, d.toegang.code)} alt={`QR-code voor ${inchecklink}`}
                style={{ width: 200, height: 200, background: '#fff', alignSelf: 'center' }} />
              <div style={{ textAlign: 'center', font: "700 22px 'JetBrains Mono',monospace", letterSpacing: '.12em', color: '#e6e9ec' }}>{d.toegang.code}</div>
            </>
          ) : <div style={{ fontSize: 13, color: '#8a949e' }}>Aanmelden staat dicht. De centralist kan het openzetten.</div>}
        </section>
      )}
      <Shifts pid={d.project.id} personeel={d.personeel.filter(x => x.stand === 'Actief').map(x => ({ id: x.id, naam: x.naam }))} service />
    </main>
  );
}

/** Groepscode voor WhatsApp (Boaz 17-12-2026): een team meldt zich zelf aan met
 *  "0101" aan het SAK-nummer, en komt dan in deze groep, met deze werkplek. */
function GroepCode({ groep, werkplekken, bezig, opslaan }: {
  groep: Groep; werkplekken: B['werkplekken']; bezig: boolean;
  opslaan: (code: string | null, werkplek: string | null) => Promise<boolean>;
}) {
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState(groep.whatsappCode ?? '');
  const [werkplek, setWerkplek] = useState(groep.werkplek ?? 'overig');
  const geldig = /^[0-9A-Za-z]{4,12}$/.test(code.trim());
  if (!open) return (
    <button aria-label={`WhatsApp-code voor ${groep.naam}`} disabled={bezig}
      onClick={() => { setCode(groep.whatsappCode ?? ''); setWerkplek(groep.werkplek ?? 'overig'); setOpen(true); }}
      style={{ ...knop(), fontSize: 12, padding: '3px 8px', display: 'flex', alignItems: 'center', gap: 4 }}>
      {ms('chat', 14)} {groep.whatsappCode ? 'Code' : 'Code instellen'}
    </button>
  );
  return (
    <form aria-label={`WhatsApp-code ${groep.naam}`} onSubmit={async e => { e.preventDefault(); if (await opslaan(code.trim(), werkplek)) setOpen(false); }}
      style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 4, flexBasis: '100%', order: 3, padding: '2px 0 4px' }}>
      <input aria-label="Groepscode" placeholder="0101" value={code} maxLength={12} inputMode="text" autoFocus
        onChange={e => setCode(e.target.value.replace(/[^0-9A-Za-z]/g, '').toUpperCase())}
        style={{ ...invoer, width: 90, fontFamily: 'monospace', letterSpacing: 1 }} />
      <select aria-label="Werkplek van de groep" value={werkplek} onChange={e => setWerkplek(e.target.value)} style={invoer}>
        {werkplekken.map(w => <option key={w.id} value={w.id}>{w.naam}</option>)}
        <option value="organisatie">Organisatie</option>
        <option value="overig">Overig</option>
      </select>
      <button type="submit" disabled={bezig || !geldig} style={knop(true)}>Opslaan</button>
      {groep.whatsappCode && <button type="button" disabled={bezig} onClick={async () => { if (await opslaan(null, werkplek)) setOpen(false); }}
        style={knop()}>Code weghalen</button>}
      <button type="button" onClick={() => setOpen(false)} style={knop()}>Annuleren</button>
    </form>
  );
}
