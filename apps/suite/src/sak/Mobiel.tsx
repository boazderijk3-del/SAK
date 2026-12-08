// SAK Mobiel voor beveiligers, EHBO en teamleider: specs/SAK Mobiel.md (bindend)
// en 08-personeel-en-communicatie.md.
//
// Wat hier (nog) NIET staat: dienst starten met pincode, vergrendelen, de
// offline wachtrij, melden, kaart, berichten, registers, terugkoppeling. De
// tabbalk ontbreekt daarom ook: één tab is geen keuze. Een knop die niets doet
// is erger dan een knop die er niet is.
import { useCallback, useEffect, useMemo, useState, type CSSProperties } from 'react';
import { useSessie } from '../sessie/sessie';
import { ApiFout, mmss, tijd, useStroom, type OpdrachtStatus } from './api';
import { mobiel, type Ik, type MijnStand, type MobielOpdracht } from './mobiel-api';
import { TSC } from './Uitzetten';

const ms = (n: string, s: number, st: CSSProperties = {}) =>
  <span aria-hidden="true" style={{ fontFamily: "'Material Symbols Sharp'", fontSize: s, lineHeight: 1, fontFeatureSettings: "'liga'", ...st }}>{n}</span>;
const kop: CSSProperties = { font: "700 13px 'Barlow Condensed',sans-serif", letterSpacing: '.14em', textTransform: 'uppercase', color: '#8a949e' };
const STAPPEN: OpdrachtStatus[] = ['Onderweg', 'Ter plaatse', 'Afgerond'];
const TEAMKLEUR = (s: string) => s === 'Vrij' ? '#4fd18b' : s === 'Niet bevestigd' ? '#ff5f57' : (TSC[s as OpdrachtStatus] ?? '#8a949e');

