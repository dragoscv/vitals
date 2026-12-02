//! The Vitals desktop shell.
//!
//! Deliberately thin. The webview renders; it does not compute. Every
//! measurement happens in Rust on a dedicated sampler thread and arrives as
//! prepared frames, because a task manager whose own UI thread is busy
//! aggregating numbers will misreport the machine it is measuring.

pub mod agents;
pub mod alerts;
pub mod autostart;
pub mod benchmarks;
pub mod channels;
pub mod commands;
pub mod crashlog;
pub mod data_migration;
#[cfg(windows)]
pub mod devclean;
pub mod distribution;
#[cfg(windows)]
pub mod drivecleanup;
#[cfg(windows)]
pub mod drivemove;
// The weekly safe clean-up and the per-volume drive history.
#[cfg(windows)]
pub mod drive_schedule;
pub mod hardware;
pub mod health;
pub mod history;
pub mod hud;
pub mod inventory;
pub mod ipc;
pub mod launch;
#[cfg(target_os = "macos")]
pub mod macos_actions;
pub mod mqtt;
pub mod prereq;
pub mod sampling;
pub mod server;
// Measures the boot window through vitals-win's accumulator; there is no
// equivalent backend elsewhere yet (ADR 0007).
#[cfg(windows)]
pub mod startup_impact;
pub mod state;
pub mod store;
pub mod taskbar;
pub mod tray;
pub mod updates;
pub mod users;
pub mod watchdog;
pub mod webview_log;
// The desktop widget windows: one chromeless overlay per widget instance,
// created on demand. See `widgets` for why the list lives on this side.
pub mod widgets;

use tauri::Manager;

/// Builds and runs the application.
///
/// # Panics
///
/// Panics if the Tauri runtime cannot start, which is unrecoverable.
#[allow(clippy::expect_used)]
pub fn run() {
    // Before anything can start a child (DEV-3: the per-user update's setup
    // ran under RunAsInvoker and restarted us with it in the environment).
    #[cfg(windows)]
    vitals_win::install::clear_inherited_compat_layer();

    // Decided before the builder exists: two of these modes must never
    // create a window, and one of them is the elevated child that a running
    // instance is waiting on right now.
    //
    // And before anything touches the disk (SEC2-1): the elevated children
    // inherit the environment of the unelevated user who started them, so
    // a log directory resolved from `%LOCALAPPDATA%` is a folder that user
    // chose. A junction planted there turned `vitals.log` and `crash.dmp`
    // into an administrator write to any file on the machine. Headless
    // modes therefore log to stderr only and write no crash files at all.
    let mode = launch::classify(std::env::args().skip(1));
    let headless = launch::is_headless(&mode);
    init_logging(!headless);
    tracing::debug!(?mode, args = ?std::env::args().collect::<Vec<_>>(), "launch classified");
    match mode {
        launch::LaunchMode::SetReplacement { .. }
        | launch::LaunchMode::LaunchRealTaskManager
        | launch::LaunchMode::ElevatedProcessAction { .. }
        | launch::LaunchMode::ElevatedStartupAction { .. }
        | launch::LaunchMode::ElevatedStorageCleanup { .. }
        | launch::LaunchMode::ElevatedCompactVhd { .. }
        | launch::LaunchMode::RemoveMachineInstall => {
            std::process::exit(launch::run_headless(&mode));
        }
        launch::LaunchMode::AsTaskManager => {
            // Two very different callers arrive with the same command line.
            // The taskbar menu and Ctrl+Shift+Esc mean "the user wants a
            // task manager", and Vitals is it. But `taskmgr.exe` also
            // re-launches *itself* elevated on every start, and the hook
            // redirects that launch here too — so when we arrive elevated
            // (a person's shortcut never is), the user (or Vitals, via
            // "Open Windows Task Manager") asked for the real one, and
            // showing a window would hijack that request. Being elevated is
            // exactly what the real Task Manager needed, so hand it on.
            if launch::handed_off_from_task_manager() {
                std::process::exit(launch::run_headless(
                    &launch::LaunchMode::LaunchRealTaskManager,
                ));
            }
            tracing::info!("launched in place of Task Manager");
        }
        launch::LaunchMode::Normal => {}
    }

    // After classification and only for the app proper, for the reason
    // above. A native fault is not a panic and would otherwise leave nothing
    // behind (PERF-8).
    #[cfg(windows)]
    if let Err(error) = vitals_win::crash::install(&crashlog::log_dir()) {
        tracing::warn!(%error, "crash dumps are off");
    }

    // Only for the app proper: an elevated child that crashed should not be
    // relaunched as a second window. `--minimized` because whoever was
    // looking at the window just watched it vanish; bringing it back in their
    // face a minute later is worse than a tray icon that is simply there.
    #[cfg(windows)]
    if !vitals_win::crash::register_restart("--minimized") {
        tracing::warn!("Windows refused the restart-after-crash registration");
    }

    // Before the webview and its store load: move the frontend's files if this
    // install predates the identifier change (ADR 0057), so settings and the
    // dashboard layout are not seen as lost after the update.
    data_migration::run_if_needed();

    tauri::Builder::default()
        // Single instance must be registered first so a second launch is
        // routed to the running window instead of starting a second sampler.
        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                // `show` as well as unminimise: an instance started minimised
                // to the tray has a hidden window, and a second launch is the
                // user asking for it.
                let _ = window.show();
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }))
        .plugin(tauri_plugin_os::init())
        .plugin(tauri_plugin_store::Builder::new().build())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_notification::init())
        // `--minimized` is what the Run-key entry passes back to us; the
        // frontend reads it via `get_launch_options` and skips the reveal.
        .plugin(
            tauri_plugin_autostart::Builder::new()
                .args(["--minimized"])
                .app_name("Vitals")
                .build(),
        )
        .manage(state::AppState::new())
        .manage(server::LanServer::new())
        .manage(mqtt::Mqtt::new())
        // Reading is its own state: its own switch, its own connection, and
        // its own lifetime, so turning publishing off cannot stop the room
        // sensor from being read.
        .manage(mqtt::MqttReads::new())
        .manage(alerts::Alerts::new())
        .manage(std::sync::Arc::new(channels::Channels::new()))
        .manage(agents::Agents::new())
        .manage(updates::PendingInstall::default())
        .plugin(updater_plugin())
        // The sampler starts with the app and stops when the handle drops at
        // shutdown. Managed so it stays alive for the process lifetime —
        // dropping the handle would silently stop all sampling.
        .setup(setup)
        .on_window_event(on_window_event)
        .invoke_handler(handler())
        .build(tauri::generate_context!())
        .expect("failed to start the Vitals application")
        .run(on_run_event);
}

