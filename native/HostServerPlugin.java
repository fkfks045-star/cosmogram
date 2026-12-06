package com.cosmogram.app;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.NetworkInterface;
import java.util.Collections;
import java.util.Enumeration;
import java.util.HashMap;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicInteger;

import fi.iki.elonen.NanoHTTPD;
import fi.iki.elonen.NanoWSD;

/** Встроенный транспорт для режима хоста: WebSocket + загрузка/отдача файлов. Логика сервера работает в JS (host.js). */
@CapacitorPlugin(name = "HostServer")
public class HostServerPlugin extends Plugin {
    private Srv server;
    private final Map<Integer, NanoWSD.WebSocket> conns = new ConcurrentHashMap<>();
    private final Set<String> tokens = Collections.newSetFromMap(new ConcurrentHashMap<String, Boolean>());
    private final AtomicInteger ids = new AtomicInteger();

    private File mediaDir() {
        File d = new File(getContext().getFilesDir(), "media");
        if (!d.exists()) d.mkdirs();
        return d;
    }

    @PluginMethod
    public void start(PluginCall call) {
        int port = call.getInt("port", 8765);
        try {
            if (server != null) server.stop();
            server = new Srv(port);
            server.start(0, false);
            JSObject r = new JSObject();
            r.put("ip", localIp());
            r.put("port", port);
            call.resolve(r);
        } catch (Exception e) {
            call.reject("Не удалось запустить сервер: " + e.getMessage());
        }
    }

    @PluginMethod
    public void stop(PluginCall call) {
        if (server != null) { server.stop(); server = null; }
        conns.clear();
        call.resolve();
    }

    @PluginMethod
    public void getIp(PluginCall call) {
        JSObject r = new JSObject();
        r.put("ip", localIp());
        call.resolve(r);
    }

    @PluginMethod
    public void setTokens(PluginCall call) {
        tokens.clear();
        JSArray a = call.getArray("tokens");
        if (a != null) {
            for (int i = 0; i < a.length(); i++) {
                try { tokens.add(a.getString(i)); } catch (Exception ignored) {}
            }
        }
        call.resolve();
    }

    @PluginMethod
    public void allowToken(PluginCall call) {
        String t = call.getString("token");
        if (t != null) tokens.add(t);
        call.resolve();
    }

    @PluginMethod
    public void send(PluginCall call) {
        Integer cid = call.getInt("cid");
        String data = call.getString("data");
        NanoWSD.WebSocket ws = cid == null ? null : conns.get(cid);
        if (ws != null && data != null) {
            try { ws.send(data); } catch (IOException ignored) {}
        }
        call.resolve();
    }

    private String localIp() {
        try {
            Enumeration<NetworkInterface> en = NetworkInterface.getNetworkInterfaces();
            String fallback = "";
            while (en.hasMoreElements()) {
                NetworkInterface ni = en.nextElement();
                if (!ni.isUp() || ni.isLoopback()) continue;
                Enumeration<InetAddress> ad = ni.getInetAddresses();
                while (ad.hasMoreElements()) {
                    InetAddress a = ad.nextElement();
                    if (a instanceof Inet4Address && a.isSiteLocalAddress()) {
                        String n = ni.getName();
                        if (n.startsWith("wlan") || n.startsWith("ap") || n.startsWith("swlan")) return a.getHostAddress();
                        fallback = a.getHostAddress();
                    }
                }
            }
            return fallback;
        } catch (Exception e) {
            return "";
        }
    }

    private class Conn extends NanoWSD.WebSocket {
        private final int cid = ids.incrementAndGet();

        Conn(NanoHTTPD.IHTTPSession s) { super(s); }

        @Override protected void onOpen() {
            conns.put(cid, this);
            JSObject o = new JSObject();
            o.put("cid", cid);
            notifyListeners("open", o);
        }

        @Override protected void onClose(NanoWSD.WebSocketFrame.CloseCode code, String reason, boolean remote) {
            conns.remove(cid);
            JSObject o = new JSObject();
            o.put("cid", cid);
            notifyListeners("close", o);
        }

        @Override protected void onMessage(NanoWSD.WebSocketFrame frame) {
            JSObject o = new JSObject();
            o.put("cid", cid);
            o.put("data", frame.getTextPayload());
            notifyListeners("message", o);
        }

        @Override protected void onPong(NanoWSD.WebSocketFrame pong) {}

        @Override protected void onException(IOException e) {}
    }

    private class Srv extends NanoWSD {
        Srv(int port) { super(port); }

        @Override protected WebSocket openWebSocket(IHTTPSession handshake) { return new Conn(handshake); }

