import WalletIdentityLink from "@/components/WalletIdentityLink";
import GovernanceDetailHeading from "@/components/GovernanceDetailHeading";
import { useDAOAddresses, useGetAllProposals } from "hooks/fetch";
import { TOKEN_CONTRACT } from "constants/addresses";
import Image from "next/image";
import { useRouter } from "next/router";
import Layout from "@/components/Layout";
import { getProposalName } from "@/utils/getProposalName";
import ProposalStatus from "@/components/ProposalStatus";
import Link from "next/link";
import { getProposalDescription } from "@/utils/getProposalDescription";
import ModalWrapper from "@/components/ModalWrapper";
import VoteModal from "@/components/VoteModal";
import ProposalTabs from "@/components/ProposalTabs";
import ProposalTransactions from "@/components/ProposalTransactions";
import ProposalPropdates from "@/components/ProposalPropdates";
import ProposalVoteList, { ProposalVote } from "@/components/ProposalVoteList";
import ProposalVoteSummary from "@/components/ProposalVoteSummary";
import ProposalLifecycleAction from "@/components/ProposalLifecycleAction";
import { Fragment, useEffect, useState } from "react";
import {
  PREVIEW_PROPOSAL_ID,
  Proposal,
} from "@/services/nouns-builder/governor";
import useSWR from "swr";
import { useUserVotes } from "@/hooks/fetch/useUserVotes";
import { useProposalRevision } from "@/hooks/fetch/useProposalRevision";
import { useProposalEditStatus } from "@/hooks/fetch/useProposalEditStatus";
import ReactMarkdown from "react-markdown";
import rehypeRaw from "rehype-raw";
import rehypeSanitize from "rehype-sanitize";
import remarkGfm from "remark-gfm";
import {
  findProposalByRouteParam,
  getYellowProposalRevisionPath,
} from "@/utils/proposal-routing";
import {
  getProposalEditAvailability,
  PROPOSAL_STATE_REPLACED,
  PROPOSAL_STATE_UPDATABLE,
} from "@/utils/proposal-lifecycle";
import { useAccount } from "wagmi";

const proposalMarkdownClassName =
  "prose prose-skin mt-4 max-w-[90vw] break-words prose-img:w-auto prose-headings:font-heading prose-h2:text-3xl prose-h2:leading-tight prose-h3:text-2xl prose-h3:leading-tight prose-h4:text-xl prose-h4:leading-snug prose-h5:text-lg prose-h5:leading-snug prose-h6:text-base prose-h6:leading-snug sm:max-w-[1000px]";