export function Mobiel() {
  const { gebruiker } = useSessie();
  const [ik, setIk] = useState<Ik | null>(null);
  const [stand, setStand] = useState<MijnStand | null>(null);
  const [fout, setFout] = useState<string | null>(null);
  const [bezig, setBezig] = useState(false);
  const [nu, setNu] = useState(Date.now());

  const laad = useCallback(() => {
    mobiel.stand().then(s => { setStand(s); setFout(null); }).catch((e: ApiFout) => setFout(e.message));
  }, []);
  const verbonden = useStroom(laad, '/api/mobiel/stroom', 'opdracht');
  useEffect(() => { mobiel.ik().then(setIk).catch((e: ApiFout) => setFout(e.message)); }, []);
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
  const lopend = (stand?.opdrachten ?? []).filter(o => o.status !== 'Uitgezet');
  const stuk = fout !== null || (stand !== null && !verbonden);

  return (
    <div style={{ height: '100vh', display: 'flex', justifyContent: 'center', background: '#050607', color: '#e6e9ec', fontFamily: 'Barlow, sans-serif' }}>
      <div style={{ position: 'relative', width: '100%', maxWidth: 440, height: '100%', display: 'flex', flexDirection: 'column', background: '#0a0c0e', borderLeft: '1px solid #161b20', borderRight: '1px solid #161b20' }}>
        <header style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 14px', borderBottom: '1px solid #232a31', background: '#0d1013', flex: 'none' }}>
          <span style={{ font: "700 18px 'JetBrains Mono',monospace", color: '#f2b33d' }}>SAK</span>
          <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
            <span style={{ fontSize: 15, fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {ik?.naam ?? gebruiker?.naam}{plek ? ` · ${plek.rol}` : ''}
            </span>
            <span style={{ fontSize: 12, color: '#8a949e', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{plek?.project ?? ' '}</span>
          </div>
          {plek?.post && <span style={{ font: "600 11px 'JetBrains Mono',monospace", color: '#8a949e' }}>{plek.post}</span>}
          <span title={verbonden ? 'Verbonden met de meldkamer' : 'Geen verbinding met de meldkamer'}
            style={{ display: 'flex', alignItems: 'center', gap: 5, font: "600 11px 'JetBrains Mono',monospace", color: verbonden ? '#4fd18b' : '#f2b33d' }}>
            <span style={{ width: 8, height: 8, borderRadius: '50%', background: verbonden ? '#4fd18b' : '#f2b33d' }} />
            {verbonden ? 'ONLINE' : 'OFFLINE'}
          </span>
        </header>

        {stuk && (
          // Geen wachtrij in deze versie: zeg dan ook niet dat er een is.
          <div role="alert" style={{ display: 'flex', alignItems: 'flex-start', gap: 10, padding: '10px 14px', background: 'rgba(242,179,61,.1)', borderBottom: '1px solid #f2b33d', fontSize: 14, lineHeight: 1.4, flex: 'none' }}>
            {ms('cloud_off', 22, { color: '#f2b33d' })}
            <span>Geen verbinding. {fout ?? 'Nieuwe opdrachten komen nu niet binnen.'} Wat je ziet kan verouderd zijn; gebruik de portofoon.</span>
          </div>
        )}

        <main style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: 14, display: 'flex', flexDirection: 'column', gap: 14 }}>
          {stand?.team && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={kop}>Mijn team</div>
              {stand.nietBevestigd.map(e => (
                <div key={e.id} style={{ border: '2px solid #ff5f57', background: 'rgba(255,95,87,.08)', padding: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    {ms('notification_important', 20, { color: '#ff5f57' })}
                    <span style={{ font: "700 14px 'Barlow Condensed',sans-serif", letterSpacing: '.1em', textTransform: 'uppercase', color: '#ff5f57' }}>Niet bevestigd</span>
                    <span style={{ flex: 1 }} />
                    <span style={{ font: "700 14px 'JetBrains Mono',monospace", color: '#ff5f57' }}>{mmss(verstreken(e))}</span>
                  </div>
                  <div style={{ fontSize: 17, fontWeight: 700, lineHeight: 1.25 }}>{e.titel}</div>
                  <div style={{ fontSize: 13, color: '#c3cad1' }}>→ {e.toegewezen.map(t => t.naam).join(', ')} · {e.melding.nummer}</div>
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
                    <button disabled={bezig} onClick={() => doe(() => mobiel.bevestigd(e.id))}
                      style={{ minHeight: 52, border: '2px solid #f2b33d', background: 'transparent', color: '#f2b33d', cursor: 'pointer', font: "700 13px 'Barlow Condensed',sans-serif", letterSpacing: '.06em', textTransform: 'uppercase' }}>
                      Bevestigd via portofoon
                    </button>
                    <button disabled={bezig} onClick={() => doe(() => mobiel.overnemen(e.id))}
                      style={{ minHeight: 52, border: 0, background: '#f2b33d', color: '#0a0c0e', cursor: 'pointer', font: "700 13px 'Barlow Condensed',sans-serif", letterSpacing: '.06em', textTransform: 'uppercase' }}>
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
                    <span style={{ font: "700 12px 'Barlow Condensed',sans-serif", letterSpacing: '.1em', textTransform: 'uppercase', color: TEAMKLEUR(r.status), textAlign: 'right' }}>{r.status}</span>
                  </div>
                ))}
                {stand.team.length <= 1 && <div style={{ padding: '12px 0', fontSize: 14, color: '#8a949e' }}>Er staat nog niemand anders in je team.</div>}
              </div>
            </div>
          )}

          <div style={kop}>Mijn acties</div>
          {stand === null && !fout && <div style={{ fontSize: 15, color: '#8a949e' }}>Opdrachten laden…</div>}
          {stand !== null && lopend.length === 0 && (
            <div style={{ padding: 18, border: '1px dashed #2c343c', color: '#8a949e', fontSize: 15, textAlign: 'center' }}>Geen acties voor jou. Blijf op je post.</div>
          )}
          {lopend.map(t => {
            const col = TSC[t.status];
            return (
              <div key={t.id} style={{ border: `2px solid ${col}`, background: '#12161a', padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span style={{ font: "600 12px 'JetBrains Mono',monospace", color: '#8a949e' }}>{t.melding.nummer}</span>
                  <span style={{ flex: 1 }} />
                  <span style={{ font: "700 12px 'Barlow Condensed',sans-serif", letterSpacing: '.1em', textTransform: 'uppercase', color: col }}>{t.status}</span>
                </div>
                <div style={{ fontSize: 20, fontWeight: 700, lineHeight: 1.2 }}>{t.titel}</div>
                <div style={{ fontSize: 14, color: '#c3cad1' }}>{t.melding.type}{t.melding.locatie ? ' · ' + t.melding.locatie : ''}</div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,minmax(0,1fr))', gap: 6 }}>
                  {STAPPEN.map(s => {
                    const on = t.status === s, gedaan = STAPPEN.indexOf(s) <= STAPPEN.indexOf(t.status as OpdrachtStatus);
                    return (
                      <button key={s} disabled={bezig || gedaan} aria-pressed={on} onClick={() => doe(() => mobiel.status(t.id, s))}
                        style={{ minHeight: 52, border: `2px solid ${on ? TSC[s] : '#2c343c'}`, background: on ? TSC[s] : 'transparent', color: on ? '#0a0c0e' : (gedaan ? '#5b646d' : '#e6e9ec'), cursor: gedaan ? 'default' : 'pointer', font: "700 14px 'Barlow Condensed',sans-serif", letterSpacing: '.06em', textTransform: 'uppercase' }}>
                        {s}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </main>

        {ack && (
          // Neemt het hele scherm over en is niet weg te klikken zonder Ontvangen (08-…).
          <div role="alertdialog" aria-label="Nieuwe opdracht" style={{ position: 'absolute', inset: 0, zIndex: 8, background: '#0a0c0e', display: 'flex', flexDirection: 'column' }}>
            {(() => {
              const el = verstreken(ack), laat = el > ack.termijnS * 1000 || ack.doorgezetOp !== null;
              return (
                <>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '14px 16px', background: laat ? '#ff5f57' : '#f2d64b', color: '#0a0c0e', flex: 'none' }}>
                    {ms('campaign', 26)}
                    <span style={{ flex: 1, font: "700 20px 'Barlow Condensed',sans-serif", letterSpacing: '.1em', textTransform: 'uppercase' }}>Nieuwe opdracht</span>
                    <span style={{ font: "700 18px 'JetBrains Mono',monospace" }}>{laat ? '+' + mmss(el - ack.termijnS * 1000) : mmss(ack.termijnS * 1000 - el)}</span>
                  </div>
                  <div style={{ flex: 1, minHeight: 0, overflowY: 'auto', padding: '18px 16px', display: 'flex', flexDirection: 'column', gap: 12 }}>
                    <div style={{ font: "600 12px 'JetBrains Mono',monospace", color: '#8a949e' }}>{ack.melding.nummer} · van {ack.uitgezetDoor} · {tijd(ack.uitgezetOp)}</div>
                    <div style={{ fontSize: 26, fontWeight: 700, lineHeight: 1.15, textWrap: 'pretty' } as CSSProperties}>{ack.titel}</div>
                    <div style={{ fontSize: 16, color: '#c3cad1', lineHeight: 1.4 }}>{ack.melding.tekst}</div>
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
                    <button disabled={bezig} onClick={() => doe(() => mobiel.status(ack.id, 'Ontvangen'))}
                      style={{ width: '100%', minHeight: 72, border: 0, background: '#f2b33d', color: '#0a0c0e', cursor: 'pointer', font: "700 24px 'Barlow Condensed',sans-serif", letterSpacing: '.12em', textTransform: 'uppercase' }}>
                      Ontvangen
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
