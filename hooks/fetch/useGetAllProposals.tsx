import { Proposal } from "@/services/nouns-builder/governor";
import useSWR from "swr";

export const useGetAllProposals = ({
  governorContract,
}: {
  governorContract?: string;
}) => {
  return useSWR<Proposal[]>(
    governorContract ? `/api/governor/${governorContract}/proposals` : undefined,
    async (url: string) => {
      const response = await fetch(url);
      if (!response.ok) throw new Error("Unable to load proposals.");
      const data = await response.json();
      if (!Array.isArray(data)) throw new Error("Invalid proposal response.");
      return data as Proposal[];
    }
  );
};
