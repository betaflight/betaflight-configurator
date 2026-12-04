package betaflight.app.protocols.tcp;

import android.util.Base64;
import android.util.Log;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.util.Arrays;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicReference;
import java.util.concurrent.locks.ReentrantLock;

/**
 * Capacitor plugin that provides raw TCP socket functionality with thread safety,
 * robust resource management, and comprehensive error handling.
 *
 * Every connection-scoped call takes an optional "link" name (default "main"), so several
 * independent sockets can be open at once, e.g. MSP on one and MAVLink on another.
 * Connection-scoped events carry the link they belong to.
 */
@CapacitorPlugin(name = "BetaflightTcp")
public class BetaflightTcpPlugin extends Plugin {
    private static final String TAG = "BetaflightTcp";

    private static final String DEFAULT_LINK = "main";

    // Error messages
    private static final String ERROR_IP_REQUIRED = "IP address is required";
    private static final String ERROR_INVALID_PORT = "Invalid port number";
    private static final String ERROR_ALREADY_CONNECTED = "Already connected; please disconnect first";
    private static final String ERROR_NOT_CONNECTED = "Not connected to any server";
    private static final String ERROR_DATA_REQUIRED = "Data is required";
    private static final String ERROR_CONNECTION_LOST = "Connection lost";
    private static final String ERROR_CONNECTION_CLOSED = "Connection closed by peer";

    // Connection settings
    private static final int DEFAULT_TIMEOUT_MS = 30_000;
    // The handshake budget, as on the desktop (tcp.rs CONNECT_TIMEOUT): an unreachable host must fail
    // before the caller gives up on it, while this connect still holds the link's socketLock.
    private static final int CONNECT_TIMEOUT_MS = 15_000;
    private static final int MIN_PORT = 1;
    private static final int MAX_PORT = 65535;

    private enum ConnectionState {
        DISCONNECTED,
        CONNECTING,
        CONNECTED,
        DISCONNECTING,
        ERROR
    }

    /** One link's socket, streams, reader thread, state and locks. */
    private static final class Connection {
        final String link;
        final AtomicReference<ConnectionState> state = new AtomicReference<>(ConnectionState.DISCONNECTED);
        final ReentrantLock socketLock = new ReentrantLock();
        final ReentrantLock writerLock = new ReentrantLock();

        Socket socket;
        InputStream input;
        OutputStream output;
        Thread readerThread;
        volatile boolean readerRunning = false;

        Connection(String link) {
            this.link = link;
        }
    }

    private final Map<String, Connection> connections = new ConcurrentHashMap<>();

    private static String linkOf(PluginCall call) {
        String link = call.getString("link");
        return (link == null || link.isEmpty()) ? DEFAULT_LINK : link;
    }

    private Connection connectionFor(String link) {
        return connections.computeIfAbsent(link, Connection::new);
    }

    @PluginMethod
    public void connect(final PluginCall call) {
        call.setKeepAlive(true);
        final String ip = call.getString("ip");

        Integer portObj = call.getInt("port");
        final int port = (portObj != null) ? portObj : -1;

        if (ip == null || ip.isEmpty()) {
            call.reject(ERROR_IP_REQUIRED);
            call.setKeepAlive(false);
            return;
        }

        final Connection conn = connectionFor(linkOf(call));

        if (!conn.state.compareAndSet(ConnectionState.DISCONNECTED, ConnectionState.CONNECTING)) {
            call.reject(ERROR_ALREADY_CONNECTED);
            call.setKeepAlive(false);
            return;
        }

        new Thread(() -> {
            conn.socketLock.lock();
            try {
                conn.socket = new Socket();
                InetSocketAddress address = new InetSocketAddress(ip, port);
                conn.socket.connect(address, CONNECT_TIMEOUT_MS);
                conn.socket.setSoTimeout(DEFAULT_TIMEOUT_MS);

                conn.input = conn.socket.getInputStream();
                conn.output = conn.socket.getOutputStream();

                conn.state.set(ConnectionState.CONNECTED);
                JSObject result = new JSObject();
                result.put("success", true);
                call.resolve(result);
                Log.d(TAG, "[" + conn.link + "] Connected to " + ip + (port != -1 ? (":" + port) : ""));

                startReaderThread(conn);
            } catch (Exception e) {
                conn.state.set(ConnectionState.ERROR);
                closeResourcesInternal(conn);
                conn.state.set(ConnectionState.DISCONNECTED);
                call.reject("Connection failed: " + e.getMessage());
                Log.e(TAG, "[" + conn.link + "] Connection failed", e);
            } finally {
                conn.socketLock.unlock();
                call.setKeepAlive(false);
            }
        }).start();
    }

