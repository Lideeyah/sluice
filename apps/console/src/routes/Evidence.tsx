import { useEffect, useState, type CSSProperties } from "react";
import { api, problemFrom, type ApiProblem, type Proof } from "../api.js";
import { AddressChip } from "../components/AddressChip.js";
import { Badge, Code, Disclosure, Hash, Loading } from "../components/basics.js";
import { Mark } from "../components/Mark.js";
import { ProblemNote } from "../components/ProblemNote.js";
import { grouped, when } from "../words.js";

export function Evidence() {
  const [proofs, setProofs] = useState<Proof[]>();
  const [outside, setOutside] = useState<Proof[]>([]);
  const [problem, setProblem] = useState<ApiProblem>();

  useEffect(() => {
    const load = () =>
      api.evidence().then(
        (found) => {
          const ours = Object.values(found.contracts);
          const isOutside = ({ destination }: Proof) => destination.class.endsWith("contract") && !ours.includes(destination.base);
          setOutside(found.proofs.filter(isOutside));
          setProofs(found.proofs.filter((proof) => !isOutside(proof)));
          setProblem(undefined);
        },
        (error: unknown) => setProblem(problemFrom(error)),
      );
    void load();
    const timer = setInterval(() => void load(), 5_000);
    return () => clearInterval(timer);
  }, []);

  return (
    <div className="content content--reading">
      <Mark size={64} scene="evidence" />
      <h1 className="t-display enter">Withdrawals the public ledger confirms</h1>
      <p className="enter" style={{ "--i": 1 } as CSSProperties}>
        Each entry is a transfer this installation sent on {"Stellar's"} public test network. The reference opens an explorer run
        by someone else, where the amount, the destination and the customer number can be checked without trusting this page.
      </p>
      {problem && (
        <section className="panel" role="alert">
          <ProblemNote problem={problem} />
        </section>
      )}
      {!proofs && !problem && (
        <section className="panel">
          <Loading label="Loading evidence" />
          <p className="muted">Reading confirmed transfers.</p>
        </section>
      )}
      {proofs?.length === 0 && outside.length === 0 && <p className="muted">Nothing has been confirmed yet. Send a withdrawal and it will appear here.</p>}
      {outside.length > 0 && (
        <>
          <h2 className="t-title">Paid into contracts this installation did not deploy</h2>
          {outside.map((proof, index) => (
            <ProofBlock key={proof.hash} proof={proof} index={Math.min(index, 8) + 2} />
          ))}
          {proofs && proofs.length > 0 && <h2 className="t-title">Paid to this installation&apos;s own contracts, and to accounts</h2>}
        </>
      )}
      {proofs?.map((proof, index) => (
        <ProofBlock key={proof.hash} proof={proof} index={Math.min(index, 8) + 2} />
      ))}
    </div>
  );
}

function ProofBlock({ proof, index }: { proof: Proof; index: number }) {
  return (
    <article className="proof enter" style={{ "--i": index } as CSSProperties} data-testid="proof">
      <p>{proof.claim}</p>
      <AddressChip address={proof.destination.address} class={proof.destination.class} id={proof.destination.id} />
      <dl className="facts">
        <div>
          <dt className="t-label">Reference</dt>
          <dd>
            <Hash hash={proof.hash} url={proof.explorerUrl} />
          </dd>
        </div>
        <div>
          <dt className="t-label">Amount</dt>
          <dd className="t-data">
            {grouped(proof.amount)} {proof.asset.code}
          </dd>
        </div>
        <div>
          <dt className="t-label">Ledger</dt>
          <dd>
            <span className="t-data">{proof.ledger}</span>
            <span className="muted">{when(proof.closedAt)}</span>
          </dd>
        </div>
        {proof.toMuxedId !== null && (
          <div>
            <dt className="t-label">Recorded id</dt>
            <dd className="t-data">to_muxed_id: {proof.toMuxedId}</dd>
          </div>
        )}
        {proof.credit?.hash && proof.credit.explorerUrl && (
          <div>
            <dt className="t-label">Credited in</dt>
            <dd>
              <Hash hash={proof.credit.hash} url={proof.credit.explorerUrl} label="vault reference" />
            </dd>
          </div>
        )}
      </dl>
      <Disclosure label="Full ledger record">
        <Code label="ledger record" tall>
          {JSON.stringify(proof.event, null, 2)}
        </Code>
      </Disclosure>
      {proof.dryRun && (
        <div className="proof__simulated">
          <Badge>Simulated, not submitted</Badge>
          <p className="t-label muted">The dry run before this transfer predicted a fee of at most {proof.dryRun.fee} XLM.</p>
        </div>
      )}
    </article>
  );
}