/// The scope switch rides on every setup the plugin starts, from the
/// background download and from the Settings panel alike (DEV-3).
#[cfg(feature = "self-update")]
fn updater_plugin() -> impl tauri::plugin::Plugin<tauri::Wry> {
    tauri_plugin_updater::Builder::new()
        .installer_args(updates::scope_args())
        .build()
}

/// A store build is updated by the store: App Review rejects an app that
/// downloads and replaces its own code (guideline 2.4.5), so the updater
/// is not compiled in at all and an empty plugin keeps the chain uniform.
#[cfg(not(feature = "self-update"))]
fn updater_plugin() -> impl tauri::plugin::Plugin<tauri::Wry> {
    tauri::plugin::Builder::<tauri::Wry>::new("vitals-store-updates").build()
}

/// stderr for a developer, plus a capped file for everyone else — a release
/// build has no console, so without the file a warning logged in the field
/// was written to nowhere. The panic hook goes in first so even a panic
/// during setup leaves `crash.txt`.
///
/// `to_file: false` for the headless and elevated modes: stderr only, no
/// panic file, nothing created on disk (SEC2-1).
fn init_logging(to_file: bool) {
    use tracing_subscriber::prelude::*;

    let filter = tracing_subscriber::EnvFilter::try_from_env("VITALS_LOG")
        .unwrap_or_else(|_| tracing_subscriber::EnvFilter::new("info"));
    if !to_file {
        tracing_subscriber::registry()
            .with(filter)
            .with(tracing_subscriber::fmt::layer().with_writer(std::io::stderr))
            .init();
        return;
    }
    let dir = crashlog::log_dir();
    crashlog::install_panic_hook(dir.clone());
    tracing_subscriber::registry()
        .with(filter)
        .with(tracing_subscriber::fmt::layer())
        .with(
            tracing_subscriber::fmt::layer()
                .with_ansi(false)
                .with_writer(crashlog::CappedLog::new(crashlog::open_log(&dir))),
        )
        .init();
}

