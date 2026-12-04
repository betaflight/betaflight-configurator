package betaflight.app.protocols.serial;

import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.hardware.usb.UsbDevice;
import android.hardware.usb.UsbDeviceConnection;
import android.hardware.usb.UsbManager;
import android.os.Build;
import android.util.Log;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.hoho.android.usbserial.driver.UsbSerialDriver;
import com.hoho.android.usbserial.driver.UsbSerialPort;
import com.hoho.android.usbserial.driver.UsbSerialProber;
import com.hoho.android.usbserial.util.SerialInputOutputManager;

import org.json.JSONException;

import java.io.IOException;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Capacitor plugin for USB Serial communication
 * Designed specifically for Betaflight App with binary protocol support (MSP)
 *
 * Features:
 * - Automatic USB device permission handling
 * - Support for multiple USB-to-serial chipsets (FTDI, CP210x, CH34x, PL2303, etc.)
 * - Binary data transmission using hex string encoding
 * - Real-time data reception via event listeners
 * - Device attach/detach detection
 * - Several independent connections at once, each named by an optional "link"
 *   (default "main"); a USB device can be open on only one link at a time
 */
@CapacitorPlugin(
    name = "BetaflightSerial",
    permissions = {
        @Permission(strings = {}, alias = "usb")
    }
)
public class BetaflightSerialPlugin extends Plugin {
    // Hold a static reference for forwarding permission callbacks from an explicit BroadcastReceiver
    private static java.lang.ref.WeakReference<BetaflightSerialPlugin> sInstance = new java.lang.ref.WeakReference<>(null);
    private static final String TAG = "BetaflightSerial";
    private static final String ACTION_USB_PERMISSION = "com.betaflight.USB_PERMISSION";
    private static final int WRITE_WAIT_MILLIS = 2000;
    private static final int READ_WAIT_MILLIS = 2000;
    private static final String DEFAULT_LINK = "main";

    /** One link's open USB device, serial port and reader. */
    private static final class Connection {
        final String link;
        final UsbSerialDriver driver;
        final UsbDeviceConnection usbConnection;
        final UsbSerialPort serialPort;
        SerialInputOutputManager ioManager;

        Connection(String link, UsbSerialDriver driver, UsbDeviceConnection usbConnection, UsbSerialPort serialPort) {
            this.link = link;
            this.driver = driver;
            this.usbConnection = usbConnection;
            this.serialPort = serialPort;
        }
    }

    private UsbManager usbManager;
    private final Map<String, Connection> connections = new ConcurrentHashMap<>();
    // Serialises opening against closing, so two links cannot claim the same device at once.
    private final Object connectionLock = new Object();

    private final Map<String, UsbDevice> permissionRequestedDevices = new HashMap<>();
    private PluginCall pendingPermissionCall;

    private final BroadcastReceiver usbReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            String action = intent.getAction();

