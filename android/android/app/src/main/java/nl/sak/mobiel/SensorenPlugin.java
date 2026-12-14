package nl.sak.mobiel;

import android.Manifest;
import android.annotation.SuppressLint;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothManager;
import android.bluetooth.le.BluetoothLeScanner;
import android.bluetooth.le.ScanCallback;
import android.bluetooth.le.ScanFilter;
import android.bluetooth.le.ScanResult;
import android.bluetooth.le.ScanSettings;
import android.content.Intent;
import android.os.Build;
import android.os.ParcelUuid;
import android.provider.Settings;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.core.app.ActivityCompat;
import android.content.Context;
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.webkit.WebView;
import androidx.webkit.JavaScriptReplyProxy;
import androidx.webkit.WebMessageCompat;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import com.getcapacitor.Plugin;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Iterator;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Luchtdruk voor de verdieping bij de hulpknop (docs/verdieping.md).
 *
 * Zet op de live pagina een object {@code window.SAKSensoren} neer, en ALLEEN
 * op het eigen adres van de server (server.url in capacitor.config.json): een
 * andere site ziet het object niet. De pagina vraagt {"id","vraag":"luchtdruk"},
 * de app antwoordt {"id","hpa","n"} met de mediaan van de laatste twee seconden,
 * of {"id","fout":"geen-barometer"}.
 *
 * De barometer luistert alleen terwijl de app op de voorgrond staat; er wordt
 * niets opgeslagen of verstuurd vanuit hier. Wat de pagina met een meting doet,
 * staat in sensoren.ts.
 *
 * Een eigen WebMessageListener in plaats van een Capacitor-plugin: de pagina
 * gebruikt een service worker, en dan injecteert Capacitor zijn brug op een
 * server.url niet altijd. Deze listener zet WebView zelf neer, bij elke
 * paginalading, ook met service worker.
 */
@CapacitorPlugin(name = "SakSensoren")
public class SensorenPlugin extends Plugin implements SensorEventListener {

    private static final long VENSTER_MS = 2000;
    private static final long MAX_WACHT_MS = 3000;
    private static final int GENOEG = 3;

    private final ArrayDeque<long[]> metingen = new ArrayDeque<>(); // {tijd ms, hpa*1000}
    private final Handler hoofd = new Handler(Looper.getMainLooper());
    private SensorManager sensoren;
    private Sensor barometer;
    private boolean luistert = false;

    @Override
    public void load() {
        sensoren = (SensorManager) getContext().getSystemService(Context.SENSOR_SERVICE);
        barometer = sensoren == null ? null : sensoren.getDefaultSensor(Sensor.TYPE_PRESSURE);
        String oorsprong = oorsprong();
        WebView web = getBridge().getWebView();
        if (oorsprong == null || web == null || !WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            return; // dan ziet de pagina geen SAKSensoren, en werkt alles zoals in Chrome
        }
        WebViewCompat.addWebMessageListener(web, "SAKSensoren", Collections.singleton(oorsprong), this::bericht);
        luister(true);
        registreerRechten();
        // Stond de noodknop aan (bv. na een herstart van de telefoon), dan luistert hij weer zodra SAK open is.
        Noodknop.start(getContext());
    }

    /** https://host[:poort] uit server.url; null als er geen is. */
    private String oorsprong() {
        String url = getBridge().getConfig().getServerUrl();
        if (url == null) return null;
        Uri u = Uri.parse(url);
        if (u.getScheme() == null || u.getHost() == null) return null;
        return u.getScheme() + "://" + u.getHost() + (u.getPort() > 0 ? ":" + u.getPort() : "");
    }

    @Override
    protected void handleOnResume() {
        luister(true);
        Noodknop.start(getContext());   // op de voorgrond mag Android de dienst (weer) starten
    }

    @Override
    protected void handleOnPause() {
        luister(false);
    }

    private void luister(boolean aan) {
        if (barometer == null || aan == luistert) return;
        if (aan) {
            luistert = sensoren.registerListener(this, barometer, SensorManager.SENSOR_DELAY_NORMAL);
        } else {
            sensoren.unregisterListener(this);
            luistert = false;
            synchronized (metingen) { metingen.clear(); }
        }
    }

