/**
 * Shell-specific translations.
 *
 * These belong in `@vitals/i18n` alongside `nav.*` and `settings.*`, but that
 * package is owned elsewhere and cannot be edited from here. Registering them
 * as a separate `shell` namespace keeps the rule that no user-facing string is
 * ever written inline in a component, and keeps English and Romanian defined
 * side by side so they cannot drift.
 *
 * Migration is a move, not a rewrite: drop `en`/`ro` below into the matching
 * files in `packages/i18n/src/locales`, delete this module, and change the
 * `useTranslation('shell')` calls to plain `useTranslation()`.
 */

import { i18n } from '@vitals/i18n';

export const SHELL_NS = 'shell';

const en = {
  window: {
    minimise: 'Minimise',
    maximise: 'Maximise',
    restore: 'Restore down',
    close: 'Close',
    hideToTray: 'Hide to tray',
    quit: 'Quit Vitals',
    menu: 'Window menu',
    skipToContent: 'Skip to content',
  },
  sidebar: {
    collapse: 'Collapse sidebar',
    expand: 'Expand sidebar',
    openSettings: 'Open settings',
    group: {
      now: 'Now',
      machine: 'Machine',
      more: 'More',
    },
  },
  settings: {
    search: {
      label: 'Search settings',
      placeholder: 'Find a setting…',
      results: 'Matching settings',
      noResults: 'No setting matches that.',
    },
    general: {
      title: 'General',
      startWithWindows: 'Start with Windows',
      startWithWindowsHint: 'Vitals opens in the background when you sign in.',
      startMinimised: 'Start minimised to the tray',
      closeToTray: 'Close to tray',
      closeToTrayHint: 'The × button hides Vitals; it keeps monitoring. Quit from the tray menu.',
      trayMetric: 'Tray icon',
      trayMetricHint:
        'Draw a reading into the tray icon. Off keeps the plain mark and costs nothing.',
      trayMetricOff: 'Nothing',
      trayMetricCpu: 'CPU usage',
      trayMetricCpuTemperature: 'CPU temperature',
      trayMetricMemory: 'Memory usage',
      trayMetricNetwork: 'Network traffic',
      trayMetricBattery: 'Battery charge',
      taskbarLoad: 'Show CPU load on the taskbar button',
      taskbarLoadHint:
        'While the window is open, its taskbar button fills with the current CPU load, in your Windows accent colour — amber above 75 %, red above 90 %.',
      hudVisible: 'Show the overlay',
      hudVisibleHint:
        'A small always-on-top panel with CPU, memory and GPU. Ctrl+Shift+H shows or hides it.',
      confirmEndTask: 'Ask before ending a task',
      confirmEndTaskHint: 'Critical system processes always ask, whatever this is set to.',
      replaceTaskManager: 'Replace Task Manager',
      replaceTaskManagerHint:
        'Ctrl+Shift+Esc and the taskbar\u2019s \u201cTask Manager\u201d open Vitals instead. Windows will ask for permission to change this.',
      replaceTaskManagerOwned:
        '{{debugger}} is already set up as the Task Manager replacement. Turn it off there first.',
      replaceTaskManagerMoveHint:
        'Moving Vitals to your account turns this off: the replacement needs a copy in Program Files.',
      openTaskManager: 'Open Windows Task Manager',
      openTaskManagerHint: 'The built-in one, even while Vitals has replaced it.',
      openTaskManagerHintStore: 'The one built into Windows.',
      quit: 'Quit Vitals',
      quitHint: 'Stops monitoring and closes the app completely.',
    },
    notifications: {
      title: 'Notifications',
      enable: 'Show notifications',
      enableHint: 'Vitals only notifies you about things you asked it to watch.',
      highCpu: 'Sustained high CPU',
      highMemory: 'Memory running low',
      thermal: 'Overheating',
      rules: 'Your own rules',
      rulesHint: 'Watch one reading, above or below a number, for as long as you decide.',
      addRule: 'Add a rule',
      newRule: 'New rule',
      removeRule: 'Remove this rule',
      ruleName: 'Rule name',
      ruleMetric: 'Reading',
      ruleComparator: 'Direction',
      ruleThreshold: 'Threshold',
      ruleSustain: 'Seconds it must hold',
      ruleSeverity: 'Severity',
      metricCpuPercent: 'CPU usage',
      metricCpuTemperature: 'CPU temperature',
      metricMemoryPercent: 'Memory usage',
      metricDiskActivePercent: 'Disk busy',
      metricBatteryPercent: 'Battery',
      metricNetworkErrorsPerSec: 'Dropped packets',
      comparatorAbove: 'above',
      comparatorBelow: 'below',
      severityInfo: 'Information',
      severityWarning: 'Warning',
      severityCritical: 'Critical',
      channels: 'Send alerts elsewhere',
      channelsHint:
        'Off until you add one. A credential is only ever sent over HTTPS, or to this machine.',
      addChannel: 'Add a destination',
      newChannel: 'New destination',
      removeChannel: 'Remove this destination',
      channelEnabled: 'Send to this destination',
      channelName: 'Name',
      channelKind: 'Destination type',
      channelUrl: 'Address',
      channelSecret: 'Secret',
      channelMinSeverity: 'At least',
      test: 'Test',
      testing: 'Testing…',
      testOk: 'The destination accepted the test.',
      lastUnreachable: 'The last alert could not be delivered.',
      lastFailed: 'The last alert was refused (HTTP {{status}}).',
      kindWebhook: 'Webhook',
      kindNtfy: 'ntfy',
      kindDiscord: 'Discord',
      kindHomeAssistant: 'Home Assistant',
    },
    watchdog: {
      title: 'Lag watchdog',
      enable: 'Warn me when the computer freezes',
      enableHint:
        'Runs in the background, even with Vitals closed, and names the program behind a freeze. It never ends anything unless you press a button.',
      sensitivity: 'When to warn',
      relaxed: 'Only real freezes',
      normal: 'Noticeable lag',
      sensitive: 'Short stalls too',
      relaxedHint:
        'A window you are using takes half a second or more to react, for four seconds out of six.',
      normalHint:
        'A window you are using takes a quarter of a second or more to react, for four seconds out of six.',
      sensitiveHint:
        'Stalls of an eighth of a second count too. A busy processor alone never does.',
      sound: 'Sound',
      soundHint: 'Played with the warning. Windows sounds follow the system volume.',
      soundDefault: 'Windows default',
      soundSilent: 'No sound',
      soundFile: 'Choose a file…',
      soundFileChosen: 'File: {{name}}',
      sounds: {
        IM: 'Instant message',
        Mail: 'Mail',
        Reminder: 'Reminder',
        SMS: 'Text message',
        Looping_Alarm: 'Alarm 1',
        Looping_Alarm2: 'Alarm 2',
        Looping_Alarm3: 'Alarm 3',
        Looping_Alarm4: 'Alarm 4',
        Looping_Alarm5: 'Alarm 5',
        Looping_Call: 'Ring 1',
        Looping_Call2: 'Ring 2',
        Looping_Call3: 'Ring 3',
      },
      browse: 'Browse…',
      test: 'Test',
      volume: 'Volume',
      audioFiles: 'Audio files',
      errorInvalidSensitivity:
        'The saved "when to warn" setting is not one this copy knows. Choose one below to replace it.',
      stateChecking: 'Checking the watchdog…',
      stateRunning: 'Running, and starts when you sign in.',
      stateStopped:
        'Not running. It starts the next time you sign in, or when you turn it on here.',
      stateMissing: 'This copy of Vitals does not include the watchdog.',
    },
    sampling: {
      rateFast: 'Fast — every half second',
      rateNormal: 'Normal — every second',
      rateSlow: 'Relaxed — every two seconds',
    },
    history: {
      retentionDays_one: '{{count}} day',
      retentionDays_other: '{{count}} days',
      diskUsageHint: 'Recorded on this computer only. Deleting it is immediate.',
      noData: 'Nothing recorded',
      clearHint: 'Deletes both the per-app totals and the recorded charts.',
    },
    accounts: {
      title: 'Accounts',
      intro:
        'Everything Vitals is connected to, and what each connection may read. No password is ever typed in this window — you approve in the browser, where the account decides who gets what.',
      codwen: 'Codwen account',
      codwenBlurb:
        'Signs in through your browser. The key that comes back is read-only, and Windows keeps it — not this window, and not your settings file.',
      vatra: 'Vatra',
      vatraBlurb:
        'Your Vatra account: health readings from this computer. Approve the code where you are already signed in.',
      remote: 'This computer',
      remoteBody:
        'Watching this computer from your phone, and publishing readings to a broker, are controls on this machine rather than accounts, so they stay under Remote access.',
      remoteOpen: 'Open Remote access',
    },
    prereq: {
      title: 'Prerequisites',
      intro:
        'The programs Vitals works alongside. Installing one here takes a single confirmation: Windows Package Manager runs it silently and the button reports progress in place.',
      group: {
        account: 'Connected applications',
        tooling: 'Tools',
      },
      state: {
        running: 'Running',
        installed: 'Installed',
        missing: 'Not installed',
        unknown: 'Unknown',
      },
      matchedAs: 'Your app list calls it “{{name}}”',
      install: 'Install',
      installing: 'Installing {{name}}…',
      installed: 'Installed',
      retry: 'Retry',
      failed: 'The installer did not finish.',
      confirm: 'Install {{name}}?',
      confirmYes: 'Install now',
      cancel: 'Cancel',
      notPublished: 'No package for your system yet',
      openAccounts: 'Open Accounts',
      installAll: 'Install everything missing',
      installAllConfirm_one: 'Install {{count}} program?',
      installAllConfirm_other: 'Install {{count}} programs?',
      installAllStart: 'Install them',
      installAllRunning: 'Installing {{name}} ({{position}} of {{total}})',
      installAllStop: 'Stop',
      start: 'Start',
      starting: 'Starting {{name}}…',
      startFailed: 'It did not start.',
      item: {
        agentq: {
          name: 'AgentQ',
          blurb:
            'The task queue the AI page reads. Unpacked into your profile rather than installed.',
        },
        codwen: {
          name: 'Codwen',
          blurb: 'The desktop application for your Codwen account.',
        },
        vatra: {
          name: 'Vatra',
          blurb: 'The health and virtual-machine service Vitals can read from.',
        },
        git: {
          name: 'Git',
          blurb: 'Version control, for the repositories the Storage tab can clean up.',
        },
        node: {
          name: 'Node.js (LTS)',
          blurb: 'The JavaScript runtime most command-line tooling expects.',
        },
        powershell: {
          name: 'PowerShell 7',
          blurb: 'The modern shell. Windows still ships an older one.',
        },
        uv: {
          name: 'uv',
          blurb: 'A fast Python package and environment manager.',
        },
        sevenzip: {
          name: '7-Zip',
          blurb: 'Archive tool, used by several other installers behind the scenes.',
        },
      },
    },
    remote: {
      title: 'Remote access',
      explainer:
        'Watch this computer from your phone, or let another program read its metrics. Everything stays on your own network — nothing is sent to the internet.',
      enable: 'Allow devices on this network',
      enableHint:
        'Off by default. Windows may ask you to allow Vitals through the firewall the first time.',
      status: 'Server',
      listening: 'Listening on port {{port}}',
      listeningOn: 'Listening on {{address}}:{{port}}',
      pairTitle: 'Pair a device',
      interface: 'Network adapter',
      interfaceHint:
        'This computer has more than one address. Pick the network your phone is on — virtual adapters from WSL, Hyper-V or Docker cannot be reached from it.',
      noInterfaces: 'No reachable network address',
      deviceName: 'Device name',
      deviceNamePlaceholder: 'My phone',
      unnamedDevice: 'Unnamed device',
      allowControl: 'Allow this device to end processes',
      allowControlHint:
        'Off by default. A paired phone with this on can end, suspend and reprioritise anything you could.',
      createPairing: 'Pairing code',
      showQr: 'Create',
      scanHint: 'Scan this with your phone camera.',
      qrAlt: 'Pairing QR code',
      onceOnly: 'Shown once. Create a new one if you lose it.',
      pairTv: 'Pair a TV',
      pairTvHint:
        'For a TV or anything without a camera: type a six-digit code into the Vitals app on it instead of scanning.',
      showCode: 'Show code',
      codeLabel: 'Pairing code {{code}}',
      codeExpiresIn: 'Expires in {{time}}',
      codeWaiting: 'Waiting for the TV…',
      codePaired: 'The TV is paired. It now appears under Paired devices.',
      codeExpired: 'The code expired before it was used. Show a new one to try again.',
      codeEnded: 'The code stopped working after too many wrong attempts. Show a new one.',
      cancelCode: 'Cancel',
      dismiss: 'Done',
      pairedTitle: 'Paired devices',
      scopeRead: 'can watch',
      scopeControl: 'can watch and control',
      revoke: 'Revoke',
      revokeAll: 'Revoke all',
    },
    mqtt: {
      title: 'MQTT',
      explainer:
        'Publish this computer’s readings to a broker — the numbers Vitals measures (CPU, memory, temperature, battery, and how many alerts are active), with Home Assistant discovery. Your process list is not published, only the number of them. This computer connects out to the broker; the broker never connects in.',
      enable: 'Publish to a broker',
      enableHint:
        'Off by default. Nothing is sent anywhere until you turn this on and give an address.',
      address: 'Broker address',
      addressHint: 'Start with mqtt:// for a plain connection, or mqtts:// for TLS.',
      addressPlaceholder: 'mqtt://homeassistant.local:1883',
      invalidScheme: 'The address must start with mqtt:// or mqtts://.',
      invalidHost: 'The address has no host. It should look like mqtt://homeassistant.local:1883.',
      invalidAddress:
        'That is not a valid address. It should look like mqtt://homeassistant.local:1883.',
      invalidCredentials:
        'Remove the username and password from the address and use the fields below. The address is saved in your settings file, so a password inside it would be saved there too.',
      username: 'Username',
      usernameHint: 'Optional. Leave it empty for a broker that allows anonymous access.',
      password: 'Password',
      passwordHint:
        'Optional. Kept in this computer’s own secret store (Credential Manager on Windows, the Keychain on macOS), never in the settings file.',
      passwordSet: 'Saved — type a new one to replace it',
      savePassword: 'Save',
      removePassword: 'Remove',
      status: 'Publisher',
      publishing: 'Publishing readings',
    },
    flight: {
      title: 'Flight recorder',
      export: 'Save a recording',
      hint: 'The last two minutes of everything Vitals measured, plus what this computer is. Attach it to a bug report so the problem can be seen rather than described.',
      save: 'Save\u2026',
      exporting: 'Saving\u2026',
    },
  },
  // Rendered by Rust, not React: the tray must work with the window hidden,
  // so these are pushed to the backend rather than read by a component.
  tray: {
    show: 'Show Vitals',
    pause: 'Pause sampling',
    taskManager: 'Open Windows Task Manager',
    quit: 'Quit',
    restartToUpdate: 'Restart to update',
    cpu: 'CPU',
    memory: 'Memory',
    gpu: 'GPU',
    stillRunning: 'Vitals is still running in the tray.',
    updateReadyTitle: 'Vitals {{version}} is ready',
    updateReadyBody: 'Restart to update, and Windows will ask for administrator.',
    updateWaiting: 'update {{version}} ready',
  },
  placeholder: {
    title: '{{section}} is not ready yet',
    body: 'This section is still being built. Nothing here is missing from your computer — only from Vitals.',
  },
  routeError: {
    title: 'This section stopped working',
    retry: 'Try again',
  },
  sampler: {
    errorTitle: 'A reading failed',
    errorBody: 'Vitals kept the last good numbers. {{detail}}',
  },
  stale: {
    banner: 'Readings stopped updating at {{time}}. These are the last values received.',
  },
} as const;

