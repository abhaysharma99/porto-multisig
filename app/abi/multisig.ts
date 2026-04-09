export const MULTISIG_ABI = [
  {
    inputs: [
      { internalType: "address", name: "account", type: "address" },
      { internalType: "bytes32", name: "keyHash", type: "bytes32" },
    ],
    name: "getConfig",
    outputs: [
      { internalType: "uint256", name: "threshold", type: "uint256" },
      { internalType: "bytes32[]", name: "ownerKeyHashes", type: "bytes32[]" },
    ],
    stateMutability: "view",
    type: "function",
  },
  {
    inputs: [
      { internalType: "bytes32", name: "keyHash", type: "bytes32" },
      { internalType: "uint256", name: "threshold", type: "uint256" },
      { internalType: "bytes32[]", name: "ownerKeyHashes", type: "bytes32[]" },
    ],
    name: "initConfig",
    outputs: [],
    stateMutability: "nonpayable",
    type: "function",
  },
  {
    inputs: [
      { internalType: "bytes32", name: "keyHash", type: "bytes32" },
      { internalType: "bytes32", name: "ownerKeyHash", type: "bytes32" },
    ],
    name: "addOwner",
    outputs: [],
    stateMutability: "nonpayable",
    type: "function",
  },
  {
    inputs: [
      { internalType: "bytes32", name: "keyHash", type: "bytes32" },
      { internalType: "bytes32", name: "ownerKeyHash", type: "bytes32" },
    ],
    name: "removeOwner",
    outputs: [],
    stateMutability: "nonpayable",
    type: "function",
  },
  {
    inputs: [
      { internalType: "bytes32", name: "keyHash", type: "bytes32" },
      { internalType: "uint256", name: "threshold", type: "uint256" },
    ],
    name: "setThreshold",
    outputs: [],
    stateMutability: "nonpayable",
    type: "function",
  },
] as const;
