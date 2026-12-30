'use client';

import { useState, type FormEvent } from 'react';
import { useLanguage } from '@/lib/i18n/LanguageContext';
import { Button } from '@/components/ui/Button';
import { Card, CardBody } from '@/components/ui/Card';
import { Input } from '@/components/ui/Input';

export default function ContactPage() {
  const { t } = useLanguage();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [message, setMessage] = useState('');
  const [submitted, setSubmitted] = useState(false);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    setSubmitted(true);
  };

  const handleReset = () => {
    setName('');
    setEmail('');
    setMessage('');
    setSubmitted(false);
  };

  return (
    <section className="min-h-[calc(100dvh-4rem)] md:min-h-[calc(100dvh-70px)] bg-slate-50 dark:bg-[#2B2B2B] text-slate-900 dark:text-white transition-colors duration-300 py-12 md:py-16">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="max-w-3xl mb-10">
          <h1 className="heading-display text-3xl sm:text-4xl lg:text-5xl text-brand-gradient leading-[1.12] tracking-tight mb-3">
            {t('nav.contactUs')}
          </h1>
          <p className="text-base md:text-lg text-slate-600 dark:text-slate-300">
            {t('contact.subtitle')}
          </p>
        </div>

        <Card
          padding="lg"
          className="max-w-2xl bg-white dark:bg-[#3A3A3A] border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-white"
        >
          <CardBody>
            {submitted ? (
              <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-5 text-emerald-700 dark:text-emerald-300 space-y-4">
                <div>
                  <p className="font-semibold">{t('contact.sentTitle')}</p>
                  <p className="text-sm mt-1">{t('contact.sentBody')}</p>
                </div>
                <Button type="button" variant="secondary" size="sm" onClick={handleReset}>
                  {t('contact.sendAnother')}
                </Button>
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="space-y-5">
                <Input
                  type="text"
                  required
                  label={t('contact.nameLabel')}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                />

                <Input
                  type="email"
                  required
                  label={t('contact.emailLabel')}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />

                <div className="flex flex-col gap-1.5 w-full">
                  <label
                    htmlFor="contact-message"
                    className="text-xs font-semibold text-slate-600 dark:text-slate-300 transition-colors"
                  >
                    {t('contact.messageLabel')}
                  </label>
                  <textarea
                    id="contact-message"
                    rows={5}
                    required
                    value={message}
                    onChange={(e) => setMessage(e.target.value)}
                    className="w-full rounded-lg border-[1.5px] border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2.5 text-sm font-medium text-slate-900 dark:text-white placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-gold focus:outline-none focus:shadow-[0_0_0_3px_rgba(245,158,11,0.1)] transition-all duration-200"
                  />
                </div>

                <Button type="submit" variant="primary" size="lg">
                  {t('contact.submit')}
                </Button>
              </form>
            )}
          </CardBody>
        </Card>
      </div>
    </section>
  );
}