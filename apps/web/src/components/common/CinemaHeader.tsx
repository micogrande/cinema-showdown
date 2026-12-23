import { useEffect, useRef, useState } from 'react';
import { Check, Copy, LogOut } from 'lucide-react';
import { useGame } from '../../state/gameStore';
import { BUTTON_GHOST, FOCUS_RING, cn } from '../../styles/ui';

export interface CinemaHeaderProps {
  /** Override visibility of the Leave button when inside a room (defaults to true). */
  showLeaveButton?: boolean;
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to legacy textarea fallback
    }
  }

  if (typeof document === 'undefined') {
    return false;
  }

  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

function BrandMark() {
  return (
    <svg
      width="36"
      height="24"
      viewBox="0 0 36 24"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className="shrink-0"
    >
      {/* Subtle 35mm film-frame housing */}
      <rect
        x="0.75"
        y="1.75"
        width="34.5"
        height="20.5"
        rx="5.25"
        fill="#131822"
        stroke="rgba(255,255,255,0.14)"
        strokeWidth="1.2"
      />
      {/* Top & bottom sprocket perforations */}
      <rect x="6" y="3.6" width="3" height="1.4" rx="0.6" fill="rgba(243,245,248,0.22)" />
      <rect x="16.5" y="3.6" width="3" height="1.4" rx="0.6" fill="rgba(243,245,248,0.22)" />
      <rect x="27" y="3.6" width="3" height="1.4" rx="0.6" fill="rgba(243,245,248,0.22)" />
      <rect x="6" y="19" width="3" height="1.4" rx="0.6" fill="rgba(243,245,248,0.22)" />
      <rect x="16.5" y="19" width="3" height="1.4" rx="0.6" fill="rgba(243,245,248,0.22)" />
      <rect x="27" y="19" width="3" height="1.4" rx="0.6" fill="rgba(243,245,248,0.22)" />
      {/* Letterboxd-inspired triad: cinema orange, emerald green, warm ivory */}
      <circle cx="9.2" cy="12" r="3.75" fill="#ff8000" />
      <circle cx="18" cy="12" r="3.75" fill="#00e054" />
      <circle cx="26.8" cy="12" r="3.75" fill="#f3f5f8" />
    </svg>
  );
}

export function CinemaHeader({ showLeaveButton = true }: CinemaHeaderProps) {
  const { room, connectionStatus, leaveLobby } = useGame();
  const [copied, setCopied] = useState(false);
  const [isLeaving, setIsLeaving] = useState(false);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const handleCopyRoomCode = async () => {
    if (!room) {
      return;
    }
    const ok = await copyTextToClipboard(room.roomCode);
    if (ok) {
      setCopied(true);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopied(false);
        copyTimerRef.current = null;
      }, 1800);
    }
  };

  const handleLeave = async () => {
    if (isLeaving) {
      return;
    }
    setIsLeaving(true);
    try {
      await leaveLobby();
    } finally {
      setIsLeaving(false);
    }
  };

  const isConnected = connectionStatus === 'connected';
  const isOffline = connectionStatus === 'disconnected';

  const statusMeta = isConnected
    ? {
        dotClass: 'bg-lb-green',
        textClass: 'text-ink-secondary',
        label: 'Live',
      }
    : isOffline
      ? {
          dotClass: 'bg-lb-danger',
          textClass: 'text-lb-danger',
          label: 'Offline',
        }
      : {
          dotClass: 'bg-lb-gold animate-pulse',
          textClass: 'text-lb-gold',
          label: 'Reconnecting...',
        };

  return (
    <header
      id="cinema-header"
      className="sticky top-0 z-30 border-b border-[rgba(255,255,255,0.08)] bg-cinema-bg/85 backdrop-blur-md"
    >
      <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-3 px-4 sm:h-16 sm:px-6">
        {/* Brand lockup */}
        <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
          <BrandMark />
          <span
            className={cn(
              'truncate font-display text-base font-semibold tracking-tight text-ink-primary sm:text-lg',
              room && 'hidden sm:inline',
            )}
          >
            Cinema Showdown
          </span>
        </div>

        {/* Active room status & controls */}
        {room ? (
          <div className="flex shrink-0 items-center gap-2 sm:gap-3">
            <button
              id="btn-header-room-code"
              type="button"
              onClick={handleCopyRoomCode}
              title="Copy room code"
              aria-label={
                copied
                  ? `Room code ${room.roomCode} copied`
                  : `Copy room code ${room.roomCode}`
              }
              className={cn(
                'inline-flex cursor-pointer items-center gap-2 rounded-lg border border-[rgba(255,255,255,0.1)] bg-cinema-surface px-2.5 py-1.5 text-xs transition-colors duration-150 hover:border-[rgba(255,255,255,0.2)] hover:bg-cinema-elevated sm:px-3',
                FOCUS_RING,
              )}
            >
              <span className="hidden text-[11px] font-medium uppercase tracking-wider text-ink-muted md:inline">
                Room
              </span>
              <span className="font-mono text-xs font-semibold tracking-[0.18em] text-ink-primary tabular-nums sm:text-sm">
                {room.roomCode}
              </span>
              {copied ? (
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-lb-green">
                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                  <span className="hidden sm:inline">Copied</span>
                </span>
              ) : (
                <Copy
                  className="h-3.5 w-3.5 text-ink-muted"
                  aria-hidden="true"
                />
              )}
            </button>

            <div
              id="header-connection-status"
              role="status"
              aria-live="polite"
              className="inline-flex items-center gap-1.5 rounded-lg bg-white/[0.04] px-2.5 py-1.5 text-xs font-medium"
            >
              <span
                aria-hidden="true"
                className={cn('h-2 w-2 rounded-full', statusMeta.dotClass)}
              />
              <span
                className={cn(
                  isConnected ? 'sr-only sm:not-sr-only' : undefined,
                  statusMeta.textClass,
                )}
              >
                {statusMeta.label}
              </span>
            </div>

            {showLeaveButton && (
              <button
                id="btn-leave-room"
                type="button"
                disabled={isLeaving}
                onClick={handleLeave}
                aria-label="Leave room"
                className={cn(BUTTON_GHOST, 'px-2.5 py-1.5 text-xs sm:px-3 sm:text-sm')}
              >
                <LogOut className="h-4 w-4" aria-hidden="true" />
                <span className="hidden sm:inline">Leave</span>
              </button>
            )}
          </div>
        ) : (
          !isConnected && (
            <div
              id="header-connection-status"
              role="status"
              aria-live="polite"
              className="inline-flex items-center gap-1.5 rounded-lg bg-white/[0.04] px-2.5 py-1.5 text-xs font-medium"
            >
              <span
                aria-hidden="true"
                className={cn('h-2 w-2 rounded-full', statusMeta.dotClass)}
              />
              <span className={statusMeta.textClass}>{statusMeta.label}</span>
            </div>
          )
        )}
      </div>
    </header>
  );
}

export default CinemaHeader;
