"""Eén luisteraar per proces voor alle live stromen.

Eerst opende elke open stroom (elke telefoon, elk meldkamerscherm) een eigen
Postgres-verbinding om te LISTENen. Met 60 dagkrachten zijn dat 60 verbindingen
naast de pool, en elke verbinding is een eigen Postgres-proces van een paar MB:
de kleine database van de pilot (256 MB) loopt daar vol. Nu luistert één
verbinding per proces, en verdeelt wat binnenkomt over de open stromen.

Valt die ene verbinding weg, dan staat `gezond` op False. De stromen sturen dan
GEEN hartslag meer, zodat elk scherm na 25 s "verbinding kwijt" toont: een
storing ziet er nooit uit als leegte (architectuur.md §7). Komt hij terug, dan
krijgt elke stroom opnieuw `hallo`, zodat schermen alles opnieuw ophalen wat
ze in het gat gemist kunnen hebben.
"""
import asyncio
from contextlib import asynccontextmanager

import psycopg

from .db import database_url

KANALEN = ("melding", "opdracht", "bericht")
WACHTRIJ = 500      # per stroom; een stroom die zo ver achterloopt mist er wat
                    # en haalt bij de volgende melding toch alles opnieuw op
CONTROLE = 2.0      # zo vaak kijkt de luisteraar of zijn verbinding nog leeft


class Omroep:
    def __init__(self) -> None:
        self._abonnees: dict[int, tuple[frozenset[str], asyncio.Queue]] = {}
        self._volgende = 0
        self._taak: asyncio.Task | None = None
        self._lus: asyncio.AbstractEventLoop | None = None
        self._klaar: asyncio.Event | None = None
        self.gezond = False
        self.verbindingen = 0   # voor de belastingtest: hoeveel er nu open zijn

    def aantal(self) -> int:
        return len(self._abonnees)

    def _start(self) -> None:
        lus = asyncio.get_running_loop()
        if self._taak is None or self._taak.done() or self._lus is not lus:
            self._lus = lus
            self._klaar = asyncio.Event()
            self.gezond = False
            self._taak = lus.create_task(self._luister())

    @asynccontextmanager
    async def abonneer(self, kanalen):
        q: asyncio.Queue = asyncio.Queue(maxsize=WACHTRIJ)
        sleutel = self._volgende
        self._volgende += 1
        self._abonnees[sleutel] = (frozenset(kanalen), q)
        try:
            self._start()
            # Eerst echt luisteren, dan pas "hallo": anders kan een melding in
            # dat gat vallen. Lukt het niet binnen 5 s, dan gaat de stroom
            # zonder hartslag verder en ziet het scherm de storing.
            try:
                await asyncio.wait_for(self._klaar.wait(), 5)
            except TimeoutError:
                pass
            yield q
        finally:
            self._abonnees.pop(sleutel, None)

    def _verdeel(self, kanaal: str, payload: str, iedereen: bool = False) -> None:
        for kanalen, q in list(self._abonnees.values()):
            if iedereen or kanaal in kanalen:
                try:
                    q.put_nowait((kanaal, payload))
                except asyncio.QueueFull:
                    pass

    async def _luister(self) -> None:
        eerder_verbonden = False
        while self._abonnees:
            con = None
            try:
                con = await psycopg.AsyncConnection.connect(database_url(), autocommit=True, application_name="sak-omroep")
                self.verbindingen += 1
                for k in KANALEN:
                    await con.execute(f"listen {k}")
                self.gezond = True
                self._klaar.set()
                if eerder_verbonden:
                    # Zelfde seintje als na het openen van een stroom: elk
                    # scherm haalt dan alles opnieuw op.
                    self._verdeel("hallo", "{}", iedereen=True)
                eerder_verbonden = True
                while self._abonnees:
                    async for n in con.notifies(timeout=CONTROLE):
                        self._verdeel(n.channel, n.payload)
                    # Leeft de verbinding nog? Een dode socket geeft anders
                    # alleen stilte, en stilte lijkt op "niets aan de hand".
                    await con.execute("select 1")
            except asyncio.CancelledError:
                raise
            except Exception as e:  # noqa: BLE001 — elke fout: opnieuw verbinden
                self.gezond = False
                print("omroep: verbinding weg, opnieuw verbinden:", type(e).__name__, e, flush=True)
                await asyncio.sleep(1)
            finally:
                if con is not None:
                    self.verbindingen -= 1
                    try:
                        await con.close()
                    except Exception:  # noqa: BLE001
                        pass
        self.gezond = False


omroep = Omroep()


async def stroom(request, kanalen, hartslag: float, na_venster=None, voor_mij=None):
    """De gemeenschappelijke lus van elke SSE-stroom.

    Na ELK venster van `hartslag` seconden een hartslag (zie CLAUDE.md: anders
    kan het gat tot twee vensters worden), maar alleen als de luisteraar gezond
    is. `na_venster` mag een tekst teruggeven om te sturen en dan te stoppen
    (bijvoorbeeld "uitgelogd"). `voor_mij(kanaal, payload)` mag seintjes
    overslaan die niet voor deze stroom zijn."""
    async with omroep.abonneer(kanalen) as q:
        yield "event: hallo\ndata: {}\n\n"
        lus = asyncio.get_running_loop()
        while not await request.is_disconnected():
            eind = lus.time() + hartslag
            while (rest := eind - lus.time()) > 0:
                try:
                    kanaal, payload = await asyncio.wait_for(q.get(), rest)
                except TimeoutError:
                    break
                if kanaal == "hallo" or voor_mij is None or voor_mij(kanaal, payload):
                    yield f"event: {kanaal}\ndata: {payload}\n\n"
            if na_venster is not None:
                slot = await na_venster()
                if slot:
                    yield slot
                    return
            if omroep.gezond:
                yield "event: hartslag\ndata: {}\n\n"
