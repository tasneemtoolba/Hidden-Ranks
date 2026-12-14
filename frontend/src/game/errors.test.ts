import { describe, expect, it } from "vitest";
import { ChainMismatchError, InsufficientFundsError, UserRejectedRequestError } from "viem";
import { sepolia } from "viem/chains";
import { CANCELLED, NOT_SYNCED, NO_GAS, WRONG_CHAIN, prettyError } from "./errors";

describe("prettyError", () => {
  it("reports a rejected transaction as cancelled", () => {
    expect(prettyError(new UserRejectedRequestError(new Error("User rejected the request.")))).toBe(CANCELLED);
  });

  it("finds a 4001 wallet error anywhere in the cause chain", () => {
    const wallet = Object.assign(new Error("User denied transaction signature"), { code: 4001 });
    expect(prettyError(new Error("send failed", { cause: wallet }))).toBe(CANCELLED);
  });

  it("explains missing gas money", () => {
    expect(prettyError(new InsufficientFundsError())).toBe(NO_GAS);
    expect(prettyError(new Error("insufficient funds for gas * price + value"))).toBe(NO_GAS);
  });

  it("asks to switch networks on a chain mismatch", () => {
    expect(prettyError(new ChainMismatchError({ chain: sepolia, currentChainId: 1 }))).toBe(WRONG_CHAIN);
  });

  it("explains the ACL sync lag right after a commit", () => {
    const relayer = new Error("Account 0xe1eD is not entitled to decrypt encrypted value 0xe186");
    expect(prettyError(new Error("user decryption failed", { cause: relayer }))).toBe(NOT_SYNCED);
  });

  it("passes other errors through", () => {
    expect(prettyError(new Error("BadStatus"))).toBe("BadStatus");
    expect(prettyError("plain")).toBe("plain");
  });
});
