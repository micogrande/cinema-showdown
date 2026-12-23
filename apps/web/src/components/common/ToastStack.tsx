import { AlertCircle, AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';
import type { ToastType } from '@cinema-showdown/shared';
import { useGame } from '../../state/gameStore';
import { FOCUS_RING, cn } from '../../styles/ui';

interface ToastStyleMeta {
  readonly barClass: string;
  readonly iconClass: string;
  readonly label: string;
}

const TOAST_STYLES: Readonly<Record<ToastType, ToastStyleMeta>> = {
  success: {
    barClass: 'bg-lb-green',
    iconClass: 'text-lb-green',
    label: 'Success',
  },
  warning: {
    barClass: 'bg-lb-orange',
    iconClass: 'text-lb-orange',
    label: 'Warning',
  },
  error: {
    barClass: 'bg-lb-danger',
    iconClass: 'text-lb-danger',
    label: 'Error',
  },
  info: {
    barClass: 'bg-[#cbd5e1]',
    iconClass: 'text-[#cbd5e1]',
    label: 'Notice',
  },
};

function ToastIcon({ type, className }: { type: ToastType; className: string }) {
  switch (type) {
    case 'success':
      return <CheckCircle2 className={className} aria-hidden="true" />;
    case 'warning':
      return <AlertTriangle className={className} aria-hidden="true" />;
    case 'error':
      return <AlertCircle className={className} aria-hidden="true" />;
    case 'info':
      return <Info className={className} aria-hidden="true" />;
  }
}

export function ToastStack() {
  const { toasts, dismissToast } = useGame();

  if (toasts.length === 0) {
    return null;
  }

  return (
    <aside
      id="toast-stack"
      aria-label="Notifications"
      aria-live="polite"
      aria-atomic="false"
      className="pointer-events-none fixed bottom-4 left-1/2 z-50 flex w-[calc(100%-2rem)] max-w-sm -translate-x-1/2 flex-col gap-2.5 sm:bottom-5 sm:left-auto sm:right-5 sm:translate-x-0"
    >
      {toasts.map((toast) => {
        const meta = TOAST_STYLES[toast.type];
        const isAlert = toast.type === 'error' || toast.type === 'warning';

        return (
          <div
            key={toast.id}
            role={isAlert ? 'alert' : 'status'}
            className="cinema-card-elevated animate-spotlight-in pointer-events-auto relative flex items-start gap-3 overflow-hidden rounded-xl py-3 pl-4 pr-3"
          >
            <span
              aria-hidden="true"
              className={cn('absolute inset-y-0 left-0 w-1', meta.barClass)}
            />

            <ToastIcon
              type={toast.type}
              className={cn('mt-0.5 h-4 w-4 shrink-0', meta.iconClass)}
            />

            <div className="min-w-0 flex-1">
              <span className="sr-only">{meta.label}: </span>
              <p className="text-sm leading-snug text-ink-primary break-words">
                {toast.message}
              </p>
            </div>

            <button
              type="button"
              onClick={() => dismissToast(toast.id)}
              aria-label="Dismiss notification"
              className={cn(
                '-mr-0.5 -mt-0.5 inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-lg text-ink-muted transition-colors duration-150 hover:bg-white/[0.07] hover:text-ink-primary',
                FOCUS_RING,
              )}
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        );
      })}
    </aside>
  );
}

export default ToastStack;
