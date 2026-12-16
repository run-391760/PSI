import { logoutAction } from "@/app/(auth)/actions";
import { IdleLogout } from "@/components/shell/idle-logout";
import { requirePageUser } from "@/lib/auth";
import { getUiPrefs } from "@/lib/cx/ui/prefs";
import { colorThemeStyle } from "@/lib/cx/ui/color-theme";
import "@/components/shell/cx-shell.css";

/** Account pages: no workspace navigation (SEO or CX), just the user's own account. */
export default async function AccountLayout({ children }: { children: React.ReactNode }) {
  const user = await requirePageUser();
  const prefs = await getUiPrefs(user.id);
  return (
    <div style={colorThemeStyle(prefs.colorTheme)} className="min-h-screen bg-bg">
      <IdleLogout action={logoutAction} />
      {children}
    </div>
  );
}
