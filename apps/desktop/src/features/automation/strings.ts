/**
 * Automation page translations.
 *
 * Registered as its own namespace for the same reason the other features have
 * one, and with English and Romanian side by side so a key cannot be added to
 * one and forgotten in the other. The reason codes the engine returns are
 * sentences here rather than in the engine: a stable code plus a translation is
 * the only shape that reads correctly in both languages.
 */

import { i18n } from '@vitals/i18n';

export const AUTOMATION_NS = 'automation';

const en = {
  title: 'Automations',
  subtitle:
    'Readings from outside this machine, and the rules that act on them. Nothing here changes a fan yet.',

  sensors: {
    title: 'External readings',
    selfCpu: 'This machine\u2019s processor',
    empty: 'No reading from outside this machine has arrived yet.',
    emptyHint:
      'A reading needs a source: another Vitals on your network, a Home Assistant sensor, or a Vatra of your own.',
    stale: 'not current',
    fresh: 'current',
    age: '{{seconds}} s old',
    ageMinutes: '{{minutes}} min old',
    unnamed: 'Unnamed',
    source: {
      lan: 'Another Vitals',
      mqtt: 'Home Assistant',
      vatra: 'Vatra',
      manual: 'Entered by hand',
    },
    unit: {
      celsius: '°C',
      percent: '%',
      rpm: 'RPM',
      ppm: 'ppm',
      unknown: '',
    },
  },

  mqtt: {
    title: 'Readings from a broker',
    needBroker:
      'Set a broker address in Settings first. A room sensor publishes to the same broker this machine can publish to.',
    enable: 'Read other devices’ readings',
    empty: 'No reading is configured yet.',
    name: 'Name',
    topic: 'Topic',
    path: 'JSON key',
    pathHint:
      'The JSON key inside the message, e.g. temperature or env.temp. Leave it empty when the message is just a number.',
    add: 'Add',
    remove: 'Remove',
    error: 'Could not read from the broker: {{reason}}',
    problem: {
      name: 'Give the reading a name.',
      topic: 'Give it a topic to subscribe to.',
      filter: 'A topic filter may use + for one level and # only at the end.',
      duplicate: 'Another reading already has this name.',
    },
  },

  scenarios: {
    title: 'Scenarios',
    empty: 'No scenarios yet.',
    newFrom: 'New scenario',
    name: 'Name',
    namePlaceholder: 'Quiet at night',
    sensor: 'Reading it watches',
    comparison: { above: 'rises above', below: 'falls below' },
    threshold: 'Threshold',
    hysteresis: 'Come back by',
    hysteresisHint:
      'How far the reading must come back before the scenario may fire again. Without it, a room on the line sets and resets the fans all evening.',
    profile: 'Profile to use',
    enabled: 'Enabled',
    remove: 'Remove',
    save: 'Save',
    cancel: 'Cancel',
    apply: 'Apply',
    applyHint:
      'Not built yet: applying needs the privileged helper, so nothing is written to the fans.',
    preview: 'What it would write now',
    previewEmpty: 'Nothing: the temperature it needs is unknown.',
    problem: {
      emptyName: 'This scenario has no name.',
      noSensor: 'It watches no reading.',
      thresholdOutOfRange: 'The threshold is outside any plausible range.',
      negativeHysteresis: 'The margin is negative, which would make it flap.',
      scheduleOutOfRange: 'The schedule is not a time of day.',
    },
  },

  reason: {
    disabled: 'Switched off.',
    profileNotFound: 'The profile it names no longer exists.',
    profileNotAccepted: 'The profile has not been accepted, so it may not be applied.',
    outsideSchedule: 'Outside the hours it was given.',
    readingMissing: 'The reading it watches has no value.',
    readingStale: 'The reading it watches is too old to act on.',
    belowThreshold: 'Below {{threshold}} °C.',
    aboveThreshold: 'Above {{threshold}} °C.',
    waitingForHysteresis:
      'Waiting: {{reading}} °C has not come back past {{threshold}} °C by {{hysteresis}} °C yet.',
    wouldFire: 'Would fire: {{reading}} °C against {{threshold}} °C.',
  },

  decision: {
    fire: 'Would fire',
    hold: 'Holding',
    skip: 'Idle',
  },
};

