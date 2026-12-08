// Kaarttegels achter één plek (beslissingen.md #9 staat OPEN).
// Nu: PDOK BRT-achtergrondkaart (grijs) van het Kadaster. Gratis, zonder
// account, Nederland. Publieke OSM-tegels vallen af: die weigeren verzoeken
// vanaf eigen sites (02-repo-en-infra.md). Wisselen = alleen dit bestand.
export const TEGELS = {
  url: 'https://service.pdok.nl/brt/achtergrondkaart/wmts/v2_0/grijs/EPSG:3857/{z}/{x}/{y}.png',
  maxZoom: 19,
  bron: 'Kaartgegevens © <a href="https://www.kadaster.nl">Kadaster</a>',
};
