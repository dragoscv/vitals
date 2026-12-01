//! The planning half of the fan write path: what *would* be written, and when
//! to refuse (ADR 0054).
//!
//! # Why this exists before the write
//!
//! Nothing in this module touches hardware. It exists because the first thing
//! in this product that could be written *back* to a fan must be decided,
//! bounded and refused on a machine that cannot yet write it. On the board this
//! was written for, one header drives the processor's pump, so a wrong value
//! there is not a noisy fan but a machine that throttles or stops, and no test
//! can undo it. ADR 0054 fixes the order: "the only careful way to add a curve
//! is to build everything that decides, constrains and records a write before
//! building the write".
//!
//! # Who may write, and who may not
//!
//! ADR 0054 names the write as "a privileged operation" with four
//! prerequisites. Its first is "the helper's service host and pipe server
//! (`apps/helper`), with a DACL that grants the invoking user alone, and a
//! dispatcher for the handful of commands it accepts. Until it exists,
//! `SetFanDuty` has nowhere to arrive." The same ADR keeps the register table
//! and the restore path in `vitals-sensors`, and requires the table to be
//! "**validated on the actual board** — the chip's own identifier is readable,
//! so the table can be selected rather than guessed. A wrong scaling factor
//! here is invisible until something overheats."
//!
//! The elevated helper is therefore the only component that will ever perform
//! the write; the unprivileged app never touches the driver. This module is the
//! layer in front of that helper: it turns a header and a duty into the exact
//! register index and value a writer *would* use, refuses when it cannot be
//! sure, computes the value that undoes a change, and exposes one function —
//! [`apply`] — as the single, deliberately unimplemented boundary where the
//! write will go. **No code path in this crate reaches [`apply`] today.**
//!
//! # What the table is, and is not
//!
//! [`CHIPS`] is data, not code: one entry per supported family, carrying the
//! register indices, the value encoding and the polarity, taken from the same
//! sources the read path cites (`it87.c`, `nct6775.c`, `LibreHardwareMonitor`).
//! Where an encoding is genuinely not established the entry says so and the
//! planner refuses that family rather than guess a factor — a guess here is a
//! fan that stops.

/// No header may be commanded below this, whatever a curve asks for.
///
/// A mirror of `MIN_PERCENT` in
/// `apps/desktop/src/features/performance/fanProfile.ts`, which is the single
/// source of the number: the desktop and this planner must agree on the floor
/// or a duty accepted in the UI would be refused by the writer, or worse, the
/// other way round. A change to the TypeScript moves this constant in the same
/// commit.
pub const MIN_PERCENT: u8 = 20;

/// A header marked as a pump is held at or above this (the TypeScript
/// `PUMP_FLOOR_PERCENT`).
///
/// An AIO pump that stops is a processor that thermally throttles within
/// seconds, so the floor is well above the point at which a pump is audible.
pub const PUMP_FLOOR_PERCENT: u8 = 40;

/// The most any header can be asked for (the TypeScript `MAX_PERCENT`).
pub const MAX_PERCENT: u8 = 100;

/// The platform a plan is being computed for.
///
/// The whole Super-I/O path is Windows-only, so a plan is refused anywhere else
/// rather than computed and left unreachable. This is a plain value rather than
/// `vitals_core::Platform` because this crate links no other Vitals crate — the
/// unprivileged app links *this* one — and the check must still be testable on
/// any host.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PlanPlatform {
    Windows,
    /// Any non-Windows host. Named for the answer, not the platform, so a new
    /// target does not silently acquire a plan.
    NotWindows,
}

impl PlanPlatform {
    /// The platform this binary was compiled for.
    #[must_use]
    pub const fn host() -> Self {
        if cfg!(windows) {
            Self::Windows
        } else {
            Self::NotWindows
        }
    }
}

/// What is physically plugged into a header.
///
/// Nothing in the frame says which header drives a pump — the board labels
/// every socket the same way — so the mark is a decision the owner made (the
/// desktop `fanLabels`), never a guess from a header name. It only chooses the
/// floor here, the same rule the TypeScript applies.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum HeaderKind {
    Fan,
    Pump,
}

