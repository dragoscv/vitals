/**
 * Settings → General: the way back to the first-run tour.
 *
 * The tour is shown once, and the only trace it leaves is `onboardingSeen`.
 * Clearing that flag is exactly what re-shows it — the gate derives “open”
 * from the flag — so this row is one line of behaviour rather than a second
 * open path that could disagree with the first.
 *
 * Its own module because it is the one piece of the tour the Settings chunk
 * needs. Registering the strings here, on first use, is what keeps the General
 * tab from showing raw key paths on a machine that has already seen the tour
 * and so never loads the wizard's own chunk.
 */

import { useTranslation } from 'react-i18next';

import { Button } from '@vitals/ui';

import { SettingsRow } from '../settings/SettingsRow';
import { useSettings } from '../settings/store';
import { ensureOnboardingStrings, ONBOARDING_NS } from './strings';

export function ReplayOnboardingRow(): React.JSX.Element {
  ensureOnboardingStrings();
  const { t } = useTranslation(ONBOARDING_NS);
  const setSeen = useSettings((state) => state.markOnboardingSeen);

  return (
    <SettingsRow label={t('settings.label')} description={t('settings.hint')}>
      {({ labelId, describedBy }) => (
        <Button
          variant="secondary"
          size="sm"
          aria-labelledby={labelId}
          aria-describedby={describedBy}
          onClick={() => {
            setSeen(false);
          }}
        >
          {t('settings.replay')}
        </Button>
      )}
    </SettingsRow>
  );
}
