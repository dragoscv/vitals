#!/usr/bin/env node
// Attach the uploaded build to the App Store Connect version it belongs to.
//
// WHY. `xcrun altool --upload-package` puts a build in the account; it does not
// attach it to a version, and a version with no build cannot be reviewed
// however complete its text is. On 2026-12-02 that step was done by hand with
// three API calls, in the right order, against the right record — exactly the
// kind of step that is silently skipped when two platforms and a renamed
// version are in play. This does it once, and says what it changed.
//
// It also moves the version string when the record lags the release (the macOS
// version was created as 1.0, because App Store Connect defaults a new platform
// to 1.0, while the app ships 1.7.0 — a build can only attach to a version whose
// version string matches what was uploaded).
//
//   node scripts/apple-attach-build.mjs --platform macos --version 1.7.0
//   node scripts/apple-attach-build.mjs --platform ios --version 1.7.0 --dry-run
//
// Prints one line per change and exits non-zero when it could not finish, so a
// caller can wire it after an upload and trust the exit code.
import { asc as raw } from './lib/asc.mjs';

const argv = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = argv.indexOf(`--${name}`);
  return i === -1 ? fallback : argv[i + 1];
};
const has = (name) => argv.includes(`--${name}`);

const APP = '6827931747';
const PLATFORMS = { ios: 'IOS', macos: 'MAC_OS', tvos: 'TV_OS' };
const which = String(flag('platform', 'ios')).toLowerCase();
const platform = PLATFORMS[which];
if (!platform) throw new Error(`--platform must be one of ${Object.keys(PLATFORMS).join(', ')}`);
const want = flag('version');
const dryRun = has('dry-run');

const asc = async (method, path, body) => {
  const r = await raw(method, path, body);
  if (r.status >= 300) {
    const detail = (r.json.errors ?? []).map((e) => `${e.code}: ${e.detail}`).join('; ');
    throw new Error(`${method} ${path} -> ${r.status} ${detail}`);
  }
  return r.json;
};
const EDITABLE = ['PREPARE_FOR_SUBMISSION', 'DEVELOPER_REJECTED', 'REJECTED', 'METADATA_REJECTED'];
const list = (data) =>
  data.map((v) => `${v.attributes.versionString} (${v.attributes.appStoreState})`);

const versions = (
  await asc('GET', `/v1/apps/${APP}/appStoreVersions?filter[platform]=${platform}&limit=50`)
).data;
// The version to fill: the one named, else the only editable one.
const editable = versions.filter((v) => EDITABLE.includes(v.attributes.appStoreState));
let version = want ? versions.find((v) => v.attributes.versionString === want) : undefined;
// App Store Connect gives a NEW platform its own default (macOS was created as
// 1.0 while the app ships 1.7.0), and a build only attaches to a version whose
// version string matches what was uploaded. Renaming the single editable version
// is what carries the record forward, and it is only possible while nothing is
// attached or submitted — which is exactly when this runs.
if (!version && want && editable.length === 1) {
  const from = editable[0];
  if (dryRun) {
    console.log(
      `DRY RUN — would move ${platform} ${from.attributes.versionString} to ${want} and attach`,
    );
    process.exit(0);
  }
  await asc('PATCH', `/v1/appStoreVersions/${from.id}`, {
    data: {
      type: 'appStoreVersions',
      id: from.id,
      attributes: { versionString: want },
    },
  });
  console.log(`moved ${platform} ${from.attributes.versionString} to ${want} (${from.id})`);
  version = {
    ...from,
    attributes: { ...from.attributes, versionString: want },
  };
}
if (!version && !want && editable.length === 1) version = editable[0];
if (!version) {
  throw new Error(
    want
      ? `${platform} version ${want} not found and ${editable.length} editable version(s) to move; found ${list(versions).join(', ') || 'none'}`
      : `${platform} has ${editable.length} editable versions; pass --version <string>: ${list(editable).join(', ') || 'none'}`,
  );
}
console.log(
  `version ${version.attributes.versionString} (${version.attributes.appStoreState}) ${version.id}`,
);
if (!EDITABLE.includes(version.attributes.appStoreState)) {
  throw new Error(
    `${platform} version ${version.attributes.versionString} is ${version.attributes.appStoreState}: a build cannot be attached to it`,
  );
}

// The newest VALID build for this platform and version string. A build that is
// still processing is not attachable yet, and saying so is better than picking
// an older one.
const buildState = 'VALID';
const builds = await asc(
  'GET',
  `/v1/builds?filter[app]=${APP}&limit=50&sort=-uploadedDate&include=preReleaseVersion`,
);
const included = new Map((builds.included ?? []).map((i) => [i.id, i]));
const candidates = (builds.data ?? []).filter((b) => {
  const pre = included.get(b.relationships?.preReleaseVersion?.data?.id);
  return (
    pre?.attributes?.platform === platform &&
    pre?.attributes?.version === version.attributes.versionString &&
    b.attributes.processingState === buildState
  );
});
if (candidates.length === 0) {
  const seen = (builds.data ?? [])
    .map((b) => {
      const pre = included.get(b.relationships?.preReleaseVersion?.data?.id);
      return `${pre?.attributes?.platform ?? '?'} ${pre?.attributes?.version ?? '?'} build ${b.attributes.version} (${b.attributes.processingState})`;
    })
    .join('; ');
  throw new Error(
    `no ${buildState} ${platform} build for version ${version.attributes.versionString}; recent builds: ${seen || 'none'}`,
  );
}
const build = candidates[0];
console.log(`build ${build.attributes.version} (${build.attributes.processingState}) ${build.id}`);

const attached = await asc('GET', `/v1/appStoreVersions/${version.id}/build`).catch(() => ({
  data: null,
}));
if (attached.data?.id === build.id) {
  console.log('already attached — nothing to do');
  process.exit(0);
}
if (dryRun) {
  console.log(
    `DRY RUN — would attach build ${build.attributes.version} to ${version.attributes.versionString}`,
  );
  process.exit(0);
}
await asc('PATCH', `/v1/appStoreVersions/${version.id}/relationships/build`, {
  data: { type: 'builds', id: build.id },
});
const readBack = (await asc('GET', `/v1/appStoreVersions/${version.id}/build`)).data;
if (readBack?.id !== build.id)
  throw new Error('the build did not attach; App Store Connect still reports another one');
console.log(
  `attached build ${build.attributes.version} to ${platform} ${version.attributes.versionString} (read back ${readBack.attributes.processingState})`,
);