/// How a duty percentage maps to the register's byte.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DutyEncoding {
    /// `round(percent * 255 / 100)`: `0` = stopped, `255` = full speed.
    ///
    /// Documented for the ITE `IT86xx`/`IT87xx` environment controllers in
    /// `it87.c` and `LibreHardwareMonitor`, and the convention the fan-control
    /// tools on the same bus use.
    PercentTo255,
    /// The sources do not settle the encoding for this family, or the register
    /// map varies between revisions. The planner refuses rather than guess a
    /// factor: a wrong factor here is invisible until something overheats.
    Undocumented,
}

/// What the byte's two extremes mean on the wire.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DutyPolarity {
    /// `255` is full speed and `0` is stopped — the common convention.
    HighIsFullSpeed,
    /// Not established for this family. Some boards invert the PWM output, so
    /// writing a byte without knowing the polarity can drive a fan to the
    /// wrong end of its range; the planner refuses.
    Undocumented,
}

/// One Super-I/O family the planner knows, and what a duty needs from it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct FanChipSpec {
    /// The family, for a refusal's message and for a review on a board.
    pub family: &'static str,
    /// The exact chip names the read path's `ite_chip`/`nuvoton_chip` return,
    /// so a caller that already has the name needs no second lookup.
    pub chips: &'static [&'static str],
    /// The chip IDs (`0x20`/`0x21`), for cross-checking against a datasheet.
    /// Documentary: selection is by name, which the read path produces.
    pub ids: &'static [u16],
    /// The duty register for each header, index 0 = the first header. Empty
    /// when the map is not established for the family.
    pub duty_registers: &'static [u8],
    /// How a percentage becomes a byte.
    pub encoding: DutyEncoding,
    /// What the byte's extremes mean.
    pub polarity: DutyPolarity,
}

/// The families this planner supports, and the ones it deliberately refuses.
///
/// See the module docs: an entry whose `encoding` is [`DutyEncoding::Undocumented`]
/// is present so the planner can name it in a refusal rather than fall through
/// to "unknown chip".
pub const CHIPS: &[FanChipSpec] = &[
    // ITE environment controllers with 16-bit counters — the read path's
    // `ite_chip` list. Their software PWM outputs are the six bank-0 registers
    // 0x00..=0x05, one per header, 0-255 with 255 at full speed (`it87.c`;
    // `LibreHardwareMonitor` `IT87XX`).
    FanChipSpec {
        family: "ITE IT86xx/IT87xx",
        chips: &[
            "IT8613E", "IT8620E", "IT8625E", "IT8628E", "IT8631E", "IT8638E", "IT8655E", "IT8665E",
            "IT8686E", "IT8688E", "IT8689E", "IT8696E", "IT8721F", "IT8728F", "IT8771E", "IT8772E",
            "IT8792E", "IT87952E",
        ],
        ids: &[
            0x8613, 0x8620, 0x8625, 0x8628, 0x8631, 0x8638, 0x8655, 0x8665, 0x8686, 0x8688, 0x8689,
            0x8696, 0x8721, 0x8728, 0x8771, 0x8772, 0x8733, 0x8695,
        ],
        duty_registers: &[0x00, 0x01, 0x02, 0x03, 0x04, 0x05],
        encoding: DutyEncoding::PercentTo255,
        polarity: DutyPolarity::HighIsFullSpeed,
    },
    // Nuvoton NCT679x: the fan-count registers are known and read today, but
    // the PWM output registers move between revisions and banks and the cited
    // sources do not agree on a single map. Refused, so a future implementer
    // fills in the table only after reading a board, not a blog post.
    FanChipSpec {
        family: "Nuvoton NCT679x",
        chips: &[
            "NCT6791D",
            "NCT6792D",
            "NCT6792D-A",
            "NCT6793D",
            "NCT6795D",
            "NCT6796D",
            "NCT6796D-R",
            "NCT6797D",
            "NCT6798D",
            "NCT6799D",
        ],
        ids: &[0xC8, 0xC9, 0xD1, 0xD3, 0xD4, 0xD8],
        duty_registers: &[],
        encoding: DutyEncoding::Undocumented,
        polarity: DutyPolarity::Undocumented,
    },
];

