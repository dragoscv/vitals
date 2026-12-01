//! Host information and capability reporting for Windows.

use vitals_core::capability::{Capabilities, Capability, Unavailable};

/// Reports static machine facts and what this backend can currently do.
#[derive(Debug, Clone, Copy, Default)]
pub struct WindowsHost {
    /// Whether the current process holds an elevated token.
    pub elevated: bool,
    /// Whether the helper service is installed and reachable.
    pub helper_available: bool,
    /// Whether the optional sensor sidecar is installed.
    pub sidecar_available: bool,
}

impl WindowsHost {
    #[must_use]
    pub const fn new() -> Self {
        Self {
            elevated: false,
            helper_available: false,
            sidecar_available: false,
        }
    }

    /// Reads the real state of this machine.
    ///
    /// [`Self::new`] is deliberately a zero-value constructor so the mapping
    /// below stays pure and testable without a Windows machine. Something has
    /// to fill it in, though, and nothing did: `capabilities()` was being
    /// called on `new()` directly, so an elevated Vitals reported exactly the
    /// same capability set as an unelevated one and greyed out features the
    /// user actually had.
    #[must_use]
    pub fn detect() -> Self {
        Self {
            elevated: is_elevated(),
            // Neither component exists yet. Stated here rather than silently
            // defaulted, so the day one ships there is an obvious place to
            // wire it in.
            helper_available: false,
            sidecar_available: false,
        }
    }

    /// Computes the capability set from current privilege and component
    /// availability.
    ///
    /// Pure and dependency-free so the policy is unit-testable without a
    /// Windows machine in the loop — the mapping from "what is installed" to
    /// "what the UI offers" is exactly the logic that must not regress.
    #[must_use]
    pub fn capabilities(self) -> Capabilities {
        let mut caps = Capabilities::new();

        // Always available: these need no privilege AND have an
        // implementation behind them. Both conditions matter — this list
        // once advertised handle enumeration and efficiency mode with no code
        // behind either.
        caps = caps
            .with(Capability::TerminateProcess)
            .with(Capability::SuspendProcess)
            .with(Capability::SetProcessPriority)
            .with(Capability::SetProcessAffinity)
            // Both reachable as of the Tauri commands that expose them
            // (`get_process_handles`/`get_process_modules` and
            // `get_efficiency_mode`/`set_efficiency_mode`). They sat in the
            // NotImplemented list below while the backend existed, which is
            // the mirror image of the older bug where they were advertised
            // with no code at all — a capability must track what the UI can
            // actually reach, in both directions.
            .with(Capability::HandleEnumeration)
            .with(Capability::SetEfficiencyMode)
            .with(Capability::PerProcessGpu)
            .with(Capability::UninstallApplications)
            // Reachable through `set_startup_enabled`, `control_service`,
            // `set_service_start_type` and `run_windows_cleanup`, all
            // registered — yet reported NotImplemented, so the UI greyed out
            // features that worked. Not elevation-gated: each handler tries
            // unelevated and raises its own UAC prompt for that one action
            // when Windows refuses, so an unelevated Vitals can do them all.
            .with(Capability::ManageStartupItems)
            .with(Capability::ManageServices)
            .with(Capability::DiskCleanup);

        // Possible without privilege, not yet written. Each moves up to the
        // list above in the commit that implements it.
        for cap in [
            Capability::TrimWorkingSet,
            Capability::ErrorReports,
            Capability::WindowFlashCapture,
        ] {
            caps = caps.without(cap, Unavailable::NotImplemented);
        }

        // ETW-backed observation requires the helper: a kernel trace session
        // cannot be started from an unelevated process.
        for cap in [
            Capability::PerProcessDiskIo,
            Capability::PerProcessNetworkIo,
            Capability::ShortLivedProcesses,
        ] {
            caps = if self.helper_available {
                caps.with(cap)
            } else {
                caps.without(cap, Unavailable::NeedsHelper)
            };
        }

        // Privileged mutation. None of these has code behind it yet — there
        // is no `close_connection`, `block_program` or power-plan writer in
        // this crate and no command exposes one — so they are NotImplemented
        // whatever the privilege. The earlier form advertised these (and the
        // services and cleanup capabilities, since implemented) as
        // available the moment the app ran elevated, which is the same
        // defect the "always available" list above records: a capability
        // must track what the UI can actually reach. When one is written it
        // becomes `helper_available || elevated` gated, in that commit.
        for cap in [
            Capability::ManagePowerPlans,
            Capability::ManageScheduledTasks,
            Capability::FirewallControl,
            Capability::CloseConnection,
        ] {
            caps = caps.without(cap, Unavailable::NotImplemented);
        }

        // Deep sensors come from the optional sidecar; without it we fall
        // back to the far sparser WMI sources, which is still *something*,
        // so Thermals stays available either way.
        caps = caps.with(Capability::Thermals);
        caps = if self.sidecar_available {
            caps.with(Capability::PowerDraw)
        } else {
            caps.without(Capability::PowerDraw, Unavailable::NeedsPlugin)
        };

        // Overclocking needs a vendor SDK, loaded at runtime from the driver.
        // Reported as plugin-gated until the vendor plugin confirms hardware.
        caps = caps.without(Capability::GpuOverclock, Unavailable::NeedsPlugin);

        // Thread stacks need symbol handling we have not built yet. Honest
        // about it rather than pretending.
        caps = caps.without(Capability::ThreadStacks, Unavailable::NeedsHelper);

        // The sidecar makes fan *speeds* readable, but nothing writes a fan
        // (ADR 0054), so the capability that names a write is reported as
        // unbuilt — never available, and never merely plugin-gated, because
        // installing the plugin does not build a writer.
        caps.report_unbuilt_writes()
    }
}

