// Waar de site zijn gegevens haalt. In ontwikkeling via de vite-proxy (leeg);
// op de losse statische site het adres van SAK (VITE_API bij het bouwen).
export const API = import.meta.env.VITE_API ?? '';
// De meldpagina. Er is nog geen algemene meldpagina voor "overal": tot die er
// is, gaat Melden naar de pagina van de eerste partner.
export const MELDEN = import.meta.env.VITE_MELDEN ?? `${API}/minerva/sine-regno`;
