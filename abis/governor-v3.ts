import { parseAbi } from "viem";

// Nouns Builder Governor v3, verified against the Base implementation.
export const governorV3Abi = parseAbi([
  "function proposalUpdatablePeriod() view returns (uint256)",
  "function proposalUpdatePeriodEnd(bytes32 proposalId) view returns (uint256)",
  "function proposalIdReplacedBy(bytes32 proposalId) view returns (bytes32)",
  "function getProposalSigners(bytes32 proposalId) view returns (address[])",
  "function getVotes(address voter, uint256 timestamp) view returns (uint256)",
  "function state(bytes32 proposalId) view returns (uint8)",
  "function propose(address[] targets, uint256[] values, bytes[] calldatas, string description) returns (bytes32)",
  "function updateProposal(bytes32 proposalId, address[] targets, uint256[] values, bytes[] calldatas, string description, string updateMessage) returns (bytes32)",
  "event ProposalUpdated(bytes32 oldProposalId, bytes32 newProposalId, address proposer, address[] targets, uint256[] values, bytes[] calldatas, string description, string updateMessage)",
]);
