// De artikelen onder "Praktijk & Artikelen". Elk heeft een eigen adres
// (/artikelen/<slug>), zodat je er één los kunt delen. Geen verzonnen
// percentages of onderzoeken: alleen hoe het in de praktijk werkt.

export type Artikel = { slug: string; rubriek: string; titel: string; intro: string; alineas: string[] };

export const ARTIKELEN: Artikel[] = [
  {
    slug: 'bodycam-knop-wint-minuten',
    rubriek: 'Meldkamer & Techniek',
    titel: 'Waarom één druk op de bodycam-knop kostbare minuten wint bij escalaties',
    intro: 'Bij een escalatie gaat de eerste minuut op aan uitleggen. Met beeld valt die minuut weg.',
    alineas: [
      'Een beveiliger die midden in een opstootje staat, heeft geen handen vrij voor een uitgebreide portomelding. Wat de meldkamer hoort is kort en onvolledig: "Bar twee, kom maar." De centralist moet doorvragen, en elke vraag kost tijd die er op dat moment niet is.',
      'Met een bodycam op trigger verandert dat. De beveiliger drukt op de opnameknop en het beeld staat direct groot in de meldkamer. De centralist ziet zelf hoeveel mensen erbij betrokken zijn, of er wapens of glas in het spel zijn en of er al iemand op de grond ligt. Daarop beslist hij hoeveel versterking er nodig is en of EHBO of politie meteen mee moet.',
      'Belangrijk is dat de camera niet de hele avond uitzendt. Opnemen begint pas als de drager drukt. Dat is beter voor de privacy van bezoekers, scheelt data en accu, en zorgt dat de meldkamer niet naar twintig rustige beelden zit te kijken. Wat binnenkomt, verdient aandacht.',
      'Het beeld wordt bovendien vastgelegd bij de melding, met tijdstempel en hash. Achteraf is dus niet alleen bekend dat er iets gebeurde, maar ook wat er te zien was en wanneer. Dat helpt bij de evaluatie, bij een aangifte en bij vragen van de opdrachtgever.',
      'De winst zit niet in de techniek zelf, maar in het weglaten van stappen: geen uitvragen, geen misverstanden over de plek, en versterking die weet wat ze aantreft voordat ze er is.',
    ],
  },
  {
    slug: 'rood-oranje-groen-blauw',
    rubriek: 'Horeca & Stadsveiligheid',
    titel: 'Rood, Oranje, Groen, Blauw — geen misverstanden meer bij stadsbrede evenementen',
    intro: 'Bij een evenement dat door de hele binnenstad loopt, belt een portier niet even rustig de meldkamer. Vier kleuren zeggen genoeg.',
    alineas: [
      'Bij koningsdag, een stadsfestival of een drukke uitgaansavond zijn tientallen horecazaken tegelijk open. Elke portier heeft zijn eigen manier van melden. Voor de meldkamer is "kun je even komen" van de ene deur iets heel anders dan van de andere.',
      'Een fysieke noodknop met vier vaste kleuren haalt die interpretatie weg. Rood is Spoed: het dichtstbijzijnde team rent. Oranje is Assistentie: met spoed aanlopen, zonder te rennen. Groen is Hulp: geen haast, binnen ongeveer een kwartier is op tijd. Blauw is EHBO: medische hulp gaat direct en de meldkamer schaalt zo nodig op naar een ambulance.',
      'Omdat de knop vast aan een zaak of deur gekoppeld is, weet de meldkamer zonder vragen waar het is. De portier hoeft niets uit te leggen en kan zijn aandacht houden bij de situatie. Bij rood kan de meldkamer direct de politie inschakelen; die lijn is vooraf afgesproken en ingericht.',
      'Even belangrijk is wat er niet gebeurt. Een groene knop trekt geen team weg bij een rode. Teams lopen niet voor niets hard, en raken dus niet uitgeput halverwege de nacht. De prioriteit staat vast voordat iemand de telefoon pakt.',
      'Voor de horecaondernemer is het eenvoudig: vier knoppen, één afspraak, en na afloop een overzicht van wat er bij de eigen zaak is gemeld en hoe snel er iemand was.',
    ],
  },
  {
    slug: 'scanpersoneel-aan-de-poort',
    rubriek: 'Toegang & Crowd Management',
    titel: 'Waarom apart scanpersoneel aan de poort verleden tijd is',
    intro: 'Bij de ingang staan vaak twee rijen mensen die elk een deel van de controle doen. Dat kan in één keer.',
    alineas: [
      'Op veel evenementen staat de beveiliging bij de ingang voor ID- en tassencontrole, en staat daarnaast apart personeel om tickets te scannen. Twee overdrachtsmomenten, twee keer wachten, en bij een probleem een discussie over wie het oplost.',
      'Als de beveiliger die toch al het ID controleert ook het ticket scant, valt een schakel weg. Het scannen gebeurt op dezelfde telefoon waarop hij zijn taken en meldingen krijgt. Er is geen aparte scanner en geen extra inlog nodig.',
      'Weigert een ticket, dan ziet de beveiliger direct waarom: al gescand, verkeerde dag, geannuleerd. Hij kan de historie openen en ziet bijvoorbeeld dat het ticket om 21:14 bij een andere ingang is gescand en dat de bezoeker daarna met polsbandje naar buiten is gegaan. Dan kan hij ter plekke beslissen en de reden vastleggen, zonder iemand te hoeven roepen.',
      'De meldkamer ziet live hoeveel mensen er binnen zijn en hoe snel de instroom gaat per ingang. Loopt een ingang vol, dan is dat zichtbaar voordat er gedrang ontstaat, en kan er tijdig een extra rij open of een team bijspringen.',
      'Daarbij helpt de ontzeggingenlijst. Wie een lopende ontzegging heeft, valt op bij de scan. En zodra de termijn voorbij is, verdwijnt de naam automatisch van de lijst. Niemand hoeft daaraan te denken, en er blijven geen persoonsgegevens langer staan dan nodig.',
    ],
  },
  {
    slug: 'eindrapport-chain-of-custody',
    rubriek: 'Vergunningen & Bewijs',
    titel: 'Wat een compleet eindrapport met chain of custody waard is bij de gemeente',
    intro: 'Na het evenement begint het gesprek over het volgende. Wie kan laten zien wat er gebeurde, staat sterker.',
    alineas: [
      'Gemeenten kijken bij een vergunningsaanvraag steeds vaker naar hoe het vorige evenement is verlopen. Een verslag in losse mails, een porto-logboek op papier en wat foto’s in een groepsapp maken dat gesprek lastig. Niemand kan nog precies zeggen hoe laat iets gebeurde en wat er toen is gedaan.',
      'Een eindrapport uit SAK bouwt zichzelf op uit wat er tijdens het evenement is vastgelegd: elke melding, elke opdracht, elke statuswijziging, met tijd. Er staan geen schattingen in en geen risicoscores. Alleen wat er echt is gebeurd, en wie wat heeft gedaan.',
      'Elke regel in het logboek krijgt een digitale hash die is gekoppeld aan de vorige regel. Past iemand achteraf iets aan of haalt hij een regel weg, dan klopt de keten niet meer en valt dat op. Dat heet chain of custody: je kunt aantonen dat het verslag niet is bijgewerkt na afloop.',
      'Dat is waardevol bij een incident waar politie of een advocaat later naar vraagt. Het is net zo waardevol in het gewone gesprek met de gemeente. Je laat zien waar de knelpunten zaten, hoe snel er gereageerd werd en welke maatregelen je voor de volgende editie neemt.',
      'De opdrachtgever krijgt een eigen klantrapport, zonder urenoverzicht, en kan tijdens het evenement live meekijken. Zo hoeft niemand achteraf te reconstrueren wat iedereen al had kunnen zien.',
    ],
  },
  {
    slug: 'nooit-meer-een-melding-missen',
    rubriek: 'Meldkamer & AI',
    titel: 'Nooit meer een melding missen door ruis op de portofoon',
    intro: 'Op een druk kanaal valt een melding weg tussen twee andere. Uitgeschreven verkeer houdt alles vast.',
    alineas: [
      'Wie ooit in een meldkamer heeft gezeten, kent het: drie mensen praten tegelijk, de bas van het podium dendert door de porto, en ergens in die tien seconden zei iemand dat er iemand onwel is bij de toiletten. Is dat gehoord? Is het opgeschreven?',
      'Met de live porto-log wordt het lokale portofoonverkeer uitgeschreven, met tijd en roepnaam. De centralist kan terugkijken wat er is gezegd, ook als hij op dat moment met iets anders bezig was. Niets hangt meer af van één paar oren.',
      'Daarbovenop zet de AI voorstellen klaar. Hoort het systeem een melding in het verkeer, zoals "duwen bij bar twee, twee man", dan verschijnt er een voorstelmelding met plek, aard en een voorgestelde prioriteit. Dat is nadrukkelijk een voorstel. De centralist kijkt ernaar, past aan waar nodig en zet het uit bij een team, of legt het weg.',
      'Hetzelfde geldt voor berichten die via WhatsApp binnenkomen. De AI maakt er een melding van, de melder krijgt automatisch een bevestiging en later een update als het is afgehandeld. De meldkamer hoeft niet tussen apps te schakelen.',
      'Het resultaat is geen meldkamer die door een computer wordt bestuurd, maar een centralist die minder hoeft te onthouden en meer tijd heeft om te beslissen. En achteraf staat alles in het logboek, met de bron erbij.',
    ],
  },
  {
    slug: 'vier-leveranciers-of-een-regie',
    rubriek: 'Organisatie & Productie',
    titel: 'Vier losse leveranciers of één regie? De verborgen kosten van versnippering',
    intro: 'Beveiliging, EHBO, verkeersregelaars en een meldkamer van vier partijen. Op papier goedkoper, op de avond zelf vaak niet.',
    alineas: [
      'Veel organisatoren huren veiligheid in per onderdeel. De beveiliging van de ene partij, EHBO van een vereniging, verkeersregelaars via een uitzendbureau en een meldkamer van weer iemand anders. Elk onderdeel apart is goed te begroten. De kosten zitten in wat ertussen valt.',
      'Vier partijen betekent vier aanspreekpunten, vier draaiboeken en vier manieren van communiceren. Op de avond zelf moet iemand die overdrachten bewaken. Bij een incident waar meerdere teams bij betrokken zijn, gaat tijd verloren aan de vraag wie wat doet en wie wie kan bereiken.',
      'Achteraf zie je het in het verslag, als dat er al is. Elke partij levert een eigen rapport aan, in een eigen vorm, met eigen tijden. Een volledig beeld van de avond moet de organisator zelf in elkaar puzzelen.',
      'Dat hoeft niet te betekenen dat je alles bij één partij moet onderbrengen. Met SAK als gezamenlijk systeem werken teams van verschillende leveranciers vanuit dezelfde meldkamer op locatie, met dezelfde app en hetzelfde logboek. Je vaste beveiligingspartner blijft, en externe teams als techniek of schoonmaak zijn via WhatsApp aan te sturen.',
      'Wil je wel één aanspreekpunt, dan kan dat ook: van alleen de software tot de volledige productie van veiligheid en service op en om het evenement. Het verschil zit in wie de regie houdt. Het eindrapport is in alle gevallen één document.',
    ],
  },
];
