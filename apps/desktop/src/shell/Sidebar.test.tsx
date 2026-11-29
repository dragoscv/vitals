import { fireEvent, render, screen, within } from '@testing-library/react';
import { act } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { initI18n } from '@vitals/i18n';
import { TooltipProvider } from '@vitals/ui';

import { navItems as allNavItems, useNavVisibility, visibleNavItems } from './navigation';
import { Sidebar } from './Sidebar';
import { registerShellStrings } from './strings';

beforeAll(async () => {
  await initI18n();
  registerShellStrings();
});

afterEach(() => {
  act(() => {
    useNavVisibility.setState({ health: null });
  });
});

/** What the sidebar shows by default: everything except unconfigured Health. */
const navItems = visibleNavItems({ health: false });

function renderSidebar(overrides: Partial<Parameters<typeof Sidebar>[0]> = {}) {
  const onNavigate = vi.fn();
  const onToggleCollapsed = vi.fn();
  const onOpenSettings = vi.fn();

  const result = render(
    // Mirrors the shell, which mounts one provider near the root so hovering
    // between adjacent icon-only controls does not restart the delay.
    <TooltipProvider>
      <Sidebar
        active="dashboard"
        onNavigate={onNavigate}
        collapsed={false}
        onToggleCollapsed={onToggleCollapsed}
        onOpenSettings={onOpenSettings}
        {...overrides}
      />
    </TooltipProvider>,
  );

  return { ...result, onNavigate, onToggleCollapsed, onOpenSettings };
}

function navButtons(): HTMLButtonElement[] {
  return Array.from(document.querySelectorAll<HTMLButtonElement>('[data-nav-item]'));
}

