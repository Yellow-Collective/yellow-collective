import { request } from "graphql-request";
import type { Address, Hex } from "viem";
import { TOKEN_CONTRACT, TOKEN_NETWORK } from "constants/addresses";
import { SUBGRAPH_ENDPOINT } from "constants/urls";
import { YELLOW_COLLECTIVE_CONTRACTS } from "data/contracts";
import { getCandidateId, isCandidateId, type CandidateSignal } from "@/utils/governance-candidates";

export const CANDIDATE_PAGE_SIZE = 24;
export const CANDIDATE_HISTORY_LIMIT = 32;
export const CANDIDATE_DISCUSSION_LIMIT = 50;

export const supportsYellowCandidates =
  TOKEN_NETWORK === "8453" &&
  TOKEN_CONTRACT.toLowerCase() === YELLOW_COLLECTIVE_CONTRACTS.nft.address;

type CandidateProposalLink = {
  proposalId: Hex;
  proposalNumber: number;
  signers?: { signer: Address }[];
};

export type CandidateSignature = {
  attestationUID: Hex;
  candidateId: Hex;
  proposalHash: Hex;
  signer: Address;
  nonce: string;
  deadline: string;
  signature: Hex;
};

export type CandidateVersion = {
  attestationUID: Hex;
  proposalHash: Hex;
  title: string | null;
  description: string | null;
  metadata: string;
  versionNumber: number;
  createdAt: string;
  targets: Address[];
  values: string[];
  calldatas: Hex[];
  proposal: CandidateProposalLink | null;
  revoked: boolean;
};

export type CandidateComment = {
  id: Hex;
  commenter: Address;
  comment: string;
  support: CandidateSignal;
  voteWeight: string;
  createdAt: string;
};

type CandidateGroup = {
  id: Hex;
  candidateNumber: number;
  proposer: Address;
  salt: Hex;
  createdAt: string;
  versionCount: string;
  commentCount: string;
  currentForCount: string;
  currentAgainstCount: string;
  currentAbstainCount: string;
};

export type CandidateSummary = Pick<CandidateGroup, "id" | "candidateNumber" | "proposer" | "createdAt"> & {
  title: string | null;
  proposal: CandidateProposalLink | null;
};

export type ProposalCandidate = CandidateGroup & {
  current: CandidateVersion;
  history: CandidateVersion[];
  proposal: CandidateProposalLink | null;
  comments: CandidateComment[];
  signatures: CandidateSignature[];
  signaturesTruncated: boolean;
};

type GroupScope = {
  tokenAddress: Address;
  governorAddress: Address;
};
type ScopedCandidateIdentity = Pick<CandidateGroup, "id" | "proposer" | "salt"> & { dao: GroupScope };

type IndexedVersion = Omit<CandidateVersion, "title" | "description" | "metadata" | "versionNumber"> & {
  metadata: string | null;
  versionNumber: string;
};

type ListRow = CandidateGroup & {
  dao: GroupScope;
  latest: Pick<IndexedVersion, "metadata">[];
  promoted: Pick<CandidateVersion, "proposal">[];
};

type DetailRow = CandidateGroup & {
  dao: GroupScope;
  latest: (IndexedVersion & { signatures: CandidateSignature[] })[];
  versions: IndexedVersion[];
  promoted: Pick<CandidateVersion, "proposal">[];
  comments: CandidateComment[];
};

const formalProposal = "proposal { proposalId proposalNumber }";
const formalProposalWithSigners = "proposal { proposalId proposalNumber signers(first: 16) { signer } }";

const listQuery = `
  query YellowCandidateList($dao: String!, $skip: Int!, $first: Int!) {
    proposalCandidateGroups(
      where: { dao: $dao, latestVersionNumber_gt: 0 },
      orderBy: candidateNumber, orderDirection: desc, skip: $skip, first: $first
    ) {
      id candidateNumber proposer salt createdAt
      dao { tokenAddress governorAddress }
      latest: versions(first: 1, orderBy: versionNumber, orderDirection: desc, where: { revoked: false }) { metadata }
      promoted: versions(first: 1, where: { proposal_not: null }) { ${formalProposal} }
    }
  }
`;

const versionFields = `
  attestationUID proposalHash metadata versionNumber createdAt
  targets values calldatas revoked ${formalProposalWithSigners}
`;

