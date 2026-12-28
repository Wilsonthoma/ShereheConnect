'use client';

import { useState, type FormEvent } from 'react';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import { InfoPageLayout } from '@/components/layout/InfoPageLayout';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';

export default function ContactPage() {
  const { t } = useLanguage();
  const [submitted, setSubmitted] = useState(false);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [message, setMessage] = useState('');

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    setSubmitted(true);
  };

  return (
    <InfoPageLayout
      badge={t('nav.company') || 'Company'}
      title={t('nav.contactUs') || 'Contact Us'}
      subtitle={
        t('contact.subtitle') ||
        'Have a question about bookings, payments, or hosting an event? Send us a message.'
      }
    >
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-5 lg:gap-6">
        <div className="xl:col-span-2 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-5 lg:p-8">
          {submitted ? (
            <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/30 p-5 lg:p-6">
              <h2 className="text-base lg:text-lg font-bold text-emerald-600 dark:text-emerald-400">
                {t('contact.sentTitle') || 'Message received'}
              </h2>
              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 mt-1">
                {t('contact.sentBody') ||
                  'Thanks for reaching out to Sherehe Connect. Our team will get back to you soon.'}
              </p>
              <div className="mt-4">
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    setSubmitted(false);
                    setName('');
                    setEmail('');
                    setMessage('');
                  }}
                >
                  {t('contact.sendAnother') || 'Send another message'}
                </Button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <Input
                  label={t('contact.nameLabel') || 'Full Name'}
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />

                <Input
                  label={t('contact.emailLabel') || 'Email Address'}
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </div>

              <div className="flex flex-col gap-1.5 w-full">
                <label
                  htmlFor="contact-message"
                  className="text-xs font-semibold text-slate-600 dark:text-slate-300 transition-colors"
                >
                  {t('contact.messageLabel') || 'Message'}
                </label>
                <textarea
                  id="contact-message"
                  rows={5}
                  required
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  className="w-full rounded-lg border-[1.5px] border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2.5 text-sm font-medium text-slate-900 dark:text-white focus:outline-none focus:border-gold focus:shadow-[0_0_0_3px_rgba(245,158,11,0.1)] transition-all"
                />
              </div>

              <div className="pt-1">
                <Button type="submit" variant="primary" size="md" className="w-full sm:w-auto">
                  {t('contact.submit') || 'Send Message'}
                </Button>
              </div>
            </form>
          )}
        </div>

        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-5 lg:p-6 grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-1 gap-4 h-fit">
          <h2 className="text-base lg:text-lg font-bold text-slate-900 dark:text-white lg:col-span-2 xl:col-span-1">
            {t('contact.directTitle') || 'Direct Channels'}
          </h2>
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-gold">
              {t('contact.locationLabel') || 'Location'}
            </p>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 mt-1">
              Nairobi, Kenya
            </p>
          </div>
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-gold">
              {t('contact.supportLabel') || 'Support Email'}
            </p>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 mt-1 break-all">
              support@shereheconnect.example
            </p>
          </div>
        </div>
      </div>
    </InfoPageLayout>
  );
}