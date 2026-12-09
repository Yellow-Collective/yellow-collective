import type { ProposalCandidate } from "@/services/nouns-builder/candidates";
import { RPC_URL_LISTS } from "configs/wallet";
import { YELLOW_COLLECTIVE_CONTRACTS } from "data/contracts";
import {
  createPublicClient,
  domainSeparator,
  fallback,
  getAddress,
  hashTypedData,
  http,
  parseAbi,
  recoverAddress,
  type Address,
  type Hash,
  type Hex,
} from "viem";
import { base } from "viem/chains";
import {
  buildCandidateAttestation,
  buildSponsorshipAttestation,
  CANDIDATE_EAS_ADDRESS,
  candidateEasAbi,
  candidateGovernorAbi,
  hashCandidateProposal,
  isCandidateId,
  isGovernorEoaSignature,
  isIndexedSponsorSignature,
  pickCandidateSponsors,
  sponsorshipTypes,
  type Sponsorship,
} from "@/utils/governance-candidates";

export const YELLOW_CANDIDATE_TOKEN = getAddress(YELLOW_COLLECTIVE_CONTRACTS.nft.address);
export const YELLOW_CANDIDATE_GOVERNOR = getAddress(YELLOW_COLLECTIVE_CONTRACTS.governor.address);
export const CANDIDATE_CHAIN_ID = base.id;

export const candidatePublicClient = createPublicClient({
  chain: base,
  batch: { multicall: true },
  transport: fallback(RPC_URL_LISTS["8453"].map((url) => http(url, { timeout: 5_000 }))),
});

const tokenAbi = parseAbi([
  "function symbol() view returns (string)",
  "function balanceOf(address owner) view returns (uint256)",
]);
const erc1271 = parseAbi(["function isValidSignature(bytes32 hash, bytes signature) view returns (bytes4)"]);

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

export function getCandidateCalls(candidate: ProposalCandidate) {
  const { current, proposer } = candidate;
  if (
    !isCandidateId(current.proposalHash) ||
    current.targets.length !== current.values.length ||
    current.targets.length !== current.calldatas.length ||
    current.values.some((value) => !/^\d+$/.test(value)) ||
    current.calldatas.some((data) => !/^0x(?:[0-9a-f]{2})*$/i.test(data))
  ) {
    throw new Error("This candidate has invalid proposal transactions.");
  }

  const calls = {
    targets: current.targets.map((address) => getAddress(address)),
    values: current.values.map((value) => BigInt(value)),
    calldatas: current.calldatas,
    description: current.metadata,
  };
  if (!same(hashCandidateProposal(proposer, calls), current.proposalHash)) {
    throw new Error("The candidate description and transactions did not match the proposal hash.");
  }
  return calls;
}

type SponsorDomain = {
  name: string;
  version: "1";
  chainId: typeof CANDIDATE_CHAIN_ID;
  verifyingContract: Address;
};

export function getSponsorshipPayload(
  domain: SponsorDomain,
  candidate: ProposalCandidate,
  { nonce, deadline }: Pick<Sponsorship, "nonce" | "deadline">
) {
  return {
    domain,
    types: sponsorshipTypes,
    primaryType: "Proposal",
    message: { proposer: getAddress(candidate.proposer), proposalId: candidate.current.proposalHash, nonce, deadline },
  } as const;
}

export async function verifyCandidateSponsorship(
  domain: SponsorDomain,
  candidate: ProposalCandidate,
  sponsor: Sponsorship,
  blockNumber: bigint
) {
  if (!isIndexedSponsorSignature(sponsor.sig)) return false;

  const digest = hashTypedData(getSponsorshipPayload(domain, candidate, sponsor));
  const code = await candidatePublicClient.getCode({ address: sponsor.signer, blockNumber });
  // The Governor follows ERC-1271 for deployed contracts and ECDSA for EOAs.
  if (code && code !== "0x") {
    try {
      const result = await candidatePublicClient.readContract({
        account: YELLOW_CANDIDATE_GOVERNOR,
        address: sponsor.signer,
        abi: erc1271,
        functionName: "isValidSignature",
        args: [digest, sponsor.sig],
        blockNumber,
      });
      return result === "0x1626ba7e";
    } catch {
      return false;
    }
  }
  if (!isGovernorEoaSignature(sponsor.sig)) return false;
  try {
    return same(await recoverAddress({ hash: digest, signature: sponsor.sig }), sponsor.signer);
  } catch {
    return false;
  }
}

type AttestationRequest = ReturnType<typeof buildSponsorshipAttestation>;

export async function matchesCandidateAttestation(
  uid: Hex,
  author: Address,
  request: AttestationRequest,
  blockNumber: bigint
) {
  const entry = await candidatePublicClient.readContract({
    address: CANDIDATE_EAS_ADDRESS,
    abi: candidateEasAbi,
    functionName: "getAttestation",
    args: [uid],
    blockNumber,
  });
  return (
    same(entry.uid, uid) &&
    same(entry.attester, author) &&
    same(entry.recipient, request.data.recipient) &&
    same(entry.schema, request.schema) &&
    same(entry.refUID, request.data.refUID) &&
    same(entry.data, request.data.data) &&
    entry.revocable === request.data.revocable &&
    entry.revocationTime === 0n &&
    entry.expirationTime === request.data.expirationTime
  );
}

