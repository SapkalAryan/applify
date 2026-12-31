"use client";

import { useEffect, useState } from "react";
import { apiFetch } from "../lib/api";
import {
  decryptDekWithKek,
  decryptWithDek,
  deriveApinVerifier,
  deriveKek,
} from "../lib/crypto";

type Props = {
  open: boolean;
  onClose: () => void;
  entry: {
    ciphertext: string;
    encrypted_dek: string;
    dek_iv?: string;
    dek_auth_tag?: string;
    iv: string;
    auth_tag: string;
    field_key?: string;
    masked_hint?: string;
  } | null;
};

export default function UnmaskDialog({ open, onClose, entry }: Props) {
  const [apin, setApin] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [plain, setPlain] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setApin("");
      setPlain(null);
      setError("");
    }
  }, [open]);

  useEffect(() => {
    return () => {
      setPlain(null);
      setApin("");
    };
  }, []);

  async function unlock() {
    if (!entry) return;
    setBusy(true);
    setError("");
    try {
      const info = await apiFetch<{
        vault_pin_salt: string | null;
        apin_verifier: string | null;
      }>("/auth/vault-info");
      if (!info.vault_pin_salt || !info.apin_verifier) {
        throw new Error("Vault not initialized");
      }
      const verifier = await deriveApinVerifier(apin, info.vault_pin_salt);
      if (verifier !== info.apin_verifier) {
        throw new Error("Incorrect APIN");
      }
      const kek = await deriveKek(apin, info.vault_pin_salt);

      const dekHex = await decryptDekWithKek(
        entry.encrypted_dek,
        entry.dek_iv || entry.iv,
        entry.dek_auth_tag || entry.auth_tag,
        kek
      );

      const text = await decryptWithDek(
        entry.ciphertext,
        entry.iv,
        entry.auth_tag,
        dekHex
      );
      setPlain(text);
    } catch (e: any) {
      setError(e.message || "failed to decrypt");
    } finally {
      setBusy(false);
    }
  }

  function lockAgain() {
    setPlain(null);
    setApin("");
    onClose();
  }

  if (!open) return null;

  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded p-4 max-w-md w-full flex flex-col gap-3">
        <div className="flex items-center justify-between">
          <h3 className="text-base font-semibold">Unmask Vault value</h3>
          <button
            className="text-xs border px-2 py-0.5 rounded"
            onClick={lockAgain}
          >
            Close
          </button>
        </div>

        {!plain ? (
          <>
            <p className="text-xs text-gray-600">
              Enter your APIN to decrypt this value.
            </p>
            <input
              name="apin-locked"
              autoComplete="off"  
              className="border border-gray-400 p-2 rounded text-sm"
              type="password"
              inputMode="numeric"
              placeholder="APIN"
              value={apin}
              onChange={(e) => setApin(e.target.value.replace(/\D/g, ""))}
              onKeyDown={(e) => {
                if (e.key === "Enter") unlock();
              }}
            />
            {error && <p className="text-red-600 text-xs">{error}</p>}
            <button
              className="bg-black text-white px-3 py-1.5 rounded text-sm disabled:opacity-50"
              onClick={unlock}
              disabled={busy || apin.length < 6}
            >
              {busy ? "Decrypting..." : "Unmask"}
            </button>
          </>
        ) : (
          <>
            <div className="border border-emerald-300 bg-emerald-50 p-3 rounded font-mono text-sm break-all">
              {plain}
            </div>
            <button
              className="border border-gray-400 px-3 py-1.5 rounded text-sm"
              onClick={lockAgain}
            >
              Lock again
            </button>
          </>
        )}
      </div>
    </div>
  );
}