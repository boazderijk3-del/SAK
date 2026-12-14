package nl.sak.mobiel;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothManager;
import android.bluetooth.le.BluetoothLeScanner;
import android.bluetooth.le.ScanCallback;
import android.bluetooth.le.ScanFilter;
import android.bluetooth.le.ScanRecord;
import android.bluetooth.le.ScanResult;
import android.bluetooth.le.ScanSettings;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.ParcelUuid;
import android.os.PowerManager;
import android.os.SystemClock;
import android.os.VibrationEffect;
import android.os.Vibrator;
import androidx.core.app.NotificationCompat;
import androidx.core.app.ServiceCompat;
import androidx.core.content.ContextCompat;
import java.io.IOException;
import java.text.SimpleDateFormat;
import java.util.Collections;
import java.util.Date;
import java.util.Locale;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONObject;

/**
 * Luistert naar de Bluetooth-noodknop, ook met het scherm uit en de app dicht
 * (Boaz 13-12-2026; docs/noodknop.md). Een dienst op de voorgrond met een vaste
 * melding: anders legt Android hem stil.
 *
 * Bij een druk:
 *  1. kort trillen: de telefoon heeft hem gehoord;
 *  2. meteen GPS en luchtdruk gaan meten;
 *  3. de hulpvraag zelf versturen (de app, niet de pagina), opnieuw tot hij binnen is,
 *     altijd met hetzelfde id, zodat het één melding blijft;
 *  4. lang dubbel trillen: de meldkamer heeft hem;
 *  5. de plek erachteraan, zoals de pagina dat doet.
 * De hulpvraag wacht nooit op GPS.
 *
 * Een storing is geen stilte (regel 2): Bluetooth uit, knop lang niet gehoord,
 * of versturen mislukt staat in de vaste melding.
 */
public class NoodknopDienst extends Service {

    static volatile boolean draait = false;
    /** Tot dit moment (ms, wandklok) verstuurt een druk niets: proef vanuit de app. */
    static volatile long proefTot = 0;

    private static final String KANAAL = "noodknop", KANAAL_ALARM = "noodknop-alarm";
    private static final int MELDING = 7101, MELDING_ALARM = 7102;
    /** De knop stuurt elke 15 min een teken van leven (batterij). Zo lang stil = goud in de melding. */
    private static final long STIL_MS = 40 * 60_000L;
    /** Dezelfde druk komt ~1,5 s lang een paar keer binnen; daarna telt hij als nieuw. */
    private static final long DUBBEL_MS = 5_000;
    /** Zo lang proberen we de hulpvraag te versturen. Daarna: portofoon (staat in de melding). */
    private static final long OPGEVEN_MS = 15 * 60_000L;

    private final Handler hoofd = new Handler(Looper.getMainLooper());
    private final ExecutorService werk = Executors.newSingleThreadExecutor();
    private BluetoothLeScanner scanner;
    private String regel = "Luistert naar je noodknop";
    private boolean regelGoud = false;

    @Override
    public IBinder onBind(Intent i) { return null; }

    @Override
    public void onCreate() {
        super.onCreate();
        kanalen();
        registerReceiver(bluetooth, new IntentFilter(BluetoothAdapter.ACTION_STATE_CHANGED));
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        int soorten = ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE;
        // Met locatie erbij mag de dienst GPS lezen terwijl de app dicht is.
        if (Plek.mag(this)) soorten |= ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION;
        try {
            ServiceCompat.startForeground(this, MELDING, vasteMelding(), Build.VERSION.SDK_INT >= 29 ? soorten : 0);
        } catch (RuntimeException e) {
            // Geen recht (meer) om te starten, bv. vanaf de achtergrond: niets beloven wat niet werkt.
            stopSelf();
            return START_NOT_STICKY;
        }
        draait = true;
        scan(true);
        hoofd.removeCallbacks(controle);
        hoofd.postDelayed(controle, 60_000);
        return START_STICKY;
    }

    @Override
    public void onDestroy() {
        draait = false;
        scan(false);
        hoofd.removeCallbacksAndMessages(null);
        try { unregisterReceiver(bluetooth); } catch (IllegalArgumentException ignored) { /* al weg */ }
        werk.shutdown();
        super.onDestroy();
    }

    // ------------------------------------------------------------ luisteren

    static boolean bluetoothAan(Context c) {
        BluetoothManager bm = (BluetoothManager) c.getSystemService(Context.BLUETOOTH_SERVICE);
        BluetoothAdapter a = bm == null ? null : bm.getAdapter();
        return a != null && a.isEnabled();
    }

