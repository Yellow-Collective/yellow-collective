import CandidateStatus from "@/components/CandidateStatus";
import { GovernanceBackLink } from "@/components/GovernanceDetailHeading";
import Layout from "@/components/Layout";
import WalletIdentityLink from "@/components/WalletIdentityLink";
import { governanceCardClass, governanceCreateButtonClass } from "@/components/governance-styles";
import { supportsYellowCandidates, type CandidateSummary } from "@/services/nouns-builder/candidates";
import Head from "next/head";
import Link from "next/link";
import { useRouter } from "next/router";
import useSWR from "swr";

type CandidatePage = { candidates: CandidateSummary[]; hasNextPage: boolean };

const noticeClass = "rounded-2xl border border-skin-stroke bg-skin-muted p-8 text-base text-secondary md:text-lg";

export default function CandidatesPage() {
  const router = useRouter();
  const rawPage = router.query.page;
  const page = typeof rawPage === "string" && /^[1-9][0-9]{0,3}$/.test(rawPage)
    ? Number(rawPage)
    : 1;
  const { data, error, isLoading, mutate } = useSWR<CandidatePage>(
    supportsYellowCandidates ? `/api/candidates?page=${page}` : null
  );

  return (
    <Layout>
      <Head><title>Proposal candidates | Yellow Collective</title></Head>
      <main className="mx-auto flex w-full max-w-[1120px] flex-col gap-8 pb-12">
        <div className="flex flex-col items-center gap-5 md:flex-row md:justify-between">
          <div className="flex w-full min-w-0 items-start gap-4 md:w-auto">
            <GovernanceBackLink href="/proposals" label="Back to proposals" />
            <div>
              <h1 className="text-[36px] leading-none md:text-[44px]">Proposal candidates</h1>
              <p className="mt-3 max-w-xl text-secondary md:text-lg">Review drafts, discuss ideas, and sponsor proposals for a DAO vote.</p>
            </div>
          </div>
          {supportsYellowCandidates && (
            <Link href="/create-proposal?candidate=1" className={`${governanceCreateButtonClass} shrink-0`}>
              Create candidate
            </Link>
          )}
        </div>

        {!supportsYellowCandidates ? (
          <p className={noticeClass}>Candidates are available for Yellow Collective on Base.</p>
        ) : error ? (
          <div className={noticeClass} role="alert">
            <p>Unable to load candidates.</p>
            <button type="button" onClick={() => void mutate()} className="mt-3 font-bold underline">Try again</button>
          </div>
        ) : isLoading || !data ? (
          <p role="status" className={noticeClass}>Loading candidates…</p>
        ) : !data.candidates.length ? (
          <p className={noticeClass}>
            {page === 1 ? "No candidates have been published yet." : "No candidates on this page."}
          </p>
        ) : (
          <ul className="flex flex-col gap-5">
            {data.candidates.map((candidate) => (
              <li key={candidate.id} className={`${governanceCardClass} relative focus-within:ring-2 focus-within:ring-[rgb(var(--color-proposal-highlighted))] focus-within:ring-offset-2`}>
                <div className="font-heading text-xl text-skin-base">{candidate.candidateNumber}</div>
                <div className="min-w-0">
                  <h2 className="break-words font-heading text-xl leading-tight text-skin-base md:text-2xl">
                    <Link href={`/candidates/${candidate.id}`} className="after:absolute after:inset-0 after:rounded-2xl focus-visible:underline">
                      {candidate.title || `Candidate ${candidate.candidateNumber}`}
                    </Link>
                  </h2>
                  <div className="mt-3 text-base text-secondary md:text-lg">
                    <WalletIdentityLink address={candidate.proposer} className="relative z-10 underline" />
                  </div>
                </div>
                <CandidateStatus
                  state={candidate.proposal ? "submitted" : "open"}
                  className="col-start-2 justify-self-start text-xs md:col-start-auto md:justify-self-end md:text-base"
                />
              </li>
            ))}
          </ul>
        )}
        {data && (page > 1 || data.hasNextPage) && (
          <nav aria-label="Candidate pages" className="flex flex-wrap items-center justify-between gap-4 text-sm">
            {page > 1 ? <Link className="font-bold underline" href={`/candidates?page=${page - 1}`}>Previous page</Link> : <span />}
            <span>Page {page}</span>
            {data.hasNextPage && page < 9999 ? <Link className="font-bold underline" href={`/candidates?page=${page + 1}`}>Next page</Link> : <span />}
          </nav>
        )}
      </main>
    </Layout>
  );
}
