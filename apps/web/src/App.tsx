import { useEffect, useState } from "react";
import type { AuthResponse } from "@disa/shared-types";
import * as api from "./api";
import { AuthForm } from "./components/AuthForm";
import { ChatPage } from "./components/ChatPage";
import { IconCheck } from "./components/icons";

/**
 * Who's signed in. `token` is empty in the normal case: the session lives in
 * an HttpOnly cookie the browser sends by itself and page scripts can't read.
 * It's only set (in memory, never in storage) when the browser refused that
 * cookie, so the app still works there until the tab is reloaded.
 */
interface Session {
  username: string;
  role: AuthResponse["role"];
  token: string;
}

const AUTH_FEATURES = [
  "Interaction, allergy and contraindication checks in one conversation",
  "Every clinical answer is grounded, and marked when it isn't",
  "Emergency symptoms are caught by a fixed rule, never guessed by the model",
];

/**
 * Build Plan V2.0.6 — the multi-screen CRUD flow (Patients, Drugs, History,
 * Deleted, Bulk Import) is removed: per
 * `docs/v2-conversational-assistant/03-ux-product-design.md`, "There is
 * exactly one top-level entry point now: SCR-010 (Chat Page)". Their backend
 * routes stay mounted (harmless, authenticated, no screen calls them — see
 * `05-system-architecture.md` §4) in case anything needs them directly; only
 * the UI's reachability changes here.
 */
export function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [checking, setChecking] = useState(true);

  // Restore an existing session from the cookie, and drop back to the login
  // screen whenever the API says the session has ended.
  useEffect(() => {
    // Earlier versions kept the token in localStorage; remove any leftovers.
    try {
      for (const key of ["disa_token", "disa_role", "disa_username"]) localStorage.removeItem(key);
    } catch {
      // storage unavailable (private mode etc.) — nothing to clean up
    }
    api.setUnauthorizedHandler(() => setSession(null));
    api
      .getSession()
      .then((info) => setSession({ username: info.username, role: info.role, token: "" }))
      .catch(() => setSession(null))
      .finally(() => setChecking(false));
    return () => api.setUnauthorizedHandler(undefined);
  }, []);

  async function handleAuthenticated(response: AuthResponse) {
    try {
      // Did the browser keep the HttpOnly cookie? Then forget the body token.
      const info = await api.getSession();
      setSession({ username: info.username, role: info.role, token: "" });
    } catch {
      setSession({ username: response.username, role: response.role, token: response.token });
    }
  }

  async function handleLogout() {
    const token = session?.token;
    setSession(null);
    await api.logout(token).catch(() => undefined);
  }

  if (checking) {
    return <div className="auth-shell" aria-busy="true" />;
  }

  if (!session) {
    return (
      <div className="auth-shell">
        <div className="auth-panel-brand">
          <div className="auth-brand">
            <div className="app-brand-mark">DI</div>
            <span style={{ fontWeight: 600, fontSize: "var(--font-size-sm)", lineHeight: 1.3 }}>
              Drug Interaction<br />Safety Assistant
            </span>
          </div>

          <div>
            <h1 className="auth-headline">Know what's risky before you take it.</h1>
            <ul className="auth-feature-list">
              {AUTH_FEATURES.map((feature) => (
                <li key={feature} className="auth-feature-item">
                  <IconCheck size={16} />
                  <span>{feature}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="auth-footnote">Not a substitute for professional medical advice.</div>
        </div>

        <div className="auth-panel-form">
          <div className="auth-card">
            <AuthForm onAuthenticated={handleAuthenticated} />
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="app-shell">
      <ChatPage token={session.token} username={session.username} role={session.role} onLogout={handleLogout} />
    </div>
  );
}
