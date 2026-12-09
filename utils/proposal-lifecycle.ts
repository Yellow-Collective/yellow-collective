export const PROPOSAL_STATE_UPDATABLE = 9;
export const PROPOSAL_STATE_REPLACED = 10;

export const getProposalEditAvailability = ({
  state,
  signers,
  proposer,
  account,
}: {
  state?: number;
  signers?: readonly string[];
  proposer: string;
  account?: string;
}) => {
  if (!account || proposer.toLowerCase() !== account.toLowerCase()) return "wrong-owner";
  if (state === undefined || (state === PROPOSAL_STATE_UPDATABLE && !signers)) return "checking";
  if (state !== PROPOSAL_STATE_UPDATABLE) return "closed";
  if (signers?.length) return "sponsored";
  return "editable";
};

export const getIndexedProposalState = ({
  now,
  replaced,
  vetoed,
  canceled,
  executed,
  queued,
  expiresAt,
  updatePeriodEnd,
  voteStart,
  voteEnd,
  forVotes,
  againstVotes,
  quorumVotes,
}: {
  now: number;
  replaced?: boolean;
  vetoed: boolean;
  canceled: boolean;
  executed: boolean;
  queued: boolean;
  expiresAt: number;
  updatePeriodEnd: number;
  voteStart: number;
  voteEnd: number;
  forVotes: number;
  againstVotes: number;
  quorumVotes: number;
}) => {
  if (executed) return 7;
  if (replaced) return PROPOSAL_STATE_REPLACED;
  if (canceled) return 2;
  if (vetoed) return 8;
  if (now < updatePeriodEnd) return PROPOSAL_STATE_UPDATABLE;
  if (now < voteStart) return 0;
  if (now < voteEnd) return 1;
  if (forVotes <= againstVotes || forVotes < quorumVotes) return 3;
  if (!queued) return 4;
  return expiresAt && now > expiresAt ? 6 : 5;
};

export type ProposalLifecycleAction =
  | "queue"
  | "countdown"
  | "execute"
  | "invalid-eta"
  | "none";

export const getProposalLifecycleAction = ({
  state,
  proposalEta,
  blockTimestamp,
  isPreview,
}: {
  state?: number;
  proposalEta?: number;
  blockTimestamp?: number;
  isPreview: boolean;
}): ProposalLifecycleAction => {
  if (isPreview) return "none";
  if (state === 4) return "queue";
  if (state !== 5) return "none";

  if (!proposalEta || !Number.isFinite(proposalEta)) return "invalid-eta";
  if (!Number.isFinite(blockTimestamp)) return "countdown";

  return Number(blockTimestamp) >= proposalEta ? "execute" : "countdown";
};

export const formatExecutionCountdown = (secondsRemaining: number) => {
  const totalMinutes = Math.max(0, Math.ceil(secondsRemaining / 60));
  const days = Math.floor(totalMinutes / (24 * 60));
  const hours = Math.floor((totalMinutes % (24 * 60)) / 60);
  const minutes = totalMinutes % 60;

  return [
    days > 0 ? `${days}d` : "",
    hours > 0 ? `${hours}h` : "",
    `${minutes}m`,
  ]
    .filter(Boolean)
    .join(" ");
};
