// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {DegenBridge} from "../src/DegenBridge.sol";
import {TestToken} from "../src/TestToken.sol";
import {console, vm} from "../test/utils/Vm.sol";

/// @notice Deploys DegenBridge for one EVM network of packages/config/bridge.json and registers its assets.
///
/// Env (SETUP.md): DEPLOYER_PRIVATE_KEY, BRIDGE_ENV (local | devnet | testnet), BRIDGE_CHAIN (bridge.json chain id,
/// e.g. base-sepolia), BRIDGE_GUARDIAN, BRIDGE_ATTESTERS (comma-separated EVM signers), BRIDGE_THRESHOLD and an
/// optional BRIDGE_ADMIN (defaults to the deployer; another admin must call acceptOwnership()).
///
/// On BRIDGE_ENV=local the script also deploys the TEST ONLY token first, so with anvil account 0 on a fresh node the
/// token and the bridge land on the fixed addresses of bridge.json (nonces 0 and 1). The domain and the recipient
/// prefix come from chain.json: nothing network-specific is hard-coded here.
contract Deploy {
    struct Ctx {
        string env;
        string chainId;
        string bridgeJson;
        string base;
        address deployer;
    }

    function run() external returns (DegenBridge bridge) {
        uint256 pk = vm.envUint("DEPLOYER_PRIVATE_KEY");
        Ctx memory c;
        c.env = vm.envString("BRIDGE_ENV");
        c.chainId = vm.envString("BRIDGE_CHAIN");
        c.deployer = vm.addr(pk);
        string memory root = vm.projectRoot();
        string memory chainJson = vm.readFile(string.concat(root, "/../../packages/config/chain.json"));
        c.bridgeJson = vm.readFile(string.concat(root, "/../../packages/config/bridge.json"));
        c.base = string.concat(".networks.", c.env);

        string memory domain = string.concat(_upper(vm.parseJsonString(chainJson, ".codename")), "_BRIDGE_V1");
        string memory prefix = vm.parseJsonString(chainJson, ".bech32Prefix");
        address admin = vm.envOr("BRIDGE_ADMIN", c.deployer);
        address guardian = vm.envOr("BRIDGE_GUARDIAN", address(0));
        address[] memory attesters = vm.envAddress("BRIDGE_ATTESTERS", ",");
        uint256 threshold = vm.envUint("BRIDGE_THRESHOLD");
        bool local = keccak256(bytes(c.env)) == keccak256("local");

        vm.startBroadcast(pk);
        if (local) _deployLocalTokens(c);
        bridge = new DegenBridge(domain, prefix, c.deployer, guardian, attesters, threshold);
        _registerAssets(c, bridge);
        if (admin != c.deployer) bridge.transferOwnership(admin);
        vm.stopBroadcast();

        uint256 ci = _chainIndex(c);
        string memory key = string.concat(c.base, ".chains[", vm.toString(ci), "].bridgeAddress");
        if (local) {
            address fixedAddr = vm.parseJsonAddress(c.bridgeJson, key);
            require(address(bridge) == fixedAddr, "local bridge address differs from bridge.json: use a fresh anvil");
        }
        console.log("DegenBridge", address(bridge));
        console.log("domain", domain);
        console.log("owner (pending if different)", admin);
        console.log("set bridgeAddress in packages/config/bridge.json at", key);
    }

    function _deployLocalTokens(Ctx memory c) private {
        for (uint256 i; _hasAsset(c, i); ++i) {
            string memory a = _asset(c, i);
            if (!_onChain(c, a)) continue;
            address token = vm.parseJsonAddress(c.bridgeJson, string.concat(a, ".address"));
            if (token == address(0)) continue;
            TestToken t = new TestToken(
                vm.parseJsonString(c.bridgeJson, string.concat(a, ".name")),
                vm.parseJsonString(c.bridgeJson, string.concat(a, ".symbol")),
                uint8(vm.parseJsonUint(c.bridgeJson, string.concat(a, ".decimals"))),
                c.deployer
            );
            require(address(t) == token, "local token address differs from bridge.json: use a fresh anvil");
        }
    }

    function _registerAssets(Ctx memory c, DegenBridge bridge) private {
        uint256 n;
        for (uint256 i; _hasAsset(c, i); ++i) {
            string memory a = _asset(c, i);
            if (!_onChain(c, a)) continue;
            bridge.setAsset(
                vm.parseJsonAddress(c.bridgeJson, string.concat(a, ".address")),
                true,
                vm.parseJsonUint(c.bridgeJson, string.concat(a, ".minAmount")),
                vm.parseJsonUint(c.bridgeJson, string.concat(a, ".maxPerTx")),
                vm.parseJsonUint(c.bridgeJson, string.concat(a, ".dailyLimit"))
            );
            ++n;
        }
        require(n > 0, "no assets for BRIDGE_CHAIN in bridge.json");
    }

    function _chainIndex(Ctx memory c) private view returns (uint256) {
        for (uint256 i; vm.keyExistsJson(c.bridgeJson, string.concat(c.base, ".chains[", vm.toString(i), "]")); ++i) {
            string memory id =
                vm.parseJsonString(c.bridgeJson, string.concat(c.base, ".chains[", vm.toString(i), "].id"));
            if (keccak256(bytes(id)) == keccak256(bytes(c.chainId))) return i;
        }
        revert("BRIDGE_CHAIN is not in bridge.json");
    }

    function _asset(Ctx memory c, uint256 i) private pure returns (string memory) {
        return string.concat(c.base, ".assets[", vm.toString(i), "]");
    }

    function _hasAsset(Ctx memory c, uint256 i) private view returns (bool) {
        return vm.keyExistsJson(c.bridgeJson, _asset(c, i));
    }

    function _onChain(Ctx memory c, string memory a) private pure returns (bool) {
        return keccak256(bytes(vm.parseJsonString(c.bridgeJson, string.concat(a, ".chain"))))
            == keccak256(bytes(c.chainId));
    }

    function _upper(string memory s) private pure returns (string memory) {
        bytes memory b = bytes(s);
        for (uint256 i; i < b.length; ++i) {
            if (b[i] >= "a" && b[i] <= "z") b[i] = bytes1(uint8(b[i]) - 32);
        }
        return string(b);
    }
}
