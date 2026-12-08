import { useEffect, useRef } from 'react';
import L from 'leaflet';
import { TEGELS } from './kaart';

export type Geo = { lat: number; lng: number };

/** Tik op de kaart zet de pin (spec: ruit 22 × 22, primaire kleur, witte rand 3,
 *  schaduw 2px 2px 0 #14161c). `geo` van buitenaf (Ik ben er nu) verplaatst hem. */
export function PinKiezer({ midden, geo, kleur, onKies }: {
  midden: Geo; geo: Geo | null; kleur: string; onKies: (g: Geo) => void;
}) {
  const doos = useRef<HTMLDivElement>(null);
  const kaart = useRef<L.Map | null>(null);
  const pin = useRef<L.Marker | null>(null);
  const kies = useRef(onKies);
  kies.current = onKies;

  const icoon = L.divIcon({
    className: '',
    html: `<div style="width:22px;height:22px;background:${kleur};border:3px solid #fff;box-shadow:2px 2px 0 #14161c;transform:rotate(45deg)"></div>`,
    iconSize: [22, 22], iconAnchor: [11, 11],
  });

  useEffect(() => {
    if (!doos.current || kaart.current) return;
    const m = L.map(doos.current, { zoomControl: true, attributionControl: true }).setView([midden.lat, midden.lng], 16);
    L.tileLayer(TEGELS.url, { maxZoom: TEGELS.maxZoom, attribution: TEGELS.bron }).addTo(m);
    m.attributionControl.setPrefix(false);
    m.on('click', e => kies.current({ lat: e.latlng.lat, lng: e.latlng.lng }));
    kaart.current = m;
    return () => { m.remove(); kaart.current = null; pin.current = null; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const m = kaart.current;
    if (!m) return;
    if (!geo) { pin.current?.remove(); pin.current = null; return; }
    if (pin.current) pin.current.setLatLng([geo.lat, geo.lng]);
    else pin.current = L.marker([geo.lat, geo.lng], { icon: icoon }).addTo(m);
    if (!m.getBounds().contains([geo.lat, geo.lng])) m.setView([geo.lat, geo.lng]);
  }, [geo]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div style={{ width: '100%', height: 280, border: '2px solid var(--rand)', position: 'relative', background: '#e9eef4' }}>
      <style>{'.leaflet-tile-pane{filter:saturate(.25) brightness(1.04)}'}</style>
      <div ref={doos} style={{ position: 'absolute', inset: 0 }} />
    </div>
  );
}
