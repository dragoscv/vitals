//! `vitals-sensors.exe` — read-only CPU temperature, package power and board
//! fan speed service, plus the two privileged fan commands a human runs by hand
//! (`fan-probe`, `set-fan`) while a board's write path is being validated.
//!
//! Commands: `service` | `read` | `fan-probe` |
//! `set-fan --header "Fan N" --percent P [--kind fan|pump] [--hold-ms N] |
//! `install [--pawnio-setup <path>] | `uninstall` | `version`.

#[cfg(windows)]
mod install;
#[cfg(windows)]
mod sensor;
#[cfg(windows)]
mod server;
#[cfg(windows)]
mod service;

const USAGE: &str = "usage: vitals-sensors <service|read|fan-probe|\
set-fan --header \"Fan N\" --percent P [--kind fan|pump] [--hold-ms N]|\
install [--pawnio-setup <path>]|uninstall|version>";

#[cfg(not(windows))]
fn main() {
    let _ = USAGE;
    println!("vitals-sensors: windows only");
}

#[cfg(windows)]
fn main() {
    std::process::exit(run(&std::env::args().skip(1).collect::<Vec<_>>()));
}

#[cfg(windows)]
fn run(args: &[String]) -> i32 {
    use vitals_sensors::exit;

    let fail = |f: install::Failure| {
        eprintln!("vitals-sensors: {}", f.message);
        f.code
    };
    match args.first().map(String::as_str) {
        Some("version" | "--version" | "-V") => {
            println!("vitals-sensors {}", env!("CARGO_PKG_VERSION"));
            exit::OK
        }
        Some("service") => match service::run_dispatcher() {
            Ok(()) => exit::OK,
            Err(e) => {
                eprintln!("vitals-sensors: {e}");
                exit::FAILED
            }
        },
        Some("read") => read_once(),
        Some("fan-probe") if args.len() == 1 => fan_probe(),
        Some("set-fan") => set_fan(&args[1..]),
        Some("install") => {
            let setup = match &args[1..] {
                [] => None,
                [flag, path] if flag == "--pawnio-setup" => Some(std::path::PathBuf::from(path)),
                _ => {
                    eprintln!("{USAGE}");
                    return exit::USAGE;
                }
            };
            install::install(setup.as_deref()).map_or_else(fail, |()| exit::OK)
        }
        Some("uninstall") if args.len() == 1 => {
            install::uninstall().map_or_else(fail, |()| exit::OK)
        }
        _ => {
            eprintln!("{USAGE}");
            exit::USAGE
        }
    }
}

/// Admin console debug: open the driver directly and print two readings a
/// second apart, the second carrying package power (a rate needs two reads).
#[cfg(windows)]
fn read_once() -> i32 {
    use vitals_sensors::{Reading, exit};

    let mut r = sensor::Sensor::open().and_then(|mut s| {
        let _ = s.read()?;
        std::thread::sleep(std::time::Duration::from_secs(1));
        s.read()
    });
    if let Ok(reading) = r.as_mut() {
        match vitals_sensors::superio::SuperIo::open() {
            Ok(Some(chip)) => {
                reading.super_io = Some(chip.name().to_owned());
                match chip.fans() {
                    Ok(fans) => reading.fans = fans,
                    Err(e) => eprintln!("fans: {e}"),
                }
            }
            Ok(None) => eprintln!("fans: no supported Super-I/O chip"),
            Err(e) => eprintln!("fans: {e}"),
        }
    }
    let r = r.unwrap_or_else(Reading::failure);
    println!("{}", r.to_json());
    if r.ok {
        exit::OK
    } else if r.error.as_deref().is_some_and(|e| e.contains("0x80070005")) {
        exit::NOT_ELEVATED
    } else {
        exit::FAILED
    }
}

/// The arguments `set-fan` accepts, after parsing.
#[cfg(windows)]
#[derive(Debug, PartialEq, Eq)]
struct SetFan {
    header: String,
    percent: u8,
    kind: vitals_sensors::fan_plan::HeaderKind,
    hold_ms: u64,
    allow_lower: bool,
}

