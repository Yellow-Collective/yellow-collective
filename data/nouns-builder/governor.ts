import { BuilderSDK } from "@buildersdk/sdk";
import DefaultProvider from "@/utils/DefaultProvider";
import { BigNumber } from "@/utils/ethers-compat";
import { GraphQLClient, gql } from "graphql-request";
import { SUBGRAPH_ENDPOINT } from "constants/urls";
import { getIndexedProposalState } from "@/utils/proposal-lifecycle";

const { governor } = BuilderSDK.connect({ signerOrProvider: DefaultProvider });

export const PREVIEW_PROPOSAL_ID =
  "0xfffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff1";

export type Proposal = {
  proposalId: `0x${string}`;
  proposalNumber: number;
  targets: `0x${string}`[];
  values: string[];
  calldatas: `0x${string}`[];
  description: string;
  rawDescription?: string;
  descriptionHash: `0x${string}`;
  proposal: ProposalDetails;
  state: number;
  updatePeriodEnd?: number;
  replacedBy?: `0x${string}`;
  replaces?: `0x${string}`;
  updateMessage?: string;
  updateCount?: number;
  isSigned?: boolean;
  signers?: `0x${string}`[];
  candidateId?: `0x${string}`;
  expiresAt?: number;
};

type SubgraphProposal = {
  proposalId: `0x${string}`;
  proposalNumber: number;
  targets: `0x${string}`[];
  values: string[] | string;
  calldatas: `0x${string}`[] | string | null;
  title?: string | null;
  description?: string | null;
  metadata?: string | null;
  descriptionHash: `0x${string}`;
  proposer: `0x${string}`;
  timeCreated: string;
  voteStart: string;
  voteEnd: string;
  proposalThreshold: string;
  quorumVotes: string;
  forVotes: number;
  againstVotes: number;
  abstainVotes: number;
  queued: boolean;
  executed: boolean;
  canceled: boolean;
  vetoed: boolean;
  expiresAt?: string | null;
  updatePeriodEnd?: string | null;
  replacedBy?: { proposalId: `0x${string}` } | null;
  replaces?: { proposalId: `0x${string}` } | null;
  updateMessage?: string | null;
  updateCount?: number;
  isSigned?: boolean;
  signers?: { signer: `0x${string}` }[];
  candidateVersion?: { candidateId: `0x${string}` } | null;
};

const proposalFields = gql`
  fragment YellowProposal on Proposal {
    proposalId
    proposalNumber
    targets
    values
    calldatas
    title
    description
    metadata
    descriptionHash
    proposer
    timeCreated
    voteStart
    voteEnd
    proposalThreshold
    quorumVotes
    forVotes
    againstVotes
    abstainVotes
    queued
    executed
    canceled
    vetoed
    expiresAt
    updatePeriodEnd
    replacedBy { proposalId }
    replaces { proposalId }
    updateMessage
    updateCount
    isSigned
    signers(first: 16) { signer }
    candidateVersion { candidateId }
  }
`;

const proposalsQuery = gql`
  query governorProposals($governorAddress: String!) {
    daos(first: 1, where: { governorAddress: $governorAddress }) {
      proposals(first: 100, orderBy: proposalNumber, orderDirection: desc) {
        ...YellowProposal
      }
    }
  }
  ${proposalFields}
`;

const proposalRevisionQuery = gql`
  query governorProposalRevision($governorAddress: String!, $proposalId: Bytes!) {
    daos(first: 1, where: { governorAddress: $governorAddress }) {
      proposals(first: 1, where: { proposalId: $proposalId }) {
        ...YellowProposal
      }
    }
  }
  ${proposalFields}
`;

export type ProposalDetails = {
  proposer: `0x${string}`;
  timeCreated: number;
  againstVotes: number;
  forVotes: number;
  abstainVotes: number;
  voteStart: number;
  voteEnd: number;
  proposalThreshold: number;
  quorumVotes: number;
  executed: boolean;
  canceled: boolean;
  vetoed: boolean;
};

export const getUserVotes = async ({
  address,
  user,
  timestamp,
}: {
  address: string;
  user: `0x${string}`;
  timestamp: number;
}) => {
  return governor({ address }).getVotes(user, BigNumber.from(timestamp));
};

export const getProposalThreshold = async ({
  address,
}: {
  address: string;
}) => {
  return governor({ address }).proposalThreshold();
};

export const getProposalState = async ({
  address,
  proposalId,
}: {
  address: `0x${string}`;
  proposalId: `0x${string}`;
}) => {
  return governor({ address }).state(proposalId);
};

export const getProposalDetails = async ({
  address,
  proposalId,
}: {
  address: `0x${string}`;
  proposalId: `0x${string}`;
}): Promise<ProposalDetails> => {
  const {
    proposer,
    timeCreated,
    againstVotes,
    forVotes,
    abstainVotes,
    voteStart,
    voteEnd,
    proposalThreshold,
    quorumVotes,
    executed,
    canceled,
    vetoed,
  } = await governor({ address }).getProposal(proposalId);

  return {
    proposer,
    timeCreated,
    againstVotes,
    forVotes,
    abstainVotes,
    voteStart,
    voteEnd,
    proposalThreshold,
    quorumVotes,
    executed,
    canceled,
    vetoed,
  };
};

