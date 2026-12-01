"use client";

import { type CSSProperties, type PointerEvent, useEffect, useState } from "react";
import { DEFAULT_COLOR_THEME, hexHsv, hexRgb, hsvHex, rgbHex, type Hsv } from "@/lib/cx/ui/color-theme";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useUiPrefs } from "./ui-prefs";

const PRESETS = [DEFAULT_COLOR_THEME, "#4f46e5", "#2563eb", "#0891b2", "#16845b", "#ca8a04", "#ea580c", "#db2777"];

export function ColorThemePicker({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { prefs, update, previewAccent } = useUiPrefs();
  const [hsv, setHsv] = useState<Hsv>(() => hexHsv(prefs.colorTheme));
  const [hex, setHex] = useState(prefs.colorTheme);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (open) { setError(null); setHsv(hexHsv(prefs.colorTheme)); setHex(prefs.colorTheme); }
    return () => previewAccent(null);
  }, [open, prefs.colorTheme, previewAccent]);
  const color = hsvHex(hsv);
  const choose = (next: Hsv) => { setHsv(next); setHex(hsvHex(next)); previewAccent(hsvHex(next)); };
  const select = (value: string) => choose(hexHsv(value));
  const position = (e: PointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    choose({ ...hsv, s: Math.max(0, Math.min(100, (e.clientX - rect.left) / rect.width * 100)), v: Math.max(0, Math.min(100, 100 - (e.clientY - rect.top) / rect.height * 100)) });
  };
  const close = () => { previewAccent(null); onClose(); };
  const apply = async () => {
    setSaving(true);
    const ok = await update({ colorTheme: color });
    setSaving(false);
    if (ok) close();
    else setError("Couldn’t save your color. Please try again.");
  };
  return (
    <Dialog error={error} dismissible={!saving} open={open} onClose={close} title="Color theme" description="Choose your accent color for CX and SEO. Saved to your account." size="sm" footer={<><Button variant="ghost" onClick={close} disabled={saving}>Cancel</Button><Button variant="primary" loading={saving} onClick={apply}>Apply color</Button></>}>
      <div className="color-theme-picker space-y-4">
        <div className="color-spectrum relative h-44 w-full touch-none overflow-hidden rounded-xl border border-border" style={{ "--picker-hue": hsv.h } as CSSProperties} aria-label="Color spectrum"
          onPointerDown={e => { e.currentTarget.setPointerCapture(e.pointerId); position(e); }} onPointerMove={e => { if (e.currentTarget.hasPointerCapture(e.pointerId)) position(e); }}>
          <span className="pointer-events-none absolute h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-[0_0_0_1px_#0006]" style={{ left: `${hsv.s}%`, top: `${100 - hsv.v}%`, background: color }} />
        </div>
        <label className="block text-[12px] text-text-2">Hue
          <input aria-label="Hue" type="range" min="0" max="360" value={hsv.h} onChange={e => choose({ ...hsv, h: Number(e.target.value) })} className="color-hue mt-2 h-3 w-full appearance-none rounded-full" />
        </label>
        <div className="grid grid-cols-2 gap-4">
          {([['Saturation', 's'], ['Brightness', 'v']] as const).map(([label, key]) => <label key={key} className="text-[12px] text-text-2">{label}<input type="range" aria-label={label} min="0" max="100" value={hsv[key]} onChange={e => choose({ ...hsv, [key]: Number(e.target.value) })} className="mt-1 block w-full" /></label>)}
        </div>
        <div className="grid grid-cols-[1.7fr_repeat(3,1fr)] gap-2">
          <label className="text-[11px] font-medium text-text-2">HEX<Input aria-label="HEX color" value={hex} maxLength={7} onChange={e => { const value = e.target.value; setHex(value); if (/^#[\da-f]{6}$/i.test(value)) { setHsv(hexHsv(value)); previewAccent(value.toLowerCase()); } }} onBlur={() => setHex(color)} className="mt-1 w-full font-mono" /></label>
          {['R', 'G', 'B'].map((label, i) => <label key={label} className="text-[11px] font-medium text-text-2">{label}<Input type="number" aria-label={`${label} channel`} min="0" max="255" value={hexRgb(color)[i]} onChange={e => { const rgb = hexRgb(color); rgb[i] = Number(e.target.value); select(rgbHex(rgb)); }} className="mt-1 w-full px-2" /></label>)}
        </div>
        <div className="flex justify-between gap-2">{PRESETS.map(value => <button key={value} type="button" aria-label={`Use ${value}`} aria-pressed={color === value} onClick={() => select(value)} className="h-7 w-7 rounded-full border-2 border-surface outline-1 outline-border" style={{ background: value, boxShadow: color === value ? `0 0 0 2px ${value}` : undefined }} />)}</div>
        <div className="flex items-center justify-between rounded-xl border border-border bg-surface-2 p-3">
          <span className="rounded-lg px-3 py-2 text-[12px] font-semibold" style={{ background: 'var(--brand-soft)', color: 'var(--brand-ink)', boxShadow: `inset 0 0 0 1.5px ${color}`, backdropFilter: 'blur(12px)' }}>Selected tab</span>
          <button type="button" onClick={() => select(DEFAULT_COLOR_THEME)} className="text-[12px] text-link hover:underline">Reset to purple</button>
        </div>
      </div>
    </Dialog>
  );
}