    @PluginMethod
    public void send(final PluginCall call) {
        String data = call.getString("data");
        if (data == null || data.isEmpty()) {
            call.reject(ERROR_DATA_REQUIRED);
            return;
        }
        final Connection conn = connections.get(linkOf(call));
        if (conn == null || conn.state.get() != ConnectionState.CONNECTED) {
            call.reject(ERROR_NOT_CONNECTED);
            return;
        }
        call.setKeepAlive(true);

        new Thread(() -> {
            conn.writerLock.lock();
            try {
                OutputStream output = conn.output;
                if (output == null || conn.state.get() != ConnectionState.CONNECTED) {
                    call.reject(ERROR_CONNECTION_LOST);
                    return;
                }
                byte[] payload = Base64.decode(data, Base64.NO_WRAP);
                output.write(payload);
                output.flush();

                JSObject result = new JSObject();
                result.put("success", true);
                call.resolve(result);
                Log.d(TAG, "[" + conn.link + "] Sent " + payload.length + " bytes");
            } catch (Exception e) {
                handleCommunicationError(conn, e, "Send failed", call);
            } finally {
                conn.writerLock.unlock();
                call.setKeepAlive(false);
            }
        }).start();
    }

    @PluginMethod
    public void receive(final PluginCall call) {
        // Deprecated by continuous reader (Task 2)
        call.reject("Continuous read active. Listen for 'dataReceived' events instead.");
    }

    @PluginMethod
    public void disconnect(final PluginCall call) {
        final Connection conn = connections.get(linkOf(call));
        ConnectionState current = conn == null ? ConnectionState.DISCONNECTED : conn.state.get();
        if (current == ConnectionState.DISCONNECTED) {
            JSObject result = new JSObject();
            result.put("success", true);
            call.resolve(result);
            return;
        }
        if (!conn.state.compareAndSet(current, ConnectionState.DISCONNECTING)) {
            call.reject("Invalid state for disconnect: " + current);
            return;
        }
        call.setKeepAlive(true);

        new Thread(() -> {
            conn.socketLock.lock();
            try {
                closeResourcesInternal(conn);
                conn.state.set(ConnectionState.DISCONNECTED);
                JSObject result = new JSObject();
                result.put("success", true);
                call.resolve(result);
                Log.d(TAG, "[" + conn.link + "] Disconnected successfully");
            } catch (Exception e) {
                conn.state.set(ConnectionState.ERROR);
                // Ensure cleanup completes even on error
                try {
                    closeResourcesInternal(conn);
                } catch (Exception ce) {
                    Log.e(TAG, "[" + conn.link + "] Cleanup error during disconnect", ce);
                }
                call.reject("Disconnect failed: " + e.getMessage());
                Log.e(TAG, "[" + conn.link + "] Disconnect failed", e);
                // Reset to a clean disconnected state after handling error
                conn.state.set(ConnectionState.DISCONNECTED);
            } finally {
                conn.socketLock.unlock();
                call.setKeepAlive(false);
            }
        }).start();
    }

    @PluginMethod
    public void getStatus(final PluginCall call) {
        Connection conn = connections.get(linkOf(call));
        ConnectionState current = conn == null ? ConnectionState.DISCONNECTED : conn.state.get();
        JSObject result = new JSObject();
        result.put("connected", current == ConnectionState.CONNECTED);
        result.put("state", current.toString());
        call.resolve(result);
    }

    @Override
    protected void handleOnDestroy() {
        for (Connection conn : connections.values()) {
            conn.socketLock.lock();
            try {
                conn.state.set(ConnectionState.DISCONNECTING);
                closeResourcesInternal(conn);
                conn.state.set(ConnectionState.DISCONNECTED);
            } catch (Exception e) {
                Log.e(TAG, "[" + conn.link + "] Error cleaning up resources on destroy", e);
            } finally {
                conn.socketLock.unlock();
            }
        }
        super.handleOnDestroy();
    }