/** English half of the additions for the palette and the shortcut sheet. */
const enShortcuts = {
  palette: {
    title: 'Search commands',
    placeholder: 'Type a section or an action\u2026',
    close: 'Close the command palette',
    noResults: 'Nothing matches that.',
    goTo: 'Go to this section',
    openSettings: 'Open settings',
    openSettingsHint: 'Appearance, notifications, remote access.',
    diagnose: 'Why is my PC slow?',
    diagnoseHint: 'Looks at what is using this computer right now.',
    toggleHud: 'Toggle the overlay',
    toggleHudHint: 'The small always-on-top panel.',
  },
  shortcuts: {
    title: 'Keyboard shortcuts',
    subtitle: 'These work whenever the Vitals window has focus and you are not typing in a box.',
    close: 'Close the shortcut list',
    palette: 'Search commands',
    help: 'Show this list',
    settings: 'Open settings',
    sections: 'Jump to the first nine sections',
    hud: 'Show or hide the overlay',
  },
} as const;

const ro = {
  window: {
    minimise: 'Minimizează',
    maximise: 'Maximizează',
    restore: 'Restaurează',
    close: 'Închide',
    hideToTray: 'Ascunde în zona de notificare',
    quit: 'Ieși din Vitals',
    menu: 'Meniul ferestrei',
    skipToContent: 'Sari la conținut',
  },
  sidebar: {
    collapse: 'Restrânge bara laterală',
    expand: 'Extinde bara laterală',
    openSettings: 'Deschide setările',
    group: {
      now: 'Acum',
      machine: 'Calculator',
      more: 'Mai mult',
    },
  },
  settings: {
    search: {
      label: 'Caută în setări',
      placeholder: 'Găsește o setare…',
      results: 'Setări care se potrivesc',
      noResults: 'Nicio setare nu se potrivește.',
    },
    general: {
      title: 'General',
      startWithWindows: 'Pornește odată cu Windows',
      startWithWindowsHint: 'Vitals pornește în fundal când te autentifici.',
      startMinimised: 'Pornește minimizat în bara de sistem',
      closeToTray: 'Închide în bara de sistem',
      closeToTrayHint:
        'Butonul × ascunde Vitals; monitorizarea continuă. Închide-l din meniul barei de sistem.',
      trayMetric: 'Pictograma din bara de sistem',
      trayMetricHint:
        'Desenează o măsurătoare în pictograma din bara de sistem. Oprit păstrează semnul simplu și nu costă nimic.',
      trayMetricOff: 'Nimic',
      trayMetricCpu: 'Utilizarea procesorului',
      trayMetricCpuTemperature: 'Temperatura procesorului',
      trayMetricMemory: 'Utilizarea memoriei',
      trayMetricNetwork: 'Trafic de rețea',
      trayMetricBattery: 'Nivelul bateriei',
      taskbarLoad: 'Arată încărcarea procesorului pe butonul din bara de activități',
      taskbarLoadHint:
        'Cât fereastra este deschisă, butonul ei din bara de activități se umple cu încărcarea procesorului, în culoarea de accent a Windows — galben peste 75 %, roșu peste 90 %.',
      hudVisible: 'Afișează suprapunerea',
      hudVisibleHint:
        'Un panou mic, mereu deasupra, cu procesor, memorie și placă video. Ctrl+Shift+H îl afișează sau îl ascunde.',
      confirmEndTask: 'Cere confirmare înainte de a opri un proces',
      confirmEndTaskHint:
        'Procesele critice de sistem cer întotdeauna confirmare, indiferent de această setare.',
      replaceTaskManager: 'Înlocuiește Task Manager',
      replaceTaskManagerHint:
        'Ctrl+Shift+Esc și opțiunea „Task Manager” din bara de activități deschid Vitals. Windows va cere permisiunea pentru această schimbare.',
      replaceTaskManagerOwned:
        '{{debugger}} este deja configurat ca înlocuitor pentru Task Manager. Dezactivează-l mai întâi de acolo.',
      replaceTaskManagerMoveHint:
        'Mutarea Vitals în contul tău îl dezactivează: înlocuirea are nevoie de o copie în Program Files.',
      openTaskManager: 'Deschide Task Manager-ul din Windows',
      openTaskManagerHint: 'Cel încorporat în Windows, chiar dacă Vitals l-a înlocuit.',
      openTaskManagerHintStore: 'Cel încorporat în Windows.',
      quit: 'Închide Vitals',
      quitHint: 'Oprește monitorizarea și închide aplicația complet.',
    },
    notifications: {
      title: 'Notificări',
      enable: 'Afișează notificări',
      enableHint: 'Vitals te anunță doar despre lucrurile pe care i-ai cerut să le urmărească.',
      highCpu: 'Procesor solicitat constant',
      highMemory: 'Memorie pe terminate',
      thermal: 'Supraîncălzire',
      rules: 'Regulile tale',
      rulesHint: 'Urmărește o măsurătoare, peste sau sub un număr, cât timp decizi tu.',
      addRule: 'Adaugă o regulă',
      newRule: 'Regulă nouă',
      removeRule: 'Șterge această regulă',
      ruleName: 'Numele regulii',
      ruleMetric: 'Măsurătoarea',
      ruleComparator: 'Direcția',
      ruleThreshold: 'Pragul',
      ruleSustain: 'Secunde cât trebuie să țină',
      ruleSeverity: 'Gravitatea',
      metricCpuPercent: 'Utilizarea procesorului',
      metricCpuTemperature: 'Temperatura procesorului',
      metricMemoryPercent: 'Utilizarea memoriei',
      metricDiskActivePercent: 'Disc ocupat',
      metricBatteryPercent: 'Bateria',
      metricNetworkErrorsPerSec: 'Pachete pierdute',
      comparatorAbove: 'peste',
      comparatorBelow: 'sub',
      severityInfo: 'Informativ',
      severityWarning: 'Avertisment',
      severityCritical: 'Critic',
      channels: 'Trimite alertele și în altă parte',
      channelsHint:
        'Oprit până adaugi o destinație. O credențială pleacă doar prin HTTPS, sau către acest calculator.',
      addChannel: 'Adaugă o destinație',
      newChannel: 'Destinație nouă',
      removeChannel: 'Șterge această destinație',
      channelEnabled: 'Trimite către această destinație',
      channelName: 'Numele',
      channelKind: 'Tipul destinației',
      channelUrl: 'Adresa',
      channelSecret: 'Secretul',
      channelMinSeverity: 'Cel puțin',
      test: 'Testează',
      testing: 'Se testează…',
      testOk: 'Destinația a acceptat testul.',
      lastUnreachable: 'Ultima alertă nu a putut fi livrată.',
      lastFailed: 'Ultima alertă a fost refuzată (HTTP {{status}}).',
      kindWebhook: 'Webhook',
      kindNtfy: 'ntfy',
      kindDiscord: 'Discord',
      kindHomeAssistant: 'Home Assistant',
    },
    watchdog: {
      title: 'Watchdog pentru blocaje',
      enable: 'Anunță-mă când calculatorul se blochează',
      enableHint:
        'Rulează în fundal, chiar și cu Vitals închis, și numește programul care produce blocajul. Nu închide nimic decât dacă apeși un buton.',
      sensitivity: 'Când să anunțe',
      relaxed: 'Doar blocaje reale',
      normal: 'Lag vizibil',
      sensitive: 'Și opriri scurte',
      relaxedHint:
        'O fereastră pe care o folosești răspunde în cel puțin o jumătate de secundă, patru secunde din șase.',
      normalHint:
        'O fereastră pe care o folosești răspunde în cel puțin un sfert de secundă, patru secunde din șase.',
      sensitiveHint:
        'Contează și opririle de o optime de secundă. Un procesor ocupat singur nu contează niciodată.',
      sound: 'Sunet',
      soundHint: 'Se aude odată cu avertizarea. Sunetele Windows urmează volumul sistemului.',
      soundDefault: 'Implicit Windows',
      soundSilent: 'Fără sunet',
      soundFile: 'Alege un fișier…',
      soundFileChosen: 'Fișier: {{name}}',
      sounds: {
        IM: 'Mesaj instant',
        Mail: 'E-mail',
        Reminder: 'Memento',
        SMS: 'SMS',
        Looping_Alarm: 'Alarmă 1',
        Looping_Alarm2: 'Alarmă 2',
        Looping_Alarm3: 'Alarmă 3',
        Looping_Alarm4: 'Alarmă 4',
        Looping_Alarm5: 'Alarmă 5',
        Looping_Call: 'Apel 1',
        Looping_Call2: 'Apel 2',
        Looping_Call3: 'Apel 3',
      },
      browse: 'Răsfoiește…',
      test: 'Testează',
      volume: 'Volum',
      audioFiles: 'Fișiere audio',
      errorInvalidSensitivity:
        'Setarea salvată pentru momentul avertizării nu este cunoscută de această versiune. Alege una mai jos ca s-o înlocuiești.',
      stateChecking: 'Se verifică watchdog-ul…',
      stateRunning: 'Rulează și pornește când te autentifici.',
      stateStopped: 'Nu rulează. Pornește la următoarea autentificare sau când îl activezi aici.',
      stateMissing: 'Această versiune de Vitals nu include watchdog-ul.',
    },
    sampling: {
      rateFast: 'Rapid — la o jumătate de secundă',
      rateNormal: 'Normal — la o secundă',
      rateSlow: 'Relaxat — la două secunde',
    },
    history: {
      retentionDays_one: '{{count}} zi',
      retentionDays_few: '{{count}} zile',
      retentionDays_other: '{{count}} de zile',
      diskUsageHint: 'Înregistrat doar pe acest calculator. Ștergerea este imediată.',
      noData: 'Nimic înregistrat',
      clearHint: 'Șterge atât totalurile per aplicație, cât și graficele înregistrate.',
    },
    accounts: {
      title: 'Conturi',
      intro:
        'Tot ce este conectat la Vitals și ce poate citi fiecare conexiune. În această fereastră nu se tastează niciodată o parolă — aprobi în browser, acolo unde contul decide cine ce primește.',
      codwen: 'Cont Codwen',
      codwenBlurb:
        'Autentificarea se face prin browser. Cheia primită este doar-citire și rămâne la Windows — nu în această fereastră și nu în fișierul de setări.',
      vatra: 'Vatra',
      vatraBlurb:
        'Contul tău Vatra: date de sănătate de pe acest calculator. Aprobă codul acolo unde ești deja autentificat.',
      remote: 'Acest calculator',
      remoteBody:
        'Vizualizarea acestui calculator de pe telefon și publicarea datelor către un broker sunt comenzi asupra acestei mașini, nu conturi, așa că rămân în Acces de la distanță.',
      remoteOpen: 'Deschide Accesul de la distanță',
    },
    prereq: {
      title: 'Prerechizite',
      intro:
        'Programele cu care Vitals lucrează. Instalarea unuia de aici cere o singură confirmare: Windows Package Manager îl instalează silențios, iar butonul arată progresul pe loc.',
      group: {
        account: 'Aplicații conectate',
        tooling: 'Unelte',
      },
      state: {
        running: 'Rulează',
        installed: 'Instalat',
        missing: 'Neinstalat',
        unknown: 'Necunoscut',
      },
      matchedAs: 'Lista ta de aplicații îl numește „{{name}}”',
      install: 'Instalează',
      installing: 'Se instalează {{name}}…',
      installed: 'Instalat',
      retry: 'Reîncearcă',
      failed: 'Instalarea nu s‑a terminat.',
      confirm: 'Instalezi {{name}}?',
      confirmYes: 'Instalează acum',
      cancel: 'Anulează',
      notPublished: 'Încă nu există un pachet pentru sistemul tău',
      openAccounts: 'Deschide Conturi',
      installAll: 'Instalează tot ce lipsește',
      installAllConfirm_one: 'Instalezi {{count}} program?',
      installAllConfirm_few: 'Instalezi {{count}} programe?',
      installAllConfirm_other: 'Instalezi {{count}} de programe?',
      installAllStart: 'Instalează-le',
      installAllRunning: 'Se instalează {{name}} ({{position}} din {{total}})',
      installAllStop: 'Oprește',
      start: 'Pornește',
      starting: 'Se pornește {{name}}…',
      startFailed: 'Nu a pornit.',
      item: {
        agentq: {
          name: 'AgentQ',
          blurb:
            'Coada de sarcini pe care o citește pagina AI. Se dezarhivează în profilul tău, nu se instalează.',
        },
        codwen: {
          name: 'Codwen',
          blurb: 'Aplicația desktop pentru contul tău Codwen.',
        },
        vatra: {
          name: 'Vatra',
          blurb: 'Serviciul de sănătate și mașini virtuale din care Vitals poate citi.',
        },
        git: {
          name: 'Git',
          blurb: 'Control de versiuni, pentru depozitele pe care le poate curăța fila Stocare.',
        },
        node: {
          name: 'Node.js (LTS)',
          blurb:
            'Runtimul JavaScript pe care se bazează majoritatea uneltelor de linie de comandă.',
        },
        powershell: {
          name: 'PowerShell 7',
          blurb: 'Shell-ul modern. Windows încă livrează unul mai vechi.',
        },
        uv: {
          name: 'uv',
          blurb: 'Manager rapid de pachete și medii Python.',
        },
        sevenzip: {
          name: '7-Zip',
          blurb: 'Unealtă de arhivare, folosită în fundal de alte instalatoare.',
        },
      },
    },
    remote: {
      title: 'Acces de la distanță',
      explainer:
        'Vezi acest calculator de pe telefon sau lasă alt program să‑i citească datele. Totul rămâne în rețeaua ta — nimic nu pleacă pe internet.',
      enable: 'Permite dispozitivelor din această rețea',
      enableHint:
        'Dezactivat implicit. Windows îți poate cere să permiți Vitals prin firewall prima dată.',
      status: 'Server',
      listening: 'Ascultă pe portul {{port}}',
      listeningOn: 'Ascultă pe {{address}}:{{port}}',
      pairTitle: 'Asociază un dispozitiv',
      interface: 'Adaptor de rețea',
      interfaceHint:
        'Acest calculator are mai multe adrese. Alege rețeaua în care este telefonul — adaptoarele virtuale WSL, Hyper‑V sau Docker nu pot fi accesate de pe el.',
      noInterfaces: 'Nicio adresă de rețea accesibilă',
      deviceName: 'Numele dispozitivului',
      deviceNamePlaceholder: 'Telefonul meu',
      unnamedDevice: 'Dispozitiv fără nume',
      allowControl: 'Permite acestui dispozitiv să oprească procese',
      allowControlHint:
        'Dezactivat implicit. Un telefon asociat cu această opțiune poate opri, suspenda și reprioritiza orice ai putea tu.',
      createPairing: 'Cod de asociere',
      showQr: 'Creează',
      scanHint: 'Scanează‑l cu camera telefonului.',
      qrAlt: 'Cod QR de asociere',
      onceOnly: 'Afișat o singură dată. Creează altul dacă îl pierzi.',
      pairTv: 'Asociază un televizor',
      pairTvHint:
        'Pentru un televizor sau orice dispozitiv fără cameră: introdu un cod de șase cifre în aplicația Vitals de pe el în loc să scanezi.',
      showCode: 'Arată codul',
      codeLabel: 'Cod de asociere {{code}}',
      codeExpiresIn: 'Expiră în {{time}}',
      codeWaiting: 'Se așteaptă televizorul…',
      codePaired: 'Televizorul este asociat. Apare acum la Dispozitive asociate.',
      codeExpired: 'Codul a expirat înainte să fie folosit. Arată unul nou ca să încerci din nou.',
      codeEnded: 'Codul nu mai funcționează după prea multe încercări greșite. Arată unul nou.',
      cancelCode: 'Anulează',
      dismiss: 'Gata',
      pairedTitle: 'Dispozitive asociate',
      scopeRead: 'poate urmări',
      scopeControl: 'poate urmări și controla',
      revoke: 'Revocă',
      revokeAll: 'Revocă tot',
    },
    mqtt: {
      title: 'MQTT',
      explainer:
        'Publică valorile acestui calculator către un broker — numerele pe care le măsoară Vitals (CPU, memorie, temperatură, baterie și câte alerte sunt active), cu descoperire automată pentru Home Assistant. Lista de procese nu este publicată, doar numărul lor. Acest calculator se conectează la broker; brokerul nu se conectează niciodată la el.',
      enable: 'Publică către un broker',
      enableHint:
        'Dezactivat implicit. Nimic nu este trimis nicăieri până nu activezi asta și dai o adresă.',
      address: 'Adresa brokerului',
      addressHint: 'Începe cu mqtt:// pentru o conexiune simplă, sau mqtts:// pentru TLS.',
      addressPlaceholder: 'mqtt://homeassistant.local:1883',
      invalidScheme: 'Adresa trebuie să înceapă cu mqtt:// sau mqtts://.',
      invalidHost: 'Adresa nu are gazdă. Ar trebui să arate ca mqtt://homeassistant.local:1883.',
      invalidAddress:
        'Aceasta nu este o adresă validă. Ar trebui să arate ca mqtt://homeassistant.local:1883.',
      invalidCredentials:
        'Scoate utilizatorul și parola din adresă și folosește câmpurile de mai jos. Adresa este salvată în fișierul de setări, deci o parolă din ea ar fi salvată tot acolo.',
      username: 'Utilizator',
      usernameHint: 'Opțional. Lasă gol pentru un broker care permite acces anonim.',
      password: 'Parolă',
      passwordHint:
        'Opțional. Păstrată în depozitul de secrete al acestui calculator (Credential Manager pe Windows, Keychain pe macOS), niciodată în fișierul de setări.',
      passwordSet: 'Salvată — scrie alta ca să o înlocuiești',
      savePassword: 'Salvează',
      removePassword: 'Șterge',
      status: 'Publicare',
      publishing: 'Publică valorile',
    },
    flight: {
      title: 'Înregistrare de diagnostic',
      export: 'Salvează o înregistrare',
      hint: 'Ultimele două minute din tot ce a măsurat Vitals, plus ce este acest calculator. Atașeaz-o unui raport de problemă ca să poată fi văzută, nu doar descrisă.',
      save: 'Salvează\u2026',
      exporting: 'Se salvează\u2026',
    },
  },
  tray: {
    show: 'Afișează Vitals',
    pause: 'Suspendă măsurarea',
    taskManager: 'Deschide Task Manager-ul din Windows',
    quit: 'Închide',
    restartToUpdate: 'Repornește pentru actualizare',
    cpu: 'CPU',
    memory: 'Memorie',
    gpu: 'GPU',
    stillRunning: 'Vitals rulează în continuare în bara de sistem.',
    updateReadyTitle: 'Vitals {{version}} este gata',
    updateReadyBody:
      'Repornește pentru actualizare, iar Windows va cere drepturi de administrator.',
    updateWaiting: 'actualizarea {{version}} e gata',
  },
  placeholder: {
    title: '{{section}} nu este gata încă',
    body: 'Această secțiune este încă în lucru. Nu lipsește nimic din calculatorul tău — doar din Vitals.',
  },
  sampler: {
    errorTitle: 'O măsurătoare a eșuat',
    errorBody: 'Vitals a păstrat ultimele valori bune. {{detail}}',
  },
  stale: {
    banner:
      'Citirile au încetat să se actualizeze la {{time}}. Acestea sunt ultimele valori primite.',
  },
  routeError: {
    title: 'Această secțiune a încetat să funcționeze',
    retry: 'Încearcă din nou',
  },
} as const;

