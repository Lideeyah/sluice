import { useEffect, useState } from "react";
import { NavLink, Outlet, useLocation } from "react-router";
import { api, problemFrom, type ApiProblem } from "../api.js";
import { useOverview } from "../overview.js";
import { grouped, middle } from "../words.js";
import { Copy } from "./basics.js";
import { Mark } from "./Mark.js";

const PAGES = [
  ["/", "Compose"],
  ["/queue", "Queue"],
  ["/integrate", "Integrate"],
  ["/evidence", "Evidence"],
] as const;

function useTheme() {
  const [dark, setDark] = useState(() => document.documentElement.dataset["theme"] === "dark");
  useEffect(() => {
    if (dark) document.documentElement.dataset["theme"] = "dark";
    else delete document.documentElement.dataset["theme"];
    localStorage.setItem("sluice-theme", dark ? "dark" : "light");
  }, [dark]);
  return [dark, () => setDark((value) => !value)] as const;
}

export function Frame() {
  const { pathname } = useLocation();
  const { overview, refresh } = useOverview();
  const [dark, toggleTheme] = useTheme();
  const [adding, setAdding] = useState(false);
  const [failed, setFailed] = useState<ApiProblem>();

  useEffect(() => {
    const name = PAGES.find(([path]) => path === pathname)?.[1];
    document.title = name ? `${name} · Sluice` : "Sluice";
  }, [pathname]);

  const addFunds = async () => {
    setAdding(true);
    setFailed(undefined);
    try {
      await api.topUp();
      await refresh();
    } catch (error) {
      setFailed(problemFrom(error));
    } finally {
      setAdding(false);
    }
  };

  return (
    <div className="frame">
      <a className="skip t-label" href="#main">
        Skip to content
      </a>
      <header className="rail">
        <NavLink className="brand" to="/" aria-label="Sluice home">
          <Mark size={24} scene="console" />
          <span className="brand__name">sluice</span>
        </NavLink>
        <nav className="nav" aria-label="Main">
          {PAGES.map(([path, name]) => (
            <NavLink key={path} className="t-label" to={path} end>
              {name}
            </NavLink>
          ))}
        </nav>
        <section className="operator" aria-label="Paying account">
          {overview && (
            <>
              <div>
                <p className="t-label">Paying account</p>
                <p className="muted t-label">{overview.network.name}</p>
              </div>
              <div className="chip__address">
                <a className="t-data" href={overview.operator.explorerUrl} target="_blank" rel="noreferrer" title={overview.operator.address}>
                  {middle(overview.operator.address)}
                  <span className="sr-only"> (opens a public explorer)</span>
                </a>
                <Copy value={overview.operator.address} label="paying account address" />
              </div>
              <dl className="operator__balances">
                {overview.assets.map((asset) => (
                  <div key={asset.ref}>
                    <dt className="t-label muted">{asset.code}</dt>
                    <dd className="t-data">{asset.balance === null ? "not ready" : grouped(shorten(asset.balance))}</dd>
                  </div>
                ))}
              </dl>
            </>
          )}
          <div className="operator__actions">
            <button type="button" className="button button--small" disabled={adding || overview?.setup.status !== "ready"} onClick={() => void addFunds()}>
              {adding ? "Adding funds" : "Add funds"}
            </button>
            <button type="button" className="button button--small" onClick={toggleTheme}>
              {dark ? "Light" : "Dark"}
            </button>
          </div>
          <p className="t-label" role="status">
            {failed && `${failed.message} ${failed.action}`}
          </p>
        </section>
      </header>
      <main className="main" id="main" tabIndex={-1}>
        <Outlet />
      </main>
    </div>
  );
}

/** Two decimals is enough for a balance at a glance; the exact figure is on the explorer. */
function shorten(balance: string): string {
  const [whole = "0", fraction = ""] = balance.split(".");
  return `${whole}.${fraction.slice(0, 2).padEnd(2, "0")}`;
}
