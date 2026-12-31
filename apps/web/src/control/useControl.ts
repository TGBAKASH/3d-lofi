import { useEffect, useRef, useState } from "react";
import type { Action, ControlCommand, ControlSnapshot } from "../../../../packages/policy/src/mandate.ts";

export type CommandDraft = Omit<Extract<ControlCommand, {action:"submit"}>, "key" | "policy"> |
  {action:Action; id:string; version:number; note:string};

type Access = { practice?:string; token?:string };
type View = { data?: ControlSnapshot; error: string; needsKey: boolean; busy: boolean; legacyApi?: boolean };
const initial: View = { error:"", needsKey:false, busy:true };

// Never persist operator tokens, put them in URLs, or forward them to a
// redirect. Each component lifetime starts with unauthenticated discovery.
export function useControl() {
  const [view, setView] = useState<View>(initial);
  const access = useRef<Access>({});
  const active = useRef<AbortController | null>(null);
  const retry = useRef<{ payload:string; key:string } | null>(null);
  const connected = useRef(false);
  const mounted = useRef(false);

  async function update(cmd?: CommandDraft, background = false): Promise<boolean> {
    const actor = access.current;
    if (!mounted.current || (background && active.current)) return false;
    if (cmd && (!view.data || view.busy || !connected.current)) return false;
    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    if (!background) setView(v => ({ ...v, busy:true, error:"" }));
    try {
      const headers: Record<string,string> = {};
      if (actor.token) headers.authorization = "Bearer " + actor.token;
      if (actor.practice) headers["x-citadel-practice"] = actor.practice;
      let body: string | undefined;
      if (cmd) {
        const terms = { ...cmd, policy:view.data!.mandate.version };
        const payload = JSON.stringify(terms);
        // A dropped response can hide a successful commit. Sending the same
        // action again must use the original retry key and exact version.
        if (retry.current?.payload !== payload) retry.current = { payload, key:crypto.randomUUID() };
        body = JSON.stringify({ ...terms, key:retry.current.key });
        headers["content-type"] = "application/json";
      }
      const res = await fetch("/api/control", {
        headers, body, method:cmd ? "POST" : "GET", cache:"no-store", redirect:"error",
        credentials:"omit", signal:AbortSignal.any([controller.signal, AbortSignal.timeout(9000)]),
      });
      if (controller.signal.aborted) return false;
      if (!cmd && res.status === 404) {
        connected.current = false;
        access.current = {};
        retry.current = null;
        setView({ ...initial, busy:false, legacyApi:true,
          error:"This API does not provide the approval queue. Start the matching Citadel API or use the isolated practice preview." });
        return false;
      }
      const result = await res.json();
      if (controller.signal.aborted) return false;
      if (res.status === 401 || (result.mode === "team" && result.signInRequired === true)) {
        access.current = {};
        retry.current = null;
        connected.current = false;
        setView({ ...initial, busy:false, needsKey:true, error:res.ok ? "" : "Sign in with a valid operator token." });
        return false;
      }
      if (cmd && res.status >= 400 && res.status < 500 && typeof result.error === "string") {
        retry.current = null;
        setView(v => ({ ...v, busy:false, error:result.error }));
        return false;
      }
      if (!res.ok || result.authorizesExecution !== false || !result.actor?.id ||
          !result.mandate?.version || !Number.isSafeInteger(result.now) ||
          !Array.isArray(result.payments) || !Array.isArray(result.events) ||
          (actor.token ? result.mode !== "team" || result.actors !== undefined :
            result.mode !== "practice" || !Array.isArray(result.actors) ||
              (actor.practice && actor.practice !== result.actor.id))) throw new Error();
      const data: ControlSnapshot = result;
      const held = data.payments.reduce((sum, p) =>
        p.status === "pending" || p.status === "approved" ? sum + BigInt(p.amount) : sum, 0n);
      if (held.toString() !== data.held || held > BigInt(data.mandate.limit)) throw new Error();
      if (data.mode === "practice") access.current = { practice:data.actor.id };
      if (cmd) retry.current = null;
      connected.current = true;
      setView(v => ({data, error:background ? v.error : "", needsKey:false, busy:false}));
      return true;
    } catch {
      if (controller.signal.aborted) return false;
      connected.current = false;
      setView({ ...initial, busy:false, needsKey:!!actor.token,
        error:cmd ? "No confirmation received. Refresh the queue and check the payment before trying again." :
          "Could not verify the approval queue. Check the local Citadel API and refresh." });
      if (actor.token) access.current = {};
      return false;
    } finally {
      if (active.current === controller) active.current = null;
    }
  }
  useEffect(() => {
    mounted.current = true;
    void update();
    const sync = () => {
      if (connected.current && !document.hidden) void update(undefined, true);
    };
    const timer = window.setInterval(sync, 15_000);
    document.addEventListener("visibilitychange", sync);
    return () => {
      mounted.current = false;
      access.current = {};
      active.current?.abort();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", sync);
    };
  }, []);

  function switchIdentity(next: Access) {
    active.current?.abort();
    retry.current = null;
    connected.current = false;
    access.current = next;
    setView(initial);
    void update();
  }
  return {
    ...view, execute:(cmd: CommandDraft) => update(cmd),
    refresh:() => { void update(); },
    switchActor:(id: string) => {
      if (view.data?.mode === "practice" && view.data.actors?.some(a => a.id === id)) switchIdentity({practice:id});
    },
    login:(token: string) => {
      if (!view.needsKey) return;
      if (!window.isSecureContext || !/^[a-f0-9]{64}$/.test(token)) {
        setView({...initial, needsKey:true, busy:false, error:"Use a secure connection and your 64-character operator token."});
        return;
      }
      switchIdentity({token});
    },
    logout:() => switchIdentity({}),
  };
}
