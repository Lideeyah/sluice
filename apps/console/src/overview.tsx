import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api, problemFrom, type ApiProblem, type Overview } from "./api.js";

interface Value {
  overview: Overview | undefined;
  problem: ApiProblem | undefined;
  refresh: () => Promise<void>;
  /** Called with a receipt in hand, so nothing waits for the next reading to know it. */
  noteSettled: () => void;
}

const Context = createContext<Value | undefined>(undefined);

/** The operator account, shared by the rail and the pages. */
export function OverviewProvider({ children }: { children: ReactNode }) {
  const [overview, setOverview] = useState<Overview>();
  const [problem, setProblem] = useState<ApiProblem>();

  const [hasSettled, setHasSettled] = useState(false);
  const noteSettled = useCallback(() => setHasSettled(true), []);

  // Readings overlap: one on a timer, one after each payment. An answer that
  // was asked for earlier must not replace a later one, or old balances return.
  const asked = useRef(0);
  const shown = useRef(0);
  const refresh = useCallback(async () => {
    const turn = ++asked.current;
    const newest = () => {
      if (turn < shown.current) return false;
      shown.current = turn;
      return true;
    };
    try {
      const latest = await api.overview();
      if (!newest()) return;
      setOverview(latest);
      setProblem(undefined);
    } catch (error) {
      if (newest()) setProblem(problemFrom(error));
    }
  }, []);

  const settled = overview?.setup.status === "ready" && problem === undefined;
  useEffect(() => {
    let timer: number;
    let stopped = false;
    const next = async () => {
      await refresh();
      if (!stopped) timer = window.setTimeout(() => void next(), settled ? 15_000 : 1_500);
    };
    void next();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [refresh, settled]);

  const value = useMemo(
    () => ({
      overview: overview && { ...overview, hasSettled: overview.hasSettled || hasSettled },
      problem,
      refresh,
      noteSettled,
    }),
    [overview, hasSettled, problem, refresh, noteSettled],
  );
  return <Context value={value}>{children}</Context>;
}

export function useOverview(): Value {
  const value = useContext(Context);
  if (!value) throw new Error("useOverview needs an OverviewProvider");
  return value;
}