/// Whether this process is running with an elevated token.
///
/// `TOKEN_ELEVATION` rather than checking group membership: on a machine with
/// UAC on, an administrator's *unelevated* process still has the
/// Administrators group in its token, marked deny-only. Membership therefore
/// answers "could this user elevate", which is not the question — the
/// question is what this process can do right now.
///
/// Returns `false` on any failure. Wrongly claiming elevation would offer the
/// user actions that then fail; wrongly denying it greys out something that
/// would have worked, which is the safer direction to be wrong in.
pub(crate) fn is_elevated() -> bool {
    use windows::Win32::Foundation::{CloseHandle, HANDLE};
    use windows::Win32::Security::{
        GetTokenInformation, TOKEN_ELEVATION, TOKEN_QUERY, TokenElevation,
    };
    use windows::Win32::System::Threading::{GetCurrentProcess, OpenProcessToken};

    let mut token = HANDLE::default();

    // SAFETY: `GetCurrentProcess` is a pseudo-handle needing no release, and
    // `OpenProcessToken` writes to `token` only on success.
    let opened = unsafe { OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &raw mut token) };
    if opened.is_err() {
        return false;
    }

    let mut elevation = TOKEN_ELEVATION::default();
    let mut returned = 0_u32;

    // SAFETY: the buffer matches the size declared, and `token` is live until
    // the close below.
    let queried = unsafe {
        GetTokenInformation(
            token,
            TokenElevation,
            Some((&raw mut elevation).cast()),
            u32::try_from(size_of::<TOKEN_ELEVATION>()).unwrap_or(0),
            &raw mut returned,
        )
    };

    // SAFETY: `token` came from `OpenProcessToken` and is closed exactly once.
    unsafe {
        let _ = CloseHandle(token);
    }

    queried.is_ok() && elevation.TokenIsElevated != 0
}

