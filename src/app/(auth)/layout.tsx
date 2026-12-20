import { ChartNoAxesCombined, MessagesSquare } from "lucide-react";
import { SiteFooter } from "@/components/site/footer";
import { Wordmark } from "@/components/shell/wordmark";
import { cookies } from "next/headers";
import { ACCENT_COOKIE, accentFromCookie, colorThemeStyle } from "@/lib/cx/ui/color-theme";
import "@/components/shell/cx-shell.css";
import "./auth.css";

/** Sign-in pages use the colour theme last used on this device (default purple when there is none). */
export default async function AuthLayout({ children }: { children: React.ReactNode }) {
  const accent = accentFromCookie((await cookies()).get(ACCENT_COOKIE)?.value);
  return (
    <div className="auth-shell" style={colorThemeStyle(accent)}>
      <header className="auth-header">
        <Wordmark className="text-[25px]" />
        <span className="text-[12px] text-text-3">SEO &amp; customer experience</span>
      </header>
      <main className="auth-main">
        <div className="auth-panel">
          <section className="auth-form-card" aria-label="Account access">
            {children}
          </section>
          <aside className="auth-story">
            <div>
              <h2>A clearer signal.<br />A better next move.</h2>
              <p className="auth-intro">Understand your audience, join the conversation and grow your visibility. All from one workspace.</p>
            </div>
            <div className="auth-features">
              <div className="auth-feature">
                <span className="auth-feature-icon"><MessagesSquare size={22} strokeWidth={1.6} /></span>
                <div><h3>Customer experience</h3><p>Conversations, social listening, publishing and insights, connected.</p></div>
              </div>
              <div className="auth-feature">
                <span className="auth-feature-icon"><ChartNoAxesCombined size={22} strokeWidth={1.6} /></span>
                <div><h3>Search &amp; visibility</h3><p>Keyword research, rankings, site audits, backlinks and competitive intelligence.</p></div>
              </div>
            </div>
          </aside>
        </div>
      </main>
      <SiteFooter className="auth-footer" />
    </div>
  );
}