/// The machine's host name, for the alerts that leave it.
///
/// Empty rather than a placeholder when the platform cannot say: a wrong name
/// on someone's dashboard is worse than a blank one.
pub(crate) fn host_name() -> String {
    #[cfg(windows)]
    {
        vitals_win::hostinfo::read().hostname
    }
    #[cfg(target_os = "macos")]
    {
        vitals_macos::host_info().hostname
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    {
        String::new()
    }
}

/// Every command the webview may call.
///
/// Its own function because the list is long enough to push `run()` past
/// clippy's line budget, and because `scripts/check-drift.ps1` reads this
/// exact `generate_handler![...]` block to compare against the frontend's
/// `invoke` calls — keep the macro call shape intact.
// The body is one macro call listing every command; splitting it would mean
// two handlers, which Tauri does not support, and the list only grows.
#[allow(clippy::too_many_lines)]
fn handler() -> impl Fn(tauri::ipc::Invoke) -> bool + Send + Sync + 'static {
    tauri::generate_handler![
        commands::get_host_info,
        commands::get_capabilities,
        commands::request_keyframe,
        commands::set_sample_rate,
        commands::get_launch_options,
        commands::show_main_window,
        // Webview errors into the capped log file. No `cfg`: every build has
        // a webview that can throw, and every window may report its own.
        webview_log::log_webview,
        // Process actions: Windows bodies in `commands`, macOS bodies in
        // `macos_actions` re-exported into `commands` under the same names.
        #[cfg(any(windows, target_os = "macos"))]
        commands::plan_terminate_process,
        #[cfg(any(windows, target_os = "macos"))]
        commands::plan_suspend_process,
        #[cfg(any(windows, target_os = "macos"))]
        commands::terminate_process,
        #[cfg(any(windows, target_os = "macos"))]
        commands::suspend_process,
        #[cfg(any(windows, target_os = "macos"))]
        commands::resume_process,
        commands::process_action_as_admin,
        #[cfg(any(windows, target_os = "macos"))]
        commands::set_process_priority,
        #[cfg(windows)]
        commands::set_process_affinity,
        // Per-process detail the sampler deliberately does not carry:
        // efficiency mode needs a handle per process, and handles and
        // modules cost megabytes. All four are asked for one row at a time,
        // when the user opens that row.
        commands::get_efficiency_mode,
        commands::set_efficiency_mode,
        commands::get_process_handles,
        commands::get_process_modules,
        commands::get_executable_path,
        #[cfg(windows)]
        commands::get_process_icons,
        #[cfg(windows)]
        commands::bring_process_to_front,
        // Shell integrations. No `cfg`: the non-Windows builds answer
        // `Unsupported`, which the UI can render, rather than Tauri
        // reporting a command that does not exist.
        commands::open_file_location,
        commands::show_file_properties,
        // Task Manager replacement (IFEO). Same no-`cfg` argument: the
        // non-Windows stubs answer `Unsupported`. Desktop-only on purpose —
        // a phone must not be able to rewrite HKLM on a paired PC.
        commands::get_taskmgr_replacement,
        commands::set_taskmgr_replacement,
        commands::launch_real_taskmgr,
        distribution::get_distribution,
        autostart::get_autostart,
        autostart::set_autostart,
        // On-demand inventories. Request/response rather than pushed:
        // slow to gather, rarely changing, and only wanted while their
        // own screen is open. See `inventory` for the full argument.
        #[cfg(windows)]
        inventory::get_connections,
        #[cfg(windows)]
        inventory::get_startup,
        // Startup and service changes. Desktop-only: each may raise a UAC
        // prompt, and a paired phone must never be able to do that.
        #[cfg(windows)]
        inventory::set_startup_enabled,
        #[cfg(windows)]
        inventory::control_service,
        #[cfg(windows)]
        inventory::set_service_start_type,
        #[cfg(windows)]
        inventory::get_installed_apps,
        #[cfg(windows)]
        inventory::uninstall_app,
        #[cfg(windows)]
        inventory::get_sensors,
        #[cfg(windows)]
        inventory::get_sensors_service,
        #[cfg(windows)]
        inventory::setup_sensors_service,
        // Hardware inventory and the Device Manager list, on demand from the
        // Devices screen. Desktop-only: both identify the machine.
        #[cfg(windows)]
        hardware::get_hardware,
        #[cfg(windows)]
        hardware::get_device_tree,
        // The lag watchdog's settings, logon entry and sound test. Desktop
        // only: a phone has no business choosing this machine's alarms.
        #[cfg(windows)]
        watchdog::get_watchdog_status,
        #[cfg(windows)]
        watchdog::set_watchdog_config,
        #[cfg(windows)]
        watchdog::test_watchdog_sound,
        // Storage. Scan and cleanup are async so their cancel commands never
        // queue behind the very operation they are meant to stop.
        #[cfg(windows)]
        inventory::get_volumes,
        #[cfg(windows)]
        inventory::scan_storage,
        #[cfg(windows)]
        inventory::cancel_storage_scan,
        #[cfg(windows)]
        inventory::find_cleanup_candidates,
        #[cfg(windows)]
        inventory::cancel_cleanup_search,
        #[cfg(windows)]
        inventory::get_storage_children,
        #[cfg(windows)]
        inventory::get_storage_map,
        // The review basket. Desktop-only: a paired phone must never be able
        // to move this machine's files, even into the Recycle Bin.
        #[cfg(windows)]
        inventory::recycle_storage_items,
        // Windows' own cleanup tools, one UAC prompt per action. Desktop-only
        // for the same reason as the basket.
        #[cfg(windows)]
        inventory::run_windows_cleanup,
        #[cfg(windows)]
        inventory::get_file_holders,
        // Developer cleanup: build output, worktrees, caches, Docker, virtual
        // disks. Desktop-only like the basket; ids only cross the boundary.
        #[cfg(windows)]
        devclean::default_dev_roots,
        #[cfg(windows)]
        devclean::scan_dev_cleanup,
        #[cfg(windows)]
        devclean::cancel_dev_cleanup_scan,
        #[cfg(windows)]
        devclean::run_dev_cleanup,
        // Per-drive clean-up wizard: analysis kept here, ids only cross.
        #[cfg(windows)]
        drivecleanup::analyse_drive_cleanup,
        #[cfg(windows)]
        drivecleanup::cancel_drive_cleanup_analysis,
        #[cfg(windows)]
        drivecleanup::run_drive_cleanup,
        // Guided disk move (ADR-0040): plan kept here, ids only cross.
        #[cfg(windows)]
        drivemove::plan_drive_move,
        #[cfg(windows)]
        drivemove::run_drive_move,
        #[cfg(windows)]
        drivemove::open_docker_desktop,
        #[cfg(windows)]
        drivemove::check_docker_disk,
        // The weekly safe clean-up and the drive history. Desktop-only like
        // the wizard: a phone must not schedule deletions on this PC.
        #[cfg(windows)]
        drive_schedule::set_drive_schedules,
        #[cfg(windows)]
        drive_schedule::set_drive_schedule_strings,
        #[cfg(windows)]
        drive_schedule::get_drive_history,
        // Benchmarks. The extreme case of the on-demand argument above:
        // a suite occupies every core for seconds, so it is only ever
        // started by the user from its own screen.
        #[cfg(windows)]
        benchmarks::list_benchmarks,
        #[cfg(windows)]
        benchmarks::run_benchmarks,
        // App history and logon sessions. Both have non-Windows
        // fallbacks, so unlike the inventories above they need no `cfg`
        // here — the fallback answers on every other platform rather
        // than the command simply not existing.
        history::get_app_history,
        history::clear_app_history,
        history::set_history_enabled,
        store::set_retention_days,
        store::query_machine_history,
        store::get_history_usage,
        store::write_flight_recording,
        server::get_lan_status,
        server::start_lan_server,
        server::stop_lan_server,
        server::create_pairing,
        server::create_pairing_code,
        server::cancel_pairing_code,
        server::pairing_code_status,
        server::revoke_pairing,
        server::revoke_all_pairings,
        mqtt::get_mqtt_status,
        mqtt::start_mqtt,
        mqtt::stop_mqtt,
        mqtt::set_mqtt_password,
        mqtt::get_mqtt_reads_status,
        mqtt::start_mqtt_reads,
        mqtt::stop_mqtt_reads,
        users::get_users,
        commands::get_alerts,
        commands::set_alert_prefs,
        commands::set_alert_rules,
        commands::set_alert_channels,
        commands::alert_channel_status,
        commands::test_alert_channel,
        commands::set_alert_strings,
        commands::diagnose,
        commands::run_connectivity_probe,
        commands::set_close_to_tray,
        commands::set_taskbar_load,
        commands::set_tray_metric,
        updates::set_auto_update,
        updates::get_pending_update,
        updates::get_update_status,
        updates::get_update_install_mode,
        updates::download_update,
        updates::install_update_now,
        updates::migrate_to_user_install,
        updates::take_update_outcome,
        updates::get_leftover_install,
        updates::remove_leftover_install,
        commands::set_tray_strings,
        commands::quit_app,
        // The overlay. `toggle_hud` is what the Ctrl+Shift+H shortcut
        // calls; `set_hud_visible` is what the settings switch and the
        // restore-on-launch path call, because a toggle would close an
        // overlay that a race had already opened.
        hud::toggle_hud,
        hud::set_hud_visible,
        // The desktop widgets. The main window owns the list and pushes it
        // with `sync_widgets` after any edit; the rest are what a widget's
        // own toolbar calls, and what the settings screen listens for.
        widgets::sync_widgets,
        widgets::get_widget,
        widgets::close_widget,
        widgets::set_widget_flags,
        widgets::focus_widget_settings,
        // The AI page (ADR-0039). The reader thread runs only while a
        // subscription is live; actions go through agentq's own CLI.
        agents::subscribe_agents,
        agents::unsubscribe_agents,
        agents::get_agentq_status,
        agents::get_tracker_index,
        // The Tracking page's resume pack (read) and its one write: claim or
        // complete a task in agentq's portable task store (S26-37).
        agents::get_resume_pack,
        agents::claim_tracker_task,
        agents::run_agentq_action,
        agents::get_agent_usage,
        agents::get_collab,
        // The fleet-stop switch: read the chats and the latch, arm or clear
        // it, and broadcast the stop through agentq (S26-39).
        agents::fleet_active_chats,
        agents::fleet_stop,
        agents::fleet_stop_status,
        agents::fleet_stop_clear,
        agents::fleet_history,
        agents::get_cloud_status,
        agents::start_cloud_sign_in,
        agents::finish_cloud_sign_in,
        agents::cancel_cloud_sign_in,
        agents::cloud_sign_out,
        agents::get_devcloud_status,
        // The Health page (docs/api/vmui-health.md). The token stays in the
        // OS secret store; the webview sees only its first eight characters.
        health::health_status,
        health::health_pair_start,
        health::health_pair_poll,
        health::health_disconnect,
        health::health_fetch,
        // Records that a connection was just used, so the Accounts tab can say
        // when each one last was. Written by Rust beside the token, never by
        // the webview.
        health::health_mark_used,
        // The Prerequisites tab. The catalogue lives in the webview, so these
        // two are generic: one asks which loopback ports answer, the other
        // installs a package by id. Neither builds a command from its input.
        prereq::probe_endpoints,
        prereq::probe_paths,
        prereq::install_prerequisite,
        prereq::launch_prerequisite,
        prereq::fetch_manifest,
    ]
}

