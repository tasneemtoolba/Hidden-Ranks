import { useEffect, useState } from "react";
import type { Hex } from "viem";
import { PIECES } from "../game/rules";
import { headline } from "../game/story";

/** One side of a fight: my piece (rank known to me) or a hidden one (only its ciphertext handle). */
export interface Side {
  mine: boolean;
  rank?: number;
  handle: Hex;
}

/** A fight from the attack until a few seconds after its outcome is revealed. */
export interface Scene {
  key: string;
  square: string;
  attacker: Side;
  defender: Side;
  iAttacked: boolean | null; // null when spectating
  since: number; // Date.now() when the attack landed
  outcome?: number; // set once Zama's decryption is verified on-chain
  decryptMs?: number;
  sentence?: string; // the plain-English result
}

const STEPS = [
  ["Ranks stay encrypted", "Both pieces are FHE ciphertexts on-chain"],
  ["Compared on ciphertexts", "The contract ran FHE eq / gt / select without seeing either rank"],
  ["Zama decrypts only the outcome", "Threshold decryption by Zama's KMS: no single party holds the key"],
  ["Proof verified on-chain", "The contract checked the KMS signatures, then applied the result"],
] as const;

function Card({ side, role }: { side: Side; role: string }) {
  const known = side.mine && side.rank !== undefined;
  return (
    <div className={`fcard ${side.mine ? "fcard--mine" : "fcard--hidden"}`}>
      <div className="fcard__role">{side.mine ? `you · ${role}` : `them · ${role}`}</div>
      <div className="fcard__face">{known ? PIECES[side.rank!].short : "?"}</div>
      <div className="fcard__name">{known ? PIECES[side.rank!].name : "Hidden rank"}</div>
      <div className="fcard__cipher" aria-hidden>
        <span>{side.handle.slice(2, 26)}</span>
      </div>
      <div className="fcard__lock">🔒 encrypted on-chain</div>
    </div>
  );
}

/** The fight, as Zama sees it: two sealed pieces, the FHE pipeline lighting up, then only the outcome. */
export function FightScene({ scene }: { scene: Scene }) {
  const [now, setNow] = useState(Date.now());
  const done = scene.outcome !== undefined;
  useEffect(() => {
    if (done) return;
    const t = setInterval(() => setNow(Date.now()), 100);
    return () => clearInterval(t);
  }, [done]);

  const elapsed = ((done ? (scene.decryptMs ?? 0) : now - scene.since) / 1000).toFixed(1);
  const active = done ? 4 : 2; // steps 0-1 are done as soon as the attack tx landed
  const head = done ? headline(scene.outcome!, scene.iAttacked) : null;

  return (
    <div className={`scene scene--${head?.tone ?? "pending"}`} role="status" aria-live="assertive">
      <div className="scene__where">⚔ Battle at {scene.square}</div>
      <div className="scene__cards">
        <Card side={scene.attacker} role="attacker" />
        <div className={`scene__vs ${done ? "" : "scene__vs--spin"}`}>{done ? "⚡" : "⚙"}</div>
        <Card side={scene.defender} role="defender" />
      </div>
      <ol className="pipeline">
        {STEPS.map(([title, sub], i) => (
          <li key={title} className={i < active ? "step--done" : i === active ? "step--active" : ""}>
            <span className="step__dot">{i < active ? "✓" : i + 1}</span>
            <span>
              <b>{title}</b>
              {i === 2 && <em> · {elapsed} s</em>}
              <small>{sub}</small>
            </span>
          </li>
        ))}
      </ol>
      {head ? (
        <div className="scene__result">
          <div className="scene__headline">{head.text}</div>
          {scene.sentence && <p>{scene.sentence}</p>}
          <div className="scene__secret">🔒 Neither rank was revealed. Only the outcome.</div>
        </div>
      ) : (
        <div className="scene__result">
          <p className="scene__waiting">Zama's KMS is decrypting the outcome…</p>
        </div>
      )}
    </div>
  );
}
