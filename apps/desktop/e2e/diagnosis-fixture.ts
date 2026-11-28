/**
 * A diagnosis verdict with something to act on, for the specs that need the
 * dialog to have answered rather than to be spinning.
 *
 * A CPU alert, two named contributors and a secondary finding, so the
 * "Show in Processes" buttons and the responsible list are on screen for a
 * scan. Field names mirror `Diagnosis` in `@vitals/protocol`, which is
 * generated from the Rust type.
 *
 * Shared rather than declared in one spec: the accessibility scan and the
 * scoped-scan lifetime stress both open this dialog, and two copies of a
 * fixture drift into two different verdicts.
 */
export const DIAGNOSIS = {
  verdict: {
    alert: {
      kind: 'cpuSustained',
      severity: 'warning',
      subject: '',
      title: 'alert.cpuSustained.title',
      cause: 'alert.cpuSustained.cause',
      values: { percent: 91, seconds: 15 },
      route: 'processes',
      sinceSample: 1,
    },
    subsystem: 'cpu',
    contributors: [
      { name: 'chrome.exe', pid: 4242, share: 61, value: 5560 },
      { name: 'code.exe', pid: 77, share: 22, value: 2010 },
    ],
    diffuse: false,
  },
  also: [
    {
      kind: 'diskSpace',
      severity: 'info',
      subject: 'C:',
      title: 'alert.diskSpace.title',
      cause: 'alert.diskSpace.cause',
      values: { disk: 'C:', percent: 4 },
      route: 'storage',
      sinceSample: 1,
    },
  ],
};
