import { useCallback, useRef, useState } from "react";

export type ToastKind = "info" | "success" | "error";
export interface Toast {
  id: number;
  message: string;
  kind: ToastKind;
}

export function useToasts() {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const nextId = useRef(1);

  const dismiss = useCallback((id: number) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const toast = useCallback(
    (message: string, kind: ToastKind = "info") => {
      const id = nextId.current++;
      setToasts((prev) => [...prev.slice(-2), { id, message, kind }]);
      window.setTimeout(() => dismiss(id), kind === "error" ? 7000 : 3200);
    },
    [dismiss],
  );

  return { toasts, toast, dismiss };
}

export function Toasts({ toasts, onDismiss }: { toasts: Toast[]; onDismiss: (id: number) => void }) {
  return (
    <div
      className="pointer-events-none fixed inset-x-0 bottom-5 z-50 flex flex-col items-center gap-2"
      role="status"
      aria-live="polite"
    >
      {toasts.map((t) => (
        <button
          key={t.id}
          className="toast pointer-events-auto flex max-w-[520px] items-center gap-2 rounded-2xl px-4 py-2.5 text-left text-[12px]"
          onClick={() => onDismiss(t.id)}
        >
          <span
            className={`h-2 w-2 shrink-0 rounded-full ${
              t.kind === "error" ? "bg-[#ff453a]" : t.kind === "success" ? "bg-[#30d158]" : "bg-[var(--accent)]"
            }`}
          />
          <span>{t.message}</span>
        </button>
      ))}
    </div>
  );
}
