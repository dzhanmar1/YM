use std::sync::Mutex;
use std::time::{Duration, Instant};

static DEVICE_CACHE: Mutex<Option<(Instant, Option<String>)>> = Mutex::new(None);

/// Returns the friendly name of the system default audio output device on Desktop platforms.
/// On mobile targets (Android / iOS) or when detection fails, returns Ok(None).
pub fn get_default_output_device() -> Option<String> {
    if let Ok(guard) = DEVICE_CACHE.lock() {
        if let Some((ts, ref cached)) = *guard {
            if ts.elapsed() < Duration::from_secs(5) {
                return cached.clone();
            }
        }
    }

    let detected = detect_platform_audio_device();

    if let Ok(mut guard) = DEVICE_CACHE.lock() {
        *guard = Some((Instant::now(), detected.clone()));
    }

    detected
}

#[cfg(target_os = "windows")]
fn detect_platform_audio_device() -> Option<String> {
    use std::ffi::c_void;
    use std::ptr;

    #[repr(C)]
    #[derive(Clone, Copy)]
    struct Guid {
        data1: u32,
        data2: u16,
        data3: u16,
        data4: [u8; 8],
    }

    #[repr(C)]
    #[derive(Clone, Copy)]
    struct PropertyKey {
        fmtid: Guid,
        pid: u32,
    }

    #[repr(C)]
    struct PropVariant {
        vt: u16,
        reserved1: u16,
        reserved2: u16,
        reserved3: u16,
        pwsz_val: *mut u16,
        extra: usize,
    }

    const CLSID_MM_DEVICE_ENUMERATOR: Guid = Guid {
        data1: 0xBCDE0395,
        data2: 0xE52F,
        data3: 0x467C,
        data4: [0x8E, 0x3D, 0xC4, 0x57, 0x92, 0x91, 0x69, 0x2E],
    };
    const IID_IMM_DEVICE_ENUMERATOR: Guid = Guid {
        data1: 0xA95664D2,
        data2: 0x9614,
        data3: 0x4F35,
        data4: [0xA7, 0x46, 0xDE, 0x8D, 0xB6, 0x36, 0x17, 0xE6],
    };
    const PKEY_DEVICE_FRIENDLY_NAME: PropertyKey = PropertyKey {
        fmtid: Guid {
            data1: 0xA45C254E,
            data2: 0xDF1C,
            data3: 0x4EFD,
            data4: [0x80, 0x20, 0x67, 0xD1, 0x46, 0xA8, 0x50, 0xE0],
        },
        pid: 14,
    };

    const CLSCTX_ALL: u32 = 23;
    const COINIT_MULTITHREADED: u32 = 0;
    const E_RENDER: u32 = 0;
    const E_MULTIMEDIA: u32 = 1;
    const STGM_READ: u32 = 0;
    const VT_LPWSTR: u16 = 31;

    #[link(name = "ole32")]
    extern "system" {
        fn CoInitializeEx(pv_reserved: *mut c_void, dw_co_init: u32) -> i32;
        fn CoUninitialize();
        fn CoCreateInstance(
            rclsid: *const Guid,
            p_unk_outer: *mut c_void,
            dw_cls_context: u32,
            riid: *const Guid,
            ppv: *mut *mut c_void,
        ) -> i32;
        fn PropVariantClear(pvar: *mut PropVariant) -> i32;
    }

    unsafe {
        let init_hr = CoInitializeEx(ptr::null_mut(), COINIT_MULTITHREADED);
        let should_uninit = init_hr == 0 || init_hr == 1;

        let mut enumerator: *mut c_void = ptr::null_mut();
        let hr = CoCreateInstance(
            &CLSID_MM_DEVICE_ENUMERATOR,
            ptr::null_mut(),
            CLSCTX_ALL,
            &IID_IMM_DEVICE_ENUMERATOR,
            &mut enumerator,
        );

        let mut result: Option<String> = None;

        if hr >= 0 && !enumerator.is_null() {
            let vtable = *(enumerator as *const *const *const c_void);
            let get_default: extern "system" fn(*mut c_void, u32, u32, *mut *mut c_void) -> i32 =
                std::mem::transmute(*vtable.add(4));
            let release_enum: extern "system" fn(*mut c_void) -> u32 =
                std::mem::transmute(*vtable.add(2));

            let mut device: *mut c_void = ptr::null_mut();
            if get_default(enumerator, E_RENDER, E_MULTIMEDIA, &mut device) >= 0 && !device.is_null() {
                let dev_vt = *(device as *const *const *const c_void);
                let open_props: extern "system" fn(*mut c_void, u32, *mut *mut c_void) -> i32 =
                    std::mem::transmute(*dev_vt.add(4));
                let release_dev: extern "system" fn(*mut c_void) -> u32 =
                    std::mem::transmute(*dev_vt.add(2));

                let mut props: *mut c_void = ptr::null_mut();
                if open_props(device, STGM_READ, &mut props) >= 0 && !props.is_null() {
                    let props_vt = *(props as *const *const *const c_void);
                    let get_value: extern "system" fn(*mut c_void, *const PropertyKey, *mut PropVariant) -> i32 =
                        std::mem::transmute(*props_vt.add(5));
                    let release_props: extern "system" fn(*mut c_void) -> u32 =
                        std::mem::transmute(*props_vt.add(2));

                    let mut pv = PropVariant {
                        vt: 0,
                        reserved1: 0,
                        reserved2: 0,
                        reserved3: 0,
                        pwsz_val: ptr::null_mut(),
                        extra: 0,
                    };

                    if get_value(props, &PKEY_DEVICE_FRIENDLY_NAME, &mut pv) >= 0
                        && pv.vt == VT_LPWSTR
                        && !pv.pwsz_val.is_null()
                    {
                        let mut len = 0usize;
                        while *pv.pwsz_val.add(len) != 0 && len < 512 {
                            len += 1;
                        }
                        let slice = std::slice::from_raw_parts(pv.pwsz_val, len);
                        let name = String::from_utf16_lossy(slice).trim().to_string();
                        if !name.is_empty() {
                            result = Some(name);
                        }
                    }

                    PropVariantClear(&mut pv);
                    release_props(props);
                }
                release_dev(device);
            }
            release_enum(enumerator);
        }

        if should_uninit {
            CoUninitialize();
        }

        result
    }
}

