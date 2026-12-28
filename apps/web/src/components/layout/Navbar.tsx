'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useState, useEffect, useRef, useCallback } from 'react';

import {
  getUser,
  getInitials,
  isLoggedIn,
  clearAuth,
  getHomeRoute,
} from '@/lib/auth';
import { ThemeToggle } from '@/components/ui/ThemeToggle';
import { NotificationBell } from '@/components/shared/NotificationBell';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import type { Language } from '@/lib/i18n/translations';

const LANGUAGES: { code: Language; label: string; shortLabel: string }[] = [
  { code: 'en', label: 'English', shortLabel: 'EN' },
  { code: 'sw', label: 'Kiswahili', shortLabel: 'SW' },
];

const HOVER_CLOSE_DELAY_MS = 120;

type OpenPanel = 'menu' | 'language' | 'notifications' | 'account' | null;
type MobileSection = 'language' | 'account' | 'company' | 'help' | 'organizers' | null;

export function Navbar() {
  const pathname = usePathname();
  const router = useRouter();
  const { language, setLanguage, t } = useLanguage();

  const [openPanel, setOpenPanel] = useState<OpenPanel>(null);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [mobileSection, setMobileSection] = useState<MobileSection>(null);
  const [loggedIn, setLoggedIn] = useState(false);
  const [user, setUser] = useState<ReturnType<typeof getUser>>(null);

  const navRef = useRef<HTMLDivElement>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const isLandingPage = pathname === '/';
  const isAttendee =
    loggedIn && user?.role !== 'ADMIN' && user?.role !== 'ORGANIZER';
  const portalHref = user ? getHomeRoute(user.role) : '/dashboard';

  /* ---------- timer helpers ---------- */
  const cancelClose = useCallback(() => {
    if (closeTimer.current) {
      clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
  }, []);

  const scheduleClose = useCallback(
    (delayMs = HOVER_CLOSE_DELAY_MS) => {
      cancelClose();
      closeTimer.current = setTimeout(() => {
        setOpenPanel(null);
        closeTimer.current = null;
      }, delayMs);
    },
    [cancelClose],
  );

  /* ---------- desktop panel control: ONE at a time ---------- */
  const closePanelImmediate = useCallback(() => {
    cancelClose();
    setOpenPanel(null);
  }, [cancelClose]);

  // Hover: always replace whatever is open (never stack)
  const hoverOpenPanel = useCallback(
    (panel: Exclude<OpenPanel, null>) => {
      cancelClose();
      setOpenPanel(panel);
    },
    [cancelClose],
  );

  // Click: toggle same, replace different
  const clickTogglePanel = useCallback(
    (panel: Exclude<OpenPanel, null>) => {
      cancelClose();
      setOpenPanel((prev) => (prev === panel ? null : panel));
    },
    [cancelClose],
  );

  /* ---------- mobile accordion: ONE at a time ---------- */
  // Same section -> close. Different section -> close current, open new.
  const toggleMobileSection = useCallback((section: MobileSection) => {
    setMobileSection((prev) => (prev === section ? null : section));
  }, []);

  const closeMobile = useCallback(() => {
    setMobileOpen(false);
    setMobileSection(null);
  }, []);

  useEffect(() => {
    return () => cancelClose();
  }, [cancelClose]);

  /* ---------- auth sync ---------- */
  useEffect(() => {
    const sync = () => {
      setLoggedIn(isLoggedIn());
      setUser(getUser());
    };
    sync();
    window.addEventListener('focus', sync);
    window.addEventListener('storage', sync);
    window.addEventListener('sherehe:auth-changed', sync);
    window.addEventListener('sherehe:auth-expired', sync);
    const interval = setInterval(sync, 60_000);
    return () => {
      clearInterval(interval);
      window.removeEventListener('focus', sync);
      window.removeEventListener('storage', sync);
      window.removeEventListener('sherehe:auth-changed', sync);
      window.removeEventListener('sherehe:auth-expired', sync);
    };
  }, []);

  /* ---------- outside click & escape ---------- */
  useEffect(() => {
    const handleMouseDown = (e: MouseEvent) => {
      if (navRef.current && !navRef.current.contains(e.target as Node)) {
        closePanelImmediate();
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        closePanelImmediate();
        closeMobile();
      }
    };
    document.addEventListener('mousedown', handleMouseDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleMouseDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [closePanelImmediate, closeMobile]);

  /* ---------- body scroll lock when mobile open ---------- */
  useEffect(() => {
    if (!mobileOpen) return;
    const scrollY = window.scrollY;
    document.body.style.position = 'fixed';
    document.body.style.top = `-${scrollY}px`;
    document.body.style.left = '0';
    document.body.style.right = '0';
    document.body.style.width = '100%';
    return () => {
      document.body.style.position = '';
      document.body.style.top = '';
      document.body.style.left = '';
      document.body.style.right = '';
      document.body.style.width = '';
      window.scrollTo(0, scrollY);
    };
  }, [mobileOpen]);

  const handleLogout = () => {
    closePanelImmediate();
    closeMobile();
    clearAuth();
    router.replace('/login');
  };

  const initials = user ? getInitials(user.fullName) : 'U';
  const currentLang = LANGUAGES.find((l) => l.code === language) ?? LANGUAGES[0];

  const isActive = (href: string) =>
    pathname === href || pathname.startsWith(href + '/');

  type MegaColumn = {
    heading: string;
    items: { href: string; label: string }[];
  };

  const baseColumns: MegaColumn[] = [
    ...(isLandingPage
      ? [
          {
            heading: t('nav.forOrganizers'),
            items: [
              { href: '/organizers', label: t('nav.whySherehe') },
              { href: '/organizers#pricing', label: t('nav.pricing') },
              { href: '/organizers#features', label: t('nav.features') },
              ...(!loggedIn
                ? [{ href: '/register', label: t('nav.getStarted') }]
                : []),
            ],
          },
        ]
      : []),
    {
      heading: t('nav.company'),
      items: [
        { href: '/about', label: t('nav.aboutUs') },
        { href: '/contact', label: t('nav.contactUs') },
        { href: '/blog', label: t('nav.blog') },
        { href: '/careers', label: t('nav.careers') },
      ],
    },
    {
      heading: t('nav.help'),
      items: [
        { href: '/help', label: t('nav.helpCenter') },
        { href: '/faq', label: t('nav.faqs') },
        { href: '/privacy', label: t('nav.privacy') },
        { href: '/terms', label: t('nav.terms') },
      ],
    },
  ];

  const renderMegaPanel = () => {
    if (openPanel === 'menu') {
      return (
        <div className="container-fluid py-8">
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6 lg:gap-10">
            {baseColumns.map((col) => (
              <div key={col.heading}>
                <h4 className="text-xs font-bold uppercase tracking-wider text-gold mb-4">
                  {col.heading}
                </h4>
                <ul className="space-y-2.5">
                  {col.items.map((item) => (
                    <li key={item.href + item.label}>
                      <Link
                        href={item.href}
                        onClick={closePanelImmediate}
                        className="text-sm font-semibold text-slate-600 dark:text-slate-300 hover:text-gold transition-colors"
                      >
                        {item.label}
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </div>
      );
    }

    if (openPanel === 'language') {
      return (
        <div className="container-fluid py-6">
          <div className="max-w-md mx-auto">
            <h4 className="text-xs font-bold uppercase tracking-wider text-gold mb-4 text-center">
              {t('nav.chooseLanguage')}
            </h4>
            <div className="grid grid-cols-2 gap-3">
              {LANGUAGES.map((lang) => (
                <button
                  key={lang.code}
                  type="button"
                  onClick={() => {
                    setLanguage(lang.code);
                    closePanelImmediate();
                  }}
                  className={`flex items-center justify-center px-5 py-4 rounded-xl font-semibold transition-all ${
                    language === lang.code
                      ? 'bg-gold/10 text-gold'
                      : 'bg-slate-100 dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-800 hover:text-gold'
                  }`}
                >
                  {lang.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      );
    }

    if (openPanel === 'account') {
      if (!loggedIn) {
        return (
          <div className="container-fluid py-6">
            <div className="max-w-md mx-auto text-center">
              <h4 className="text-lg font-bold text-slate-800 dark:text-white mb-2">
                {t('nav.welcome')}
              </h4>
              <p className="text-sm text-slate-500 dark:text-slate-400 mb-5">
                {t('nav.loginPrompt')}
              </p>
              <Link
                href="/login"
                onClick={closePanelImmediate}
                className="inline-flex items-center justify-center px-8 py-3 rounded-full bg-brand-gradient text-white text-sm font-bold hover:-translate-y-0.5 hover:shadow-lg transition-all"
              >
                {t('nav.login')}
              </Link>
            </div>
          </div>
        );
      }

      return (
        <div className="container-fluid py-8">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6 lg:gap-10">
            <div>
              <h4 className="text-xs font-bold uppercase tracking-wider text-gold mb-4">
                {t('nav.myEvents')}
              </h4>
              <ul className="space-y-2.5">
                <li>
                  <Link href={portalHref} onClick={closePanelImmediate} className="text-sm font-semibold text-slate-600 dark:text-slate-300 hover:text-gold transition-colors">
                    {t('nav.dashboard')}
                  </Link>
                </li>
                <li>
                  <Link href="/bookings" onClick={closePanelImmediate} className="text-sm font-semibold text-slate-600 dark:text-slate-300 hover:text-gold transition-colors">
                    {t('nav.myBookings')}
                  </Link>
                </li>
                <li>
                  <Link href="/tickets" onClick={closePanelImmediate} className="text-sm font-semibold text-slate-600 dark:text-slate-300 hover:text-gold transition-colors">
                    {t('nav.myTickets')}
                  </Link>
                </li>
                <li>
                  <Link href="/bookings?status=past" onClick={closePanelImmediate} className="text-sm font-semibold text-slate-600 dark:text-slate-300 hover:text-gold transition-colors">
                    {t('nav.pastEvents')}
                  </Link>
                </li>
              </ul>
            </div>
            <div>
              <h4 className="text-xs font-bold uppercase tracking-wider text-gold mb-4">
                {t('nav.account')}
              </h4>
              <ul className="space-y-2.5">
                <li>
                  <Link href="/profile" onClick={closePanelImmediate} className="text-sm font-semibold text-slate-600 dark:text-slate-300 hover:text-gold transition-colors">
                    {t('nav.myProfile')}
                  </Link>
                </li>
                <li>
                  <Link href="/settings" onClick={closePanelImmediate} className="text-sm font-semibold text-slate-600 dark:text-slate-300 hover:text-gold transition-colors">
                    {t('nav.settings')}
                  </Link>
                </li>
              </ul>
            </div>
          </div>
          <div className="mt-8 pt-6 border-t border-slate-200 dark:border-slate-800">
            <button type="button" onClick={handleLogout} className="text-sm font-semibold text-red-500 hover:text-red-600 transition-colors">
              {t('nav.logout')}
            </button>
          </div>
        </div>
      );
    }

    return null;
  };

  const NAV_HEIGHT = 'h-16 md:h-[70px]';
  const showBackdrop = Boolean(openPanel) || mobileOpen;

  return (
    <header
      onMouseEnter={cancelClose}
      onMouseLeave={() => scheduleClose()}
      className={`
        fixed top-0 left-0 right-0 z-50
        bg-white dark:bg-slate-950
        transition-colors
        ${showBackdrop ? 'shadow-2xl' : 'shadow-sm dark:shadow-lg'}
      `}
    >
      <div ref={navRef} className="relative bg-white dark:bg-slate-950">
        <div className="container-fluid">
          <div className={`relative flex items-center justify-between ${NAV_HEIGHT} gap-2 lg:gap-3`}>
            {/* LEFT */}
            <div className="flex items-center gap-1.5 md:gap-2 lg:gap-3 min-w-0 shrink-0">
              <Link href={isAttendee ? portalHref : '/'} aria-label="Sherehe Connect Home" onClick={closePanelImmediate} className="flex items-center shrink-0 group">
                <div className="relative w-10 h-10 rounded-xl bg-brand-gradient flex items-center justify-center shadow-md group-hover:scale-105 group-hover:shadow-lg transition-all shrink-0">
                  <span className="text-white text-sm font-extrabold tracking-tighter leading-none select-none" style={{ fontFamily: 'var(--font-display)' }}>
                    SC
                  </span>
                </div>
              </Link>

              <button
                type="button"
                onMouseEnter={() => hoverOpenPanel('menu')}
                onClick={() => clickTogglePanel('menu')}
                aria-expanded={openPanel === 'menu'}
                className={`hidden md:flex items-center gap-1.5 px-2.5 lg:px-3 py-2 rounded-lg text-sm font-semibold transition-all shrink-0 ${
                  openPanel === 'menu'
                    ? 'text-gold bg-slate-100 dark:bg-slate-800'
                    : 'text-slate-700 dark:text-slate-200 hover:text-gold hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <span>{t('nav.menu')}</span>
                <span className={`text-xs transition-transform duration-200 ${openPanel === 'menu' ? 'rotate-180' : ''}`}>▾</span>
              </button>

              <button
                type="button"
                onMouseEnter={() => hoverOpenPanel('language')}
                onClick={() => clickTogglePanel('language')}
                aria-expanded={openPanel === 'language'}
                className={`hidden md:flex items-center gap-1.5 px-2.5 lg:px-3 py-2 rounded-lg text-sm font-semibold transition-all shrink-0 ${
                  openPanel === 'language'
                    ? 'text-gold bg-slate-100 dark:bg-slate-800'
                    : 'text-slate-700 dark:text-slate-200 hover:text-gold hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <span className="lg:hidden">{currentLang.shortLabel}</span>
                <span className="hidden lg:inline">{currentLang.label}</span>
                <span className={`text-xs transition-transform duration-200 ${openPanel === 'language' ? 'rotate-180' : ''}`}>▾</span>
              </button>
            </div>

            {/* CENTER — Events only */}
            <nav aria-label="Primary navigation" className="hidden md:flex items-center gap-1 lg:gap-2">
              <Link
                href="/events"
                onClick={closePanelImmediate}
                className={`inline-flex items-center px-3 py-2 rounded-lg text-sm font-semibold transition-all whitespace-nowrap ${
                  isActive('/events')
                    ? 'text-gold bg-slate-100 dark:bg-slate-800'
                    : 'text-slate-700 dark:text-slate-200 hover:text-gold hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                {t('nav.events')}
              </Link>
            </nav>

            {/* RIGHT */}
            <div className="flex items-center justify-end gap-1.5 md:gap-2 min-w-0 shrink-0">
              <ThemeToggle />

              {!isLandingPage && loggedIn && (
                <div className="hidden md:block">
                  <NotificationBell />
                </div>
              )}

              {!loggedIn ? (
                <Link
                  href="/login"
                  onClick={closePanelImmediate}
                  className="hidden md:inline-flex items-center justify-center px-4 lg:px-5 py-2 rounded-full bg-brand-gradient text-white text-sm font-semibold hover:-translate-y-0.5 hover:shadow-lg transition-all shrink-0"
                >
                  {t('nav.login')}
                </Link>
              ) : (
                <button
                  type="button"
                  onMouseEnter={() => hoverOpenPanel('account')}
                  onClick={() => clickTogglePanel('account')}
                  aria-expanded={openPanel === 'account'}
                  className={`hidden md:flex items-center gap-2 px-2 lg:px-3 py-2 rounded-full border transition-all shrink-0 ${
                    openPanel === 'account'
                      ? 'border-gold bg-slate-100 dark:bg-slate-800 text-gold'
                      : 'border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-gold/50 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  <span className="w-7 h-7 rounded-full bg-brand-gradient flex items-center justify-center text-white text-xs font-bold shrink-0">
                    {initials}
                  </span>
                  <span className="hidden xl:inline text-sm font-semibold">
                    {user?.fullName?.split(' ')[0] || t('nav.account')}
                  </span>
                  <span className={`text-xs transition-transform duration-200 ${openPanel === 'account' ? 'rotate-180' : ''}`}>▾</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  setMobileOpen((prev) => {
                    const next = !prev;
                    if (!next) setMobileSection(null);
                    return next;
                  });
                }}
                aria-label={mobileOpen ? 'Close menu' : 'Open menu'}
                className="md:hidden w-10 h-10 rounded-full flex items-center justify-center text-slate-700 dark:text-slate-200 hover:text-gold hover:bg-slate-100 dark:hover:bg-slate-800 transition-all shrink-0"
              >
                <span className="text-xl font-bold leading-none">{mobileOpen ? '×' : '☰'}</span>
              </button>
            </div>
          </div>
        </div>

        {/* DESKTOP MEGA PANEL */}
        {openPanel && (
          <div onMouseEnter={cancelClose} className="hidden md:block absolute top-full left-0 right-0 bg-white dark:bg-slate-950 z-40 animate-fade-in-up">
            {renderMegaPanel()}
          </div>
        )}

        {/* MOBILE PANEL */}
        {mobileOpen && (
          <div className="md:hidden absolute top-full left-0 right-0 bg-white dark:bg-slate-950 shadow-2xl max-h-[calc(100vh-64px)] overflow-y-auto z-40">
            <div className="container-fluid py-2">
              <Link
                href="/events"
                onClick={closeMobile}
                className={`flex items-center justify-between py-4 border-b border-slate-200 dark:border-slate-800 text-sm font-bold uppercase tracking-wider transition-colors ${
                  isActive('/events') ? 'text-gold' : 'text-slate-800 dark:text-slate-100 hover:text-gold'
                }`}
              >
                <span>{t('nav.events')}</span>
              </Link>

              {loggedIn && (
                <>
                  <MobileLink href={portalHref} label={t('nav.dashboard')} isActive={isActive(portalHref)} onClick={closeMobile} />
                  <MobileLink href="/bookings" label={t('nav.myBookings')} isActive={isActive('/bookings')} onClick={closeMobile} />
                  <MobileLink href="/tickets" label={t('nav.myTickets')} isActive={isActive('/tickets')} onClick={closeMobile} />
                  <MobileLink href="/bookings?status=past" label={t('nav.pastEvents')} isActive={false} onClick={closeMobile} />
                </>
              )}

              {loggedIn && (
                <MobileAccordion
                  label={t('nav.account')}
                  open={mobileSection === 'account'}
                  onToggle={() => toggleMobileSection('account')}
                >
                  <MobileLink href="/profile" label={t('nav.myProfile')} isActive={isActive('/profile')} onClick={closeMobile} />
                  <MobileLink href="/settings" label={t('nav.settings')} isActive={isActive('/settings')} onClick={closeMobile} />
                </MobileAccordion>
              )}

              <MobileAccordion
                label={t('nav.company')}
                open={mobileSection === 'company'}
                onToggle={() => toggleMobileSection('company')}
              >
                <MobileLink href="/about" label={t('nav.aboutUs')} isActive={isActive('/about')} onClick={closeMobile} />
                <MobileLink href="/contact" label={t('nav.contactUs')} isActive={isActive('/contact')} onClick={closeMobile} />
                <MobileLink href="/blog" label={t('nav.blog')} isActive={isActive('/blog')} onClick={closeMobile} />
                <MobileLink href="/careers" label={t('nav.careers')} isActive={isActive('/careers')} onClick={closeMobile} />
              </MobileAccordion>

              <MobileAccordion
                label={t('nav.help')}
                open={mobileSection === 'help'}
                onToggle={() => toggleMobileSection('help')}
              >
                <MobileLink href="/help" label={t('nav.helpCenter')} isActive={isActive('/help')} onClick={closeMobile} />
                <MobileLink href="/faq" label={t('nav.faqs')} isActive={isActive('/faq')} onClick={closeMobile} />
                <MobileLink href="/privacy" label={t('nav.privacy')} isActive={isActive('/privacy')} onClick={closeMobile} />
                <MobileLink href="/terms" label={t('nav.terms')} isActive={isActive('/terms')} onClick={closeMobile} />
              </MobileAccordion>

              {isLandingPage && !loggedIn && (
                <MobileAccordion
                  label={t('nav.forOrganizers')}
                  open={mobileSection === 'organizers'}
                  onToggle={() => toggleMobileSection('organizers')}
                >
                  <MobileLink href="/organizers" label={t('nav.whySherehe')} isActive={isActive('/organizers')} onClick={closeMobile} />
                  <MobileLink href="/organizers#pricing" label={t('nav.pricing')} isActive={false} onClick={closeMobile} />
                  <MobileLink href="/organizers#features" label={t('nav.features')} isActive={false} onClick={closeMobile} />
                  <MobileLink href="/register" label={t('nav.getStarted')} isActive={isActive('/register')} onClick={closeMobile} />
                </MobileAccordion>
              )}

              <MobileAccordion
                label={`${t('nav.language')} · ${currentLang.label}`}
                open={mobileSection === 'language'}
                onToggle={() => toggleMobileSection('language')}
              >
                {LANGUAGES.map((lang) => (
                  <button
                    key={lang.code}
                    type="button"
                    onClick={() => {
                      setLanguage(lang.code);
                      setMobileSection(null);
                    }}
                    className={`flex items-center justify-between w-full px-3 py-3 rounded-lg text-sm font-semibold transition-colors ${
                      language === lang.code
                        ? 'text-gold bg-gold/5'
                        : 'text-slate-600 dark:text-slate-300 hover:text-gold hover:bg-slate-100 dark:hover:bg-slate-900'
                    }`}
                  >
                    <span>{lang.label}</span>
                    {language === lang.code && <span className="text-gold">✓</span>}
                  </button>
                ))}
              </MobileAccordion>

              {loggedIn && (
                <div className="py-4">
                  <button
                    type="button"
                    onClick={handleLogout}
                    className="w-full text-center px-4 py-3 rounded-full border border-red-200 dark:border-red-900 text-sm font-semibold text-red-500 hover:bg-red-50 dark:hover:bg-red-950/40 transition-all"
                  >
                    {t('nav.logout')}
                  </button>
                </div>
              )}

              {!loggedIn && (
                <div className="py-4">
                  <Link
                    href="/login"
                    onClick={closeMobile}
                    className="flex items-center justify-center w-full px-4 py-3 rounded-full bg-brand-gradient text-white text-sm font-semibold hover:-translate-y-0.5 hover:shadow-lg transition-all"
                  >
                    {t('nav.login')}
                  </Link>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* BLURRED BACKDROP — all screens */}
      {showBackdrop && (
        <div
          aria-hidden="true"
          onClick={() => {
            closePanelImmediate();
            closeMobile();
          }}
          className="fixed inset-x-0 top-[64px] md:top-[70px] bottom-0 bg-slate-900/75 dark:bg-slate-950/85 backdrop-blur-[2px] -z-10 transition-opacity duration-200"
        />
      )}
    </header>
  );
}

function MobileAccordion({
  label,
  open,
  onToggle,
  children,
}: {
  label: string;
  open: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}) {
  return (
    <div className="border-b border-slate-200 dark:border-slate-800">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="w-full flex items-center justify-between py-4 text-sm font-bold uppercase tracking-wider text-slate-800 dark:text-slate-100 hover:text-gold transition-colors"
      >
        <span>{label}</span>
        <span className={`text-xs transition-transform duration-200 ${open ? 'rotate-180 text-gold' : 'text-slate-400'}`}>▾</span>
      </button>
      {open && <div className="pb-3 space-y-0.5">{children}</div>}
    </div>
  );
}

function MobileLink({
  href,
  label,
  isActive,
  onClick,
}: {
  href: string;
  label: string;
  isActive: boolean;
  onClick: () => void;
}) {
  return (
    <Link
      href={href}
      onClick={onClick}
      className={`flex items-center px-3 py-3 rounded-lg text-sm font-semibold transition-all ${
        isActive
          ? 'text-gold bg-gold/5'
          : 'text-slate-600 dark:text-slate-300 hover:text-gold hover:bg-slate-100 dark:hover:bg-slate-900'
      }`}
    >
      {label}
    </Link>
  );
}