    @Override
    public void onSensorChanged(SensorEvent e) {
        long nu = SystemClock.elapsedRealtime();
        synchronized (metingen) {
            metingen.addLast(new long[] { nu, Math.round(e.values[0] * 1000.0) });
            while (!metingen.isEmpty() && nu - metingen.peekFirst()[0] > 10_000) metingen.removeFirst();
        }
    }

    @Override
    public void onAccuracyChanged(Sensor s, int nauwkeurigheid) {}

    private void bericht(WebView v, WebMessageCompat m, Uri bron, boolean hoofdframe, JavaScriptReplyProxy antwoord) {
        if (!hoofdframe || m.getData() == null) return;
        String id;
        JSONObject vraag;
        try {
            vraag = new JSONObject(m.getData());
            id = vraag.optString("id");
        } catch (JSONException e) {
            return;
        }
        String wat = vraag.optString("vraag");
        if (!"luchtdruk".equals(wat)) {
            andere(wat, vraag, id, antwoord);
            return;
        }
        if (barometer == null) {
            stuur(antwoord, id, "fout", "geen-barometer", 0);
            return;
        }
        luister(true);
        wachtOp(antwoord, id, SystemClock.elapsedRealtime());
    }

    private void wachtOp(JavaScriptReplyProxy antwoord, String id, long sinds) {
        long nu = SystemClock.elapsedRealtime();
        ArrayList<Long> recent = new ArrayList<>();
        synchronized (metingen) {
            Iterator<long[]> it = metingen.descendingIterator();
            while (it.hasNext()) {
                long[] x = it.next();
                if (nu - x[0] > VENSTER_MS) break;
                recent.add(x[1]);
            }
        }
        boolean opTijd = nu - sinds < MAX_WACHT_MS;
        if (recent.size() < GENOEG && opTijd) {
            hoofd.postDelayed(() -> wachtOp(antwoord, id, sinds), 200);
            return;
        }
        if (recent.isEmpty()) {
            stuur(antwoord, id, "fout", "geen-meting", 0);
            return;
        }
        Collections.sort(recent);
        stuur(antwoord, id, "hpa", recent.get(recent.size() / 2) / 1000.0, recent.size());
    }

    private void stuur(JavaScriptReplyProxy antwoord, String id, String sleutel, Object waarde, int n) {
        try {
            JSONObject a = new JSONObject();
            a.put("id", id);
            a.put(sleutel, waarde);
            a.put("n", n);
            antwoord.postMessage(a.toString());
        } catch (JSONException | IllegalStateException e) {
            // pagina is weg (navigatie): niets te doen
        }
    }

    // ------------------------------------------------------------ GPS en noodknop (Boaz 13-12-2026)
    //
    // Zelfde brug, andere vragen. Elk antwoord draagt het id van de vraag.
    //   locatie            -> {"gps": {...}} of {"gpsFout": ...}     (Plek.java)
    //   locatie-stand      -> {"stand": "granted"|"prompt"|"denied"}
    //   locatie-vraag      -> vraagt Android om toestemming, dan als locatie-stand
    //   noodknop-stand     -> Noodknop.stand()
    //   noodknop-rechten   -> vraagt Bluetooth, locatie, meldingen; daarna noodknop-stand
    //   noodknop-accu      -> opent "accu-optimalisatie uit" voor SAK; daarna noodknop-stand
    //   noodknop-zoek      -> {"adres","versleuteld","knop","batterij"} of {"fout"}; met "sleutel" (hex)
    //   noodknop-koppel    -> bewaart adres + sleutel en start de dienst
    //   noodknop-aan/-uit, noodknop-ontkoppel, noodknop-proef ("seconden")

    private ActivityResultLauncher<String[]> rechtenVrager;
    private Runnable naRechten;
    private BluetoothLeScanner zoeker;
    private ScanCallback zoekTerug;

