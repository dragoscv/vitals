/**
 * First-run wizard translations.
 *
 * Own namespace, the same shape as every feature bundle (`features/health/strings.ts`
 * is the one this copies): English and Romanian side by side, so a key added to
 * one locale is a compile error until the other has it too — `ro` is typed as
 * `typeof en`, which is the same guarantee `check-drift.ps1` enforces for the
 * shell bundle, but checked by `tsc` at build time.
 *
 * The names and blurbs of the applications themselves are not here. They live
 * in the shell namespace under `settings.prereq.item.<id>.*`, written beside
 * the catalogue that declares them, so adding an application to
 * `settings/apps/catalogue.ts` never means editing this file.
 */

import { i18n } from '@vitals/i18n';

export const ONBOARDING_NS = 'onboarding';

const en = {
  title: 'Welcome to Vitals',

  /** Counts of what the check found, so the first step is not a promise. */
  summary: '{{installed}} already here · {{missing}} missing · {{unknown}} not checked',

  welcome: {
    heading: 'Let’s see what this computer is missing',
    body: 'Vitals works alongside a few other programs. This walks through which of them are already here and what each one would give you. Close it whenever you like — Vitals runs without any of them.',
  },

  missing: {
    heading: 'On this computer',
    body: 'Only what is missing is listed, with one action each.',
    checking: 'Checking what is installed…',
    none: 'Nothing is missing. Everything Vitals works alongside is already on this computer.',
    notMeasuredTitle: 'This window cannot check your computer',
    notMeasuredBody:
      'The list of installed programs is read by the desktop app, and this window has no access to it. Below is what Vitals works alongside — it just cannot say which of them you already have. Open the desktop app to check.',
    install: 'Install',
    installing: 'Installing…',
    installed: 'Installed',
    installFailed: 'The install did not finish.',
    openPrerequisites: 'Show in Settings',
  },

  done: {
    heading: 'That is everything',
    body: 'Vitals will not ask again. Reopen this tour from Settings, under General, or manage the list under Settings, Prerequisites.',
  },

  back: 'Back',
  next: 'Continue',
  finish: 'Done',
  skip: 'Skip',
  close: 'Close the welcome tour',
  openPrerequisites: 'Open Prerequisites',

  settings: {
    label: 'Welcome tour',
    hint: 'See again what Vitals works alongside, and what is missing on this computer.',
    replay: 'Show the tour',
  },
};

/** Romanian half. Kept beside the English so the two cannot drift. */
const ro: typeof en = {
  title: 'Bun venit în Vitals',

  summary: '{{installed}} deja aici · {{missing}} lipsesc · {{unknown}} neverificate',

  welcome: {
    heading: 'Hai să vedem ce lipsește pe acest calculator',
    body: 'Vitals lucrează alături de câteva programe. Acest tur îți arată care dintre ele sunt deja aici și ce ți-ar aduce fiecare. Îl poți închide oricând — Vitals funcționează fără oricare dintre ele.',
  },

  missing: {
    heading: 'Pe acest calculator',
    body: 'Este listat doar ce lipsește, cu o singură acțiune pentru fiecare.',
    checking: 'Se verifică ce este instalat…',
    none: 'Nu lipsește nimic. Tot ce folosește Vitals este deja pe acest calculator.',
    notMeasuredTitle: 'Această fereastră nu poate verifica calculatorul',
    notMeasuredBody:
      'Lista programelor instalate este citită de aplicația desktop, iar această fereastră nu are acces la ea. Mai jos este alături de ce lucrează Vitals — doar că nu poate spune pe care le ai deja. Deschide aplicația desktop pentru verificare.',
    install: 'Instalează',
    installing: 'Se instalează…',
    installed: 'Instalat',
    installFailed: 'Instalarea nu s-a terminat.',
    openPrerequisites: 'Arată în Setări',
  },

  done: {
    heading: 'Asta este tot',
    body: 'Vitals nu va mai întreba. Redeschide turul din Setări, la General, sau gestionează lista la Setări, Prerechizite.',
  },

  back: 'Înapoi',
  next: 'Continuă',
  finish: 'Gata',
  skip: 'Omite',
  close: 'Închide turul de bun venit',
  openPrerequisites: 'Deschide Prerechizite',

  settings: {
    label: 'Tur de bun venit',
    hint: 'Vezi din nou alături de ce lucrează Vitals și ce lipsește pe acest calculator.',
    replay: 'Arată turul',
  },
};

/** Exported for the parity test. */
export const bundles = { en, ro } as const;

/**
 * Registers the bundle.
 *
 * Must run after `initI18n` — i18next only defines `addResourceBundle` once it
 * has initialised, and calling it first aborts the module graph before React
 * mounts. Hence the guard, which turns that into a message naming the cause.
 */
export function registerOnboardingStrings(): void {
  if (!i18n.isInitialized) {
    throw new Error(
      'registerOnboardingStrings() was called before initI18n(). i18next only ' +
        'defines addResourceBundle after init, so this must run after the ' +
        'await in bootstrap().',
    );
  }

  i18n.addResourceBundle('en', ONBOARDING_NS, en, true, false);
  i18n.addResourceBundle('ro', ONBOARDING_NS, ro, true, false);
}

/**
 * Registers the bundle the first time a component that needs it renders.
 *
 * The Settings → General row has no lazy import of its own to register from —
 * it lives inside the Settings dialog's chunk, which the wizard's own lazy
 * chunk never touches on a machine that has already seen the tour. This is the
 * same "register on first use" the export button uses: idempotent, and inert
 * until `initI18n` has run.
 */
export function ensureOnboardingStrings(): void {
  if (i18n.isInitialized && !i18n.hasResourceBundle('en', ONBOARDING_NS)) {
    registerOnboardingStrings();
  }
}
