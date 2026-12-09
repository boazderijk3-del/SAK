import { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import { TEGELS } from '../../../sak-public/src/kaart';
import { API } from '../instellingen';
import { MeldKnop } from '../Site';

type Niveaus = { rauw: number; verifieerbaar: number; bevestigd: number };
type Soort = { sub: string; titel: string; aantal: number };
type Cel = { id: string; zuid: number; west: number; noord: number; oost: number; aantal: number; niveaus: Niveaus; top: Soort[] };
type Haven = { naam: string; adres: string; lat: number; lng: number; portier: boolean; ehbo: boolean; openTot: string | null };
type Havens = { s: 'laden' } | { s: 'stuk' } | { s: 'ok'; lijst: Haven[] };
type Gegevens = {
  totaal: number; opStraat: number; blokken: number; perSoort: Soort[]; perNiveau: Niveaus;
  cellen: Cel[]; soorten: { sub: string; titel: string }[]; ververst: string;
};

const PERIODES: [number, string][] = [[30, 'Laatste 30 dagen'], [90, 'Laatste 3 maanden'], [365, 'Laatste 12 maanden']];
const NIVEAUS: [number, string][] = [[1, 'Alle meldingen'], [2, 'Verifieerbaar en bevestigd'], [3, 'Alleen bevestigd']];
// Kleur op aantal, uit 10-meldkaart.md; 1–2 erbij sinds er geen drempel meer is (beslissingen.md #15).
const SCHAAL: [number, string][] = [[20, '#a63d8f'], [12, '#6a54aa'], [7, '#2c5aa0'], [5, '#3d8fc4'], [3, '#7fd3d6'], [1, '#c4eaec']];
const kleur = (n: number) => (SCHAAL.find(([min]) => n >= min) ?? SCHAAL[SCHAAL.length - 1])[1];
// Leiden: de eerste partner. Komen er meldingen elders, dan past de kaart zich aan.
const START: [number, number] = [52.1601, 4.4970];

function useKaart(dagen: number, niveau: number, soort: string | null) {
  const [stand, zetStand] = useState<{ s: 'laden' } | { s: 'stuk' } | { s: 'ok'; d: Gegevens }>({ s: 'laden' });
  useEffect(() => {
    let weg = false;
    zetStand({ s: 'laden' });
    const q = new URLSearchParams({ dagen: String(dagen), niveau: String(niveau) });
    if (soort) q.set('soort', soort);
    fetch(`${API}/api/kaart?${q}`)
      .then(r => { if (!r.ok) throw new Error(String(r.status)); return r.json(); })
      .then((d: Gegevens) => { if (!weg) zetStand({ s: 'ok', d }); })
      .catch(() => { if (!weg) zetStand({ s: 'stuk' }); });
    return () => { weg = true; };
  }, [dagen, niveau, soort]);
  return stand;
}

/** Veilige havens die NU open zijn (de server laat gesloten havens weg). */
function useHavens(): Havens {
  const [h, zetH] = useState<Havens>({ s: 'laden' });
  useEffect(() => {
    let weg = false;
    fetch(`${API}/api/kaart/havens`)
      .then(r => { if (!r.ok) throw new Error(String(r.status)); return r.json(); })
      .then((d: { havens: Haven[] }) => { if (!weg) zetH({ s: 'ok', lijst: d.havens }); })
      .catch(() => { if (!weg) zetH({ s: 'stuk' }); });
    return () => { weg = true; };
  }, []);
  return h;
}

const schild = L.divIcon({ className: 'haven-pin', html: '<span class="haven-icoon"></span>', iconSize: [26, 30], iconAnchor: [13, 28] });
const esc = (x: string) => x.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));

