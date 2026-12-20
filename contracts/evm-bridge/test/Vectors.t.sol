// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {BridgeTest} from "./utils/BridgeTest.sol";
import {vm} from "./utils/Vm.sol";

/// @notice Checks the contract against packages/config/vectors/bridge.json, written by the Go test of x/bridge.
contract VectorsTest is BridgeTest {
    string internal json;

    function setUp() public override {
        super.setUp();
        json = vm.readFile(string.concat(vm.projectRoot(), "/../../packages/config/vectors/bridge.json"));
    }

    function _key(string memory list, uint256 i, string memory field) internal pure returns (string memory) {
        return string.concat(".", list, "[", vm.toString(i), "]", bytes(field).length > 0 ? "." : "", field);
    }

    function test_VectorDomainMatches() public view {
        vm.assertEq(vm.parseJsonString(json, ".domain"), bridge.domain(), "domain");
    }

    function test_EvmReleaseVectors() public view {
        uint256 n;
        for (uint256 i; vm.keyExistsJson(json, _key("evm", i, "")); ++i) {
            bytes32 digest = bridge.hashRelease(
                vm.parseJsonUint(json, _key("evm", i, "chainId")),
                vm.parseJsonAddress(json, _key("evm", i, "bridge")),
                vm.parseJsonUint(json, _key("evm", i, "outboundId")),
                vm.parseJsonAddress(json, _key("evm", i, "token")),
                vm.parseJsonAddress(json, _key("evm", i, "recipient")),
                vm.parseJsonUint(json, _key("evm", i, "amount"))
            );
            string memory name = vm.parseJsonString(json, _key("evm", i, "name"));
            vm.assertEq(digest, vm.parseJsonBytes32(json, _key("evm", i, "digestHex")), name);
            bytes32 ethHash = keccak256(abi.encodePacked("\x19Ethereum Signed Message:\n32", digest));
            vm.assertEq(ethHash, vm.parseJsonBytes32(json, _key("evm", i, "ethSignedHashHex")), name);
            for (uint256 j; j < 3; ++j) {
                string memory sk = string.concat(_key("evm", i, "signatures"), "[", vm.toString(j), "]");
                bytes memory sig = vm.parseJsonBytes(json, string.concat(sk, ".signatureHex"));
                (address got, ECDSA.RecoverError err,) = ECDSA.tryRecover(ethHash, sig);
                vm.assertTrue(err == ECDSA.RecoverError.NoError, name);
                vm.assertEq(got, vm.parseJsonAddress(json, string.concat(sk, ".signer")), name);
                vm.assertEq(got, vm.addr(uint256(vm.parseJsonBytes32(json, string.concat(sk, ".privKeyHex")))), name);
            }
            ++n;
        }
        vm.assertTrue(n >= 5, "evm vectors");
    }

    function test_RecipientVectors() public view {
        uint256 n;
        for (uint256 i; vm.keyExistsJson(json, _key("recipients", i, "")); ++i) {
            string memory addr = vm.parseJsonString(json, _key("recipients", i, "address"));
            bool valid = vm.parseJsonBool(json, _key("recipients", i, "valid"));
            vm.assertEq(bridge.isValidRecipient(addr), valid, vm.parseJsonString(json, _key("recipients", i, "name")));
            ++n;
        }
        vm.assertTrue(n >= 10, "recipient vectors");
    }
}