/// Starts the sampler and installs the tray.
///
/// The tray goes up before the reveal safety net is armed: both that net and
/// the × button assume there is already a way back to a hidden window.
fn setup(app: &mut tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    // Before the sampler: its first tick asks whether the boot window is
    // still being measured.
    #[cfg(windows)]
    app.manage(startup_impact::StartupImpactStore::new());
    // Before the main window can call `sync_widgets`: the command answers
    // `Internal` rather than panicking while this is missing, but a first
    // paint that asked for widgets would then have none.
    app.manage(widgets::Widgets::default());
    // The machine name every outbound alert carries, read once at startup:
    // the backend already knows it and the webview does not have to be told.
    // An empty name is used rather than a placeholder when the platform has no
    // hostname — a wrong name on a dashboard is worse than a blank one.
    if let Some(channels) = app.try_state::<std::sync::Arc<channels::Channels>>() {
        let host = host_name();
        if !host.is_empty() {
            channels.set_host(host);
        }
    }
    // Before the sampler, so the first tick can already see whether a CLI
    // is waiting (it is managed state the sampler looks up per tick).
    ipc::start(app.handle());
    // `vitals widget` asks the app to list, open or close a widget over that
    // pipe. Registered after `start`, because that is what binds the pipe the
    // handler is registered on.
    ipc::set_widget_host(app.handle(), widgets::pipe_host(app.handle().clone()));
    let handle = sampling::spawn(app.handle().clone());
    app.manage(handle);
    tray::install(app.handle())?;
    app.manage(taskbar::TaskbarLoad::spawn(app.handle()));
    server::start_local_api(app.handle());
    app.state::<agents::Agents>().spawn(app.handle().clone());
    arm_reveal_safety_net(app.handle().clone());
    updates::spawn(app.handle());
    // Hourly volume readings and the weekly clean-up check.
    #[cfg(windows)]
    {
        // Schedules pushed by the webview; read by the drive-schedule thread.
        app.manage(drive_schedule::DriveSchedules::default());
        drive_schedule::spawn(app.handle());
    }
    // A dead renderer otherwise leaves a blank window until a relaunch.
    #[cfg(windows)]
    crashlog::reload_on_renderer_exit(app.handle());
    // Off the setup thread: it can spawn a process and run `reg`, and the
    // window must not wait for either.
    #[cfg(windows)]
    std::thread::spawn(watchdog::ensure_default);
    // A copy that just moved out of Program Files (DEV-3) inherits a
    // Start-with-Windows entry naming the old folder; point it here.
    #[cfg(windows)]
    if !crate::distribution::packaged() && vitals_win::install::repoint_autostart() {
        tracing::info!("start with Windows now names this copy");
    }
    // WebView2 and the GPU stack load during setup and may install their own
    // unhandled-exception filter, silently replacing the dump writer
    // (ENG2-15). Checked now and once more after the webview has had time
    // to start its renderer; a displaced filter is chained, not dropped.
    #[cfg(windows)]
    {
        reassert_crash_filter();
        std::thread::spawn(|| {
            std::thread::sleep(std::time::Duration::from_secs(15));
            reassert_crash_filter();
        });
    }
    Ok(())
}

