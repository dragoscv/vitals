//! Installing and removing the helper service (ADR 0054, prerequisite 1: "the
//! helper's service host and pipe server … and a DACL that grants the invoking
//! user alone").
//!
//! The install copies this executable into `Program Files\Vitals Helper`, so
//! the service it registers is the payload it shipped with — a per-user install
//! runs from a directory the user can write, and a directory the user can write
//! is a directory the user can swap the binary in. A follow-up hardens the copy
//! against a rename between check and use (the sensor installer's SEC2-2); this
//! slice installs the shape the dispatcher needs and says so.

use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use vitals_helper::pipe::is_wellformed_sid;
use vitals_helper::{PIPE_USER_SID_FILE, SERVICE_NAME};
use windows_service::service::{
    ServiceAccess, ServiceErrorControl, ServiceInfo, ServiceStartType, ServiceState, ServiceType,
};
use windows_service::service_manager::{ServiceManager, ServiceManagerAccess};

const HELPER_EXE: &str = "vitals-helper.exe";

fn install_dir() -> Result<PathBuf, String> {
    vitals_helper::install_dir().ok_or_else(|| "ProgramFiles is not set".to_owned())
}

/// Installs the helper service, optionally narrowing the command pipe to the
/// invoking user's SID.
///
/// # Errors
/// A malformed `--user-sid`, a filesystem failure, or a Service Control
/// Manager failure. The SID is validated *before* anything is written, so a
/// bad argument changes nothing.
pub fn install(user_sid: Option<&str>) -> Result<(), String> {
    let sid = match user_sid {
        Some(sid) => {
            let sid = sid.trim();
            if !is_wellformed_sid(sid) {
                return Err(format!("--user-sid {sid:?} is not a well-formed SID"));
            }
            Some(sid.to_owned())
        }
        None => None,
    };
    let dir = install_dir()?;
    std::fs::create_dir_all(&dir).map_err(|e| format!("create {}: {e}", dir.display()))?;
    let target = dir.join(HELPER_EXE);
    let me = std::env::current_exe().map_err(|e| format!("current exe: {e}"))?;
    if !same_file(&me, &target) {
        // Read the bytes, write them, read them back and compare: the service
        // must start the file that ran here. `std::fs::copy` alone trusts the
        // path, and the path can name a different file by the time the service
        // starts. (Closing the rename race fully needs the mapped image, as the
        // sensor installer's SEC2-2 does; that hardening is a stated follow-up.)
        let bytes = std::fs::read(&me).map_err(|e| format!("read this helper: {e}"))?;
        std::fs::write(&target, &bytes).map_err(|e| format!("copy exe: {e}"))?;
        let written = std::fs::read(&target).map_err(|e| format!("verify copy: {e}"))?;
        if vitals_sensors::sha256_hex(&written) != vitals_sensors::sha256_hex(&bytes) {
            let _ = std::fs::remove_file(&target);
            return Err(format!(
                "the copy in {} does not match this helper; nothing was installed",
                dir.display()
            ));
        }
    }
    match &sid {
        Some(sid) => std::fs::write(dir.join(PIPE_USER_SID_FILE), sid)
            .map_err(|e| format!("write SID file: {e}"))?,
        None => eprintln!(
            "warning: no --user-sid; the command pipe keeps the coarse Interactive-Users DACL"
        ),
    }
    // Restore anything a previous install/run left armed before we (re)start.
    crate::fan::restore_all();
    remove_service()?;
    create_and_start(&target)?;
    println!("vitals-helper installed; service {SERVICE_NAME} started");
    Ok(())
}

/// Removes the service and the install directory, restoring every armed header
/// first so uninstalling cannot leave a fan frozen.
///
/// # Errors
/// A Service Control Manager failure while stopping or deleting the service.
pub fn uninstall() -> Result<(), String> {
    crate::fan::restore_all();
    remove_service()?;
    if let Some(dir) = vitals_helper::install_dir() {
        let _ = std::fs::remove_dir_all(&dir);
    }
    println!("vitals-helper uninstalled");
    Ok(())
}

fn same_file(a: &Path, b: &Path) -> bool {
    match (std::fs::canonicalize(a), std::fs::canonicalize(b)) {
        (Ok(a), Ok(b)) => a == b,
        _ => false,
    }
}

fn create_and_start(exe: &Path) -> Result<(), String> {
    let mgr = ServiceManager::local_computer(
        None::<&str>,
        ServiceManagerAccess::CONNECT | ServiceManagerAccess::CREATE_SERVICE,
    )
    .map_err(|e| format!("open SCM: {e}"))?;
    let info = ServiceInfo {
        name: OsString::from(SERVICE_NAME),
        display_name: OsString::from("Vitals helper"),
        service_type: ServiceType::OWN_PROCESS,
        start_type: ServiceStartType::AutoStart,
        error_control: ServiceErrorControl::Normal,
        executable_path: exe.to_path_buf(),
        launch_arguments: vec![OsString::from("service")],
        dependencies: vec![],
        account_name: None, // LocalSystem
        account_password: None,
    };
    let service = mgr
        .create_service(&info, ServiceAccess::CHANGE_CONFIG | ServiceAccess::START)
        .map_err(|e| format!("create service: {e}"))?;
    let _ = service.set_description(
        "Privileged operations for Vitals. Fan control through the shared Super-I/O writer \
         (ADR 0054); the command pipe is narrowed to the installing user.",
    );
    service
        .start::<&str>(&[])
        .map_err(|e| format!("start service: {e}"))?;
    Ok(())
}

fn remove_service() -> Result<(), String> {
    let mgr = ServiceManager::local_computer(None::<&str>, ServiceManagerAccess::CONNECT)
        .map_err(|e| format!("open SCM: {e}"))?;
    let access = ServiceAccess::QUERY_STATUS | ServiceAccess::STOP | ServiceAccess::DELETE;
    let Ok(service) = mgr.open_service(SERVICE_NAME, access) else {
        return Ok(());
    };
    if let Ok(status) = service.query_status()
        && status.current_state != ServiceState::Stopped
    {
        let _ = service.stop();
        let started = Instant::now();
        while started.elapsed() < Duration::from_secs(10) {
            match service.query_status() {
                Ok(s) if s.current_state == ServiceState::Stopped => break,
                Err(_) => break,
                _ => std::thread::sleep(Duration::from_millis(200)),
            }
        }
    }
    service
        .delete()
        .map_err(|e| format!("delete service: {e}"))?;
    drop(service);
    // Deletion completes once the last handle closes; give the SCM a moment or
    // the create on reinstall fails with "marked for deletion".
    let started = Instant::now();
    while started.elapsed() < Duration::from_secs(5)
        && mgr
            .open_service(SERVICE_NAME, ServiceAccess::QUERY_STATUS)
            .is_ok()
    {
        std::thread::sleep(Duration::from_millis(200));
    }
    Ok(())
}