    private void registreerRechten() {
        // Moet vóór de activiteit gestart is: load() draait in onCreate.
        try {
            rechtenVrager = getActivity().registerForActivityResult(new ActivityResultContracts.RequestMultiplePermissions(), r -> {
                Noodknop.prefs(getContext()).edit().putBoolean("gevraagd", true).apply();
                Runnable n = naRechten;
                naRechten = null;
                if (n != null) n.run();
            });
        } catch (IllegalStateException e) {
            rechtenVrager = null;
        }
    }

    private void vraagRechten(String[] rechten, Runnable daarna) {
        ArrayList<String> nodig = new ArrayList<>();
        for (String r : rechten) if (!Noodknop.heeft(getContext(), r)) nodig.add(r);
        if (nodig.isEmpty() || rechtenVrager == null) { daarna.run(); return; }
        naRechten = daarna;
        rechtenVrager.launch(nodig.toArray(new String[0]));
    }

    private String locatieStand() {
        if (Plek.mag(getContext())) return "granted";
        boolean gevraagd = Noodknop.prefs(getContext()).getBoolean("gevraagd", false);
        boolean uitleggen = ActivityCompat.shouldShowRequestPermissionRationale(getActivity(), Manifest.permission.ACCESS_FINE_LOCATION);
        // Al eens gevraagd en Android laat het niet meer vragen: alleen nog via Instellingen.
        return gevraagd && !uitleggen ? "denied" : "prompt";
    }

    private void andere(String wat, JSONObject vraag, String id, JavaScriptReplyProxy antwoord) {
        Context c = getContext();
        switch (wat) {
            case "locatie":
                Plek.gps(c, vraag.optLong("wachtMs", 10_000), uit -> stuur(antwoord, id, uit));
                return;
            case "locatie-stand":
                stuur(antwoord, id, stand("stand", locatieStand()));
                return;
            case "locatie-vraag":
                vraagRechten(new String[] { Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION },
                    () -> stuur(antwoord, id, stand("stand", locatieStand())));
                return;
            case "noodknop-stand":
                stuur(antwoord, id, Noodknop.stand(c));
                return;
            case "noodknop-rechten": {
                ArrayList<String> r = new ArrayList<>();
                r.add(Manifest.permission.ACCESS_FINE_LOCATION);
                r.add(Manifest.permission.ACCESS_COARSE_LOCATION);
                if (Build.VERSION.SDK_INT >= 31) r.add(Manifest.permission.BLUETOOTH_SCAN);
                if (Build.VERSION.SDK_INT >= 33) r.add(Manifest.permission.POST_NOTIFICATIONS);
                vraagRechten(r.toArray(new String[0]), () -> { Noodknop.start(c); stuur(antwoord, id, Noodknop.stand(c)); });
                return;
            }
            case "noodknop-accu": {
                // Anders kan Android de dienst in diepe slaap van het netwerk halen.
                @SuppressLint("BatteryLife")
                Intent i = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:" + c.getPackageName()));
                try { getActivity().startActivity(i); } catch (RuntimeException e) { /* toestel kent het niet */ }
                stuur(antwoord, id, Noodknop.stand(c));
                return;
            }
            case "noodknop-zoek":
                zoek(vraag.optString("sleutel", ""), id, antwoord);
                return;
            case "noodknop-koppel": {
                String adres = vraag.optString("adres", "");
                String sleutel = vraag.optString("sleutel", "");
                byte[] s = sleutel.isEmpty() ? null : BtHome.hex(sleutel);
                if (!adres.matches("([0-9A-Fa-f]{2}:){5}[0-9A-Fa-f]{2}") || (!sleutel.isEmpty() && (s == null || s.length != 16))) {
                    stuur(antwoord, id, stand("fout", "ongeldig"));
                    return;
                }
                Noodknop.koppel(c, adres, sleutel);
                stuur(antwoord, id, Noodknop.stand(c));
                return;
            }
            case "noodknop-aan":
            case "noodknop-uit":
                Noodknop.zetAan(c, "noodknop-aan".equals(wat));
                stuur(antwoord, id, Noodknop.stand(c));
                return;
            case "noodknop-ontkoppel":
                Noodknop.ontkoppel(c);
                stuur(antwoord, id, Noodknop.stand(c));
                return;
            case "noodknop-proef":
                NoodknopDienst.proefTot = System.currentTimeMillis() + 1000L * Math.max(0, Math.min(300, vraag.optInt("seconden", 60)));
                stuur(antwoord, id, Noodknop.stand(c));
                return;
            default:
                // onbekende vraag: niet antwoorden, de pagina wacht dan zelf af
        }
    }

