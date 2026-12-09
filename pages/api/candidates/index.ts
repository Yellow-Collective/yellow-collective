import { getProposalCandidates, supportsYellowCandidates } from "@/services/nouns-builder/candidates";
import { publicApiRead } from "@/utils/public-api-read";
import type { NextApiRequest, NextApiResponse } from "next";

export default publicApiRead(async (req: NextApiRequest, res: NextApiResponse) => {
  if (!supportsYellowCandidates) return res.status(404).json({ error: "Candidates are unavailable on this site." });
  const rawPage = req.query.page ?? "1";
  if (typeof rawPage !== "string" || !/^[1-9][0-9]{0,3}$/.test(rawPage)) {
    return res.status(400).json({ error: "Invalid candidate page." });
  }

  try {
    const data = await getProposalCandidates(Number(rawPage));
    res.setHeader("Cache-Control", "public, s-maxage=10, stale-while-revalidate=15");
    return res.status(200).json(data);
  } catch (error) {
    console.error("Failed to load proposal candidates", error);
    return res.status(502).json({ error: "Unable to load candidates. Try again." });
  }
});
