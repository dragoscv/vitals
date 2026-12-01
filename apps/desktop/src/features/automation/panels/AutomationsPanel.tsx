/**
 * The Automations panel: what the sensors are reading, and what the rules would
 * do about it.
 *
 * # Nothing here acts
 *
 * The panel exists before the write path does, on the same principle as the fan
 * profiles: a rule is only safe to arm once its refusals are visible. So every
 * scenario shows its decision *and the sentence behind it*, and the Apply control
 * is present, disabled, and says why. A greyed control with a reason is this
 * app's answer to a capability it cannot yet reach.
 *
 * # Why the preview is not the same as the decision
 *
 * The decision says whether the rule would fire. The preview says what it would
 * write, through the same floors a hand-applied profile goes through — including
 * the pump floor — so the numbers a person is looking at are the numbers that
 * would be written, not an illustration of them.
 */

import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';

import type { SystemMetrics } from '@vitals/protocol';
import { Badge, Button, Checkbox, EmptyState, Input, Select, formatCount } from '@vitals/ui';

import { fanLabelFor, type FanLabelMap } from '../../performance/fanLabels';
import { acceptanceCovers, type Acceptance, type FanProfile } from '../../performance/fanProfile';
import { useFanProfiles } from '../../performance/useFanProfiles';
import { useSettings } from '../../../settings/store';
import {
  type DraftProblem,
  draftProblems,
  emptyDraft,
  toSubscription,
  type ReadingDraft,
} from '../../../settings/mqtt/reads';
import {
  type MqttReadingSubscription,
  type ReadingUnit,
  readingUnits,
} from '../../../settings/schema';
import {
  DEFAULT_MAX_AGE_MS,
  ageMs,
  type ExternalReading,
  type ExternalRegistry,
} from '../externalSensors';
import {
  evaluateScenario,
  minuteOfDay,
  scenarioWrites,
  templateScenario,
  validateScenario,
  type Scenario,
  type ScenarioDecision,
} from '../scenario';
import { AUTOMATION_NS } from '../strings';
import {
  getExternalRegistry,
  subscribeExternalRegistry,
  useExternalSensors,
} from '../useExternalSensors';
import { useMqttReadings } from '../useMqttReadings';

/** The sensor this machine measures itself, offered beside the external ones. */
const SELF_CPU = 'cpu';

