// De laatste dienstcode waarmee iemand op DIT toestel incheckte. Een tijdelijke
// medewerker die terugkomt (sessie verlopen, tweede avond) hoeft dan alleen naam
// en pincode in te vullen (Boaz, 15-12-2026). De code is geen geheim voor wie
// hem al gebruikte; hij staat ook in de QR bij de ingang.
const SLEUTEL = 'sak.dienstcode';

export function onthoudDienstcode(code: string) {
  try { localStorage.setItem(SLEUTEL, code.toUpperCase()); } catch { /* privémodus: dan niet onthouden */ }
}

export function vergeetDienstcode() {
  try { localStorage.removeItem(SLEUTEL); } catch { /* idem */ }
}

export function onthoudenDienstcode(): string | null {
  try { return localStorage.getItem(SLEUTEL); } catch { return null; }
}