/// Why a plan could not be produced. Every refusal names its cause; none of
/// them is "we will guess".
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Refusal {
    /// The chip is not in [`CHIPS`] at all.
    UnknownFamily { chip: String },
    /// The plan is for a platform the write does not exist on.
    NotWindows,
    /// The duty is outside the header's allowed range.
    DutyOutOfRange { duty: u8, min: u8, max: u8 },
    /// The header does not map to a duty register on this chip.
    UnknownHeader { header: String },
    /// The family's PWM register map is not established.
    RegisterMapUnestablished { family: &'static str },
    /// The family's value encoding is not documented in the cited sources.
    EncodingUndocumented { family: &'static str },
    /// The family's PWM polarity is not established.
    PolarityUndocumented { family: &'static str },
}

impl std::fmt::Display for Refusal {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::UnknownFamily { chip } => write!(f, "unknown Super-I/O chip {chip}"),
            Self::NotWindows => f.write_str("fan control is a Windows-only facility"),
            Self::DutyOutOfRange { duty, min, max } => {
                write!(f, "{duty}% is outside {min}%..={max}%")
            }
            Self::UnknownHeader { header } => {
                write!(f, "header {header} has no duty register on this chip")
            }
            Self::RegisterMapUnestablished { family } => {
                write!(f, "the PWM register map for {family} is not established")
            }
            Self::EncodingUndocumented { family } => {
                write!(f, "the duty encoding for {family} is not documented")
            }
            Self::PolarityUndocumented { family } => {
                write!(f, "the PWM polarity for {family} is not established")
            }
        }
    }
}

impl std::error::Error for Refusal {}

/// A planned write: the family, the chip, the header, the register index and
/// the encoded byte. A plain value, so a test compares it whole.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Plan {
    pub family: &'static str,
    pub chip: &'static str,
    pub header: String,
    pub register: u8,
    pub value: u8,
    pub polarity: DutyPolarity,
    /// The duty the plan came from; `None` for a restore, which re-writes a
    /// captured byte rather than a percentage.
    pub percent: Option<u8>,
}

/// The planner for one chip on one platform.
///
/// Constructed once per machine, this holds no state that can be written: it
/// only turns a header and a duty into a [`Plan`], or refuses.
#[derive(Debug, Clone, Copy)]
pub struct FanPlanner {
    spec: &'static FanChipSpec,
    chip: &'static str,
    platform: PlanPlatform,
}

impl FanPlanner {
    /// The planner for `chip` on this host.
    ///
    /// # Errors
    ///
    /// [`Refusal::UnknownFamily`] when `chip` is not in [`CHIPS`].
    pub fn new(chip: &str) -> Result<Self, Refusal> {
        Self::with_platform(chip, PlanPlatform::host())
    }

    /// The planner for `chip` on an explicit platform, so the non-Windows
    /// refusal is testable on any host.
    ///
    /// # Errors
    ///
    /// [`Refusal::UnknownFamily`] when `chip` is not in [`CHIPS`].
    pub fn with_platform(chip: &str, platform: PlanPlatform) -> Result<Self, Refusal> {
        for spec in CHIPS {
            for &name in spec.chips {
                if name == chip {
                    return Ok(Self {
                        spec,
                        chip: name,
                        platform,
                    });
                }
            }
        }
        Err(Refusal::UnknownFamily {
            chip: chip.to_owned(),
        })
    }

