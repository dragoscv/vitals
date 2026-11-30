/**
 * Performance page translations.
 *
 * Registered as its own namespace for the same reason the shell and dashboard
 * have one — `@vitals/i18n` is a separate package and the rule that no
 * user-facing string is written inline in a component matters more than which
 * file it physically lives in. English and Romanian sit side by side so a key
 * cannot be added to one and forgotten in the other.
 */

import { i18n } from '@vitals/i18n';

export const PERFORMANCE_NS = 'performance';

const en = {
  title: 'Performance',
  subtitle: 'Every resource, in detail.',

  rail: {
    label: 'Resources',
    showHidden_one: 'Show hidden devices ({{count}})',
    showHidden_other: 'Show hidden devices ({{count}})',
    showHiddenInfo: 'About hidden devices',
    showHiddenHint:
      'Virtual switches, unused tunnels and displays with nothing to report start hidden. Right-click any device to hide or show it.',
    hide: 'Hide',
    show: 'Show',
    copySummary: 'Copy summary',
    hiddenBadge: 'Hidden',
  },

  cpu: {
    title: 'CPU',
    utilisation: 'Utilisation',
    speed: 'Speed',
    baseSpeed: 'Base speed',
    maxSpeed: 'Maximum speed',
    processes: 'Processes',
    threads: 'Threads',
    handles: 'Handles',
    uptime: 'Up time',
    // The share spent in the operating system rather than in programs.
    // "Kernel" means nothing to the person this screen is for.
    kernelTime: 'Windows itself',
    contextSwitches: 'Context switches',
    contextSwitchesHint:
      'How often the processor swaps from one task to another each second. Only unusual when it is far higher than normal for this machine.',
    interrupts: 'Interrupts',
    interruptsHint:
      'Signals from hardware — keyboard, disk, network — asking the processor for attention. A sudden jump can point to a misbehaving driver.',
    perCore: 'Logical processors',
    coreLabel: 'Core {{index}}',
    throttled: 'Running below capability',
    temperature: 'Temperature',
    power: 'Package power',
  },

  memory: {
    title: 'Memory',
    inUse: 'In use',
    available: 'Available',
    cached: 'Cached',
    cachedHint:
      'File data Windows is keeping in RAM because it is free to do so. Counted as available, and given back the moment a program needs it.',
    committed: 'Memory promised to programs (commit)',
    commitHint:
      'Memory programs have reserved, which can exceed physical RAM. When this reaches its limit, allocations start failing.',
    pagedPool: 'Windows memory that may move to disk (paged pool)',
    nonPagedPool: 'Windows memory that stays in RAM (non-paged pool)',
    hardwareReserved: 'Hardware reserved',
    swap: 'Page file',
    faults: 'Memory reads from disk (hard faults)',
    faultsHint:
      'The number that actually indicates memory pressure. A machine at 90 % with no reads from disk is fine; one at 60 % reading heavily from disk is not.',
    speed: 'Speed',
    slots: 'Slots used',
    formFactor: 'Form factor',
    composition: 'Composition',
  },

  gpu: {
    title: 'GPU',
    engines: 'Engines',
    enginesHint:
      'A single "GPU %" hides the case that matters: a machine can sit at 5% overall while the video decode engine is pinned.',
    // Keyed by the slug the Rust `EngineKind` emits. An unknown engine falls
    // back to its raw slug rather than being hidden — a busy engine we cannot
    // name is still worth showing.
    engine: {
      '3d': '3D',
      decode: 'Video decode',
      encode: 'Video encode',
      copy: 'Copy',
      compute: 'Compute',
      'video-processing': 'Video processing',
      display: 'Display',
      other: 'Other',
    },
    dedicatedMemory: 'Dedicated memory',
    sharedMemory: 'Shared memory',
    coreClock: 'Core clock',
    memoryClock: 'Memory clock',
    driver: 'Driver version',
    power: 'Power draw',
    fan: 'Fan',
    vendor: 'Vendor',
    temperature: 'Temperature',
  },

  disk: {
    title: 'Disk',
    activeTime: 'Active time',
    activeTimeHint: 'Share of the last second the drive had at least one request outstanding.',
    responseTime: 'Average response time',
    responseHint:
      'The figure that correlates with a machine feeling slow — far more than throughput does.',
    readSpeed: 'Read',
    writeSpeed: 'Write',
    queueDepth: 'Queue depth',
    capacity: 'Capacity',
    used: 'Used',
    free: 'Free',
    model: 'Model',
    type: 'Type',
    health: 'Health',
    lifeRemaining: 'Life remaining',
    powerOnHours: 'Powered on for',
    totalWritten: 'Total written',
    reallocated: 'Media errors',
    temperature: 'Temperature',
    lifeHint:
      'What the drive reports of its rated write endurance. It wears down as data is written; a drive at 10 % is near the end of what its maker promised.',
    failing: 'This drive reports that it is failing',
    failingHint: 'The drive is telling you, not Vitals. Back it up now and plan to replace it.',
  },

  network: {
    title: 'Network',
    send: 'Send',
    receive: 'Receive',
    sessionTotal: 'Since Vitals started',
    linkSpeed: 'Link speed',
    adapter: 'Adapter',
    connection: 'Connection type',
    ipv4: 'IPv4 address',
    ipv6: 'IPv6 address',
    mac: 'Physical address',
    ssid: 'Network name',
    signal: 'Signal strength',
    errors: 'Dropped packets',
    errorsHint:
      'Invisible in Task Manager, and the first sign of a failing cable or a saturated link.',
    connected: 'Connected',
    disconnected: 'Not connected',
  },

  thermals: {
    title: 'Thermals',
    subtitle: 'Every temperature your hardware is willing to report.',
    cpuPackage: 'CPU package',
    gpuCore: '{{name}} core',
    gpuHotspot: '{{name}} hotspot',
    diskTemp: '{{name}}',
    batteryTemp: 'Battery',
    fanSpeed: 'Fan speed',
    fanNames: 'What you call them',
    fanNamesHint:
      'The board names the socket, not what is plugged into it. Give each header a name you recognise, and clear the field to go back to the board\u2019s own.',
    fanNameLabel: 'Name for {{fan}}',
    fanNamePlaceholder: 'Top radiator, rear exhaust\u2026',
    fanNameReset: 'Reset',
    fanSensorHint: 'Each fan follows one temperature. Pick the one it should answer to.',
    fanSensorLabel: 'Temperature {{fan}} follows',
    fanSensorNone: 'Nothing yet',
    fanMeasured: 'Measured so far',
    fanMeasuredHint:
      'Nothing here changes the fans. It is what they have done while Vitals was running, which is what any proposal has to be built from.',
    fanMeasuredChanges: '{{rate}} speed changes per hour',
    fanMeasuredSpan: '{{hours}} h watched',
    fans: {
      title: 'Profiles',
      hint: 'A profile is a curve for each header. Nothing is applied until you accept it, and Vitals does not write to the fans yet.',
      pump: 'This header drives a pump',
      pumpShort: 'Pump',
      pumpHint: 'Held at or above the pump floor even when a curve asks for less.',
      propose: 'Propose from what was measured',
      proposeMeasured: 'Built from {{count}} measured header(s)',
      proposeEmpty:
        'Nothing measured yet \u2014 leave Vitals running for a while and a proposal can be built from what it saw.',
      proposalName: 'Proposed',
      proposalNameLabel: 'Profile name',
      proposalAccept: 'Accept',
      proposalDiscard: 'Discard',
      acceptedBadge: 'Accepted',
      staleBadge: 'Needs a look',
      remove: 'Remove',
      previewNoReading: 'no reading',
      apply: 'Apply',
      applyHint:
        'Not available yet: applying needs the privileged helper, which this build does not install.',
      transferTitle: 'Export or import profiles',
      exportLabel: 'The profiles as text',
      exportHint: 'Copy this to keep the profiles, or to move them to another machine.',
      importLabel: 'Paste profiles here',
      importHint:
        'Paste a file exported from Vitals and load it. Anything unusable is skipped rather than half-read.',
      importLoad: 'Load',
      importOk: 'Loaded {{count}} profile(s).',
      importDropped: '{{count}} profile(s) could not be read and were skipped.',
      importBadNotJson: 'That is not JSON.',
      importBadWrongKind: 'That is not a Vitals profile file.',
      importBadNoProfiles: 'That file holds no usable profile.',
      problemEmptyName: 'This profile has no name.',
      problemNoCurves: 'This profile has no curves.',
      problemEmptyCurve: 'A curve has no points.',
      problemPumpBeneathFloor:
        'A pump curve asks for less than the pump floor, so it will be held higher.',
      rationaleBand:
        'Seen {{samples}} times over {{hours}} h, {{rpmMin}}\u2013{{rpmMax}} RPM between {{celsiusMin}} and {{celsiusMax}}.',
      rationaleFlap:
        'It moved about {{rate}} times an hour, so the curve has {{steps}} wide steps rather than following every degree.',
      rationaleFloor: 'Starts at {{percent}} %, the lowest a fan is allowed.',
      rationaleFloorPump: 'Starts at {{percent}} %, the lowest a pump is allowed.',
      rationaleHeadroom: 'Reaches full speed by {{celsius}}, above the hottest reading seen.',
      skippedNoTemperature: 'no temperature has been measured for this header yet',
      skippedTooFewSamples: 'only {{samples}} readings so far',
      journalTitle: 'What has been done',
      journalKind: {
        accepted: 'Accepted \u201c{{name}}\u201d',
        imported: 'Imported profiles',
        applied: 'Applied \u201c{{name}}\u201d',
        blocked: 'Refused to apply \u201c{{name}}\u201d',
        reverted: 'Put \u201c{{name}}\u201d back',
      },
    },
    limits: 'Limits',
    gaps: 'What cannot be measured',
    gapsHint:
      'These need a kernel-mode driver Vitals does not install. Nothing is broken — the readings are simply not reachable from a normal program.',
  },

  kind: {
    hdd: 'Hard disk',
    ssd: 'Solid state',
    nvme: 'NVMe',
    removable: 'Removable',
    network: 'Network drive',
    optical: 'Optical',
    ethernet: 'Ethernet',
    wiFi: 'Wi-Fi',
    cellular: 'Cellular',
    bluetooth: 'Bluetooth',
    loopback: 'Loopback',
    virtual: 'Virtual',
    vpn: 'VPN',
    unknown: 'Unknown',
  },

  throttle: {
    thermal: 'Too hot',
    powerLimit: 'Power limit reached',
    currentLimit: 'Current limit reached',
    voltageDrop: 'Voltage dropped',
    powerPolicy: 'Limited by a power plan',
    unknown: 'Throttled, reason not reported',
  },

  unavailable: 'Not reported by your hardware',
  noData: {
    title: 'No readings are arriving',
    body: 'Vitals cannot reach the part of itself that measures your computer. Nothing is wrong with the machine — restarting Vitals usually fixes this.',
  },
} as const;

