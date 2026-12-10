import CandidateGovernanceActions from "@/components/CandidateGovernanceActions";
import CandidateStatus from "@/components/CandidateStatus";
import GovernanceDetailHeading, { GovernanceBackLink } from "@/components/GovernanceDetailHeading";
import Layout from "@/components/Layout";
import ProposalTransactions from "@/components/ProposalTransactions";
import WalletIdentityLink from "@/components/WalletIdentityLink";
import { useProposalCandidate } from "@/hooks/fetch/useProposalCandidate";
import { CANDIDATE_DISCUSSION_LIMIT, CANDIDATE_HISTORY_LIMIT } from "@/services/nouns-builder/candidates";
import { isCandidateId } from "@/utils/governance-candidates";
import Head from "next/head";
import { useRouter } from "next/router";
import { useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

const markdownClasses = "prose mt-4 max-w-none break-words text-skin-base prose-headings:text-skin-base prose-strong:text-skin-base prose-a:text-skin-base prose-code:text-skin-base";
const sectionClasses = "yc-dark-surface rounded-2xl border border-skin-stroke bg-skin-fill p-5 sm:p-7";
const candidateDate = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "UTC" });
const discussionSignals = {
  FOR: { label: "For", color: "text-green-700 [[data-theme=dark]_&]:text-green-400" },
  AGAINST: { label: "Against", color: "text-red-700 [[data-theme=dark]_&]:text-red-400" },
  ABSTAIN: { label: "Abstain", color: "text-neutral-600 [[data-theme=dark]_&]:text-neutral-400" },
};
const candidatesBack = { href: "/candidates", label: "Back to candidates" };