export async function readCandidateSupport(candidate: ProposalCandidate, viewer?: Address) {
  const calls = getCandidateCalls(candidate);
  const block = await candidatePublicClient.getBlock();
  const blockNumber = block.number;
  const governor = { address: YELLOW_CANDIDATE_GOVERNOR, abi: candidateGovernorAbi, blockNumber } as const;
  const proposer = getAddress(candidate.proposer);
  const priorTimestamp = block.timestamp - 1n;
  const voteWeight = (account: Address) =>
    candidatePublicClient.readContract({ ...governor, functionName: "getVotes", args: [account, priorTimestamp] });
  const proposalNonce = (account: Address) =>
    candidatePublicClient.readContract({ ...governor, functionName: "proposeSignatureNonce", args: [account] });
  const attestation = buildCandidateAttestation({ ...calls, token: YELLOW_CANDIDATE_TOKEN, proposer, salt: candidate.salt });

  const [version, token, separator, symbol, threshold, proposerVotes, snapshot, attested, viewerVotes, viewerBalance, viewerNonce] =
    await Promise.all([
      candidatePublicClient.readContract({ ...governor, functionName: "contractVersion" }),
      candidatePublicClient.readContract({ ...governor, functionName: "token" }),
      candidatePublicClient.readContract({ ...governor, functionName: "DOMAIN_SEPARATOR" }),
      candidatePublicClient.readContract({ address: YELLOW_CANDIDATE_TOKEN, abi: tokenAbi, functionName: "symbol", blockNumber }),
      candidatePublicClient.readContract({ ...governor, functionName: "proposalThreshold" }),
      voteWeight(proposer),
      candidatePublicClient.readContract({ ...governor, functionName: "proposalSnapshot", args: [candidate.current.proposalHash] }),
      matchesCandidateAttestation(candidate.current.attestationUID, proposer, attestation.request, blockNumber),
      viewer ? voteWeight(viewer) : 0n,
      viewer ? candidatePublicClient.readContract({
        address: YELLOW_CANDIDATE_TOKEN, abi: tokenAbi, functionName: "balanceOf", args: [viewer], blockNumber,
      }) : 0n,
      viewer ? proposalNonce(viewer) : 0n,
    ]);

  const domain: SponsorDomain = {
    name: `${symbol} GOV`,
    version: "1",
    chainId: CANDIDATE_CHAIN_ID,
    verifyingContract: YELLOW_CANDIDATE_GOVERNOR,
  };
  if (
    !/^3\./.test(version) ||
    !same(token, YELLOW_CANDIDATE_TOKEN) ||
    !same(domainSeparator({ domain }), separator)
  ) {
    throw new Error("Unable to verify the current Governor signing rules.");
  }
  if (!same(attestation.candidateId, candidate.id)) {
    throw new Error("This candidate could not be verified on Base.");
  }

  const verified = !attested || snapshot > 0n || candidate.proposal
    ? []
    : await Promise.all(candidate.signatures.map(async (row) => {
      if (
        !same(row.candidateId, candidate.id) ||
        !same(row.proposalHash, candidate.current.proposalHash) ||
        !/^\d+$/.test(row.nonce) ||
        !/^\d+$/.test(row.deadline) ||
        !isIndexedSponsorSignature(row.signature)
      ) return null;

      const signer = getAddress(row.signer);
      const deadline = BigInt(row.deadline);
      if (same(signer, proposer) || deadline < block.timestamp) return null;

      const nonce = BigInt(row.nonce);
      const sig = row.signature;
      const sponsor = { signer, nonce, deadline, sig };
      const request = buildSponsorshipAttestation(YELLOW_CANDIDATE_TOKEN, candidate.id, candidate.current.proposalHash, sponsor);
      const [currentNonce, votes, signatureAttested] = await Promise.all([
        proposalNonce(signer),
        voteWeight(signer),
        matchesCandidateAttestation(row.attestationUID, signer, request, blockNumber),
      ]);
      if (currentNonce !== nonce || votes === 0n || !signatureAttested) return null;

      return await verifyCandidateSponsorship(domain, candidate, sponsor, blockNumber)
        ? { ...sponsor, votes }
        : null;
    }));

  const validSignatures = verified.filter((signature): signature is NonNullable<typeof signature> => signature !== null);
  const selected = pickCandidateSponsors(validSignatures);
  const sponsorVotes = selected.reduce((sum, sponsor) => sum + sponsor.votes, 0n);
  return {
    calls,
    domain,
    blockNumber,
    blockTimestamp: block.timestamp,
    isAttested: attested,
    isPromoted: snapshot > 0n || Boolean(candidate.proposal),
    required: threshold + 1n,
    proposerVotes,
    sponsorVotes,
    viewerVotes,
    viewerNonce,
    viewerCanSignal: viewerBalance > 0n || viewerVotes > 0n,
    viewerHasSponsored: validSignatures.some(({ signer }) => viewer && same(signer, viewer)),
    sponsors: selected,
  };
}

export function getCandidateActionError(error: unknown) {
  const raw = error instanceof Error ? error.message : "";
  if (/4001|ACTION_REJECTED|user (rejected|denied)|request rejected/i.test(raw)) {
    return "The wallet request was rejected. You can try again.";
  }
  // RPC errors can include endpoint credentials and calldata. Use their short message.
  if (error && typeof error === "object" && "shortMessage" in error) {
    const message = String(error.shortMessage);
    if (/revert/i.test(message)) return "Base rejected this action. Refresh and review the current candidate before retrying.";
    return "Could not complete this action on Base. Try again.";
  }
  return raw && raw.length < 180 && !/https?:|0x[a-f0-9]{64}/i.test(raw)
    ? raw
    : "Could not complete this action on Base. Try again.";
}

export const candidateTransactionUrl = (hash: Hash) => `https://basescan.org/tx/${hash}`;
