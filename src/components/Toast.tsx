import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';
import type { ToastMessage } from '../lib/types';

interface ToastStackProps {
  toasts: ToastMessage[];
  onDismiss: (id: string) => void;
}

export function ToastStack({ toasts, onDismiss }: ToastStackProps) {
  if (toasts.length === 0) return null;

  return (
    <div
      aria-live="polite"
      className="fixed right-4 bottom-4 z-50 flex w-[calc(100%-2rem)] max-w-sm flex-col gap-2"
    >
      {toasts.map((toast) => (
        <div
          key={toast.id}
          className={`flex items-start gap-2.5 rounded-xl border px-4 py-3 text-xs font-medium shadow-xl backdrop-blur-md ${
            toast.tone === 'error'
              ? 'border-[#C81D1A]/75 bg-[#180505]/96 text-red-100'
              : toast.tone === 'success'
                ? 'border-[#C81D1A]/60 bg-[#0b0404]/96 text-white'
                : 'border-[#6B0B0A]/60 bg-[#0a0a0b]/96 text-white'
          }`}
        >
          {toast.tone === 'error' ? (
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#E02420]" />
          ) : toast.tone === 'success' ? (
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#C81D1A]" />
          ) : (
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-[#C81D1A]" />
          )}
          <span className="flex-1 leading-relaxed">{toast.text}</span>
          <button
            type="button"
            onClick={() => onDismiss(toast.id)}
            aria-label="Dismiss notification"
            className="shrink-0 text-[#a1a1aa] hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      ))}
    </div>
  );
}
