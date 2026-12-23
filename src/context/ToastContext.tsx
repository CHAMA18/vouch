import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { CircleAlert, CircleCheck, Info, X } from 'lucide-react';

type ToastTone = 'success' | 'error' | 'info';

interface ToastItem {
  id: string;
  message: string;
  tone: ToastTone;
}

interface ToastContextValue {
  toast: (message: string, tone?: ToastTone) => void;
}

const ToastContext = createContext<ToastContextValue | undefined>(undefined);

const TONE_STYLES: Record<ToastTone, string> = {
  success: 'bg-ink text-cream border-white/10',
  error: 'bg-[#3A1410] text-[#FFE9E4] border-[#FF6B45]/30',
  info: 'bg-forest text-cream border-white/10',
};

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const dismiss = useCallback((id: string) => {
    setToasts((items) => items.filter((item) => item.id !== id));
  }, []);

  const toast = useCallback((message: string, tone: ToastTone = 'success') => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    setToasts((items) => (items.some((item) => item.message === message && item.tone === tone) ? items : [...items.slice(-2), { id, message, tone }]));
    window.setTimeout(() => dismiss(id), 4800);
  }, [dismiss]);

  const value = useMemo(() => ({ toast }), [toast]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className="pointer-events-none fixed bottom-5 left-1/2 z-[120] flex w-[calc(100%-2rem)] max-w-md -translate-x-1/2 flex-col gap-2 sm:left-auto sm:right-6 sm:translate-x-0">
        <AnimatePresence initial={false}>
          {toasts.map((item) => (
            <motion.div
              key={item.id}
              initial={{ opacity: 0, y: 18, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 8, scale: 0.97 }}
              transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
              className={`theme-night pointer-events-auto flex items-start gap-3 rounded-[6px] border px-4 py-3.5 shadow-2xl shadow-ink/20 ${TONE_STYLES[item.tone]}`}
              role="status"
            >
              <span className="mt-0.5 shrink-0">
                {item.tone === 'success' && <CircleCheck size={18} className="text-lime" />}
                {item.tone === 'error' && <CircleAlert size={18} className="text-[#FF9A7E]" />}
                {item.tone === 'info' && <Info size={18} className="text-sky" />}
              </span>
              <p className="flex-1 text-[13.5px] font-semibold leading-snug">{item.message}</p>
              <button
                type="button"
                onClick={() => dismiss(item.id)}
                className="mt-0.5 rounded-full p-0.5 opacity-60 transition hover:bg-white/10 hover:opacity-100"
                aria-label="Dismiss notification"
              >
                <X size={15} />
              </button>
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const context = useContext(ToastContext);
  if (!context) throw new Error('useToast must be used inside ToastProvider');
  return context;
}