    /** Zoek een knop in de buurt: de eerste BTHome-zender waarop iemand een knop indrukt. */
    @SuppressLint("MissingPermission")
    private void zoek(String sleutelHex, String id, JavaScriptReplyProxy antwoord) {
        Context c = getContext();
        if (!Noodknop.magScannen(c)) { stuur(antwoord, id, stand("fout", "geen-rechten")); return; }
        BluetoothManager bm = (BluetoothManager) c.getSystemService(Context.BLUETOOTH_SERVICE);
        BluetoothAdapter a = bm == null ? null : bm.getAdapter();
        if (a == null || !a.isEnabled()) { stuur(antwoord, id, stand("fout", "bluetooth-uit")); return; }
        stopZoeken();
        byte[] sleutel = sleutelHex.isEmpty() ? null : BtHome.hex(sleutelHex);
        boolean[] klaar = { false };
        zoeker = a.getBluetoothLeScanner();
        if (zoeker == null) { stuur(antwoord, id, stand("fout", "bluetooth-uit")); return; }
        zoekTerug = new ScanCallback() {
            @Override
            public void onScanResult(int soort, ScanResult r) {
                if (klaar[0] || r.getScanRecord() == null) return;
                byte[] data = r.getScanRecord().getServiceData(ParcelUuid.fromString(Noodknop.FCD2));
                if (data == null) return;
                String adres = r.getDevice().getAddress();
                JSONObject uit = new JSONObject();
                Plek.zet(uit, "adres", adres);
                try {
                    BtHome.Pakket p = BtHome.lees(data, adres, sleutel);
                    if (p.eersteKnop() == 0) return;   // alleen een teken van leven: wacht op een druk
                    Plek.zet(uit, "versleuteld", p.versleuteld);
                    Plek.zet(uit, "knop", p.eersteKnop());
                    Plek.zet(uit, "batterij", p.batterij);
                } catch (BtHome.Fout f) {
                    if ("geen-bthome".equals(f.reden) || "kapot".equals(f.reden)) return;
                    Plek.zet(uit, "fout", f.reden);   // sleutel-nodig of sleutel-fout, mét het adres
                }
                klaar[0] = true;
                stopZoeken();
                stuur(antwoord, id, uit);
            }
        };
        ScanFilter filter = new ScanFilter.Builder().setServiceData(ParcelUuid.fromString(Noodknop.FCD2), new byte[0]).build();
        try {
            zoeker.startScan(Collections.singletonList(filter),
                new ScanSettings.Builder().setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY).build(), zoekTerug);
        } catch (SecurityException e) {
            stuur(antwoord, id, stand("fout", "geen-rechten"));
            return;
        }
        hoofd.postDelayed(() -> {
            if (klaar[0]) return;
            klaar[0] = true;
            stopZoeken();
            stuur(antwoord, id, stand("fout", "niets-gevonden"));
        }, 30_000);
    }

    @SuppressLint("MissingPermission")
    private void stopZoeken() {
        try { if (zoeker != null && zoekTerug != null) zoeker.stopScan(zoekTerug); } catch (RuntimeException ignored) { /* al gestopt */ }
        zoeker = null;
        zoekTerug = null;
    }

    private static JSONObject stand(String k, String v) {
        JSONObject o = new JSONObject();
        Plek.zet(o, k, v);
        return o;
    }

    private void stuur(JavaScriptReplyProxy antwoord, String id, JSONObject o) {
        Plek.zet(o, "id", id);
        try {
            antwoord.postMessage(o.toString());
        } catch (IllegalStateException e) {
            // pagina is weg (navigatie): niets te doen
        }
    }
}