    @SuppressLint("MissingPermission")
    private void scan(boolean aan) {
        BluetoothManager bm = (BluetoothManager) getSystemService(Context.BLUETOOTH_SERVICE);
        BluetoothAdapter a = bm == null ? null : bm.getAdapter();
        try {
            if (scanner != null) { scanner.stopScan(ontvanger); scanner = null; }
            if (!aan) return;
            String adres = Noodknop.adres(this);
            if (a == null || !a.isEnabled() || adres == null || !Noodknop.magScannen(this)) {
                zetRegel(a == null ? "Deze telefoon heeft geen Bluetooth" : !a.isEnabled()
                    ? "Bluetooth staat uit: je noodknop werkt niet" : "Geen toestemming voor Bluetooth: open SAK", true);
                return;
            }
            scanner = a.getBluetoothLeScanner();
            if (scanner == null) return;
            // Met een filter op het adres blijft Android scannen met het scherm uit.
            ScanFilter filter = new ScanFilter.Builder().setDeviceAddress(adres).build();
            ScanSettings instelling = new ScanSettings.Builder()
                .setScanMode(ScanSettings.SCAN_MODE_LOW_LATENCY)   // een druk duurt ~1,5 s: niet missen
                .setCallbackType(ScanSettings.CALLBACK_TYPE_ALL_MATCHES)
                .setReportDelay(0).build();
            scanner.startScan(Collections.singletonList(filter), instelling, ontvanger);
            zetRegel(gehoordTekst(), false);
        } catch (SecurityException | IllegalStateException e) {
            zetRegel("Noodknop luistert niet: open SAK", true);
        }
    }

    private final ScanCallback ontvanger = new ScanCallback() {
        @Override
        public void onScanResult(int soort, ScanResult r) { verwerk(r); }

        @Override
        public void onScanFailed(int code) {
            zetRegel("Noodknop luistert niet (fout " + code + "): open SAK", true);
        }
    };

    private final BroadcastReceiver bluetooth = new BroadcastReceiver() {
        @Override
        public void onReceive(Context c, Intent i) {
            int s = i.getIntExtra(BluetoothAdapter.EXTRA_STATE, -1);
            if (s == BluetoothAdapter.STATE_ON || s == BluetoothAdapter.STATE_OFF) scan(true);
        }
    };

    /** Elke minuut: lang niets gehoord van de knop? Dat zegt de melding (goud). */
    private final Runnable controle = new Runnable() {
        @Override
        public void run() {
            long gehoord = Noodknop.prefs(NoodknopDienst.this).getLong("gehoord", 0);
            if (bluetoothAan(NoodknopDienst.this) && scanner != null)
                zetRegel(gehoordTekst(), gehoord == 0 || System.currentTimeMillis() - gehoord > STIL_MS);
            hoofd.postDelayed(this, 60_000);
        }
    };

    private String gehoordTekst() {
        long g = Noodknop.prefs(this).getLong("gehoord", 0);
        if (g == 0) return "Luistert naar je noodknop · nog niets gehoord: druk één keer om te testen";
        if (System.currentTimeMillis() - g > STIL_MS) return "Noodknop niet gehoord sinds " + klok(g) + ": batterij of te ver weg?";
        return "Luistert naar je noodknop · gehoord " + klok(g);
    }

    private void verwerk(ScanResult r) {
        ScanRecord rec = r.getScanRecord();
        byte[] data = rec == null ? null : rec.getServiceData(ParcelUuid.fromString(Noodknop.FCD2));
        if (data == null) return;
        BtHome.Pakket p;
        try {
            p = BtHome.lees(data, r.getDevice().getAddress(), Noodknop.sleutel(this));
        } catch (BtHome.Fout f) {
            // Iemand anders, of een vervalste druk: niets doen, wel laten zien als de sleutel niet klopt.
            if ("sleutel-fout".equals(f.reden) || "sleutel-nodig".equals(f.reden))
                zetRegel("Noodknop gehoord, maar de sleutel klopt niet: koppel opnieuw", true);
            return;
        }
        SharedPreferences pr = Noodknop.prefs(this);
        long nu = System.currentTimeMillis();
        long nuMono = SystemClock.elapsedRealtime();
        // Opnieuw afspelen van een opgenomen druk: de teller moet oplopen (alleen versleuteld te controleren).
        // Gelijk: dezelfde uitzending nog een keer (een druk komt ~1,5 s lang binnen).
        if (p.versleuteld) {
            if (p.teller <= pr.getLong("teller", -1)) return;
            pr.edit().putLong("teller", p.teller).apply();
        }
        if (p.pakketId >= 0) {
            if (p.pakketId == pr.getInt("pakket", -1) && nuMono - pr.getLong("pakketMono", 0) < DUBBEL_MS) return;
            pr.edit().putInt("pakket", p.pakketId).putLong("pakketMono", nuMono).apply();
        }
        SharedPreferences.Editor e = pr.edit().putLong("gehoord", nu);
        if (p.batterij >= 0) e.putInt("batterij", p.batterij);
        e.apply();

        int knop = p.eersteKnop();
        if (knop < 1 || knop > Noodknop.KNOPPEN.length) { zetRegel(gehoordTekst(), false); return; }
        if (nu < proefTot) {
            tril(new long[] { 0, 120 });
            bewaarLaatst(knop, nu, "proef", "Proef: " + Noodknop.NAMEN[knop - 1] + " gehoord, niets verstuurd");
            zetRegel("Proef: " + Noodknop.NAMEN[knop - 1] + " gehoord " + klok(nu) + ", niets verstuurd", false);
            return;
        }
        alarm(knop, nu);
    }