    /// The family spec this planner uses.
    #[must_use]
    pub const fn spec(&self) -> &'static FanChipSpec {
        self.spec
    }

    /// The plan for a fan header at `duty_percent`.
    ///
    /// # Errors
    ///
    /// Any [`Refusal`]: an unknown header, a duty outside `MIN_PERCENT..=MAX_PERCENT`,
    /// a family whose encoding, polarity or register map is not established, or
    /// a non-Windows platform.
    pub fn plan(&self, header: &str, duty_percent: u8) -> Result<Plan, Refusal> {
        self.plan_for(header, HeaderKind::Fan, duty_percent)
    }

    /// The plan for a header of a known `kind`, so a pump gets its own floor.
    ///
    /// # Errors
    ///
    /// As [`FanPlanner::plan`], with [`PUMP_FLOOR_PERCENT`] as the floor for a
    /// [`HeaderKind::Pump`].
    pub fn plan_for(
        &self,
        header: &str,
        kind: HeaderKind,
        duty_percent: u8,
    ) -> Result<Plan, Refusal> {
        let register = self.register_for(header)?;
        let floor = match kind {
            HeaderKind::Fan => MIN_PERCENT,
            HeaderKind::Pump => PUMP_FLOOR_PERCENT,
        };
        if duty_percent < floor || duty_percent > MAX_PERCENT {
            return Err(Refusal::DutyOutOfRange {
                duty: duty_percent,
                min: floor,
                max: MAX_PERCENT,
            });
        }
        Ok(Plan {
            family: self.spec.family,
            chip: self.chip,
            header: header.to_owned(),
            register,
            value: encode_percent(duty_percent),
            polarity: self.spec.polarity,
            percent: Some(duty_percent),
        })
    }

    /// The plan that puts a header back to a value captured before a change.
    ///
    /// The original byte is written back verbatim — it is whatever the firmware
    /// left in the register, not a duty this crate chose — so a crash cannot
    /// leave a fan at a value nobody picked. That this is only ever *computed*
    /// here is the point: capturing the byte and calling [`apply`] are the
    /// unbuilt half.
    ///
    /// # Errors
    ///
    /// Any [`Refusal`] except a range one: the captured byte is not a duty and
    /// has no floor.
    pub fn restore(&self, header: &str, original_value: u8) -> Result<Plan, Refusal> {
        let register = self.register_for(header)?;
        Ok(Plan {
            family: self.spec.family,
            chip: self.chip,
            header: header.to_owned(),
            register,
            value: original_value,
            polarity: self.spec.polarity,
            percent: None,
        })
    }

    /// The register for `header`, after the family and platform checks.
    fn register_for(&self, header: &str) -> Result<u8, Refusal> {
        self.check_supported()?;
        let index = header_index(header).ok_or_else(|| Refusal::UnknownHeader {
            header: header.to_owned(),
        })?;
        self.spec
            .duty_registers
            .get(index)
            .copied()
            .ok_or_else(|| Refusal::UnknownHeader {
                header: header.to_owned(),
            })
    }

    /// Refuses a family or platform this planner cannot write to at all.
    fn check_supported(&self) -> Result<(), Refusal> {
        if self.platform != PlanPlatform::Windows {
            return Err(Refusal::NotWindows);
        }
        if self.spec.encoding == DutyEncoding::Undocumented {
            return Err(Refusal::EncodingUndocumented {
                family: self.spec.family,
            });
        }
        if self.spec.polarity == DutyPolarity::Undocumented {
            return Err(Refusal::PolarityUndocumented {
                family: self.spec.family,
            });
        }
        if self.spec.duty_registers.is_empty() {
            return Err(Refusal::RegisterMapUnestablished {
                family: self.spec.family,
            });
        }
        Ok(())
    }
}

/// A header's index from its chip name, e.g. `"Fan 3"` -> `2`.
///
/// The read path names headers `Fan N` (its `fan` constructor), so the planner
/// keys on the same identifier rather than on position.
fn header_index(header: &str) -> Option<usize> {
    let n = header.strip_prefix("Fan ")?.parse::<usize>().ok()?;
    n.checked_sub(1)
}

/// A duty percentage as a 0-255 byte, rounding to nearest.
///
/// `100 -> 255`, `20 -> 51`; the arithmetic is in `u32` so no step can overflow
/// a `u8` before the final, in-range cast.
fn encode_percent(percent: u8) -> u8 {
    ((u32::from(percent) * 255 + 50) / 100) as u8
}

