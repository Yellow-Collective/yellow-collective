import AuthWrapper from "@/components/AuthWrapper";
import Layout from "@/components/Layout";
import ProposalTransactions from "@/components/ProposalTransactions";
import { useCurrentThreshold } from "@/hooks/fetch/useCurrentThreshold";
import { useUserVotes } from "@/hooks/fetch/useUserVotes";
import { useIsMounted } from "@/hooks/useIsMounted";
import { useProposalEditStatus } from "@/hooks/fetch/useProposalEditStatus";
import { useProposalRevision } from "@/hooks/fetch/useProposalRevision";
import { useProposalCandidate, wasCandidateRevisionPublished } from "@/hooks/fetch/useProposalCandidate";
import type { ProposalCandidate } from "@/services/nouns-builder/candidates";
import { getProposalDescription } from "@/utils/getProposalDescription";
import { getProposalName } from "@/utils/getProposalName";
import { normalizeEnsNameInput } from "@/utils/ens";
import {
  buildCandidateAttestation,
  candidateEasAbi,
  CANDIDATE_EAS_ADDRESS,
  createCandidateSalt,
  hashCandidateProposal,
} from "@/utils/governance-candidates";
import { getProposalEditAvailability } from "@/utils/proposal-lifecycle";
import { getYellowProposalRevisionPath } from "@/utils/proposal-routing";
import type { Proposal } from "@/services/nouns-builder/governor";
import { governorV3Abi } from "abis/governor-v3";
import { GovernorABI } from "@buildersdk/sdk";
import { Listbox } from "@headlessui/react";
import { ChevronUpDownIcon } from "@heroicons/react/20/solid";
import { ethers, parseEther } from "@/utils/ethers-compat";
import {
  Field,
  FieldArray,
  Form,
  Formik,
  useField,
  useFormikContext,
} from "formik";
import { TOKEN_CONTRACT, TOKEN_NETWORK } from "constants/addresses";
import { ETHERSCAN_BASEURL } from "constants/urls";
import { YELLOW_COLLECTIVE_CONTRACTS } from "data/contracts";
import { useDAOAddresses } from "@/hooks/fetch";
import type { GetServerSideProps } from "next";
import Head from "next/head";
import Link from "next/link";
import { useRouter } from "next/router";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import {
  useAccount,
  useContractRead,
  useNetwork,
  useProvider,
  useSigner,
  useWaitForTransaction,
} from "wagmi";
import { decodeEventLog, encodeFunctionData, formatEther, zeroHash, type Address, type Hex } from "viem";
import ReactMarkdown from "react-markdown";
import rehypeRaw from "rehype-raw";
import rehypeSanitize from "rehype-sanitize";
import remarkGfm from "remark-gfm";

type TransactionType =
  | "send-tokens"
  | "nft"
  | "stream-tokens"
  | "airdrop-tokens"
  | "milestone-payments"
  | "mint-governance-tokens"
  | "walletconnect"
  | "nominate-delegate"
  | "pin-treasury-asset"
  | "custom-transaction"
  | "creator-coin"
  | "droposal-single-edition"
  | "resume-auctions"
  | "add-artwork"
  | "replace-artwork";

interface Transaction {
  type: TransactionType;
  tokenKind: "eth" | "erc20";
  address: string;
  valueInETH: string;
  calldata: string;
  tokenAddress: string;
  recipient: string;
  amount: string;
  decimals: string;
  tokenId: string;
  fromAddress: string;
  notes: string;
  confirmedCustomCalldata: boolean;
}

interface PreparedTransaction {
  target: `0x${string}`;
  value: bigint;
  calldata: `0x${string}`;
}

type ResolvedAddressMap = Record<string, `0x${string}` | undefined>;

export const getServerSideProps: GetServerSideProps = async () => ({
  props: {},
});

interface Values {
  title: string;
  summary: string;
  transactions: Transaction[];
  updateMessage?: string;
}

type ComposerMode =
  | { kind: "proposal" }
  | { kind: "proposal-update"; proposal: Proposal }
  | { kind: "candidate" }
  | { kind: "candidate-update"; candidate: ProposalCandidate };

const isRevisionId = (value: unknown): value is Hex =>
  typeof value === "string" && /^0x[a-f\d]{64}$/i.test(value);

const getEditValues = (
  title: string,
  summary: string,
  actions: { targets: Address[]; values: string[]; calldatas: Hex[] }
): Values | undefined => {
  const { targets, values, calldatas } = actions;
  if (targets.length !== values.length || targets.length !== calldatas.length)
    return undefined;
  try {
    return {
      title,
      summary,
      updateMessage: "",
      transactions: targets.length
        ? targets.map((target, index) => ({
            ...getEmptyTransaction("custom-transaction"),
            address: target,
            valueInETH: formatEther(BigInt(values[index])),
            calldata: calldatas[index],
          }))
        : [getEmptyTransaction("custom-transaction")],
    };
  } catch {
    return undefined;
  }
};

const erc20Interface = new ethers.utils.Interface([
  "function transfer(address to,uint256 amount)",
]);

const erc721Interface = new ethers.utils.Interface([
  "function safeTransferFrom(address from,address to,uint256 tokenId)",
]);

