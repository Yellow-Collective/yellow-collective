import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import test from "node:test";
import { BigNumber, Wallet, providers, utils } from "ethers";
import { Interface, SigningKey as SigningKeyV6 } from "ethers6";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("both WalletConnect query parsers can call the patched URI decoder", () => {
  const require = createRequire(import.meta.url);
  for (const packageName of ["@walletconnect/utils", "@walletconnect/legacy-utils"]) {
    const requireFromWalletConnect = createRequire(require.resolve(packageName));
    const { parse } = requireFromWalletConnect("query-string");
    assert.equal(parse("relay-protocol=irn&label=Yellow%20Collective")["label"], "Yellow Collective");
  }
});

test("Ethers v5 keeps its wallet and signing-key formats with the replacement signer", async () => {
  // Public fixture keys for local unit tests only.
  const privateKey = utils.hexZeroPad("0x01", 32);
  const peerKey = utils.hexZeroPad("0x02", 32);
  const signer = new utils.SigningKey(privateKey);
  const peer = new utils.SigningKey(peerKey);
  const referenceSigner = new SigningKeyV6(privateKey);
  const digest = utils.id("Signing-key compatibility fixture");
  const signature = signer.signDigest(digest);
  const referenceSignature = referenceSigner.sign(digest);

  assert.equal(utils.SigningKey.isSigningKey(signer), true);
  assert.equal(signature.r, referenceSignature.r);
  assert.equal(signature.s, referenceSignature.s);
  assert.equal(signature.recoveryParam, referenceSignature.yParity);
  assert.equal(utils.recoverPublicKey(digest, signature), signer.publicKey);
  assert.equal(utils.computePublicKey(signer.compressedPublicKey), signer.publicKey);
  assert.equal(signer._addPoint(peer.publicKey), SigningKeyV6.addPoints(signer.publicKey, peer.publicKey, true));
  assert.equal(signer.computeSharedSecret(peer.compressedPublicKey), utils.hexDataSlice(referenceSigner.computeSharedSecret(peer.publicKey), 1, 33));

  const wallet = new Wallet(signer);
  const signed = await wallet.signTransaction({
    chainId: 8453,
    to: utils.computeAddress(peer.publicKey),
    nonce: 0,
    gasLimit: 21_000,
    gasPrice: 1,
    value: 0,
  });
  assert.equal(utils.parseTransaction(signed).from, wallet.address);
});

test("Farcaster Mini App connector stays out of the normal wallet config", () => {
  const walletConfig = read("configs/wallet.ts");

  assert.equal(walletConfig.includes("FarcasterMiniAppConnector"), false);
  assert.equal(walletConfig.includes("farcaster-mini-app-connector"), false);
});

