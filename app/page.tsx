"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { Address, Hex } from "viem";
import {
  createClient,
  createPublicClient,
  custom,
  encodeAbiParameters,
  encodeFunctionData,
  formatEther,
  http,
  isAddress,
  keccak256,
  parseEther,
  toHex,
} from "viem";
import { baseSepolia } from "viem/chains";
import { Porto, Chains, Key, RelayActions, Account } from "porto";
import { config } from "./config";
import { MULTISIG_ABI } from "./abi/multisig";

import {
  CONFIG_STORAGE_KEY,
  EXTERNAL_KEY_TYPE,
  Intent,
  MultisigConfig,
  STORAGE_KEY,
  SignatureRecord,
  buildExternalPublicKey,
  computeExternalKeyHash,
  computeKeyHash,
  deriveKeyHash,
  formatAddress,
  formatKeyLabel,
  fromSerializedKeyType,
  matchesMultisigSigner,
  normalizeHex,
  reviveIntent,
  truncate,
} from "./utils";
import { ConnectorChainMismatchError } from "wagmi";
import { ACCOUNT_ABI } from "./abi/ithacaAccount";

export default function MultisigApp() {
  const [portoClient, setPortoClient] = useState<any | null>(null);
  const [account, setAccount] = useState<{
    address: Address;
    capabilities?: any;
  }>();
  const [selectedKeyPublicKey, setSelectedKeyPublicKey] = useState<string>();
  const [keys, setKeys] = useState<Key.Key[]>([]);
  const [multisigKeyHash, setMultisigKeyHash] = useState<`0x${string}` | null>(
    config.multisigKeyHash ? (config.multisigKeyHash as `0x${string}`) : null
  );
  const [multisigConfig, setMultisigConfig] = useState<MultisigConfig | null>(
    null
  );
  const [pendingIntents, setPendingIntents] = useState<Intent[]>([]);
  const [activeSignerKeyHash, setActiveSignerKeyHash] =
    useState<`0x${string}`>();
  const [activeSigningKey, setActiveSigningKey] = useState<Key.Key | null>(
    null
  );
  const [localKeyStore, setLocalKeyStore] = useState<Record<string, Key.Key>>(
    {}
  );
  const [newThreshold, setNewThreshold] = useState("");
  const [selectedKeyToAdd, setSelectedKeyToAdd] = useState<string>("");
  const [selectedOwnerHashes, setSelectedOwnerHashes] = useState<
    `0x${string}`[]
  >([]);
  const [initialThreshold, setInitialThreshold] = useState<string>(
    String(config.defaultThreshold ?? 2)
  );
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [initializing, setInitializing] = useState(false);
  const [hasHydratedFromStorage, setHasHydratedFromStorage] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [pendingKeysToAuthorize, setPendingKeysToAuthorize] = useState<
    Key.Key[]
  >([]);
  const [showAddKeyModal, setShowAddKeyModal] = useState(false);
  const [manualKeyType, setManualKeyType] = useState<string>("webauthn-p256");
  const [manualKeyPublicKey, setManualKeyPublicKey] = useState<string>("");
  const [addingKey, setAddingKey] = useState(false);
  const [toAddress, setToAddress] = useState("");
  const [amount, setAmount] = useState("");
  const [data, setData] = useState<Hex>("0x");
  const [description, setDescription] = useState("");

  const publicClient = useMemo(
    () =>
      createPublicClient({
        chain: baseSepolia,
        transport: http(config.rpcUrl),
      }),
    []
  );

  const storeKeyLocally = useCallback((key?: Key.Key) => {
    if (!key) return;
    const sourceHash = key.hash ?? (key.publicKey ? deriveKeyHash(key) : null);
    if (!sourceHash) return;
    const normalizedHash = normalizeHex(sourceHash).toLowerCase();
    const keyWithHash = key.hash
      ? key
      : ({
          ...key,
          hash: normalizeHex(sourceHash),
        } as Key.Key);
    setLocalKeyStore((prev) => {
      const existing = prev[normalizedHash];
      if (existing && existing === keyWithHash) return prev;
      return { ...prev, [normalizedHash]: keyWithHash };
    });
  }, []);

  const currentThreshold =
    multisigConfig?.threshold ??
    Number(initialThreshold || config.defaultThreshold || 1);

  const persistIntents = useCallback((intents: Intent[]) => {
    if (typeof window === "undefined") return;
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify(intents, (_, value) =>
        typeof value === "bigint" ? value.toString() : value
      )
    );
  }, []);

  const persistConfig = useCallback(
    (payload: {
      multisigKeyHash?: `0x${string}` | null;
      initialThreshold?: string;
      selectedOwnerHashes?: `0x${string}`[];
    }) => {
      if (typeof window === "undefined") return;
      const existingRaw = localStorage.getItem(CONFIG_STORAGE_KEY);
      const existing = existingRaw
        ? (JSON.parse(existingRaw) as Record<string, any>)
        : {};
      const next = {
        ...existing,
        ...payload,
      };
      localStorage.setItem(CONFIG_STORAGE_KEY, JSON.stringify(next));
    },
    []
  );

  useEffect(() => {
    if (typeof window === "undefined") return;
    console.log("Hydrating from localStorage...");

    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as Intent[];
        setPendingIntents(parsed.map(reviveIntent));
      } catch (err) {
        console.warn("Failed to hydrate intents from storage", err);
      }
    }
    const configRaw = localStorage.getItem(CONFIG_STORAGE_KEY);
    if (configRaw) {
      try {
        const parsed = JSON.parse(configRaw) as {
          multisigKeyHash?: `0x${string}`;
          initialThreshold?: string;
          selectedOwnerHashes?: `0x${string}`[];
        };
        if (parsed.multisigKeyHash) {
          setMultisigKeyHash(parsed.multisigKeyHash);
        }
        if (parsed.initialThreshold) {
          setInitialThreshold(parsed.initialThreshold);
        }
        if (parsed.selectedOwnerHashes?.length) {
          setSelectedOwnerHashes(parsed.selectedOwnerHashes);
        }
      } catch (err) {
        console.warn("Failed to hydrate multisig config from storage", err);
      }
    }

    setHasHydratedFromStorage(true);
    console.log("Hydration complete");
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    persistIntents(pendingIntents);
  }, [pendingIntents, persistIntents]);

  useEffect(() => {
    if (!hasHydratedFromStorage) return;
    console.log("Persisting config to localStorage...", {
      multisigKeyHash,
      initialThreshold,
      selectedOwnerHashes,
    });
    persistConfig({
      multisigKeyHash,
      initialThreshold,
      selectedOwnerHashes,
    });
  }, [
    multisigKeyHash,
    initialThreshold,
    selectedOwnerHashes,
    persistConfig,
    hasHydratedFromStorage,
  ]);

  const refreshMultisigConfig = useCallback(
    async (address?: Address, keyHashOverride?: `0x${string}`) => {
      if (!config.multisigSignerAddress) {
        setMultisigConfig(null);
        return;
      }
      const keyHashToUse =
        keyHashOverride ??
        multisigKeyHash ??
        (config.multisigKeyHash as `0x${string}` | undefined);
      if (!keyHashToUse) {
        setMultisigConfig(null);
        return;
      }
      const target = address ?? account?.address;
      if (!target) return;
      try {
        const [threshold, ownerKeyHashes] = await publicClient.readContract({
          address: config.multisigSignerAddress as Address,
          abi: MULTISIG_ABI,
          functionName: "getConfig",
          args: [target, keyHashToUse],
        });
        console.log("Fetched multisig config:", { threshold, ownerKeyHashes });
        setMultisigConfig({
          threshold: Number(threshold),
          ownerKeyHashes: ownerKeyHashes as `0x${string}`[],
        });
      } catch (err) {
        console.error("Failed to read multisig config", err);
        setMultisigConfig(null);
        setError("Unable to load multisig configuration.");
      }
    },
    [account?.address, publicClient, multisigKeyHash]
  );

  const ownerRecords = useMemo(() => {
    if (!multisigConfig) return [] as { hash: `0x${string}`; key?: Key.Key }[];
    return multisigConfig.ownerKeyHashes.map((hash) => ({
      hash,
      key: keys.find((key) => key.hash.toLowerCase() === hash.toLowerCase()),
    }));
  }, [keys, multisigConfig]);

  useEffect(() => {
    if (!activeSignerKeyHash) {
      setActiveSigningKey(null);
      return;
    }
    const key = localKeyStore[activeSignerKeyHash.toLowerCase()];
    if (key) {
      setActiveSigningKey(key);
    } else {
      setActiveSigningKey(null);
    }
  }, [activeSignerKeyHash, localKeyStore]);

  const availableKeysToAdd = useMemo(
    () =>
      keys.filter(
        (key) =>
          !ownerRecords.some(
            (owner) => owner.hash.toLowerCase() === key.hash.toLowerCase()
          ) && (key.type as string) !== "external"
      ),
    [keys, ownerRecords]
  );

  useEffect(() => {
    if (!keys.length) return;
    if (selectedOwnerHashes.length) return;
    const adminHashes = keys
      .filter((key) => key.role === "admin")
      .map((key) => key.hash as `0x${string}`);
    if (adminHashes.length) {
      setSelectedOwnerHashes(adminHashes);
    }
  }, [keys, selectedOwnerHashes.length]);

  useEffect(() => {
    if (!keys.length || !config.multisigSignerAddress) return;
    const detected = keys.find((key) =>
      matchesMultisigSigner(key, config.multisigSignerAddress)
    );
    if (detected) {
      const hash = deriveKeyHash(detected);
      if (hash !== multisigKeyHash) {
        setMultisigKeyHash(hash);
      }
    }
  }, [keys, config.multisigSignerAddress, multisigKeyHash]);

  useEffect(() => {
    if (!ownerRecords.length) return;
    if (activeSignerKeyHash) return;
    if (selectedKeyPublicKey) {
      const match = ownerRecords.find(
        (owner) =>
          owner.key?.publicKey.toLowerCase() ===
          selectedKeyPublicKey.toLowerCase()
      );
      if (match) {
        setActiveSignerKeyHash(match.hash as `0x${string}`);
        return;
      }
    }
    setActiveSignerKeyHash(ownerRecords[0].hash as `0x${string}`);
  }, [ownerRecords, selectedKeyPublicKey, activeSignerKeyHash]);

  useEffect(() => {
    if (!multisigConfig) return;
    setInitialThreshold(String(multisigConfig.threshold));
    setSelectedOwnerHashes(
      multisigConfig.ownerKeyHashes.map(
        (hash) => normalizeHex(hash) as `0x${string}`
      )
    );
  }, [multisigConfig]);

  const selectableOwnerKeys = useMemo(
    () => keys.filter((key) => Boolean(key.hash)),
    [keys]
  );

  const selectedOwnerCount = selectedOwnerHashes.length;
  const thresholdPreview = Number(initialThreshold || 0);

  const addSignatureToIntent = useCallback(
    async (intentId: string, keyHash: `0x${string}`, signature: Hex) => {
      let preparedMissing = false;
      let alreadySigned = false;
      let submissionContext: {
        intent: Intent;
        aggregatedSignature: Hex;
        contextKeyHash: `0x${string}`;
      } | null = null;

      setPendingIntents((prev) =>
        prev.map((item) => {
          if (item.id !== intentId) {
            return item;
          }

          if (!item.prepared) {
            preparedMissing = true;
            return item;
          }

          const already = item.signatures.some(
            (sig) => sig.keyHash.toLowerCase() === keyHash.toLowerCase()
          );
          if (already) {
            alreadySigned = true;
            return item;
          }

          const signatures: SignatureRecord[] = [
            ...item.signatures,
            {
              keyHash,
              signature,
              createdAt: Date.now(),
            },
          ];

          const hasThreshold = signatures.length >= item.threshold;
          const nextIntent: Intent = {
            ...item,
            signatures,
            ownerKeyHashes: [...item.ownerKeyHashes, keyHash],
            status: hasThreshold ? "submitting" : "collecting",
          };

          if (hasThreshold) {
            const aggregatedSignature = encodeAbiParameters(
              [{ type: "bytes[]" }],
              [signatures.map((sig) => sig.signature)]
            );
            const contextKeyHash =
              ((item.prepared as any).context.key
                ? (item.prepared as any).context.key.hash
                : undefined) ??
              multisigKeyHash ??
              keyHash;
            submissionContext = {
              intent: nextIntent,
              aggregatedSignature,
              contextKeyHash,
            };
          }

          return nextIntent;
        })
      );

      if (preparedMissing) {
        setError("Prepared call data missing; cannot submit intent.");
        return;
      }

      if (alreadySigned) {
        return;
      }

      if (!submissionContext) {
        return;
      }

      const submission = submissionContext as {
        intent: Intent;
        aggregatedSignature: Hex;
        contextKeyHash: `0x${string}`;
      };
      if (!submission.intent.prepared) {
        setError("Prepared call data missing; cannot submit intent.");
        return;
      }

      try {
        const { intent, aggregatedSignature, contextKeyHash } = submission;
        const request = {
          ...intent.prepared,
          contextKeyHash,
          signature: aggregatedSignature,
        } as any;

        const result = await RelayActions.sendPreparedCalls(
          publicClient as any,
          request
        );

        setPendingIntents((prev) =>
          prev.map((item) =>
            item.id === intentId
              ? {
                  ...item,
                  status: "completed",
                  txHash: (result as any)?.id ?? (result as any)?.hash,
                }
              : item
          )
        );
        await refreshMultisigConfig();
      } catch (submitError: any) {
        console.error("Failed to submit prepared calls", submitError);
        setPendingIntents((prev) =>
          prev.map((item) =>
            item.id === intentId
              ? {
                  ...item,
                  status: "failed",
                  lastError: submitError?.message,
                }
              : item
          )
        );

        setError(submitError?.message ?? "Failed to submit prepared calls");
      }
    },
    [multisigKeyHash, publicClient, refreshMultisigConfig]
  );

  const queueIntent = useCallback(
    async (
      calls: { to: Address; value: bigint; data: Hex }[],
      description: string
    ) => {
      if (!account || !publicClient || !multisigConfig) {
        setError("Account or configuration not ready.");
        return;
      }
      if (!activeSigningKey || !activeSignerKeyHash) {
        setError("Select an owner key to sign the intent.");
        return;
      }

      setLoading(true);
      setError(null);

      try {
        const prepared = await RelayActions.prepareCalls(publicClient as any, {
          account: Account.from({
            address: account.address,
            keys: keys,
          }),
          calls: calls,
          chain: baseSepolia,
          key: activeSigningKey,
        });

        const newIntent: Intent = {
          id: prepared.digest,
          calls,
          prepared,
          status: "collecting",
          signatures: [],
          ownerKeyHashes: [],
          threshold: multisigConfig.threshold,
          description,
        };

        setPendingIntents((prev) => [...prev, newIntent]);
      } catch (err: any) {
        console.error("Failed to create intent:", err);
        setError(err.message || "Failed to create intent.");
      } finally {
        setLoading(false);
      }
    },
    [
      account,
      publicClient,
      keys,
      multisigConfig,
      activeSigningKey,
      activeSignerKeyHash,
    ]
  );

  const addKeyViaPortoLogin = useCallback(async () => {
    if (!account || !portoClient) return;

    setAddingKey(true);
    setError(null);

    try {
      const newKey = await Key.createWebAuthnP256({
        label: `Porto Multisig Key - ${new Date().toLocaleDateString()}`,
      });
      console.log("Created new WebAuthn key:", newKey);

      storeKeyLocally(newKey);

      if (!multisigConfig) {
        setPendingKeysToAuthorize((prev) => {
          const exists = prev.some((k) => k.publicKey === newKey.publicKey);
          if (exists) return prev;
          return [...prev, newKey];
        });
      } else {
        if (!multisigKeyHash) {
          throw new Error("Active signer key hash not found");
        }

        const authorizeData = encodeFunctionData({
          abi: ACCOUNT_ABI,
          functionName: "authorize",
          args: [
            {
              keyType: 1,
              expiry: 0,
              isSuperAdmin: false,
              publicKey: newKey.publicKey as `0x${string}`,
            },
          ],
        });

        const keyHash = newKey.hash;
        const addOwnerData = encodeFunctionData({
          abi: MULTISIG_ABI,
          functionName: "addOwner",
          args: [multisigKeyHash, keyHash],
        });

        const calls = [
          {
            to: account.address,
            value: BigInt(0),
            data: authorizeData,
          },
          {
            to: config.multisigSignerAddress as Address,
            value: BigInt(0),
            data: addOwnerData,
          },
        ];

        await queueIntent(calls, "Add new owner");

        await refreshMultisigConfig();
      }

      setShowAddKeyModal(false);
      setManualKeyPublicKey("");
    } catch (err: any) {
      console.error("Error adding key via Porto:", err);
      setError(err.message || "Failed to add key via Porto login");
    } finally {
      setAddingKey(false);
    }
  }, [
    account,
    portoClient,
    multisigConfig,
    multisigKeyHash,
    storeKeyLocally,
    refreshMultisigConfig,
    queueIntent,
  ]);

  const addKeyManually = useCallback(async () => {
    if (!account || !portoClient || !manualKeyPublicKey) return;

    setAddingKey(true);
    setError(null);

    try {
      const normalizedPubKey = normalizeHex(manualKeyPublicKey);

      const keyTypeMap: Record<string, number> = {
        "webauthn-p256": 1,
        secp256k1: 2,
        p256: 0,
      };

      const keyTypeNum = keyTypeMap[manualKeyType] ?? 1;
      const keyHash = computeKeyHash(normalizedPubKey, keyTypeNum);

      const newKey = {
        type: manualKeyType as any,
        publicKey: normalizedPubKey,
        expiry: 0,
        hash: keyHash,
        id: keyHash,
        role: "admin" as const,
      } as Key.Key;

      storeKeyLocally(newKey);

      if (!multisigConfig) {
        setPendingKeysToAuthorize((prev) => {
          const exists = prev.some((k) => k.publicKey === newKey.publicKey);
          if (exists) return prev;
          return [...prev, newKey];
        });
      } else {
        if (!multisigKeyHash) {
          throw new Error("Multisig key hash not found");
        }

        const authorizeData = encodeFunctionData({
          abi: ACCOUNT_ABI,
          functionName: "authorize",
          args: [
            {
              keyType: keyTypeNum,
              expiry: 0,
              isSuperAdmin: false,
              publicKey: normalizedPubKey,
            },
          ],
        });

        const addOwnerData = encodeFunctionData({
          abi: MULTISIG_ABI,
          functionName: "addOwner",
          args: [multisigKeyHash, keyHash],
        });

        const calls = [
          {
            to: account.address,
            value: BigInt(0),
            data: authorizeData,
          },
          {
            to: config.multisigSignerAddress as Address,
            value: BigInt(0),
            data: addOwnerData,
          },
        ];

        await queueIntent(calls, "Add new owner");

        await refreshMultisigConfig();
      }

      setShowAddKeyModal(false);
      setManualKeyPublicKey("");
    } catch (err: any) {
      console.error("Error adding key manually:", err);
      setError(err.message || "Failed to add key manually");
    } finally {
      setAddingKey(false);
    }
  }, [
    account,
    portoClient,
    manualKeyPublicKey,
    manualKeyType,
    multisigConfig,
    multisigKeyHash,
    storeKeyLocally,
    refreshMultisigConfig,
    queueIntent,
  ]);

  const connectPasskey = useCallback(async () => {
    console.log(
      "connectPasskey called, connecting:",
      connecting,
      "account:",
      !!account
    );

    if (connecting || account) {
      console.log("Already connecting or connected, skipping");
      return;
    }

    setConnecting(true);
    setLoading(true);
    setError(null);
    try {
      console.log("Creating Porto instance...");

      const porto = Porto.create({
        chains: [Chains.baseSepolia],
      });

      console.log("Requesting wallet connection...");

      const { accounts } = await porto.provider.request({
        method: "wallet_connect",
      });

      setPortoClient(porto);

      const connected = accounts[0];

      console.log("Connected account", connected);
      setAccount({
        address: connected.address as Address,
        capabilities: connected.capabilities,
      });

      const viemAccount = Account.from({
        address: connected.address as Address,
      });

      let keyArray: Key.Key[] = [];
      try {
        const keyList = await RelayActions.getKeys(publicClient as any, {
          account: viemAccount,
          chainIds: [config.chainId],
        });

        console.log("Fetched keys", keyList);
        keyArray = keyList as Key.Key[];
      } catch (keyError: any) {
        console.warn("RelayActions.getKeys failed, trying fallback:", keyError);

        try {
          const keysRes = await publicClient.readContract({
            address: connected.address as Address,
            abi: ACCOUNT_ABI,
            functionName: "getKeys",
          });

          console.log("Got keys from account:", keysRes);

          const keys = keysRes[0];

          if (Array.isArray(keys)) {
            //@ts-ignore
            keyArray = keys.map((keyData) => {
              return {
                chainId: config.chainId,
                expiry: keyData.expiry,
                publicKey: keyData.publicKey,
                role: keyData.isSuperAdmin ? "admin" : "session",
                type: fromSerializedKeyType[
                  keyData.keyType as keyof typeof fromSerializedKeyType
                ],
                hash: computeKeyHash(keyData.publicKey, keyData.keyType),
                id: keyData.publicKey.toLowerCase() as Hex,
              };
            });
          }

          console.log("Created fallback key array:", keyArray);
        } catch (fallbackError: any) {
          console.error("Fallback key retrieval also failed:", fallbackError);
        }
      }

      keyArray.forEach((key) => storeKeyLocally(key));
      setKeys(keyArray);

      const preferredKey =
        keyArray.find((key) => key.role === "admin") ?? keyArray[0];
      if (preferredKey) {
        const preferredHash = preferredKey.hash
          ? (normalizeHex(preferredKey.hash) as `0x${string}`)
          : deriveKeyHash(preferredKey);
        setActiveSignerKeyHash(preferredHash);
        setSelectedKeyPublicKey(preferredKey.publicKey ?? undefined);
        setActiveSigningKey(preferredKey);
      }

      let detectedHash: `0x${string}` | undefined;
      if (config.multisigSignerAddress) {
        const detected = keyArray.find((key) =>
          matchesMultisigSigner(key, config.multisigSignerAddress)
        );
        if (detected) {
          detectedHash = deriveKeyHash(detected);
          setMultisigKeyHash(detectedHash);
        }
      }

      await refreshMultisigConfig(
        connected.address as Address,
        detectedHash ?? (config.multisigKeyHash as `0x${string}` | undefined)
      );
    } catch (err: any) {
      console.error("Failed to connect with passkey", err);
      setError(err?.message ?? "Failed to connect with passkey");
    } finally {
      setLoading(false);
      setInitializing(false);
      setConnecting(false);
    }
  }, [
    connecting,
    account,
    publicClient,
    refreshMultisigConfig,
    storeKeyLocally,
  ]);

  const handleCreateGenericIntent = useCallback(async () => {
    if (!toAddress || !description) {
      setError("Recipient address and description are required.");
      return;
    }

    const calls = [
      {
        to: toAddress as Address,
        value: amount ? parseEther(amount) : BigInt(0),
        data: data as Hex,
      },
    ];

    await queueIntent(calls, description);
    setToAddress("");
    setAmount("");
    setData("0x");
    setDescription("");
  }, [toAddress, amount, data, description, queueIntent]);

  const initializeMultisig = useCallback(async () => {
    if (!account) return;
    if (!portoClient) {
      setError("Porto client is not initialized.");
      return;
    }
    if (!config.multisigSignerAddress) {
      setError("Multisig signer address is not configured.");
      return;
    }
    if (!activeSigningKey) {
      setError("No signing key available for initialization.");
      return;
    }

    const owners = Array.from(
      new Set(
        selectedOwnerHashes.map((hash) => normalizeHex(hash) as `0x${string}`)
      )
    );
    if (owners.length === 0) {
      setError("Select at least one owner key to initialize the multisig.");
      return;
    }

    const threshold = Number(initialThreshold);
    if (!Number.isInteger(threshold) || threshold <= 0) {
      setError("Threshold must be a positive integer.");
      return;
    }
    if (threshold > owners.length) {
      setError("Threshold cannot exceed the number of selected owners.");
      return;
    }

    setInitializing(true);
    setLoading(true);
    setError(null);
    try {
      const publicKey = buildExternalPublicKey(config.multisigSignerAddress);
      const keyHash = computeExternalKeyHash(publicKey);

      const calls: Array<{ to: Address; value: `0x${string}`; data: Hex }> = [];

      const authorizeMultisigData = encodeFunctionData({
        abi: ACCOUNT_ABI,
        functionName: "authorize",
        args: [
          {
            expiry: 0,
            keyType: EXTERNAL_KEY_TYPE,
            isSuperAdmin: true,
            publicKey,
          },
        ],
      });

      calls.push({
        to: account.address,
        value: toHex(0) as `0x${string}`,
        data: authorizeMultisigData,
      });

      pendingKeysToAuthorize.forEach((key) => {
        const keyTypeMap: Record<string, number> = {
          "webauthn-p256": 1,
          secp256k1: 2,
          p256: 0,
        };
        const keyTypeNum = keyTypeMap[key.type as string] ?? 1;

        const authData = encodeFunctionData({
          abi: ACCOUNT_ABI,
          functionName: "authorize",
          args: [
            {
              keyType: keyTypeNum,
              expiry: 0,
              isSuperAdmin: false,
              publicKey: key.publicKey as `0x${string}`,
            },
          ],
        });

        calls.push({
          to: account.address,
          value: toHex(0) as `0x${string}`,
          data: authData,
        });
      });

      const initConfigData = encodeFunctionData({
        abi: MULTISIG_ABI,
        functionName: "initConfig",
        args: [keyHash, BigInt(threshold), owners],
      });

      calls.push({
        to: config.multisigSignerAddress as Address,
        value: toHex(0) as `0x${string}`,
        data: initConfigData,
      });

      const { provider } = Porto.create();

      const res = await provider.request({
        method: "wallet_sendCalls",
        params: [
          {
            chainId: toHex(config.chainId),
            calls,
          },
        ],
      });

      console.log(res);

      const viemAccount = Account.from({
        address: account.address,
        keys: keys,
      });

      setMultisigKeyHash(keyHash as `0x${string}`);
      setInitialThreshold(String(threshold));
      setPendingKeysToAuthorize([]);
      await refreshMultisigConfig(account.address, keyHash);

      const updatedKeys = (await RelayActions.getKeys(publicClient as any, {
        account: viemAccount,
        chainIds: [config.chainId],
      })) as Key.Key[];
      updatedKeys.forEach((key) => storeKeyLocally(key));
      setKeys(updatedKeys);
    } catch (err: any) {
      console.error("Failed to initialize multisig", err);
      setError(err?.message ?? "Failed to initialize multisig");
    } finally {
      setLoading(false);
      setInitializing(false);
    }
  }, [
    account,
    activeSigningKey,
    config.multisigSignerAddress,
    initialThreshold,
    publicClient,
    refreshMultisigConfig,
    selectedOwnerHashes,
    storeKeyLocally,
    pendingKeysToAuthorize,
  ]);

  const toggleOwnerSelection = useCallback((hash: string) => {
    const normalized = normalizeHex(hash);
    setSelectedOwnerHashes((prev) => {
      const exists = prev.some(
        (item) => item.toLowerCase() === normalized.toLowerCase()
      );
      if (exists) {
        return prev.filter(
          (item) => item.toLowerCase() !== normalized.toLowerCase()
        );
      }
      return [...prev, normalized];
    });
  }, []);

  type MultisigCallArgs =
    | readonly [`0x${string}`, `0x${string}`]
    | readonly [`0x${string}`, bigint];

  const queueMultisigCall = useCallback(
    async (
      functionName: "addOwner" | "removeOwner" | "setThreshold",
      args: MultisigCallArgs,
      description: string
    ) => {
      if (!account) return;
      if (!activeSigningKey || !activeSignerKeyHash) {
        setError("Select an owner key to sign the proposal.");
        return;
      }
      if (!config.multisigSignerAddress || !multisigKeyHash) {
        setError("Multisig contract configuration is missing.");
        return;
      }

      const encodedData = encodeFunctionData({
        abi: MULTISIG_ABI,
        functionName,
        args,
      });

      const calls = [
        {
          to: config.multisigSignerAddress as Address,
          value: BigInt(0),
          data: encodedData,
        },
      ];

      await queueIntent(calls, description);
    },
    [
      account,
      activeSignerKeyHash,
      activeSigningKey,
      config.multisigSignerAddress,
      multisigKeyHash,
      queueIntent,
    ]
  );

  const handleAddOwner = useCallback(async () => {
    if (!activeSignerKeyHash || !multisigKeyHash) return;
    if (!selectedKeyToAdd) {
      setError("Select a key to add.");
      return;
    }
    await queueMultisigCall(
      "addOwner",
      [multisigKeyHash, normalizeHex(selectedKeyToAdd)],
      `Add owner ${truncate(selectedKeyToAdd)}`
    );
    setSelectedKeyToAdd("");
  }, [
    queueMultisigCall,
    selectedKeyToAdd,
    activeSignerKeyHash,
    multisigKeyHash,
  ]);

  const handleRemoveOwner = useCallback(
    async (ownerHash: `0x${string}`) => {
      if (!multisigKeyHash) return;
      await queueMultisigCall(
        "removeOwner",
        [multisigKeyHash, ownerHash],
        `Remove owner ${truncate(ownerHash)}`
      );
    },
    [queueMultisigCall, multisigKeyHash]
  );

  const handleThresholdChange = useCallback(async () => {
    if (!newThreshold) return;
    if (!multisigKeyHash) return;
    const value = Number(newThreshold);
    if (!Number.isInteger(value) || value <= 0) {
      setError("Threshold must be a positive integer.");
      return;
    }
    await queueMultisigCall(
      "setThreshold",
      [multisigKeyHash, BigInt(value)],
      `Set threshold to ${value}`
    );
    setNewThreshold("");
  }, [newThreshold, queueMultisigCall, multisigKeyHash]);

  const signIntent = useCallback(
    async (intentId: string) => {
      if (!account) return;
      if (!activeSigningKey || !activeSignerKeyHash) {
        setError("Select an owner key to sign this intent.");
        return;
      }

      const intent = pendingIntents.find((item) => item.id === intentId);
      if (!intent) {
        setError("Intent not found.");
        return;
      }
      if (!intent.prepared) {
        setError("Prepared call data missing; cannot sign.");
        return;
      }

      setLoading(true);
      setError(null);
      try {
        const signature = await RelayActions.signCalls(intent.prepared, {
          key: activeSigningKey,
        });

        await addSignatureToIntent(
          intentId,
          activeSignerKeyHash,
          signature as Hex
        );
      } catch (err: any) {
        console.error("Failed to sign intent", err);
        setError(err?.message ?? "Failed to sign intent");
      } finally {
        setLoading(false);
      }
    },
    [
      account,
      activeSignerKeyHash,
      activeSigningKey,
      addSignatureToIntent,
      pendingIntents,
    ]
  );

  const workerStatus = config.workerUrl ? "configured" : "local demo mode";

  return (
    <div className="min-h-screen bg-gray-50 p-8">
      <div className="max-w-5xl mx-auto space-y-6">
        <div className="flex items-center justify-between">
          <h1 className="text-3xl font-bold">Porto Multisig Control Panel</h1>
          <span className="text-sm text-gray-500">Worker: {workerStatus}</span>
        </div>

        {error && (
          <div className="rounded border border-red-300 bg-red-50 px-4 py-3 text-red-800">
            {error}
          </div>
        )}

        {!account ? (
          <div className="rounded-lg bg-white p-6 shadow">
            <h2 className="text-xl font-semibold mb-4">Connect with Passkey</h2>
            <p className="mb-4 text-sm text-gray-600">
              Sign in with your Porto passkey to load the multisig configuration
              and orchestrate intents.
            </p>
            <button
              className="rounded bg-blue-600 px-4 py-2 font-medium text-white transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:bg-gray-400"
              onClick={connectPasskey}
              disabled={loading || connecting}
            >
              {connecting
                ? "Connecting…"
                : loading
                ? "Loading…"
                : "Connect Passkey"}
            </button>
          </div>
        ) : (
          <div className="space-y-6">
            {!multisigConfig && (
              <div className="rounded-lg bg-white p-6 shadow">
                <h2 className="text-lg font-semibold">
                  Initialize multisig configuration
                </h2>
                <p className="mt-2 text-sm text-gray-600">
                  Select which authorized keys will control the multisig and set
                  an initial approval threshold. This must be completed before
                  proposing multisig actions.
                </p>
                <div className="mt-4 space-y-3">
                  {selectableOwnerKeys.length === 0 ? (
                    <p className="text-sm text-gray-500">
                      No keys found. Make sure your account has authorized keys
                      before initializing.
                    </p>
                  ) : (
                    <ul className="space-y-2">
                      {selectableOwnerKeys.map((key) => {
                        const hash = normalizeHex(key.hash as string);
                        const checked = selectedOwnerHashes.some(
                          (selected) =>
                            selected.toLowerCase() === hash.toLowerCase()
                        );
                        return (
                          <li
                            key={key.hash}
                            className="flex items-center justify-between rounded border px-3 py-2"
                          >
                            <label className="flex items-center gap-3 text-sm">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleOwnerSelection(hash)}
                                disabled={initializing || loading}
                              />
                              <span>
                                {truncate(hash)} · {formatKeyLabel(key)}
                              </span>
                            </label>
                            <span className="text-xs text-gray-500">
                              Role: {key.role ?? "unknown"}
                            </span>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>

                <div className="mt-6 rounded border border-blue-200 bg-blue-50 p-4">
                  <div className="flex items-center justify-between mb-3">
                    <h3 className="text-sm font-semibold text-blue-900">
                      Add Additional Keys
                    </h3>
                    <button
                      className="text-xs text-blue-600 hover:underline"
                      onClick={() => setShowAddKeyModal(!showAddKeyModal)}
                    >
                      {showAddKeyModal ? "Cancel" : "Add Key"}
                    </button>
                  </div>

                  {showAddKeyModal && (
                    <div className="space-y-3">
                      <div className="flex gap-2">
                        <button
                          className="flex-1 rounded bg-blue-600 px-3 py-2 text-xs font-medium text-white hover:bg-blue-700 disabled:bg-gray-400"
                          onClick={addKeyViaPortoLogin}
                          disabled={addingKey || loading}
                        >
                          {addingKey ? "Adding…" : "Create New Passkey"}
                        </button>
                      </div>

                      <div className="border-t border-blue-200 pt-3">
                        <p className="text-xs text-blue-800 mb-2">
                          Or add manually:
                        </p>
                        <select
                          className="w-full rounded border px-2 py-1 text-xs mb-2"
                          value={manualKeyType}
                          onChange={(e) => setManualKeyType(e.target.value)}
                          disabled={addingKey || loading}
                        >
                          <option value="webauthn-p256">WebAuthn P256</option>
                          <option value="secp256k1">Secp256k1</option>
                          <option value="p256">P256</option>
                        </select>
                        <input
                          className="w-full rounded border px-2 py-1 text-xs mb-2"
                          placeholder="Public Key (0x...)"
                          value={manualKeyPublicKey}
                          onChange={(e) =>
                            setManualKeyPublicKey(e.target.value)
                          }
                          disabled={addingKey || loading}
                        />
                        <button
                          className="w-full rounded bg-blue-600 px-3 py-2 text-xs font-medium text-white hover:bg-blue-700 disabled:bg-gray-400"
                          onClick={addKeyManually}
                          disabled={!manualKeyPublicKey || addingKey || loading}
                        >
                          {addingKey ? "Adding…" : "Add Manual Key"}
                        </button>
                      </div>
                    </div>
                  )}

                  {pendingKeysToAuthorize.length > 0 && (
                    <div className="mt-3">
                      <p className="text-xs font-medium text-blue-900 mb-2">
                        Pending keys to authorize (
                        {pendingKeysToAuthorize.length}):
                      </p>
                      <ul className="space-y-1">
                        {pendingKeysToAuthorize.map((key) => (
                          <li
                            key={key.publicKey}
                            className="text-xs text-blue-800 flex items-center justify-between"
                          >
                            <span>
                              {truncate(key.publicKey, 6)} · {key.type}
                            </span>
                            <button
                              className="text-red-600 hover:text-red-700"
                              onClick={() =>
                                setPendingKeysToAuthorize((prev) =>
                                  prev.filter(
                                    (k) => k.publicKey !== key.publicKey
                                  )
                                )
                              }
                            >
                              Remove
                            </button>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>

                <div className="mt-4">
                  <label className="text-sm font-medium text-gray-600">
                    Initial threshold
                  </label>
                  <input
                    className="mt-2 w-full rounded border px-3 py-2 text-sm"
                    type="number"
                    min={1}
                    value={initialThreshold}
                    onChange={(event) =>
                      setInitialThreshold(event.target.value)
                    }
                    disabled={initializing || loading}
                  />
                  <p className="mt-1 text-xs text-gray-500">
                    Selected owners: {selectedOwnerCount}
                  </p>
                  {thresholdPreview > selectedOwnerCount && (
                    <p className="mt-1 text-xs text-red-600">
                      Threshold cannot be greater than the number of selected
                      owners.
                    </p>
                  )}
                </div>
                <button
                  className="mt-4 rounded bg-green-600 px-4 py-2 text-sm font-semibold text-white hover:bg-green-700 disabled:bg-gray-400"
                  onClick={initializeMultisig}
                  disabled={
                    initializing ||
                    loading ||
                    selectableOwnerKeys.length === 0 ||
                    selectedOwnerCount === 0
                  }
                >
                  {initializing ? "Initializing…" : "Initialize multisig"}
                </button>
              </div>
            )}

            <div className="grid gap-4 md:grid-cols-2">
              <div className="rounded-lg bg-white p-6 shadow">
                <h2 className="text-lg font-semibold mb-3">Account</h2>
                <dl className="space-y-2 text-sm text-gray-700">
                  <div className="flex justify-between">
                    <dt className="font-medium">Address</dt>
                    <dd className="font-mono">
                      {/* {formatAddress(account.address)} */}
                      {account.address}
                    </dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="font-medium">Threshold</dt>
                    <dd>
                      {currentThreshold} of {ownerRecords.length || "-"}
                    </dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="font-medium">Chain</dt>
                    <dd>Base Sepolia ({config.chainId})</dd>
                  </div>
                </dl>
              </div>

              <div className="rounded-lg bg-white p-6 shadow">
                <h2 className="text-lg font-semibold mb-3">Active signer</h2>
                <label className="block text-sm text-gray-600">
                  Choose which owner key you are signing with
                </label>
                <select
                  className="mt-2 w-full rounded border px-3 py-2 text-sm"
                  value={activeSignerKeyHash ?? ""}
                  onChange={(event) =>
                    setActiveSignerKeyHash(event.target.value as `0x${string}`)
                  }
                >
                  {ownerRecords.map(({ hash, key }) => (
                    <option key={hash} value={hash}>
                      {truncate(hash)} · {formatKeyLabel(key)}
                    </option>
                  ))}
                </select>
                <p className="mt-2 text-xs text-gray-500">
                  Your passkey will sign as the selected key. Make sure it
                  matches the credential you control.
                </p>
              </div>
            </div>

            <div className="rounded-lg bg-white p-6 shadow">
              <div className="flex items-center justify-between">
                <h2 className="text-lg font-semibold">Owners</h2>
                <button
                  className="text-sm text-blue-600 hover:underline"
                  onClick={() => refreshMultisigConfig()}
                >
                  Refresh on-chain data
                </button>
              </div>
              {ownerRecords.length === 0 ? (
                <p className="mt-3 text-sm text-gray-500">
                  No owners registered for this multisig key yet.
                </p>
              ) : (
                <ul className="mt-4 space-y-2">
                  {ownerRecords.map(({ hash, key }) => (
                    <li
                      key={hash}
                      className="flex flex-wrap items-center justify-between gap-2 rounded border px-3 py-2"
                    >
                      <div>
                        <div className="text-sm font-medium">
                          {truncate(hash)}
                          {key?.publicKey === selectedKeyPublicKey && (
                            <span className="ml-2 rounded bg-blue-100 px-2 py-0.5 text-xs text-blue-800">
                              You
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-gray-500">
                          {formatKeyLabel(key)}
                        </div>
                      </div>
                      <button
                        className="text-xs font-medium text-red-600 hover:text-red-700"
                        onClick={() => handleRemoveOwner(hash)}
                        disabled={loading}
                      >
                        Propose removal
                      </button>
                    </li>
                  ))}
                </ul>
              )}

              <div className="mt-6 space-y-4">
                <div className="rounded border border-blue-200 bg-blue-50 p-4">
                  <h3 className="text-sm font-semibold text-blue-900 mb-3">
                    Add New Key to Account & Multisig
                  </h3>

                  {!showAddKeyModal ? (
                    <button
                      className="rounded bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:bg-gray-400"
                      onClick={() => setShowAddKeyModal(true)}
                      disabled={loading}
                    >
                      Add New Key
                    </button>
                  ) : (
                    <div className="space-y-3">
                      <div className="flex gap-2">
                        <button
                          className="flex-1 rounded bg-blue-600 px-3 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:bg-gray-400"
                          onClick={addKeyViaPortoLogin}
                          disabled={addingKey || loading}
                        >
                          {addingKey ? "Adding…" : "Create New Passkey"}
                        </button>
                        <button
                          className="rounded border border-blue-300 px-3 py-2 text-sm font-medium text-blue-700 hover:bg-blue-100"
                          onClick={() => {
                            setShowAddKeyModal(false);
                            setManualKeyPublicKey("");
                          }}
                          disabled={addingKey || loading}
                        >
                          Cancel
                        </button>
                      </div>

                      <div className="border-t border-blue-200 pt-3">
                        <p className="text-xs text-blue-800 mb-2">
                          Or add manually:
                        </p>
                        <select
                          className="w-full rounded border px-2 py-2 text-sm mb-2"
                          value={manualKeyType}
                          onChange={(e) => setManualKeyType(e.target.value)}
                          disabled={addingKey || loading}
                        >
                          <option value="webauthn-p256">WebAuthn P256</option>
                          <option value="secp256k1">Secp256k1</option>
                          <option value="p256">P256</option>
                        </select>
                        <input
                          className="w-full rounded border px-3 py-2 text-sm mb-2"
                          placeholder="Public Key (0x...)"
                          value={manualKeyPublicKey}
                          onChange={(e) =>
                            setManualKeyPublicKey(e.target.value)
                          }
                          disabled={addingKey || loading}
                        />
                        <button
                          className="w-full rounded bg-blue-600 px-3 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:bg-gray-400"
                          onClick={addKeyManually}
                          disabled={!manualKeyPublicKey || addingKey || loading}
                        >
                          {addingKey
                            ? "Adding…"
                            : "Authorize & Add to Multisig"}
                        </button>
                      </div>
                    </div>
                  )}

                  <p className="mt-3 text-xs text-blue-800">
                    This will authorize the key in your account and add it as a
                    multisig owner in one transaction.
                  </p>
                </div>

                <div className="grid gap-4 md:grid-cols-2">
                  <div>
                    <label className="text-sm font-medium text-gray-600">
                      Add existing authorized key
                    </label>
                    <select
                      className="mt-2 w-full rounded border px-3 py-2 text-sm"
                      value={selectedKeyToAdd}
                      onChange={(event) =>
                        setSelectedKeyToAdd(event.target.value)
                      }
                    >
                      <option value="">Select a key</option>
                      {availableKeysToAdd.map((key) => (
                        <option key={key.hash} value={key.hash}>
                          {truncate(key.hash)} · {formatKeyLabel(key)}
                        </option>
                      ))}
                    </select>
                    <button
                      className="mt-2 rounded bg-blue-600 px-3 py-1 text-sm font-medium text-white hover:bg-blue-700 disabled:bg-gray-400"
                      onClick={handleAddOwner}
                      disabled={!selectedKeyToAdd || loading}
                    >
                      Propose addition
                    </button>
                  </div>

                  <div>
                    <label className="text-sm font-medium text-gray-600">
                      Update threshold
                    </label>
                    <div className="mt-2 flex gap-2">
                      <input
                        className="w-full rounded border px-3 py-2 text-sm"
                        type="number"
                        min={1}
                        value={newThreshold}
                        onChange={(event) =>
                          setNewThreshold(event.target.value)
                        }
                      />
                      <button
                        className="rounded bg-blue-600 px-3 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:bg-gray-400"
                        onClick={handleThresholdChange}
                        disabled={!newThreshold || loading}
                      >
                        Propose
                      </button>
                    </div>
                    <p className="mt-1 text-xs text-gray-500">
                      Current threshold: {currentThreshold}
                    </p>
                  </div>
                </div>
              </div>
            </div>

            <div className="rounded-lg bg-white p-6 shadow">
              <h2 className="text-lg font-semibold mb-4">Create an intent</h2>
              <div className="grid gap-4 md:grid-cols-3">
                <input
                  className="rounded border px-3 py-2 text-sm"
                  placeholder="Recipient (0x…)"
                  value={toAddress}
                  onChange={(event) => setToAddress(event.target.value)}
                />
                <input
                  className="rounded border px-3 py-2 text-sm"
                  placeholder="Amount in ETH (optional)"
                  value={amount}
                  onChange={(event) => setAmount(event.target.value)}
                />
                <input
                  className="rounded border px-3 py-2 text-sm"
                  placeholder="Calldata (0x…)"
                  value={data}
                  onChange={(event) => setData(event.target.value as Hex)}
                />
              </div>
              <input
                className="mt-4 w-full rounded border px-3 py-2 text-sm"
                placeholder="Description"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />
              <button
                className="mt-4 rounded bg-green-600 px-4 py-2 font-medium text-white hover:bg-green-700 disabled:bg-gray-400"
                onClick={handleCreateGenericIntent}
                disabled={loading || !toAddress}
              >
                {loading ? "Preparing…" : "Create intent"}
              </button>
              <p className="mt-2 text-xs text-gray-500">
                All intents are saved locally. Configure a Cloudflare Worker via
                <code className="ml-1 rounded bg-gray-100 px-1">
                  NEXT_PUBLIC_MULTISIG_WORKER_URL
                </code>{" "}
                to coordinate signatures in production.
              </p>
            </div>

            <div className="rounded-lg bg-white p-6 shadow">
              <h2 className="text-lg font-semibold mb-4">Pending intents</h2>
              {pendingIntents.length === 0 ? (
                <p className="text-sm text-gray-500">No intents queued yet.</p>
              ) : (
                <ul className="space-y-3">
                  {pendingIntents.map((intent) => (
                    <li key={intent.id} className="rounded border px-4 py-3">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                          <div className="text-sm font-medium">
                            {intent.description ??
                              `Intent ${truncate(intent.id)}`}
                          </div>
                          <div className="mt-1 text-xs text-gray-500">
                            {intent.prepared?.capabilities?.assetDiffs &&
                              Object.entries(
                                intent.prepared.capabilities.assetDiffs
                              ).map(([address, diffs]) => (
                                <div key={address}>
                                  <div className="font-semibold">
                                    Asset Changes on {formatAddress(address)}:
                                  </div>
                                  {diffs.map((diff, i) => (
                                    <div key={i} className="pl-2">
                                      {diff[1].map((asset, j) => (
                                        <div key={j}>
                                          <span
                                            className={
                                              asset.direction === "outgoing"
                                                ? "text-red-500"
                                                : "text-green-500"
                                            }
                                          >
                                            {asset.direction === "outgoing"
                                              ? "↓"
                                              : "↑"}{" "}
                                          </span>
                                          {formatEther(asset.value)}{" "}
                                          {asset.symbol}
                                        </div>
                                      ))}
                                    </div>
                                  ))}
                                </div>
                              ))}
                            <div>
                              Signatures: {intent.signatures.length}/
                              {intent.threshold}
                            </div>
                            {intent.txHash && (
                              <div>Bundle ID: {truncate(intent.txHash, 8)}</div>
                            )}
                            {intent.lastError && (
                              <div className="text-red-600">
                                Error: {intent.lastError}
                              </div>
                            )}
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <span
                            className={`rounded px-2 py-1 text-xs font-medium ${
                              intent.status === "completed"
                                ? "bg-green-100 text-green-700"
                                : intent.status === "failed"
                                ? "bg-red-100 text-red-700"
                                : intent.status === "submitting"
                                ? "bg-yellow-100 text-yellow-700"
                                : "bg-gray-100 text-gray-700"
                            }`}
                          >
                            {intent.status}
                          </span>
                          {intent.status !== "completed" && (
                            <button
                              className="rounded bg-blue-600 px-3 py-1 text-xs font-semibold text-white hover:bg-blue-700 disabled:bg-gray-400"
                              onClick={() => signIntent(intent.id)}
                              disabled={loading}
                            >
                              {loading ? "Signing…" : "Sign"}
                            </button>
                          )}
                        </div>
                      </div>
                      {intent.signatures.length > 0 && (
                        <details className="mt-2 text-xs text-gray-600">
                          <summary className="cursor-pointer select-none text-gray-500">
                            View collected signatures
                          </summary>
                          <ul className="mt-2 space-y-1">
                            {intent.signatures.map((sig) => (
                              <li key={`${sig.keyHash}`}>
                                {truncate(sig.keyHash)}
                              </li>
                            ))}
                          </ul>
                        </details>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