/** Romanian half. Kept beside the English so the two cannot drift. */
const roShortcuts = {
  palette: {
    title: 'Caută comenzi',
    placeholder: 'Scrie o secțiune sau o acțiune\u2026',
    close: 'Închide paleta de comenzi',
    noResults: 'Nimic nu se potrivește.',
    goTo: 'Mergi la această secțiune',
    openSettings: 'Deschide setările',
    openSettingsHint: 'Aspect, notificări, acces de la distanță.',
    diagnose: 'De ce merge greu calculatorul?',
    diagnoseHint: 'Se uită la ce folosește acest calculator chiar acum.',
    toggleHud: 'Comută suprapunerea',
    toggleHudHint: 'Panoul mic, mereu deasupra.',
  },
  shortcuts: {
    title: 'Scurtături de tastatură',
    subtitle:
      'Funcționează atunci când fereastra Vitals este activă și nu scrii într-un câmp de text.',
    close: 'Închide lista de scurtături',
    palette: 'Caută comenzi',
    help: 'Afișează această listă',
    settings: 'Deschide setările',
    sections: 'Sari la primele nouă secțiuni',
    hud: 'Afișează sau ascunde suprapunerea',
  },
} as const;

/**
 * Registers the bundle.
 *
 * `deep: true, overwrite: false` so that once these keys move into
 * `@vitals/i18n` the real translations win and this module becomes inert
 * rather than silently shadowing them.
 *
 * Both flags matter and the pairing is not obvious: with `deep: false`
 * i18next shallow-merges, replacing the existing bundle wholesale, so
 * `overwrite: false` protects nothing at all. This shipped as `false, false`
 * — which would have quietly shadowed the real translations at migration —
 * until a test on the dashboard's identical registration caught it.
 *
 * # Panics
 *
 * Must be called **after** `initI18n`. i18next does not define
 * `addResourceBundle` until `init()` has run, so calling this early throws
 * `i18n.addResourceBundle is not a function` — and if that happens at module
 * scope it aborts the whole module graph before React mounts, leaving the
 * app on its splash screen forever. That shipped once; hence the guard.
 */
export function registerShellStrings(): void {
  if (!i18n.isInitialized) {
    throw new Error(
      'registerShellStrings() was called before initI18n(). i18next only ' +
        'defines addResourceBundle after init, so this must run after the ' +
        'await in bootstrap().',
    );
  }

  i18n.addResourceBundle('en', SHELL_NS, { ...en, ...enShortcuts }, true, false);
  i18n.addResourceBundle('ro', SHELL_NS, { ...ro, ...roShortcuts }, true, false);
}
