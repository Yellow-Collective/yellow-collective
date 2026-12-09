import { getCandidateRevisionExists, getProposalCandidate, supportsYellowCandidates } from "@/services/nouns-builder/candidates";
import { isCandidateId } from "@/utils/governance-candidates";
import { publicApiRead } from "@/utils/public-api-read";
import type { NextApiRequest, NextApiResponse } from "next";

export default publicApiRead(async (req: NextApiRequest, res: NextApiResponse) => {
  res.setHeader("Cache-Control", "no-store");
  if (!supportsYellowCandidates) return res.status(404).json({ error: "Candidates are unavailable on this site." });
  const { id, revision } = req.query;
  if (!isCandidateId(id)) return res.status(400).json({ error: "Invalid candidate ID." });
  const sponsorPage = req.query.sponsors ?? "1";
  if (typeof sponsorPage !== "string" || !/^[1-9][0-9]{0,3}$/.test(sponsorPage)) {
    return res.status(400).json({ error: "Invalid sponsor page." });
  }

  try {
    if (revision !== undefined) {
      if (!isCandidateId(revision)) return res.status(400).json({ error: "Invalid candidate revision." });
      return res.status(200).json({ exists: await getCandidateRevisionExists(id, revision) });
    }
    const candidate = await getProposalCandidate(id, Number(sponsorPage));
    return res.status(200).json(candidate);
  } catch (error) {
    console.error("Failed to load proposal candidate", error);
    return res.status(502).json({ error: "Unable to load this candidate. Try again." });
  }
});
