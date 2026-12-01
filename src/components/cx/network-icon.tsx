import { AtSign, FileText, Globe, Inbox, Mail, MessagesSquare, Newspaper, Phone, Send, Star, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * Network glyph for a channel / listening-source kind (instagram, facebook, x, linkedin, youtube, email,
 * news…). Brand-colored, server-safe vector artwork. Used by the scope picker and the shell; other CX
 * modules may import it for profile badges.
 */
const svg = (children: ReactNode) =>
  function Glyph({ className }: { className?: string }) {
    return (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden>
        {children}
      </svg>
    );
  };

const Facebook = svg(<path fill="currentColor" stroke="none" d="M15 3h-2.5A3.5 3.5 0 0 0 9 6.5V10H6.5v3.5H9V21h3.5v-7.5H15l.5-3.5h-3V7a1 1 0 0 1 1-1H15z" />);
const Instagram = svg(
  <>
    <rect x="3" y="3" width="18" height="18" rx="5" />
    <circle cx="12" cy="12" r="4" />
    <circle cx="17.5" cy="6.5" r=".6" fill="currentColor" />
  </>,
);
const LinkedIn = svg(
  <>
    <rect x="3" y="3" width="18" height="18" rx="3" />
    <path d="M8 10.5V17M8 7.5v.01M12 17v-6.5M12 13.5a2.5 2.5 0 0 1 5 0V17" />
  </>,
);
const XGlyph = svg(<path fill="currentColor" stroke="none" d="M18.9 3H22l-6.8 7.8L23 21h-6.3l-4.9-6.4L6.2 21H3l7.3-8.4L1 3h6.5l4.4 5.8L18.9 3ZM17.8 19h1.7L6.6 4.9H4.8L17.8 19Z" />);
const YouTube = svg(
  <>
    <rect x="2.5" y="5.5" width="19" height="13" rx="4" />
    <path d="M10.5 9.5v5l4-2.5z" fill="currentColor" />
  </>,
);
const Reddit = svg(
  <>
    <ellipse cx="12" cy="14.5" rx="7.5" ry="5" />
    <path d="M12 9.5 13.5 4l4 1M9.5 14v.01M14.5 14v.01M9.5 16.5c1.5 1 3.5 1 5 0" />
    <circle cx="18.5" cy="5" r="1.2" />
  </>,
);

const ICONS: Record<string, LucideIcon | ReturnType<typeof svg>> = {
  facebook: Facebook,
  instagram: Instagram,
  linkedin: LinkedIn,
  x: XGlyph,
  twitter: XGlyph,
  youtube: YouTube,
  reddit: Reddit,
  email: Mail,
  livechat: MessagesSquare,
  webform: FileText,
  whatsapp: svg(<><path d="M20.5 11.5a8.5 8.5 0 0 1-12.7 7.4L3 20.5l1.5-4.8a8.5 8.5 0 1 1 16-4.2Z" /><path d="M8.2 7.5c-.8 2.9 2.6 6.5 5.8 7l1.7-1.7-2.3-1.3-1 1c-1.7-.6-2.6-1.5-3.1-3l1-1-1.3-2Z" strokeWidth="1.3" /></>),
  telegram: Send,
  discord: svg(<><path d="M7 6 4 7l-2 10 5 2 1.5-2M17 6l3 1 2 10-5 2-1.5-2M7 7c3-1 7-1 10 0M7 17c3 1 7 1 10 0" /><ellipse cx="8" cy="12" rx="1" ry="1.5" fill="currentColor" /><ellipse cx="16" cy="12" rx="1" ry="1.5" fill="currentColor" /></>),
  discourse: MessagesSquare,
  threads: AtSign,
  news: Newspaper,
  hackernews: svg(<path d="m6 4 6 8 6-8M12 12v8" />),
  bluesky: svg(<path fill="currentColor" stroke="none" d="M5 3.7c2.8 2 5.7 6 7 8.6 1.3-2.6 4.2-6.6 7-8.6 2-1.4 5.1-2.4 5.1 1.1 0 .7-.4 5.8-.7 6.7-1 3.5-4.7 4.4-8 3.8 5.8 1 7.3 4.2 4.1 7.4-6 6-8.6-1.5-9.3-3.4-.1-.4-.2-.6-.3-.4-.1-.2-.2 0-.3.4-.7 1.9-3.3 9.4-9.3 3.4-3.2-3.2-1.7-6.4 4.1-7.4-3.3.6-7-.3-8-3.8C-3.9 10.6-4.3 5.5-4.3 4.8c0-3.5 3.1-2.5 5.1-1.1" transform="translate(4 1) scale(.72)" />),
  mastodon: svg(<><path d="M4 17V8a4 4 0 0 1 4-4h8a4 4 0 0 1 4 4v7c0 3-4 3-8 3H7c0 3 4 3 7 2" /><path d="M8 14V9c0-3 4-3 4 0v5-5c0-3 4-3 4 0v5" /></>),
  appstore: svg(<><path d="m9 4 11 16M15 4 4 20M3 15h11M17 15h4" strokeWidth="2.5" /></>),
  playstore: svg(<><path d="M4 2 15 12 4 22Z" fill="#4285f4" stroke="none" /><path d="m4 2 14 8-3 2Z" fill="#34a853" stroke="none" /><path d="m15 12 3-2 4 2-4 2Z" fill="#fbbc04" stroke="none" /><path d="m4 22 11-10 3 2Z" fill="#ea4335" stroke="none" /></>),
  "google-reviews": Star,
  gbp: svg(<><path d="M19.8 11.2h-7.6v3.1h4.5a4.6 4.6 0 0 1-7 2.4" stroke="#34a853" strokeWidth="3.5" /><path d="M9.7 16.7a5.2 5.2 0 0 1-1.8-5.3" stroke="#fbbc05" strokeWidth="3.5" /><path d="M7.9 11.4a5 5 0 0 1 8-4.5" stroke="#ea4335" strokeWidth="3.5" /><path d="M19.8 11.2v2.1" stroke="#4285f4" strokeWidth="3.5" /></>),
  phone: Phone,
  web: Globe,
};

const NETWORK_COLORS: Record<string, { background: string; color: string }> = {
  instagram: { background: "linear-gradient(135deg, #833ab4, #e1306c 52%, #fcb045)", color: "#fff" },
  facebook: { background: "#1877f2", color: "#fff" },
  linkedin: { background: "#0a66c2", color: "#fff" },
  youtube: { background: "#ff0033", color: "#fff" },
  x: { background: "#202124", color: "#fff" },
  twitter: { background: "#202124", color: "#fff" },
  whatsapp: { background: "#128c54", color: "#fff" },
  reddit: { background: "#ff4500", color: "#fff" },
  telegram: { background: "#229ed9", color: "#fff" },
  discourse: { background: "#d85849", color: "#fff" },
  discord: { background: "#5865f2", color: "#fff" },
  threads: { background: "#202124", color: "#fff" },
  mastodon: { background: "#6364ff", color: "#fff" },
  bluesky: { background: "#0085ff", color: "#fff" },
  hackernews: { background: "#f26522", color: "#fff" },
  appstore: { background: "#1679ee", color: "#fff" },
  playstore: { background: "#e8f5ee", color: "#137c52" },
  gbp: { background: "#fff", color: "#4285f4" },
  "google-reviews": { background: "#fff4d3", color: "#a56608" },
  email: { background: "#eaf0fc", color: "#4567b2" },
  livechat: { background: "#e6f4ed", color: "#176c52" },
  webform: { background: "#eee9fb", color: "#7854b0" },
  news: { background: "#fbefdf", color: "#a8661c" },
  phone: { background: "#e6f4ed", color: "#176c52" },
};

export function NetworkIcon({ kind, className }: { kind: string; className?: string }) {
  const I = ICONS[kind] ?? Inbox;
  return (
    <span data-network={kind} className={cn("cx-network-icon inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-[5px] p-[3px]", className)} style={NETWORK_COLORS[kind] ?? { background: "var(--surface-3)", color: "var(--text-2)" }} aria-hidden="true">
      <I className="h-full w-full" />
    </span>
  );
}