/// Parses `set-fan` arguments. Pure, so the contract is pinned by a test on
/// any host rather than only where the driver exists.
#[cfg(windows)]
fn parse_set_fan(args: &[String]) -> Result<SetFan, String> {
    use vitals_sensors::fan_plan::HeaderKind;

    let mut header = None;
    let mut percent = None;
    let mut kind = HeaderKind::Fan;
    let mut hold_ms = 5_000_u64;
    let mut allow_lower = false;
    let mut it = args.iter();
    while let Some(arg) = it.next() {
        match arg.as_str() {
            "--header" => header = Some(it.next().ok_or("--header needs a value")?.clone()),
            "--percent" => {
                percent = Some(
                    it.next()
                        .ok_or("--percent needs a value")?
                        .parse::<u8>()
                        .map_err(|e| format!("--percent: {e}"))?,
                );
            }
            "--kind" => {
                kind = match it.next().ok_or("--kind needs a value")?.as_str() {
                    "fan" => HeaderKind::Fan,
                    "pump" => HeaderKind::Pump,
                    other => return Err(format!("--kind {other} is not fan or pump")),
                };
            }
            "--hold-ms" => {
                hold_ms = it
                    .next()
                    .ok_or("--hold-ms needs a value")?
                    .parse::<u64>()
                    .map_err(|e| format!("--hold-ms: {e}"))?;
            }
            "--allow-lower" => allow_lower = true,
            other => return Err(format!("unexpected argument {other}")),
        }
    }
    Ok(SetFan {
        header: header.ok_or("--header is required")?,
        percent: percent.ok_or("--percent is required")?,
        kind,
        hold_ms,
        allow_lower,
    })
}

/// Whether taking a header from `before` (its current PWM byte) down to `value`
/// must be refused. A pump is **never** lowered — on the board this was written
/// for the pump sits over the processor, and a pump turned down is a machine
/// that throttles — and a fan is only lowered when the caller asked, so a
/// calibration write cannot silently quieten a header the person believes is
/// breathing.
#[cfg(windows)]
fn lowering_is_refused(
    kind: vitals_sensors::fan_plan::HeaderKind,
    before: u8,
    value: u8,
    allow_lower: bool,
) -> bool {
    use vitals_sensors::fan_plan::{HeaderKind, PWM_DUTY_MASK};
    let lower = value < (before & PWM_DUTY_MASK);
    lower && (kind == HeaderKind::Pump || !allow_lower)
}

/// Read-only: names the chip and every header it counts. The calibration step
/// that has to run before any write.
#[cfg(windows)]
fn fan_probe() -> i32 {
    use vitals_sensors::exit;

    let io = match vitals_sensors::superio::SuperIo::open() {
        Ok(Some(io)) => io,
        Ok(None) => {
            eprintln!("fan-probe: no supported Super-I/O chip");
            return exit::FAILED;
        }
        Err(e) => {
            eprintln!("fan-probe: {e} (run from an elevated console)");
            return exit::FAILED;
        }
    };
    println!("chip: {}", io.name());
    match io.fans() {
        Ok(fans) => {
            for f in fans {
                println!("{} {} rpm", f.name, f.rpm.round());
            }
        }
        Err(e) => eprintln!("fans: {e}"),
    }
    // The PWM control registers, read-only: the numbers ADR 0054 requires to
    // be validated on the actual board before any write is switched on. This
    // prints the register each header's duty would go to (the table's own
    // data) and what is in it now, so a person can compare it against the
    // board's own fan utility. Bit 7 set means the chip's firmware curve is
    // driving the header (`it87.c`: `pwm_mode` reads it as "Automatic"); the
    // low seven bits are the manual duty. Nothing here writes.
    match vitals_sensors::fan_plan::FanPlanner::new(io.name()) {
        Ok(planner) => {
            println!(
                "pwm control registers for {} (bit 7 set = the chip's own curve):",
                planner.spec().family
            );
            for index in 0..planner.spec().duty_registers.len() {
                let header = format!("Fan {}", index + 1);
                match planner.plan(&header, vitals_sensors::fan_plan::MAX_PERCENT) {
                    Ok(plan) => match io.read_pwm(&plan) {
                        Ok(byte) => println!(
                            "  {header}  reg {:#04x} = {}",
                            plan.register,
                            describe_pwm(byte)
                        ),
                        Err(e) => eprintln!("  {header}: read failed: {e}"),
                    },
                    Err(e) => println!("  {header}: {e}"),
                }
            }
        }
        Err(e) => println!("pwm control registers: {e}"),
    }
    exit::OK
}