describe('Sidebar', () => {
  it('places the single indicator on the active item, not the first one', () => {
    // happy-dom has no layout, so give every nav button a real box: 36 px
    // rows starting 8 px below the list top. Measuring with `offsetTop`
    // reported 0 for every button (each <li> is positioned) and the pill
    // stayed on Dashboard whatever was active — seen live 2026-09-27.
    const listTop = 100;
    const original = HTMLElement.prototype.getBoundingClientRect;
    HTMLElement.prototype.getBoundingClientRect = function rect(this: HTMLElement) {
      if (this.dataset['navList'] !== undefined) return { top: listTop, height: 500 } as DOMRect;
      const id = this.dataset['navItem'];
      if (id !== undefined) {
        const index = navItems.findIndex((item) => item.id === id);
        return { top: listTop + 8 + index * 36, height: 36 } as DOMRect;
      }
      return original.call(this);
    };
    try {
      renderSidebar({ active: 'processes' });
      const indicator = document.querySelector<HTMLElement>('[data-nav-indicator]');
      const index = navItems.findIndex((item) => item.id === 'processes');
      expect(indicator?.style.transform).toBe(`translateY(${8 + index * 36}px)`);
      expect(indicator?.style.height).toBe('36px');
    } finally {
      HTMLElement.prototype.getBoundingClientRect = original;
    }
  });

  it('names the navigation landmark', () => {
    renderSidebar();
    expect(screen.getByRole('navigation', { name: 'Main navigation' })).toBeTruthy();
  });

  it('renders every destination', () => {
    renderSidebar();
    expect(navButtons()).toHaveLength(navItems.length);
  });

  it('groups destinations under quiet Now / Machine / More labels, in the Ctrl+number order', () => {
    renderSidebar();
    const ids = (name: string): (string | undefined)[] =>
      within(screen.getByRole('group', { name }))
        .getAllByRole('button')
        .map((b) => b.dataset['navItem']);
    expect(ids('Now').slice(0, 3)).toEqual(['dashboard', 'performance', 'processes']);
    expect(ids('Machine')).toEqual([
      'startup',
      'services',
      'storage',
      'installedApps',
      'devices',
      'network',
    ]);
    expect(ids('More')).toEqual(['appHistory', 'users', 'benchmarks', 'tracking', 'widgets']);
    // Document order across groups is the flat order, so arrows and
    // Ctrl+1…9 agree with what the eye sees.
    expect(navButtons().map((b) => b.dataset['navItem'])).toEqual(navItems.map((i) => i.id));
  });

  it('hides Health until a Vatra connection exists, then shows it last under More', () => {
    renderSidebar();
    expect(document.querySelector('[data-nav-item="health"]')).toBeNull();

    act(() => {
      useNavVisibility.getState().setHealth(true);
    });
    expect(document.querySelector('[data-nav-item="health"]')).not.toBeNull();
    expect(navButtons()).toHaveLength(allNavItems.length);
    const more = within(screen.getByRole('group', { name: 'More' }))
      .getAllByRole('button')
      .map((b) => b.dataset['navItem']);
    expect(more).toEqual(['appHistory', 'users', 'benchmarks', 'tracking', 'widgets', 'health']);

    act(() => {
      useNavVisibility.getState().setHealth(false);
    });
    expect(document.querySelector('[data-nav-item="health"]')).toBeNull();
  });

  it('marks only the active destination with aria-current', () => {
    renderSidebar({ active: 'processes' });

    const current = navButtons().filter((button) => button.getAttribute('aria-current') === 'page');
    expect(current).toHaveLength(1);
    expect(current[0]?.dataset['navItem']).toBe('processes');
  });

  it('puts exactly one navigation item in the tab order', () => {
    // The WAI-ARIA pattern: one stop for the group, arrows within it. Twelve
    // tab stops would sit between the title bar and the content on every visit.
    renderSidebar({ active: 'network' });

    const tabbable = navButtons().filter((button) => button.tabIndex === 0);
    expect(tabbable).toHaveLength(1);
    expect(tabbable[0]?.dataset['navItem']).toBe('network');
  });

  it('moves focus with the arrow keys without navigating', () => {
    const { onNavigate } = renderSidebar({ active: 'dashboard' });
    const buttons = navButtons();

    buttons[0]?.focus();
    fireEvent.keyDown(buttons[0] as HTMLElement, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(buttons[1]);

    fireEvent.keyDown(buttons[1] as HTMLElement, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(buttons[2]);

    // Arrowing past a section must not mount it — each one starts a sampler.
    expect(onNavigate).not.toHaveBeenCalled();
  });

  it('wraps at both ends and supports Home and End', () => {
    renderSidebar();
    const buttons = navButtons();
    const last = buttons.length - 1;

    buttons[0]?.focus();
    fireEvent.keyDown(buttons[0] as HTMLElement, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(buttons[last]);

    fireEvent.keyDown(buttons[last] as HTMLElement, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(buttons[0]);

    fireEvent.keyDown(buttons[0] as HTMLElement, { key: 'End' });
    expect(document.activeElement).toBe(buttons[last]);

    fireEvent.keyDown(buttons[last] as HTMLElement, { key: 'Home' });
    expect(document.activeElement).toBe(buttons[0]);
  });

  it('navigates on activation', () => {
    const { onNavigate } = renderSidebar();
    fireEvent.click(screen.getByRole('button', { name: 'Processes' }));
    expect(onNavigate).toHaveBeenCalledWith('processes');
  });

  it('keeps an accessible name for every item when collapsed', () => {
    // Collapsed, the icon is all that renders. Without a name each item is
    // announced as a bare "button" and the whole sidebar becomes unusable.
    renderSidebar({ collapsed: true });

    for (const button of navButtons()) {
      const name = button.textContent?.trim() || button.getAttribute('aria-label');
      expect(name, `${button.dataset['navItem'] ?? '?'} has no accessible name`).toBeTruthy();
    }
  });

  it('offers the collapse control and reports the resulting state', () => {
    const { onToggleCollapsed, rerender } = renderSidebar();

    fireEvent.click(screen.getByRole('button', { name: 'Collapse sidebar' }));
    expect(onToggleCollapsed).toHaveBeenCalledTimes(1);

    rerender(
      <TooltipProvider>
        <Sidebar
          active="dashboard"
          onNavigate={vi.fn()}
          collapsed
          onToggleCollapsed={onToggleCollapsed}
          onOpenSettings={vi.fn()}
        />
      </TooltipProvider>,
    );

    expect(screen.getByRole('button', { name: 'Expand sidebar' })).toBeTruthy();
  });

  it('opens settings from the footer', () => {
    const { onOpenSettings } = renderSidebar();
    const nav = screen.getByRole('navigation', { name: 'Main navigation' });
    fireEvent.click(within(nav).getByRole('button', { name: 'Settings' }));
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
  });
});