/// The single place a fan write could be added, and it refuses.
///
/// ADR 0054 keeps the write unbuilt until the helper host exists, a PWM
/// register table is validated on the actual board, and a restore path runs on
/// stop, crash and uninstall. This function is the boundary that order
/// requires: it is the one function a future writer may replace, its body
/// performs no I/O, and it fails with a documented reason naming what the write
/// still needs. **Nothing in this crate calls it**, so no fan is ever written.
///
/// # Errors
///
/// Always: [`WriteNotImplemented`], the deliberate refusal of a write that does
/// not exist yet.
pub fn apply(plan: &Plan) -> Result<(), WriteNotImplemented> {
    // Deliberately no I/O. `plan` is the value a future writer would consume;
    // it is only read here so the boundary's shape is real and reviewable.
    let _ = (plan.register, plan.value);
    Err(WriteNotImplemented)
}

/// The refusal returned by [`apply`]: the write is deliberately unbuilt.
///
/// A named type rather than a comment so the boundary is a testable failure,
/// and so a future writer changes exactly one signature.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct WriteNotImplemented;

impl std::fmt::Display for WriteNotImplemented {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(
            "the fan write is deliberately not implemented (ADR 0054): it needs the elevated \
             helper host and pipe server (apps/helper), a PWM register table validated on the \
             actual board, and a restore path that runs on stop, crash and uninstall — none of \
             which exist yet. No code path in this crate reaches this function.",
        )
    }
}

impl std::error::Error for WriteNotImplemented {}

#[cfg(test)]
mod tests {
    use super::*;

    /// A chip the table knows and the planner can plan for.
    const KNOWN: &str = "IT8689E";

    #[test]
    fn a_supported_chip_encodes_a_duty_at_both_ends_of_the_allowed_range() {
        let planner = FanPlanner::with_platform(KNOWN, PlanPlatform::Windows).expect("known chip");

        let low = planner
            .plan("Fan 1", MIN_PERCENT)
            .expect("floor is allowed");
        assert_eq!(low.register, 0x00, "Fan 1 is the first PWM register");
        assert_eq!(low.value, 51, "20 % of 255 rounds to 51");
        assert_eq!(low.percent, Some(MIN_PERCENT));
        assert_eq!(low.polarity, DutyPolarity::HighIsFullSpeed);

        let high = planner
            .plan("Fan 6", MAX_PERCENT)
            .expect("ceiling is allowed");
        assert_eq!(high.register, 0x05, "Fan 6 is the sixth PWM register");
        assert_eq!(high.value, 255, "100 % is a full byte");
        assert_eq!(high.chip, KNOWN);
    }

    #[test]
    fn an_unlisted_chip_is_refused_rather_than_guessed() {
        let err =
            FanPlanner::with_platform("NCT6687D", PlanPlatform::Windows).expect_err("unknown");
        assert_eq!(
            err,
            Refusal::UnknownFamily {
                chip: "NCT6687D".to_owned()
            }
        );
    }

    #[test]
    fn a_registered_family_with_an_undocumented_encoding_is_refused() {
        // The Nuvoton entry is present so it can be named, not so it can be
        // guessed at: its PWM map is not settled in the sources.
        let planner = FanPlanner::with_platform("NCT6798D", PlanPlatform::Windows).expect("listed");
        assert_eq!(
            planner.plan("Fan 1", 50),
            Err(Refusal::EncodingUndocumented {
                family: "Nuvoton NCT679x"
            })
        );
    }

