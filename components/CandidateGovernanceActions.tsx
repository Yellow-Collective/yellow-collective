import WalletIdentityLink from "@/components/WalletIdentityLink";
import { governanceSecondaryButtonClass } from "@/components/governance-styles";
import { fetchProposalCandidate } from "@/hooks/fetch/useProposalCandidate";
import type { ProposalCandidate } from "@/services/nouns-builder/candidates";
import { BigNumber } from "@/utils/ethers-compat";
import {
  candidatePublicClient,
  candidateTransactionUrl,
  CANDIDATE_CHAIN_ID,
  getCandidateActionError,
  getSponsorshipPayload,
  matchesCandidateAttestation,
  readCandidateSupport,
  verifyCandidateSponsorship,
  YELLOW_CANDIDATE_GOVERNOR,
  YELLOW_CANDIDATE_TOKEN,
} from "@/utils/candidate-chain";
import {
  buildCandidateCommentAttestation,
  buildSponsorshipAttestation,
  candidateEasAbi,
  candidateGovernorAbi,
  CANDIDATE_EAS_ADDRESS,
  CANDIDATE_EXPIRATION_SECONDS,
  MAX_CANDIDATE_COMMENT_LENGTH,
  type CandidateSignal,
  type Sponsorship,
} from "@/utils/governance-candidates";
import { useConnectModal } from "@rainbow-me/rainbowkit";
import Link from "next/link";
import { useRef, useState, type FormEvent } from "react";
import useSWR from "swr";
import { encodeFunctionData, getAddress, parseAbi, parseEventLogs, type Address, type Hex } from "viem";
import { useAccount, useNetwork, useSigner, useSignTypedData, useSwitchNetwork } from "wagmi";

type WalletAction = "sign" | "publish" | "promote" | "comment";
type DraftSponsorship = Sponsorship & { proposalHash: Hex };
type PublishedSponsorship = DraftSponsorship & { uid: Hex; indexingUntil: bigint };
type ExpectedAttestation = ReturnType<typeof buildSponsorshipAttestation>;
type SentAction = {
  hash: Hex;
  action: Exclude<WalletAction, "sign">;
  account: Address;
  proposalHash: Hex;
  attestation?: ExpectedAttestation;
  sponsorship?: DraftSponsorship;
};

const buttonClass = "w-full rounded-xl border border-skin-stroke bg-accent px-4 py-2.5 text-center font-heading font-bold text-secondary disabled:cursor-not-allowed disabled:opacity-55";
const raisedButtonClass = "min-h-11 rounded-[18px] px-4 py-3 text-center font-heading text-base leading-tight text-white shadow-[0px_4.02px_0px_0px_var(--candidate-action-shadow)] transition enabled:hover:shadow-[0px_6px_0px_0px_var(--candidate-action-shadow)] motion-safe:enabled:hover:-translate-y-0.5 motion-safe:enabled:active:translate-y-1 enabled:active:!shadow-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[rgb(var(--color-proposal-highlighted))] disabled:cursor-not-allowed disabled:opacity-55";
const signalButtonTones: Record<CandidateSignal, string> = {
  NONE: "yc-dark-submit-blue bg-[#0066cc] enabled:hover:bg-[#075eae] [--candidate-action-shadow:#004c99]",
  FOR: "bg-[#15803d] enabled:hover:bg-[#166534] [--candidate-action-shadow:#14532d]",
  AGAINST: "bg-skin-proposal-danger enabled:hover:bg-[#b91c1c] [--candidate-action-shadow:#a90f0c]",
  ABSTAIN: "bg-skin-proposal-muted enabled:hover:bg-[#626262] [--candidate-action-shadow:#4f4f4f]",
};
const blueButtonClass = `${raisedButtonClass} ${signalButtonTones.NONE}`;
const secondaryButtonClass = "rounded-lg border border-skin-stroke px-3 py-2 font-heading text-sm font-bold disabled:cursor-not-allowed disabled:opacity-55";
const statusLabels = {
  sign: "Confirm the sponsorship signature in your wallet.",
  publish: "Confirm the sponsorship transaction in your wallet.",
  promote: "Confirm the proposal transaction in your wallet.",
  comment: "Confirm the discussion transaction in your wallet.",
};
const receiptAbi = parseAbi([
  "event Attested(address indexed recipient, address indexed attester, bytes32 uid, bytes32 indexed schemaUID)",
  "event ProposalSignersSet(bytes32 proposalId, address[] signers)",
]);
const same = (a?: string, b?: string) => Boolean(a && b && a.toLowerCase() === b.toLowerCase());