export default function ProposalComponent() {
  const { address: account } = useAccount();
  const { data: addresses } = useDAOAddresses({
    tokenContract: TOKEN_CONTRACT,
  });
  const { data: proposals, error: proposalsError } = useGetAllProposals({
    governorContract: addresses?.governor,
  });

  const router = useRouter();
  const { proposalid } = router.query;

  const listedProposal = findProposalByRouteParam(proposals, proposalid);
  const identifier = typeof proposalid === "string" ? proposalid : undefined;
  const { data: revision, error: revisionError, mutate: refreshRevision } = useProposalRevision(
    addresses?.governor,
    listedProposal ? undefined : identifier
  );
  const proposal = listedProposal ?? revision ?? undefined;
  const proposalNumber = proposal?.proposalNumber || 0;
  const live = useProposalEditStatus(
    addresses?.governor,
    proposal?.proposalId === PREVIEW_PROPOSAL_ID ? undefined : proposal?.proposalId,
    Boolean(proposal?.updatePeriodEnd || proposal?.isSigned || proposal?.replacedBy)
  );

  useEffect(() => {
    if (
      !proposal ||
      proposal.replacedBy ||
      proposal.updatePeriodEnd ||
      proposal.updateCount ||
      router.pathname !== "/proposals/[proposalid]" ||
      typeof proposalid !== "string" ||
      /^\d+$/.test(proposalid)
    ) {
      return;
    }

    void router.replace(`/proposals/${proposal.proposalNumber}`, undefined, {
      shallow: true,
    });
  }, [proposal, proposalid, router]);

  const { data: proposalVotes, isLoading: proposalVotesLoading } = useSWR<
    ProposalVote[]
  >(
    addresses?.governor && proposal?.proposalId
      ? `/api/governor/${addresses.governor}/proposals/${proposal.proposalId}/votes`
      : undefined
  );

  if (!proposal) {
    const isNumeric = typeof identifier === "string" && /^\d+$/.test(identifier);
    const isHash = typeof identifier === "string" && /^0x[a-f\d]{64}$/i.test(identifier);
    const missing = router.isReady && (
      (!isNumeric && !isHash) || (isNumeric && proposals) || revision === null
    );
    const readFailed = (isNumeric && proposalsError) || revisionError;
    return (
      <Layout>
        <div className="mt-8 text-center" role={readFailed ? "alert" : "status"}>
          {readFailed ? "Unable to load this proposal." : missing
            ? "Proposal not found. Recent transactions can take time to appear."
            : "Loading proposal…"}
          {isHash && (missing || readFailed) && (
            <button type="button" className="ml-2 underline" onClick={() => void refreshRevision()}>
              Check again
            </button>
          )}
        </div>
      </Layout>
    );
  }

  const displayedProposal = { ...proposal, state: live.state ?? proposal.state };
  const deadline = live.deadline ?? proposal.updatePeriodEnd;
  const replacedBy = live.replacedBy ?? proposal.replacedBy;
  const signers = live.signers ?? proposal.signers ?? [];
  const canEdit =
    getProposalEditAvailability({
      state: live.state,
      signers: live.signers,
      proposer: proposal.proposal.proposer,
      account,
    }) === "editable";
  const { forVotes, againstVotes, abstainVotes, voteEnd, voteStart } =
    displayedProposal.proposal;

  const getVotePercentage = (votes: number) => {
    if (!proposal || !votes) return 0;
    const total = forVotes + againstVotes + abstainVotes;

    const value = Math.round((votes / total) * 100);
    if (value > 100) return 100;
    return value;
  };

  const getDate = (timestamp: number) => {
    const date = new Date(timestamp * 1000);

    const month = date.toLocaleString("default", { month: "long" });
    return `${month} ${date.getDate()}, ${date.getFullYear()}`;
  };

  const getTime = (timestamp: number) => {
    const date = new Date(timestamp * 1000);

    const hours = date.getHours() % 12 || 12;
    const minutes = date.getMinutes().toString().padStart(2, "0");

    return `${hours}:${minutes} ${date.getHours() >= 12 ? "PM" : "AM"}`;
  };

  return (
    <Layout>
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <GovernanceDetailHeading
          back={{ href: "/proposals", label: "Back to proposals" }}
          label={`Proposal ${proposalNumber}`}
          status={<ProposalStatus proposal={displayedProposal} className="w-auto shrink-0 px-2 py-1 text-xs sm:w-24 sm:text-base" />}
          title={getProposalName(proposal.description)}
          proposer={proposal.proposal.proposer}
        />

        <div className="w-full sm:w-auto">
          <VoteButton
            proposal={displayedProposal}
            proposalNumber={proposalNumber}
          />
          <ProposalLifecycleAction
            proposal={proposal}
            governorAddress={addresses?.governor}
          />
          {canEdit && (
            <Link
              href={`/create-proposal?edit=${proposal.proposalId}`}
              className="inline-flex rounded-xl bg-accent px-4 py-3 font-heading text-[#212529]"
            >
              Edit proposal
            </Link>
          )}
        </div>
      </div>

      {(replacedBy || proposal.replaces || proposal.candidateId || signers.length > 0 ||
        displayedProposal.state === PROPOSAL_STATE_UPDATABLE) && (
        <section aria-label="Proposal revisions and sponsors" className="yc-dark-surface my-5 space-y-3 rounded-2xl border border-skin-stroke bg-white p-5">
          {displayedProposal.state === PROPOSAL_STATE_UPDATABLE && deadline ? (
            <p>Editable until {getDate(deadline)} at {getTime(deadline)}. The voting schedule stays fixed when a proposal is edited.</p>
          ) : null}
          {displayedProposal.state === PROPOSAL_STATE_UPDATABLE && (proposal.isSigned || signers.length > 0) && (
            <p>Editing a sponsored proposal requires fresh sponsor signatures. Sponsored proposal updates are unavailable on this site.</p>
          )}
          {displayedProposal.state === PROPOSAL_STATE_REPLACED && replacedBy && (
            <p>This revision was replaced.{" "}
              <Link href={getYellowProposalRevisionPath(replacedBy)} className="font-semibold underline">
                View replacement
              </Link>
            </p>
          )}
          {proposal.replaces && (
            <div>
              <Link href={getYellowProposalRevisionPath(proposal.replaces)} className="font-semibold underline">
                View previous revision
              </Link>
              {proposal.updateMessage && <p className="mt-1 whitespace-pre-wrap break-words">{proposal.updateMessage}</p>}
            </div>
          )}
          {proposal.candidateId && (
            <Link href={`/candidates/${proposal.candidateId}`} className="block font-semibold underline">
              View originating candidate
            </Link>
          )}
          {signers.length > 0 && (
            <div>
              <h2 className="font-heading">Sponsors</h2>
              <ul className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
                {signers.map((signer) => (
                  <li key={signer}>
                    <WalletIdentityLink address={signer} className="break-all underline" />
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      )}

      <ProposalVoteSummary
        votes={[
          {
            label: "For",
            type: "success",
            value: forVotes,
            percentage: getVotePercentage(forVotes),
          },
          {
            label: "Against",
            type: "danger",
            value: againstVotes,
            percentage: getVotePercentage(againstVotes),
          },
          {
            label: "Abstain",
            type: "muted",
            value: abstainVotes,
            percentage: getVotePercentage(abstainVotes),
          },
        ]}
        metrics={[
          {
            label: "Threshold",
            value: `${displayedProposal.proposal.quorumVotes || 1} Quorum`,
          },
          {
            label: "Ends",
            eyebrow: getTime(voteEnd),
            value: getDate(voteEnd),
          },
          {
            label: "Snapshot",
            eyebrow: getTime(voteStart),
            value: getDate(voteStart),
          },
        ]}
      />

      <div>
        <ProposalTabs
          items={[
            {
              id: "description",
              label: "Description",
              content: (
                <>
                  <section className="yc-dark-surface rounded-b-2xl border border-skin-stroke bg-white p-6 shadow-sm sm:rounded-t-2xl md:p-8">
                    <div className="text-2xl font-heading text-skin-base font-bold">
                      Description
                    </div>

                    <ReactMarkdown
                      className={proposalMarkdownClassName}
                      rehypePlugins={[rehypeRaw, rehypeSanitize]}
                      remarkPlugins={[remarkGfm]}
                    >
                      {getProposalDescription(proposal.description)}
                    </ReactMarkdown>
                  </section>

                  <ProposalTransactions
                    className="mt-6"
                    transactions={proposal.targets.map((target, index) => ({
                      target,
                      value: proposal.values[index],
                      calldata: proposal.calldatas[index],
                    }))}
                  />
                </>
              ),
            },
            {
              id: "votes",
              label: "Votes",
              content: (
                <section className="yc-dark-surface rounded-b-2xl border border-skin-stroke bg-white p-6 shadow-sm sm:rounded-t-2xl md:p-8">
                  <div className="text-2xl font-heading text-skin-base font-bold">
                    Votes
                  </div>
                  <div className="mt-4">
                    <ProposalVoteList
                      votes={proposalVotes}
                      isLoading={proposalVotesLoading}
                    />
                  </div>
                </section>
              ),
            },
            {
              id: "propdates",
              label: "Propdates",
              content: <ProposalPropdates proposalId={proposal.proposalId} />,
            },
          ]}
        />
      </div>
    </Layout>
  );
}

const VoteButton = ({
  proposal,
  proposalNumber,
  className = "",
}: {
  proposal: Proposal;
  proposalNumber: number;
  className?: string;
}) => {
  const [modalOpen, setModalOpen] = useState(false);
  const isPreviewProposal = proposal.proposalId === PREVIEW_PROPOSAL_ID;
  const { data: userVotes } = useUserVotes({
    timestamp: proposal.proposal.timeCreated,
  });

  if (
    proposal.state !== 1 ||
    (!isPreviewProposal && (!userVotes || userVotes < 1))
  )
    return <Fragment />;

  return (
    <Fragment>
      <ModalWrapper
        className="w-full max-w-lg border border-skin-stroke bg-skin-backdrop"
        open={modalOpen}
        setOpen={setModalOpen}
      >
        <VoteModal
          proposal={proposal}
          proposalNumber={proposalNumber}
          setOpen={setModalOpen}
        />
      </ModalWrapper>
      <button
        className={`yc-dark-submit-blue w-full rounded-[18px] bg-[#1d9bf0] px-4 py-3 font-heading text-base text-white shadow-[0px_4.02px_0px_0px_#0f5f99] transition hover:-translate-y-0.5 hover:bg-[#45adf5] hover:shadow-[0px_6px_0px_0px_#0f5f99] active:translate-y-1 active:shadow-none sm:w-auto ${className}`}
        onClick={() => setModalOpen(true)}
      >
        Submit vote
      </button>
    </Fragment>
  );
};
