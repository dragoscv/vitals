import { Search } from 'lucide-react';
import { useId, useMemo, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';

import { Badge, Input, cn, focusRing } from '@vitals/ui';

import { SHELL_NS } from '../shell/strings';
import { searchSettings, type SettingsTabId } from './search';

export interface SettingsSearchProps {
  /** Translated tab titles, so a result can say where the setting lives. */
  readonly labels: Readonly<Record<SettingsTabId, string>>;
  /**
   * The query, owned by the dialog rather than this component.
   *
   * Lifted so the dialog's own `onEscapeKeyDown` can see it. Radix decides
   * whether Escape closes the dialog before this field's keydown handler runs,
   * so the only place that can say "there is a query, clear it instead" is the
   * dialog's Escape handler.
   */
  readonly query: string;
  readonly onQueryChange: (value: string) => void;
  readonly onSelect: (tab: SettingsTabId) => void;
}

/**
 * The settings search field and its result list.
 *
 * Accessibility: the input is a `combobox` and the list is a `listbox` whose
 * active row is named by `aria-activedescendant`. That is the WAI-ARIA combo
 * pattern precisely because it keeps DOM focus on the field while the user
 * arrows through the options — any other choice drops keyboard focus into the
 * list on the first ArrowDown and typing to refine the query stops working,
 * which is the whole point of the field.
 *
 * The active row is therefore not DOM-focused, so a `:focus-visible` ring can
 * never appear on it; the row carries an accent outline driven by its state
 * instead, and the `focusRing` conventions are kept for any real focus.
 */
export function SettingsSearch({ labels, query, onQueryChange, onSelect }: SettingsSearchProps) {
  const { t } = useTranslation(SHELL_NS);
  const [active, setActive] = useState(0);
  const listId = useId();
  const optionId = (index: number): string => `${listId}-option-${index}`;

  const results = useMemo(
    () =>
      searchSettings(
        query,
        (key) => t(key),
        (tab) => labels[tab],
      ),
    [query, t, labels],
  );

  const open = query.trim() !== '' && results.length > 0;
  // Clamped, not stored: the list shrinks as the query narrows, and a stale
  // index would point the active descendant at a row that no longer exists.
  const activeIndex = results.length === 0 ? -1 : Math.min(active, results.length - 1);

  function select(index: number): void {
    const entry = results[index];
    if (entry === undefined) return;
    onQueryChange('');
    setActive(0);
    onSelect(entry.tab);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>): void {
    if (event.key === 'Escape') {
      // Only the non-empty case belongs to us. Leaving an empty field's Escape
      // alone is what lets the dialog close; swallowing it unconditionally
      // would trap the user in a box that clears nothing.
      if (query !== '') {
        event.preventDefault();
        event.stopPropagation();
        onQueryChange('');
        setActive(0);
      }
      return;
    }
    if (results.length === 0) return;
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActive((current) => Math.min(current + 1, results.length - 1));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActive((current) => Math.max(current - 1, 0));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      select(activeIndex);
    }
  }

  return (
    <div className="relative">
      <Input
        type="text"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={open}
        {...(open && {
          'aria-controls': listId,
          'aria-activedescendant': optionId(activeIndex),
        })}
        ariaLabel={t('settings.search.label')}
        placeholder={t('settings.search.placeholder')}
        leadingIcon={<Search aria-hidden="true" />}
        value={query}
        onChange={(event) => {
          onQueryChange(event.target.value);
          setActive(0);
        }}
        onKeyDown={handleKeyDown}
      />

      {open && (
        <ul
          id={listId}
          role="listbox"
          aria-label={t('settings.search.results')}
          className="absolute inset-x-0 top-full z-20 mt-1 max-h-64 overflow-y-auto rounded-[var(--radius-control)] border border-[var(--color-border-default)] bg-[var(--color-bg-raised)] py-1 shadow-[var(--shadow-overlay)]"
        >
          {results.map((entry, index) => (
            <li
              key={`${entry.tab}:${entry.labelKey}`}
              id={optionId(index)}
              role="option"
              aria-selected={index === activeIndex}
              data-active={index === activeIndex}
              // mousedown is prevented so clicking a row does not blur the
              // field before the click fires — the combobox keeps its focus.
              onMouseDown={(event) => {
                event.preventDefault();
              }}
              onMouseMove={() => {
                setActive(index);
              }}
              onClick={() => {
                select(index);
              }}
              className={cn(
                'flex cursor-default items-center gap-2 px-2 py-1.5 text-sm',
                'data-[active=true]:bg-[var(--color-accent-subtle)] data-[active=true]:text-[var(--color-accent-text)]',
                'data-[active=true]:outline-2 data-[active=true]:-outline-offset-2 data-[active=true]:outline-[var(--color-accent)]',
                focusRing,
              )}
            >
              <span className="min-w-0 flex-1 truncate">{t(entry.labelKey)}</span>
              {/* Text, never an icon alone: a badge with no words is a hole a
                  screen reader falls into. This is the tab the row lives on. */}
              <Badge tone="neutral">{labels[entry.tab]}</Badge>
            </li>
          ))}
        </ul>
      )}

      {query.trim() !== '' && results.length === 0 && (
        // A polite status rather than an empty listbox: an option-less listbox
        // announces "list, 0 items" and nothing else, which tells the user
        // their query matched but not whether it is worth changing.
        <p role="status" className="mt-1 px-1 text-2xs text-[var(--color-fg-muted)]">
          {t('settings.search.noResults')}
        </p>
      )}
    </div>
  );
}
