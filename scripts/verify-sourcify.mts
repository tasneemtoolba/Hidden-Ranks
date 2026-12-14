/**
 * Verifies the Sepolia deployment of HiddenRanks on Sourcify (API v2, no key needed).
 * hardhat-verify still calls the removed v1 API, so this sends the exact compiler input
 * that hardhat-deploy recorded.
 *
 *   npx tsx scripts/verify-sourcify.mts
 */
import { readFileSync } from "node:fs";

const SOURCIFY = "https://sourcify.dev/server";
const CHAIN_ID = 11155111;
const CONTRACT = "contracts/HiddenRanks.sol:HiddenRanks";

const deployment = JSON.parse(readFileSync("deployments/sepolia/HiddenRanks.json", "utf8"));
const stdJsonInput = JSON.parse(
  readFileSync(`deployments/sepolia/solcInputs/${deployment.solcInputHash}.json`, "utf8"),
);
const compilerVersion: string = JSON.parse(deployment.metadata).compiler.version;
const headers = { "content-type": "application/json", "user-agent": "hidden-ranks-verify/1.0" };

async function main() {
  const res = await fetch(`${SOURCIFY}/v2/verify/${CHAIN_ID}/${deployment.address}`, {
    method: "POST",
    headers,
    body: JSON.stringify({ stdJsonInput, compilerVersion, contractIdentifier: CONTRACT }),
  });
  const body = await res.json();
  if (res.status === 409) return console.log(`Already verified: ${deployment.address}`);
  if (!res.ok) throw new Error(`Sourcify ${res.status}: ${JSON.stringify(body)}`);

  for (let i = 0; i < 60; i++) {
    await new Promise((r) => setTimeout(r, 3000));
    const job = await (await fetch(`${SOURCIFY}/v2/verify/${body.verificationId}`, { headers })).json();
    if (!job.isJobCompleted) continue;
    if (job.error) throw new Error(`Verification failed: ${JSON.stringify(job.error)}`);
    console.log(`Verified (${job.contract.match}): https://repo.sourcify.dev/${CHAIN_ID}/${deployment.address}`);
    return;
  }
  throw new Error("Sourcify verification timed out");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
