import {
  BaseError,
  ChainMismatchError,
  ContractFunctionRevertedError,
  InsufficientFundsError,
  UserRejectedRequestError,
} from "viem";

export const CANCELLED = "Transaction cancelled in your wallet. Try again.";
export const NO_GAS = "This account needs Sepolia ETH for gas.";
export const WRONG_CHAIN = "Your wallet is on another network. Switch to Sepolia.";
export const NOT_SYNCED = "Zama is still syncing your decryption rights from Sepolia. Retrying…";

/** Every error and its causes (viem errors, wallet RPC errors, SDK errors). */
function* chain(e: unknown): Generator<unknown> {
  for (let cur = e, depth = 0; cur && depth < 10; cur = (cur as { cause?: unknown }).cause, depth++) yield cur;
}

const has = (e: unknown, test: (err: unknown) => boolean) => [...chain(e)].some(test);
const text = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** Turns wallet, viem and contract errors into one readable line (the custom error name for reverts). */
export function prettyError(e: unknown): string {
  if (has(e, (err) => err instanceof UserRejectedRequestError || (err as { code?: unknown })?.code === 4001))
    return CANCELLED;
  if (has(e, (err) => err instanceof InsufficientFundsError || /insufficient funds/i.test(text(err)))) return NO_GAS;
  if (has(e, (err) => err instanceof ChainMismatchError)) return WRONG_CHAIN;
  if (has(e, (err) => /not entitled to decrypt/i.test(text(err)))) return NOT_SYNCED;
  if (e instanceof BaseError) {
    const revert = e.walk((err) => err instanceof ContractFunctionRevertedError);
    if (revert instanceof ContractFunctionRevertedError && revert.data?.errorName) return revert.data.errorName;
    return e.shortMessage;
  }
  return text(e);
}
