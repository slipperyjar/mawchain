package types_test

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"flag"
	"fmt"
	"os"
	"path/filepath"
	"testing"

	sdk "github.com/cosmos/cosmos-sdk/types"
	"github.com/stretchr/testify/require"

	"github.com/slipperyjar/degen-chain/chain/app/params"
	"github.com/slipperyjar/degen-chain/chain/x/nftlaunch/types"
)

// updateVectors regenerates packages/config/vectors/merkle.json (02 §9). Without the flag the
// test compares against the committed file: `make -C chain vectors` passes it.
var updateVectors = flag.Bool("update-vectors", false, "rewrite packages/config/vectors/merkle.json")

var merkleVectorPath = filepath.Join("..", "..", "..", "..", "packages", "config", "vectors", "merkle.json")

// MerkleVector is one tree of merkle.json: {addresses, rootHex, proofs} (02 §9). proofs maps a
// bech32 address to its sibling path, leaf to root, as hex.
type MerkleVector struct {
	Addresses []string            `json:"addresses"`
	RootHex   string              `json:"rootHex"`
	Proofs    map[string][]string `json:"proofs"`
}

// testAddress is a deterministic account address: the first 20 bytes of sha256(label).
func testAddress(label string) string {
	sum := sha256.Sum256([]byte(label))
	return sdk.MustBech32ifyAddressBytes(params.Bech32Prefix, sum[:20])
}

func addresses(tree string, n int) []string {
	out := make([]string, n)
	for i := range out {
		out[i] = testAddress(fmt.Sprintf("merkle-%s-%d", tree, i))
	}
	return out
}

func hexProof(p []types.Hash) []string {
	out := make([]string, len(p))
	for i, h := range p {
		out[i] = hex.EncodeToString(h[:])
	}
	return out
}

// buildMerkleVectors builds 3 trees of 1, 7 and 1000 addresses. The 1- and 7-address trees carry
// proofs for every address; the 1000-address tree for the first, last and every 97th address.
func buildMerkleVectors(t *testing.T) []MerkleVector {
	t.Helper()
	specs := []struct {
		name  string
		size  int
		proof func(i int) bool
	}{
		{"single", 1, func(int) bool { return true }},
		{"seven", 7, func(int) bool { return true }},
		{"thousand", 1000, func(i int) bool { return i == 0 || i == 999 || i%97 == 0 }},
	}
	out := make([]MerkleVector, 0, len(specs))
	for _, s := range specs {
		addrs := addresses(s.name, s.size)
		tree, err := types.NewAllowlistTree(addrs)
		require.NoError(t, err)
		root := tree.Root()
		v := MerkleVector{Addresses: addrs, RootHex: hex.EncodeToString(root[:]), Proofs: map[string][]string{}}
		for i, a := range addrs {
			if !s.proof(i) {
				continue
			}
			p, ok := tree.Proof(types.AllowlistLeaf(a))
			require.True(t, ok)
			require.True(t, types.VerifyProof(root, types.AllowlistLeaf(a), p))
			v.Proofs[a] = hexProof(p)
		}
		out = append(out, v)
	}
	return out
}

func TestMerkleVectors(t *testing.T) {
	vectors := buildMerkleVectors(t)
	bz, err := json.MarshalIndent(vectors, "", "  ")
	require.NoError(t, err)
	bz = append(bz, '\n')

	if *updateVectors {
		require.NoError(t, os.WriteFile(merkleVectorPath, bz, 0o644)) //nolint:gosec // committed vector file
		t.Logf("wrote %d trees to %s", len(vectors), merkleVectorPath)
	}
	committed, err := os.ReadFile(merkleVectorPath)
	require.NoError(t, err, "missing %s: run `make -C chain vectors`", merkleVectorPath)
	require.Equal(t, string(bz), string(committed),
		"merkle.json is stale: run `make -C chain vectors` and commit the result")

	// The committed file verifies with the pure function alone (what the SDK does).
	var parsed []MerkleVector
	require.NoError(t, json.Unmarshal(committed, &parsed))
	require.Len(t, parsed, 3)
	require.Equal(t, []int{1, 7, 1000}, []int{len(parsed[0].Addresses), len(parsed[1].Addresses), len(parsed[2].Addresses)})
	for _, v := range parsed {
		var root types.Hash
		rootBz, err := hex.DecodeString(v.RootHex)
		require.NoError(t, err)
		copy(root[:], rootBz)
		require.NotEmpty(t, v.Proofs)
		for addr, hexes := range v.Proofs {
			proof := make([][]byte, len(hexes))
			for i, h := range hexes {
				proof[i], err = hex.DecodeString(h)
				require.NoError(t, err)
			}
			p, err := types.ProofFromBytes(proof)
			require.NoError(t, err)
			require.Truef(t, types.VerifyProof(root, types.AllowlistLeaf(addr), p), "proof of %s", addr)
		}
	}
}