        private Response cors(Response r) {
            r.addHeader("Access-Control-Allow-Origin", "*");
            r.addHeader("Access-Control-Allow-Headers", "Authorization, Content-Type");
            r.addHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
            return r;
        }

        private Response text(Response.IStatus st, String mime, String body) {
            return cors(newFixedLengthResponse(st, mime, body));
        }

        @Override protected Response serveHttp(IHTTPSession s) {
            String uri = s.getUri();
            Method m = s.getMethod();
            if (m == Method.OPTIONS) return text(Response.Status.NO_CONTENT, "text/plain", "");
            if (uri.equals("/") || uri.equals("/health")) return text(Response.Status.OK, "text/plain; charset=utf-8", "cosmogram host OK");
            if (m == Method.GET && uri.startsWith("/media/")) {
                String id = uri.substring(7);
                if (!id.matches("[a-f0-9]{32}")) return text(Response.Status.NOT_FOUND, "text/plain", "not found");
                try {
                    File f = new File(mediaDir(), id);
                    File mf = new File(mediaDir(), id + ".json");
                    if (!f.exists() || !mf.exists()) return text(Response.Status.NOT_FOUND, "text/plain", "not found");
                    JSONObject meta = new JSONObject(new String(readAll(new FileInputStream(mf)), "UTF-8"));
                    String mime = meta.optString("mime", "application/octet-stream");
                    boolean safe = mime.matches("^(image/(jpeg|png|webp|gif)|video/(mp4|webm)|audio/(mpeg|ogg|mp4))$");
                    Response r = newChunkedResponse(Response.Status.OK, safe ? mime : "application/octet-stream", new FileInputStream(f));
                    if (!safe) r.addHeader("Content-Disposition", "attachment; filename=\"" + meta.optString("name", "file").replace("\"", "") + "\"");
                    r.addHeader("X-Content-Type-Options", "nosniff");
                    return cors(r);
                } catch (Exception e) {
                    return text(Response.Status.INTERNAL_ERROR, "text/plain", "error");
                }
            }
            if (m == Method.POST && uri.equals("/upload")) {
                String auth = s.getHeaders().get("authorization");
                String tok = auth == null ? "" : auth.replaceFirst("^Bearer ", "");
                if (!tokens.contains(tok)) return text(Response.Status.UNAUTHORIZED, "application/json", "{\"error\":\"Не авторизован\"}");
                try {
                    String cl = s.getHeaders().get("content-length");
                    int len = cl == null ? 0 : Integer.parseInt(cl);
                    if (len <= 0 || len > 14000000) throw new IOException("size");
                    byte[] body = new byte[len];
                    InputStream in = s.getInputStream();
                    int off = 0;
                    while (off < len) { int n = in.read(body, off, len - off); if (n < 0) break; off += n; }
                    JSONObject j = new JSONObject(new String(body, 0, off, "UTF-8"));
                    String data = j.getString("data");
                    int comma = data.indexOf(',');
                    if (!data.startsWith("data:") || comma < 0) throw new IOException("data");
                    String head = data.substring(5, comma);
                    String mime = head.replace(";base64", "");
                    byte[] raw = android.util.Base64.decode(data.substring(comma + 1), android.util.Base64.DEFAULT);
                    if (raw.length > 10000000) throw new IOException("size");
                    String id = UUID.randomUUID().toString().replace("-", "");
                    FileOutputStream fo = new FileOutputStream(new File(mediaDir(), id));
                    fo.write(raw); fo.close();
                    JSONObject meta = new JSONObject();
                    meta.put("mime", mime.isEmpty() ? "application/octet-stream" : mime);
                    meta.put("name", j.optString("name", "file"));
                    FileOutputStream fm = new FileOutputStream(new File(mediaDir(), id + ".json"));
                    fm.write(meta.toString().getBytes("UTF-8")); fm.close();
                    return text(Response.Status.OK, "application/json", "{\"url\":\"/media/" + id + "\"}");
                } catch (Exception e) {
                    return text(Response.Status.BAD_REQUEST, "application/json", "{\"error\":\"Некорректный файл (макс. 10 МБ)\"}");
                }
            }
            return text(Response.Status.NOT_FOUND, "text/plain", "not found");
        }
    }

    private static byte[] readAll(InputStream in) throws IOException {
        ByteArrayOutputStream b = new ByteArrayOutputStream();
        byte[] buf = new byte[8192];
        int n;
        while ((n = in.read(buf)) > 0) b.write(buf, 0, n);
        in.close();
        return b.toByteArray();
    }
}