    // ------------------------------------------------------------ alarm

    private void alarm(int knop, long getikt) {
        String naam = Noodknop.NAMEN[knop - 1], soort = Noodknop.KNOPPEN[knop - 1];
        tril(new long[] { 0, 150 });   // gehoord
        PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
        PowerManager.WakeLock wl = pm == null ? null : pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "sak:noodknop");
        if (wl != null) wl.acquire(OPGEVEN_MS + 60_000);
        String id = UUID.randomUUID().toString();
        bewaarLaatst(knop, getikt, "versturen", naam + ": versturen…");
        alarmMelding(naam + ": versturen…", "Gedrukt " + klok(getikt) + ". Blijft proberen tot de meldkamer hem heeft.", false);

        // Meten begint nu, op de hoofdthread; versturen wacht er niet op.
        final JSONObject plek = new JSONObject();
        final boolean[] gemeten = { false, false };   // gps, luchtdruk
        final Object slot = new Object();
        Plek.gps(this, 15_000, g -> { synchronized (slot) { kopieer(g, plek); gemeten[0] = true; slot.notifyAll(); } });
        Plek.luchtdruk(this, l -> { synchronized (slot) { kopieer(l, plek); gemeten[1] = true; slot.notifyAll(); } });

        werk.execute(() -> {
            try {
                JSONObject hulp = new JSONObject();
                Plek.zet(hulp, "id", id);
                Plek.zet(hulp, "knop", soort);
                Plek.zet(hulp, "via", "noodknop");
                int status = stuurTotBinnen("/api/mobiel/hulp", hulp, getikt);
                if (status >= 200 && status < 300) {
                    tril(new long[] { 0, 400, 150, 400 });   // de meldkamer heeft hem
                    bewaarLaatst(knop, getikt, "verstuurd", naam + " verstuurd " + klok(System.currentTimeMillis()));
                    alarmMelding(naam + " is bij de meldkamer", "Gedrukt " + klok(getikt) + ", binnen " + klok(System.currentTimeMillis()) + ".", false);
                } else {
                    String waarom = status == 401 ? "log opnieuw in in SAK" : status == 403 ? "je hebt nog geen rol"
                        : status == -1 ? "geen verbinding" : "geweigerd (" + status + ")";
                    tril(new long[] { 0, 1000, 200, 1000, 200, 1000 });
                    bewaarLaatst(knop, getikt, "mislukt", naam + " NIET verstuurd: " + waarom);
                    alarmMelding(naam + " NIET verstuurd", "Gebruik je portofoon. Reden: " + waarom + ".", true);
                    return;
                }
                // De plek: wachten tot beide metingen klaar zijn (GPS hooguit ~15 s).
                synchronized (slot) {
                    long tot = SystemClock.elapsedRealtime() + 20_000;
                    while (!(gemeten[0] && gemeten[1]) && SystemClock.elapsedRealtime() < tot)
                        slot.wait(Math.max(1, tot - SystemClock.elapsedRealtime()));
                }
                JSONObject pos;
                synchronized (slot) { pos = new JSONObject(plek.toString()); }
                if (!pos.has("gps") && !pos.has("gpsFout")) Plek.zet(pos, "gpsFout", "geen-fix");
                Plek.zet(pos, "bron", "noodknop");
                stuurTotBinnen("/api/mobiel/hulp/" + id + "/positie", pos, getikt);
            } catch (InterruptedException | org.json.JSONException ignored) {
                // dienst gestopt
            } finally {
                if (wl != null && wl.isHeld()) wl.release();
            }
        });
    }

    /** Opnieuw tot binnen (2xx) of geweigerd (4xx). -1: na OPGEVEN_MS nog geen verbinding. */
    private int stuurTotBinnen(String pad, JSONObject body, long getikt) throws InterruptedException {
        long start = SystemClock.elapsedRealtime(), wacht = 1000;
        while (SystemClock.elapsedRealtime() - start < OPGEVEN_MS) {
            try {
                int s = Verzender.post(this, pad, body, getikt);
                if (s < 500) return s;
            } catch (IOException ignored) { /* geen bereik: straks opnieuw */ }
            Thread.sleep(wacht);
            wacht = Math.min(wacht * 2, 15_000);
        }
        return -1;
    }

    private static void kopieer(JSONObject van, JSONObject naar) {
        java.util.Iterator<String> k = van.keys();
        while (k.hasNext()) { String s = k.next(); Plek.zet(naar, s, van.opt(s)); }
    }

    private void bewaarLaatst(int knop, long tijd, String stand, String tekst) {
        JSONObject l = new JSONObject();
        Plek.zet(l, "knop", Noodknop.KNOPPEN[knop - 1]);
        Plek.zet(l, "naam", Noodknop.NAMEN[knop - 1]);
        Plek.zet(l, "tijd", tijd);
        Plek.zet(l, "stand", stand);
        Plek.zet(l, "tekst", tekst);
        Noodknop.prefs(this).edit().putString("laatst", l.toString()).apply();
    }

    // ------------------------------------------------------------ meldingen en trillen

    private void kanalen() {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager nm = getSystemService(NotificationManager.class);
        NotificationChannel vast = new NotificationChannel(KANAAL, "Noodknop luistert", NotificationManager.IMPORTANCE_LOW);
        vast.setDescription("Vaste melding zolang SAK naar je Bluetooth-noodknop luistert");
        nm.createNotificationChannel(vast);
        NotificationChannel alarm = new NotificationChannel(KANAAL_ALARM, "Noodknop gedrukt", NotificationManager.IMPORTANCE_HIGH);
        alarm.setDescription("Of je noodoproep bij de meldkamer is aangekomen");
        nm.createNotificationChannel(alarm);
    }

    private PendingIntent openApp() {
        Intent i = new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return PendingIntent.getActivity(this, 0, i, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    private Notification vasteMelding() {
        return new NotificationCompat.Builder(this, KANAAL)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle(regelGoud ? "Noodknop: let op" : "Noodknop staat aan")
            .setContentText(regel)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(regel))
            .setOngoing(true).setOnlyAlertOnce(true).setContentIntent(openApp())
            .setColor(regelGoud ? 0xfff2b33d : 0xff4fd18b).setColorized(false)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .build();
    }

    private void zetRegel(String tekst, boolean goud) {
        hoofd.post(() -> {
            if (tekst.equals(regel) && goud == regelGoud) return;
            regel = tekst;
            regelGoud = goud;
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null && draait) nm.notify(MELDING, vasteMelding());
        });
    }

    private void alarmMelding(String titel, String tekst, boolean fout) {
        if (Build.VERSION.SDK_INT >= 33 && !Noodknop.heeft(this, Manifest.permission.POST_NOTIFICATIONS)) return;
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        nm.notify(MELDING_ALARM, new NotificationCompat.Builder(this, KANAAL_ALARM)
            .setSmallIcon(R.mipmap.ic_launcher)
            .setContentTitle(titel).setContentText(tekst)
            .setStyle(new NotificationCompat.BigTextStyle().bigText(tekst))
            .setColor(fout ? 0xffff5f57 : 0xff4fd18b)
            .setPriority(NotificationCompat.PRIORITY_HIGH).setCategory(NotificationCompat.CATEGORY_ALARM)
            .setContentIntent(openApp()).setAutoCancel(true)
            // Geen geluid: discreet (Boaz). Trillen doet de dienst zelf, met een eigen patroon.
            .setSilent(true)
            .build());
    }

    @SuppressWarnings("deprecation")
    private void tril(long[] patroon) {
        Vibrator v = (Vibrator) getSystemService(Context.VIBRATOR_SERVICE);
        if (v == null || !v.hasVibrator()) return;
        if (Build.VERSION.SDK_INT >= 26) v.vibrate(VibrationEffect.createWaveform(patroon, -1));
        else v.vibrate(patroon, -1);
    }

    private static String klok(long ms) {
        return new SimpleDateFormat("HH:mm:ss", new Locale("nl", "NL")).format(new Date(ms));
    }
}
