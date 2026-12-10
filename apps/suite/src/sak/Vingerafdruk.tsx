// Audit 13: onder elk rapport de sha256 van de inhoud en de softwareversie.
// Dezelfde hash staat in het auditlog, zodat een uitdraai later is na te gaan.
export type VA = { soort: string; sha256: string; versie: string; gemaakt: string };

export function Vingerafdruk({ v }: { v?: VA | null }) {
  if (!v) return <footer data-vingerafdruk="" style={stijl}>Geen vingerafdruk ontvangen: deze uitdraai is niet na te gaan.</footer>;
  return (
    <footer data-vingerafdruk={v.sha256} style={stijl}>
      <span>{v.soort} · SAK versie {v.versie} · opgevraagd {new Date(v.gemaakt).toLocaleString('nl-NL', { timeZone: 'Europe/Amsterdam' })}</span>
      <span style={{ wordBreak: 'break-all' }}>sha256 {v.sha256}</span>
    </footer>
  );
}

const stijl = { marginTop: 28, paddingTop: 10, borderTop: '1px solid #c9ced3', display: 'flex', flexDirection: 'column' as const, gap: 2,
  fontFamily: "'JetBrains Mono',monospace", fontSize: 10.5, color: '#5b646d' };
