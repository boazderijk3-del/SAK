package nl.sak.mobiel;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import org.junit.Test;

/** BtHome tegen het voorbeeld uit de BTHome-specificatie (bthome.io/encryption) en een Shelly-druk. */
public class BtHomeTest {

    @Test
    public void ontsleutelt_het_voorbeeld_van_bthome() throws Exception {
        byte[] data = BtHome.hex("41" + "e445f3c9962b" + "33221100" + "6c7c4519");
        BtHome.Pakket p = BtHome.lees(data, "54:48:E6:8F:80:A5", BtHome.hex("231d39c1d7cc1ab1aee224cd096db932"));
        assertTrue(p.versleuteld);
        assertArrayEquals(BtHome.hex("02ca0903bf13"), p.platte);
        assertEquals(0x00112233L, p.teller);
    }

    @Test
    public void verkeerde_sleutel_of_ontbrekende_sleutel_is_een_fout_met_reden() {
        byte[] data = BtHome.hex("41e445f3c9962b332211006c7c4519");
        try {
            BtHome.lees(data, "54:48:E6:8F:80:A5", BtHome.hex("00000000000000000000000000000000"));
            fail();
        } catch (BtHome.Fout f) { assertEquals("sleutel-fout", f.reden); }
        try {
            BtHome.lees(data, "54:48:E6:8F:80:A5", null);
            fail();
        } catch (BtHome.Fout f) { assertEquals("sleutel-nodig", f.reden); }
        // Een omgedraaid bitje in de versleutelde tekst valt op.
        byte[] kapot = data.clone();
        kapot[2] ^= 1;
        try {
            BtHome.lees(kapot, "54:48:E6:8F:80:A5", BtHome.hex("231d39c1d7cc1ab1aee224cd096db932"));
            fail();
        } catch (BtHome.Fout f) { assertEquals("sleutel-fout", f.reden); }
    }

    @Test
    public void shelly_vier_knoppen_onversleuteld() throws Exception {
        // info 0x44 (v2, trigger), pakket 5, batterij 100 %, knop 3 kort, de rest niets.
        BtHome.Pakket p = BtHome.lees(BtHome.hex("44" + "0005" + "0164" + "3a00" + "3a00" + "3a01" + "3a00"), "AA:BB:CC:DD:EE:FF", null);
        assertEquals(5, p.pakketId);
        assertEquals(100, p.batterij);
        assertArrayEquals(new int[] { 0, 0, 1, 0 }, p.knoppen);
        assertEquals(3, p.eersteKnop());
    }

    @Test
    public void geen_bthome_v2_wordt_geweigerd() {
        try {
            BtHome.lees(BtHome.hex("2000"), "AA:BB:CC:DD:EE:FF", null);
            fail();
        } catch (BtHome.Fout f) { assertEquals("geen-bthome", f.reden); }
    }
}