function Kaartvlak({ cellen, hoog, naar, havens }: { cellen: Cel[]; hoog: number; naar: Cel | null; havens: Haven[] }) {
  const doos = useRef<HTMLDivElement>(null);
  const kaart = useRef<L.Map | null>(null);
  const laag = useRef<L.LayerGroup | null>(null);
  const havenLaag = useRef<L.LayerGroup | null>(null);

  useEffect(() => {
    if (!doos.current || kaart.current) return;
    const m = L.map(doos.current, { scrollWheelZoom: false }).setView(START, 14);
    L.tileLayer(TEGELS.url, { maxZoom: TEGELS.maxZoom, attribution: TEGELS.bron }).addTo(m);
    m.attributionControl.setPrefix(false);
    laag.current = L.layerGroup().addTo(m);
    havenLaag.current = L.layerGroup().addTo(m);
    kaart.current = m;
    return () => { m.remove(); kaart.current = null; };
  }, []);

  useEffect(() => {
    const m = kaart.current, g = laag.current;
    if (!m || !g) return;
    g.clearLayers();
    for (const c of cellen) {
      const r = L.rectangle([[c.zuid, c.west], [c.noord, c.oost]], {
        color: '#fff', weight: 1, fillColor: kleur(c.aantal), fillOpacity: 0.72,
      }).addTo(g);
      r.bindPopup(
        `<strong>${c.aantal} meldingen</strong><br>` +
        c.top.map(s => `${s.titel}: ${s.aantal}`).join('<br>') +
        `<div class="niveau-regel">${c.niveaus.bevestigd} bevestigd · ${c.niveaus.verifieerbaar} verifieerbaar · ${c.niveaus.rauw} nog niet gecheckt</div>`);
      L.marker([(c.zuid + c.noord) / 2, (c.west + c.oost) / 2], {
        interactive: false,
        icon: L.divIcon({ className: 'cel-getal', html: String(c.aantal), iconSize: [30, 16] }),
      }).addTo(g);
    }
    if (cellen.length && !naar) {
      const b = L.latLngBounds(cellen.map(c => [[c.zuid, c.west], [c.noord, c.oost]] as L.LatLngBoundsLiteral).flat());
      if (!m.getBounds().contains(b)) m.fitBounds(b, { maxZoom: 16, padding: [20, 20] });
    }
  }, [cellen, naar]);

  useEffect(() => {
    const g = havenLaag.current;
    if (!g) return;
    g.clearLayers();
    for (const h of havens) {
      L.marker([h.lat, h.lng], { icon: schild, title: `Veilige haven: ${h.naam}`, zIndexOffset: 1000 }).addTo(g)
        .bindPopup(`<strong>Veilige haven: ${esc(h.naam)}</strong><br>${esc(h.adres)}<br>${h.openTot ? `Nu open tot ${esc(h.openTot)}` : "Dag en nacht open"}` +
          `<div class="niveau-regel">${h.ehbo ? 'Portier en meestal iemand met EHBO' : 'Portier aanwezig'}</div>`);
    }
  }, [havens]);

  useEffect(() => {
    if (naar && kaart.current) kaart.current.setView([(naar.zuid + naar.noord) / 2, (naar.west + naar.oost) / 2], 17);
  }, [naar]);

  return <div className="kaartvlak" style={{ height: hoog }}><div ref={doos} className="kaart-doos" /></div>;
}

/** De kaart zelf, ook voor op de voorpagina. Drie standen: gevuld, leeg en stuk. */
export function KaartBlok({ compact }: { compact?: boolean }) {
  const stand = useKaart(90, 1, null);
  const havens = useHavens();
  return <KaartInhoud stand={stand} compact={compact} naar={null} havens={havens} />;
}

function KaartInhoud({ stand, compact, naar, havens }: {
  stand: ReturnType<typeof useKaart>; compact?: boolean; naar: Cel | null; havens: Havens;
}) {
  const hoog = compact ? 380 : 520;
  if (stand.s === 'stuk') {
    return (
      <div className="melding-stuk" role="alert" style={{ minHeight: compact ? 120 : 200 }}>
        <strong>De meldkaart kan nu niet worden geladen.</strong>
        Dat zegt niets over wat er gebeurt: probeer het over een paar minuten opnieuw. Melden werkt wel gewoon.
      </div>
    );
  }
  const cellen = stand.s === 'ok' ? stand.d.cellen : [];
  return (
    <div className="kaart-wrap" aria-busy={stand.s === 'laden'}>
      <Kaartvlak cellen={cellen} hoog={hoog} naar={naar} havens={havens.s === 'ok' ? havens.lijst : []} />
      {stand.s === 'ok' && cellen.length === 0 && (
        <div className="kaart-leeg">
          Geen meldingen op straat in deze periode en met dit filter.
          {stand.d.totaal > 0 && ` Er kwamen wel ${stand.d.totaal} meldingen binnen zonder plek op straat.`}
          {' '}Meldingen van het afgelopen etmaal staan er nog niet op.
        </div>
      )}
      <div className="haven-regel">
        <span className="haven-icoon" aria-hidden="true" />
        {havens.s === 'laden' ? 'Veilige havens ophalen…'
          : havens.s === 'stuk' ? 'De veilige havens kunnen nu niet worden geladen. Zoek bij gevaar een drukke plek of bel 112.'
          : havens.lijst.length === 0 ? 'Er is op dit moment geen veilige haven open.'
          : `${havens.lijst.length} ${havens.lijst.length === 1 ? 'veilige haven is' : 'veilige havens zijn'} nu open. Daar staat altijd een portier.`}
      </div>
    </div>
  );
}

