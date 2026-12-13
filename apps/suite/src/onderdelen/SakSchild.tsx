import schild from '../beeld/sak-schild.svg';

// Het SAK-schild (logo van Boaz, 13-12-2026), naast het woordmerk "SAK".
// Puur decoratie: de tekst ernaast draagt de naam, dus geen alt en aria-hidden
// (anders leest een schermlezer "SAK SAK").
export function SakSchild({ h = 22 }: { h?: number }) {
  return (
    <img src={schild} alt="" aria-hidden="true" width={Math.round(h * 0.857)} height={h}
      style={{ display: 'block', alignSelf: 'center', flex: 'none' }} />
  );
}
