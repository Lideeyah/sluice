import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { api, problemFrom, type ApiProblem, type Overview } from "./api.js";

interface Value {
  overview: Overview | undefined;
  problem: ApiProblem | undefined;
  refresh: () => Promise<void>;
}

const Context = createContext<Value | undefined>(undefined);

/** The operator account, shared by the rail and the pages. */
export function OverviewProvider({ children }: { children: ReactNode }) {
  const [overview, setOverview] = useState<Overview>();
  const [problem, setProblem] = useState<ApiProblem>();

  const refresh = useCallback(async () => {
    try {
      setOverview(await api.overview());
      setProblem(undefined);
    } catch (error) {
      setProblem(problemFrom(error));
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

  const value = useMemo(() => ({ overview, problem, refresh }), [overview, problem, refresh]);
  return <Context value={value}>{children}</Context>;
}

export function useOverview(): Value {
  const value = useContext(Context);
  if (!value) throw new Error("useOverview needs an OverviewProvider");
  return value;
}
