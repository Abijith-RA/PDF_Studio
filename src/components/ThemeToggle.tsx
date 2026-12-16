import { Moon, Sun } from 'lucide-react';
import type { ResolvedTheme } from '../hooks/useTheme';

interface ThemeToggleProps {
  resolvedTheme: ResolvedTheme;
  onCycleTheme: () => void;
}

export function ThemeToggle({ resolvedTheme, onCycleTheme }: ThemeToggleProps) {
  const isDark = resolvedTheme === 'dark';
  const nextLabel = isDark ? 'Switch to light mode' : 'Switch to dark mode';

  return (
    <button
      type="button"
      onClick={onCycleTheme}
      aria-label={nextLabel}
      title={nextLabel}
      className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-200/80 bg-white text-slate-600 transition hover:bg-slate-100 hover:text-slate-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/40 dark:border-slate-700/80 dark:bg-slate-800/80 dark:text-slate-300 dark:hover:bg-slate-700 dark:hover:text-white"
    >
      {isDark ? (
        <Sun className="h-4 w-4 text-amber-400 transition-transform duration-150" />
      ) : (
        <Moon className="h-4 w-4 text-slate-600 transition-transform duration-150" />
      )}
    </button>
  );
}
