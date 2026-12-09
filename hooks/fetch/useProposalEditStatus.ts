import { governorV3Abi } from "abis/governor-v3";
import { PROPOSAL_STATE_REPLACED, PROPOSAL_STATE_UPDATABLE } from "@/utils/proposal-lifecycle";
import { TOKEN_NETWORK } from "constants/addresses";
import { zeroHash, type Address, type Hex } from "viem";
import { useContractRead } from "wagmi";

export const useProposalEditStatus = (
  address?: Address,
  proposalId?: Hex,
  readV3 = true
) => {
  const options = {
    address,
    chainId: Number(TOKEN_NETWORK),
    abi: governorV3Abi,
    args: proposalId ? [proposalId] as const : undefined,
    enabled: Boolean(address && proposalId),
    watch: true,
  };
  const state = useContractRead({ ...options, functionName: "state" });
  const currentState = state.data === undefined ? undefined : Number(state.data);
  const v3Options = {
    ...options,
    enabled: options.enabled && (readV3 || currentState === PROPOSAL_STATE_UPDATABLE),
    watch: false,
  };
  const deadline = useContractRead({ ...v3Options, functionName: "proposalUpdatePeriodEnd" });
  const signers = useContractRead({ ...v3Options, functionName: "getProposalSigners" });
  const replacement = useContractRead({
    ...v3Options,
    enabled: options.enabled && currentState === PROPOSAL_STATE_REPLACED,
    functionName: "proposalIdReplacedBy",
  });

  const replacementId = replacement.data as Hex | undefined;
  return {
    state: currentState,
    deadline: deadline.data === undefined ? undefined : Number(deadline.data),
    signers: signers.data as readonly Address[] | undefined,
    replacedBy: replacementId && replacementId !== zeroHash ? replacementId : undefined,
    editError: state.error || (currentState === PROPOSAL_STATE_UPDATABLE ? signers.error : null),
  };
};
