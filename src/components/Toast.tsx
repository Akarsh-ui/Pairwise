import { useEffect } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { CheckCircle2, AlertCircle, Info, X } from 'lucide-react';

export interface ToastNotice {
  id: number;
  kind: 'success' | 'error' | 'info';
  text: string;
}

export function ToastStack({
  notices,
  onDismiss,
}: {
  notices: ToastNotice[];
  onDismiss: (id: number) => void;
}) {
  return (
    <div
      className="fixed bottom-5 right-5 z-50 flex flex-col gap-2.5 max-w-sm w-[calc(100vw-2.5rem)] pointer-events-none"
      aria-live="polite"
    >
      <AnimatePresence initial={false}>
        {notices.map((n) => (
          <ToastItem key={n.id} notice={n} onDismiss={onDismiss} />
        ))}
      </AnimatePresence>
    </div>
  );
}

function ToastItem({
  notice,
  onDismiss,
}: {
  notice: ToastNotice;
  onDismiss: (id: number) => void;
}) {
  useEffect(() => {
    const t = setTimeout(() => onDismiss(notice.id), 4500);
    return () => clearTimeout(t);
  }, [notice.id, onDismiss]);

  const icon =
    notice.kind === 'error' ? (
      <AlertCircle className="h-4 w-4 text-[#DC3D3A] shrink-0" />
    ) : notice.kind === 'info' ? (
      <Info className="h-4 w-4 text-[#3765F5] shrink-0" />
    ) : (
      <CheckCircle2 className="h-4 w-4 text-[#17181D] shrink-0" />
    );

  const ringClass =
    notice.kind === 'error'
      ? 'border-[#DC3D3A]/35 bg-white'
      : notice.kind === 'success'
        ? 'border-[#B9E84B] bg-[#F8FDE8]'
        : 'border-[#17181D]/15 bg-white';

  return (
    <motion.div
      initial={{ opacity: 0, y: 14, scale: 0.97 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: 8, scale: 0.97 }}
      transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
      className={`pointer-events-auto flex items-start gap-2.5 px-4 py-3 rounded-xl border ${ringClass} shadow-[0_8px_24px_rgba(23,24,29,0.12)] text-sm text-[#17181D]`}
    >
      <div className="mt-0.5">{icon}</div>
      <p className="flex-1 leading-snug text-[13px] font-medium">{notice.text}</p>
      <button
        type="button"
        onClick={() => onDismiss(notice.id)}
        className="text-[#5F6372] hover:text-[#17181D] p-0.5 cursor-pointer"
        aria-label="Dismiss notification"
      >
        <X className="h-4 w-4" />
      </button>
    </motion.div>
  );
}
