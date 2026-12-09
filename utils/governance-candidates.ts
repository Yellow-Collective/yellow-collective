import {
  encodeAbiParameters,
  getAddress,
  isAddress,
  keccak256,
  parseAbi,
  stringToHex,
  zeroHash,
  type Address,
  type Hex,
} from "viem";

export const CANDIDATE_EAS_ADDRESS = "0x4200000000000000000000000000000000000021";
export const CANDIDATE_SCHEMA = "0xc3315fb5b910e904d24f56c5b37dd5a5d06392bb040ba8ad669a9f7b3bbe2e4f";
export const CANDIDATE_COMMENT_SCHEMA = "0x1decf999b02cbecd8697ae7cf0c4017bc0115adbee476da79634332fdff965b2";
export const CANDIDATE_SPONSOR_SCHEMA = "0x58cd8b0e3e1bd4c8c0d980826c3a041d315132ecccbfb7063f6458c05809e54a";
export const MAX_CANDIDATE_SPONSORS = 16;
export const MAX_CANDIDATE_COMMENT_LENGTH = 5_000;
export const CANDIDATE_EXPIRATION_SECONDS = 7 * 24 * 60 * 60;

export const candidateEasAbi = parseAbi([
  "function attest((bytes32 schema, (address recipient, uint64 expirationTime, bool revocable, bytes32 refUID, bytes data, uint256 value) data) request) payable returns (bytes32)",
  "function getAttestation(bytes32 uid) view returns ((bytes32 uid, bytes32 schema, uint64 time, uint64 expirationTime, uint64 revocationTime, bytes32 refUID, address recipient, address attester, bool revocable, bytes data))",
]);

export const candidateGovernorAbi = parseAbi([
  "function contractVersion() view returns (string)",
  "function DOMAIN_SEPARATOR() view returns (bytes32)",
  "function token() view returns (address)",
  "function proposalThreshold() view returns (uint256)",
  "function getVotes(address account, uint256 timestamp) view returns (uint256)",
  "function proposeSignatureNonce(address account) view returns (uint256)",
  "function proposalSnapshot(bytes32 proposalId) view returns (uint256)",
  "function proposeBySigs((address signer, uint256 nonce, uint256 deadline, bytes sig)[] proposerSignatures, address[] targets, uint256[] values, bytes[] calldatas, string description) returns (bytes32)",
  "function PROPOSAL_TYPEHASH() view returns (bytes32)",
]);

export const sponsorshipTypes = {
  Proposal: [
    { name: "proposer", type: "address" },
    { name: "proposalId", type: "bytes32" },
    { name: "nonce", type: "uint256" },
    { name: "deadline", type: "uint256" },
  ],
} as const;

export const isCandidateId = (value: unknown): value is Hex =>
  typeof value === "string" && /^0x[0-9a-f]{64}$/i.test(value);

export const createCandidateSalt = (): Hex =>
  `0x${Array.from(crypto.getRandomValues(new Uint8Array(32)), (byte) =>
    byte.toString(16).padStart(2, "0")
  ).join("")}`;

export const getCandidateId = (token: Address, proposer: Address, salt: Hex): Hex =>
  keccak256(encodeAbiParameters(
    [{ type: "address" }, { type: "address" }, { type: "bytes32" }],
    [getAddress(token), getAddress(proposer), salt]
  ));

type CandidateCalls = {
  targets: readonly Address[];
  values: readonly bigint[];
  calldatas: readonly Hex[];
  description: string;
};

const callTypes = [
  { type: "address[]" },
  { type: "uint256[]" },
  { type: "bytes[]" },
] as const;

export function hashCandidateProposal(proposer: Address, calls: CandidateCalls) {
  return keccak256(encodeAbiParameters(
    [...callTypes, { type: "bytes32" }, { type: "address" }],
    [
      calls.targets.map((target) => getAddress(target)),
      calls.values,
      calls.calldatas,
      keccak256(stringToHex(calls.description)),
      getAddress(proposer),
    ]
  ));
}

