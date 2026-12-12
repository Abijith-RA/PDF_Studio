import { Monitor, Moon, Sun } from 'lucide-react';
import type { ResolvedTheme, ThemeMode } from '../hooks/useTheme';

interface ThemeToggleProps {
  themeMode: ThemeMode;
  resolvedTheme: ResolvedTheme;
  onCycleTheme: () => void;
}

export function ThemeToggle({
  themeMode,
  resolvedTheme,
  onCycleTheme,
}: ThemeToggleProps) {
  const label =
    themeMode === 'system' ? 'Auto' : themeMode === 'light' ? 'Light' : 'Dark';

  const nextModeLabel =
    themeMode === 'light' ? 'Dark' : themeMode === 'dark' ? 'Auto' : 'Light';

  const resolvedSuffix =
    themeMode === 'system'
      ? ` (${resolvedTheme === 'dark' ? 'Dark' : 'Light'})`
      : '';

  const Icon =
    themeMode === 'system' ? Monitor : themeMode === 'light' ? Sun : Moon;

  return (
    <button
      type="button"
      onClick={onCycleTheme}
      aria-label={`Theme: ${label}${resolvedSuffix}. Switch to ${nextModeLabel} mode`}
      title={`Theme: ${label}${resolvedSuffix} — Click to switch to ${nextModeLabel}`}
      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-100 hover:text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500/40 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 dark:hover:text-white"
    >
      <Icon
        className={[
          'h-3.5 w-3.5',
          themeMode === 'light'
            ? 'text-amber-500'
            : themeMode === 'dark'
              ? 'text-blue-400'
              : 'text-slate-500 dark:text-slate-400',
        ].join(' ')}
      />
      <span>{label}</span>
    </button>
  );
}