const proposalTypes: Array<{
  type: TransactionType;
  label: string;
  shortDescription: string;
  longDescription: string;
  icon: string;
  iconClassName: string;
}> = [
  {
    type: "send-tokens",
    label: "Send Tokens",
    shortDescription: "Send ETH or ERC20 tokens to one or more recipients.",
    longDescription:
      "Transfer ETH or ERC20 tokens from the treasury to one or more recipients. Use this for direct grants, reimbursements, or simple payments.",
    icon: "Ξ",
    iconClassName: "bg-purple-100 text-purple-600",
  },
  {
    type: "nft",
    label: "Send NFTs",
    shortDescription: "Send NFTs from the treasury.",
    longDescription:
      "Transfer an NFT currently held by the treasury to a recipient address.",
    icon: "NFT",
    iconClassName: "bg-gray-100 text-orange-500 text-xs",
  },
  {
    type: "stream-tokens",
    label: "Stream Tokens",
    shortDescription: "Continuous token payments over time.",
    longDescription:
      "Create a continuous token payment stream for contributors, delegates, or service providers over a defined period.",
    icon: "~",
    iconClassName: "bg-orange-100 text-orange-500",
  },
  {
    type: "airdrop-tokens",
    label: "Airdrop Tokens",
    shortDescription: "Distribute tokens with Sablier merkle campaigns.",
    longDescription:
      "Distribute tokens through a Sablier merkle campaign so eligible recipients can claim from a predefined allocation.",
    icon: "⌛",
    iconClassName: "bg-orange-100 text-orange-500",
  },
  {
    type: "milestone-payments",
    label: "Milestone Payments",
    shortDescription: "Schedule token releases in milestones.",
    longDescription:
      "Schedule token releases around milestones so payments can be released in phases as work is completed.",
    icon: "⚑",
    iconClassName: "bg-red-100 text-red-400",
  },
  {
    type: "mint-governance-tokens",
    label: "Mint Governance Tokens",
    shortDescription: "Mint governance tokens to selected addresses.",
    longDescription:
      "Mint new governance tokens to selected addresses through the DAO's governance process.",
    icon: "○",
    iconClassName: "bg-emerald-100 text-emerald-500",
  },
  {
    type: "walletconnect",
    label: "WalletConnect",
    shortDescription:
      "Connect to dApps and execute transactions via WalletConnect.",
    longDescription:
      "Use WalletConnect to prepare transactions from external dApps and submit them through governance.",
    icon: "⌁",
    iconClassName: "bg-gray-100 text-blue-400",
  },
  {
    type: "nominate-delegate",
    label: "Nominate Delegate",
    shortDescription:
      "Nominate a delegate for milestone payments or token streams.",
    longDescription:
      "Nominate a delegate who can administer milestone payments or token streams for an approved initiative.",
    icon: "◇",
    iconClassName: "bg-gray-100 text-blue-400",
  },
  {
    type: "pin-treasury-asset",
    label: "Pin Treasury Asset",
    shortDescription:
      "Whitelist a token or NFT for prominent display in treasury.",
    longDescription:
      "Whitelist a token or NFT so it can be highlighted prominently on the treasury page.",
    icon: "⌖",
    iconClassName: "bg-orange-100 text-orange-500",
  },
  {
    type: "custom-transaction",
    label: "Custom Transaction",
    shortDescription: "Any other type of transaction.",
    longDescription:
      "Submit any executable transaction by entering the target contract, ETH value, and calldata directly.",
    icon: "</>",
    iconClassName: "bg-gray-200 text-skin-base text-xs",
  },
  {
    type: "creator-coin",
    label: "Creator Coin",
    shortDescription: "Create a proposal to mint Creator Coin.",
    longDescription:
      "Create a proposal that mints Creator Coin through the relevant Builder flow.",
    icon: "◎",
    iconClassName: "bg-blue-100 text-blue-500",
  },
  {
    type: "droposal-single-edition",
    label: "Droposal: Single Edition",
    shortDescription: "Single-edition ERC721 collection droposal.",
    longDescription:
      "Create a single-edition ERC721 collection droposal through the Builder droposal workflow.",
    icon: "▣",
    iconClassName: "bg-gray-100 text-blue-500",
  },
  {
    type: "resume-auctions",
    label: "Resume Auctions",
    shortDescription: "Resume paused auctions.",
    longDescription:
      "Resume auctions after they have been paused by governance or treasury operations.",
    icon: "▶",
    iconClassName: "bg-orange-100 text-orange-500",
  },
  {
    type: "add-artwork",
    label: "Add Artwork",
    shortDescription: "Add new artwork to your collection.",
    longDescription:
      "Add new artwork assets to the collection through the DAO's governance-controlled metadata flow.",
    icon: "+",
    iconClassName: "bg-yellow-100 text-yellow-600",
  },
  {
    type: "replace-artwork",
    label: "Replace Artwork",
    shortDescription: "Replace existing artwork in your collection.",
    longDescription:
      "Replace existing collection artwork through the DAO's governance-controlled metadata flow.",
    icon: "↔",
    iconClassName: "bg-yellow-100 text-yellow-600",
  },
];

const getEmptyTransaction = (type: TransactionType): Transaction => ({
  type,
  tokenKind: "eth",
  address: "",
  valueInETH: type === "send-tokens" ? "" : "0",
  calldata: "0x",
  tokenAddress: "",
  recipient: "",
  amount: "",
  decimals: "18",
  tokenId: "",
  fromAddress: "",
  notes: "",
  confirmedCustomCalldata: false,
});

const isStrictHexCalldata = (value: string) =>
  /^0x(?:[0-9a-fA-F]{2})*$/.test(value);

const getFunctionSelector = (calldata: string) =>
  isStrictHexCalldata(calldata) && calldata.length >= 10
    ? calldata.slice(0, 10)
    : "0x";

const decodeKnownCalldata = (calldata: string) => {
  if (!isStrictHexCalldata(calldata) || calldata.length < 10) return null;

  for (const contractInterface of [erc20Interface, erc721Interface]) {
    try {
      const parsed = contractInterface.parseTransaction({ data: calldata });
      if (!parsed) continue;
      return {
        name: parsed.name,
        args: parsed.args.map((arg: unknown) => String(arg)),
      };
    } catch {
      // Try the next known interface.
    }
  }

  return null;
};

const transactionUsesCustomCalldata = (transaction: Transaction) =>
  transaction.type !== "send-tokens" && transaction.type !== "nft";

const normalizeFormValue = (value: unknown) =>
  value === null || value === undefined ? "" : String(value);

const parsePositiveEther = (value: unknown) => {
  const normalizedValue = normalizeFormValue(value).trim();
  if (!normalizedValue) return null;

  const parsed = parseEther(normalizedValue);
  return parsed > 0n ? parsed : null;
};

const parsePositiveTokenAmount = (amount: unknown, decimals: unknown) => {
  const normalizedAmount = normalizeFormValue(amount).trim();
  const normalizedDecimals = normalizeFormValue(decimals).trim();
  if (!normalizedAmount || !normalizedDecimals) return null;

  const decimalPlaces = Number(normalizedDecimals);
  if (
    !Number.isInteger(decimalPlaces) ||
    decimalPlaces < 0 ||
    decimalPlaces > 255
  ) {
    return null;
  }

  const parsed = ethers.utils.parseUnits(normalizedAmount, decimalPlaces);
  return parsed > 0n ? parsed : null;
};

const getAddressInputKey = (value: unknown) =>
  normalizeFormValue(value).trim().toLowerCase();

const getAddressInput = (
  value: unknown,
  resolvedAddresses: ResolvedAddressMap
) => {
  const input = normalizeFormValue(value).trim();
  if (ethers.utils.isAddress(input)) return input as `0x${string}`;

  return resolvedAddresses[getAddressInputKey(input)];
};

const getProposalAddressInputs = (transaction: Transaction) => {
  switch (transaction.type) {
    case "send-tokens":
      return transaction.tokenKind === "eth"
        ? [transaction.recipient]
        : [transaction.tokenAddress, transaction.recipient];
    case "nft":
      return [
        transaction.tokenAddress,
        transaction.recipient,
        transaction.fromAddress,
      ];
    case "custom-transaction":
    default:
      return [transaction.address];
  }
};

const getEnsInputs = (transactions: Transaction[]) =>
  Array.from(
    new Set(
      transactions
        .flatMap(getProposalAddressInputs)
        .map((input) => normalizeEnsNameInput(normalizeFormValue(input)))
        .filter((input): input is string => Boolean(input))
    )
  );

const transactionHasUnresolvedEnsInput = (
  transaction: Transaction,
  resolvedAddresses: ResolvedAddressMap
) =>
  getProposalAddressInputs(transaction).some((input) => {
    const ensName = normalizeEnsNameInput(normalizeFormValue(input));
    return Boolean(ensName && !resolvedAddresses[ensName]);
  });

const useResolvedEnsAddresses = (ensNames: string[]) => {
  const ensKey = ensNames.join("|");
  const [resolvedAddresses, setResolvedAddresses] = useState<ResolvedAddressMap>(
    {}
  );
  const [isResolving, setIsResolving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const names = ensKey ? ensKey.split("|") : [];

    if (!names.length) {
      setResolvedAddresses({});
      setIsResolving(false);
      return;
    }

    setIsResolving(true);

    Promise.all(
      names.map(async (ensName) => {
        try {
          const response = await fetch(
            `/api/ens/address/${encodeURIComponent(ensName)}`
          );
          const data = (await response.json().catch(() => ({}))) as {
            address?: string;
          };

          return [
            ensName,
            data.address && ethers.utils.isAddress(data.address)
              ? (data.address as `0x${string}`)
              : undefined,
          ] as const;
        } catch {
          return [ensName, undefined] as const;
        }
      })
    ).then((entries) => {
      if (cancelled) return;

      setResolvedAddresses(Object.fromEntries(entries));
      setIsResolving(false);
    });

    return () => {
      cancelled = true;
    };
  }, [ensKey]);

  return { isResolving, resolvedAddresses };
};