const newId = (now: number): string =>
  `sc-${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

/**
 * `TranslateFn` rather than i18next's own `TFunction`.
 *
 * `TFunction` is generic over the namespace and its overloads do not reduce to a
 * plain `(key, options) => string`, so a helper that took it would have to be
 * generic over the namespace it is called from. A structural alias keeps the
 * helpers testable and the dynamic keys (``sensors.source.${...}``) expressible.
 */
type TranslateFn = (key: string, options?: Record<string, unknown>) => string;

const PROBLEM_KEYS: Readonly<Record<string, string>> = {
  'empty-name': 'emptyName',
  'no-sensor': 'noSensor',
  'threshold-out-of-range': 'thresholdOutOfRange',
  'negative-hysteresis': 'negativeHysteresis',
  'schedule-out-of-range': 'scheduleOutOfRange',
};

const REASON_KEYS: Readonly<Record<string, string>> = {
  disabled: 'disabled',
  'profile-not-found': 'profileNotFound',
  'profile-not-accepted': 'profileNotAccepted',
  'outside-schedule': 'outsideSchedule',
  'reading-missing': 'readingMissing',
  'reading-stale': 'readingStale',
  'below-threshold': 'belowThreshold',
  'above-threshold': 'aboveThreshold',
  'waiting-for-hysteresis': 'waitingForHysteresis',
  'would-fire': 'wouldFire',
};

export interface AutomationsPanelProps {
  readonly system: SystemMetrics;
  readonly labels: FanLabelMap;
  readonly locale: string;
  /** Injected by tests so a decision can be driven without waiting for a clock. */
  readonly now?: number;
}

export function AutomationsPanel({
  system,
  labels,
  locale,
  now: injectedNow,
}: AutomationsPanelProps): React.JSX.Element {
  const { t } = useTranslation(AUTOMATION_NS);
  const tr = useCallback<TranslateFn>((key, options) => t(key as never, options ?? {}), [t]);

  // The clock is state rather than a render-time `Date.now()`: a React render
  // must be pure, and the ages on this page have to update on their own anyway
  // (a reading that was current when the page opened is stale a minute later).
  // A test injects `now` and the interval does not run.
  const [clock, setClock] = useState<number | null>(injectedNow ?? null);
  useEffect(() => {
    // A test injects `now`, and then there is no timer at all.
    if (injectedNow !== undefined) return;

    // Both reads happen inside callbacks on purpose: this repo's hooks rules
    // reject a state write in an effect body, and `Date.now()` during render is
    // impure. The zero-delay timeout is what makes the first age appear at once
    // rather than after the first five-second tick.
    const first = setTimeout(() => {
      setClock(Date.now());
    }, 0);
    const timer = setInterval(() => {
      setClock(Date.now());
    }, 5_000);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [injectedNow]);

  // 0 is "the clock has not been read yet", which shows no ages and treats
  // nothing as stale, rather than marking every reading stale for one tick.
  const now = clock ?? 0;

  const { scenarios, hydrated, saveScenario, removeScenario } = useExternalSensors();
  // The profiles and their consents are read here rather than passed in, so this
  // panel and the page that shows them cannot disagree about what was accepted.
  const { profiles, acceptances } = useFanProfiles();
  const registry = useSyncExternalStore(subscribeExternalRegistry, getExternalRegistry);

  // Reading other devices' readings is kept in step with the settings by the
  // hook, so the panel only ever writes the settings and reports a refusal.
  const mqtt = useSettings((state) => state.settings.mqtt);
  const patch = useSettings((state) => state.patch);
  const readsError = useMqttReadings().error;

  const [draftSensor, setDraftSensor] = useState('');
  const [draftProfile, setDraftProfile] = useState('');
  const [draft, setDraft] = useState<ReadingDraft>(emptyDraft);

  // The settings are plain JSON the user can edit, so a saved row may be one
  // this form would refuse. Reporting that is better than silently showing a
  // sensor that will never report.
  const readsEnabled = mqtt.reads.enabled;
  const reads = mqtt.reads.sensors;
  const draftIssues = draftProblems(draft, reads);

  const setReads = useCallback(
    (next: { enabled?: boolean; sensors?: readonly MqttReadingSubscription[] }) => {
      patch({
        mqtt: {
          ...mqtt,
          reads: {
            enabled: next.enabled ?? mqtt.reads.enabled,
            sensors: next.sensors ?? mqtt.reads.sensors,
          },
        },
      });
    },
    [mqtt, patch],
  );

  const addReading = useCallback(() => {
    if (draftProblems(draft, reads).length > 0) return;
    setReads({ sensors: [...reads, toSubscription(draft, reads)] });
    setDraft(emptyDraft);
  }, [draft, reads, setReads]);

  // Spread rather than `error={undefined}`: this app builds with
  // `exactOptionalPropertyTypes`, where passing an explicit `undefined` to an
  // optional property is an error.
  const fieldError = useCallback(
    (problem: DraftProblem): { error?: string } =>
      draftIssues.includes(problem) ? { error: tr(`mqtt.problem.${problem}`) } : {},
    [draftIssues, tr],
  );

  // The readings a scenario may watch: this machine's own package temperature,
  // and every external reading that carries a temperature. A humidity is offered
  // nowhere, because a fan curve cannot be drawn against one.
  const sensorOptions = useMemo(() => {
    const options = [{ value: SELF_CPU, label: tr('sensors.selfCpu') }];
    for (const reading of Object.values(registry.readings)) {
      if (reading.unit !== 'celsius') continue;
      options.push({ value: reading.id, label: reading.name });
    }
    return options;
  }, [registry, tr]);

  const profileOptions = profiles.map((profile) => ({ value: profile.id, label: profile.name }));

  return (
    <div className="flex flex-col gap-4" data-category="automation">
      <p className="text-2xs text-[var(--color-fg-muted)]">{t('subtitle')}</p>

      <section className="flex flex-col gap-1">
        <h3 className="text-2xs font-semibold text-[var(--color-fg-muted)]">
          {t('sensors.title')}
        </h3>
        {Object.keys(registry.readings).length === 0 ? (
          <EmptyState title={t('sensors.empty')} description={t('sensors.emptyHint')} />
        ) : (
          <ul className="flex flex-col gap-1">
            {Object.values(registry.readings).map((reading) => (
              <li key={reading.id} className="flex items-center gap-2 text-2xs">
                <span className="min-w-0 flex-1 truncate text-[var(--color-fg-default)]">
                  {reading.name === reading.id ? t('sensors.unnamed') : reading.name}
                </span>
                <Badge tone="neutral">{tr(`sensors.source.${reading.source}`)}</Badge>
                <span className="text-[var(--color-fg-muted)] tabular-nums">
                  {reading.value === null
                    ? '—'
                    : `${formatCount(reading.value, locale)} ${tr(`sensors.unit.${reading.unit}`)}`}
                </span>
                <span className="text-[var(--color-fg-subtle)]">{ageLabel(reading, now, tr)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="flex flex-col gap-2">
        <h3 className="text-2xs font-semibold text-[var(--color-fg-muted)]">{t('mqtt.title')}</h3>

        {mqtt.url.trim() === '' ? (
          // Nothing can be read before there is a broker, and a form that saved
          // subscriptions into a reader that cannot start would look like a
          // sensor that simply never reports.
          <p className="text-2xs text-[var(--color-fg-subtle)]">{t('mqtt.needBroker')}</p>
        ) : (
          <>
            <Checkbox
              checked={readsEnabled}
              onCheckedChange={(checked) => setReads({ enabled: checked === true })}
              label={t('mqtt.enable')}
            />

            {reads.length === 0 ? (
              <p className="text-2xs text-[var(--color-fg-subtle)]">{t('mqtt.empty')}</p>
            ) : (
              <ul className="flex flex-col gap-1">
                {reads.map((sensor) => (
                  <li key={sensor.id} className="flex items-center gap-2 text-2xs">
                    <span className="min-w-0 flex-1 truncate text-[var(--color-fg-default)]">
                      {sensor.name}
                    </span>
                    <span className="min-w-0 truncate text-[var(--color-fg-subtle)]">
                      {sensor.path === '' ? sensor.topic : `${sensor.topic} · ${sensor.path}`}
                    </span>
                    <Badge tone="neutral">{tr(`sensors.unit.${sensor.unit}`)}</Badge>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() =>
                        setReads({ sensors: reads.filter((row) => row.id !== sensor.id) })
                      }
                    >
                      {t('mqtt.remove')}
                    </Button>
                  </li>
                ))}
              </ul>
            )}

            <div className="flex flex-wrap items-end gap-2">
              <Input
                value={draft.name}
                onChange={(event) => setDraft({ ...draft, name: event.target.value })}
                placeholder={t('mqtt.name')}
                ariaLabel={t('mqtt.name')}
                {...(draftIssues.includes('duplicate')
                  ? fieldError('duplicate')
                  : fieldError('name'))}
              />
              <Input
                value={draft.topic}
                onChange={(event) => setDraft({ ...draft, topic: event.target.value })}
                placeholder={t('mqtt.topic')}
                ariaLabel={t('mqtt.topic')}
                {...(draftIssues.includes('filter') ? fieldError('filter') : fieldError('topic'))}
              />
              <Input
                value={draft.path}
                onChange={(event) => setDraft({ ...draft, path: event.target.value })}
                placeholder={t('mqtt.path')}
                ariaLabel={t('mqtt.path')}
              />
              <Select
                value={draft.unit}
                onValueChange={(value) => setDraft({ ...draft, unit: value as ReadingUnit })}
                options={readingUnits.map((unit) => ({
                  value: unit,
                  label: tr(`sensors.unit.${unit}`),
                }))}
              />
              <Button
                variant="secondary"
                size="sm"
                disabled={draftIssues.length > 0}
                onClick={addReading}
              >
                {t('mqtt.add')}
              </Button>
            </div>

            <p className="text-2xs text-[var(--color-fg-subtle)]">{t('mqtt.pathHint')}</p>

            {draftIssues.length > 0 && draft.name !== '' && (
              <p className="text-2xs text-[var(--color-danger)]" role="alert">
                {draftIssues.map((problem) => tr(`mqtt.problem.${problem}`)).join(' ')}
              </p>
            )}

            {readsError !== null && (
              // The backend's words: a bad address reads the same here as on
              // the command line, so there is one explanation to learn.
              <p className="text-2xs text-[var(--color-danger)]" role="alert">
                {t('mqtt.error', { reason: readsError })}
              </p>
            )}
          </>
        )}
      </section>

      <section className="flex flex-col gap-2">
        <h3 className="text-2xs font-semibold text-[var(--color-fg-muted)]">
          {t('scenarios.title')}
        </h3>

        {hydrated && scenarios.length === 0 && (
          <p className="text-2xs text-[var(--color-fg-subtle)]">{t('scenarios.empty')}</p>
        )}

        {scenarios.map((scenario) => (
          <ScenarioRow
            key={scenario.id}
            scenario={scenario}
            labels={labels}
            profiles={profiles}
            acceptances={acceptances}
            registry={registry}
            system={system}
            now={now}
            locale={locale}
            onChange={saveScenario}
            onRemove={removeScenario}
          />
        ))}

        {profileOptions.length > 0 && sensorOptions.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <Select
              className="w-48"
              ariaLabel={t('scenarios.sensor')}
              value={draftSensor}
              onValueChange={setDraftSensor}
              options={sensorOptions}
            />
            <Select
              className="w-48"
              ariaLabel={t('scenarios.profile')}
              value={draftProfile}
              onValueChange={setDraftProfile}
              options={profileOptions}
            />
            <Button
              size="sm"
              disabled={draftSensor === '' || draftProfile === ''}
              onClick={() => {
                saveScenario(templateScenario(newId(now), draftSensor, draftProfile));
              }}
            >
              {t('scenarios.newFrom')}
            </Button>
          </div>
        )}
      </section>

      {/* Present and disabled, with the reason: the write is a privileged
          operation and saying so is the honest form of "not yet". */}
      <div className="flex items-center gap-2">
        <Button size="sm" disabled aria-label={t('scenarios.apply')}>
          {t('scenarios.apply')}
        </Button>
        <span className="text-2xs text-[var(--color-fg-subtle)]">{t('scenarios.applyHint')}</span>
      </div>
    </div>
  );
}

function ScenarioRow({
  scenario,
  labels,
  profiles,
  acceptances,
  registry,
  system,
  now,
  locale,
  onChange,
  onRemove,
}: {
  readonly scenario: Scenario;
  readonly labels: FanLabelMap;
  readonly profiles: readonly FanProfile[];
  readonly acceptances: Readonly<Record<string, Acceptance>>;
  readonly registry: ExternalRegistry;
  readonly system: SystemMetrics;
  readonly now: number;
  readonly locale: string;
  readonly onChange: (scenario: Scenario) => void;
  readonly onRemove: (id: string) => void;
}): React.JSX.Element {
  const { t } = useTranslation(AUTOMATION_NS);
  const tr: TranslateFn = (key, options) => t(key as never, options ?? {});

  const profile = profiles.find((candidate) => candidate.id === scenario.profileId);
  const trigger =
    scenario.trigger.sensorId === SELF_CPU
      ? { value: system.cpu.temperature, stale: false }
      : readingOf(registry, scenario.trigger.sensorId, now);

  const decision = useMemo(
    () =>
      evaluateScenario(scenario, {
        now,
        nowMinuteOfDay: minuteOfDay(now),
        reading: trigger.value,
        stale: trigger.stale,
        active: false,
        profileExists: profile !== undefined,
        profileAccepted:
          profile !== undefined && acceptanceCovers(acceptances[profile.id] ?? null, profile),
      }),
    [scenario, trigger.value, trigger.stale, now, profile, acceptances],
  );

  // The preview goes through `scenarioWrites`, which applies the floors — so an
  // ambient-relative profile is read against its room here exactly as a writer
  // would read it.
  const writes = useMemo(() => {
    if (profile === undefined) return {};
    const ambientId = profile.ambientId ?? null;
    const ambient = ambientId === null ? null : readingOf(registry, ambientId, now).value;
    return scenarioWrites(profile, labels, trigger.value, ambient);
  }, [profile, labels, registry, trigger.value, now]);

  const problems = validateScenario(scenario);
  const tone = decision.kind === 'fire' ? 'warn' : decision.kind === 'hold' ? 'info' : 'neutral';

  return (
    <div className="flex flex-col gap-1 rounded border border-[var(--color-border-default)] p-2">
      <div className="flex items-center gap-2">
        <Input
          className="flex-1"
          ariaLabel={t('scenarios.name')}
          placeholder={t('scenarios.namePlaceholder')}
          value={scenario.name}
          maxLength={60}
          onChange={(event) => {
            onChange({ ...scenario, name: event.target.value });
          }}
        />
        <Badge tone={tone}>{tr(`decision.${decision.kind}`)}</Badge>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            onRemove(scenario.id);
          }}
        >
          {t('scenarios.remove')}
        </Button>
      </div>

      <p className="text-2xs text-[var(--color-fg-subtle)]">{reasonText(decision, tr, locale)}</p>

      {problems.length > 0 && (
        <p className="text-2xs text-[var(--color-warn-text)]">
          {problems
            .map((problem) => tr(`scenarios.problem.${PROBLEM_KEYS[problem.code] ?? 'emptyName'}`))
            .join(' · ')}
        </p>
      )}

      <p className="text-2xs text-[var(--color-fg-muted)]">
        {t('scenarios.preview')}:{' '}
        {Object.keys(writes).length === 0
          ? t('scenarios.previewEmpty')
          : Object.entries(writes)
              .map(
                ([header, duty]) => `${fanLabelFor(labels, header)} ${formatCount(duty, locale)} %`,
              )
              .join(' · ')}
      </p>
    </div>
  );
}

/**
 * One reading, and whether it is too old to act on.
 *
 * The staleness is worked out here rather than by the engine because the engine
 * takes the value and the flag separately: it has no clock and no transport, and
 * giving it either would make it untestable at 03:00.
 */
function readingOf(
  registry: ExternalRegistry,
  id: string,
  now: number,
): { value: number | null; stale: boolean } {
  const reading = registry.readings[id];
  if (reading === undefined || reading.value === null) return { value: null, stale: false };

  // `now === 0` means the clock has not been read yet: nothing is stale on an
  // unknown clock, because stale is a claim about a comparison.
  if (now === 0) return { value: reading.value, stale: false };

  const age = ageMs(reading, now);
  const bound = DEFAULT_MAX_AGE_MS[reading.source];
  const stale = age !== null && Number.isFinite(bound) && age > bound;
  return { value: reading.value, stale };
}

/**
 * How old a reading is, in the largest unit that still reads well.
 *
 * An undated reading gets no age rather than a fabricated one: the row shows a
 * dash for its value and nothing here, which is what "the source did not say
 * when" looks like.
 */
function ageLabel(reading: ExternalReading, now: number, t: TranslateFn): string {
  if (reading.at === null || now === 0) return '';

  const seconds = Math.round((ageMs(reading, now) ?? 0) / 1_000);
  return seconds < 120
    ? t('sensors.age', { seconds })
    : t('sensors.ageMinutes', { minutes: Math.round(seconds / 60) });
}

function reasonText(decision: ScenarioDecision, t: TranslateFn, locale: string): string {
  const key = REASON_KEYS[decision.reason.code] ?? 'disabled';
  const values: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(decision.reason.values ?? {})) {
    values[name] = formatCount(value, locale);
  }
  return t(`reason.${key}`, values);
}
