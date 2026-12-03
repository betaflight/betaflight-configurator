//! Native USB DFU transport for the desktop webviews without WebUSB.
//!
//! WebKitGTK (Linux) and WKWebView (macOS) implement no `navigator.usb`, so the
//! firmware flasher cannot reach a board in DFU mode through the webview. The JS
//! `TauriDfuTransport` drives these commands instead, through nusb, which talks
//! to usbfs on Linux and IOKit on macOS without libusb.
//!
//! Windows keeps the webview's WebUSB (WebView2 is Chromium): nusb's device-level
//! control transfers do not exist there, and WebUSB already uses the same WinUSB
//! driver. The commands are still registered on Windows so the handler list is
//! the same on every desktop target, but they only report that they are
//! unsupported.
//!
//! One device is open at a time, held in a process-wide slot: the flasher only
//! ever drives one, and the DFU protocol is strictly sequential. Every command
//! runs on a blocking thread so a slow bootloader cannot stall the async runtime.

use serde::Serialize;

/// Default for a control transfer the frontend sends without its own timeout. Matches
/// the bound the WebUSB transport puts on DFU class requests.
#[cfg(any(target_os = "linux", target_os = "macos"))]
const DEFAULT_TIMEOUT_MS: u64 = 5000;

/// Why a command failed. `kind` lets the frontend react without parsing text:
/// `permissionDenied` becomes the udev notice on Linux, `busy` a claim retry.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DfuError {
    kind: &'static str,
    message: String,
}

impl DfuError {
    fn other(message: impl Into<String>) -> Self {
        Self {
            kind: "other",
            message: message.into(),
        }
    }
}

type DfuResult<T> = Result<T, DfuError>;

/// A USB device as the frontend lists it. `device_name` is the handle the other
/// commands take; it changes when the device re-enumerates.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DfuDeviceInfo {
    device_name: String,
    vendor_id: u16,
    product_id: u16,
    serial_number: Option<String>,
    product_name: Option<String>,
    manufacturer_name: Option<String>,
}

/// A control transfer IN. A stall is a result, not an error: the descriptor
/// reader decides what one means for a given request.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TransferInResult {
    status: &'static str,
    data: Vec<u8>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TransferOutResult {
    status: &'static str,
}

async fn blocking<T, F>(f: F) -> DfuResult<T>
where
    T: Send + 'static,
    F: FnOnce() -> DfuResult<T> + Send + 'static,
{
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|e| DfuError::other(format!("DFU task failed: {e}")))?
}

#[tauri::command]
pub async fn dfu_list_devices() -> DfuResult<Vec<DfuDeviceInfo>> {
    blocking(backend::list_devices).await
}

#[tauri::command]
pub async fn dfu_open(device_name: String) -> DfuResult<()> {
    blocking(move || backend::open(&device_name)).await
}

#[tauri::command]
pub async fn dfu_claim_interface(interface_number: u8) -> DfuResult<()> {
    blocking(move || backend::claim_interface(interface_number)).await
}

#[tauri::command]
pub async fn dfu_select_alternate_interface(
    interface_number: u8,
    alternate_setting: u8,
) -> DfuResult<()> {
    blocking(move || backend::select_alternate_interface(interface_number, alternate_setting)).await
}

#[tauri::command]
pub async fn dfu_release_interface(interface_number: u8) -> DfuResult<()> {
    blocking(move || backend::release_interface(interface_number)).await
}

#[tauri::command]
pub async fn dfu_close() -> DfuResult<()> {
    blocking(backend::close).await
}

