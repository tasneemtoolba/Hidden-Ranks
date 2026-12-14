import { useAccount, useSwitchChain } from "wagmi";
import { CHAIN } from "../network";
import { WRONG_CHAIN, prettyError } from "../game/errors";

/** Shown while the connected wallet is on another network, with a one-click switch. */
export function NetworkGuard() {
  const { isConnected, chainId } = useAccount();
  const { switchChain, isPending, error } = useSwitchChain();
  if (!isConnected || chainId === CHAIN.id) return null;
  return (
    <div className="notice notice--error notice--action" role="alert">
      <span>{error ? prettyError(error) : WRONG_CHAIN}</span>
      <button
        className="btn btn--brass btn--small"
        onClick={() => switchChain({ chainId: CHAIN.id })}
        disabled={isPending}
      >
        {isPending ? "Switching…" : `Switch to ${CHAIN.name}`}
      </button>
    </div>
  );
}
