/* oxlint-disable react/set-state-in-effect -- Auth subscription changes the external workspace being loaded. */
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Session } from "@supabase/supabase-js";
import {
  openWorkspace,
  readBoard,
  supabase,
  type CloudConnection,
} from "./client";
export function Account({
  children,
}: {
  children: (
    cloud: CloudConnection | undefined,
    controls: ReactNode,
  ) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [session, setSession] = useState<Session | null>(null);
  const [cloud, setCloud] = useState<CloudConnection>();
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(!!supabase);
  const [failed, setFailed] = useState(false);
  const [workspaces, setWorkspaces] = useState<
    { id: string; name: string; role: string }[]
  >([]);
  async function refreshWorkspaces() {
    const { data, error } = await supabase!.rpc("list_workspaces");
    if (error) setMessage(error.message);
    else setWorkspaces(data || []);
  }
  async function switchWorkspace(id: string) {
    setBusy(true);
    try {
      const snapshot = await readBoard(id);
      setCloud({ userId: session!.user.id, snapshot, selection: Date.now() });
      setOpen(false);
    } catch {
      setMessage("Could not open that workspace. Check your access.");
    } finally {
      setBusy(false);
    }
  }
  const generation = useRef(0);
  useEffect(() => {
    if (!supabase) return;
    let alive = true;
    let request = 0;
    const accept = (next: Session | null) => {
      if (alive) {
        request++;
        setSession(next);
        setLoading(false);
      }
    };
    const subscription = supabase.auth.onAuthStateChange((_event, next) =>
      accept(next),
    );
    const started = request;
    void supabase.auth.getSession().then(({ data, error }) => {
      if (!alive || request !== started) return;
      if (error) setMessage("Could not restore your session");
      accept(data.session);
    });
    return () => {
      alive = false;
      subscription.data.subscription.unsubscribe();
    };
  }, []);
  useEffect(() => {
    const id = ++generation.current;
    if (!session) {
      setCloud(undefined);
      setFailed(false);
      return;
    }
    // Token refresh does not remount the editor or interrupt unsynced changes.
    if (cloud?.userId === session.user.id) return;
    setLoading(true);
    setFailed(false);
    void openWorkspace()
      .then((snapshot) => {
        if (id === generation.current) {
          setCloud({ userId: session.user.id, snapshot });
          setLoading(false);
        }
      })
      .catch(() => {
        if (id === generation.current) {
          setLoading(false);
          setFailed(true);
          setMessage(
            "Could not load your cloud workspace. Check connectivity and database setup.",
          );
        }
      });
  }, [session, cloud?.userId]);
  async function authenticate(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!supabase) return;
    setBusy(true);
    setMessage("");
    const form = new FormData(event.currentTarget);
    const email = String(form.get("email"));
    const password = String(form.get("password"));
    const action = (event.nativeEvent as SubmitEvent).submitter?.getAttribute(
      "value",
    );
    try {
      const { error } =
        action === "signup"
          ? await supabase.auth.signUp({ email, password })
          : await supabase.auth.signInWithPassword({ email, password });
      setMessage(
        error
          ? error.message
          : action === "signup"
            ? "Check your email to confirm your account, then sign in."
            : "Signed in.",
      );
    } catch {
      setMessage("Could not reach the account service. Try again.");
    } finally {
      setBusy(false);
    }
  }
  async function signOut() {
    if (!supabase) return;
    setBusy(true);
    try {
      const { error } = await supabase.auth.signOut();
      if (error) throw error;
      setCloud(undefined);
      setMessage("Signed out. Your original local canvas is unchanged.");
    } catch {
      setMessage("Sign-out failed. Try again.");
    } finally {
      setBusy(false);
    }
  }
  async function deleteAccount() {
    if (
      !supabase ||
      window.prompt(
        "This permanently deletes your account and cloud data. Export first. Type DELETE to continue.",
      ) !== "DELETE"
    )
      return;
    setBusy(true);
    try {
      const { error } = await supabase.functions.invoke("delete-account", {
        method: "POST",
      });
      if (error) throw error;
      const prefix = `untangle.draft.${session?.user.id}.`;
      Object.keys(localStorage)
        .filter((k) => k.startsWith(prefix))
        .forEach((k) => localStorage.removeItem(k));
      await supabase.auth.signOut({ scope: "local" });
      setSession(null);
      setCloud(undefined);
      setMessage("Your account and cloud data were deleted.");
    } catch {
      setMessage(
        "Account deletion failed. Please retry; export is still available.",
      );
    } finally {
      setBusy(false);
    }
  }
  const controls = (
    <button
      className="account-button"
      onClick={() => {
        setOpen(true);
        if (session) void refreshWorkspaces();
      }}
    >
      {cloud ? "Account" : "Cloud sync"}
    </button>
  );
  return (
    <>
      {loading ? (
        <div className="cloud-loading" role="status">
          Opening your workspace…
        </div>
      ) : failed ? (
        <div className="cloud-loading">
          <p>{message}</p>
          <button className="primary" onClick={() => window.location.reload()}>
            Retry
          </button>
          <button onClick={() => void signOut()}>Sign out</button>
        </div>
      ) : (
        children(cloud, controls)
      )}
      {open && (
        <div className="account-backdrop">
          <section
            className="account-panel"
            role="dialog"
            aria-modal="true"
            aria-label="Cloud account"
          >
            <button
              className="close-account"
              onClick={() => setOpen(false)}
              aria-label="Close account"
            >
              ×
            </button>
            <h2>
              {session ? "Your cloud account" : "Keep your ideas together"}
            </h2>
            {!supabase ? (
              <p>
                Cloud sync is not configured yet. Add the Supabase settings
                described in the setup guide. You can keep using this canvas
                locally.
              </p>
            ) : session ? (
              <>
                <p>{session.user.email}</p>
                <h3>Workspaces</h3>
                <p>Switching preserves unsynced edits in this browser.</p>
                {workspaces.map((w) => (
                  <button
                    disabled={busy}
                    key={w.id}
                    onClick={() => void switchWorkspace(w.id)}
                  >
                    {w.name} · {w.role}
                  </button>
                ))}
                <form
                  onSubmit={async (event) => {
                    event.preventDefault();
                    setBusy(true);
                    const token = String(
                      new FormData(event.currentTarget).get("token"),
                    ).trim();
                    const { data, error } = await supabase!.rpc(
                      "accept_workspace_invite",
                      { p_token: token },
                    );
                    if (error) {
                      setMessage(error.message);
                      setBusy(false);
                    } else await switchWorkspace(data);
                  }}
                >
                  <label>
                    Invitation code
                    <input
                      name="token"
                      required
                      placeholder="Paste an invitation code"
                    />
                  </label>
                  <button disabled={busy}>Join workspace</button>
                  <p>
                    Sign in with the verified email address the invitation was
                    sent to.
                  </p>
                </form>
                <p>
                  Your private cloud canvas syncs across devices. Your original
                  browser canvas stays separate.
                </p>
                <button
                  disabled={busy}
                  className="primary"
                  onClick={() => void signOut()}
                >
                  Sign out
                </button>
                <button
                  disabled={busy}
                  className="delete-button"
                  onClick={() => void deleteAccount()}
                >
                  Delete account and cloud data
                </button>
              </>
            ) : (
              <form onSubmit={authenticate}>
                <label>
                  Email
                  <input
                    name="email"
                    type="email"
                    autoComplete="email"
                    required
                  />
                </label>
                <label>
                  Password
                  <input
                    name="password"
                    type="password"
                    minLength={12}
                    autoComplete="current-password"
                    required
                  />
                </label>
                <button
                  className="primary"
                  name="action"
                  value="signin"
                  disabled={busy}
                >
                  Sign in
                </button>
                <button name="action" value="signup" disabled={busy}>
                  Create account
                </button>
                <p>
                  Use at least 12 characters. Email confirmation may be
                  required.
                </p>
              </form>
            )}
            {message && <p role="status">{message}</p>}
          </section>
        </div>
      )}
    </>
  );
}