export default function CandidatePage() {
  const router = useRouter();
  const id = isCandidateId(router.query.id) ? router.query.id : undefined;
  const { data: candidate, error, isLoading, mutate } = useProposalCandidate(id);
  const [selectedRevision, setSelectedRevision] = useState<string>();

  const title = candidate?.current.title || (candidate ? `Candidate ${candidate.candidateNumber}` : "Proposal candidate");
  const version = candidate?.history.find((entry) => entry.attestationUID === selectedRevision) ?? candidate?.current;
  const historic = Boolean(version && candidate && version.attestationUID !== candidate.current.attestationUID);
  const justPublished = router.query.published === "1";
  const pendingVersion = isCandidateId(router.query.revision) &&
    !candidate?.history.some((entry) => entry.proposalHash === router.query.revision);
  const loading = !router.isReady || isLoading;

  return (
    <Layout>
      <Head><title>{`${title} | Yellow Collective`}</title></Head>
      <main>
        {(loading || error || !candidate || !version) && (
          <div className="mb-6"><GovernanceBackLink {...candidatesBack} /></div>
        )}

        {loading ? (
          <p role="status">Loading candidate…</p>
        ) : error ? (
          <div role="alert">
            <p>Unable to load this candidate.</p>
            <button type="button" onClick={() => void mutate()} className="mt-3 font-bold underline">Try again</button>
          </div>
        ) : !candidate || !version ? (
          <div className={sectionClasses}>
            <h1 className="font-heading text-3xl font-bold">{justPublished ? "Candidate published" : "Candidate unavailable"}</h1>
            <p className="mt-3 text-skin-muted">
              {justPublished ? "Builder is indexing the transaction. This page checks for the candidate automatically." : "Check the link or return to the candidates list."}
            </p>
            {id && <button type="button" onClick={() => void mutate()} className="mt-3 font-bold underline">Check again</button>}
          </div>
        ) : (
          <>
            <header className="mb-6">
              <GovernanceDetailHeading
                back={candidatesBack}
                label={`Candidate ${candidate.candidateNumber}`}
                status={<CandidateStatus state={candidate.proposal ? "submitted" : candidate.current.revoked ? "revoked" : "open"} />}
                title={version.title || title}
                proposer={candidate.proposer}
                authorNote={<> · {candidateDate.format(Number(candidate.createdAt) * 1_000)}</>}
              />
              {pendingVersion && (
                <p role="status" className="mt-3 text-sm text-skin-muted">The published revision is still indexing. The page refreshes automatically.</p>
              )}
            </header>

            <div className="min-w-0 space-y-5">
              <CandidateGovernanceActions
                key={candidate.id}
                candidate={candidate}
                historic={historic || pendingVersion}
                onRefresh={() => mutate()}
              />
              <section className={sectionClasses}>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h2 className="font-heading text-2xl font-bold">Description</h2>
                  <label className="flex items-center gap-2 text-sm">
                    Version
                    <select
                      value={version.attestationUID}
                      onChange={(event) => setSelectedRevision(event.target.value)}
                      className="max-w-full rounded-lg border border-skin-stroke bg-skin-backdrop px-2 py-1.5 text-skin-base"
                    >
                      {candidate.history.map((entry) => (
                        <option key={entry.attestationUID} value={entry.attestationUID}>
                          {entry.versionNumber}{entry.attestationUID === candidate.current.attestationUID ? " (current)" : entry.revoked ? " (revoked)" : ""}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
                {Number(candidate.versionCount) > CANDIDATE_HISTORY_LIMIT && (
                  <p className="mt-2 text-sm text-skin-muted">Showing the latest {CANDIDATE_HISTORY_LIMIT} revisions.</p>
                )}
                {version.description ? (
                  <ReactMarkdown className={markdownClasses} remarkPlugins={[remarkGfm]} skipHtml>{version.description}</ReactMarkdown>
                ) : <p className="mt-4 text-skin-muted">No description was provided.</p>}
              </section>
              <ProposalTransactions showRawCalldata transactions={version.targets.map((target, index) => ({
                target,
                value: version.values[index],
                calldata: version.calldatas[index],
              }))} />
            </div>

            <section id="discussion" tabIndex={-1} aria-labelledby="candidate-discussion-heading" className={`mt-5 scroll-mt-6 ${sectionClasses}`}>
              <h2 id="candidate-discussion-heading" className="font-heading text-2xl font-bold">Discussion</h2>
              <dl className="mt-3 flex flex-wrap gap-x-6 gap-y-2 text-sm">
                {[["For", candidate.currentForCount], ["Against", candidate.currentAgainstCount], ["Abstain", candidate.currentAbstainCount]].map(([label, count]) => (
                  <div key={label} className="flex items-baseline gap-2">
                    <dt className="text-skin-muted">{label}</dt><dd className="font-bold">{count}</dd>
                  </div>
                ))}
              </dl>
              <p className="mt-2 text-sm text-skin-muted">Signals show sentiment before a proposal enters formal voting.</p>
              {Number(candidate.commentCount) > CANDIDATE_DISCUSSION_LIMIT && (
                <p className="mt-2 text-sm text-skin-muted">Showing the latest {CANDIDATE_DISCUSSION_LIMIT} discussion entries.</p>
              )}
              {candidate.comments.length > 0 ? (
                <ul className="mt-4 divide-y divide-skin-stroke">
                  {candidate.comments.map((comment) => (
                    <li key={comment.id} className="py-4 first:pt-0 last:pb-0">
                      <div className="flex flex-wrap gap-x-3 gap-y-1 text-sm text-skin-muted">
                        <WalletIdentityLink address={comment.commenter} className="font-bold text-skin-base underline" />
                        {comment.support !== "NONE" && (
                          <span>
                            <span className={discussionSignals[comment.support].color}>{discussionSignals[comment.support].label}</span>
                            {" · "}{comment.voteWeight} {comment.voteWeight === "1" ? "vote" : "votes"}
                          </span>
                        )}
                        <span>{candidateDate.format(Number(comment.createdAt) * 1_000)}</span>
                      </div>
                      {comment.comment && (
                        <ReactMarkdown className={markdownClasses} remarkPlugins={[remarkGfm]} skipHtml>{comment.comment}</ReactMarkdown>
                      )}
                    </li>
                  ))}
                </ul>
              ) : <p className="mt-4 text-skin-muted">No comments or signals yet.</p>}
            </section>
          </>
        )}
      </main>
    </Layout>
  );
}
