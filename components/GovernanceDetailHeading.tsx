import WalletIdentityLink from "@/components/WalletIdentityLink";
import { ArrowLeftIcon } from "@heroicons/react/20/solid";
import Link from "next/link";
import type { ReactNode } from "react";

type BackLinkProps = { href: string; label: string };

export function GovernanceBackLink({ href, label }: BackLinkProps) {
  return (
    <Link
      href={href}
      aria-label={label}
      className="yc-dark-yellow-button flex h-11 w-11 flex-none items-center justify-center rounded-full border border-skin-stroke bg-white shadow-[0px_4.02px_0px_0px_rgb(var(--color-shadow-neutral))] transition hover:-translate-y-0.5 hover:bg-[#fff7bf] hover:shadow-[0px_6px_0px_0px_rgb(var(--color-shadow-neutral))] active:translate-y-1 active:shadow-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[rgb(var(--color-proposal-highlighted))] motion-reduce:transform-none"
    >
      <ArrowLeftIcon aria-hidden="true" className="size-4 text-skin-base" />
    </Link>
  );
}

export default function GovernanceDetailHeading({
  back,
  label,
  title,
  status,
  proposer,
  authorNote,
}: {
  back: BackLinkProps;
  label: string;
  title: string;
  status: ReactNode;
  proposer: string;
  authorNote?: ReactNode;
}) {
  return (
    <div className="flex min-w-0 items-start gap-3 sm:gap-4">
      <GovernanceBackLink {...back} />
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <div className="font-heading text-lg text-skin-base sm:mr-2 sm:text-2xl">
            {label}
          </div>
          {status}
        </div>
        <h1 className="mt-2 break-words font-heading text-[34px] font-semibold leading-[0.95] text-skin-base sm:text-5xl">
          {title}
        </h1>
        <p className="mt-3 font-heading text-lg text-skin-muted sm:mt-4 sm:text-2xl">
          Proposed by{" "}
          <WalletIdentityLink address={proposer} className="text-skin-highlighted underline" />
          {authorNote}
        </p>
      </div>
    </div>
  );
}
