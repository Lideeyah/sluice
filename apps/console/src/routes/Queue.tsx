import { useCallback, useEffect, useState, type CSSProperties } from "react";
import { Link } from "react-router";
import { api, problemFrom, type ApiProblem, type History, type State, type Withdrawal } from "../api.js";
import { AddressChip } from "../components/AddressChip.js";
import { Badge, Disclosure, Hash, Loading, Select } from "../components/basics.js";
import { ProblemNote } from "../components/ProblemNote.js";
import { Receipt } from "../components/Receipt.js";
import { CloseButton, Sheet } from "../components/Sheet.js";
import { aligned, CLASS_NAME, grouped, shortId, STATE, when } from "../words.js";

const STATES = Object.entries(STATE).map(([value, { label }]) => ({ value, label }));
const CLASSES = Object.entries(CLASS_NAME).map(([value, name]) => ({ value, label: name.charAt(0).toUpperCase() + name.slice(1) }));

export function Queue() {
  const [filter, setFilter] = useState({ state: "", class: "" });
  const [rows, setRows] = useState<Withdrawal[]>();
  const [problem, setProblem] = useState<ApiProblem>();
  const [openId, setOpenId] = useState<string>();

  const load = useCallback(async () => {
    try {
      setRows(await api.withdrawals(filter));
      setProblem(undefined);
    } catch (error) {
      setProblem(problemFrom(error));
    }
  }, [filter]);

  const moving = rows?.some((row) => row.state === "submitting" || row.state === "pending" || row.receipt?.credit?.state === "due");
  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), moving ? 1_000 : 4_000);
    return () => clearInterval(timer);
  }, [load, moving]);

  const filtered = filter.state !== "" || filter.class !== "";
  const open = rows?.find((row) => row.id === openId);

  return (
    <div className="content">
      <h1 className="t-display enter">Queue</h1>
      <div className="filters enter" style={{ "--i": 1 } as CSSProperties}>
        <div className="field">
          <label className="t-label" htmlFor="filter-state">
            Status
          </label>
          <Select
            id="filter-state"
            value={filter.state}
            onChange={(state) => setFilter((current) => ({ ...current, state }))}
            options={[{ value: "", label: "Any status" }, ...STATES]}
          />
        </div>
        <div className="field">
          <label className="t-label" htmlFor="filter-class">
            Address type
          </label>
          <Select
            id="filter-class"
            value={filter.class}
            onChange={(value) => setFilter((current) => ({ ...current, class: value }))}
            options={[{ value: "", label: "Any address type" }, ...CLASSES]}
          />
        </div>
      </div>

      <section className="panel panel--flush enter" style={{ "--i": 2 } as CSSProperties} aria-label="Withdrawals">
        {!rows && !problem && <Loading label="Loading withdrawals" />}
        {problem ? (
          <div className="panel__body">
            <ProblemNote problem={problem} />
          </div>
        ) : rows?.length === 0 ? (
          <div className="panel__body">
            <p className="muted">
              {filtered ? "No withdrawals match these filters." : "No withdrawals yet. They appear here as soon as you do a dry run."}
            </p>
          </div>
        ) : (
          rows && (
            <div className="table-scroll" tabIndex={0} role="region" aria-label="Withdrawal table">
              <table className="table">
                <thead className="t-label">
                  <tr>
                    <th scope="col">Status</th>
                    <th scope="col" className="num">
                      Amount
                    </th>
                    <th scope="col">Asset</th>
                    <th scope="col">Destination</th>
                    <th scope="col">Customer</th>
                    <th scope="col">Reference</th>
                    <th scope="col">
                      <span className="sr-only">Open</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.id} data-tone={STATE[row.state].tone} data-state={row.state}>
                      <td>{STATE[row.state].label}</td>
                      <td className="num t-data">{aligned(row.amount)}</td>
                      <td>{row.asset.code}</td>
                      <td>
                        <AddressChip inline address={row.destination.address} class={row.destination.class} />
                      </td>
                      <td className="t-data" title={row.destination.id ?? undefined}>
                        {row.destination.id && shortId(row.destination.id)}
                      </td>
                      <td>
                        {row.hash && row.explorerUrl && (
                          <Hash hash={row.hash} url={row.explorerUrl} />
                        )}
                      </td>
                      <td>
                        <button type="button" className="text-button" onClick={() => setOpenId(row.id)}>
                          Open
                          <span className="sr-only">
                            {" "}
                            withdrawal of {row.amount} {row.asset.code}
                          </span>
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        )}
      </section>

      {open &&
        (open.receipt ? (
          <Receipt withdrawal={open} onClose={() => setOpenId(undefined)} />
        ) : (
          <Detail withdrawal={open} onClose={() => setOpenId(undefined)} />
        ))}
    </div>
  );
}

const CONTINUES: Partial<Record<State, string>> = {
  planned: "Continue to the dry run",
  simulated: "Continue to sending",
  blocked: "Fix and try again",
  failed: "Try again",
};

function Detail({ withdrawal, onClose }: { withdrawal: Withdrawal; onClose: () => void }) {
  const [history, setHistory] = useState<History>();
  useEffect(() => {
    let current = true;
    void api
      .withdrawal(withdrawal.id)
      .then((reply) => current && setHistory(reply.history))
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [withdrawal.id, withdrawal.updatedAt]);

  const { label, tone } = STATE[withdrawal.state];
  const title = `${grouped(withdrawal.amount)} ${withdrawal.asset.code} to ${CLASS_NAME[withdrawal.destination.class]}`;
  const continues = CONTINUES[withdrawal.state];
  return (
    <Sheet label={title} onClose={onClose}>
      <div className="row row--between">
        <Badge tone={tone}>{label}</Badge>
        <CloseButton onClose={onClose} />
      </div>
      <h2 className="t-title">{title}</h2>
      <AddressChip address={withdrawal.destination.address} class={withdrawal.destination.class} id={withdrawal.destination.id} />
      {withdrawal.problem ? <ProblemNote problem={withdrawal.problem} /> : withdrawal.explanation && <p>{withdrawal.explanation}</p>}
      {withdrawal.hash && withdrawal.explorerUrl && (
        <div className="row row--tight">
          <span className="t-label muted">Reference</span>
          <Hash hash={withdrawal.hash} url={withdrawal.explorerUrl} />
        </div>
      )}
      <Disclosure label="History">
        <ol className="history">
          {history?.events
            .filter((event) => event.to !== null)
            .map((event, index) => (
              <li key={index}>
                <span>{STATE[event.to!].label}</span>
                <span className="t-data muted">{when(event.at)}</span>
              </li>
            ))}
        </ol>
      </Disclosure>
      {continues && (
        <div className="row">
          <Link className="button" to={`/?withdrawal=${withdrawal.id}`}>
            {continues}
          </Link>
        </div>
      )}
    </Sheet>
  );
}