const getInitialProposalValues = (template?: string | string[]): Values => {
  const defaultValues: Values = {
    title: "",
    summary: "",
    transactions: [getEmptyTransaction("send-tokens")],
  };

  if (
    template !== "noundry" ||
    typeof window === "undefined" ||
    !window.sessionStorage
  ) {
    return defaultValues;
  }

  try {
    const draft = JSON.parse(
      window.sessionStorage.getItem("yellow-noundry-proposal-draft") || "{}"
    );
    const transaction = getEmptyTransaction("add-artwork");

    transaction.notes = [
      `Trait slot: ${draft.traitType || ""}`,
      `Trait name: ${draft.traitName || ""}`,
      `Artist: ${draft.artist || ""}`,
      "Exported image data is stored in this browser session from Noundry.",
      draft.imageData ? "Image export: ready" : "Image export: missing",
    ]
      .filter(Boolean)
      .join("\n");

    return {
      title: draft.title || defaultValues.title,
      summary: draft.summary || defaultValues.summary,
      transactions: [transaction],
    };
  } catch (error) {
    console.warn("Unable to load Noundry proposal draft", error);
    return defaultValues;
  }
};

export default function CreateProposalPage() {
  const router = useRouter();
  const { data: addresses } = useDAOAddresses({
    tokenContract: TOKEN_CONTRACT,
  });
  const directValues = useMemo(
    () => getInitialProposalValues(router.query.template),
    [router.query.template]
  );
  const { edit, candidate } = router.query;
  const editId = isRevisionId(edit) ? edit : undefined;
  const candidateId = isRevisionId(candidate) ? candidate : undefined;
  const formalRevision = useProposalRevision(addresses?.governor, editId);
  const candidateRevision = useProposalCandidate(candidateId);
  const draft = candidateRevision.data;
  const proposal = formalRevision.data;
  const isCandidateMode = candidate === "1" || Boolean(candidateId);
  const mode: ComposerMode = proposal
    ? { kind: "proposal-update", proposal }
    : draft
      ? { kind: "candidate-update", candidate: draft }
      : { kind: isCandidateMode ? "candidate" : "proposal" };
  const initialValues = proposal
    ? getEditValues(getProposalName(proposal.description), getProposalDescription(proposal.description), proposal)
    : draft
      ? getEditValues(draft.current.title ?? "", draft.current.description ?? "", draft.current)
      : directValues;
  const isInvalidRoute =
    (edit !== undefined && !editId) ||
    (candidate !== undefined && !isCandidateMode) ||
    (edit !== undefined && candidate !== undefined);
  const modeTitle = editId ? "Edit proposal" : candidateId ? "Edit candidate" : isCandidateMode ? "Create candidate" : "Create proposal";
  const backHref = editId ? getYellowProposalRevisionPath(editId) : candidateId ? `/candidates/${candidateId}` : isCandidateMode ? "/candidates" : "/proposals";
  const revisionError = formalRevision.error || candidateRevision.error ||
    formalRevision.data === null || candidateRevision.data === null;
  const isLoading = !router.isReady || Boolean((editId && !proposal) || (candidateId && !draft));
  const unavailable = isInvalidRoute || revisionError || !initialValues ||
    (isCandidateMode && (
      TOKEN_NETWORK !== "8453" ||
      TOKEN_CONTRACT.toLowerCase() !== YELLOW_COLLECTIVE_CONTRACTS.nft.address
    ));

  return (
    <Layout>
      <Head>
        <title>{`${modeTitle} | Yellow Collective`}</title>
      </Head>

      <div className="mx-auto flex w-full max-w-[980px] flex-col gap-8 pb-12">
        <div className="flex items-center gap-4">
          <Link
            href={backHref}
            className="yc-dark-yellow-button flex h-10 min-h-[2.5rem] w-10 min-w-[2.5rem] flex-none items-center justify-center rounded-full border border-skin-stroke bg-white transition hover:bg-[#fff7bf]"
            aria-label={isCandidateMode ? "Back to candidates" : "Back to proposals"}
          >
            <span aria-hidden="true">←</span>
          </Link>

          <div>
            <h1 className="font-heading text-[34px] leading-none text-skin-base md:text-[44px]">
              {modeTitle}
            </h1>
            <p className="mt-3 max-w-[620px] text-base leading-snug text-secondary md:text-lg">
              {isCandidateMode
                ? "Publish a draft for feedback and sponsorship. Candidates do not require a minimum number of votes."
                : editId
                  ? "Review your changes before replacing this revision. The original voting schedule stays fixed."
                  : "Prepare and submit an onchain proposal for Yellow Collective governance."}
            </p>
          </div>
        </div>

        {unavailable ? (
          <p role="alert">This governance draft could not be opened.</p>
        ) : isLoading ? (
          <p role="status">Loading draft…</p>
        ) : (
          <ProposalComposer
            key={editId ?? candidateId ?? mode.kind}
            initialValues={initialValues}
            initialMode={mode}
            treasuryAddress={addresses?.treasury}
            refreshCandidate={candidateRevision.mutate}
          />
        )}
      </div>
    </Layout>
  );
}

