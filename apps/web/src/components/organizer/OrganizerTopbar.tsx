'use client';

import { Menu, Search } from 'lucide-react';
import { ThemeToggle } from '@/components/ui/ThemeToggle';
import { NotificationBell } from '@/components/shared/NotificationBell';

interface OrganizerTopbarProps {
  onOpenSidebar?: () => void;
}

export function OrganizerTopbar({ onOpenSidebar }: OrganizerTopbarProps) {
  return (
    <header className="sticky top-0 z-30 bg-white/95 dark:bg-slate-900/95 backdrop-blur-lg border-b border-slate-200 dark:border-slate-800">
      <div className="flex items-center justify-between h-16 px-3 sm:px-4 md:px-6 gap-2 sm:gap-3 md:gap-4">

        {/* Left — mobile hamburger only. No page title. */}
        <div className="flex items-center min-w-0 shrink-0">
          <button
            onClick={onOpenSidebar}
            className="lg:hidden w-10 h-10 rounded-full flex items-center justify-center text-slate-500 hover:text-gold hover:bg-black/5 dark:hover:bg-white/5 transition-all"
            aria-label="Open menu"
          >
            <Menu className="w-5 h-5" />
          </button>
        </div>

        {/* Right — search (desktop), notifications, theme */}
        <div className="flex items-center justify-end gap-1 sm:gap-2 min-w-0">

          {/* Search — desktop only, shrinks gracefully */}
          <div className="hidden md:flex items-center gap-2 bg-slate-100 dark:bg-slate-800 border border-transparent focus-within:border-gold/50 rounded-full px-3 py-1.5 w-40 lg:w-56 xl:w-72 transition-all">
            <Search className="w-4 h-4 text-slate-400 shrink-0" />
            <input
              type="text"
              placeholder="Search..."
              className="flex-1 bg-transparent outline-none text-sm text-slate-700 dark:text-slate-200 placeholder:text-slate-400 min-w-0"
            />
          </div>

          <NotificationBell />
          <ThemeToggle />
        </div>
      </div>
    </header>
  );
}