const ro = {
  title: 'Automatizări',
  subtitle:
    'Citiri din afara acestei mașini și regulile care acționează pe ele. Deocamdată nimic aici nu schimbă un ventilator.',

  sensors: {
    title: 'Citiri externe',
    selfCpu: 'Procesorul acestei mașini',
    empty: 'Nu a sosit încă nicio citire din afara acestei mașini.',
    emptyHint:
      'O citire are nevoie de o sursă: alt Vitals în rețeaua ta, un senzor din Home Assistant sau un Vatra al tău.',
    stale: 'nu e actuală',
    fresh: 'actuală',
    age: '{{seconds}} s vechime',
    ageMinutes: '{{minutes}} min vechime',
    unnamed: 'Fără nume',
    source: {
      lan: 'Alt Vitals',
      mqtt: 'Home Assistant',
      vatra: 'Vatra',
      manual: 'Introdusă manual',
    },
    unit: {
      celsius: '°C',
      percent: '%',
      rpm: 'RPM',
      ppm: 'ppm',
      unknown: '',
    },
  },

  mqtt: {
    title: 'Citiri de la un broker',
    needBroker:
      'Setează întâi o adresă de broker în Setări. Un senzor de cameră publică exact pe brokerul pe care poate publica și această mașină.',
    enable: 'Citește citirile altor dispozitive',
    empty: 'Nu e configurată nicio citire.',
    name: 'Nume',
    topic: 'Subiect',
    path: 'Cheie JSON',
    pathHint:
      'Cheia din interiorul mesajului, de exemplu temperature sau env.temp. Lasă gol când mesajul este doar un număr.',
    add: 'Adaugă',
    remove: 'Scoate',
    error: 'Nu s-a putut citi de la broker: {{reason}}',
    problem: {
      name: 'Dă un nume citirii.',
      topic: 'Dă un subiect la care să se aboneze.',
      filter: 'Un filtru de subiect poate folosi + pentru un nivel și # doar la sfârșit.',
      duplicate: 'Altă citire are deja acest nume.',
    },
  },

  scenarios: {
    title: 'Scenarii',
    empty: 'Niciun scenariu încă.',
    newFrom: 'Scenariu nou',
    name: 'Nume',
    namePlaceholder: 'Liniște noaptea',
    sensor: 'Citirea urmărită',
    comparison: { above: 'urcă peste', below: 'coboară sub' },
    threshold: 'Prag',
    hysteresis: 'Revine cu',
    hysteresisHint:
      'Cât trebuie să revină citirea înainte ca scenariul să poată porni din nou. Fără asta, o cameră fix pe linie pornește și oprește ventilatoarele toată seara.',
    profile: 'Profilul de folosit',
    enabled: 'Activat',
    remove: 'Șterge',
    save: 'Salvează',
    cancel: 'Renunță',
    apply: 'Aplică',
    applyHint:
      'Încă neconstruit: aplicarea are nevoie de serviciul privilegiat, deci nu se scrie nimic în ventilatoare.',
    preview: 'Ce ar scrie acum',
    previewEmpty: 'Nimic: temperatura de care are nevoie este necunoscută.',
    problem: {
      emptyName: 'Scenariul nu are nume.',
      noSensor: 'Nu urmărește nicio citire.',
      thresholdOutOfRange: 'Pragul este în afara oricărui interval plauzibil.',
      negativeHysteresis: 'Marja este negativă, ceea ce l-ar face să oscileze.',
      scheduleOutOfRange: 'Programul nu este o oră din zi.',
    },
  },

  reason: {
    disabled: 'Oprit.',
    profileNotFound: 'Profilul pe care îl numește nu mai există.',
    profileNotAccepted: 'Profilul nu a fost acceptat, deci nu poate fi aplicat.',
    outsideSchedule: 'În afara orelor date.',
    readingMissing: 'Citirea urmărită nu are valoare.',
    readingStale: 'Citirea urmărită este prea veche ca să se acționeze pe ea.',
    belowThreshold: 'Sub {{threshold}} °C.',
    aboveThreshold: 'Peste {{threshold}} °C.',
    waitingForHysteresis:
      'Așteaptă: {{reading}} °C nu a revenit sub {{threshold}} °C cu {{hysteresis}} °C încă.',
    wouldFire: 'S-ar declanșa: {{reading}} °C față de {{threshold}} °C.',
  },

  decision: {
    fire: 'S-ar declanșa',
    hold: 'Ține',
    skip: 'Inactiv',
  },
};

/** Must run after `initI18n`, like every other namespace registration. */
export function registerAutomationStrings(): void {
  if (!i18n.isInitialized) {
    throw new Error(
      'registerAutomationStrings() was called before initI18n(). i18next only ' +
        'defines addResourceBundle after init, so this must run after the await ' +
        'in bootstrap().',
    );
  }

  i18n.addResourceBundle('en', AUTOMATION_NS, en, true, false);
  i18n.addResourceBundle('ro', AUTOMATION_NS, ro, true, false);
}

/** Exported for the parity test, which asserts en and ro define the same keys. */
export const bundles = { en, ro } as const;