function ProposalComposer({
  initialValues,
  initialMode,
  treasuryAddress,
  refreshCandidate,
}: {
  initialValues: Values;
  initialMode: ComposerMode;
  treasuryAddress?: Address;
  refreshCandidate: () => Promise<ProposalCandidate | null | undefined>;
}) {
  const [mode] = useState(initialMode);
  return (
    <Formik
      enableReinitialize={mode.kind === "proposal"}
      initialValues={initialValues}
      onSubmit={() => {}}
    >
          {({ values, setFieldValue, isSubmitting }) => (
            <Form className="flex flex-col gap-6">
              <fieldset disabled={isSubmitting} className="contents">
              <legend className="sr-only">Draft content and actions</legend>
              <section className="yc-dark-yellow-form-surface rounded-2xl border border-skin-stroke bg-white p-5 shadow-sm md:p-6">
                <div className="mb-5">
                  <h2 className="font-heading text-2xl leading-none text-skin-base">
                    Proposal details
                  </h2>
                  <p className="mt-2 text-sm text-secondary md:text-base">
                    This content becomes the proposal metadata shown on the
                    proposal page.
                  </p>
                </div>

                <label htmlFor="proposal-title" className="font-heading text-base text-skin-base">
                  Title
                </label>
                <Field
                  name="title"
                  id="proposal-title"
                  required
                  placeholder="Paint Farcon Yellow"
                  className="mt-2 w-full rounded-xl border border-skin-stroke bg-skin-muted px-4 py-3 text-base text-skin-base placeholder:text-secondary focus:outline-none focus:ring-2 focus:ring-skin-highlighted"
                />

                <label htmlFor="proposal-description" className="mt-5 block font-heading text-base text-skin-base">
                  Description
                </label>
                <HTMLTextEditor />
                {mode.kind === "proposal-update" && (
                  <>
                    <label htmlFor="update-message" className="mt-5 block font-heading text-base text-skin-base">
                      Reason for the update
                    </label>
                    <Field
                      as="textarea"
                      id="update-message"
                      name="updateMessage"
                      rows={3}
                      required
                      className="mt-2 w-full rounded-xl border border-skin-stroke bg-skin-muted px-4 py-3 text-skin-base"
                    />
                  </>
                )}
              </section>

              <section className="yc-dark-yellow-form-surface rounded-2xl border border-skin-stroke bg-white p-5 shadow-sm md:p-6">
                <div className="mb-5">
                  <h2 className="font-heading text-2xl leading-none text-skin-base">
                    Proposal actions
                  </h2>
                  <p className="mt-2 text-sm text-secondary md:text-base">
                    Choose from the proposal types available in Nouns Builder.
                    Advanced types can be submitted by pasting the generated
                    target, value, and calldata.
                  </p>
                </div>

                <FieldArray name="transactions">
                  {(arrayHelpers) => (
                    <div className="flex flex-col gap-4">
                      {values.transactions.map((transaction, index) => (
                        <div
                          key={index}
                          className="rounded-xl border border-skin-stroke bg-skin-muted p-4"
                        >
                          <div className="mb-4 flex items-center justify-between gap-4">
                            <h3 className="font-heading text-lg text-skin-base">
                              Action {index + 1}
                            </h3>
                            {values.transactions.length > 1 && (
                              <button
                                type="button"
                                onClick={() => arrayHelpers.remove(index)}
                                className="rounded-lg px-3 py-2 text-sm text-secondary transition hover:bg-[#fff7bf] hover:text-skin-base"
                              >
                                Remove
                              </button>
                            )}
                          </div>

                          <ProposalTypeDropdown
                            value={transaction.type}
                            onChange={(type) =>
                              setFieldValue(
                                `transactions[${index}]`,
                                getEmptyTransaction(type)
                              )
                            }
                          />

                          <TransactionFields
                            transaction={transaction}
                            index={index}
                            treasuryAddress={treasuryAddress}
                          />
                          <TransactionReadinessMessage
                            transaction={transaction}
                            treasuryAddress={treasuryAddress}
                          />
                        </div>
                      ))}

                      <button
                        type="button"
                        onClick={() =>
                          arrayHelpers.push(
                            getEmptyTransaction("custom-transaction")
                          )
                        }
                        className="h-12 rounded-xl border border-skin-stroke bg-[#fff7bf] font-heading text-base text-skin-base transition hover:-translate-y-0.5 hover:shadow-sm"
                      >
                        Add action
                      </button>
                    </div>
                  )}
                </FieldArray>
              </section>
              </fieldset>

              <section className="yc-dark-yellow-form-surface rounded-2xl border border-skin-stroke bg-white p-5 shadow-sm md:p-6">
                <div className="mb-5">
                  <h2 className="font-heading text-2xl leading-none text-skin-base">
                    Review and submit
                  </h2>
                  <p className="mt-2 text-sm text-secondary md:text-base">
                    This submission is an onchain transaction. Verify every
                    target, value, and calldata before submitting.
                  </p>
                </div>

                <SubmitButton mode={mode} refreshCandidate={refreshCandidate} />
              </section>
            </Form>
          )}
    </Formik>
  );
}

const TransactionFields = ({
  transaction,
  index,
  treasuryAddress,
}: {
  transaction: Transaction;
  index: number;
  treasuryAddress?: string;
}) => {
  const { setFieldValue } = useFormikContext<Values>();
  const selectedProposalType = proposalTypes.find(
    (proposalType) => proposalType.type === transaction.type
  );

  if (transaction.type === "send-tokens") {
    return (
      <div className="mt-5 flex flex-col gap-4">
        <div className="flex w-fit rounded-xl border border-skin-stroke bg-white p-1">
          {(["eth", "erc20"] as const).map((tokenKind) => (
            <button
              key={tokenKind}
              type="button"
              onClick={() =>
                setFieldValue(`transactions[${index}].tokenKind`, tokenKind)
              }
              className={`rounded-lg px-4 py-2 font-heading text-sm transition ${
                transaction.tokenKind === tokenKind
                  ? "bg-[#fff7bf] text-skin-base"
                  : "text-secondary hover:bg-[#fff7bf] hover:text-skin-base"
              }`}
            >
              {tokenKind === "eth" ? "ETH" : "ERC20"}
            </button>
          ))}
        </div>

        {transaction.tokenKind === "eth" ? (
          <div className="grid gap-4 md:grid-cols-[1fr_180px]">
            <AddressField
              name={`transactions[${index}].recipient`}
              label="Recipient"
            />
            <AmountField
              name={`transactions[${index}].valueInETH`}
              label="ETH amount"
              suffix="ETH"
            />
          </div>
        ) : (
          <div className="grid gap-4 md:grid-cols-2">
            <AddressField
              name={`transactions[${index}].tokenAddress`}
              label="Token contract"
            />
            <AddressField
              name={`transactions[${index}].recipient`}
              label="Recipient"
            />
            <AmountField
              name={`transactions[${index}].amount`}
              label="Token amount"
              suffix="Tokens"
            />
            <AmountField
              name={`transactions[${index}].decimals`}
              label="Decimals"
              suffix="Decimals"
            />
          </div>
        )}
      </div>
    );
  }

  if (transaction.type === "nft") {
    return (
      <div className="mt-5 grid gap-4 md:grid-cols-2">
        <AddressField
          name={`transactions[${index}].tokenAddress`}
          label="NFT contract"
        />
        <AddressField
          name={`transactions[${index}].recipient`}
          label="Recipient"
        />
        <AddressField
          name={`transactions[${index}].fromAddress`}
          label="From address"
          placeholder={treasuryAddress || "Treasury address"}
        />
        <AmountField
          name={`transactions[${index}].tokenId`}
          label="Token ID"
          suffix="ID"
        />
      </div>
    );
  }

  if (transaction.type !== "custom-transaction") {
    return (
      <div className="mt-5 flex flex-col gap-4">
        <div className="rounded-xl border border-skin-stroke bg-white p-4">
          <div className="font-heading text-base text-skin-base">
            {selectedProposalType?.label}
          </div>
          <p className="mt-2 text-sm leading-snug text-secondary">
            {selectedProposalType?.longDescription} Paste the transaction
            generated by the matching Builder flow below.
          </p>
        </div>
        <CustomTransactionFields
          index={index}
          transaction={transaction}
          treasuryAddress={treasuryAddress}
        />
        <div>
          <label className="text-sm font-semibold text-skin-base">
            Builder notes
          </label>
          <Field
            as="textarea"
            name={`transactions[${index}].notes`}
            rows={3}
            placeholder="Optional notes for this proposal action"
            className="mt-2 w-full resize-none rounded-xl border border-skin-stroke bg-white px-4 py-3 text-base text-skin-base placeholder:text-secondary focus:outline-none focus:ring-2 focus:ring-skin-highlighted"
          />
        </div>
      </div>
    );
  }

  return (
    <CustomTransactionFields
      index={index}
      transaction={transaction}
      treasuryAddress={treasuryAddress}
    />
  );
};

const ProposalTypeDropdown = ({
  value,
  onChange,
}: {
  value: TransactionType;
  onChange: (type: TransactionType) => void;
}) => {
  const selectedProposalType =
    proposalTypes.find((proposalType) => proposalType.type === value) ||
    proposalTypes[0];

  return (
    <div>
      <Listbox value={value} onChange={onChange}>
        <Listbox.Label className="mb-2 block font-heading text-base text-skin-base">
          Proposal type
        </Listbox.Label>
        <div className="relative">
          <Listbox.Button className="flex w-full items-center justify-between gap-4 rounded-xl border border-skin-stroke bg-white px-4 py-3 text-left shadow-sm transition focus:outline-none focus:ring-2 focus:ring-skin-highlighted">
            <ProposalTypeOptionContent proposalType={selectedProposalType} />
            <ChevronUpDownIcon className="h-5 shrink-0 text-secondary" />
          </Listbox.Button>

          <Listbox.Options className="absolute z-20 mt-2 max-h-[420px] w-full overflow-auto rounded-2xl border border-skin-stroke bg-white py-2 shadow-xl focus:outline-none">
            {proposalTypes.map((proposalType) => (
              <Listbox.Option
                key={proposalType.type}
                value={proposalType.type}
                className={({ active, selected }) =>
                  `cursor-pointer px-4 py-3 transition ${
                    active || selected ? "bg-[#fff7bf]" : "bg-white"
                  }`
                }
              >
                <ProposalTypeOptionContent proposalType={proposalType} />
              </Listbox.Option>
            ))}
          </Listbox.Options>
        </div>
      </Listbox>
    </div>
  );
};