#[cfg(target_os = "macos")]
fn detect_platform_audio_device() -> Option<String> {
    let out = std::process::Command::new("system_profiler")
        .args(["SPAudioDataType", "-json"])
        .output()
        .ok()?;
    if !out.status.success() {
        return None;
    }
    let val: serde_json::Value = serde_json::from_slice(&out.stdout).ok()?;
    let items = val
        .get("SPAudioDataType")?
        .as_array()?
        .first()?
        .get("_items")?
        .as_array()?;
    for item in items {
        if item.get("coreaudio_default_audio_output_device").and_then(|v| v.as_str()) == Some("spaudio_yes") {
            if let Some(name) = item.get("_name").and_then(|v| v.as_str()) {
                return Some(name.to_string());
            }
        }
    }
    None
}

#[cfg(all(unix, not(target_os = "macos"), not(target_os = "android"), not(target_os = "ios")))]
fn detect_platform_audio_device() -> Option<String> {
    let out = std::process::Command::new("pactl")
        .args(["get-default-sink"])
        .output()
        .ok()?;
    if !out.status.success() {
        return None;
    }
    let sink = String::from_utf8_lossy(&out.stdout).trim().to_string();
    if sink.is_empty() {
        None
    } else {
        Some(sink)
    }
}

#[cfg(any(target_os = "android", target_os = "ios"))]
fn detect_platform_audio_device() -> Option<String> {
    None
}