            if (ACTION_USB_PERMISSION.equals(action)) {
                handlePermissionResult(intent);
            } else if (UsbManager.ACTION_USB_DEVICE_ATTACHED.equals(action)) {
                handleDeviceAttached(intent);
            } else if (UsbManager.ACTION_USB_DEVICE_DETACHED.equals(action)) {
                handleDeviceDetached(intent);
            }
        }
    };

    @Override
    public void load() {
        super.load();
        sInstance = new java.lang.ref.WeakReference<>(this);
        usbManager = (UsbManager) getContext().getSystemService(Context.USB_SERVICE);

        // Register USB broadcast receivers
        IntentFilter filter = new IntentFilter();
        filter.addAction(ACTION_USB_PERMISSION);
        filter.addAction(UsbManager.ACTION_USB_DEVICE_ATTACHED);
        filter.addAction(UsbManager.ACTION_USB_DEVICE_DETACHED);

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            getContext().registerReceiver(usbReceiver, filter, Context.RECEIVER_NOT_EXPORTED);
        } else {
            getContext().registerReceiver(usbReceiver, filter);
        }

        Log.d(TAG, "BetaflightSerial plugin loaded");
    }

    @Override
    protected void handleOnDestroy() {
        try {
            for (Connection conn : connections.values()) {
                closeConnection(conn, null);
            }
            getContext().unregisterReceiver(usbReceiver);
        } catch (Exception e) {
            Log.e(TAG, "Error in handleOnDestroy", e);
        }
        super.handleOnDestroy();
    }

    /**
     * Request permission to access USB devices
     * Shows permission dialog for each device that needs permission
     */
    @PluginMethod
    public void requestPermission(PluginCall call) {
        try {
            if (pendingPermissionCall != null) {
                call.reject("Another permission request is already in progress");
                return;
            }

            List<UsbSerialDriver> availableDrivers = UsbSerialProber.getDefaultProber().findAllDrivers(usbManager);

            if (availableDrivers.isEmpty()) {
                JSObject result = new JSObject();
                result.put("devices", new JSArray());
                call.resolve(result);
                return;
            }

            List<UsbDevice> devicesNeedingPermission = new ArrayList<>();
            for (UsbSerialDriver driver : availableDrivers) {
                UsbDevice device = driver.getDevice();
                if (!usbManager.hasPermission(device)) {
                    devicesNeedingPermission.add(device);
                }
            }

            if (devicesNeedingPermission.isEmpty()) {
                resolveWithDeviceList(call);
                return;
            }

            pendingPermissionCall = call;
            permissionRequestedDevices.clear();

            for (UsbDevice device : devicesNeedingPermission) {
                String deviceKey = getDeviceKey(device);
                permissionRequestedDevices.put(deviceKey, device);

                // Create fully explicit broadcast intent with component
                Intent permissionAction = new Intent(ACTION_USB_PERMISSION);
                permissionAction.setComponent(new android.content.ComponentName(
                    getContext(),
                    UsbPermissionReceiver.class
                ));
                permissionAction.putExtra(UsbManager.EXTRA_DEVICE, device);

                int requestCode = device.getDeviceId();
                int flags;

                if (Build.VERSION.SDK_INT >= 34) { // Android 14+ (U / API 34)
                    // Android 14+ requires IMMUTABLE for explicit intents
                    flags = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE;
                } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    // Android 12-13 requires MUTABLE for UsbManager
                    flags = PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_MUTABLE;
                } else {
                    flags = PendingIntent.FLAG_UPDATE_CURRENT;
                }

                PendingIntent permissionIntent = PendingIntent.getBroadcast(
                    getContext(),
                    requestCode,
                    permissionAction,
                    flags
                );

                usbManager.requestPermission(device, permissionIntent);
                Log.d(TAG, "Requested permission for device: " + deviceKey);
            }
        } catch (Exception e) {
            Log.e(TAG, "Error requesting permission", e);
            pendingPermissionCall = null;
            permissionRequestedDevices.clear();
            call.reject("Failed to request permission: " + e.getMessage());
        }
    }

    /**
     * Get list of USB devices that have been granted permission
     */
    @PluginMethod
    public void getDevices(PluginCall call) {
        resolveWithDeviceList(call);
    }

    /**
     * Connect to a USB serial device
     */
    @PluginMethod
    public void connect(PluginCall call) {
        final String link = linkOf(call);
        try {
            String deviceId = call.getString("deviceId");
            if (deviceId == null) {
                call.reject("deviceId is required");
                return;
            }

            int baudRate = call.getInt("baudRate", 115200);
            int dataBits = call.getInt("dataBits", 8);
            int stopBits = call.getInt("stopBits", UsbSerialPort.STOPBITS_1);
            int parity = parseParity(call.getString("parity", "none"));

            synchronized (connectionLock) {
                for (Connection other : connections.values()) {
                    if (!other.link.equals(link) && getDeviceKey(other.driver.getDevice()).equals(deviceId)) {
                        call.reject("Device " + deviceId + " is already open on link '" + other.link + "'");
                        return;
                    }
                }

                // Close this link's existing connection if any
                Connection existing = connections.get(link);
                if (existing != null) {
                    closeConnection(existing, null);
                }

                // Find the device
                List<UsbSerialDriver> availableDrivers = UsbSerialProber.getDefaultProber().findAllDrivers(usbManager);
                UsbSerialDriver targetDriver = null;

                for (UsbSerialDriver driver : availableDrivers) {
                    UsbDevice device = driver.getDevice();
                    if (getDeviceKey(device).equals(deviceId)) {
                        if (!usbManager.hasPermission(device)) {
                            call.reject("Permission not granted for device: " + deviceId);
                            return;
                        }
                        targetDriver = driver;
                        break;
                    }
                }

                if (targetDriver == null) {
                    call.reject("Device not found: " + deviceId);
                    return;
                }

                // Get the first port (most devices have only one port)
                List<UsbSerialPort> ports = targetDriver.getPorts();
                if (ports.isEmpty()) {
                    call.reject("No serial ports available on device: " + deviceId);
                    return;
                }

                // Open connection
                UsbDeviceConnection usbConnection = usbManager.openDevice(targetDriver.getDevice());
                if (usbConnection == null) {
                    call.reject("Failed to open device connection");
                    return;
                }

                Connection conn = new Connection(link, targetDriver, usbConnection, ports.get(0));
                connections.put(link, conn);
                try {
                    conn.serialPort.open(usbConnection);
                    conn.serialPort.setParameters(baudRate, dataBits, stopBits, parity);

                    // Start I/O manager for reading data
                    conn.ioManager = new SerialInputOutputManager(conn.serialPort, ioListenerFor(conn));
                    conn.ioManager.start();
                } catch (IOException e) {
                    Log.e(TAG, "[" + link + "] Error connecting to device", e);
                    closeConnection(conn, null);
                    JSObject result = new JSObject();
                    result.put("success", false);
                    result.put("error", e.getMessage());
                    call.resolve(result);
                    return;
                }
            }

            Log.d(TAG, "[" + link + "] Connected to device: " + deviceId + " at " + baudRate + " baud");

            JSObject result = new JSObject();
            result.put("success", true);
            call.resolve(result);

        } catch (Exception e) {
            Log.e(TAG, "[" + link + "] Unexpected error connecting", e);
            call.reject("Failed to connect: " + e.getMessage());
        }
    }

    /**
     * Disconnect from the current serial device
     */
    @PluginMethod
    public void disconnect(PluginCall call) {
        Connection conn = connections.get(linkOf(call));
        if (conn != null) {
            closeConnection(conn, null);
        }
        JSObject result = new JSObject();
        result.put("success", true);
        call.resolve(result);
    }

    /**
     * Write data to the serial port
     * Data is provided as a hex string and converted to bytes
     */
    @PluginMethod
    public void write(PluginCall call) {
        try {
            String hexData = call.getString("data");
            if (hexData == null || hexData.isEmpty()) {
                // Treat empty payload as no-op for robustness
                JSObject result = new JSObject();
                result.put("bytesSent", 0);
                call.resolve(result);
                return;
            }

            Connection conn = connections.get(linkOf(call));
            if (conn == null || !conn.serialPort.isOpen()) {
                call.reject("Serial port is not open");
                return;
            }

            // Convert hex string to bytes
            byte[] data = hexStringToByteArray(hexData);

            // Write data to serial port
            conn.serialPort.write(data, WRITE_WAIT_MILLIS);

            JSObject result = new JSObject();
            result.put("bytesSent", data.length);
            call.resolve(result);

        } catch (IOException e) {
            Log.e(TAG, "Error writing to serial port", e);
            call.reject("Failed to write data: " + e.getMessage());
        } catch (Exception e) {
            Log.e(TAG, "Unexpected error writing", e);
            call.reject("Failed to write data: " + e.getMessage());
        }
    }

    /**
     * Read available data from the serial port
     * Returns data as a hex string
     */
    @PluginMethod
    public void read(PluginCall call) {
        try {
            Connection conn = connections.get(linkOf(call));
            if (conn == null || !conn.serialPort.isOpen()) {
                call.reject("Serial port is not open");
                return;
            }

            byte[] buffer = new byte[8192];
            int numBytes = conn.serialPort.read(buffer, READ_WAIT_MILLIS);

            String hexData = "";
            if (numBytes > 0) {
                byte[] data = new byte[numBytes];
                System.arraycopy(buffer, 0, data, 0, numBytes);
                hexData = byteArrayToHexString(data);
            }

            JSObject result = new JSObject();
            result.put("data", hexData);
            call.resolve(result);

        } catch (IOException e) {
            Log.e(TAG, "Error reading from serial port", e);
            call.reject("Failed to read data: " + e.getMessage());
        } catch (Exception e) {
            Log.e(TAG, "Unexpected error reading", e);
            call.reject("Failed to read data: " + e.getMessage());
        }
    }

    // ===== SerialInputOutputManager.Listener, one per connection =====

    private SerialInputOutputManager.Listener ioListenerFor(final Connection conn) {
        return new SerialInputOutputManager.Listener() {
            @Override
            public void onNewData(byte[] data) {
                // Convert received data to hex string and notify listeners
                String hexData = byteArrayToHexString(data);

                JSObject eventData = new JSObject();
                eventData.put("link", conn.link);
                eventData.put("data", hexData);
                notifyListeners("dataReceived", eventData);
            }

            @Override
            public void onRunError(Exception e) {
                Log.e(TAG, "[" + conn.link + "] Serial communication error", e);
                closeConnection(conn, "error");
            }
        };
    }

    // ===== Private helper methods =====

    public void handlePermissionResult(Intent intent) {
        UsbDevice device = intent.getParcelableExtra(UsbManager.EXTRA_DEVICE);
        if (device == null) return;

        String deviceKey = getDeviceKey(device);
        boolean granted = intent.getBooleanExtra(UsbManager.EXTRA_PERMISSION_GRANTED, false);

        Log.d(TAG, "Permission " + (granted ? "granted" : "denied") + " for device: " + deviceKey);

        permissionRequestedDevices.remove(deviceKey);

        // If all permissions have been processed, resolve the call
        if (permissionRequestedDevices.isEmpty() && pendingPermissionCall != null) {
            resolveWithDeviceList(pendingPermissionCall);
            pendingPermissionCall = null;
        }
    }

    // Static entry point for the explicit BroadcastReceiver to forward the permission result
    public static void onUsbPermissionResult(Context context, Intent intent) {
        BetaflightSerialPlugin instance = sInstance.get();
        if (instance != null) {
            instance.handlePermissionResult(intent);
        }
    }

    private void handleDeviceAttached(Intent intent) {
        UsbDevice device = intent.getParcelableExtra(UsbManager.EXTRA_DEVICE);
        if (device == null) return;

        Log.d(TAG, "USB device attached: " + getDeviceKey(device));

        // Only notify about devices that have permission
        // This prevents auto-selection of unpermitted devices that show the "Open with" dialog
        if (!usbManager.hasPermission(device)) {
            Log.d(TAG, "Device attached but no permission yet, skipping notification");
            return;
        }

        try {
            JSObject deviceInfo = createDeviceInfo(device);
            notifyListeners("deviceAttached", deviceInfo);
        } catch (JSONException e) {
            Log.e(TAG, "Error creating device info", e);
        }
    }

    private void handleDeviceDetached(Intent intent) {
        UsbDevice device = intent.getParcelableExtra(UsbManager.EXTRA_DEVICE);
        if (device == null) return;

        Log.d(TAG, "USB device detached: " + getDeviceKey(device));

        // Close the connection of whichever link has this device open
        for (Connection conn : connections.values()) {
            if (conn.driver.getDevice().equals(device)) {
                closeConnection(conn, "detached");
            }
        }

        try {
            JSObject deviceInfo = createDeviceInfo(device);
            notifyListeners("deviceDetached", deviceInfo);
        } catch (JSONException e) {
            Log.e(TAG, "Error creating device info", e);
        }
    }

    private void resolveWithDeviceList(PluginCall call) {
        try {
            List<UsbSerialDriver> availableDrivers = UsbSerialProber.getDefaultProber().findAllDrivers(usbManager);
            JSArray devices = new JSArray();

            for (UsbSerialDriver driver : availableDrivers) {
                UsbDevice device = driver.getDevice();
                if (usbManager.hasPermission(device)) {
                    devices.put(createDeviceInfo(device));
                }
            }

            JSObject result = new JSObject();
            result.put("devices", devices);
            call.resolve(result);

        } catch (Exception e) {
            Log.e(TAG, "Error getting device list", e);
            call.reject("Failed to get devices: " + e.getMessage());
        }
    }

    private JSObject createDeviceInfo(UsbDevice device) throws JSONException {
        JSObject info = new JSObject();
        info.put("deviceId", getDeviceKey(device));
        info.put("vendorId", device.getVendorId());
        info.put("productId", device.getProductId());
        info.put("deviceName", device.getDeviceName());
        info.put("deviceClass", device.getDeviceClass());
        info.put("deviceSubclass", device.getDeviceSubclass());

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
            info.put("manufacturer", device.getManufacturerName());
            info.put("product", device.getProductName());
        }

        return info;
    }

    private String getDeviceKey(UsbDevice device) {
        return device.getVendorId() + ":" + device.getProductId() + ":" + device.getDeviceId();
    }

    private static String linkOf(PluginCall call) {
        String link = call.getString("link");
        return (link == null || link.isEmpty()) ? DEFAULT_LINK : link;
    }

    /**
     * Closes a link's connection once. A non-null reason means the connection ended without
     * being asked to, and is reported to JS as "connectionClosed" for that link.
     */
    private void closeConnection(Connection conn, String reason) {
        synchronized (connectionLock) {
            // A stale connection (already closed or replaced) is not closed or reported twice.
            if (!connections.remove(conn.link, conn)) {
                return;
            }
        }

        if (conn.ioManager != null) {
            conn.ioManager.stop();
            conn.ioManager = null;
        }

        try {
            conn.serialPort.close();
        } catch (IOException e) {
            Log.e(TAG, "[" + conn.link + "] Error closing serial port", e);
        }

        conn.usbConnection.close();
        Log.d(TAG, "[" + conn.link + "] Serial port closed");

        if (reason != null) {
            JSObject event = new JSObject();
            event.put("link", conn.link);
            event.put("reason", reason);
            notifyListeners("connectionClosed", event);
        }
    }

    private int parseParity(String parity) {
        if (parity == null) return UsbSerialPort.PARITY_NONE;

        switch (parity.toLowerCase()) {
            case "even":
                return UsbSerialPort.PARITY_EVEN;
            case "odd":
                return UsbSerialPort.PARITY_ODD;
            case "mark":
                return UsbSerialPort.PARITY_MARK;
            case "space":
                return UsbSerialPort.PARITY_SPACE;
            default:
                return UsbSerialPort.PARITY_NONE;
        }
    }

    /**
     * Convert hex string to byte array
     * Example: "24580000fb" -> [0x24, 0x58, 0x00, 0x00, 0xfb]
     */
    private byte[] hexStringToByteArray(String hexString) {
        int len = hexString.length();
        byte[] data = new byte[len / 2];
        for (int i = 0; i < len; i += 2) {
            data[i / 2] = (byte) ((Character.digit(hexString.charAt(i), 16) << 4)
                    + Character.digit(hexString.charAt(i + 1), 16));
        }
        return data;
    }

    /**
     * Convert byte array to hex string
     * Example: [0x24, 0x58, 0x00, 0x00, 0xfb] -> "24580000fb"
     */
    private String byteArrayToHexString(byte[] bytes) {
        StringBuilder hexString = new StringBuilder();
        for (byte b : bytes) {
            String hex = Integer.toHexString(0xFF & b);
            if (hex.length() == 1) {
                hexString.append('0');
            }
            hexString.append(hex);
        }
        return hexString.toString();
    }
}