const ProposalTypeOptionContent = ({
  proposalType,
}: {
  proposalType: (typeof proposalTypes)[number];
}) => (
  <div className="flex items-center gap-4">
    <span
      className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full font-heading text-base ${proposalType.iconClassName}`}
    >
      {proposalType.icon}
    </span>
    <span className="min-w-0">
      <span className="block font-heading text-base leading-tight text-skin-base">
        {proposalType.label}
      </span>
      <span className="mt-1 block text-sm leading-snug text-secondary">
        {proposalType.shortDescription}
      </span>
    </span>
  </div>
);

const CustomTransactionFields = ({
  index,
  transaction,
  treasuryAddress,
}: {
  index: number;
  transaction: Transaction;
  treasuryAddress?: string;
}) => {
  const decoded = decodeKnownCalldata(transaction.calldata);
  const selector = getFunctionSelector(transaction.calldata);
  const isKnownTarget =
    treasuryAddress &&
    transaction.address.toLowerCase() === treasuryAddress.toLowerCase();
  const needsUnknownConfirmation =
    !decoded || !isKnownTarget || transaction.valueInETH !== "0";

  return (
    <div className="mt-5 grid gap-4 md:grid-cols-[1fr_180px]">
      <AddressField name={`transactions[${index}].address`} label="Target" />
      <AmountField
        name={`transactions[${index}].valueInETH`}
        label="ETH value"
        suffix="ETH"
      />
      <div className="md:col-span-2">
        <label className="text-sm font-semibold text-skin-base">Calldata</label>
        <Field
          name={`transactions[${index}].calldata`}
          placeholder="0x"
          className="mt-2 w-full rounded-xl border border-skin-stroke bg-white px-4 py-3 font-mono text-sm text-skin-base placeholder:text-secondary focus:outline-none focus:ring-2 focus:ring-skin-highlighted"
        />
      </div>
      <div className="md:col-span-2 rounded-xl border border-[#d9a300] bg-[#fff7bf] p-4 text-sm leading-snug text-skin-base">
        <div className="font-heading text-base">Custom calldata review</div>
        <dl className="mt-3 grid gap-2 font-mono text-xs">
          <div>
            <dt className="font-sans font-semibold">Target</dt>
            <dd className="break-all">{transaction.address || "Missing"}</dd>
          </div>
          <div>
            <dt className="font-sans font-semibold">ETH value</dt>
            <dd>{transaction.valueInETH || "0"} ETH</dd>
          </div>
          <div>
            <dt className="font-sans font-semibold">Function selector</dt>
            <dd>{selector}</dd>
          </div>
          <div>
            <dt className="font-sans font-semibold">Decoded function</dt>
            <dd>{decoded ? decoded.name : "Unknown ABI"}</dd>
          </div>
          {decoded && (
            <div>
              <dt className="font-sans font-semibold">Decoded arguments</dt>
              <dd className="break-all">{decoded.args.join(", ") || "None"}</dd>
            </div>
          )}
          <div>
            <dt className="font-sans font-semibold">Raw calldata</dt>
            <dd className="break-all">{transaction.calldata || "0x"}</dd>
          </div>
        </dl>
        {needsUnknownConfirmation && (
          <p className="mt-3 font-semibold text-[#8a5a00]">
            Unknown targets, non-zero ETH value, or undecoded calldata can move
            treasury assets. Verify the target and calldata externally before
            submitting.
          </p>
        )}
        <label className="mt-4 flex items-start gap-3 font-sans text-sm">
          <Field
            type="checkbox"
            name={`transactions[${index}].confirmedCustomCalldata`}
            className="mt-1"
          />
          <span>I verified this target, value, and calldata.</span>
        </label>
      </div>
    </div>
  );
};

const AddressField = ({
  name,
  label,
  placeholder = "vitalik.eth or 0x0000000000000000000000000000000000000000",
}: {
  name: string;
  label: string;
  placeholder?: string;
}) => (
  <div>
    <label className="text-sm font-semibold text-skin-base">{label}</label>
    <Field
      name={name}
      placeholder={placeholder}
      className="mt-2 w-full rounded-xl border border-skin-stroke bg-white px-4 py-3 text-base text-skin-base placeholder:text-secondary focus:outline-none focus:ring-2 focus:ring-skin-highlighted"
    />
  </div>
);

const AmountField = ({
  name,
  label,
  suffix,
}: {
  name: string;
  label: string;
  suffix: string;
}) => (
  <div>
    <label className="text-sm font-semibold text-skin-base">{label}</label>
    <div className="mt-2 flex">
      <Field
        name={name}
        placeholder="0"
        type="number"
        min="0"
        step="any"
        className="w-full rounded-l-xl border border-r-0 border-skin-stroke bg-white px-4 py-3 text-base text-skin-base placeholder:text-secondary focus:outline-none focus:ring-2 focus:ring-skin-highlighted"
      />
      <span className="flex items-center rounded-r-xl border border-skin-stroke bg-white px-4 text-sm font-semibold text-secondary">
        {suffix}
      </span>
    </div>
  </div>
);

const TransactionReadinessMessage = ({
  transaction,
  treasuryAddress,
  resolvedAddresses,
  isResolvingEns,
}: {
  transaction: Transaction;
  treasuryAddress?: `0x${string}`;
  resolvedAddresses?: ResolvedAddressMap;
  isResolvingEns?: boolean;
}) => {
  const ensInputs = useMemo(() => getEnsInputs([transaction]), [transaction]);
  const localEnsResolution = useResolvedEnsAddresses(ensInputs);
  const effectiveResolvedAddresses =
    resolvedAddresses || localEnsResolution.resolvedAddresses;
  const effectiveIsResolvingEns =
    isResolvingEns ?? localEnsResolution.isResolving;
  const issue = getTransactionReadinessIssue(
    transaction,
    treasuryAddress,
    effectiveResolvedAddresses,
    effectiveIsResolvingEns
  );

  if (!issue) {
    return (
      <p className="mt-4 rounded-xl border border-skin-proposal-success bg-skin-proposal-success bg-opacity-10 px-4 py-3 text-sm font-semibold text-skin-proposal-success">
        Action ready.
      </p>
    );
  }

  return (
    <p className="mt-4 rounded-xl border border-[#d9a300] bg-[#fff7bf] px-4 py-3 text-sm font-semibold text-[#8a5a00]">
      {issue}
    </p>
  );
};

const readMetadata = (metadata: string | null | undefined, actionsChanged: boolean): Record<string, unknown> => {
  if (!metadata) return {};
  try {
    const parsed: unknown = JSON.parse(metadata);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const fields = parsed as Record<string, unknown>;
      if (actionsChanged) delete fields.transactionBundles;
      return fields;
    }
  } catch {
    // Legacy proposals may store a non-JSON description.
  }
  return {};
};

const composerErrorMessage = (error: unknown) => {
  const code = error && typeof error === "object" && "code" in error ? error.code : undefined;
  if (code === 4001 || code === "4001" || code === "ACTION_REJECTED") return "You declined the wallet request.";
  if (error instanceof Error && code === undefined) return error.message;
  return "The transaction could not be submitted. Check your wallet and try again.";
};

const SubmitButton = ({
  mode,
  refreshCandidate,
}: {
  mode: ComposerMode;
  refreshCandidate: () => Promise<ProposalCandidate | null | undefined>;
}) => {
  const { values: formValues, dirty, setSubmitting } = useFormikContext<Values>();
  const { transactions, title, summary } = formValues || {};
  const updateMessage = formValues.updateMessage?.trim() || "";
  const ensInputs = useMemo(() => getEnsInputs(transactions), [transactions]);
  const { isResolving, resolvedAddresses } = useResolvedEnsAddresses(ensInputs);
  const { data: addresses } = useDAOAddresses({
    tokenContract: TOKEN_CONTRACT,
  });
  const chainId = Number(TOKEN_NETWORK);
  const { address } = useAccount();
  const { chain } = useNetwork();
  const { data: signer } = useSigner({ chainId });
  const provider = useProvider({ chainId });
  const walletContext = useRef({ address, chainId: chain?.id });
  const busy = useRef(false);
  const mounted = useRef(false);
  const candidateSalt = useRef<Hex>();
  const [isSubmittingRequest, setIsSubmittingRequest] = useState(false);
  const [submissionError, setSubmissionError] = useState("");
  const [submission, setSubmission] = useState<{
    hash: Hex;
    candidateId?: Hex;
    candidateProposalHash?: Hex;
  }>();
  const receipt = useWaitForTransaction({
    chainId,
    hash: submission?.hash,
    timeout: 120_000,
  });
  useEffect(() => {
    walletContext.current = { address, chainId: chain?.id };
  }, [address, chain?.id]);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const isCandidate = mode.kind === "candidate" || mode.kind === "candidate-update";
  const editedProposal = mode.kind === "proposal-update" ? mode.proposal : undefined;
  const editedCandidate = mode.kind === "candidate-update" ? mode.candidate : undefined;
  const live = useProposalEditStatus(addresses?.governor, editedProposal?.proposalId);
  const { data: updatablePeriod } = useContractRead({
    abi: governorV3Abi,
    address: addresses?.governor,
    chainId,
    functionName: "proposalUpdatablePeriod",
    enabled: Boolean(addresses?.governor && mode.kind === "proposal"),
  });
  const { data: userVotes } = useUserVotes();
  const { data: currentThreshold } = useCurrentThreshold({
    governorContract: addresses?.governor,
  });

  const preparedTransactions = transactions.map((transaction) =>
    prepareTransaction(transaction, addresses?.treasury, resolvedAddresses)
  );
  const hasValidContent = Boolean(title.trim() && summary.trim());
  const hasValidTransactions =
    preparedTransactions.length > 0 &&
    preparedTransactions.every(
      (transaction): transaction is PreparedTransaction => Boolean(transaction)
    );
  const hasConfirmedCustomTransactions = transactions.every(
    (transaction) =>
      !transactionUsesCustomCalldata(transaction) ||
      transaction.confirmedCustomCalldata
  );
  const validTransactions = preparedTransactions.filter(
    (transaction): transaction is PreparedTransaction => Boolean(transaction)
  );

  const targets = validTransactions.map((transaction) => transaction.target);
  const values = validTransactions.map((transaction) => transaction.value);
  const callDatas = validTransactions.map(
    (transaction) => transaction.calldata
  );
  const originalMetadata = editedProposal?.rawDescription ?? editedCandidate?.current.metadata;
  const original = editedProposal ?? editedCandidate?.current;
  const actionsChanged = Boolean(original && (
    original.targets.length !== targets.length ||
    original.targets.some((target, index) =>
      target.toLowerCase() !== targets[index]?.toLowerCase() ||
      original.values[index] !== values[index]?.toString() ||
      original.calldatas[index]?.toLowerCase() !== callDatas[index]?.toLowerCase())
  ));
  const metadata = {
    version: 1,
    ...readMetadata(originalMetadata, actionsChanged),
    title: title.trim(),
    description: summary,
  };
  const description = JSON.stringify(metadata);
  const unchanged = original && !(
    title.trim() !== (editedProposal ? getProposalName(editedProposal.description) : editedCandidate?.current.title ?? "") ||
    summary !== (editedProposal ? getProposalDescription(editedProposal.description) : editedCandidate?.current.description ?? "") ||
    actionsChanged
  );
  const owner = editedProposal?.proposal.proposer ?? editedCandidate?.proposer;
  const isOwner = !owner || address?.toLowerCase() === owner.toLowerCase();
  const editAvailability = editedProposal
    ? getProposalEditAvailability({
        ...live,
        proposer: editedProposal.proposal.proposer,
        account: address,
      })
    : undefined;
  const hasBalance = isCandidate || (
    typeof currentThreshold === "number" &&
    typeof userVotes === "number" &&
    userVotes > currentThreshold
  );
  const getWalletIssue = () => {
    if (!address) return "";
    if (chain?.id !== chainId) return "Switch your wallet to the configured network.";
    if (!isOwner) return "Connect the wallet that created this draft.";
    if (editAvailability === "checking") {
      return live.editError ? "Unable to verify the proposal edit window." : "Checking the proposal edit window…";
    }
    if (editAvailability === "closed") return "The proposal edit window is closed.";
    if (editAvailability === "sponsored") return "Sponsored proposal updates are unavailable.";
    if (editedCandidate && (editedCandidate.proposal || editedCandidate.current.revoked)) {
      return "This candidate can no longer be edited.";
    }
    return "";
  };
  const issue = getWalletIssue();
  const isSuccess = receipt.data?.status === 1;
  const isReverted = receipt.data?.status === 0;
  const isPending = Boolean(submission && !receipt.data);

  useEffect(() => {
    if (isReverted) {
      busy.current = false;
      setSubmitting(false);
    }
  }, [isReverted, setSubmitting]);

  const submit = async () => {
    if (
      busy.current || isPending || isSuccess || !signer || !address || !addresses?.governor ||
      issue || !hasBalance || !hasValidContent || !hasValidTransactions ||
      !hasConfirmedCustomTransactions || isResolving || unchanged ||
      (original && !dirty) || (editedProposal && !updateMessage)
    ) {
      return;
    }

    busy.current = true;
    setSubmissionError("");
    setSubmission(undefined);
    setIsSubmittingRequest(true);
    setSubmitting(true);

    try {
      if (editedCandidate) {
        const latest = await refreshCandidate();
        if (
          !latest || latest.proposal || latest.current.revoked ||
          latest.current.proposalHash.toLowerCase() !== editedCandidate.current.proposalHash.toLowerCase()
        ) {
          throw new Error("This candidate has changed. Reopen the latest candidate before editing.");
        }
      }

      let to: Address = addresses.governor;
      let data: Hex;
      let candidateId: Hex | undefined;
      let candidateProposalHash: Hex | undefined;
      if (isCandidate) {
        const salt = editedCandidate?.salt ?? candidateSalt.current ?? createCandidateSalt();
        candidateSalt.current = salt;
        const candidateCalls = {
          targets,
          values,
          calldatas: callDatas,
          description: JSON.stringify({ ...metadata, candidate: { salt, proposer: address } }),
        };
        candidateProposalHash = hashCandidateProposal(address, candidateCalls);
        if (editedCandidate && await wasCandidateRevisionPublished(editedCandidate.id, candidateProposalHash)) {
          throw new Error("This candidate content was published before. Change the draft before submitting it.");
        }
        const attestation = buildCandidateAttestation({
          ...candidateCalls,
          token: TOKEN_CONTRACT as Address,
          proposer: address,
          salt,
        });
        if (editedCandidate && attestation.candidateId.toLowerCase() !== editedCandidate.id.toLowerCase()) {
          throw new Error("The candidate identity could not be verified.");
        }
        candidateId = attestation.candidateId;
        to = CANDIDATE_EAS_ADDRESS;
        data = encodeFunctionData({ abi: candidateEasAbi, functionName: "attest", args: [attestation.request] });
      } else if (editedProposal) {
        const expectedOriginalId = editedProposal.rawDescription && hashCandidateProposal(editedProposal.proposal.proposer, {
          targets: editedProposal.targets,
          values: editedProposal.values.map((value) => BigInt(value)),
          calldatas: editedProposal.calldatas,
          description: editedProposal.rawDescription,
        });
        if (expectedOriginalId?.toLowerCase() !== editedProposal.proposalId.toLowerCase()) {
          throw new Error("The original proposal could not be verified. Reopen it and try again.");
        }
        data = encodeFunctionData({
          abi: governorV3Abi,
          functionName: "updateProposal",
          args: [editedProposal.proposalId, targets, values, callDatas, description, updateMessage],
        });
      } else {
        data = encodeFunctionData({
          abi: governorV3Abi,
          functionName: "propose",
          args: [targets, values, callDatas, description],
        });
      }

      const reviewedTransaction = { to, data, from: address, value: 0 };
      try {
        const simulatedId = await provider.call(reviewedTransaction);
        if (!isRevisionId(simulatedId) || simulatedId === zeroHash) throw new Error();
      } catch {
        throw new Error(isCandidate
          ? "The candidate transaction could not be verified on Base. Check the draft and try again."
          : "The Governor rejected the current draft. Check your votes and proposal status, then try again.");
      }
      const [signerAddress, signerChain] = await Promise.all([signer.getAddress(), signer.getChainId()]);
      if (
        !mounted.current ||
        signerAddress.toLowerCase() !== address.toLowerCase() ||
        signerChain !== chainId || walletContext.current.chainId !== chainId ||
        walletContext.current.address?.toLowerCase() !== address.toLowerCase()
      ) {
        throw new Error("The connected wallet or network changed. Review the draft before submitting again.");
      }
      const transaction = await signer.sendTransaction(reviewedTransaction);
      if (!isRevisionId(transaction.hash)) throw new Error("The wallet did not return a valid transaction hash.");
      if (mounted.current) setSubmission({ hash: transaction.hash, candidateId, candidateProposalHash });
    } catch (error) {
      busy.current = false;
      if (mounted.current) {
        setSubmitting(false);
        setSubmissionError(composerErrorMessage(error));
      }
    } finally {
      if (mounted.current) setIsSubmittingRequest(false);
    }
  };

  const isMounted = useIsMounted();
  if (!isMounted) return <Fragment />;

  let submittedProposalId: Hex | undefined;
  if (isSuccess && !isCandidate && addresses?.governor) {
    for (const log of receipt.data?.logs ?? []) {
      if (log.address.toLowerCase() !== addresses.governor.toLowerCase()) continue;
      try {
        if (editedProposal) {
          const event = decodeEventLog({
            abi: governorV3Abi,
            eventName: "ProposalUpdated",
            data: log.data as Hex,
            topics: log.topics as [Hex, ...Hex[]],
          });
          if (event.args.oldProposalId === editedProposal.proposalId) {
            submittedProposalId = event.args.newProposalId;
          }
        } else {
          const event = new ethers.utils.Interface(GovernorABI).parseLog(log);
          if (event?.name === "ProposalCreated" && isRevisionId(event.args.proposalId)) {
            submittedProposalId = event.args.proposalId;
          }
        }
      } catch {
        // The Governor can emit several event types in a successful receipt.
      }
    }
  }

  const canSubmit = hasValidContent && hasValidTransactions && hasConfirmedCustomTransactions &&
    !isResolving && !issue && !unchanged && (!original || dirty) && (!editedProposal || Boolean(updateMessage));
  const disabled =
    !hasBalance || !canSubmit || !signer || !addresses?.governor ||
    isSuccess || isPending || isSubmittingRequest;
  const showsSubmitLabel =
    hasBalance &&
    hasValidContent &&
    hasValidTransactions &&
    hasConfirmedCustomTransactions &&
    !isResolving &&
    !issue &&
    !unchanged &&
    !isSuccess;
  const buttonTone = showsSubmitLabel
    ? "yc-proposal-submit-active bg-skin-button-accent hover:bg-skin-button-accent-hover"
    : "yc-proposal-submit-inactive bg-[#dbeafe] text-[#5f7590] shadow-[0px_4.02px_0px_0px_#b9c7d8]";
  const buttonClass = `yc-dark-submit-blue flex min-h-12 w-full items-center justify-center rounded-[18px] px-4 py-3 text-center font-heading text-base leading-tight text-skin-inverted shadow-[0px_4.02px_0px_0px_#0464BC] transition enabled:hover:-translate-y-0.5 enabled:hover:shadow-[0px_6px_0px_0px_#0464BC] enabled:active:translate-y-1 enabled:active:shadow-none disabled:cursor-not-allowed ${buttonTone}`;

  const getButtonLabel = () => {
    if (isSuccess) return isCandidate ? "Candidate published" : editedProposal ? "Proposal updated" : "Proposal submitted";
    if (isSubmittingRequest) return "Check your wallet";
    if (isPending) return "Waiting for confirmation";
    if (issue) return issue;
    if (!hasBalance) {
      return typeof currentThreshold === "number" && typeof userVotes === "number"
        ? `You need at least ${currentThreshold + 1} votes to submit a proposal`
        : "Checking voting power…";
    }
    if (!hasValidContent) return "Add a title and description";
    if (isResolving) return "Resolving ENS names";
    if (!hasValidTransactions) return "Complete every proposal action";
    if (!hasConfirmedCustomTransactions) return "Confirm custom calldata";
    if (unchanged || (original && !dirty)) return "Change the title, description, or actions";
    if (editedProposal && !updateMessage) return "Add a reason for the update";
    if (editedProposal) return "Submit proposal update";
    if (editedCandidate) return "Publish candidate update";
    if (isCandidate) return "Publish candidate";
    return "Submit proposal";
  };
  const announcedStatus = isSuccess
    ? "Transaction confirmed."
    : isReverted
      ? "Transaction reverted."
      : isPending
        ? "Waiting for transaction confirmation."
        : isSubmittingRequest
          ? "Preparing your wallet request."
          : "";

  return (
    <div className="flex flex-col gap-6">
      <ProposalSubmissionPreview
        description={description}
        transactions={validTransactions}
        hasValidContent={hasValidContent}
        hasValidTransactions={hasValidTransactions}
        isCandidate={isCandidate}
      />

      {Number(updatablePeriod) > 0 && (
        <p className="text-sm text-secondary">
          After submission, the edit window lasts {Math.round(Number(updatablePeriod) / 3600 * 100) / 100} hours. Voting opens after the edit window and voting delay.
        </p>
      )}
      {editedCandidate && (
        <p className="text-sm text-secondary">Sponsors will need to sign the updated candidate again.</p>
      )}
      <AuthWrapper className={buttonClass}>
        <button
          onClick={() => void submit()}
          disabled={disabled}
          type="button"
          className={buttonClass}
        >
          {getButtonLabel()}
        </button>
      </AuthWrapper>
      <p role="status" className="sr-only">{announcedStatus}</p>
      {submissionError && <p role="alert" className="text-sm text-skin-base">{submissionError}</p>}
      {submission && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
          {isReverted && <span>Transaction reverted. Review the draft and try again.</span>}
          {receipt.error && !isReverted && (
            <>
              <span>Confirmation could not be checked.</span>
              <button type="button" onClick={() => void receipt.refetch()} className="underline">Check again</button>
            </>
          )}
          {isSuccess && <span>Transaction confirmed. It may take a moment to appear on the site.</span>}
          <a href={`${ETHERSCAN_BASEURL}/tx/${submission.hash}`} target="_blank" rel="noreferrer" className="underline">
            View transaction
          </a>
          {isSuccess && (submission.candidateId || submittedProposalId) && (
            <Link
              href={submission.candidateId
                ? `/candidates/${submission.candidateId}?published=1&revision=${submission.candidateProposalHash}`
                : getYellowProposalRevisionPath(submittedProposalId!)}
              className="underline"
            >
              {submission.candidateId ? "View candidate" : "View proposal"}
            </Link>
          )}
        </div>
      )}
    </div>
  );
};

