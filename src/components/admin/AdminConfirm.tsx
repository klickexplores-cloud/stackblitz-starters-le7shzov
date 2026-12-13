import { useEffect, useId, useRef, type ReactNode } from 'react';
import { adminButton, adminPrimary } from './AdminShell';

export default function AdminConfirm({ title, body, action, confirm, cancel, disabled, children }: {
  title: string; body: string; action: string; confirm: () => void; cancel: () => void; disabled?: boolean; children?: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const label = useId();
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  return (
    <dialog ref={dialog} aria-labelledby={label} className="w-[calc(100%-2rem)] max-w-md rounded-xl border border-ink/10 bg-white p-6 shadow-xl backdrop:bg-ink/50"
      onCancel={(event) => { event.preventDefault(); cancel(); }}>
      <h2 id={label} className="text-3xl font-semibold">{title}</h2>
      <p className="mt-3 text-sm leading-relaxed text-ink/70">{body}</p>
      {children}
      <div className="mt-6 flex flex-wrap justify-end gap-2">
        <button type="button" autoFocus className={adminButton} onClick={cancel}>Cancel</button>
        <button type="button" className={adminPrimary} disabled={disabled} onClick={confirm}>{action}</button>
      </div>
    </dialog>
  );
}
