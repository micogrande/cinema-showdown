import { useEffect, useState } from 'react';
import { Calendar, Film } from 'lucide-react';
import type { ActorPublic, ChallengeType } from '@cinema-showdown/shared';
import { CARD_SURFACE, CHALLENGE_THEME, DIFFICULTY_LABELS, cn } from '../../styles/ui';

export interface ActorSpotlightProps {
  actor: ActorPublic;
  challenge: ChallengeType;
}

function getActorInitials(name: string): string {
  const parts = name
    .trim()
    .split(/\s+/)
    .filter((segment) => segment.length > 0);

  if (parts.length === 0) {
    return '?';
  }
  if (parts.length === 1) {
    return parts[0].slice(0, 2).toUpperCase();
  }
  const first = parts[0].charAt(0);
  const last = parts[parts.length - 1].charAt(0);
  return `${first}${last}`.toUpperCase();
}

export function ActorSpotlight({
  actor,
  challenge,
}: ActorSpotlightProps): JSX.Element {
  const [imageFailed, setImageFailed] = useState(false);

  useEffect(() => {
    setImageFailed(false);
  }, [actor.id, actor.photoUrl]);

  const theme = CHALLENGE_THEME[challenge];
  const difficultyMeta = DIFFICULTY_LABELS[actor.difficulty];
  const hasValidPhoto = actor.photoUrl.trim().length > 0 && !imageFailed;
  const initials = getActorInitials(actor.name);
  const filmCountLabel =
    actor.filmCount === 1
      ? '1 eligible feature film'
      : `${actor.filmCount} eligible feature films`;

  return (
    <article
      id="actor-spotlight"
      aria-labelledby="actor-name"
      className={cn(
        CARD_SURFACE,
        'animate-spotlight-in relative overflow-hidden',
        'flex flex-row items-center gap-4 p-3.5 sm:gap-5 sm:p-4 md:flex-col md:items-stretch md:gap-0 md:p-0',
      )}
    >
      {/* Crisp top editorial rule echoing the active challenge direction */}
      <div
        aria-hidden="true"
        className={cn('absolute inset-x-0 top-0 z-10 h-[3px]', theme.bgClass)}
      />

      {/* Portrait frame: compact square-portrait on mobile, 3:4 editorial portrait on desktop */}
      <div className="relative aspect-square w-24 shrink-0 overflow-hidden rounded-xl bg-cinema-elevated sm:w-28 md:aspect-[3/4] md:max-h-[440px] md:w-full md:rounded-none">
        {hasValidPhoto ? (
          <img
            src={actor.photoUrl}
            alt={actor.name}
            loading="eager"
            decoding="async"
            referrerPolicy="no-referrer"
            onError={() => setImageFailed(true)}
            className="h-full w-full object-cover object-top"
          />
        ) : (
          <div
            role="img"
            aria-label={`${actor.name} portrait placeholder`}
            className="flex h-full w-full flex-col items-center justify-center bg-[radial-gradient(circle_at_50%_30%,#232c3f_0%,#141a26_68%,#0e131c_100%)] text-center select-none"
          >
            <span className="font-display text-2xl font-semibold tracking-wide text-ink-primary/85 sm:text-3xl md:text-5xl">
              {initials}
            </span>
            <span className="mt-1.5 hidden items-center gap-1 text-[11px] font-medium uppercase tracking-[0.14em] text-ink-muted md:inline-flex">
              <Film className="h-3 w-3" aria-hidden="true" />
              <span>Cast Spotlight</span>
            </span>
          </div>
        )}

        {/* Smooth bottom vignette grounding the portrait into the dark card surface */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-0 h-1/2 bg-gradient-to-t from-[#0b0e14]/70 via-[#0b0e14]/15 to-transparent md:from-cinema-surface md:via-cinema-surface/30 md:to-transparent"
        />
      </div>

      {/* Actor identity & public metadata (strictly rating-free & title-free) */}
      <div className="min-w-0 flex-1 md:px-5 md:pb-5 md:pt-4">
        <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-ink-muted">
          Featured Actor
        </p>

        <h2
          id="actor-name"
          className="mt-1 break-words font-display text-3xl font-semibold leading-[1.08] tracking-tight text-ink-primary sm:text-4xl"
        >
          {actor.name}
        </h2>

        <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-white/[0.07] pt-2.5 md:mt-3.5 md:pt-3">
          <span className={difficultyMeta.badgeClass}>{difficultyMeta.label}</span>

          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-ink-secondary tabular-nums">
            <Calendar className="h-3.5 w-3.5 shrink-0 text-ink-muted" aria-hidden="true" />
            <span>{actor.notableEra}</span>
          </span>

          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-ink-secondary tabular-nums">
            <Film className="h-3.5 w-3.5 shrink-0 text-ink-muted" aria-hidden="true" />
            <span>{filmCountLabel}</span>
          </span>
        </div>
      </div>
    </article>
  );
}