const ProposalSubmissionPreview = ({
  description,
  transactions,
  hasValidContent,
  hasValidTransactions,
  isCandidate,
}: {
  description: string;
  transactions: PreparedTransaction[];
  hasValidContent: boolean;
  hasValidTransactions: boolean;
  isCandidate: boolean;
}) => {
  const previewTitle = getProposalName(description);
  const previewDescription = getProposalDescription(description);
  const markdownClassName =
    "prose prose-skin mt-4 max-w-[90vw] break-words prose-img:w-auto prose-headings:font-heading prose-h2:text-3xl prose-h2:leading-tight prose-h3:text-2xl prose-h3:leading-tight prose-h4:text-xl prose-h4:leading-snug prose-h5:text-lg prose-h5:leading-snug prose-h6:text-base prose-h6:leading-snug sm:max-w-[1000px]";

  return (
    <div className="yc-proposal-final-preview flex flex-col gap-5">
      <div>
        <p className="font-heading text-sm uppercase tracking-wide text-secondary">
          {isCandidate ? "Final candidate preview" : "Final proposal preview"}
        </p>
        <h3 className="mt-2 break-words font-heading text-[28px] font-semibold leading-none text-skin-base md:text-[34px]">
          {previewTitle || "Untitled proposal"}
        </h3>
      </div>

      <section className="yc-dark-surface rounded-2xl border border-skin-stroke bg-white p-5 shadow-sm md:p-6">
        <div className="font-heading text-2xl font-bold text-skin-base">
          Description
        </div>

        {hasValidContent ? (
          <ReactMarkdown
            className={markdownClassName}
            rehypePlugins={[rehypeRaw, rehypeSanitize]}
            remarkPlugins={[remarkGfm]}
          >
            {previewDescription}
          </ReactMarkdown>
        ) : (
          <p className="mt-4 text-base text-secondary">
            Add a title and description to preview the final proposal body.
          </p>
        )}
      </section>

      <ProposalTransactions
        className="yc-proposal-final-transactions"
        transactions={
          hasValidTransactions
            ? transactions.map((transaction) => ({
                target: transaction.target,
                value: transaction.value.toString(),
                calldata: transaction.calldata,
              }))
            : []
        }
      />

      {!hasValidTransactions && (
        <p className="rounded-xl border border-[#d9a300] bg-[#fff7bf] px-4 py-3 text-sm font-semibold text-[#8a5a00]">
          Complete every proposal action to preview the exact transaction list.
        </p>
      )}
    </div>
  );
};

