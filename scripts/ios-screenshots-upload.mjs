// Uploads App Store screenshots to the editable App Store version, replacing
// whatever set of that display type is already there. The display type follows
// each image's own size, so one script covers every platform:
//
//   node scripts/ios-screenshots-upload.mjs <dir>                   iPhone
//   node scripts/ios-screenshots-upload.mjs <dir> --platform macos  Mac
//   node scripts/ios-screenshots-upload.mjs <dir> --watch           Apple Watch
//
// <dir> holds one folder per locale, each with the .png files to upload:
//   iPhone:      <dir>/{en-GB,ro}/NN-name.png   (artefact ios-screenshots)
//   Mac:         <dir>/{en,ro}/NN-name.png      (artefact macos-screenshots)
//   Apple Watch: <dir>/{en-GB,ro}/NN-name.png   (artefact ios-watch-screenshots)
// Sizes map to slots:
//   1320x2868 -> APP_IPHONE_67 (the 6.9" slot), 1242x2688 -> APP_IPHONE_65
//   410x502   -> APP_WATCH_ULTRA               (and the Series sizes below)
//   any accepted 16:10 Mac size -> the single APP_DESKTOP slot
//
// The Apple Watch images belong to the same iOS version as the iPhone ones
// (the watch app is embedded in the iPhone app), so --watch targets the same
// appStoreVersion and the same appStoreVersionLocalizations.
//
// By default the target version is "the one App Store Connect has in
// PREPARE_FOR_SUBMISSION". That is unambiguous only while one version exists;
// once a second version is added it becomes a guess, so this now FAILS LOUDLY
// when more than one version is in that state. Pass an explicit version to
// remove the guesswork:
//
//   node scripts/ios-screenshots-upload.mjs <dir> --version 1.4.0
//
// With --version the named version is selected exactly, and the script fails
// loudly if it does not exist or is not editable (not PREPARE_FOR_SUBMISSION).
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const { asc: raw } = await import(
  pathToFileURL(join(homedir(), '.copilot/bin/apple-asc.mjs')).href
);
const asc = async (method, path, body) => {
  const r = await raw(method, path, body);
  if (r.status >= 300) {
    const detail = (r.json.errors ?? []).map((e) => `${e.code}: ${e.detail}`).join('; ');
    throw new Error(`${method} ${path} -> ${r.status} ${detail}`);
  }
  return r.json;
};

const mac = process.argv.includes('macos');
const watch = process.argv.includes('--watch');
// One record for both: since S30-01 (ADR 0057) the iOS app carries the macOS
// platform, so `--macos` only changes the platform and the locale keys below.
const APP = '6827931747';
const PLATFORM = mac ? 'MAC_OS' : 'IOS';
// artefact folder -> ASC locale
const LOCALES = mac ? { en: 'en-GB', ro: 'ro' } : { 'en-GB': 'en-GB', ro: 'ro' };
const dir = process.argv[2];
if (!dir) throw new Error('usage: ios-screenshots-upload.mjs <dir>');
const versionIndex = process.argv.indexOf('--version');
const requestedVersion = versionIndex >= 0 ? process.argv[versionIndex + 1] : undefined;
if (versionIndex >= 0 && !requestedVersion) {
  throw new Error('--version needs a value, e.g. --version 1.4.0');
}

/** PNG width/height from the IHDR chunk. */
function pngSize(buf) {
  return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
}
function displayType({ w, h }) {
  if (mac) {
    const ok = [
      [1280, 800],
      [1440, 900],
      [2560, 1600],
      [2880, 1800],
    ].some(([a, b]) => a === w && b === h);
    if (ok) return 'APP_DESKTOP';
    throw new Error(`no Mac App Store slot for ${w}x${h}`);
  }
  if (watch) {
    // Apple Watch slots: the Ultra the screenshots script prefers, plus the
    // two Series sizes it falls back to. A watch screen is captured at its
    // native resolution, so the size alone names the slot.
    if (w === 410 && h === 502) return 'APP_WATCH_ULTRA';
    if (w === 416 && h === 496) return 'APP_WATCH_SERIES_10';
    if (w === 396 && h === 484) return 'APP_WATCH_SERIES_7';
    if (w === 352 && h === 430) return 'APP_WATCH_SERIES_7';
    throw new Error(`no Apple Watch App Store slot for ${w}x${h}`);
  }
  if (w === 1320 && h === 2868) return 'APP_IPHONE_67';
  if (w === 1290 && h === 2796) return 'APP_IPHONE_67';
  if (w === 1242 && h === 2688) return 'APP_IPHONE_65';
  throw new Error(`no App Store slot for ${w}x${h}`);
}