type Props = {
  candidate: ProposalCandidate;
  historic: boolean;
  onRefresh: () => Promise<unknown>;
};

export default function CandidateGovernanceActions({ candidate, historic, onRefresh }: Props) {
  const { address } = useAccount();
  const { chain } = useNetwork();
  const { data: signer } = useSigner({ chainId: CANDIDATE_CHAIN_ID });
  const { openConnectModal } = useConnectModal();
  const { switchNetworkAsync } = useSwitchNetwork();
  const { signTypedDataAsync } = useSignTypedData();
  const wallet = useRef({ address, chain, signer });
  wallet.current = { address, chain, signer };

  const [signature, setSignature] = useState<DraftSponsorship>();
  const [sent, setSent] = useState<SentAction>();
  const [promotedHash, setPromotedHash] = useState<Hex>();
  const [publishedSponsorship, setPublishedSponsorship] = useState<PublishedSponsorship>();
  const [action, setAction] = useState<WalletAction>();
  const [walletError, setWalletError] = useState("");
  const [notice, setNotice] = useState("");
  const [comment, setComment] = useState("");
  const [signal, setSignal] = useState<CandidateSignal>("NONE");
  const [extraSponsors, setExtraSponsors] = useState<{
    version: Hex;
    page: number;
    signatures: ProposalCandidate["signatures"];
    hasMore: boolean;
  }>();
  const [loadingSponsors, setLoadingSponsors] = useState(false);
  const [loadSponsorsError, setLoadSponsorsError] = useState("");
  const locked = useRef(false);
  const extra = extraSponsors?.version === candidate.current.attestationUID ? extraSponsors : undefined;
  const candidateWithSponsors = extra ? {
    ...candidate,
    signatures: [...candidate.signatures, ...extra.signatures],
  } : candidate;
  const moreSponsors = extra?.hasMore ?? candidate.signaturesTruncated;
  const { data: support, error: supportError, mutate: refreshSupport } = useSWR(
    candidate.proposal || candidate.current.revoked
      ? null
      : [
          "yellow-candidate-support",
          candidate.current.attestationUID,
          candidateWithSponsors.signatures,
          address ?? "",
        ],
    () => readCandidateSupport(candidateWithSponsors, address),
    { refreshInterval: 30_000, shouldRetryOnError: false }
  );

  const currentHash = candidate.current.proposalHash;
  const isCreator = same(address, candidate.proposer);
  const onBase = chain?.id === CANDIDATE_CHAIN_ID;
  const busy = Boolean(action || sent);
  const signedCurrent = signature && same(signature.proposalHash, currentHash) && same(signature.signer, address);
  const justSponsored = Boolean(support && publishedSponsorship &&
    same(publishedSponsorship.proposalHash, currentHash) && same(publishedSponsorship.signer, address) &&
    publishedSponsorship.nonce === support.viewerNonce && publishedSponsorship.indexingUntil > support.blockTimestamp &&
    !candidateWithSponsors.signatures.some(({ attestationUID }) => same(attestationUID, publishedSponsorship.uid)));
  const effectiveSignal = support?.viewerCanSignal ? signal : "NONE";
  const formalProposalId = candidate.proposal?.proposalId ?? promotedHash ?? (support?.isPromoted ? currentHash : undefined);
  const isOpen = !historic && !formalProposalId && !candidate.current.revoked;
  const currentVotes = (support?.proposerVotes ?? 0n) + (support?.sponsorVotes ?? 0n);
  const canPromote = Boolean(
    support?.isAttested && support.calls.targets.length > 0 &&
    support.sponsors.length && currentVotes >= support.required
  );

  async function withAction(kind: WalletAction, operation: () => Promise<void>) {
    if (locked.current) return;
    locked.current = true;
    setAction(kind);
    setWalletError("");
    setNotice("");
    try {
      await operation();
    } catch (error) {
      setWalletError(getCandidateActionError(error));
    } finally {
      locked.current = false;
      setAction(undefined);
    }
  }

  async function getCurrentSigner(account: Address) {
    const current = wallet.current;
    if (!same(current.address, account) || current.chain?.id !== CANDIDATE_CHAIN_ID || !current.signer) {
      throw new Error("Connect the same wallet on Base and try again.");
    }
    const [signerAddress, signerChain] = await Promise.all([
      current.signer.getAddress(), current.signer.getChainId(),
    ]);
    if (!same(signerAddress, account) || signerChain !== CANDIDATE_CHAIN_ID ||
        !same(wallet.current.address, account) || wallet.current.chain?.id !== CANDIDATE_CHAIN_ID) {
      throw new Error("The wallet or network changed. Review the action and try again.");
    }
    return current.signer;
  }

  async function getFreshCandidate() {
    if (!address || !isOpen || sent) throw new Error("Review the current candidate and connect your wallet.");
    const fresh = await fetchProposalCandidate(candidate.id);
    if (!fresh || !same(fresh.current.attestationUID, candidate.current.attestationUID) || fresh.current.revoked || fresh.proposal) {
      void onRefresh();
      throw new Error("The candidate changed. Refresh and review the current revision.");
    }
    if (extra && extra.page > 1) {
      const otherPages = await Promise.all(Array.from({ length: extra.page - 1 }, (_, index) =>
        fetchProposalCandidate(candidate.id, index + 2)
      ));
      for (const page of otherPages) {
        if (!page || !same(page.current.attestationUID, fresh.current.attestationUID)) {
          throw new Error("The candidate changed. Refresh and review the current revision.");
        }
        fresh.signatures.push(...page.signatures);
      }
    }
    const live = await readCandidateSupport(fresh, address);
    if (!live.isAttested || live.isPromoted) {
      void onRefresh();
      throw new Error("The current candidate is unavailable for this action.");
    }
    return { fresh, live, account: getAddress(address) };
  }

  async function loadMoreSponsors() {
    if (loadingSponsors) return;
    setLoadingSponsors(true);
    setLoadSponsorsError("");
    try {
      const page = (extra?.page ?? 1) + 1;
      const next = await fetchProposalCandidate(candidate.id, page);
      if (!next || !same(next.current.attestationUID, candidate.current.attestationUID)) {
        void onRefresh();
        throw new Error("The candidate changed. Review the latest version.");
      }
      setExtraSponsors({ version: next.current.attestationUID, page,
        signatures: [...(extra?.signatures ?? []), ...next.signatures], hasMore: next.signaturesTruncated });
    } catch (error) {
      setLoadSponsorsError(getCandidateActionError(error));
    } finally {
      setLoadingSponsors(false);
    }
  }

  async function confirmReceipt(transaction: SentAction) {
    let receipt;
    try {
      receipt = await candidatePublicClient.waitForTransactionReceipt({ hash: transaction.hash, timeout: 60_000 });
    } catch {
      setNotice("Confirmation is still pending. Check the transaction before retrying.");
      return;
    }
    if (receipt.status !== "success") {
      setSent(undefined);
      throw new Error("The transaction reverted. Review the candidate and try again.");
    }
    const logs = parseEventLogs({ abi: receiptAbi, logs: receipt.logs });
    const attestation = transaction.attestation;
    let matchedAttestationUid: Hex | undefined;
    if (attestation) {
      for (const log of logs) {
        if (log.eventName === "Attested" && same(log.address, CANDIDATE_EAS_ADDRESS) &&
            same(log.args.attester, transaction.account) && same(log.args.recipient, YELLOW_CANDIDATE_TOKEN) &&
            same(log.args.schemaUID, attestation.schema) &&
            await matchesCandidateAttestation(log.args.uid, transaction.account, attestation, receipt.blockNumber)) {
          matchedAttestationUid = log.args.uid;
          break;
        }
      }
    }
    const matchingReceipt = attestation ? Boolean(matchedAttestationUid) : logs.some((log) =>
      log.eventName === "ProposalSignersSet" && same(log.address, YELLOW_CANDIDATE_GOVERNOR) &&
      same(log.args.proposalId, transaction.proposalHash));
    setSent(undefined);
    if (!matchingReceipt) throw new Error("The expected governance event was missing. Check the transaction before retrying.");

    if (transaction.action === "promote") {
      setPromotedHash(transaction.proposalHash);
      setNotice("Proposal submitted on Base. The proposal page may take a moment to index.");
    } else if (transaction.action === "publish" && transaction.sponsorship && matchedAttestationUid) {
      setPublishedSponsorship({ ...transaction.sponsorship, uid: matchedAttestationUid,
        indexingUntil: BigInt(Math.floor(Date.now() / 1000) + 120) });
      setSignature(undefined);
      setNotice("Sponsorship published on Base. The sponsor list may take a moment to refresh.");
    } else {
      setComment("");
      setSignal("NONE");
      setNotice("Discussion entry published on Base. It may take a moment to appear.");
    }
    void onRefresh();
    void refreshSupport();
  }

  async function send(
    account: Address,
    to: Address,
    data: Hex,
    kind: SentAction["action"],
    attestation?: ExpectedAttestation,
    sponsorship?: DraftSponsorship
  ) {
    const activeSigner = await getCurrentSigner(account);
    const transaction = await activeSigner.sendTransaction({ to, data, value: 0 });
    const pending = { hash: transaction.hash as Hex, action: kind, account, proposalHash: currentHash, attestation, sponsorship };
    setSent(pending);
    setNotice("Transaction submitted. Waiting for confirmation on Base.");
    await confirmReceipt(pending);
  }

  async function signSponsorship() {
    const { fresh, live, account } = await getFreshCandidate();
    if (same(account, fresh.proposer) || live.viewerVotes === 0n || live.viewerHasSponsored || !live.calls.targets.length) {
      throw new Error("This wallet is ineligible to sponsor this candidate.");
    }

    await getCurrentSigner(account);
    const sponsor = {
      signer: account,
      nonce: live.viewerNonce,
      deadline: live.blockTimestamp + BigInt(CANDIDATE_EXPIRATION_SECONDS),
    };
    const payload = getSponsorshipPayload(live.domain, fresh, sponsor);
    const sig = await signTypedDataAsync({
      domain: payload.domain,
      types: { Proposal: payload.types.Proposal.map((field) => ({ ...field })) },
      value: {
        ...payload.message,
        nonce: BigNumber.from(sponsor.nonce.toString()),
        deadline: BigNumber.from(sponsor.deadline.toString()),
      },
    });
    await getCurrentSigner(account);
    if (!await verifyCandidateSponsorship(live.domain, fresh, { ...sponsor, sig: sig as Hex }, live.blockNumber)) {
      throw new Error("This wallet's signature could not be verified for Builder sponsorship.");
    }
    setSignature({ ...sponsor, sig: sig as Hex, proposalHash: fresh.current.proposalHash });
    setNotice("Signature received. Publish it on Base to add your sponsorship.");
  }

  async function publishSponsorship() {
    const { fresh, live, account } = await getFreshCandidate();
    if (!signedCurrent || !signature || signature.nonce !== live.viewerNonce ||
        signature.deadline < live.blockTimestamp || live.viewerVotes === 0n ||
        !await verifyCandidateSponsorship(live.domain, fresh, signature, live.blockNumber)) {
      setSignature(undefined);
      throw new Error("This signature is no longer valid. Review the candidate and sign again.");
    }
    if (live.viewerHasSponsored) throw new Error("This wallet has already sponsored the current revision.");

    const args = [buildSponsorshipAttestation(YELLOW_CANDIDATE_TOKEN, fresh.id, currentHash, signature)] as const;
    await candidatePublicClient.simulateContract({
      account, address: CANDIDATE_EAS_ADDRESS, abi: candidateEasAbi, functionName: "attest", args,
    });
    await send(account, CANDIDATE_EAS_ADDRESS, encodeFunctionData({ abi: candidateEasAbi, functionName: "attest", args }), "publish", args[0], signature);
  }

  async function promote() {
    const { fresh, live, account } = await getFreshCandidate();
    if (!same(account, fresh.proposer) || !live.calls.targets.length ||
        !live.sponsors.length || live.proposerVotes + live.sponsorVotes < live.required) {
      throw new Error("Only the candidate creator can submit with enough current sponsor voting power.");
    }

    const { targets, values, calldatas, description } = live.calls;
    const args = [live.sponsors, targets, values, calldatas, description] as const;
    await candidatePublicClient.simulateContract({
      account, address: YELLOW_CANDIDATE_GOVERNOR, abi: candidateGovernorAbi, functionName: "proposeBySigs", args,
    });
    await send(account, YELLOW_CANDIDATE_GOVERNOR, encodeFunctionData({
      abi: candidateGovernorAbi, functionName: "proposeBySigs", args,
    }), "promote");
  }

  function publishDiscussion(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void withAction("comment", async () => {
      const { fresh, live, account } = await getFreshCandidate();
      if (effectiveSignal !== "NONE" && !live.viewerCanSignal) {
        throw new Error("Collective Noun ownership or delegated voting power is required to signal.");
      }
      const args = [buildCandidateCommentAttestation(YELLOW_CANDIDATE_TOKEN, fresh.id, effectiveSignal, comment)] as const;
      await candidatePublicClient.simulateContract({
        account, address: CANDIDATE_EAS_ADDRESS, abi: candidateEasAbi, functionName: "attest", args,
      });
      await send(account, CANDIDATE_EAS_ADDRESS, encodeFunctionData({ abi: candidateEasAbi, functionName: "attest", args }), "comment", args[0]);
    });
  }

  const showSponsorshipActions = !formalProposalId && !candidate.current.revoked && !historic && !supportError && support?.isAttested;
  const discussionLink = (
    <a href="#discussion" className={`${governanceSecondaryButtonClass} shrink-0`}>
      Discussion
    </a>
  );

  return (
    <aside className="w-full rounded-2xl border border-skin-stroke bg-skin-fill p-5 sm:p-6" aria-labelledby="candidate-sponsors">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="candidate-sponsors" className="font-heading text-2xl font-bold">Sponsorship</h2>
        {!showSponsorshipActions && discussionLink}
      </div>
      {formalProposalId ? (
        <>
          <Link href={`/vote/${formalProposalId}`} className="mt-3 inline-block font-heading font-bold underline">View submitted proposal</Link>
          {Boolean(candidate.proposal?.signers?.length) && (
            <div className="mt-4 text-sm">
              <p className="font-semibold">Sponsors at submission</p>
              <ul className="mt-2 space-y-1">
                {candidate.proposal?.signers?.map(({ signer: sponsor }) => (
                  <li key={sponsor}><WalletIdentityLink address={sponsor} className="underline" /></li>
                ))}
              </ul>
            </div>
          )}
        </>
      ) : candidate.current.revoked ? (
        <p className="mt-3 text-skin-muted">The current candidate was revoked.</p>
      ) : historic ? (
        <p className="mt-3 text-skin-muted">Switch to the current published version to take action.</p>
      ) : supportError ? (
        <div className="mt-3 text-sm" role="alert">
          <p>Unable to verify the candidate and voting power on Base.</p>
          <button type="button" className="mt-2 font-bold underline" onClick={() => void refreshSupport()}>Try again</button>
        </div>
      ) : !support ? (
        <p className="mt-3 text-skin-muted" role="status">Checking voting power on Base…</p>
      ) : !support.isAttested ? (
        <p className="mt-3 text-skin-muted">This revision is no longer available on Base.</p>
      ) : (
        <div className="mt-3 grid gap-5 md:grid-cols-[minmax(0,1fr)_minmax(275px,380px)] md:items-start">
          <div className="min-w-0">
            <div className="flex flex-wrap items-start gap-x-8 gap-y-4">
              <div>
                <div className="font-heading text-3xl font-bold">{currentVotes.toString()} / {support.required.toString()}</div>
                <p className="mt-1 text-sm text-skin-muted">Votes toward proposal submission</p>
              </div>
              <dl className="flex flex-wrap gap-x-8 gap-y-3 text-sm">
                <div className="flex flex-col-reverse gap-1">
                  <dt className="text-skin-muted">Creator voting power</dt>
                  <dd className="font-heading text-3xl font-bold">{support.proposerVotes.toString()}</dd>
                </div>
                <div className="flex flex-col-reverse gap-1">
                  <dt className="text-skin-muted">Sponsor voting power</dt>
                  <dd className="font-heading text-3xl font-bold">{support.sponsorVotes.toString()}</dd>
                </div>
              </dl>
            </div>
            {support.sponsors.length > 0 && (
              <ul className="mt-3 space-y-1 border-t border-skin-stroke pt-3 text-sm">
                {support.sponsors.map(({ signer: sponsor, votes }) => (
                  <li className="flex flex-wrap justify-between gap-2" key={sponsor}>
                    <WalletIdentityLink address={sponsor} className="underline" />
                    <span>{votes.toString()} {votes === 1n ? "vote" : "votes"}</span>
                  </li>
                ))}
              </ul>
            )}
            {moreSponsors && (
              <button type="button" onClick={() => void loadMoreSponsors()} disabled={loadingSponsors || busy}
                className={`mt-3 ${secondaryButtonClass}`}>
                {loadingSponsors ? "Checking signatures…" : "Check more signatures"}
              </button>
            )}
            {loadSponsorsError && <p className="mt-2 text-sm" role="alert">{loadSponsorsError}</p>}
          </div>

          <div className="flex flex-wrap items-start gap-3 md:self-center">
            {discussionLink}
            <div className="min-w-[8rem] flex-1 space-y-3">
              {!address ? (
                <button type="button" className={`${blueButtonClass} w-full`} onClick={openConnectModal} disabled={!openConnectModal}>Connect wallet</button>
              ) : !onBase ? (
                switchNetworkAsync ? (
                  <button type="button" className={buttonClass} onClick={() => {
                    setWalletError("");
                    void switchNetworkAsync(CANDIDATE_CHAIN_ID).catch((error) => setWalletError(getCandidateActionError(error)));
                  }}>Switch to Base</button>
                ) : <p className="text-sm text-skin-muted">Switch your wallet to Base to take action.</p>
              ) : isCreator ? (
                <>
                  <Link href={`/create-proposal?candidate=${candidate.id}`} className={`block ${secondaryButtonClass}`}>Edit candidate</Link>
                  {canPromote ? (
                    <>
                      <button type="button" className={buttonClass} disabled={busy || !signer} onClick={() => void withAction("promote", promote)}>
                        Submit as proposal
                      </button>
                      <p className="text-sm text-skin-muted">This transaction starts the proposal’s onchain governance process.</p>
                    </>
                  ) : (
                    <p className="text-sm text-skin-muted">
                      {!support.calls.targets.length ? "Add a transaction before submitting this candidate as a proposal." :
                        !support.sponsors.length ? "Collect at least one sponsor to submit from this page." :
                        "Collect more sponsor voting power to submit as a proposal."}
                    </p>
                  )}
                </>
              ) : support.viewerHasSponsored || justSponsored ? (
                <p className="text-sm font-semibold">You sponsored this revision.</p>
              ) : support.viewerVotes > 0n && support.calls.targets.length > 0 ? (
                <>
                  <button type="button" className={`${blueButtonClass} w-full`} disabled={busy || !signer} onClick={() =>
                    signedCurrent ? void withAction("publish", publishSponsorship) : void withAction("sign", signSponsorship)}>
                    {signedCurrent ? "Publish sponsorship" : "Sign sponsorship"}
                  </button>
                  <p className="text-sm text-skin-muted">{signedCurrent
                    ? "Publishing records your signature in an attestation and uses Base gas."
                    : "You’ll sign for the current text and transactions. Publishing the signature is a separate wallet action."}</p>
                </>
              ) : <p className="text-sm text-skin-muted">{support.calls.targets.length ? "Delegated voting power is required to sponsor." : "Sponsorship opens when the candidate includes a transaction."}</p>}
            </div>
          </div>

          {address && onBase && (
            <form className="space-y-3 border-t border-skin-stroke pt-5 md:col-span-2" onSubmit={publishDiscussion}>
              <label className="block text-sm font-semibold" htmlFor="candidate-comment">Comment</label>
              <textarea id="candidate-comment" rows={3} maxLength={MAX_CANDIDATE_COMMENT_LENGTH}
                className="w-full rounded-lg border border-skin-stroke bg-skin-backdrop p-2 text-skin-base"
                value={comment} disabled={busy} onChange={(event) => setComment(event.target.value)} />
              <div className="flex items-center gap-1.5 sm:gap-2">
                {support.viewerCanSignal && (
                  <label className="flex shrink-0 items-center gap-1.5 text-sm sm:gap-2">
                    Signal
                    <select className="rounded-lg border border-skin-stroke bg-skin-backdrop px-2 py-1 text-skin-base"
                      value={effectiveSignal} disabled={busy} onChange={(event) => setSignal(event.target.value as CandidateSignal)}>
                      <option value="NONE">No signal</option>
                      <option value="FOR">For</option>
                      <option value="AGAINST">Against</option>
                      <option value="ABSTAIN">Abstain</option>
                    </select>
                  </label>
                )}
                <button type="submit" className={`${raisedButtonClass} ${signalButtonTones[effectiveSignal]} min-w-0 max-sm:px-2`} disabled={busy || !signer || (!comment.trim() && effectiveSignal === "NONE")}>
                  Publish {effectiveSignal === "NONE" ? "comment" : "signal"}
                </button>
              </div>
            </form>
          )}
        </div>
      )}
      {action && !notice && <p className="mt-4 text-sm" role="status">{statusLabels[action]}</p>}
      {notice && <p className="mt-4 text-sm" role="status">{notice}</p>}
      {walletError && <p className="mt-4 text-sm text-skin-base" role="alert">{walletError}</p>}
      {sent && (
        <div className="mt-3 flex flex-wrap items-center gap-3 text-sm">
          <a target="_blank" rel="noreferrer" className="underline" href={candidateTransactionUrl(sent.hash)}>View transaction</a>
          <button type="button" disabled={Boolean(action)} className={secondaryButtonClass}
            onClick={() => void withAction(sent.action, () => confirmReceipt(sent))}>
            Check confirmation
          </button>
        </div>
      )}
    </aside>
  );
}
