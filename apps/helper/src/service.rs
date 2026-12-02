//! Service Control Manager glue for the helper.
//!
//! The helper is registered as a `LocalSystem` service (`vitals-helper install`)
//! so the command pipe has a privileged host. The handler restores every armed
//! fan header before the process ends, and the start path restores anything a
//! previous crash left armed — the journal in [`crate::fan`] is the durable
//! net either way.

use std::ffi::OsString;
use std::time::Duration;

use vitals_helper::SERVICE_NAME;
use vitals_helper::pipe;
use windows_service::service::{
    ServiceControl, ServiceControlAccept, ServiceExitCode, ServiceState, ServiceStatus, ServiceType,
};
use windows_service::service_control_handler::{self, ServiceControlHandlerResult};
use windows_service::{define_windows_service, service_dispatcher};

define_windows_service!(ffi_service_main, service_main);

/// Hands control to the Service Control Manager.
///
/// # Errors
/// The process was not started by the SCM, or the dispatcher failed.
pub fn run_dispatcher() -> Result<(), String> {
    service_dispatcher::start(SERVICE_NAME, ffi_service_main).map_err(|e| {
        format!(
            "service dispatcher: {e} (the `service` command is started by the Service Control \
             Manager; use `serve` in a console)"
        )
    })
}

const fn status(state: ServiceState, accept: ServiceControlAccept, code: u32) -> ServiceStatus {
    ServiceStatus {
        service_type: ServiceType::OWN_PROCESS,
        current_state: state,
        controls_accepted: accept,
        exit_code: ServiceExitCode::Win32(code),
        checkpoint: 0,
        wait_hint: Duration::from_secs(5),
        process_id: None,
    }
}

// The SCM hands arguments over by value; the signature is fixed by the macro.
#[allow(clippy::needless_pass_by_value)]
fn service_main(_args: Vec<OsString>) {
    let handler = |event| -> ServiceControlHandlerResult {
        match event {
            ServiceControl::Stop | ServiceControl::Shutdown => {
                // Put every header back before the process ends; the journal
                // covers the case where the process is killed instead.
                crate::fan::restore_all();
                std::process::exit(0);
            }
            ServiceControl::Interrogate => ServiceControlHandlerResult::NoError,
            _ => ServiceControlHandlerResult::NotImplemented,
        }
    };
    let Ok(handle) = service_control_handler::register(SERVICE_NAME, handler) else {
        return;
    };
    let _ = handle.set_service_status(status(
        ServiceState::Running,
        ServiceControlAccept::STOP | ServiceControlAccept::SHUTDOWN,
        0,
    ));
    // Recover anything a crash left armed before we start serving.
    crate::fan::restore_all();
    let code = u32::from(pipe::serve(crate::fan::act).is_err());
    let _ = handle.set_service_status(status(
        ServiceState::Stopped,
        ServiceControlAccept::empty(),
        code,
    ));
}
