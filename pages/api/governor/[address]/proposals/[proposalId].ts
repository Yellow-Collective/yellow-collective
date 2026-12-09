import { getProposalRevision } from "@/services/nouns-builder/governor";
import { publicApiRead } from "@/utils/public-api-read";
import type { NextApiRequest, NextApiResponse } from "next";
import { isAddress } from "viem";

export default publicApiRead(async (req: NextApiRequest, res: NextApiResponse) => {
  const { address, proposalId } = req.query;
  if (
    typeof address !== "string" || !isAddress(address, { strict: false }) ||
    typeof proposalId !== "string" || !/^0x[a-f\d]{64}$/i.test(proposalId)
  ) {
    return res.status(400).json({ error: "Invalid Governor or proposal ID." });
  }

  const proposal = await getProposalRevision(address, proposalId);
  res.setHeader(
    "Cache-Control",
    proposal ? "s-maxage=10, stale-while-revalidate=10" : "no-store"
  );
  return res.status(200).json(proposal);
});