const detailQuery = `
  query YellowCandidate($id: ID!, $skip: Int!, $deadline: BigInt!) {
    proposalCandidateGroup(id: $id) {
      id candidateNumber proposer salt createdAt versionCount commentCount
      currentForCount currentAgainstCount currentAbstainCount
      dao { tokenAddress governorAddress }
      latest: versions(first: 1, orderBy: versionNumber, orderDirection: desc, where: { revoked: false }) {
        ${versionFields}
        signatures(first: 101, skip: $skip, orderBy: voteWeight, orderDirection: desc, where: { revoked: false, deadline_gte: $deadline }) {
          attestationUID candidateId proposalHash signer nonce deadline signature
        }
      }
      versions(first: ${CANDIDATE_HISTORY_LIMIT}, orderBy: versionNumber, orderDirection: desc) {
        ${versionFields}
      }
      promoted: versions(first: 1, where: { proposal_not: null }) { ${formalProposalWithSigners} }
      comments(first: ${CANDIDATE_DISCUSSION_LIMIT}, orderBy: createdAt, orderDirection: desc, where: { revoked: false }) {
        id commenter comment support voteWeight createdAt
      }
    }
  }
`;

function isYellowGroup({ id, dao, proposer, salt }: ScopedCandidateIdentity) {
  return (
    dao.tokenAddress.toLowerCase() === YELLOW_COLLECTIVE_CONTRACTS.nft.address &&
    dao.governorAddress.toLowerCase() === YELLOW_COLLECTIVE_CONTRACTS.governor.address &&
    getCandidateId(dao.tokenAddress, proposer, salt).toLowerCase() === id.toLowerCase()
  );
}

export async function getCandidateRevisionExists(candidateId: Hex, proposalHash: Hex) {
  const { proposalCandidateVersion } = await request<{
    proposalCandidateVersion: { group: ScopedCandidateIdentity } | null;
  }>(SUBGRAPH_ENDPOINT, `
    query YellowCandidateRevision($version: ID!) {
      proposalCandidateVersion(id: $version) {
        group { id proposer salt dao { tokenAddress governorAddress } }
      }
    }
  `, { version: `${candidateId.toLowerCase()}-${proposalHash.toLowerCase()}` });
  return Boolean(proposalCandidateVersion && isYellowGroup(proposalCandidateVersion.group));
}

function readCandidateContent(metadata: string | null) {
  if (!metadata) return { title: null, description: null };
  try {
    const fields: unknown = JSON.parse(metadata);
    if (fields && typeof fields === "object" && !Array.isArray(fields)) {
      const { title, description } = fields as Record<string, unknown>;
      return {
        title: typeof title === "string" ? title : null,
        description: typeof description === "string" ? description : null,
      };
    }
  } catch {
    // A candidate can carry the legacy Builder title&&body format.
  }
  const separator = metadata.indexOf("&&");
  return separator === -1
    ? { title: null, description: metadata }
    : { title: metadata.slice(0, separator), description: metadata.slice(separator + 2) };
}

const displayVersion = (version: IndexedVersion): CandidateVersion => ({
  ...version,
  metadata: version.metadata ?? "",
  versionNumber: Number(version.versionNumber),
  ...readCandidateContent(version.metadata),
});

export async function getProposalCandidates(page: number) {
  const rows = await request<{ proposalCandidateGroups: ListRow[] }>(
    SUBGRAPH_ENDPOINT,
    listQuery,
    {
      dao: TOKEN_CONTRACT.toLowerCase(),
      skip: (page - 1) * CANDIDATE_PAGE_SIZE,
      first: CANDIDATE_PAGE_SIZE + 1,
    }
  );
  return {
    hasNextPage: rows.proposalCandidateGroups.length > CANDIDATE_PAGE_SIZE,
    candidates: rows.proposalCandidateGroups.slice(0, CANDIDATE_PAGE_SIZE)
      .filter((row) => isYellowGroup(row) && (row.latest.length || row.promoted.length))
      .map(({ id, candidateNumber, proposer, createdAt, latest, promoted }): CandidateSummary => ({
        id,
        candidateNumber,
        proposer,
        createdAt,
        title: latest[0] ? readCandidateContent(latest[0].metadata).title : null,
        proposal: promoted[0]?.proposal ?? null,
      })),
  };
}

export async function getProposalCandidate(candidateId: string, sponsorPage = 1): Promise<ProposalCandidate | null> {
  if (!isCandidateId(candidateId)) return null;
  const { proposalCandidateGroup: group } = await request<{ proposalCandidateGroup: DetailRow | null }>(
    SUBGRAPH_ENDPOINT,
    detailQuery,
    {
      id: candidateId.toLowerCase(),
      skip: (sponsorPage - 1) * 100,
      deadline: String(Math.floor(Date.now() / 1000) - 60),
    }
  );
  if (!group || !isYellowGroup(group)) return null;

  const { dao: _dao, latest, versions, promoted, ...candidate } = group;
  const current = latest[0] ?? versions[0];
  if (!current) return null;

  const { signatures = [], ...version } = current as DetailRow["latest"][number];
  return {
    ...candidate,
    current: displayVersion(version),
    history: versions.map(displayVersion),
    proposal: promoted[0]?.proposal ?? null,
    signatures: signatures.slice(0, 100),
    signaturesTruncated: signatures.length > 100,
  };
}
