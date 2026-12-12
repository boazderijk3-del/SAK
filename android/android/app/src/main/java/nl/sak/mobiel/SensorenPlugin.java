package nl.sak.mobiel;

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
        try {
            JSONObject vraag = new JSONObject(m.getData());
            if (!"luchtdruk".equals(vraag.optString("vraag"))) return;
            id = vraag.optString("id");
        } catch (JSONException e) {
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
}