export function Kaart() {
  const [dagen, zetDagen] = useState(90);
  const [niveau, zetNiveau] = useState(1);
  const [soort, zetSoort] = useState<string | null>(null);
  const [naar, zetNaar] = useState<Cel | null>(null);
  const stand = useKaart(dagen, niveau, soort);
  const havens = useHavens();
  const d = stand.s === 'ok' ? stand.d : null;
  const getal = (n: number | undefined) => (stand.s === 'ok' ? n : stand.s === 'stuk' ? '–' : '…');
  const max = d?.cellen.reduce((a, c) => Math.max(a, c.aantal), 0) ?? 0;
  const maxSoort = d?.perSoort.reduce((a, s) => Math.max(a, s.aantal), 0) ?? 0;

  return (
    <>
      <section className="held held-klein">
        <div className="breed held-binnen">
          <h1>Waar gaat het mis?</h1>
          <p className="held-onder">
            Elk vlak op deze kaart begon met iemand die de moeite nam om te melden. Samen laten ze zien
            waar overlast zich herhaalt, zodat jij die plek kunt mijden en wij er iets aan kunnen doen.
            Je ziet nooit wie er meldde of waar precies.
          </p>
        </div>
      </section>

      <section className="breed blok">
        <div className="tellers">
          <div><b>{getal(d?.totaal)}</b>meldingen in deze periode</div>
          <div><b>{getal(d?.opStraat)}</b>daarvan op straat</div>
          <div><b>{getal(d?.blokken)}</b>blokken met meldingen</div>
        </div>

        <div className="filters">
          <div className="filter-rij" role="group" aria-label="Periode">
            {PERIODES.map(([v, t]) => (
              <button key={v} className={dagen === v ? 'chip aan' : 'chip'} aria-pressed={dagen === v} onClick={() => zetDagen(v)}>{t}</button>
            ))}
          </div>
          <div className="filter-rij" role="group" aria-label="Niveau">
            {NIVEAUS.map(([v, t]) => (
              <button key={v} className={niveau === v ? 'chip aan' : 'chip'} aria-pressed={niveau === v} onClick={() => zetNiveau(v)}>{t}</button>
            ))}
          </div>
          <div className="filter-rij" role="group" aria-label="Soort">
            <button className={!soort ? 'chip aan' : 'chip'} aria-pressed={!soort} onClick={() => zetSoort(null)}>Alles</button>
            {(d?.soorten ?? []).map(s => (
              <button key={s.sub} className={soort === s.sub ? 'chip aan' : 'chip'} aria-pressed={soort === s.sub}
                onClick={() => zetSoort(soort === s.sub ? null : s.sub)}>{s.titel}</button>
            ))}
          </div>
        </div>

        <KaartInhoud stand={stand} naar={naar} havens={havens} />

        <div className="legenda">
          <span className="schaal" aria-hidden="true">{[...SCHAAL].reverse().map(([, k]) => <i key={k} style={{ background: k }} />)}</span>
          <span>1 tot {Math.max(max, 1)} meldingen per blok. Alleen blokken, nooit de plek van één melding.</span>
        </div>
      </section>

      <section className="zacht">
        <div className="breed blok drie">
          <div>
            <h2>Meeste meldingen</h2>
            {d && d.cellen.length > 0 ? (
              <ol className="top-lijst">
                {d.cellen.slice(0, 6).map((c, i) => (
                  <li key={c.id}>
                    <button onClick={() => { zetNaar(c); window.scrollTo({ top: 0, behavior: 'smooth' }); }}>
                      <b>{c.aantal}</b>
                      <span>Blok {i + 1}<small>Meest gemeld: {c.top[0]?.titel ?? '–'}</small></span>
                    </button>
                  </li>
                ))}
              </ol>
            ) : <p className="stil">{stand.s === 'stuk' ? 'Niet te laden.' : 'Nog geen meldingen op straat in deze periode.'}</p>}
          </div>
          <div>
            <h2>Wat wordt er gemeld</h2>
            {d && d.perSoort.length > 0 ? (
              <ul className="balken">
                {d.perSoort.map(s => (
                  <li key={s.sub}>
                    <span>{s.titel}<b>{s.aantal}</b></span>
                    <i><i style={{ width: `${(s.aantal / maxSoort) * 100}%` }} /></i>
                  </li>
                ))}
              </ul>
            ) : <p className="stil">{stand.s === 'stuk' ? 'Niet te laden.' : 'Nog niets gemeld in deze periode.'}</p>}
            {d && (
              <p className="niveaus">
                <span className="niv niv-3">{d.perNiveau.bevestigd} bevestigd</span>
                <span className="niv niv-2">{d.perNiveau.verifieerbaar} verifieerbaar</span>
                <span className="niv niv-1">{d.perNiveau.rauw} nog niet gecheckt</span>
              </p>
            )}
          </div>
          <div>
            <h2>Zo houden we het anoniem</h2>
            <ul className="anoniem">
              <li>We tellen per blok van ongeveer 150 bij 150 meter, nooit een precieze plek.</li>
              <li>Een melding verschijnt binnen vijf minuten, maar alleen als deel van een blok van ongeveer 150 meter. Nooit een punt, een tijd of een naam.</li>
              <li>Geen namen, geen tijden, geen omschrijvingen. De kaart ververst hooguit elke 5 minuten.</li>
            </ul>
            <h2>Drie niveaus</h2>
            <ul className="anoniem">
              <li><b>Nog niet gecheckt:</b> binnengekomen zoals gemeld.</li>
              <li><b>Verifieerbaar:</b> de melder liet gegevens achter, dus we kunnen het nagaan.</li>
              <li><b>Bevestigd:</b> wij of een partner hebben het gecheckt, en het klopt.</li>
            </ul>
            <MeldKnop />
          </div>
        </div>
      </section>
    </>
  );
}
