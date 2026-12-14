package nl.sak.mobiel;

import java.io.ByteArrayOutputStream;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.util.ArrayList;
import javax.crypto.Cipher;
import javax.crypto.spec.SecretKeySpec;

/**
 * BTHome v2, het formaat waarin de Shelly BLU RC Button 4 (ZB) een druk uitzendt
 * (https://bthome.io). Geen Android-code: daardoor draait de test op elke machine
 * (src/test/java/nl/sak/mobiel/BtHomeTest.java).
 *
 * Invoer is de service data van UUID 0xFCD2 zoals Android hem geeft, dus zonder
 * de UUID: [info][objecten…] of, versleuteld, [info][versleuteld…][teller 4][mic 4].
 *
 * Versleuteling: AES-CCM met een tag van 4 bytes. Java en Android hebben geen
 * "AES/CCM" aan boord, dus CCM staat hieronder uitgeschreven op AES/ECB (RFC 3610).
 * Nonce = MAC (6) + UUID omgekeerd (d2 fc) + info (1) + teller (4, zoals verzonden).
 */
public final class BtHome {

    /** Wat een knop deed (object 0x3A). */
    public static final int GEEN = 0x00, DRUK = 0x01, DUBBEL = 0x02, DRIE = 0x03,
            LANG = 0x04, LANG_DUBBEL = 0x05, LANG_DRIE = 0x06, VASTHOUDEN = 0x80;

    public static final class Pakket {
        public boolean versleuteld;
        /** 0..255, telt op per uitzending (object 0x00); -1 als hij ontbreekt. */
        public int pakketId = -1;
        /** Procent; -1 als hij ontbreekt. */
        public int batterij = -1;
        /** Per knop, in volgorde (knop 1 eerst): GEEN, DRUK, ... */
        public int[] knoppen = new int[0];
        /** Alleen bij versleuteld: de teller (tegen opnieuw afspelen); anders -1. */
        public long teller = -1;
        public byte[] platte = new byte[0];

        /** De eerste knop die iets deed (1-gebaseerd), of 0. */
        public int eersteKnop() {
            for (int i = 0; i < knoppen.length; i++) if (knoppen[i] != GEEN) return i + 1;
            return 0;
        }
    }

    public static final class Fout extends Exception {
        public final String reden;   // geen-bthome, sleutel-nodig, sleutel-fout, kapot
        Fout(String reden) { super(reden); this.reden = reden; }
    }

    private BtHome() {}

    /** @param sleutel 16 bytes, of null als de knop niet versleuteld is. */
    public static Pakket lees(byte[] data, String mac, byte[] sleutel) throws Fout {
        if (data == null || data.length < 1) throw new Fout("kapot");
        int info = data[0] & 0xff;
        if ((info >> 5) != 2) throw new Fout("geen-bthome");
        Pakket p = new Pakket();
        p.versleuteld = (info & 0x01) != 0;
        byte[] objecten;
        if (p.versleuteld) {
            if (sleutel == null) throw new Fout("sleutel-nodig");
            if (data.length < 1 + 4 + 4) throw new Fout("kapot");
            int n = data.length - 1 - 8;
            byte[] versleuteld = slice(data, 1, n);
            byte[] teller = slice(data, 1 + n, 4);
            byte[] mic = slice(data, 1 + n + 4, 4);
            byte[] nonce = new byte[13];
            System.arraycopy(macBytes(mac), 0, nonce, 0, 6);
            nonce[6] = (byte) 0xd2;
            nonce[7] = (byte) 0xfc;
            nonce[8] = (byte) info;
            System.arraycopy(teller, 0, nonce, 9, 4);
            objecten = ccmOpen(sleutel, nonce, versleuteld, mic);
            p.teller = (teller[0] & 0xffL) | (teller[1] & 0xffL) << 8 | (teller[2] & 0xffL) << 16 | (teller[3] & 0xffL) << 24;
        } else {
            objecten = slice(data, 1, data.length - 1);
        }
        p.platte = objecten;
        objecten(objecten, p);
        return p;
    }

    /** Lengte van de waarde per object-id (BTHome v2). Onbekend: stoppen, want dan weten we de grens niet. */
    static int lengte(int id) {
        if (id >= 0x0f && id <= 0x2f) return 1;   // binaire sensoren (aan/uit)
        switch (id) {
            case 0x00: case 0x01: case 0x09: case 0x3a: case 0x46: case 0x57: case 0x58: case 0x59: case 0x60:
                return 1;
            case 0x02: case 0x03: case 0x06: case 0x07: case 0x08: case 0x0c: case 0x0d: case 0x0e: case 0x12:
            case 0x13: case 0x14: case 0x3c: case 0x3d: case 0x3f: case 0x40: case 0x41: case 0x43: case 0x44:
            case 0x45: case 0x47: case 0x48: case 0x49: case 0x4a: case 0x51: case 0x52: case 0x56: case 0x5a:
            case 0x5d: case 0x5e: case 0x5f: case 0xf0:
                return 2;
            case 0x04: case 0x05: case 0x0a: case 0x0b: case 0x42: case 0x4b: case 0xf2:
                return 3;
            case 0x3e: case 0x4c: case 0x4d: case 0x4e: case 0x4f: case 0x50: case 0x55: case 0x5b: case 0x5c:
            case 0xf1:
                return 4;
            default:
                return -1;
        }
    }

