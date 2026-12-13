package nl.sak.mobiel;

import android.Manifest;
import android.content.Context;
import android.content.pm.PackageManager;
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
import android.location.Location;
import android.location.LocationManager;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import androidx.core.content.ContextCompat;
import androidx.core.location.LocationManagerCompat;
import androidx.core.os.CancellationSignal;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;
import java.util.concurrent.atomic.AtomicBoolean;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Eén meting op het moment van een hulpknop (Boaz 13-12-2026): GPS en luchtdruk.
 * Gebruikt door de pagina (via SensorenPlugin) en door de noodknop (NoodknopDienst).
 * Nooit tussendoor: er is geen spoor van waar iemand de avond was.
 *
 * Geeft JSON zoals /api/mobiel/hulp/{id}/positie hem wil:
 * {"gps": {"lat","lng","nauwkeurigheid","tijd"}} of {"gpsFout": "geen-toestemming"|"geen-fix"|"geen-gps"},
 * en, bij {@link #luchtdruk}, {"hpa"} of {"geenBarometer": true}.
 */
public final class Plek {

    public interface Klaar { void klaar(JSONObject uit); }

    /** Een plek van hooguit zo oud nemen we zonder te wachten op een nieuwe fix. */
    private static final long VERS_MS = 30_000;

    private Plek() {}

    public static boolean mag(Context c) {
        return ContextCompat.checkSelfPermission(c, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
            || ContextCompat.checkSelfPermission(c, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
    }

    /** GPS, hooguit {@code wachtMs} wachten. Antwoordt altijd precies één keer, op de hoofdthread. */
    @SuppressWarnings("MissingPermission")
    public static void gps(Context c, long wachtMs, Klaar klaar) {
        Handler hoofd = new Handler(Looper.getMainLooper());
        AtomicBoolean gedaan = new AtomicBoolean(false);
        Klaar eenmaal = uit -> { if (gedaan.compareAndSet(false, true)) hoofd.post(() -> klaar.klaar(uit)); };
        LocationManager lm = (LocationManager) c.getSystemService(Context.LOCATION_SERVICE);
        if (lm == null) { eenmaal.klaar(fout("geen-gps")); return; }
        if (!mag(c)) { eenmaal.klaar(fout("geen-toestemming")); return; }
        if (!LocationManagerCompat.isLocationEnabled(lm)) { eenmaal.klaar(fout("geen-fix")); return; }

        // Laatst bekende plek, als die vers genoeg is.
        Location beste = null;
        for (String p : lm.getProviders(true)) {
            try {
                Location l = lm.getLastKnownLocation(p);
                if (l != null && leeftijdMs(l) < VERS_MS && (beste == null || l.getAccuracy() < beste.getAccuracy())) beste = l;
            } catch (SecurityException ignored) { /* geen toestemming meer */ }
        }
        if (beste != null && beste.getAccuracy() <= 30) { eenmaal.klaar(plek(beste)); return; }
        final Location achtervang = beste;

        CancellationSignal stop = new CancellationSignal();
        hoofd.postDelayed(() -> { stop.cancel(); eenmaal.klaar(achtervang != null ? plek(achtervang) : fout("geen-fix")); }, wachtMs);
        // GPS geeft binnen de beste plek; het netwerk (wifi, masten) is sneller. De eerste die komt, telt.
        for (String p : new String[] { LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER }) {
            if (!lm.isProviderEnabled(p)) continue;
            try {
                LocationManagerCompat.getCurrentLocation(lm, p, stop, ContextCompat.getMainExecutor(c), l -> {
                    if (l != null) { stop.cancel(); eenmaal.klaar(plek(l)); }
                });
            } catch (SecurityException e) {
                eenmaal.klaar(fout("geen-toestemming"));
            }
        }
    }

    /** Luchtdruk: mediaan van ~2 s. Voor de noodknop (de pagina heeft een eigen luisteraar). */
    public static void luchtdruk(Context c, Klaar klaar) {
        Handler hoofd = new Handler(Looper.getMainLooper());
        SensorManager sm = (SensorManager) c.getSystemService(Context.SENSOR_SERVICE);
        Sensor b = sm == null ? null : sm.getDefaultSensor(Sensor.TYPE_PRESSURE);
        JSONObject uit = new JSONObject();
        if (b == null) { zet(uit, "geenBarometer", true); hoofd.post(() -> klaar.klaar(uit)); return; }
        ArrayList<Float> waarden = new ArrayList<>();
        long start = SystemClock.elapsedRealtime();
        SensorEventListener l = new SensorEventListener() {
            @Override public void onSensorChanged(SensorEvent e) {
                if (SystemClock.elapsedRealtime() - start > 300) waarden.add(e.values[0]);   // eerste waarden zijn vaak oud
            }
            @Override public void onAccuracyChanged(Sensor s, int n) {}
        };
        sm.registerListener(l, b, SensorManager.SENSOR_DELAY_NORMAL);
        hoofd.postDelayed(() -> {
            sm.unregisterListener(l);
            if (!waarden.isEmpty()) {
                Collections.sort(waarden);
                double hpa = waarden.get(waarden.size() / 2);
                if (hpa >= 800 && hpa <= 1100) zet(uit, "hpa", hpa);
            }
            klaar.klaar(uit);
        }, 2300);
    }

    private static long leeftijdMs(Location l) {
        return (SystemClock.elapsedRealtimeNanos() - l.getElapsedRealtimeNanos()) / 1_000_000L;
    }

    static JSONObject plek(Location l) {
        JSONObject g = new JSONObject();
        zet(g, "lat", l.getLatitude());
        zet(g, "lng", l.getLongitude());
        zet(g, "nauwkeurigheid", l.hasAccuracy() ? (double) l.getAccuracy() : 9999.0);
        zet(g, "tijd", iso(System.currentTimeMillis() - leeftijdMs(l)));
        JSONObject uit = new JSONObject();
        zet(uit, "gps", g);
        return uit;
    }

    static JSONObject fout(String reden) {
        JSONObject uit = new JSONObject();
        zet(uit, "gpsFout", reden);
        return uit;
    }

    public static String iso(long ms) {
        SimpleDateFormat f = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.ROOT);
        f.setTimeZone(TimeZone.getTimeZone("UTC"));
        return f.format(new Date(ms));
    }

    static void zet(JSONObject o, String k, Object v) {
        try { o.put(k, v); } catch (JSONException ignored) { /* kan niet met deze sleutels */ }
    }
}
