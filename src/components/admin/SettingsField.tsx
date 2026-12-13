import type { ReactNode } from 'react';
import { adminInput } from './AdminShell';

export function SettingsField({ label, value, change, limit, type = 'text' }: {
  label: string; value: string; change: (value: string) => void; limit?: number; type?: string;
}) {
  return <label className="block min-w-0 text-sm font-medium">{label}
    <input type={type} className={adminInput} value={value} maxLength={limit} onChange={(event) => change(event.target.value)} />
  </label>;
}

export function SettingsSelect({ label, value, change, children }: {
  label: string; value: string; change: (value: string) => void; children: ReactNode;
}) {
  return <label className="block min-w-0 text-sm font-medium">{label}
    <select className={adminInput} value={value} onChange={(event) => change(event.target.value)}>{children}</select>
  </label>;
}

export function SettingsToggle({ label, checked, change }: {
  label: string; checked: boolean; change: (value: boolean) => void;
}) {
  return <label className="inline-flex min-h-10 items-center gap-2 text-sm font-medium">
    <input type="checkbox" checked={checked} onChange={(event) => change(event.target.checked)} /> {label}
  </label>;
}
