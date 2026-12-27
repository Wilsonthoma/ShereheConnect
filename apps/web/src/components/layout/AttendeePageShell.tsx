'use client';

import type { ReactNode } from 'react';
import { Navbar, Footer } from '@/components/layout';
import { VerificationBanner } from '@/components/auth';

interface AttendeePageShellProps {
  children: ReactNode;
  includeChrome?: boolean;
  maxWidthClass?: string;
}

export function AttendeePageShell({
  children,
  includeChrome = true,
  maxWidthClass = 'max-w-7xl',
}: AttendeePageShellProps) {
  return (
    <div className="min-h-screen flex flex-col bg-light dark:bg-slate-950 text-slate-900 dark:text-slate-100 transition-colors">
      {includeChrome && <Navbar />}
      <main
        className={`flex-1 w-full overflow-x-clip ${
          includeChrome ? 'pt-16 md:pt-[70px]' : ''
        }`}
      >
        {includeChrome && <VerificationBanner />}
        <div className={`${maxWidthClass} mx-auto px-4 sm:px-6 lg:px-8 py-8`}>
          {children}
        </div>
      </main>
      {includeChrome && <Footer />}
    </div>
  );
}

export default AttendeePageShell;