    private static void objecten(byte[] b, Pakket p) {
        ArrayList<Integer> knoppen = new ArrayList<>();
        int i = 0;
        while (i < b.length) {
            int id = b[i] & 0xff;
            int n = lengte(id);
            if (n < 0 || i + 1 + n > b.length) break;
            int v = b[i + 1] & 0xff;
            if (id == 0x00) p.pakketId = v;
            else if (id == 0x01) p.batterij = v;
            else if (id == 0x3a) knoppen.add(v);
            i += 1 + n;
        }
        p.knoppen = new int[knoppen.size()];
        for (int k = 0; k < knoppen.size(); k++) p.knoppen[k] = knoppen.get(k);
    }

    // ------------------------------------------------------------ AES-CCM (M = 4, L = 2)

    static byte[] ccmOpen(byte[] sleutel, byte[] nonce, byte[] c, byte[] mic) throws Fout {
        try {
            Cipher aes = Cipher.getInstance("AES/ECB/NoPadding");
            aes.init(Cipher.ENCRYPT_MODE, new SecretKeySpec(sleutel, "AES"));
            // Ontsleutelen: platte = c xor S_i (i vanaf 1).
            byte[] platte = new byte[c.length];
            for (int blok = 0; blok * 16 < c.length; blok++) {
                byte[] s = aes.doFinal(tellerBlok(nonce, blok + 1));
                for (int j = 0; j < 16 && blok * 16 + j < c.length; j++)
                    platte[blok * 16 + j] = (byte) (c[blok * 16 + j] ^ s[j]);
            }
            // CBC-MAC over B0 en de platte tekst.
            byte[] b0 = new byte[16];
            b0[0] = (byte) (((4 - 2) / 2) << 3 | (2 - 1));
            System.arraycopy(nonce, 0, b0, 1, 13);
            b0[14] = (byte) (platte.length >> 8);
            b0[15] = (byte) platte.length;
            byte[] x = aes.doFinal(b0);
            for (int blok = 0; blok * 16 < platte.length; blok++) {
                byte[] y = new byte[16];
                for (int j = 0; j < 16; j++) {
                    int k = blok * 16 + j;
                    y[j] = (byte) (x[j] ^ (k < platte.length ? platte[k] : 0));
                }
                x = aes.doFinal(y);
            }
            byte[] s0 = aes.doFinal(tellerBlok(nonce, 0));
            byte[] verwacht = new byte[4];
            for (int j = 0; j < 4; j++) verwacht[j] = (byte) (x[j] ^ s0[j]);
            if (!MessageDigest.isEqual(verwacht, mic)) throw new Fout("sleutel-fout");
            return platte;
        } catch (GeneralSecurityException e) {
            throw new Fout("sleutel-fout");
        }
    }

    private static byte[] tellerBlok(byte[] nonce, int i) {
        byte[] a = new byte[16];
        a[0] = (byte) (2 - 1);
        System.arraycopy(nonce, 0, a, 1, 13);
        a[14] = (byte) (i >> 8);
        a[15] = (byte) i;
        return a;
    }

    // ------------------------------------------------------------ hulpjes

    /** "54:48:E6:8F:80:A5" -> 6 bytes. */
    static byte[] macBytes(String mac) throws Fout {
        String h = mac == null ? "" : mac.replace(":", "").replace("-", "");
        if (h.length() != 12) throw new Fout("kapot");
        return hex(h);
    }

    /** Hex (32 tekens voor een sleutel) naar bytes; null bij iets anders dan hex. */
    public static byte[] hex(String s) {
        if (s == null) return null;
        String h = s.replaceAll("\\s", "");
        if (h.length() % 2 != 0) return null;
        ByteArrayOutputStream uit = new ByteArrayOutputStream();
        for (int i = 0; i < h.length(); i += 2) {
            int a = Character.digit(h.charAt(i), 16), b = Character.digit(h.charAt(i + 1), 16);
            if (a < 0 || b < 0) return null;
            uit.write(a << 4 | b);
        }
        return uit.toByteArray();
    }

    private static byte[] slice(byte[] b, int van, int n) {
        byte[] u = new byte[n];
        System.arraycopy(b, van, u, 0, n);
        return u;
    }
}
