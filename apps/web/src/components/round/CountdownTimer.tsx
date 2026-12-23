import { Clock } from 'lucide-react';
import type { ChallengeType } from '@cinema-showdown/shared';
import { useCountdown } from '../../hooks/useCountdown';
import { CARD_SURFACE, CHALLENGE_THEME, cn } from '../../styles/ui';

export interface CountdownTimerProps {
  timerEndsAt: number | null;
  timerDurationSec: number;
  serverOffsetMs: number;
  label: string;
  isMyTurn: boolean;
  challenge: ChallengeType;
}

interface TimerVisualStyle {
  readonly urgency: 'inactive' | 'normal' | 'urgent' | 'critical' | 'expired';
  readonly strokeHex: string;
  readonly strokeOpacity: number;
  readonly accentBarClass: string;
  readonly surfaceTintClass: string;
  readonly borderClass: string;
  readonly iconClass: string;
  readonly labelClass: string;
  readonly readoutClass: string;
}

const RING_SIZE = 52;
const RING_CENTER = RING_SIZE / 2;
const RING_STROKE_WIDTH = 3.5;
const RING_RADIUS = 21;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

function getTimerVisualStyle(params: {
  isInactive: boolean;
  isExpired: boolean;
  isCritical: boolean;
  isUrgent: boolean;
  isMyTurn: boolean;
  challenge: ChallengeType;
}): TimerVisualStyle {
  const { isInactive, isExpired, isCritical, isUrgent, isMyTurn, challenge } = params;
  const theme = CHALLENGE_THEME[challenge];

  if (isInactive) {
    return {
      urgency: 'inactive',
      strokeHex: '#647187',
      strokeOpacity: 0.45,
      accentBarClass: 'bg-white/15',
      surfaceTintClass: '',
      borderClass: '',
      iconClass: 'text-ink-muted',
      labelClass: 'text-ink-secondary font-medium',
      readoutClass: 'text-ink-muted',
    };
  }

  if (isExpired) {
    return {
      urgency: 'expired',
      strokeHex: '#ef4444',
      strokeOpacity: 0.85,
      accentBarClass: 'bg-lb-danger',
      surfaceTintClass: 'bg-lb-danger/[0.06]',
      borderClass: 'border-lb-danger/30',
      iconClass: 'text-lb-danger',
      labelClass: 'text-ink-secondary font-medium',
      readoutClass: 'text-lb-danger',
    };
  }

  if (isCritical) {
    return {
      urgency: 'critical',
      strokeHex: '#ef4444',
      strokeOpacity: 1,
      accentBarClass: 'bg-lb-danger',
      surfaceTintClass: 'bg-lb-danger/[0.08]',
      borderClass: 'border-lb-danger/35',
      iconClass: 'text-lb-danger',
      labelClass: 'text-ink-primary font-semibold',
      readoutClass: 'text-lb-danger animate-timer-urgent',
    };
  }

  if (isUrgent) {
    return {
      urgency: 'urgent',
      strokeHex: '#ff8000',
      strokeOpacity: 1,
      accentBarClass: 'bg-lb-orange',
      surfaceTintClass: 'bg-lb-orange/[0.06]',
      borderClass: 'border-lb-orange/25',
      iconClass: 'text-lb-orange',
      labelClass: 'text-ink-primary font-semibold',
      readoutClass: 'text-lb-orange',
    };
  }

  if (isMyTurn) {
    return {
      urgency: 'normal',
      strokeHex: theme.accentHex,
      strokeOpacity: 1,
      accentBarClass: theme.bgClass,
      surfaceTintClass: '',
      borderClass: '',
      iconClass: theme.textClass,
      labelClass: 'text-ink-primary font-semibold',
      readoutClass: 'text-ink-primary',
    };
  }

  return {
    urgency: 'normal',
    strokeHex: theme.accentHex,
    strokeOpacity: 0.55,
    accentBarClass: 'bg-white/15',
    surfaceTintClass: '',
    borderClass: '',
    iconClass: 'text-ink-muted',
    labelClass: 'text-ink-secondary font-medium',
    readoutClass: 'text-ink-secondary',
  };
}

function getMilestoneAnnouncement(
  timerEndsAt: number | null,
  remainingSec: number,
  isExpired: boolean,
): string {
  if (timerEndsAt === null) {
    return '';
  }
  if (isExpired) {
    return 'Time is up';
  }
  if (remainingSec <= 5) {
    return '5 seconds remaining';
  }
  if (remainingSec <= 10) {
    return '10 seconds remaining';
  }
  return '';
}