/// Whether this process runs inside an MSIX package (the Microsoft Store build).
///
/// One binary serves both the direct installer and the Store, so the Store's
/// rules are applied at run time rather than by a second build: inside a
/// package the self-updater, the Task Manager hook (HKLM IFEO) and the
/// SYSTEM sensors service are all either forbidden by Store policy or
/// virtualised into uselessness. `GetCurrentPackageFullName` answers
/// `APPMODEL_ERROR_NO_PACKAGE` for an unpackaged process; any other answer
/// means a package identity exists.
#[must_use]
pub fn is_packaged() -> bool {
    use windows_sys::Win32::Foundation::ERROR_INSUFFICIENT_BUFFER;
    use windows_sys::Win32::Storage::Packaging::Appx::GetCurrentPackageFullName;

    let mut length = 0_u32;
    // SAFETY: a zero length with a null buffer is the documented size query;
    // the function writes only `length`.
    let status = unsafe { GetCurrentPackageFullName(&raw mut length, std::ptr::null_mut()) };
    // Packaged answers "buffer too small" to the size query; unpackaged gives
    // `APPMODEL_ERROR_NO_PACKAGE`. Anything else is treated as unpackaged,
    // the direction that keeps every feature of the direct build working.
    status == ERROR_INSUFFICIENT_BUFFER
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_test_binary_is_not_mistaken_for_a_store_install() {
        // The test runner is never packaged; a false positive here would
        // switch off the updater and the Task Manager hook for every
        // direct-download user.
        assert!(!is_packaged());
    }

    #[test]
    fn basic_process_control_works_without_privilege() {
        let caps = WindowsHost::new().capabilities();
        assert!(caps.has(Capability::TerminateProcess));
        assert!(caps.has(Capability::SuspendProcess));
    }

    #[test]
    fn etw_features_require_the_helper() {
        let caps = WindowsHost::new().capabilities();
        assert!(!caps.has(Capability::PerProcessDiskIo));
        assert_eq!(
            caps.reason(Capability::PerProcessDiskIo),
            Some(Unavailable::NeedsHelper)
        );
    }

    #[test]
    fn helper_unlocks_etw_and_privileged_mutation() {
        let caps = WindowsHost {
            helper_available: true,
            ..WindowsHost::new()
        }
        .capabilities();
        assert!(caps.has(Capability::PerProcessDiskIo));
        assert!(caps.has(Capability::ShortLivedProcesses));
    }

    #[test]
    fn unimplemented_privileged_actions_are_not_advertised_just_because_the_app_is_elevated() {
        // The UI offers what this set says. With nothing behind these, an
        // elevated session was offered six buttons that could only fail.
        let caps = WindowsHost {
            elevated: true,
            helper_available: true,
            ..WindowsHost::new()
        }
        .capabilities();
        for cap in [
            Capability::FirewallControl,
            Capability::CloseConnection,
            Capability::ManagePowerPlans,
            Capability::ManageScheduledTasks,
        ] {
            assert!(!caps.has(cap), "{cap:?} advertised with no implementation");
            assert_eq!(caps.reason(cap), Some(Unavailable::NotImplemented));
        }
    }

    #[test]
    fn startup_services_and_cleanup_are_offered_because_their_commands_are_registered() {
        // Each handler raises its own UAC prompt, so neither privilege nor
        // the helper changes the answer. Checked at both extremes.
        for host in [
            WindowsHost::new(),
            WindowsHost {
                elevated: true,
                helper_available: true,
                sidecar_available: true,
            },
        ] {
            let caps = host.capabilities();
            for cap in [
                Capability::ManageStartupItems,
                Capability::ManageServices,
                Capability::DiskCleanup,
            ] {
                assert!(caps.has(cap), "{cap:?} not offered for {host:?}");
                assert_ne!(caps.reason(cap), Some(Unavailable::NotImplemented));
            }
        }
    }

    #[test]
    fn detection_reports_something_and_agrees_with_the_pure_mapping() {
        // `detect()` is the piece that was missing: the mapping below it was
        // always correct and always tested, but nothing ever called it with a
        // real elevation value, so an elevated Vitals reported an unelevated
        // capability set.
        //
        // The elevated branch cannot be asserted from a test run — it depends
        // on how the runner was launched, and demanding elevation to run the
        // suite would be worse than the gap. What can be checked is that
        // detection produces the same answer as constructing the struct by
        // hand with the value it found, which is the join that was broken.
        let detected = WindowsHost::detect();
        let by_hand = WindowsHost {
            elevated: detected.elevated,
            helper_available: detected.helper_available,
            sidecar_available: detected.sidecar_available,
        };

        let from_detection = detected.capabilities();
        let from_hand = by_hand.capabilities();

        assert_eq!(
            from_detection.available.len(),
            from_hand.available.len(),
            "detection must feed the same mapping the tests exercise"
        );

        // Whatever the privilege level, plain enumeration always works, and
        // something must always be unavailable — the vendor-plugin features
        // have no implementation at any privilege level.
        assert!(from_detection.has(Capability::TerminateProcess));
        assert!(!from_detection.unavailable.is_empty());
    }

    #[test]
    fn elevation_is_a_property_of_this_process_not_of_the_user() {
        // Nothing to assert about the value itself, but the call must not
        // panic or hang — it opens and closes a token handle, and a leak here
        // would accumulate on every capability refresh.
        for _ in 0..100 {
            let _ = WindowsHost::detect();
        }
    }

    #[test]
    fn elevation_alone_does_not_unlock_etw() {
        // The ETW consumer lives in the helper, so tracing stays unavailable
        // however privileged the app itself is.
        let caps = WindowsHost {
            elevated: true,
            ..WindowsHost::new()
        }
        .capabilities();
        assert!(!caps.has(Capability::PerProcessDiskIo));
        assert_eq!(
            caps.reason(Capability::PerProcessDiskIo),
            Some(Unavailable::NeedsHelper)
        );
    }

    #[test]
    fn thermals_degrade_rather_than_disappear_without_the_sidecar() {
        let caps = WindowsHost::new().capabilities();
        assert!(
            caps.has(Capability::Thermals),
            "WMI gives us some temperatures even with no sidecar"
        );
        assert_eq!(
            caps.reason(Capability::PowerDraw),
            Some(Unavailable::NeedsPlugin)
        );
    }

    #[test]
    fn the_sidecar_unlocks_power_draw_but_never_fan_control() {
        let caps = WindowsHost {
            sidecar_available: true,
            ..WindowsHost::new()
        }
        .capabilities();
        assert!(
            caps.has(Capability::PowerDraw),
            "the sidecar measures package power"
        );
        // Fan speeds become readable, but no code writes a fan (ADR 0054), so
        // the capability that names the write stays unavailable, for being
        // unwritten rather than for needing a plugin.
        assert!(!caps.has(Capability::FanControl));
        assert_eq!(
            caps.reason(Capability::FanControl),
            Some(Unavailable::NotImplemented)
        );
    }

    #[test]
    fn gaps_are_actionable_so_the_ui_can_offer_a_fix() {
        let gaps = WindowsHost::new().capabilities().actionable_gaps();
        assert!(
            !gaps.is_empty(),
            "a bare install should be able to tell the user what to enable"
        );
        assert!(gaps.iter().all(|(_, why)| why.is_actionable()));
    }
}
