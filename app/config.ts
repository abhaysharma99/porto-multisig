const env = typeof process !== "undefined" ? process.env : undefined;

export const config = {
  chainId: 84532, // Base Sepolia
  rpcUrl: env?.NEXT_PUBLIC_PORTO_RPC_URL ?? "https://sepolia.base.org",
  feeToken: env?.NEXT_PUBLIC_PORTO_FEE_TOKEN ?? "EXP",
  // Address of the deployed MultiSigSigner contract.
  multisigSignerAddress:
    env?.NEXT_PUBLIC_MULTISIG_SIGNER_ADDRESS ??
    "0x42F5d36Cb22f7ABB5b98eBe022AEe15F2621a20e",
  // bytes32 hash of the external multisig key on the account.
  multisigKeyHash: env?.NEXT_PUBLIC_MULTISIG_KEY_HASH,
  // Optional Cloudflare Worker endpoint that coordinates signatures.
  workerUrl: env?.NEXT_PUBLIC_MULTISIG_WORKER_URL,
  // Default threshold value used when preparing new multisig configs.
  defaultThreshold: Number(env?.NEXT_PUBLIC_MULTISIG_THRESHOLD ?? "2"),
} as const;
