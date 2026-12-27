import { Bell, BellRing, Calendar, Check, ExternalLink } from 'lucide-react';
import { formatCountdownLabel } from '../lib/analytics';
import type { UILanguage, UpcomingReminder } from '../lib/types';

interface UpcomingRemindersRailProps {
  reminders: UpcomingReminder[];
  subscribedIds: Set<string>;
  language: UILanguage;
  onToggleReminder: (reminder: UpcomingReminder) => void;
}

export function UpcomingRemindersRail({
  reminders,
  subscribedIds,
  language,
  onToggleReminder,
}: UpcomingRemindersRailProps) {
  const homeReminders = reminders.filter((r) => r.showOnHome);
  if (homeReminders.length === 0) return null;

  const isHi = language === 'HI';

  return (
    <section
      aria-label="Upcoming releases"
      className="mx-auto max-w-7xl px-3 pt-7 sm:px-6 sm:pt-11 lg:px-8"
    >
      <div className="flex items-end justify-between gap-4">
        <div>
          <p className="tcd-display-label inline-flex items-center gap-1.5 text-xs text-[#C81D1A]">
            <BellRing className="h-3.5 w-3.5" />
            <span>{isHi ? 'जल्द आ रहा है' : 'DROPPING SOON'}</span>
          </p>
          <h2 className="tcd-display-grunge mt-0.5 text-2xl text-white sm:text-4xl">
            {isHi ? 'आगामी मूवी रिमाइंडर' : 'Upcoming Movie Reminders'}
          </h2>
        </div>
      </div>

      <div className="no-scrollbar -mx-3 mt-4 flex snap-x snap-mandatory gap-3.5 overflow-x-auto px-3 pb-2 sm:mx-0 sm:mt-5 sm:gap-5 sm:px-0">
        {homeReminders.map((rem) => {
          const countdown = formatCountdownLabel(rem.releaseDate);
          const isSet = subscribedIds.has(rem.id);

          return (
            <article
              key={rem.id}
              className="group flex w-[82vw] max-w-[340px] shrink-0 snap-start overflow-hidden rounded-xl border border-[#291212] bg-[#080303] transition-colors hover:border-[#C81D1A]/80 sm:w-[320px]"
            >
              <div className="relative h-auto w-24 shrink-0 overflow-hidden bg-[#140606] sm:w-28">
                <img
                  src={rem.posterUrl}
                  alt={`${rem.title} upcoming movie poster`}
                  loading="lazy"
                  referrerPolicy="no-referrer"
                  className="h-full w-full object-cover object-center transition-transform duration-300 group-hover:scale-105"
                />
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 bg-gradient-to-r from-transparent to-[#080303]/70"
                />
              </div>

              <div className="flex min-w-0 flex-1 flex-col justify-between p-3.5">
                <div>
                  <span className="tcd-display-label inline-flex items-center gap-1 rounded bg-[#6B0B0A]/65 px-2 py-0.5 text-[11px] text-white">
                    <Calendar className="h-3 w-3 text-[#C81D1A]" />
                    <span>{rem.countdownBadge || countdown.label}</span>
                  </span>
                  <h3 className="mt-1.5 truncate font-display text-lg font-extrabold uppercase text-white">
                    {rem.title}
                  </h3>
                  <p className="mt-0.5 line-clamp-2 text-[11px] leading-relaxed text-[#a1a1aa]">
                    {rem.synopsis}
                  </p>
                  <p className="mt-1 text-[10px] font-medium text-[#d4d4d8]">
                    {countdown.formattedDate}
                  </p>
                </div>

                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    data-spark="normal"
                    onClick={() => onToggleReminder(rem)}
                    className={`tcd-display-label tcd-play-pulse inline-flex min-h-[34px] items-center gap-1.5 rounded-full px-3.5 text-xs transition-colors ${
                      isSet
                        ? 'border border-[#C81D1A] bg-[#6B0B0A]/55 text-white hover:bg-[#6B0B0A]'
                        : 'bg-[#C81D1A] text-white hover:bg-[#E02420]'
                    }`}
                  >
                    {isSet ? <Check className="h-3.5 w-3.5" /> : <Bell className="h-3.5 w-3.5" />}
                    <span>{isSet ? (isHi ? 'सेट है' : 'Reminder Set') : isHi ? 'याद दिलाएं' : 'Remind Me'}</span>
                  </button>
                  {rem.trailerUrl && (
                    <a
                      href={rem.trailerUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex min-h-[34px] items-center gap-1 rounded-full border border-[#291212] px-2.5 text-[11px] font-semibold text-[#d4d4d8] transition-colors hover:border-[#C81D1A] hover:text-white"
                    >
                      <ExternalLink className="h-3 w-3" />
                      <span>{isHi ? 'ट्रेलर' : 'Trailer'}</span>
                    </a>
                  )}
                </div>
              </div>
            </article>
          );
        })}
      </div>
    </section>
  );
}