#[cfg(windows)]
fn reassert_crash_filter() {
    if !vitals_win::crash::reassert() {
        tracing::info!(
            "the crash dump filter was not in place; reinstalled where crash dumps are on"
        );
    }
}

/// Teardown that must happen however the app ends.
///
/// `Exit` is the one event both quit paths — the tray menu and the
/// `quit_app` command, which each call `app.exit(0)` — funnel through, so the
/// local API's discovery file is removed here rather than in each of them.
// Tauri's `run` callback signature takes the event by value; there is no
// borrowing variant to satisfy `needless_pass_by_value` with.
#[allow(clippy::needless_pass_by_value)]
fn on_run_event(app: &tauri::AppHandle, event: tauri::RunEvent) {
    if matches!(event, tauri::RunEvent::Exit) {
        // First, so the sampler's final history flush runs while the store
        // and the state it reads are still alive.
        if let Some(sampler) = app.try_state::<sampling::SamplerHandle>() {
            sampler.stop_and_wait(std::time::Duration::from_secs(2));
        }
        server::stop_local_api(app);
        ipc::stop(app);
        // Last: on Windows this hands over to the installer, which replaces
        // this binary, so everything above must already have finished.
        updates::install_on_exit(app);
    }
}

/// The × button hides rather than closes while `closeToTray` is on.
///
/// A system monitor that stops monitoring because a window was closed by
/// reflex is the failure this prevents; Quit lives in the tray menu.
fn on_window_event(window: &tauri::Window, event: &tauri::WindowEvent) {
    // A widget window answers for itself first, and the answer is also
    // "this window is not the main window": close-to-tray would hide a
    // widget on Alt+F4, and a hidden widget is unreachable — the settings
    // screen lists the widgets that exist, not the ones on disk, so nothing
    // would ever bring it back.
    if widgets::handle_window_event(window.app_handle(), window, event) {
        return;
    }
    if let tauri::WindowEvent::CloseRequested { api, .. } = event
        && tray::hide_instead_of_closing(window.app_handle(), window)
    {
        api.prevent_close();
    }
}

/// Safety net for a window that is created hidden.
///
/// The frontend calls `show_main_window` after first paint. If it never gets
/// that far — a JavaScript error, a failed asset, a webview that will not
/// start — nothing else would ever show the window, and the app would run
/// invisibly with no way to reach it. A blank window the user can close beats
/// a process they can only find in Task Manager.
///
/// Not armed for an autostarted launch: hidden is then the intended state,
/// and the tray — installed in `setup`, before this is armed — is how the
/// user reaches it.
fn arm_reveal_safety_net(app: tauri::AppHandle) {
    if commands::launched_minimised() {
        return;
    }
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_secs(5));

        if let Some(window) = app.get_webview_window("main") {
            // Already shown by the frontend: nothing to do.
            if window.is_visible().unwrap_or(false) {
                return;
            }

            tracing::warn!(
                "frontend did not signal readiness within 5s; showing the window anyway"
            );
            let _ = window.show();
        }
    });
}