export function CountdownTimer({
  timerEndsAt,
  timerDurationSec,
  serverOffsetMs,
  label,
  isMyTurn,
  challenge,
}: CountdownTimerProps): JSX.Element {
  const { remainingSec, progress, isUrgent, isCritical, isExpired } = useCountdown(
    timerEndsAt,
    timerDurationSec,
    serverOffsetMs,
  );

  const isInactive = timerEndsAt === null;
  const clampedProgress = Math.min(1, Math.max(0, progress));
  const strokeDashoffset = RING_CIRCUMFERENCE * (1 - clampedProgress);

  const visual = getTimerVisualStyle({
    isInactive,
    isExpired,
    isCritical,
    isUrgent,
    isMyTurn,
    challenge,
  });

  const displayTime = isInactive ? '—' : `${remainingSec}s`;
  const milestoneMessage = getMilestoneAnnouncement(timerEndsAt, remainingSec, isExpired);

  return (
    <div
      id="round-countdown"
      role="timer"
      aria-live="off"
      aria-atomic="true"
      aria-label={isInactive ? label : `${label} — ${remainingSec} seconds remaining`}
      data-urgency={visual.urgency}
      className={cn(
        CARD_SURFACE,
        'relative overflow-hidden transition-colors duration-200',
        visual.borderClass,
      )}
    >
      {/* Subtle state tint during urgency / expiration */}
      {visual.surfaceTintClass ? (
        <div
          aria-hidden="true"
          className={cn(
            'pointer-events-none absolute inset-0 transition-colors duration-200',
            visual.surfaceTintClass,
          )}
        />
      ) : null}

      {/* Crisp 3px left status rail */}
      <div
        aria-hidden="true"
        className={cn(
          'absolute inset-y-0 left-0 w-[3px] transition-colors duration-200',
          visual.accentBarClass,
        )}
      />

      <div className="relative flex items-center gap-3.5 py-3 pl-4 pr-4 sm:gap-4 sm:py-3.5 sm:pl-5 sm:pr-5">
        {/* Crisp SVG circular progress dial */}
        <div className="relative flex h-[52px] w-[52px] shrink-0 items-center justify-center">
          <svg
            width={RING_SIZE}
            height={RING_SIZE}
            viewBox={`0 0 ${RING_SIZE} ${RING_SIZE}`}
            aria-hidden="true"
            className="h-full w-full"
          >
            {/* Background track */}
            <circle
              cx={RING_CENTER}
              cy={RING_CENTER}
              r={RING_RADIUS}
              fill="none"
              stroke="rgba(255, 255, 255, 0.09)"
              strokeWidth={RING_STROKE_WIDTH}
            />
            {/* Smooth remaining-time arc */}
            <circle
              cx={RING_CENTER}
              cy={RING_CENTER}
              r={RING_RADIUS}
              fill="none"
              stroke={visual.strokeHex}
              strokeOpacity={visual.strokeOpacity}
              strokeWidth={RING_STROKE_WIDTH}
              strokeLinecap="round"
              strokeDasharray={RING_CIRCUMFERENCE}
              strokeDashoffset={strokeDashoffset}
              transform={`rotate(-90 ${RING_CENTER} ${RING_CENTER})`}
              style={{
                transition: 'stroke-dashoffset 100ms linear, stroke 220ms ease-out',
              }}
            />
          </svg>
          <Clock
            className={cn(
              'absolute h-[18px] w-[18px] transition-colors duration-200',
              visual.iconClass,
            )}
            strokeWidth={2}
            aria-hidden="true"
          />
        </div>

        {/* Contextual turn label */}
        <div className="min-w-0 flex-1">
          <p className={cn('line-clamp-2 text-sm leading-snug sm:text-[15px]', visual.labelClass)}>
            {label}
          </p>
          <p className="mt-0.5 text-xs text-ink-muted">
            {isInactive
              ? 'Waiting for timer'
              : isExpired
                ? 'Time expired'
                : isMyTurn
                  ? 'Clock running'
                  : 'Turn timer'}
          </p>
        </div>

        {/* Large tabular-numerals countdown readout */}
        <div className="shrink-0 text-right">
          <span
            className={cn(
              'inline-block min-w-[3.2ch] font-mono text-2xl font-bold leading-none tracking-tight tabular-nums transition-colors duration-200 sm:text-3xl',
              visual.readoutClass,
            )}
          >
            {displayTime}
          </span>
        </div>
      </div>

      {/* Screen-reader milestone announcements (10s, 5s, time up) without 100ms chatter */}
      <span className="sr-only" aria-live="polite" aria-atomic="true">
        {milestoneMessage}
      </span>
    </div>
  );
}
