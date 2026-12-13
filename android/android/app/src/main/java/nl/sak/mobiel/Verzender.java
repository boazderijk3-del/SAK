package nl.sak.mobiel;

import android.content.Context;
import android.net.Uri;
import android.webkit.CookieManager;
import com.getcapacitor.CapConfig;
import java.io.IOException;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import org.json.JSONObject;

/**
 * Een verzoek naar de eigen server, vanuit de app zelf (de noodknop: de pagina kan
 * dan stil liggen). Met dezelfde sessie als de pagina: het cookie uit de WebView.
 */
final class Verzender {

    private Verzender() {}

    /** https://host[:poort] uit server.url in capacitor.config.json; null als die er niet is. */
    static String oorsprong(Context c) {
        String url = CapConfig.loadDefault(c).getServerUrl();
        if (url == null) return null;
        Uri u = Uri.parse(url);
        if (u.getScheme() == null || u.getHost() == null) return null;
        return u.getScheme() + "://" + u.getHost() + (u.getPort() > 0 ? ":" + u.getPort() : "");
    }

    /** POST met JSON. Geeft de HTTP-status; IOException bij geen verbinding. Niet op de hoofdthread. */
    static int post(Context c, String pad, JSONObject body, long getiktMs) throws IOException {
        String basis = oorsprong(c);
        if (basis == null) throw new IOException("geen server");
        HttpURLConnection v = (HttpURLConnection) new URL(basis + pad).openConnection();
        try {
            v.setRequestMethod("POST");
            v.setConnectTimeout(10_000);
            v.setReadTimeout(15_000);
            v.setDoOutput(true);
            v.setRequestProperty("Content-Type", "application/json");
            // Zoals wachtrij.ts: het moment van de druk, en wanneer hij werkelijk de deur uit ging.
            v.setRequestProperty("X-Getikt", Plek.iso(getiktMs));
            v.setRequestProperty("X-Verstuurd", Plek.iso(System.currentTimeMillis()));
            String koekje = CookieManager.getInstance().getCookie(basis);
            if (koekje != null) v.setRequestProperty("Cookie", koekje);
            byte[] b = body.toString().getBytes(StandardCharsets.UTF_8);
            try (OutputStream uit = v.getOutputStream()) { uit.write(b); }
            return v.getResponseCode();
        } finally {
            v.disconnect();
        }
    }
}
