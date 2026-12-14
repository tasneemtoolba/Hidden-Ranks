import { NO_GAS } from "../game/errors";

const FAUCET = "https://cloud.google.com/application/web3/faucet/ethereum/sepolia";

/** An error line; the "needs Sepolia ETH" message also links to a faucet. */
export function ErrorNote({ message, small }: { message: string | null | undefined; small?: boolean }) {
  if (!message) return null;
  return (
    <p className={small ? "tiny error" : "notice notice--error"} role="alert">
      {message}
      {message === NO_GAS && (
        <>
          {" "}
          <a href={FAUCET} target="_blank" rel="noreferrer">
            Get Sepolia ETH from a faucet
          </a>
        </>
      )}
    </p>
  );
}
