"use client";

import { useState } from "react";
import AuthGuard from "../components/AuthGuard";
import { apiFetch } from "../../lib/api";
import {
  deriveApinVerifier,
  randomHex,
} from "../../lib/crypto";

function ProfileInner() {
  // ----- Change password -----
  const [pwCode, setPwCode] = useState("");
  const [pwNew, setPwNew] = useState("");
  const [pwMsg, setPwMsg] = useState("");
  const [pwDevCode, setPwDevCode] = useState<string | null>(null);

  async function requestPwCode() {
    setPwMsg("");
    try {
      const r = await apiFetch<any>("/auth/2fa/request", {
        method: "POST",
        body: JSON.stringify({ purpose: "password_reset" }),
      });
      if (r.dev_code) setPwDevCode(r.dev_code);
      setPwMsg("Code requested. Check terminal or email.");
    } catch (e: any) {
      setPwMsg(e.message || "Failed to request code");
    }
  }

  async function submitPwChange() {
    setPwMsg("");
    try {
      await apiFetch("/auth/change-password", {
        method: "POST",
        body: JSON.stringify({ code: pwCode, new_password: pwNew }),
      });
      setPwMsg("Password changed.");
      setPwCode("");
      setPwNew("");
      setPwDevCode(null);
    } catch (e: any) {
      setPwMsg(e.message || "Failed to change password");
    }
  }

  // ----- Change APIN -----
  const [pinCode, setPinCode] = useState("");
  const [pinNew, setPinNew] = useState("");
  const [pinNew2, setPinNew2] = useState("");
  const [pinMsg, setPinMsg] = useState("");
  const [pinDevCode, setPinDevCode] = useState<string | null>(null);

  async function requestPinCode() {
    setPinMsg("");
    try {
      const r = await apiFetch<any>("/auth/2fa/request", {
        method: "POST",
        body: JSON.stringify({ purpose: "pin_reset" }),
      });
      if (r.dev_code) setPinDevCode(r.dev_code);
      setPinMsg("Code requested. Check terminal or email.");
    } catch (e: any) {
      setPinMsg(e.message || "Failed to request code");
    }
  }

  async function submitPinChange() {
    setPinMsg("");
    if (pinNew.length < 6) return setPinMsg("APIN must be at least 6 digits");
    if (pinNew !== pinNew2) return setPinMsg("APIN entries do not match");

    try {
      const new_vault_pin_salt = randomHex(16);
      const new_apin_verifier = await deriveApinVerifier(
        pinNew,
        new_vault_pin_salt
      );
      await apiFetch("/auth/change-apin", {
        method: "POST",
        body: JSON.stringify({
          code: pinCode,
          new_vault_pin_salt,
          new_apin_verifier,
        }),
      });
      setPinMsg("APIN changed.");
      setPinCode("");
      setPinNew("");
      setPinNew2("");
      setPinDevCode(null);
    } catch (e: any) {
      setPinMsg(e.message || "Failed to change APIN");
    }
  }

  return (
    <main className="min-h-screen bg-white text-black p-8 max-w-2xl mx-auto flex flex-col gap-6">
      <h1 className="text-2xl font-bold">Profile</h1>

      <section className="border border-gray-300 p-4 rounded flex flex-col gap-2">
        <h2 className="text-lg font-semibold">Change password</h2>
        <button
          className="bg-gray-200 p-2 rounded text-sm"
          onClick={requestPwCode}
        >
          1. Request email code
        </button>
        {pwDevCode && (
          <p className="text-xs text-gray-700">
            Dev code: <span className="font-mono">{pwDevCode}</span>
          </p>
        )}
        <input
          className="border border-gray-400 p-2 rounded"
          placeholder="6-digit code"
          value={pwCode}
          onChange={(e) => setPwCode(e.target.value)}
        />
        <input
          className="border border-gray-400 p-2 rounded"
          placeholder="New password (min 8 chars)"
          type="password"
          value={pwNew}
          onChange={(e) => setPwNew(e.target.value)}
        />
        <button
          className="bg-black text-white p-2 rounded disabled:opacity-50"
          onClick={submitPwChange}
          disabled={!pwCode || !pwNew}
        >
          2. Change password
        </button>
        {pwMsg && <p className="text-sm">{pwMsg}</p>}
      </section>

      <section className="border border-gray-300 p-4 rounded flex flex-col gap-2">
        <h2 className="text-lg font-semibold">Change APIN</h2>
        <button
          className="bg-gray-200 p-2 rounded text-sm"
          onClick={requestPinCode}
        >
          1. Request email code
        </button>
        {pinDevCode && (
          <p className="text-xs text-gray-700">
            Dev code: <span className="font-mono">{pinDevCode}</span>
          </p>
        )}
        <input
          className="border border-gray-400 p-2 rounded"
          placeholder="6-digit code"
          value={pinCode}
          onChange={(e) => setPinCode(e.target.value)}
        />
        <input
          className="border border-gray-400 p-2 rounded"
          placeholder="New APIN (6+ digits)"
          type="password"
          inputMode="numeric"
          value={pinNew}
          onChange={(e) => setPinNew(e.target.value.replace(/\D/g, ""))}
        />
        <input
          className="border border-gray-400 p-2 rounded"
          placeholder="Confirm new APIN"
          type="password"
          inputMode="numeric"
          value={pinNew2}
          onChange={(e) => setPinNew2(e.target.value.replace(/\D/g, ""))}
        />
        <button
          className="bg-black text-white p-2 rounded disabled:opacity-50"
          onClick={submitPinChange}
          disabled={!pinCode || !pinNew || !pinNew2}
        >
          2. Change APIN
        </button>
        {pinMsg && <p className="text-sm">{pinMsg}</p>}
      </section>
    </main>
  );
}

export default function ProfilePage() {
  return (
    <AuthGuard>
      <ProfileInner />
    </AuthGuard>
  );
}