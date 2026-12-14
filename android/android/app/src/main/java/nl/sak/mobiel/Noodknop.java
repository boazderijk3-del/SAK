package nl.sak.mobiel;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.PowerManager;
import androidx.core.content.ContextCompat;
import org.json.JSONObject;

/**
 * De Bluetooth-noodknop (Boaz 13-12-2026; docs/noodknop.md): wat er gekoppeld is,
 * en aan/uit. Eén knop per telefoon. Een Shelly BLU RC Button 4 (ZB) heeft vier
 * knoppen; die zijn, van boven naar beneden, de hulpknoppen van de app zonder
 * Sanitair (dat vraagt een keuze, en is geen nood).
 */
public final class Noodknop {

    /** Knop 1..4 van de Shelly -> knop van /api/mobiel/hulp. */
    public static final String[] KNOPPEN = { "rood", "oranje", "groen", "ehbo" };
    public static final String[] NAMEN = { "Spoed", "Assistentie", "Hulp", "EHBO" };

    static final String FCD2 = "0000fcd2-0000-1000-8000-00805f9b34fb";
    private static final String BESTAND = "noodknop";

    private Noodknop() {}

    static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences(BESTAND, Context.MODE_PRIVATE);
    }

    static String adres(Context c) { return prefs(c).getString("adres", null); }
    static byte[] sleutel(Context c) { return BtHome.hex(prefs(c).getString("sleutel", null)); }
    static boolean aan(Context c) { return prefs(c).getBoolean("aan", false) && adres(c) != null; }

    static void koppel(Context c, String adres, String sleutelHex) {
        prefs(c).edit().clear().putString("adres", adres.toUpperCase())
            .putString("sleutel", sleutelHex == null || sleutelHex.isEmpty() ? null : sleutelHex.toLowerCase())
            .putBoolean("aan", true).apply();
        start(c);
    }

    static void ontkoppel(Context c) {
        stop(c);
        prefs(c).edit().clear().apply();
    }

    static void zetAan(Context c, boolean aan) {
        prefs(c).edit().putBoolean("aan", aan).apply();
        if (aan) start(c); else stop(c);
    }

    /** Alleen vanaf de voorgrond (de app open): Android staat een achtergronddienst anders niet toe. */
    static void start(Context c) {
        if (!aan(c) || !magScannen(c)) return;
        try {
            ContextCompat.startForegroundService(c, new Intent(c, NoodknopDienst.class));
        } catch (RuntimeException e) {
            // Android weigert vanaf de achtergrond; bij de volgende keer SAK openen opnieuw.
        }
    }

    static void stop(Context c) {
        c.stopService(new Intent(c, NoodknopDienst.class));
    }

    static boolean magScannen(Context c) {
        if (Build.VERSION.SDK_INT >= 31) return heeft(c, Manifest.permission.BLUETOOTH_SCAN) && Plek.mag(c);
        return heeft(c, Manifest.permission.ACCESS_FINE_LOCATION);
    }

    static boolean heeft(Context c, String recht) {
        return ContextCompat.checkSelfPermission(c, recht) == PackageManager.PERMISSION_GRANTED;
    }

    /** Wat de pagina laat zien (MobielNoodknop.tsx). */
    static JSONObject stand(Context c) {
        SharedPreferences p = prefs(c);
        JSONObject s = new JSONObject();
        Plek.zet(s, "gekoppeld", adres(c) != null);
        Plek.zet(s, "adres", adres(c));
        Plek.zet(s, "versleuteld", sleutel(c) != null);
        Plek.zet(s, "aan", aan(c));
        Plek.zet(s, "draait", NoodknopDienst.draait);
        Plek.zet(s, "bluetoothAan", NoodknopDienst.bluetoothAan(c));
        Plek.zet(s, "batterij", p.getInt("batterij", -1));
        Plek.zet(s, "gehoord", p.getLong("gehoord", 0));
        Plek.zet(s, "laatst", p.getString("laatst", null));
        Plek.zet(s, "proefTot", NoodknopDienst.proefTot);
        JSONObject r = new JSONObject();
        Plek.zet(r, "bluetooth", Build.VERSION.SDK_INT < 31 || heeft(c, Manifest.permission.BLUETOOTH_SCAN));
        Plek.zet(r, "locatie", Plek.mag(c));
        Plek.zet(r, "meldingen", Build.VERSION.SDK_INT < 33 || heeft(c, Manifest.permission.POST_NOTIFICATIONS));
        PowerManager pm = (PowerManager) c.getSystemService(Context.POWER_SERVICE);
        Plek.zet(r, "accu", pm != null && pm.isIgnoringBatteryOptimizations(c.getPackageName()));
        Plek.zet(s, "rechten", r);
        return s;
    }
}