function buildAttestation(schema: Hex, token: Address, data: Hex) {
  return {
    schema,
    data: {
      recipient: getAddress(token),
      expirationTime: 0n,
      revocable: true,
      refUID: zeroHash,
      data,
      value: 0n,
    },
  };
}

export function buildCandidateAttestation({
  token,
  proposer,
  salt,
  targets,
  values,
  calldatas,
  description,
}: CandidateCalls & { token: Address; proposer: Address; salt: Hex }) {
  const candidateId = getCandidateId(token, proposer, salt);
  const normalizedTargets = targets.map((target) => getAddress(target));
  if (
    targets.length !== values.length ||
    targets.length !== calldatas.length ||
    values.some((value) => value < 0n) ||
    !description.trim()
  ) {
    throw new Error("Review the candidate description and transactions.");
  }

  const data = encodeAbiParameters(
    [{ type: "bytes32" }, { type: "bytes32" }, ...callTypes, { type: "string" }],
    [candidateId, salt, normalizedTargets, values, calldatas, description]
  );
  return { candidateId, request: buildAttestation(CANDIDATE_SCHEMA, token, data) };
}

export type Sponsorship = {
  signer: Address;
  nonce: bigint;
  deadline: bigint;
  sig: Hex;
};

export function buildSponsorshipAttestation(
  token: Address,
  candidateId: Hex,
  proposalHash: Hex,
  { nonce, deadline, sig }: Sponsorship
) {
  const data = encodeAbiParameters(
    [
      { type: "bytes32" },
      { type: "bytes32" },
      { type: "uint256" },
      { type: "uint256" },
      { type: "bytes" },
    ],
    [candidateId, proposalHash, nonce, deadline, sig]
  );
  return buildAttestation(CANDIDATE_SPONSOR_SCHEMA, token, data);
}

export const candidateSignalValue = {
  FOR: 0,
  AGAINST: 1,
  ABSTAIN: 2,
  NONE: 3,
} as const;

export type CandidateSignal = keyof typeof candidateSignalValue;

export function buildCandidateCommentAttestation(
  token: Address,
  candidateId: Hex,
  signal: CandidateSignal,
  comment: string
) {
  const message = comment.trim();
  if (message.length > MAX_CANDIDATE_COMMENT_LENGTH || (!message && signal === "NONE")) {
    throw new Error("Write a comment or choose a signal.");
  }

  const data = encodeAbiParameters(
    [{ type: "bytes32" }, { type: "uint8" }, { type: "string" }, { type: "bytes32" }],
    [candidateId, candidateSignalValue[signal], message, zeroHash]
  );
  return buildAttestation(CANDIDATE_COMMENT_SCHEMA, token, data);
}

// Builder's current indexer only registers 64- or 65-byte signature attestations.
export const isIndexedSponsorSignature = (value: string): value is Hex =>
  /^0x(?:[a-f0-9]{2}){64,65}$/i.test(value);

const MAX_CANONICAL_ECDSA_S = 0x7fffffffffffffffffffffffffffffff5d576e7357a4501ddfe92f46681b20a0n;

export const isGovernorEoaSignature = (value: string): value is Hex =>
  /^0x[a-f0-9]{128}(?:1b|1c)$/i.test(value) &&
  BigInt(`0x${value.slice(66, 130)}`) <= MAX_CANONICAL_ECDSA_S;

export function pickCandidateSponsors<T extends Sponsorship & { votes: bigint }>(
  sponsors: T[]
): T[] {
  const seen = new Set<string>();
  return [...sponsors]
    .filter(({ signer, votes }) => isAddress(signer) && votes > 0n)
    .sort((a, b) => a.votes === b.votes
      ? a.signer.toLowerCase().localeCompare(b.signer.toLowerCase())
      : a.votes > b.votes ? -1 : 1)
    .filter(({ signer }) => {
      const address = signer.toLowerCase();
      if (seen.has(address)) return false;
      seen.add(address);
      return true;
    })
    .slice(0, MAX_CANDIDATE_SPONSORS)
    .sort((a, b) => a.signer.toLowerCase().localeCompare(b.signer.toLowerCase()));
}