// One version, chosen deliberately. Without --version, "the editable one" is
// only unambiguous while a single version is in PREPARE_FOR_SUBMISSION, so
// more than one is now a hard error rather than a silent first-match.
const versions = (
  await asc('GET', `/v1/apps/${APP}/appStoreVersions?filter[platform]=${PLATFORM}&limit=50`)
).data;
const editableState = 'PREPARE_FOR_SUBMISSION';
let version;
if (requestedVersion) {
  version = versions.find((v) => v.attributes.versionString === requestedVersion);
  if (!version) {
    const known = versions.map((v) => v.attributes.versionString).join(', ') || 'none';
    throw new Error(`no ${PLATFORM} version ${requestedVersion} (have: ${known})`);
  }
  if (version.attributes.appStoreState !== editableState) {
    throw new Error(
      `version ${requestedVersion} is ${version.attributes.appStoreState}, not ${editableState}: ` +
        'it cannot take new screenshots',
    );
  }
} else {
  const editable = versions.filter((v) => v.attributes.appStoreState === editableState);
  if (editable.length === 0) throw new Error(`no version in ${editableState}`);
  if (editable.length > 1) {
    const names = editable.map((v) => v.attributes.versionString).join(', ');
    throw new Error(
      `${editable.length} versions in ${editableState} (${names}); pass --version <string> to choose`,
    );
  }
  version = editable[0];
}
const locs = (await asc('GET', `/v1/appStoreVersions/${version.id}/appStoreVersionLocalizations`))
  .data;

for (const [folder, locale] of Object.entries(LOCALES)) {
  const loc = locs.find((l) => l.attributes.locale === locale);
  if (!loc) throw new Error(`no ${locale} localisation`);
  const files = readdirSync(join(dir, folder))
    .filter((f) => f.endsWith('.png'))
    .sort();
  if (files.length === 0) throw new Error(`no screenshots in ${folder}`);
  const type = displayType(pngSize(readFileSync(join(dir, folder, files[0]))));

  // Replace: delete every existing set of this type, then create a fresh one.
  const sets = (await asc('GET', `/v1/appStoreVersionLocalizations/${loc.id}/appScreenshotSets`))
    .data;
  for (const s of sets.filter((x) => x.attributes.screenshotDisplayType === type)) {
    await asc('DELETE', `/v1/appScreenshotSets/${s.id}`);
  }
  const set = (
    await asc('POST', '/v1/appScreenshotSets', {
      data: {
        type: 'appScreenshotSets',
        attributes: { screenshotDisplayType: type },
        relationships: {
          appStoreVersionLocalization: {
            data: { type: 'appStoreVersionLocalizations', id: loc.id },
          },
        },
      },
    })
  ).data;

  for (const name of files) {
    const bytes = readFileSync(join(dir, folder, name));
    const shot = (
      await asc('POST', '/v1/appScreenshots', {
        data: {
          type: 'appScreenshots',
          attributes: { fileName: name, fileSize: bytes.length },
          relationships: { appScreenshotSet: { data: { type: 'appScreenshotSets', id: set.id } } },
        },
      })
    ).data;
    for (const op of shot.attributes.uploadOperations) {
      const part = bytes.subarray(op.offset, op.offset + op.length);
      const headers = Object.fromEntries(op.requestHeaders.map((h) => [h.name, h.value]));
      const res = await fetch(op.url, { method: op.method, headers, body: part });
      if (!res.ok) throw new Error(`upload part of ${name}: ${res.status}`);
    }
    await asc('PATCH', `/v1/appScreenshots/${shot.id}`, {
      data: {
        type: 'appScreenshots',
        id: shot.id,
        attributes: {
          uploaded: true,
          sourceFileChecksum: createHash('md5').update(bytes).digest('hex'),
        },
      },
    });
    console.log(locale, type, name);
  }
}

// Apple processes asynchronously; report the state of what was just sent.
await new Promise((r) => setTimeout(r, 15_000));
for (const [, locale] of Object.entries(LOCALES)) {
  const loc = locs.find((l) => l.attributes.locale === locale);
  const s = await asc(
    'GET',
    `/v1/appStoreVersionLocalizations/${loc.id}/appScreenshotSets?include=appScreenshots`,
  );
  const states = (s.included ?? []).map((x) => x.attributes.assetDeliveryState?.state ?? '?');
  console.log(locale, 'states', states.join(','));
}