func TestMerkleSingleLeafRootIsLeaf(t *testing.T) {
	a := testAddress("solo")
	tree, err := types.NewAllowlistTree([]string{a})
	require.NoError(t, err)
	require.Equal(t, types.AllowlistLeaf(a), tree.Root())
	p, ok := tree.Proof(types.AllowlistLeaf(a))
	require.True(t, ok)
	require.Empty(t, p)
}

func TestMerkleLeafPrefix(t *testing.T) {
	require.Equal(t, "degen-allowlist:", types.AllowlistLeafPrefix)
	a := testAddress("prefix")
	require.Equal(t, sha256.Sum256([]byte("degen-allowlist:"+a)), types.AllowlistLeaf(a))
}

func TestMerkleThreeLeavesOddPromotion(t *testing.T) {
	addrs := addresses("three", 3)
	leaves := make([]types.Hash, 3)
	for i, a := range addrs {
		leaves[i] = types.AllowlistLeaf(a)
	}
	tree, err := types.NewMerkleTree(leaves)
	require.NoError(t, err)
	// Sorted leaves l0 < l1 < l2: root = H(H(l0,l1), l2); l2 is promoted unchanged.
	sorted := sortedHashes(leaves)
	require.Equal(t, types.HashPair(types.HashPair(sorted[0], sorted[1]), sorted[2]), tree.Root())
	p, ok := tree.Proof(sorted[2])
	require.True(t, ok)
	require.Equal(t, []types.Hash{types.HashPair(sorted[0], sorted[1])}, p)
}

func TestMerkleOrderAndDuplicatesDoNotMatter(t *testing.T) {
	addrs := addresses("order", 9)
	tree, err := types.NewAllowlistTree(addrs)
	require.NoError(t, err)
	shuffled := append([]string{addrs[8], addrs[3], addrs[3]}, addrs...)
	again, err := types.NewAllowlistTree(shuffled)
	require.NoError(t, err)
	require.Equal(t, tree.Root(), again.Root())
}

func TestMerkleRejects(t *testing.T) {
	addrs := addresses("reject", 7)
	tree, err := types.NewAllowlistTree(addrs)
	require.NoError(t, err)
	root := tree.Root()
	p, ok := tree.Proof(types.AllowlistLeaf(addrs[2]))
	require.True(t, ok)

	// Another address with a valid-looking proof.
	require.False(t, types.VerifyProof(root, types.AllowlistLeaf(testAddress("outsider")), p))
	// Tampered sibling.
	bad := append([]types.Hash{}, p...)
	bad[0][0] ^= 1
	require.False(t, types.VerifyProof(root, types.AllowlistLeaf(addrs[2]), bad))
	// Truncated proof.
	require.False(t, types.VerifyProof(root, types.AllowlistLeaf(addrs[2]), p[:len(p)-1]))
	// Raw address bytes instead of the domain-separated leaf.
	require.False(t, types.VerifyProof(root, sha256.Sum256([]byte(addrs[2])), p))
	// Unknown leaf has no proof.
	_, ok = tree.Proof(types.AllowlistLeaf(testAddress("outsider")))
	require.False(t, ok)

	_, err = types.NewMerkleTree(nil)
	require.Error(t, err)
}

func TestProofFromBytes(t *testing.T) {
	_, err := types.ProofFromBytes([][]byte{make([]byte, 31)})
	require.ErrorIs(t, err, types.ErrNotAllowlisted)
	tooLong := make([][]byte, types.MaxProofLength+1)
	for i := range tooLong {
		tooLong[i] = make([]byte, types.HashLength)
	}
	_, err = types.ProofFromBytes(tooLong)
	require.ErrorIs(t, err, types.ErrNotAllowlisted)
	p, err := types.ProofFromBytes(tooLong[:types.MaxProofLength])
	require.NoError(t, err)
	require.Len(t, p, types.MaxProofLength)
}

func sortedHashes(in []types.Hash) []types.Hash {
	out := append([]types.Hash{}, in...)
	for i := range out {
		for j := i + 1; j < len(out); j++ {
			if string(out[j][:]) < string(out[i][:]) {
				out[i], out[j] = out[j], out[i]
			}
		}
	}
	return out
}
