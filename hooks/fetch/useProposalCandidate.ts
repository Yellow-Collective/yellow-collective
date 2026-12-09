import type { ProposalCandidate } from "@/services/nouns-builder/candidates";
import { isCandidateId } from "@/utils/governance-candidates";
import useSWR from "swr";
import type { Hex } from "viem";

export async function wasCandidateRevisionPublished(candidateId: Hex, proposalHash: Hex) {
  const response = await fetch(`/api/candidates/${candidateId}?revision=${proposalHash}`, { cache: "no-store" });
  if (!response.ok) throw new Error("Unable to check this candidate’s revision history. Try again.");
  const result: { exists: boolean } = await response.json();
  return result.exists;
}

export async function fetchProposalCandidate(candidateId: string, sponsorPage = 1): Promise<ProposalCandidate | null> {
  if (!isCandidateId(candidateId)) return null;
  const url = `/api/candidates/${candidateId.toLowerCase()}`;
  const response = await fetch(sponsorPage === 1 ? url : `${url}?sponsors=${sponsorPage}`, { cache: "no-store" });
  if (!response.ok) throw new Error("Unable to load this candidate. Try again.");
  return response.json();
}

export function useProposalCandidate(candidateId?: string) {
  return useSWR<ProposalCandidate | null>(
    isCandidateId(candidateId) ? `/api/candidates/${candidateId.toLowerCase()}` : null,
    () => fetchProposalCandidate(candidateId ?? ""),
    { refreshInterval: 15_000 }
  );
}