test("Mini App wallet connection is explicit and gated by runtime detection", () => {
  const appConfig = read("pages/_app.tsx");
  const customConnectButton = read("components/CustomConnectButton.tsx");
  const miniAppWalletHook = read("hooks/useMiniAppWalletConnect.ts");
  const placeBid = read("components/Hero/PlaceBid.tsx");
  const settleAuction = read("components/Hero/SettleAuction.tsx");

  assert.equal(appConfig.includes("MiniAppWalletAutoConnect"), false);
  assert.match(miniAppWalletHook, /await isInMiniApp\(\)/);
  assert.match(miniAppWalletHook, /await import\(\s*["']\.\.\/configs\/farcaster-mini-app-connector["']\s*\)/);
  assert.match(miniAppWalletHook, /https:\/\/rnbwapp\.com\/dapp\?url=/);
  assert.match(miniAppWalletHook, /sdk\?\.actions\.openUrl/);
  assert.match(customConnectButton, /useMiniAppWalletConnect/);
  assert.match(customConnectButton, /Open in Rainbow/);
  assert.match(customConnectButton, /Open in browser/);
  assert.match(customConnectButton, /Continue with Farcaster Wallet/);
  assert.match(placeBid, /isMiniApp[\s\S]*connectMiniAppWallet\(\)[\s\S]*openConnectModal\?\.\(\)/);
  assert.match(settleAuction, /isMiniApp[\s\S]*connectMiniAppWallet\(\)[\s\S]*openConnectModal\?\.\(\)/);
});

test("proposal vote modal can fall back to the Mini App wallet provider", () => {
  const voteModal = read("components/VoteModal.tsx");

  assert.match(voteModal, /getMiniAppEthereumProvider/);
  assert.match(voteModal, /eth_sendTransaction/);
  assert.match(voteModal, /encodeFunctionData\("castVote"/);
  assert.match(voteModal, /encodeFunctionData\("castVoteWithReason"/);
  assert.match(
    voteModal,
    /support !== undefined[\s\S]*\(isPreviewProposal \|\| write \|\| address\)/,
    "Vote submit availability must not depend only on wagmi's prepared writer."
  );
  assert.doesNotMatch(
    voteModal,
    /support !== undefined && \(isPreviewProposal \|\| write\)/,
    "Vote modal must not dead-end when the Mini App wallet is connected but wagmi prepare has no write function."
  );
});

test("CSP allows the imported Google font stylesheet and font files", () => {
  const nextConfig = read("next.config.js");

  assert.match(nextConfig, /style-src[\s\S]*https:\/\/fonts\.googleapis\.com/);
  assert.match(nextConfig, /font-src[\s\S]*https:\/\/fonts\.gstatic\.com/);
  assert.match(nextConfig, /img-src[\s\S]*https:\/\/explorer-api\.walletconnect\.com/);
});

test("Wagmi receives an ethers v5 provider with synchronous network chainId", () => {
  const provider = new providers.StaticJsonRpcProvider("https://mainnet.base.org", {
    chainId: 8453,
    name: "base",
  });

  assert.equal(provider.network.chainId, 8453);
});

test("BuilderSDK server providers stay on ethers v5", () => {
  const defaultProvider = read("utils/DefaultProvider.ts");
  const mainnetProvider = read("utils/MainnetProvider.ts");

  for (const providerFile of [defaultProvider, mainnetProvider]) {
    assert.match(providerFile, /import \{ providers \} from "ethers"/);
    assert.equal(providerFile.includes("@/utils/ethers-compat"), false);
    assert.match(providerFile, /new providers\.FallbackProvider/);
  }
});

test("treasury API returns a primitive balance string", () => {
  const treasuryApi = read("pages/api/treasury/[address].tsx");
  const treasuryHook = read("hooks/fetch/useTreasuryBalance.tsx");

  assert.match(treasuryApi, /res\.json\(treasuryBalance\.toString\(\)\)/);
  assert.match(treasuryHook, /useSWR<string>/);
  assert.equal(treasuryApi.includes("res.send(treasuryBalance);"), false);
});

test("previous auction fetch waits for auction contract and token id", () => {
  const previousAuctionHook = read("hooks/fetch/usePreviousAuctions.tsx");
  const hero = read("components/Hero/Hero.tsx");
  const auctionData = read("data/nouns-builder/auction.ts");

  assert.equal(previousAuctionHook.includes("TOKEN_CONTRACT"), false);
  assert.match(previousAuctionHook, /enabled && auctionContract && tokenId/);
  assert.match(previousAuctionHook, /\/api\/auction\/\$\{auctionContract\}\/previous\/\$\{tokenId\}/);
  assert.match(hero, /usePreviousAuction\(\{\s*auctionContract,\s*enabled: !hidden,\s*tokenId,/);
  assert.match(hero, /BigNumber\.from\(auctionData\.amount \|\| "0"\)\.isZero\(\)/);
  assert.match(hero, /N\/A - Burned🔥/);
  assert.match(auctionData, /const tokenContractId = `\$\{TOKEN_CONTRACT\.toLowerCase\(\)\}:\$\{normalizedTokenId\}`/);
  assert.match(auctionData, /return Array\.from\(new Set\(\[tokenContractId, requestedAddressId\]\)\)/);
});

test("bid calldata uses ethers6-compatible token id values", () => {
  const placeBid = read("components/Hero/PlaceBid.tsx");

  assert.equal(placeBid.includes("BigNumber.from(tokenId || 1)"), false);
  assert.match(
    placeBid,
    /createBidWithReferral[\s\S]*\[tokenId \|\| "1", COLLECTIVE_NOUNS_TREASURY\]/
  );

  const auctionInterface = new Interface([
    {
      inputs: [
        { internalType: "uint256", name: "_tokenId", type: "uint256" },
        { internalType: "address", name: "_referral", type: "address" },
      ],
      name: "createBidWithReferral",
      outputs: [],
      stateMutability: "payable",
      type: "function",
    },
  ]);

  assert.doesNotThrow(() =>
    auctionInterface.encodeFunctionData("createBidWithReferral", [
      "0x00",
      "0x55333306a4c6e74eb9e23a521a24fb78be2de92c",
    ])
  );
});

test("auction bid preparation uses serializable ethers v5 BigNumber values", () => {
  const placeBid = read("components/Hero/PlaceBid.tsx");

  assert.match(
    placeBid,
    /const parseBidAmount = \(value: string\): BigNumber \| undefined/
  );
  assert.match(
    placeBid,
    /BigNumber\.from\(utils\.parseEther\(value\)\.toString\(\)\)/
  );
  assert.equal(placeBid.includes("return value ? utils.parseEther(value)"), false);
  assert.match(placeBid, /const isPreparedBidValid = parsedBid[\s\S]*parsedBid\.gt\(ZERO_BID\)[\s\S]*parsedBid\.gte\(nextBidAmount\)/);
  assert.match(placeBid, /const canPrepareBid = Boolean\([\s\S]*isConnected[\s\S]*!commentError/);
  assert.match(placeBid, /request:\s*canPrepareBid && auction && finalBidCalldata && parsedBid/);
  assert.match(placeBid, /const toSafeBigNumber/);
  assert.match(placeBid, /const isZeroBalanceValue/);

  assert.throws(() => JSON.stringify({ value: 1n }), /BigInt/);
  assert.doesNotThrow(() => JSON.stringify({ value: BigNumber.from("1") }));
});
