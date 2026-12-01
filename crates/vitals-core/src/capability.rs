//! Declared capabilities.
//!
//! The UI asks the backend what it can do *before* rendering, so a feature
//! that this OS, this hardware, or this privilege level cannot support is
//! greyed out with a reason attached — never presented as a live button that
//! throws when clicked. Discovering limitations by failure is the defining
//! UX flaw of every tool in this category.

/// A single discrete thing a backend may or may not be able to do.
#[derive(
    Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, serde::Serialize, serde::Deserialize,
)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(export, export_to = "core/", rename_all = "camelCase")
)]
#[serde(rename_all = "camelCase")]
#[non_exhaustive]
pub enum Capability {
    // ---- Observation ----
    /// Per-process disk read/write attribution (needs ETW on Windows).
    PerProcessDiskIo,
    /// Per-process network throughput attribution (needs ETW on Windows).
    PerProcessNetworkIo,
    /// Per-process GPU engine utilisation.
    PerProcessGpu,
    /// Capture of processes that live for less than one sample interval.
    ShortLivedProcesses,
    /// Detection of windows that appear and vanish quickly.
    WindowFlashCapture,
    /// Open handle and loaded-module enumeration ("what locks this file").
    HandleEnumeration,
    /// Thread-level detail including stacks.
    ThreadStacks,
    /// CPU/GPU/board temperature and fan sensors.
    Thermals,
    /// Per-component power draw in watts.
    PowerDraw,
    /// OS and application error/crash reports.
    ErrorReports,

    // ---- Mutation ----
    TerminateProcess,
    SuspendProcess,
    SetProcessPriority,
    SetProcessAffinity,
    /// Windows `EcoQoS` / equivalent efficiency mode.
    SetEfficiencyMode,
    /// Trim working sets (the honest form of "memory cleanup").
    TrimWorkingSet,
    ManagePowerPlans,
    ManageServices,
    ManageStartupItems,
    ManageScheduledTasks,
    UninstallApplications,
    /// Create/remove firewall rules for per-app network blocking.
    FirewallControl,
    /// Close an individual network connection.
    CloseConnection,
    GpuOverclock,
    /// Control of a case/CPU fan or pump's duty cycle.
    ///
    /// A *write* capability: reading a header's RPM is [`Thermals`], but
    /// commanding a duty changes the machine, and on a board whose header
    /// drives a pump a wrong value throttles or stops the processor. No code in
    /// Vitals writes a fan yet (ADR 0054), so this is never advertised as
    /// available; see [`Capability::unbuilt_write_reason`].
    ///
    /// [`Thermals`]: Self::Thermals
    FanControl,
    DiskCleanup,
}

impl Capability {
    /// Whether exercising this capability changes system state.
    ///
    /// Used to gate the entire mutating surface behind a single confirmation
    /// policy rather than remembering to guard each call site.
    #[must_use]
    pub const fn is_mutating(self) -> bool {
        !matches!(
            self,
            Self::PerProcessDiskIo
                | Self::PerProcessNetworkIo
                | Self::PerProcessGpu
                | Self::ShortLivedProcesses
                | Self::WindowFlashCapture
                | Self::HandleEnumeration
                | Self::ThreadStacks
                | Self::Thermals
                | Self::PowerDraw
                | Self::ErrorReports
        )
    }

    /// Whether this can damage hardware or lose data if misused.
    ///
    /// The UI puts these behind an explicit "Advanced / at your own risk"
    /// opt-in that is off by default.
    #[must_use]
    pub const fn is_dangerous(self) -> bool {
        matches!(
            self,
            Self::GpuOverclock | Self::FanControl | Self::DiskCleanup
        )
    }

    /// The reason to report for a capability whose *write* Vitals has not
    /// built, or `None` when this capability is not such a case.
    ///
    /// `FanControl` is the one it exists for. The board's fan speeds are *read*
    /// (through the optional sensors service), but no code writes a fan
    /// (ADR 0054), so the capability that names a write must be reported
    /// [`Unavailable::NotImplemented`] — never `NeedsPlugin`, because
    /// installing a plugin cannot supply a writer that does not exist, and
    /// never as available, because a button that does nothing is the failure
    /// this module exists to prevent. A future writer removes its arm here in
    /// the same commit that adds the write.
    #[must_use]
    pub const fn unbuilt_write_reason(self) -> Option<Unavailable> {
        match self {
            Self::FanControl => Some(Unavailable::NotImplemented),
            _ => None,
        }
    }
}