#[tauri::command]
pub async fn dfu_reset() -> DfuResult<()> {
    blocking(backend::reset).await
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn dfu_control_transfer_in(
    request_type: String,
    recipient: String,
    request: u8,
    value: u16,
    index: u16,
    length: u16,
    timeout_ms: Option<u64>,
) -> DfuResult<TransferInResult> {
    blocking(move || {
        backend::control_in(
            &request_type,
            &recipient,
            request,
            value,
            index,
            length,
            timeout_ms,
        )
    })
    .await
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn dfu_control_transfer_out(
    request_type: String,
    recipient: String,
    request: u8,
    value: u16,
    index: u16,
    data: Vec<u8>,
    timeout_ms: Option<u64>,
) -> DfuResult<TransferOutResult> {
    blocking(move || {
        backend::control_out(
            &request_type,
            &recipient,
            request,
            value,
            index,
            &data,
            timeout_ms,
        )
    })
    .await
}

#[cfg(any(target_os = "linux", target_os = "macos"))]
mod backend {
    use std::collections::HashMap;
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::sync::{Mutex, MutexGuard};
    use std::time::Duration;

    use nusb::transfer::{ControlIn, ControlOut, ControlType, Recipient, TransferError};
    use nusb::{Device, DeviceInfo, Interface, MaybeFuture};

    use super::{
        DEFAULT_TIMEOUT_MS, DfuDeviceInfo, DfuError, DfuResult, TransferInResult, TransferOutResult,
    };

    struct OpenDevice {
        /// Tells this open apart from a later one, even of the same device.
        session: u64,
        device: Device,
        claimed: HashMap<u8, Interface>,
    }

    static DEVICE: Mutex<Option<OpenDevice>> = Mutex::new(None);
    static NEXT_SESSION: AtomicU64 = AtomicU64::new(0);

    fn lock() -> MutexGuard<'static, Option<OpenDevice>> {
        DEVICE
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    fn not_open() -> DfuError {
        DfuError::other("no DFU device open")
    }

    impl From<nusb::Error> for DfuError {
        fn from(err: nusb::Error) -> Self {
            let kind = match err.kind() {
                nusb::ErrorKind::PermissionDenied => "permissionDenied",
                nusb::ErrorKind::Busy => "busy",
                nusb::ErrorKind::Disconnected => "disconnected",
                nusb::ErrorKind::NotFound => "notFound",
                _ => "other",
            };
            Self {
                kind,
                message: err.to_string(),
            }
        }
    }

    impl From<TransferError> for DfuError {
        fn from(err: TransferError) -> Self {
            let kind = match err {
                TransferError::Disconnected => "disconnected",
                _ => "other",
            };
            Self {
                kind,
                message: format!("control transfer failed: {err}"),
            }
        }
    }

    /// Stable for as long as the device stays on the bus; a re-enumeration
    /// (a reboot into or out of the bootloader) gets a new address.
    fn device_key(info: &DeviceInfo) -> String {
        format!("{}:{}", info.bus_id(), info.device_address())
    }

    fn describe(info: &DeviceInfo) -> DfuDeviceInfo {
        DfuDeviceInfo {
            device_name: device_key(info),
            vendor_id: info.vendor_id(),
            product_id: info.product_id(),
            serial_number: info.serial_number().map(str::to_owned),
            product_name: info.product_string().map(str::to_owned),
            manufacturer_name: info.manufacturer_string().map(str::to_owned),
        }
    }

    pub fn list_devices() -> DfuResult<Vec<DfuDeviceInfo>> {
        Ok(nusb::list_devices()
            .wait()?
            .map(|info| describe(&info))
            .collect())
    }

    pub fn open(device_name: &str) -> DfuResult<()> {
        // A previous session the frontend never closed (a crash mid-flash) must
        // not keep the device, or this open would find it busy.
        close()?;

        let info = nusb::list_devices()
            .wait()?
            .find(|info| device_key(info) == device_name)
            .ok_or_else(|| DfuError {
                kind: "notFound",
                message: format!("DFU device {device_name} is no longer connected"),
            })?;
        let device = info.open().wait()?;

        *lock() = Some(OpenDevice {
            session: NEXT_SESSION.fetch_add(1, Ordering::Relaxed),
            device,
            claimed: HashMap::new(),
        });
        Ok(())
    }

    pub fn claim_interface(interface_number: u8) -> DfuResult<()> {
        let (device, session) = {
            let guard = lock();
            let open = guard.as_ref().ok_or_else(not_open)?;
            (open.device.clone(), open.session)
        };

        // Claimed without the lock held: the claim can block on the OS, and a
        // concurrent close must not wait behind it. A close and reopen meanwhile
        // starts a new session, even of the same device, so the interface from
        // the old handle is dropped rather than stored in it.
        let interface = device
            .detach_and_claim_interface(interface_number)
            .wait()
            .map_err(|e| {
                let mut err = DfuError::from(e);
                err.message = format!(
                    "Unable to claim interface {interface_number}: {}",
                    err.message
                );
                err
            })?;

        match lock().as_mut() {
            Some(open) if open.session == session => {
                open.claimed.insert(interface_number, interface);
                Ok(())
            }
            _ => Err(DfuError::other(
                "DFU device changed while claiming its interface",
            )),
        }
    }

    pub fn select_alternate_interface(
        interface_number: u8,
        alternate_setting: u8,
    ) -> DfuResult<()> {
        let interface = lock()
            .as_ref()
            .ok_or_else(not_open)?
            .claimed
            .get(&interface_number)
            .cloned()
            .ok_or_else(|| {
                DfuError::other(format!("interface {interface_number} is not claimed"))
            })?;
        interface.set_alt_setting(alternate_setting).wait()?;
        Ok(())
    }

    pub fn release_interface(interface_number: u8) -> DfuResult<()> {
        // Dropping the last handle releases the interface.
        if let Some(open) = lock().as_mut() {
            open.claimed.remove(&interface_number);
        }
        Ok(())
    }

    pub fn close() -> DfuResult<()> {
        // Interfaces first: the device closes when its last handle goes.
        if let Some(open) = lock().take() {
            drop(open.claimed);
            drop(open.device);
        }
        Ok(())
    }

    pub fn reset() -> DfuResult<()> {
        let device = current_device()?;
        device.reset().wait()?;
        Ok(())
    }

    fn current_device() -> DfuResult<Device> {
        lock()
            .as_ref()
            .map(|open| open.device.clone())
            .ok_or_else(not_open)
    }

    fn parse_control_type(request_type: &str) -> DfuResult<ControlType> {
        match request_type {
            "standard" => Ok(ControlType::Standard),
            "class" => Ok(ControlType::Class),
            "vendor" => Ok(ControlType::Vendor),
            other => Err(DfuError::other(format!("unknown requestType: {other}"))),
        }
    }

    fn parse_recipient(recipient: &str) -> DfuResult<Recipient> {
        match recipient {
            "device" => Ok(Recipient::Device),
            "interface" => Ok(Recipient::Interface),
            "endpoint" => Ok(Recipient::Endpoint),
            "other" => Ok(Recipient::Other),
            other => Err(DfuError::other(format!("unknown recipient: {other}"))),
        }
    }

    fn timeout(timeout_ms: Option<u64>) -> Duration {
        Duration::from_millis(timeout_ms.unwrap_or(DEFAULT_TIMEOUT_MS))
    }

    pub fn control_in(
        request_type: &str,
        recipient: &str,
        request: u8,
        value: u16,
        index: u16,
        length: u16,
        timeout_ms: Option<u64>,
    ) -> DfuResult<TransferInResult> {
        let setup = ControlIn {
            control_type: parse_control_type(request_type)?,
            recipient: parse_recipient(recipient)?,
            request,
            value,
            index,
            length,
        };
        match current_device()?
            .control_in(setup, timeout(timeout_ms))
            .wait()
        {
            Ok(data) => Ok(TransferInResult { status: "ok", data }),
            Err(TransferError::Stall) => Ok(TransferInResult {
                status: "stall",
                data: Vec::new(),
            }),
            Err(e) => Err(e.into()),
        }
    }

    pub fn control_out(
        request_type: &str,
        recipient: &str,
        request: u8,
        value: u16,
        index: u16,
        data: &[u8],
        timeout_ms: Option<u64>,
    ) -> DfuResult<TransferOutResult> {
        let setup = ControlOut {
            control_type: parse_control_type(request_type)?,
            recipient: parse_recipient(recipient)?,
            request,
            value,
            index,
            data,
        };
        match current_device()?
            .control_out(setup, timeout(timeout_ms))
            .wait()
        {
            Ok(()) => Ok(TransferOutResult { status: "ok" }),
            Err(TransferError::Stall) => Ok(TransferOutResult { status: "stall" }),
            Err(e) => Err(e.into()),
        }
    }
}

#[cfg(not(any(target_os = "linux", target_os = "macos")))]
mod backend {
    use super::{DfuDeviceInfo, DfuError, DfuResult, TransferInResult, TransferOutResult};

    fn unsupported<T>() -> DfuResult<T> {
        Err(DfuError {
            kind: "unsupported",
            message: "native DFU is only used on Linux and macOS; this platform uses WebUSB".into(),
        })
    }

    pub fn list_devices() -> DfuResult<Vec<DfuDeviceInfo>> {
        unsupported()
    }
    pub fn open(_device_name: &str) -> DfuResult<()> {
        unsupported()
    }
    pub fn claim_interface(_interface_number: u8) -> DfuResult<()> {
        unsupported()
    }
    pub fn select_alternate_interface(
        _interface_number: u8,
        _alternate_setting: u8,
    ) -> DfuResult<()> {
        unsupported()
    }
    pub fn release_interface(_interface_number: u8) -> DfuResult<()> {
        unsupported()
    }
    pub fn close() -> DfuResult<()> {
        Ok(())
    }
    pub fn reset() -> DfuResult<()> {
        unsupported()
    }
    pub fn control_in(
        _request_type: &str,
        _recipient: &str,
        _request: u8,
        _value: u16,
        _index: u16,
        _length: u16,
        _timeout_ms: Option<u64>,
    ) -> DfuResult<TransferInResult> {
        unsupported()
    }
    pub fn control_out(
        _request_type: &str,
        _recipient: &str,
        _request: u8,
        _value: u16,
        _index: u16,
        _data: &[u8],
        _timeout_ms: Option<u64>,
    ) -> DfuResult<TransferOutResult> {
        unsupported()
    }
}
