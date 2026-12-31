"use client";

import { useEffect, useState } from "react";
import { apiFetch } from "../lib/api";
import {
  deriveApinVerifier,
  deriveKek,
  encryptDekWithKek,
  encryptWithDek,
  generateDekHex,
  randomHex,
} from "../lib/crypto";

type Cred = {
  id: string;
  label: string;
  kind: string;
  masked_hint: string;
  created_at: string | null;
};

const KINDS = ["email", "password", "username", "phone", "api_key", "custom"];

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

export default function LockedSection() {
  const [unlocked, setUnlocked] = useState(false);
  const [apin, setApin] = useState("");
  const [kek, setKek] = useState<string | null>(null);
  const [creds, setCreds] = useState<Cred[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const [label, setLabel] = useState("");
  const [kind, setKind] = useState("email");
  const [value, setValue] = useState("");

  useEffect(() => {
    return () => {
      setKek(null);
      setUnlocked(false);
      setApin("");
    };
  }, []);

  async function unlock() {
    setError("");
    setBusy(true);
    try {
      const info = await apiFetch<{
        vault_pin_salt: string | null;
        apin_verifier: string | null;
      }>("/auth/vault-info");

      if (!info.vault_pin_salt || !info.apin_verifier) {
        throw new Error("Vault not initialized for this account");
      }

      const verifier = await deriveApinVerifier(apin, info.vault_pin_salt);
      if (verifier !== info.apin_verifier) {
        throw new Error("Incorrect APIN");
      }

      const derivedKek = await deriveKek(apin, info.vault_pin_salt);
      setKek(derivedKek);
      setUnlocked(true);
      setApin("");
      await loadCreds();
    } catch (e: any) {
      setError(e.message || "unlock failed");
    } finally {
      setBusy(false);
    }
  }

  function lock() {
    setKek(null);
    setUnlocked(false);
    setCreds([]);
    setError("");
  }

  async function loadCreds() {
    try {
      const list = await apiFetch<Cred[]>("/credentials");
      setCreds(list);
    } catch (e: any) {
      setError(e.message || "failed to load credentials");
    }
  }

  async function addCredential() {
    if (!label.trim() || !value.trim() || !kek) return;
    setBusy(true);
    setError("");
    try {
      const dekHex = await generateDekHex();
      const ct = await encryptWithDek(value.trim(), dekHex);
      const encDek = await encryptDekWithKek(dekHex, kek);
      const masked = maskPreview(value.trim(), kind);

      await apiFetch("/credentials", {
        method: "POST",
        body: JSON.stringify({
          label: label.trim(),
          kind,
          ciphertext: ct.ciphertext,
          encrypted_dek: encDek.encryptedDek,
          iv: ct.iv,
          auth_tag: ct.authTag,
          dek_iv: encDek.iv,
          dek_auth_tag: encDek.authTag,
          masked_hint: masked,
        }),
      });
      setLabel("");
      setValue("");
      await loadCreds();
    } catch (e: any) {
      setError(e.message || "failed to save credential");
    } finally {
      setBusy(false);
    }
  }

  async function deleteCredential(id: string) {
    if (!window.confirm("Delete this saved credential?")) return;
    try {
      await apiFetch(`/credentials/${id}`, { method: "DELETE" });
      await loadCreds();
    } catch (e: any) {
      setError(e.message || "failed to delete credential");
    }
  }

  if (!unlocked) {
    return (
      <section className="border border-amber-300 bg-amber-50 p-4 rounded flex flex-col gap-2">
        <h2 className="text-lg font-semibold">Locked Section</h2>
        <p className="text-xs text-gray-600">
          Enter your APIN to manage saved credential profiles used as selectable
          options in chat.
        </p>
        <div className="flex gap-2">
          <input
            name="apin-locked"
            autoComplete="off"
            className="border border-gray-400 p-2 rounded text-sm flex-1"
            type="password"
            inputMode="numeric"
            placeholder="APIN"
            value={apin}
            onChange={(e) => setApin(e.target.value.replace(/\D/g, ""))}
            onKeyDown={(e) => {
              if (e.key === "Enter") unlock();
            }}
          />
          <button
            className="bg-black text-white px-3 rounded text-sm disabled:opacity-50"
            onClick={unlock}
            disabled={busy || apin.length < 6}
          >
            {busy ? "Checking..." : "Unlock"}
          </button>
        </div>
        {error && <p className="text-red-600 text-xs">{error}</p>}
      </section>
    );
  }

  return (
    <section className="border border-emerald-300 bg-emerald-50 p-4 rounded flex flex-col gap-3">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold">Locked Section (unlocked)</h2>
        <button
          className="border border-gray-400 px-2 py-1 rounded text-xs"
          onClick={lock}
        >
          Lock now
        </button>
      </div>

      <p className="text-xs text-gray-600">
        Saved credentials appear as masked options in chat when a question asks
        for a matching credential kind.
      </p>

      <div className="flex flex-col gap-1">
        {creds.length === 0 && (
          <p className="text-xs text-gray-500">No saved credentials yet.</p>
        )}
        {creds.map((c) => (
          <div
            key={c.id}
            className="bg-white border border-gray-200 rounded px-3 py-2 flex items-center justify-between text-sm"
          >
            <div className="flex flex-col">
              <span className="font-medium">{c.label}</span>
              <span className="text-xs text-gray-500">
                {c.kind} · {c.masked_hint}
              </span>
            </div>
            <button
              className="text-xs text-red-600"
              onClick={() => deleteCredential(c.id)}
            >
              Delete
            </button>
          </div>
        ))}
      </div>

      <div className="border-t pt-3 flex flex-col gap-2">
        <h3 className="text-sm font-semibold">Add credential</h3>
        <input
          className="border border-gray-400 p-2 rounded text-sm bg-white"
          placeholder="Label (e.g. Primary Gmail)"
          value={label}
          onChange={(e) => setLabel(e.target.value)}
        />
        <select
          className="border border-gray-400 p-2 rounded text-sm bg-white"
          value={kind}
          onChange={(e) => setKind(e.target.value)}
        >
          {KINDS.map((k) => (
            <option key={k} value={k}>
              {k}
            </option>
          ))}
        </select>
        <input
          className="border border-gray-400 p-2 rounded text-sm bg-white"
          placeholder="Value (encrypted with APIN)"
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
        {error && <p className="text-red-600 text-xs">{error}</p>}
        <button
          className="bg-black text-white px-3 py-1.5 rounded text-sm w-fit disabled:opacity-50"
          onClick={addCredential}
          disabled={busy || !label.trim() || !value.trim()}
        >
          {busy ? "Saving..." : "Add credential"}
        </button>
      </div>
    </section>
  );
}