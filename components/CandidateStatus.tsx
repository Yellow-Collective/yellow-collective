const labels = {
  open: "Open for discussion",
  submitted: "Submitted as proposal",
  revoked: "Revoked",
};

export default function CandidateStatus({
  state,
  className = "text-xs sm:text-base",
}: {
  state: keyof typeof labels;
  className?: string;
}) {
  const background = state === "open" ? "bg-[#2563eb]" : "bg-skin-proposal-muted";
  return (
    <span className={`rounded-md px-2 py-1 text-center font-heading text-white ${background} ${className}`}>
      {labels[state]}
    </span>
  );
}