const ro = {
  title: 'Performanță',
  subtitle: 'Fiecare resursă, în detaliu.',

  rail: {
    label: 'Resurse',
    showHidden_one: 'Arată dispozitivele ascunse ({{count}})',
    showHidden_few: 'Arată dispozitivele ascunse ({{count}})',
    showHidden_other: 'Arată dispozitivele ascunse ({{count}})',
    showHiddenInfo: 'Despre dispozitivele ascunse',
    showHiddenHint:
      'Switch-urile virtuale, tunelurile nefolosite și afișajele fără date sunt ascunse implicit. Clic dreapta pe orice dispozitiv ca să-l ascunzi sau să-l afișezi.',
    hide: 'Ascunde',
    show: 'Afișează',
    copySummary: 'Copiază rezumatul',
    hiddenBadge: 'Ascuns',
  },

  cpu: {
    title: 'Procesor',
    utilisation: 'Utilizare',
    speed: 'Frecvență',
    baseSpeed: 'Frecvență de bază',
    maxSpeed: 'Frecvență maximă',
    processes: 'Procese',
    threads: 'Fire de execuție',
    handles: 'Descriptori (handle-uri)',
    uptime: 'Timp de funcționare',
    kernelTime: 'Timp Windows',
    contextSwitches: 'Comutări de context',
    contextSwitchesHint:
      'De câte ori pe secundă trece procesorul de la o sarcină la alta. E neobișnuit doar când e mult peste ce e normal pentru acest calculator.',
    interrupts: 'Întreruperi',
    interruptsHint:
      'Semnale de la hardware — tastatură, disc, rețea — care cer atenția procesorului. O creștere bruscă poate indica un driver defect.',
    perCore: 'Procesoare logice',
    coreLabel: 'Nucleu {{index}}',
    throttled: 'Rulează sub capacitate',
    temperature: 'Temperatură',
    power: 'Consum procesor',
  },

  memory: {
    title: 'Memorie',
    inUse: 'Utilizată',
    available: 'Disponibilă',
    cached: 'În cache',
    cachedHint:
      'Date din fișiere pe care Windows le păstrează în RAM pentru că poate. Sunt considerate disponibile și sunt eliberate imediat ce un program are nevoie.',
    committed: 'Memorie promisă programelor',
    commitHint:
      'Memorie rezervată de programe, care poate depăși memoria fizică. Când atinge limita, alocările încep să eșueze.',
    pagedPool: 'Memorie Windows care poate trece pe disc (pool paginabil)',
    nonPagedPool: 'Memorie Windows care rămâne în RAM (pool nepaginabil)',
    hardwareReserved: 'Rezervată de hardware',
    swap: 'Fișier de paginare',
    faults: 'Citiri de memorie de pe disc',
    faultsHint:
      'Numărul care indică într-adevăr presiunea pe memorie. Un calculator la 90 % fără citiri de pe disc este în regulă; unul la 60 % care citește mult de pe disc nu este.',
    speed: 'Frecvență',
    slots: 'Sloturi folosite',
    formFactor: 'Format',
    composition: 'Compoziție',
  },

  gpu: {
    title: 'Placă video',
    engines: 'Motoare',
    enginesHint:
      'Un singur procent „GPU” ascunde exact cazul care contează: sistemul poate sta la 5 % în total în timp ce motorul de decodare video este la maxim.',
    engine: {
      '3d': '3D',
      decode: 'Decodare video',
      encode: 'Codare video',
      copy: 'Copiere',
      compute: 'Calcul',
      'video-processing': 'Procesare video',
      display: 'Afișare',
      other: 'Altul',
    },
    dedicatedMemory: 'Memorie dedicată',
    sharedMemory: 'Memorie partajată',
    coreClock: 'Frecvență nucleu',
    memoryClock: 'Frecvență memorie',
    driver: 'Versiune driver',
    power: 'Consum',
    fan: 'Ventilator',
    vendor: 'Producător',
    temperature: 'Temperatură',
  },

  disk: {
    title: 'Disc',
    activeTime: 'Timp activ',
    activeTimeHint:
      'Proporția din ultima secundă în care unitatea a avut cel puțin o cerere în așteptare.',
    responseTime: 'Timp mediu de răspuns',
    responseHint:
      'Valoarea care se corelează cu senzația de lentoare — mult mai mult decât viteza de transfer.',
    readSpeed: 'Citire',
    writeSpeed: 'Scriere',
    queueDepth: 'Cereri în coadă',
    capacity: 'Capacitate',
    used: 'Utilizat',
    free: 'Liber',
    model: 'Model',
    type: 'Tip',
    health: 'Stare',
    lifeRemaining: 'Durată rămasă',
    powerOnHours: 'Pornit de',
    totalWritten: 'Total scris',
    reallocated: 'Erori de mediu',
    temperature: 'Temperatură',
    lifeHint:
      'Cât raportează unitatea din rezistența la scriere promisă de producător. Scade pe măsură ce se scriu date; o unitate la 10 % este aproape de capăt.',
    failing: 'Această unitate raportează că se defectează',
    failingHint:
      'Îți spune unitatea însăși, nu Vitals. Fă o copie de siguranță acum și pregătește-te să o înlocuiești.',
  },

  network: {
    title: 'Rețea',
    send: 'Trimis',
    receive: 'Primit',
    sessionTotal: 'De la pornirea Vitals',
    linkSpeed: 'Viteza legăturii',
    adapter: 'Adaptor',
    connection: 'Tip de conexiune',
    ipv4: 'Adresă IPv4',
    ipv6: 'Adresă IPv6',
    mac: 'Adresă fizică',
    ssid: 'Nume rețea',
    signal: 'Putere semnal',
    errors: 'Pachete pierdute',
    errorsHint:
      'Invizibile în Task Manager și primul semn al unui cablu defect sau al unei legături saturate.',
    connected: 'Conectat',
    disconnected: 'Neconectat',
  },

  thermals: {
    title: 'Temperaturi',
    subtitle: 'Fiecare temperatură pe care hardware-ul tău acceptă să o raporteze.',
    cpuPackage: 'Pachet procesor',
    gpuCore: '{{name}} nucleu',
    gpuHotspot: '{{name}} punct fierbinte',
    diskTemp: '{{name}}',
    batteryTemp: 'Baterie',
    fanSpeed: 'Turație ventilator',
    fanNames: 'Cum le spui tu',
    fanNamesHint:
      'Placa de bază numește socketul, nu ce este conectat la el. Dă fiecărui header un nume pe care îl recunoști, iar golirea câmpului readuce numele plăcii.',
    fanNameLabel: 'Nume pentru {{fan}}',
    fanNamePlaceholder: 'Radiator sus, evacuare spate…',
    fanNameReset: 'Resetează',
    fanSensorHint: 'Fiecare ventilator urmărește o temperatură. Alege-o pe cea după care să se ia.',
    fanSensorLabel: 'Temperatura după care se ia {{fan}}',
    fanSensorNone: 'Încă niciuna',
    fanMeasured: 'Măsurat până acum',
    fanMeasuredHint:
      'Nimic aici nu schimbă ventilatoarele. Este ce au făcut ele cât a rulat Vitals, iar orice propunere trebuie construită din asta.',
    fanMeasuredChanges: '{{rate}} schimbări de viteză pe oră',
    fanMeasuredSpan: '{{hours}} h urmărite',
    fans: {
      title: 'Profiluri',
      hint: 'Un profil este o curbă pentru fiecare header. Nimic nu se aplică până nu îl accepți, iar Vitals încă nu scrie în ventilatoare.',
      pump: 'Acest header comandă o pompă',
      pumpShort: 'Pompă',
      pumpHint: 'Ținut la pragul de pompă sau peste, chiar dacă o curbă cere mai puțin.',
      propose: 'Propune din ce s-a măsurat',
      proposeMeasured: 'Construit din {{count}} header(e) măsurate',
      proposeEmpty:
        'Nimic măsurat încă \u2014 lasă Vitals pornit o vreme și se poate construi o propunere din ce a văzut.',
      proposalName: 'Propus',
      proposalNameLabel: 'Numele profilului',
      proposalAccept: 'Acceptă',
      proposalDiscard: 'Renunță',
      acceptedBadge: 'Acceptat',
      staleBadge: 'De revizuit',
      remove: 'Șterge',
      previewNoReading: 'fără citire',
      apply: 'Aplică',
      applyHint:
        'Încă indisponibil: aplicarea are nevoie de serviciul privilegiat, pe care această versiune nu îl instalează.',
      transferTitle: 'Exportă sau importă profiluri',
      exportLabel: 'Profilurile ca text',
      exportHint: 'Copiază asta ca să păstrezi profilurile sau să le muți pe altă mașină.',
      importLabel: 'Lipește profilurile aici',
      importHint:
        'Lipește un fișier exportat din Vitals și încarcă-l. Ce nu poate fi folosit este sărit, nu citit pe jumătate.',
      importLoad: 'Încarcă',
      importOk: 'Încărcate {{count}} profil(uri).',
      importDropped: '{{count}} profil(uri) nu au putut fi citite și au fost sărite.',
      importBadNotJson: 'Nu este JSON.',
      importBadWrongKind: 'Nu este un fișier de profiluri Vitals.',
      importBadNoProfiles: 'Fișierul nu conține niciun profil utilizabil.',
      problemEmptyName: 'Profilul nu are nume.',
      problemNoCurves: 'Profilul nu are curbe.',
      problemEmptyCurve: 'O curbă nu are puncte.',
      problemPumpBeneathFloor:
        'O curbă de pompă cere sub pragul pompei, deci va fi ținută mai sus.',
      rationaleBand:
        'Văzut {{samples}} ori în {{hours}} h, {{rpmMin}}\u2013{{rpmMax}} RPM între {{celsiusMin}} și {{celsiusMax}}.',
      rationaleFlap:
        'S-a mișcat cam {{rate}} ori pe oră, deci curba are {{steps}} trepte late în loc să urmărească fiecare grad.',
      rationaleFloor: 'Începe la {{percent}} %, minimul permis unui ventilator.',
      rationaleFloorPump: 'Începe la {{percent}} %, minimul permis unei pompe.',
      rationaleHeadroom:
        'Ajunge la turație maximă până la {{celsius}}, peste cea mai caldă citire văzută.',
      skippedNoTemperature: 'încă nu s-a măsurat nicio temperatură pentru acest header',
      skippedTooFewSamples: 'doar {{samples}} citiri până acum',
      journalTitle: 'Ce s-a făcut',
      journalKind: {
        accepted: 'Acceptat \u201e{{name}}\u201d',
        imported: 'Profiluri importate',
        applied: 'Aplicat \u201e{{name}}\u201d',
        blocked: 'Refuzat aplicarea \u201e{{name}}\u201d',
        reverted: 'Pus \u201e{{name}}\u201d la loc',
      },
    },
    limits: 'Limite',
    gaps: 'Ce nu poate fi măsurat',
    gapsHint:
      'Acestea necesită un driver în mod nucleu pe care Vitals nu îl instalează. Nu este nimic stricat — valorile pur și simplu nu sunt accesibile dintr-un program obișnuit.',
  },

  kind: {
    hdd: 'Disc mecanic',
    ssd: 'SSD',
    nvme: 'NVMe',
    removable: 'Detașabil',
    network: 'Unitate de rețea',
    optical: 'Optic',
    ethernet: 'Ethernet',
    wiFi: 'Wi-Fi',
    cellular: 'Celular',
    bluetooth: 'Bluetooth',
    loopback: 'Loopback',
    virtual: 'Virtual',
    vpn: 'VPN',
    unknown: 'Necunoscut',
  },

  throttle: {
    thermal: 'Prea cald',
    powerLimit: 'Limită de putere atinsă',
    currentLimit: 'Limită de curent atinsă',
    voltageDrop: 'Tensiune scăzută',
    powerPolicy: 'Limitat de un plan de alimentare',
    unknown: 'Limitat, motivul nu este raportat',
  },

  unavailable: 'Neraportat de hardware-ul tău',
  noData: {
    title: 'Nu sosesc măsurători',
    body: 'Vitals nu poate ajunge la partea din el care măsoară calculatorul. Nu este nimic în neregulă cu mașina — de obicei repornirea aplicației Vitals rezolvă asta.',
  },
} as const;

/**
 * Registers the bundle.
 *
 * `deep: true, overwrite: false` — both flags matter. With `deep: false`
 * i18next replaces the bundle wholesale and `overwrite: false` protects
 * nothing, which is how the shell's registration would have shadowed the real
 * translations at migration time.
 *
 * Must be called after `initI18n`: i18next has no `addResourceBundle` before
 * `init()`, and that throw at module scope is what once left the app on its
 * splash screen forever.
 */
export function registerPerformanceStrings(): void {
  if (!i18n.isInitialized) {
    throw new Error(
      'registerPerformanceStrings() was called before initI18n(). i18next only ' +
        'defines addResourceBundle after init, so this must run after the ' +
        'await in bootstrap().',
    );
  }

  i18n.addResourceBundle('en', PERFORMANCE_NS, en, true, false);
  i18n.addResourceBundle('ro', PERFORMANCE_NS, ro, true, false);
}

/** Exported for the parity test, which asserts en and ro define the same keys. */
export const bundles = { en, ro } as const;
