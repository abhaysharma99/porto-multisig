import { Key } from "porto";
import { type prepareCalls } from "porto/viem/RelayActions";
import { Address, Hex, encodeAbiParameters, keccak256 } from "viem";

export const fromSerializedKeyType = {
  0: "p256",
  1: "webauthn-p256",
  2: "secp256k1",
  3: "external",
} as const;

export type SignatureRecord = {
  keyHash: `0x${string}`;
  signature: Hex;
  createdAt: number;
};

export interface Intent {
  id: string;
  description?: string;
  calls: { to: Address; value: bigint; data: Hex }[];
  prepared: prepareCalls.ReturnType | null;
  status: "collecting" | "submitting" | "completed" | "failed";
  signatures: SignatureRecord[];
  ownerKeyHashes: `0x${string}`[];
  threshold: number;
  txHash?: string;
  lastError?: string;
}

export type MultisigConfig = {
  threshold: number;
  ownerKeyHashes: `0x${string}`[];
};

export const STORAGE_KEY = "multisig-intents-v1";
export const CONFIG_STORAGE_KEY = "multisig-config";

export const truncate = (value?: string, size = 4) => {
  if (!value) return "—";
  return `${value.slice(0, size)}…${value.slice(-size)}`;
};

export const normalizeHex = (value: string): `0x${string}` =>
  (value.startsWith("0x") ? value : `0x${value}`) as `0x${string}`;

export const formatAddress = (address?: string) =>
  address ? `${address.slice(0, 6)}…${address.slice(-4)}` : "—";

export const formatKeyLabel = (key?: Key.Key) => {
  if (!key) return "Unknown key";
  const type = key.type === "webauthn-p256" ? "passkey" : key.type;
  return `${type} · ${truncate(key.publicKey, 6)}`;
};

export const reviveIntent = (raw: any): Intent => ({
  ...raw,
  calls: (raw.calls ?? []).map((call: any) => ({
    ...call,
    value: BigInt(call.value),
  })),
  signatures: (raw.signatures ?? []).map((sig: any) => ({
    ...sig,
    keyHash: normalizeHex(sig.keyHash) as `0x${string}`,
    signer: normalizeHex(sig.signer) as Address,
    signature: normalizeHex(sig.signature) as Hex,
  })),
  ownerKeyHashes: raw.ownerKeyHashes ?? [],
});

export const EXTERNAL_KEY_TYPE = 3;

const randomHex = (bytes: number) => {
  const array = new Uint8Array(bytes);
  if (typeof crypto !== "undefined" && crypto.getRandomValues) {
    crypto.getRandomValues(array);
  } else {
    for (let i = 0; i < bytes; i += 1) {
      array[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(array, (value) => value.toString(16).padStart(2, "0")).join(
    ""
  );
};

export const buildExternalPublicKey = (
  signerAddress: string
): `0x${string}` => {
  const normalized = signerAddress.toLowerCase().replace(/^0x/, "");
  const salt = randomHex(12);
  return `0x${normalized}${salt}` as `0x${string}`;
};

export const computeExternalKeyHash = (
  publicKey: `0x${string}`
): `0x${string}` => {
  const encoded = encodeAbiParameters(
    [{ type: "uint8" }, { type: "bytes32" }],
    [EXTERNAL_KEY_TYPE, keccak256(publicKey)]
  );
  return keccak256(encoded) as `0x${string}`;
};

export const computeKeyHash = (
  publicKey: `0x${string}`,
  type: number
): `0x${string}` => {
  const encoded = encodeAbiParameters(
    [{ type: "uint8" }, { type: "bytes32" }],
    [type, keccak256(publicKey)]
  );
  return keccak256(encoded) as `0x${string}`;
};

export const matchesMultisigSigner = (key: Key.Key, signer?: string) => {
  if (!signer) return false;
  const normalized = signer.toLowerCase().replace(/^0x/, "");
  const publicKey = key.publicKey?.toLowerCase();
  if (!publicKey || !publicKey.startsWith("0x")) return false;
  return publicKey.slice(2, 42) === normalized;
};

export const deriveKeyHash = (key: Key.Key): `0x${string}` => {
  if (key.hash) return key.hash as `0x${string}`;
  return computeExternalKeyHash(key.publicKey as `0x${string}`);
};