/// Why a capability is unavailable, so the UI can say something useful.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(export, export_to = "core/", rename_all = "camelCase")
)]
#[serde(rename_all = "camelCase")]
pub enum Unavailable {
    /// The platform has no equivalent facility. Permanent — hide the feature.
    NotSupportedOnPlatform,
    /// The hardware is absent (no discrete GPU, no fan controller).
    NoSuchHardware,
    /// Available, but only with elevation. Offer to elevate.
    NeedsElevation,
    /// Available, but only via the helper service, which is not installed.
    NeedsHelper,
    /// Available, but only via an optional plugin the user has not installed.
    NeedsPlugin,
    /// The user has explicitly disabled it in settings.
    DisabledByUser,
    /// The store build runs in an app sandbox that forbids it (Mac App
    /// Store: other processes, signals, hardware sensors). The direct
    /// download of the same app can do it, so the UI says which build to get
    /// rather than calling the feature unsupported.
    AppSandbox,
    /// Vitals has not built it yet. The platform could do it; we cannot.
    ///
    /// Distinct from the other reasons because none of them are the user's
    /// problem to solve and this one is not either — but a capability that is
    /// merely unwritten must never be reported as available. Five were, for
    /// months, because the only alternative was lying in the other direction.
    NotImplemented,
}

impl Unavailable {
    /// Whether the user can do something about this right now.
    #[must_use]
    pub const fn is_actionable(self) -> bool {
        matches!(
            self,
            Self::NeedsElevation | Self::NeedsHelper | Self::NeedsPlugin | Self::DisabledByUser
        )
    }
}

/// The full capability report for a backend at a point in time.
///
/// Re-queried when privilege changes (helper connects, app elevates) so the
/// UI can light up newly available features without a restart.
/// The platform a build runs on.
///
/// Compile-time rather than reported by the backend: every consumer asks the
/// same question — "can this build show a Windows-only page?" — and a value
/// taken from `cfg!` cannot disagree with what was actually compiled. The
/// default is the host, so `Capabilities::default()`, which tests and pure
/// policy code use, is right on every platform instead of claiming Windows.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(export, export_to = "core/", rename_all = "camelCase")
)]
#[serde(rename_all = "camelCase")]
pub enum Platform {
    Windows,
    Macos,
    Linux,
}

impl Default for Platform {
    fn default() -> Self {
        Self::host()
    }
}

impl Platform {
    /// The platform this binary was compiled for.
    #[must_use]
    pub const fn host() -> Self {
        if cfg!(windows) {
            Self::Windows
        } else if cfg!(target_os = "macos") {
            Self::Macos
        } else {
            Self::Linux
        }
    }

    /// Whether the Windows-only surfaces exist in this build: connections,
    /// startup, services, installed apps, storage, devices, benchmarks, app
    /// history, users, and the Task Manager replacement.
    #[must_use]
    pub const fn is_windows(self) -> bool {
        matches!(self, Self::Windows)
    }
}

#[derive(Debug, Clone, Default, serde::Serialize, serde::Deserialize)]
#[cfg_attr(feature = "ts", derive(ts_rs::TS))]
#[cfg_attr(
    feature = "ts",
    ts(export, export_to = "core/", rename_all = "camelCase")
)]
#[serde(rename_all = "camelCase")]
pub struct Capabilities {
    /// The platform this build runs on.
    pub platform: Platform,
    /// Capabilities currently usable.
    pub available: Vec<Capability>,
    /// Capabilities that are not, each with a reason.
    pub unavailable: Vec<(Capability, Unavailable)>,
}

/// The capabilities whose write Vitals has not built (ADR 0054).
///
/// One place, so [`Capabilities::report_unbuilt_writes`] and a future writer
/// move together: adding a write removes its entry here in the same commit.
const UNWRITTEN_WRITES: &[Capability] = &[Capability::FanControl];

