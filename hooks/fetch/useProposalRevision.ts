import type { Proposal } from "@/services/nouns-builder/governor";
import useSWR from "swr";

export const useProposalRevision = (
  governorAddress?: string,
  proposalId?: string
) =>
  useSWR<Proposal | null>(
    governorAddress && proposalId && /^0x[a-f\d]{64}$/i.test(proposalId)
      ? `/api/governor/${governorAddress}/proposals/${proposalId}`
      : undefined,
    async (url: string) => {
      const response = await fetch(url);
      if (!response.ok) throw new Error("Unable to load proposal revision");
      return response.json() as Promise<Proposal | null>;
    }
  );
