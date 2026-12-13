import { DeployFunction } from "hardhat-deploy/types";
import { HardhatRuntimeEnvironment } from "hardhat/types";

const func: DeployFunction = async function (hre: HardhatRuntimeEnvironment) {
  const { deployer } = await hre.getNamedAccounts();
  const deployed = await hre.deployments.deploy("HiddenRanks", { from: deployer, log: true });
  console.log(`HiddenRanks contract: `, deployed.address);
};
export default func;
func.id = "deploy_hiddenRanks";
func.tags = ["HiddenRanks"];
