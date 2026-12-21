import { useEffect, useId, useRef } from "react";
import { createPortal } from "react-dom";
import { ApiError } from "../api/client";
import { gitGuidance } from "../../shared/gitGuidance";

export function NetworkErrorDialog({ error, operation, onClose, onAction }: {
  error: unknown;
  operation: "fetch" | "pull" | "push";
  onClose: () => void;
  onAction: (action: "pull" | "conflicts" | "connect") => void;
}) {
  const titleId = useId();
  const bodyId = useId();
  const panel = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  const message = error instanceof Error ? error.message : "The operation could not be completed.";
  const detail = error instanceof ApiError ? error.detail : undefined;
  const guidance = (error instanceof ApiError ? error.guidance : undefined) ??
    gitGuidance(`${error instanceof ApiError ? error.code ?? "" : ""}\n${detail ?? ""}\n${message}`) ?? {
      title: `${operation[0].toUpperCase()}${operation.slice(1)} could not be completed`,
      explanation: "Git or the remote server stopped this operation. Review the response below to find out why.",
      steps: ["Open the technical details below and check the reported reason.", "Check your connection, branch, and repository permissions, then retry.", "If the reason is still unclear, share the response with your repository administrator."],
    };

  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    panel.current?.querySelector<HTMLButtonElement>("button")?.focus();
    const keydown = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.preventDefault(); close.current(); }
      if (event.key !== "Tab") return;
      const controls = Array.from(panel.current?.querySelectorAll<HTMLElement>("button, summary, a[href], [tabindex='0']") ?? []);
      const first = controls[0];
      const last = controls[controls.length - 1];
      if (event.shiftKey && (document.activeElement === first || !panel.current?.contains(document.activeElement))) {
        event.preventDefault(); last?.focus();
      } else if (!event.shiftKey && (document.activeElement === last || !panel.current?.contains(document.activeElement))) {
        event.preventDefault(); first?.focus();
      }
    };
    document.addEventListener("keydown", keydown);
    return () => { document.removeEventListener("keydown", keydown); if (previous?.isConnected) previous.focus(); };
  }, []);

  const actionLabel = guidance.action === "pull" ? "Review Pull" :
    guidance.action === "conflicts" ? "Open conflict resolver" : "Open connection settings";

  return createPortal(
    <div className="fixed inset-0 z-[70] flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-black/40" onClick={onClose} aria-hidden="true" />
      <div ref={panel} role="alertdialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={bodyId}
        className="relative max-h-[85vh] w-full max-w-xl overflow-y-auto rounded-2xl border border-line bg-card p-5 shadow-2xl">
        <h2 id={titleId} className="font-display text-lg font-semibold text-ink">{guidance.title}</h2>
        <p id={bodyId} className="mt-3 break-words text-sm text-ink">{guidance.explanation}</p>
        <h3 className="mt-4 text-sm font-semibold text-ink">What to do next</h3>
        <ol className="mt-2 list-decimal space-y-2 pl-5 text-sm text-muted">
          {guidance.steps.map((step) => <li key={step}>{step}</li>)}
        </ol>
        <details className="mt-4 rounded-lg border border-line p-3">
          <summary className="cursor-pointer text-sm font-medium text-ink">Technical details</summary>
          <pre className="mt-2 max-h-56 overflow-y-auto whitespace-pre-wrap break-words font-mono text-xs text-muted">{detail ?? message}</pre>
        </details>
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <button onClick={onClose} className="rounded-lg border border-line px-4 py-2 text-sm font-medium text-ink hover:bg-paper">Close</button>
          {guidance.action && <button onClick={() => onAction(guidance.action!)}
            className="rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-white hover:bg-accent-hover">{actionLabel}</button>}
        </div>
      </div>
    </div>, document.body
  );
}