const prepareTransaction = (
  transaction: Transaction,
  treasuryAddress?: `0x${string}`,
  resolvedAddresses: ResolvedAddressMap = {}
): PreparedTransaction | null => {
  try {
    switch (transaction.type) {
      case "send-tokens":
        if (transaction.tokenKind === "eth") {
          const recipient = getAddressInput(
            transaction.recipient,
            resolvedAddresses
          );
          if (!recipient) return null;
          const value = parsePositiveEther(transaction.valueInETH);
          if (!value) return null;

          return {
            target: recipient,
            value,
            calldata: "0x",
          };
        }
        const tokenAddress = getAddressInput(
          transaction.tokenAddress,
          resolvedAddresses
        );
        const recipient = getAddressInput(
          transaction.recipient,
          resolvedAddresses
        );
        if (!tokenAddress || !recipient) return null;
        const amount = parsePositiveTokenAmount(
          transaction.amount,
          transaction.decimals
        );
        if (!amount) return null;

        return {
          target: tokenAddress,
          value: parseEther("0"),
          calldata: erc20Interface.encodeFunctionData("transfer", [
            recipient,
            amount,
          ]) as `0x${string}`,
        };
      case "nft": {
        const tokenAddress = getAddressInput(
          transaction.tokenAddress,
          resolvedAddresses
        );
        const recipient = getAddressInput(
          transaction.recipient,
          resolvedAddresses
        );
        const fromAddress = transaction.fromAddress
          ? getAddressInput(transaction.fromAddress, resolvedAddresses)
          : treasuryAddress;
        if (!tokenAddress || !recipient || !fromAddress) return null;
        const tokenId = normalizeFormValue(transaction.tokenId).trim();
        if (!tokenId) return null;

        return {
          target: tokenAddress,
          value: parseEther("0"),
          calldata: erc721Interface.encodeFunctionData("safeTransferFrom", [
            fromAddress,
            recipient,
            tokenId,
          ]) as `0x${string}`,
        };
      }
      case "custom-transaction":
      default:
        const target = getAddressInput(transaction.address, resolvedAddresses);
        if (!target || !isStrictHexCalldata(transaction.calldata)) return null;
        return {
          target,
          value: parseEther(normalizeFormValue(transaction.valueInETH) || "0"),
          calldata: transaction.calldata as `0x${string}`,
        };
    }
  } catch (error) {
    console.error("Unable to prepare proposal transaction", error);
    return null;
  }
};

