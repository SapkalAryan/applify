"use client";

import { useState } from "react";
import { apiFetch } from "../lib/api";
import {
  deriveApinVerifier,
  deriveKek,
  encryptDekWithKek,
  encryptWithDek,
  generateDekHex,
} from "../lib/crypto";

export type PendingVaultItem = {
  path: string;
  question: string;
  answer_type: string;
  kind: string;
  value: string;
  confirmed: boolean;
};

export default function PendingVaultConfirm({
  eventId,
  items,
  onDone,
}: {
  eventId: string;
  items: PendingVaultItem[];
  onDone: () => Promise<void> | void;
}) {
  const [apin, setApin] = useState("");
  const [busyPath, setBusyPath] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [openPath, setOpenPath] = useState<string | null>(null);

  function maskPreview(value: string, kind: string): string {
    const s = value.trim();
    if (kind === "email" && s.includes("@")) {
      const [local, domain] = s.split("@");
      return `${local.slice(0, 3)}******@${domain}`;
    }
    if (kind === "phone") {
      const digits = s.replace(/\D/g, "");
      if (digits.length <= 4) return "******";
      return `${digits.slice(0, 2)}******${digits.slice(-2)}`;
    }
    if (s.length <= 4) return "******";
    return `${s.slice(0, 3)}******${s.slice(-2)}`;
  }

  async function confirmSave(item: PendingVaultItem) {
    setError("");
    setBusyPath(item.path);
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

      const dekHex = await generateDekHex();
      const ct = await encryptWithDek(item.value, dekHex);
      const encDek = await encryptDekWithKek(dekHex, kek);
      const maskedHint = maskPreview(item.value, item.kind);

      const created = await apiFetch<any>("/vault", {
        method: "POST",
        body: JSON.stringify({
          event_id: eventId,
          field_key: item.path,
          ciphertext: ct.ciphertext,
          encrypted_dek: encDek.encryptedDek,
          iv: ct.iv,
          auth_tag: ct.authTag,
          dek_iv: encDek.iv,
          dek_auth_tag: encDek.authTag,
          masked_hint: maskedHint,
        }),
      });

      await apiFetch(`/events/${eventId}/brief`, {
        method: "PATCH",
        body: JSON.stringify({
          path: item.path,
          value: {
            __vault_ref__: created.id,
            masked: maskedHint,
          },
        }),
      });

      setOpenPath(null);
      setApin("");
      await onDone();
    } catch (e: any) {
      setError(e.message || "failed to save to vault");
    } finally {
      setBusyPath(null);
    }
  }

  if (!items.length) return null;

  return (
    <section className="border border-amber-300 bg-amber-50 p-3 rounded flex flex-col gap-2">
      <h3 className="text-sm font-semibold text-amber-900">
        Pending Vault confirmations
      </h3>
      <p className="text-xs text-amber-800">
        Sensitive values were detected. Enter APIN to encrypt and save each to
        the Vault.
      </p>
      {items.map((item) => {
        const isOpen = openPath === item.path;
        return (
          <div
            key={item.path}
            className="bg-white border border-amber-200 rounded p-2 flex flex-col gap-2 text-sm"
          >
            <div className="flex items-center justify-between gap-2">
              <div>
                <div className="font-medium">{item.question}</div>
                <div className="text-xs text-gray-500">
                  {item.kind} · path: {item.path}
                </div>
              </div>
              <button
                className="border border-amber-400 px-2 py-1 rounded text-xs bg-amber-100 hover:bg-amber-200"
                onClick={() => setOpenPath(isOpen ? null : item.path)}
              >
                {isOpen ? "Cancel" : "Confirm & Save to Vault"}
              </button>
            </div>
            {isOpen && (
              <div className="flex flex-col gap-2 border-t pt-2">
                <input
                  name="apin-locked"
                  autoComplete="off"
                  className="border border-gray-400 p-2 rounded text-sm"
                  type="password"
                  inputMode="numeric"
                  placeholder="APIN"
                  value={apin}
                  onChange={(e) => setApin(e.target.value.replace(/\D/g, ""))}
                />
                {error && <p className="text-red-600 text-xs">{error}</p>}
                <button
                  className="bg-black text-white px-3 py-1 rounded text-xs disabled:opacity-50 w-fit"
                  disabled={busyPath === item.path || apin.length < 6}
                  onClick={() => confirmSave(item)}
                >
                  {busyPath === item.path
                    ? "Encrypting & saving..."
                    : "Encrypt & store"}
                </button>
              </div>
            )}
          </div>
        );
      })}
    </section>
  );
}