const toArray = <T>(value: T[] | T | null | undefined): T[] => {
  if (!value) return [];
  return Array.isArray(value) ? value : [value];
};

const normalizeProposalDescription = (proposal: SubgraphProposal) => {
  if (proposal.metadata) {
    try {
      const fields = JSON.parse(proposal.metadata);
      if (typeof fields?.title === "string" && typeof fields?.description === "string") {
        return proposal.metadata;
      }
    } catch {
      // Older proposals use a plain or delimiter-based stored description.
    }
  }
  if (proposal.title) {
    try {
      JSON.parse(proposal.title);
      return proposal.title;
    } catch {
      if (proposal.description)
        return `${proposal.title}&&${proposal.description}`;
      return proposal.title;
    }
  }

  return proposal.description || "";
};

const toProposal = (item: SubgraphProposal): Proposal => {
  const proposal = {
    proposer: item.proposer,
    timeCreated: Number(item.timeCreated || 0),
    againstVotes: Number(item.againstVotes || 0),
    forVotes: Number(item.forVotes || 0),
    abstainVotes: Number(item.abstainVotes || 0),
    voteStart: Number(item.voteStart || 0),
    voteEnd: Number(item.voteEnd || 0),
    proposalThreshold: Number(item.proposalThreshold || 0),
    quorumVotes: Number(item.quorumVotes || 0),
    executed: item.executed,
    canceled: item.canceled,
    vetoed: item.vetoed,
  };
  const updatePeriodEnd = Number(item.updatePeriodEnd || 0);
  const expiresAt = Number(item.expiresAt || 0);
  const replacedBy = item.replacedBy?.proposalId;

  return {
    proposalId: item.proposalId,
    proposalNumber: Number(item.proposalNumber),
    targets: item.targets,
    values: toArray(item.values),
    calldatas: (typeof item.calldatas === "string"
      ? item.calldatas.split(":")
      : toArray(item.calldatas)) as `0x${string}`[],
    description: normalizeProposalDescription(item),
    rawDescription: item.metadata ?? undefined,
    descriptionHash: item.descriptionHash,
    proposal,
    updatePeriodEnd,
    replacedBy,
    replaces: item.replaces?.proposalId,
    updateMessage: item.updateMessage ?? undefined,
    updateCount: item.updateCount,
    isSigned: item.isSigned,
    signers: item.signers?.map(({ signer }) => signer),
    candidateId: item.candidateVersion?.candidateId,
    expiresAt,
    state: getIndexedProposalState({
      ...proposal,
      now: Math.floor(Date.now() / 1000),
      replaced: Boolean(replacedBy),
      queued: item.queued,
      expiresAt,
      updatePeriodEnd,
    }),
  };
};

const getPreviewProposal = (proposalNumber: number): Proposal => {
  const now = Math.floor(Date.now() / 1000);

  return {
    proposalId: PREVIEW_PROPOSAL_ID,
    proposalNumber,
    targets: ["0x55333306a4c6e74eb9e23a521a24fb78be2de92c"],
    values: ["0"],
    calldatas: ["0x"],
    description: JSON.stringify({
      version: 1,
      title: "Preview Active Proposal",
      description:
        "This local-only proposal is active so the Yellow Collective voting modal can be previewed during development.",
    }),
    descriptionHash:
      "0x0000000000000000000000000000000000000000000000000000000000000000",
    proposal: {
      proposer: "0x0b379F1848fA2aab7790966373618F4B0Fea6A6e",
      timeCreated: now - 3600,
      againstVotes: 2,
      forVotes: 11,
      abstainVotes: 1,
      voteStart: now - 1800,
      voteEnd: now + 86400,
      proposalThreshold: 1,
      quorumVotes: 10,
      executed: false,
      canceled: false,
      vetoed: false,
    },
    state: 1,
  };
};

export const getProposals = async ({ address }: { address: `0x${string}` }) => {
  const client = new GraphQLClient(SUBGRAPH_ENDPOINT);
  const response = await client.request<{
    daos: { proposals: SubgraphProposal[] }[];
  }>(proposalsQuery, { governorAddress: address.toLowerCase() });

  const proposals = (response.daos[0]?.proposals || []).map(toProposal);

  if (process.env.VERCEL_ENV !== "production") {
    const nextProposalNumber = (proposals[0]?.proposalNumber || 0) + 1;
    return [getPreviewProposal(nextProposalNumber), ...proposals];
  }

  return proposals;
};

export const getProposalRevision = async (
  address: string,
  proposalId: string
) => {
  const client = new GraphQLClient(SUBGRAPH_ENDPOINT);
  const response = await client.request<{
    daos: { proposals: SubgraphProposal[] }[];
  }>(proposalRevisionQuery, {
    governorAddress: address.toLowerCase(),
    proposalId: proposalId.toLowerCase(),
  });
  const proposal = response.daos[0]?.proposals[0];
  return proposal ? toProposal(proposal) : null;
};