impl Capabilities {
    #[must_use]
    pub fn new() -> Self {
        Self {
            platform: Platform::host(),
            ..Self::default()
        }
    }

    #[must_use]
    pub fn with(mut self, cap: Capability) -> Self {
        self.available.push(cap);
        self
    }

    #[must_use]
    pub fn without(mut self, cap: Capability, why: Unavailable) -> Self {
        self.unavailable.push((cap, why));
        self
    }

    #[must_use]
    pub fn has(&self, cap: Capability) -> bool {
        self.available.contains(&cap)
    }

    /// Why `cap` is unavailable, or `None` if it is available or unknown.
    #[must_use]
    pub fn reason(&self, cap: Capability) -> Option<Unavailable> {
        self.unavailable
            .iter()
            .find(|(c, _)| *c == cap)
            .map(|(_, r)| *r)
    }

    /// Capabilities the user could unlock by acting (elevating, installing).
    ///
    /// Drives a single consolidated "unlock more" prompt instead of nagging
    /// per feature.
    #[must_use]
    pub fn actionable_gaps(&self) -> Vec<(Capability, Unavailable)> {
        self.unavailable
            .iter()
            .copied()
            .filter(|(_, why)| why.is_actionable())
            .collect()
    }

    /// Re-reports every capability whose write Vitals has not built as
    /// [`Unavailable::NotImplemented`], removing it from `available` first.
    ///
    /// Applied last by a backend, after it has said what it thinks, so the
    /// "a merely unwritten capability is never advertised as available" rule
    /// cannot be forgotten at a call site. The set is
    /// [`Capability::unbuilt_write_reason`]; today that is `FanControl` (ADR
    /// 0054).
    #[must_use]
    pub fn report_unbuilt_writes(mut self) -> Self {
        for &cap in UNWRITTEN_WRITES {
            if let Some(why) = cap.unbuilt_write_reason() {
                self.available.retain(|c| *c != cap);
                self.unavailable.retain(|(c, _)| *c != cap);
                self.unavailable.push((cap, why));
            }
        }
        self
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn observation_is_not_mutating() {
        assert!(!Capability::Thermals.is_mutating());
        assert!(Capability::TerminateProcess.is_mutating());
    }

    #[test]
    fn overclock_is_flagged_dangerous() {
        assert!(Capability::GpuOverclock.is_dangerous());
        assert!(!Capability::SuspendProcess.is_dangerous());
    }

    #[test]
    fn actionable_gaps_exclude_permanent_limitations() {
        let caps = Capabilities::new()
            .with(Capability::TerminateProcess)
            .without(Capability::GpuOverclock, Unavailable::NoSuchHardware)
            .without(Capability::PerProcessDiskIo, Unavailable::NeedsHelper);

        let gaps = caps.actionable_gaps();
        assert_eq!(gaps.len(), 1, "hardware absence is not actionable");
        assert_eq!(gaps[0].0, Capability::PerProcessDiskIo);
    }

    #[test]
    fn reason_is_reported_for_missing_capability() {
        let caps = Capabilities::new()
            .without(Capability::FanControl, Unavailable::NotSupportedOnPlatform);
        assert!(!caps.has(Capability::FanControl));
        assert_eq!(
            caps.reason(Capability::FanControl),
            Some(Unavailable::NotSupportedOnPlatform)
        );
    }

    #[test]
    fn fan_control_is_never_advertised_as_built_yet() {
        // The write does not exist (ADR 0054), so no matter what a backend
        // said, the capability that names it must come out unavailable for
        // being unwritten — not available, and not merely plugin-gated.
        assert_eq!(
            Capability::FanControl.unbuilt_write_reason(),
            Some(Unavailable::NotImplemented)
        );
        assert_eq!(Capability::Thermals.unbuilt_write_reason(), None);

        let caps = Capabilities::new()
            .with(Capability::FanControl)
            .report_unbuilt_writes();
        assert!(!caps.has(Capability::FanControl));
        assert_eq!(
            caps.reason(Capability::FanControl),
            Some(Unavailable::NotImplemented)
        );
    }
}