/// A PWM control byte as "automatic" or "manual at N %", for `fan-probe`.
///
/// The inverse of [`vitals_sensors::fan_plan`]'s encoder, rounded the same way,
/// so a value this prints as "manual at 63 %" is a value a write of 63 % would
/// produce. Read-only and pure, so the formatting is pinned by a test.
#[cfg(windows)]
fn describe_pwm(byte: u8) -> String {
    use vitals_sensors::fan_plan::{PWM_AUTO_BIT, PWM_DUTY_MASK};
    let duty = u32::from(byte & PWM_DUTY_MASK);
    let percent = (duty * 100 + u32::from(PWM_DUTY_MASK) / 2) / u32::from(PWM_DUTY_MASK);
    if byte & PWM_AUTO_BIT != 0 {
        format!("{byte:#04x} (automatic, chip curve)")
    } else {
        format!("{byte:#04x} (manual, {percent}%)")
    }
}

/// Privileged, one header at a time: arm software PWM, write a manual duty,
/// hold so the change is visible, then always restore. The single-header shape
/// is deliberate — a person watches one fan at a time.
#[cfg(windows)]
fn set_fan(args: &[String]) -> i32 {
    use vitals_sensors::exit;
    use vitals_sensors::fan_plan::FanPlanner;

    let opts = match parse_set_fan(args) {
        Ok(opts) => opts,
        Err(e) => {
            eprintln!("set-fan: {e}");
            eprintln!("{USAGE}");
            return exit::USAGE;
        }
    };
    let io = match vitals_sensors::superio::SuperIo::open() {
        Ok(Some(io)) => io,
        Ok(None) => {
            eprintln!("set-fan: no supported Super-I/O chip");
            return exit::FAILED;
        }
        Err(e) => {
            eprintln!("set-fan: {e} (run from an elevated console)");
            return exit::FAILED;
        }
    };
    let planner = match FanPlanner::new(io.name()) {
        Ok(p) => p,
        Err(e) => {
            eprintln!("set-fan: {e}");
            return exit::FAILED;
        }
    };
    let plan = match planner.plan_for(&opts.header, opts.kind, opts.percent) {
        Ok(p) => p,
        Err(e) => {
            eprintln!("set-fan: {e}");
            return exit::FAILED;
        }
    };
    let before = match io.read_pwm(&plan) {
        Ok(v) => v,
        Err(e) => {
            eprintln!("set-fan: {e}");
            return exit::FAILED;
        }
    };
    if lowering_is_refused(opts.kind, before, plan.value, opts.allow_lower) {
        eprintln!(
            "set-fan: refusing to lower {} to {}% (currently {:#04x}); a pump is never lowered \
             and a fan needs --allow-lower",
            opts.header, opts.percent, before
        );
        return exit::FAILED;
    }
    eprintln!(
        "set-fan: {} on {} ({}) — arming bit 0 of {:#04x}, writing {:#04x} (was {:#04x})",
        opts.header,
        io.name(),
        plan.family,
        plan.arm.unwrap_or(0),
        plan.value,
        before
    );
    let restore = match io.write_duty(&plan) {
        Ok(r) => r,
        Err(e) => {
            eprintln!("set-fan: {e}");
            return exit::FAILED;
        }
    };
    let deadline = std::time::Instant::now() + std::time::Duration::from_millis(opts.hold_ms);
    loop {
        match io.fans() {
            Ok(fans) => {
                if let Some(f) = fans.iter().find(|f| f.name == opts.header) {
                    println!("{} {} rpm", f.name, f.rpm.round());
                }
            }
            Err(e) => eprintln!("set-fan: read failed: {e}"),
        }
        if std::time::Instant::now() >= deadline {
            break;
        }
        std::thread::sleep(std::time::Duration::from_millis(500));
    }
    match io.restore_duty(&restore) {
        Ok(()) => {
            eprintln!(
                "set-fan: restored {} to {:#04x}",
                restore.header, restore.pwm_before
            );
            exit::OK
        }
        Err(e) => {
            eprintln!("set-fan: RESTORE FAILED: {e}");
            exit::FAILED
        }
    }
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;
    use vitals_sensors::fan_plan::HeaderKind;

    fn args(items: &[&str]) -> Vec<String> {
        items.iter().map(|s| (*s).to_owned()).collect()
    }

    #[test]
    fn set_fan_parses_every_flag_with_its_defaults() {
        let minimal = parse_set_fan(&args(&["--header", "Fan 3", "--percent", "60"]))
            .expect("the two required flags are enough");
        assert_eq!(minimal.header, "Fan 3");
        assert_eq!(minimal.percent, 60);
        assert_eq!(minimal.kind, HeaderKind::Fan);
        assert_eq!(minimal.hold_ms, 5_000);
        assert!(!minimal.allow_lower);

        let full = parse_set_fan(&args(&[
            "--header",
            "Fan 5",
            "--percent",
            "100",
            "--kind",
            "pump",
            "--hold-ms",
            "250",
            "--allow-lower",
        ]))
        .expect("every flag together");
        assert_eq!(full.kind, HeaderKind::Pump);
        assert_eq!(full.hold_ms, 250);
        assert!(full.allow_lower);
    }

    #[test]
    fn set_fan_requires_a_header_and_a_percent() {
        assert!(parse_set_fan(&[]).is_err(), "nothing given");
        assert!(
            parse_set_fan(&args(&["--header", "Fan 1"])).is_err(),
            "a percent is required too"
        );
        assert!(
            parse_set_fan(&args(&["--percent", "50"])).is_err(),
            "a header is required"
        );
        assert!(
            parse_set_fan(&args(&["--kind", "pumptom"])).is_err(),
            "an unknown kind"
        );
        assert!(
            parse_set_fan(&args(&["--nope"])).is_err(),
            "an unknown flag"
        );
    }

    #[test]
    fn lowering_is_refused_for_a_pump_always_and_a_fan_unless_asked() {
        // `before` 0x80 means the chip's own curve was driving the header and
        // the manual duty stood at 0; 25 is above 0, so this is a raise.
        assert!(!lowering_is_refused(HeaderKind::Pump, 0x80, 25, false));
        // 0x60 is a manual duty of 96; 25 is below it, so a lowering.
        assert!(lowering_is_refused(HeaderKind::Pump, 0x60, 25, false));
        assert!(
            lowering_is_refused(HeaderKind::Pump, 0x60, 25, true),
            "a pump is never lowered, even when asked"
        );
        assert!(lowering_is_refused(HeaderKind::Fan, 0x60, 25, false));
        assert!(
            !lowering_is_refused(HeaderKind::Fan, 0x60, 25, true),
            "a fan may be lowered when the caller asked"
        );
        assert!(
            !lowering_is_refused(HeaderKind::Fan, 0x10, 25, false),
            "raising is always allowed"
        );
    }

    #[test]
    fn describe_pwm_names_the_chip_curve_and_the_manual_duty() {
        // Bit 7 set means the firmware's own curve drives the header
        // (`it87.c`: `pwm_mode` reads it as "Automatic"), whatever the low bits
        // hold; without it, the low seven bits are the manual duty.
        assert_eq!(describe_pwm(0x80), "0x80 (automatic, chip curve)");
        assert_eq!(describe_pwm(0xf0), "0xf0 (automatic, chip curve)");
        assert_eq!(describe_pwm(0x00), "0x00 (manual, 0%)");
        assert_eq!(describe_pwm(0x7f), "0x7f (manual, 100%)");
    }

    #[test]
    fn describe_pwm_round_trips_every_duty_the_planner_can_produce() {
        // `fan-probe` must show the percentage a write of that number would
        // produce, so the formatter has to invert the encoder across the whole
        // allowed range, not just at the ends.
        use vitals_sensors::fan_plan::{FanPlanner, MAX_PERCENT, MIN_PERCENT};
        let planner = FanPlanner::new("IT8689E").expect("a known chip");
        for percent in MIN_PERCENT..=MAX_PERCENT {
            let value = planner.plan("Fan 1", percent).expect("in range").value;
            assert_eq!(
                describe_pwm(value),
                format!("{value:#04x} (manual, {percent}%)"),
                "the formatter disagreed with the encoder at {percent}%"
            );
        }
    }
}
