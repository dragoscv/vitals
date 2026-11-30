/**
 * The fan widget's guarantees.
 *
 * Two of them, and they are the reason the widget exists rather than a single
 * aggregate reading: every header the board reports is listed by its own name,
 * and a machine that reports none says so in words instead of drawing an empty
 * list — which matters most on exactly the machines where the sensor service is
 * not installed, since that service is what reaches the chip.
 */

import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

import type { SystemMetrics } from '@vitals/protocol';
import { i18n, initI18n } from '@vitals/i18n';

import { makeSystem } from '../test-fixtures';
import { registerDashboardStrings } from '../strings';
import { FansWidget } from './DetailWidgets';

beforeAll(async () => {
  await initI18n();
  registerDashboardStrings();
});

afterEach(async () => {
  cleanup();
  await i18n.changeLanguage('en');
});

function systemWith(fans: SystemMetrics['fans']): SystemMetrics {
  return makeSystem({ fans });
}

/** The props the widget type asks for. `timestampMs` is not used by this
 * widget, but the shared detail props require it, and a test that omitted it
 * would be asserting against a shape nothing else uses. */
function renderFans(fans: SystemMetrics['fans']): void {
  render(<FansWidget system={systemWith(fans)} locale="en" timestampMs={1_700_000_000_000} />);
}

describe('the fans widget', () => {
  it('lists every header the board reports, by the name the chip gave it', () => {
    renderFans([
      { name: 'Fan 1', rpm: 1467 },
      { name: 'Fan 6', rpm: 2170 },
    ]);

    // Both, not the highest: the aggregate cannot answer "which header is it",
    // which is the first question a fan problem asks.
    expect(screen.getByText('Fan 1')).toBeTruthy();
    expect(screen.getByText('Fan 6')).toBeTruthy();
    expect(screen.getByText('1,467 RPM')).toBeTruthy();
    expect(screen.getByText('2,170 RPM')).toBeTruthy();
  });

  it('prints a stopped header as zero rather than hiding it', () => {
    renderFans([{ name: 'SYS_FAN2', rpm: 0 }]);

    // A header the chip counts and reports as stopped is a real reading, and it
    // is the one a user is looking for when something is not spinning.
    expect(screen.getByText('SYS_FAN2')).toBeTruthy();
    expect(screen.getByText('0 RPM')).toBeTruthy();
  });

  it('says the machine reports nothing instead of drawing an empty list', () => {
    renderFans([]);

    expect(screen.getByText('Not reported by your hardware')).toBeTruthy();
  });
});