    private void startReaderThread(final Connection conn) {
        if (conn.readerThread != null && conn.readerThread.isAlive()) return;
        conn.readerRunning = true;
        final InputStream input = conn.input;
        conn.readerThread = new Thread(() -> {
            Log.d(TAG, "[" + conn.link + "] Reader thread started");
            try {
                byte[] buf = new byte[4096];
                while (conn.readerRunning && conn.state.get() == ConnectionState.CONNECTED) {
                    int read = input.read(buf);
                    if (read == -1) {
                        notifyDisconnectFromPeer(conn);
                        break;
                    }
                    if (read > 0) {
                        byte[] chunk = Arrays.copyOf(buf, read);
                        String b64 = Base64.encodeToString(chunk, Base64.NO_WRAP);
                        JSObject payload = new JSObject();
                        payload.put("link", conn.link);
                        payload.put("data", b64);
                        notifyListeners("dataReceived", payload);
                    }
                }
            } catch (Exception e) {
                if (conn.readerRunning) {
                    Log.e(TAG, "[" + conn.link + "] Reader thread error", e);
                    JSObject err = new JSObject();
                    err.put("link", conn.link);
                    err.put("error", e.getMessage());
                    notifyListeners("dataReceivedError", err);
                    handleCommunicationError(conn, e, "Receive failed", null);
                }
            } finally {
                Log.d(TAG, "[" + conn.link + "] Reader thread stopped");
            }
        }, "SocketReaderThread-" + conn.link);
        conn.readerThread.start();
    }

    private void notifyDisconnectFromPeer(Connection conn) {
        Log.d(TAG, "[" + conn.link + "] Peer closed connection");
        JSObject evt = new JSObject();
        evt.put("link", conn.link);
        evt.put("reason", "peer_closed");
        notifyListeners("connectionClosed", evt);
        conn.socketLock.lock();
        try {
            conn.state.set(ConnectionState.ERROR);
            closeResourcesInternal(conn);
            conn.state.set(ConnectionState.DISCONNECTED);
        } finally {
            conn.socketLock.unlock();
        }
    }

    private void stopReaderThread(Connection conn) {
        conn.readerRunning = false;
        Thread reader = conn.readerThread;
        if (reader != null) {
            // The reader closes its own connection on EOF or error; it must not wait on itself.
            if (reader != Thread.currentThread()) {
                try {
                    reader.interrupt();
                    reader.join(500);
                } catch (InterruptedException ignored) {}
            }
            conn.readerThread = null;
        }
    }

    private void closeResourcesInternal(Connection conn) {
        stopReaderThread(conn);
        if (conn.input != null) { try { conn.input.close(); } catch (IOException e) { Log.e(TAG, "Error closing input stream", e); } finally { conn.input = null; } }
        if (conn.output != null) { try { conn.output.close(); } catch (IOException e) { Log.e(TAG, "Error closing output stream", e); } finally { conn.output = null; } }
        if (conn.socket != null) { try { conn.socket.close(); } catch (IOException e) { Log.e(TAG, "Error closing socket", e); } finally { conn.socket = null; } }
    }

    private void handleCommunicationError(Connection conn, Exception error, String message, PluginCall call) {
        conn.socketLock.lock();
        try {
            conn.state.set(ConnectionState.ERROR);
            closeResourcesInternal(conn);
            conn.state.set(ConnectionState.DISCONNECTED);

            String fullMsg = message + ": " + (error != null ? error.getMessage() : "unknown error");
            if (call != null) {
                call.reject(fullMsg);
            } else {
                // No PluginCall available (e.g., background reader thread). Log the error.
                Log.e(TAG, "[" + conn.link + "] " + fullMsg, error);
            }
            Log.e(TAG, "[" + conn.link + "] " + message, error);
        } finally {
            conn.socketLock.unlock();
        }
    }

    private String truncateForLog(String data) {
        if (data == null) return "null";
        final int maxLen = 100;
        if (data.length() <= maxLen) return data;
        return data.substring(0, maxLen) + "... (" + data.length() + " chars)";
    }
}
