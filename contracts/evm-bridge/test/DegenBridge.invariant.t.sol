// SPDX-License-Identifier: MIT
pragma solidity 0.8.30;

import {DegenBridge} from "../src/DegenBridge.sol";
import {TestToken} from "../src/TestToken.sol";
import {BridgeTest} from "./utils/BridgeTest.sol";
import {vm} from "./utils/Vm.sol";

/// @dev Random deposits, releases, replays and pauses driven by the invariant fuzzer.
contract Handler {
    DegenBridge internal immutable bridge;
    TestToken internal immutable usdc;
    BridgeInvariantTest internal immutable t;
    address internal constant USER = address(0xB0B);
    address internal constant GUARDIAN = address(0x6A);

    uint256 public deposited;
    uint256 public releasedTotal;
    uint256 public nextId = 1;
    uint256 public replayAccepted;

    constructor(DegenBridge b, TestToken u, BridgeInvariantTest test) {
        bridge = b;
        usdc = u;
        t = test;
    }

    function deposit(uint256 amount) external {
        amount = 1e6 + (amount % 10_000e6);
        vm.prank(USER);
        try bridge.deposit(address(usdc), amount, "maw1vewsdxxmeraett7ztsaym88jsrv85kzm09u76l") {
            deposited += amount;
        } catch {}
    }

    function release(uint256 amount, address to) external {
        if (to == address(0) || to == address(bridge)) to = address(0xCAFE);
        uint256 locked = deposited - releasedTotal;
        if (locked == 0) return;
        amount = 1 + (amount % locked);
        uint256 id = nextId;
        bytes[] memory s = t.sign(id, address(usdc), to, amount);
        try bridge.release(id, address(usdc), to, amount, s) {
            releasedTotal += amount;
            ++nextId;
        } catch {}
    }

    function replay(uint256 back, address to) external {
        if (nextId == 1) return;
        uint256 id = 1 + (back % (nextId - 1));
        if (to == address(0)) to = address(0xCAFE);
        bytes[] memory s = t.sign(id, address(usdc), to, 1);
        try bridge.release(id, address(usdc), to, 1, s) {
            ++replayAccepted;
        } catch {}
    }

    function togglePause(bool on) external {
        vm.prank(GUARDIAN);
        if (on) {
            try bridge.pause("invariant") {} catch {}
        } else {
            try bridge.unpause() {} catch {}
        }
    }

    function warp(uint32 secs) external {
        vm.warp(block.timestamp + secs);
    }
}

contract BridgeInvariantTest is BridgeTest {
    Handler internal handler;

    function setUp() public override {
        super.setUp();
        handler = new Handler(bridge, usdc, this);
    }

    function targetContracts() public view returns (address[] memory a) {
        a = new address[](1);
        a[0] = address(handler);
    }

    function sign(uint256 id, address token, address to, uint256 amount) external view returns (bytes[] memory) {
        return _signed(id, token, to, amount);
    }

    /// The vault holds exactly what was deposited minus what was released.
    function invariant_VaultMatchesFlows() public view {
        vm.assertEq(
            usdc.balanceOf(address(bridge)), handler.deposited() - handler.releasedTotal(), "vault != deposits - releases"
        );
    }

    /// An outbound id never pays twice.
    function invariant_NoReplay() public view {
        vm.assertEq(handler.replayAccepted(), 0, "replayed release accepted");
    }

    /// Releases within any window never exceed the daily limit.
    function invariant_WindowWithinLimit() public view {
        (, uint192 used) = bridge.releaseWindow(address(usdc));
        vm.assertLe(used, USDC_DAILY, "window over limit");
    }
}