    #[test]
    fn a_duty_below_its_floor_or_above_the_ceiling_is_refused() {
        let planner = FanPlanner::with_platform(KNOWN, PlanPlatform::Windows).expect("known chip");

        assert_eq!(
            planner.plan("Fan 1", MIN_PERCENT - 1),
            Err(Refusal::DutyOutOfRange {
                duty: MIN_PERCENT - 1,
                min: MIN_PERCENT,
                max: MAX_PERCENT,
            })
        );
        assert_eq!(
            planner.plan_for("Fan 1", HeaderKind::Pump, PUMP_FLOOR_PERCENT - 1),
            Err(Refusal::DutyOutOfRange {
                duty: PUMP_FLOOR_PERCENT - 1,
                min: PUMP_FLOOR_PERCENT,
                max: MAX_PERCENT,
            }),
            "a pump is held at its own floor, above the fan floor"
        );
        assert_eq!(
            planner.plan("Fan 1", MAX_PERCENT + 1),
            Err(Refusal::DutyOutOfRange {
                duty: MAX_PERCENT + 1,
                min: MIN_PERCENT,
                max: MAX_PERCENT,
            })
        );
    }

    #[test]
    fn an_unmappable_header_is_refused_and_the_reason_names_it() {
        let planner = FanPlanner::with_platform(KNOWN, PlanPlatform::Windows).expect("known chip");

        // Not a `Fan N` identifier at all.
        assert_eq!(
            planner.plan("CPU_FAN", 50),
            Err(Refusal::UnknownHeader {
                header: "CPU_FAN".to_owned()
            })
        );
        // A `Fan N` beyond this chip's six registers.
        assert_eq!(
            planner.restore("Fan 7", 0x80),
            Err(Refusal::UnknownHeader {
                header: "Fan 7".to_owned()
            })
        );
    }

    #[test]
    fn a_plan_is_refused_on_a_non_windows_platform() {
        let planner =
            FanPlanner::with_platform(KNOWN, PlanPlatform::NotWindows).expect("known chip");
        assert_eq!(planner.plan("Fan 1", 50), Err(Refusal::NotWindows));
        assert_eq!(planner.restore("Fan 1", 0x80), Err(Refusal::NotWindows));
    }

    #[test]
    fn the_restore_plan_returns_exactly_the_captured_value() {
        let planner = FanPlanner::with_platform(KNOWN, PlanPlatform::Windows).expect("known chip");

        let restore = planner
            .restore("Fan 3", 0x9C)
            .expect("restore is plannable");
        assert_eq!(
            restore.value, 0x9C,
            "the captured byte is written back verbatim"
        );
        assert_eq!(restore.register, 0x02, "Fan 3 is the third PWM register");
        assert_eq!(restore.percent, None, "a restore is not a duty");
        assert_eq!(restore.header, "Fan 3");
    }

    #[test]
    fn the_refused_write_point_refuses_and_names_what_it_needs() {
        let planner = FanPlanner::with_platform(KNOWN, PlanPlatform::Windows).expect("known chip");
        let plan = planner.plan("Fan 1", 50).expect("a plan exists");

        let err = apply(&plan).expect_err("the write is deliberately unbuilt");
        assert_eq!(err, WriteNotImplemented);
        let message = err.to_string();
        assert!(message.contains("not implemented"), "{message}");
        assert!(
            message.contains("validated on the actual board"),
            "{message}"
        );
        assert!(message.contains("helper host"), "{message}");
    }

    #[test]
    fn the_planner_module_cannot_reach_a_device_by_itself() {
        // The module must perform no I/O. The tokens are assembled so this
        // assertion's own text cannot satisfy the search it runs.
        let src = include_str!("fan_plan.rs");
        for token in [
            concat!("Device", "IoControl"),
            concat!("Pawn", "Io"),
            concat!("io", "ctl_"),
            concat!("out", "b("),
            concat!("in", "b("),
            concat!("Physical", "Drive"),
        ] {
            assert!(
                !src.contains(token),
                "the planner must not perform device I/O, yet its source contains {token}"
            );
        }
    }

    #[test]
    fn no_chip_name_appears_in_two_specs() {
        let mut seen: Vec<&str> = Vec::new();
        for spec in CHIPS {
            for &name in spec.chips {
                assert!(!seen.contains(&name), "{name} is listed twice");
                seen.push(name);
            }
        }
    }
}
