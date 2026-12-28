'use client';

import { useState, type FormEvent } from 'react';
import { Button } from '@/components/ui';
import { useLanguage } from '@/lib/i18n/LanguageContext';

export default function ContactPage() {
  const { t } = useLanguage();

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [message, setMessage] = useState('');
  const [submitted, setSubmitted] = useState(false);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !email.trim() || !message.trim()) return;
    setSubmitted(true);
  };

  const resetForm = () => {
    setName('');
    setEmail('');
    setMessage('');
    setSubmitted(false);
  };

  return (
    <main className="min-h-screen bg-slate-50 dark:bg-[#2B2B2B] transition-colors">
      <section className="relative overflow-hidden bg-gradient-to-b from-[#E0F2FE]/60 via-slate-50 to-slate-50 dark:from-[#1E293B]/75 dark:via-[#2B2B2B] dark:to-[#2B2B2B] py-12 md:py-16">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-gradient-to-r from-[#29ABE2]/10 via-transparent to-[#1A8CC4]/10"
        />

        <div className="container-fluid max-w-4xl relative text-center space-y-4">
          <p className="text-xs font-bold uppercase tracking-widest text-[#1A8CC4] dark:text-[#29ABE2]">
          </p>
          <h1 className="text-4xl sm:text-5xl text-slate-900 dark:text-white leading-tight">
            {t('nav.contactUs')}
          </h1>
          <p className="text-base sm:text-lg text-slate-600 dark:text-slate-300 max-w-2xl mx-auto leading-relaxed">
            {t('contact.subtitle')}
          </p>
        </div>
      </section>

      <section className="py-10 md:py-14">
        <div className="container-fluid max-w-5xl grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 rounded-2xl bg-white dark:bg-[#3A3A3A] border border-slate-200/80 dark:border-slate-700 p-6 md:p-8 transition-colors">
            {submitted ? (
              <div className="space-y-4 py-4">
                <h2 className="text-xl font-bold text-slate-900 dark:text-white">
                  {t('contact.sentTitle')}
                </h2>
                <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                  {t('contact.sentBody')}
                </p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={resetForm}
                  className="rounded-full px-5"
                >
                  {t('contact.sendAnother')}
                </Button>
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="space-y-5">
                <div>
                  <label
                    htmlFor="contact-name"
                    className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5"
                  >
                    {t('contact.nameLabel')}
                  </label>
                  <input
                    id="contact-name"
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-600 bg-slate-50 dark:bg-[#2B2B2B] px-4 py-2.5 text-sm text-slate-900 dark:text-white outline-none focus:border-[#29ABE2] transition-colors"
                  />
                </div>

                <div>
                  <label
                    htmlFor="contact-email"
                    className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5"
                  >
                    {t('contact.emailLabel')}
                  </label>
                  <input
                    id="contact-email"
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-600 bg-slate-50 dark:bg-[#2B2B2B] px-4 py-2.5 text-sm text-slate-900 dark:text-white outline-none focus:border-[#29ABE2] transition-colors"
                  />
                </div>

                <div>
                  <label
                    htmlFor="contact-message"
                    className="block text-xs font-semibold text-slate-700 dark:text-slate-200 mb-1.5"
                  >
                    {t('contact.messageLabel')}
                  </label>
                  <textarea
                    id="contact-message"
                    rows={5}
                    required
                    value={message}
                    onChange={(e) => setMessage(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-600 bg-slate-50 dark:bg-[#2B2B2B] px-4 py-2.5 text-sm text-slate-900 dark:text-white outline-none focus:border-[#29ABE2] transition-colors resize-y"
                  />
                </div>

                <Button
                  type="submit"
                  variant="primary"
                  size="md"
                  className="bg-coddy-blue hover:bg-coddy-blue-hover text-white border-none rounded-full px-6"
                >
                  {t('contact.submit')}
                </Button>
              </form>
            )}
          </div>

          <aside className="rounded-2xl bg-white dark:bg-[#3A3A3A] border border-slate-200/80 dark:border-slate-700 p-6 h-fit space-y-4 transition-colors">
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              {t('contact.directTitle')}
            </h2>

            <div className="space-y-3 text-xs">
              <div>
                <p className="text-slate-500 dark:text-slate-400">
                  {t('contact.supportLabel')}
                </p>
                <a
                  href="mailto:hello@shereheconnect.co.ke"
                  className="font-semibold text-sm text-[#1A8CC4] dark:text-[#29ABE2] hover:underline"
                >
                  hello@shereheconnect.co.ke
                </a>
              </div>

              <div>
                <p className="text-slate-500 dark:text-slate-400">
                  {t('contact.locationLabel')}
                </p>
                <p className="font-semibold text-sm text-slate-900 dark:text-white">
                  {t('footer.location')}
                </p>
              </div>
            </div>
          </aside>
        </div>
      </section>
    </main>
  );
}