const getTransactionReadinessIssue = (
  transaction: Transaction,
  treasuryAddress?: `0x${string}`,
  resolvedAddresses: ResolvedAddressMap = {},
  isResolvingEns = false
) => {
  if (!prepareTransaction(transaction, treasuryAddress, resolvedAddresses)) {
    if (
      isResolvingEns &&
      transactionHasUnresolvedEnsInput(transaction, resolvedAddresses)
    ) {
      return "Resolving ENS names for this action.";
    }

    if (transaction.type === "send-tokens") {
      return transaction.tokenKind === "eth"
        ? "Add a valid recipient address or ENS name and ETH amount for this action."
        : "Add a valid token contract, recipient address or ENS name, amount, and decimals for this action.";
    }

    if (transaction.type === "nft") {
      return "Add a valid NFT contract, recipient address or ENS name, from address or ENS name, and token ID for this action.";
    }

    return "Add a valid target address or ENS name, ETH value, and hex calldata for this action.";
  }

  if (
    transactionUsesCustomCalldata(transaction) &&
    !transaction.confirmedCustomCalldata
  ) {
    return "Confirm that you verified this target, value, and calldata.";
  }

  return null;
};

const HTMLTextEditor = () => {
  const props = { name: "summary", id: "proposal-description" };
  const [_, meta, helpers] = useField(props.name);
  const { value } = meta;
  const { setValue } = helpers;

  return (
    <textarea
      required
      className="mt-2 min-h-[250px] w-full rounded-xl border border-skin-stroke bg-white p-4 font-body text-base text-skin-base outline-none transition placeholder:text-skin-muted focus:border-skin-highlight"
      value={value || ""}
      onChange={(event) => setValue(event.target.value)}
      {...props}
    />
  );
};
