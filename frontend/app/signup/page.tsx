"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { apiFetch, setToken } from "../../lib/api";
import {
  deriveApinVerifier,
  generateRecoveryKey,
  hashRecoveryKey,
  randomHex,
} from "../../lib/crypto";

export default function SignupPage() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [apin, setApin] = useState("");
  const [apin2, setApin2] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [recoveryKey, setRecoveryKey] = useState<string | null>(null);
  const [savedKey, setSavedKey] = useState(false);

  async function doSignup() {
    setError("");
    if (apin.length < 6) return setError("APIN must be at least 6 digits");
    if (apin !== apin2) return setError("APIN entries do not match");

    setLoading(true);
    try {
      const vault_pin_salt = randomHex(16);
      const apin_verifier = await deriveApinVerifier(apin, vault_pin_salt);
      const rk = generateRecoveryKey();
      const vault_recovery_key_hash = await hashRecoveryKey(rk);

      const res = await apiFetch<{ token: string; user: any }>("/auth/signup", {
        method: "POST",
        body: JSON.stringify({
          name,
          email,
          password,
          vault_pin_salt,
          apin_verifier,
          vault_recovery_key_hash,
        }),
      });

      setToken(res.token);
      setRecoveryKey(rk);
    } catch (e: any) {
      setError(e.message || "Signup failed");
    } finally {
      setLoading(false);
    }
  }

  if (recoveryKey) {
    return (
      <main className="min-h-screen bg-white text-black p-8 max-w-xl mx-auto flex flex-col gap-4">
        <h1 className="text-2xl font-bold">Save your Recovery Key</h1>
        <p className="text-sm text-gray-700">
          This key is shown only once. Store it safely. If you forget your APIN
          and cannot complete 2FA, the Recovery Key is the only way to recover.
        </p>
        <pre className="bg-gray-100 border border-gray-300 p-4 rounded text-sm break-all">
          {recoveryKey}
        </pre>
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={savedKey}
            onChange={(e) => setSavedKey(e.target.checked)}
          />
          I have saved this Recovery Key
        </label>
        <button
          className="bg-black text-white p-2 rounded disabled:opacity-50"
          disabled={!savedKey}
          onClick={() => router.push("/")}
        >
          Continue to Applify
        </button>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-white text-black p-8 max-w-xl mx-auto flex flex-col gap-3">
      <h1 className="text-2xl font-bold">Create Applify account</h1>

      <input
        className="border border-gray-400 p-2 rounded"
        placeholder="Name"
        value={name}
        onChange={(e) => setName(e.target.value)}
      />
      <input
        className="border border-gray-400 p-2 rounded"
        placeholder="Email"
        type="email"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
      />
      <input
        className="border border-gray-400 p-2 rounded"
        placeholder="Password (min 8 chars)"
        type="password"
        value={password}
        onChange={(e) => setPassword(e.target.value)}
      />

      <div className="border-t pt-3 mt-1">
        <p className="text-sm text-gray-700 mb-2">
          Set your APIN (6+ digits). APIN protects your Vault. It is never sent
          to the server.
        </p>
        <input
          className="border border-gray-400 p-2 rounded w-full mb-2"
          placeholder="APIN"
          type="password"
          inputMode="numeric"
          value={apin}
          onChange={(e) => setApin(e.target.value.replace(/\D/g, ""))}
        />
        <input
          className="border border-gray-400 p-2 rounded w-full"
          placeholder="Confirm APIN"
          type="password"
          inputMode="numeric"
          value={apin2}
          onChange={(e) => setApin2(e.target.value.replace(/\D/g, ""))}
        />
      </div>

      {error && (
        <p className="text-red-600 bg-red-50 border border-red-300 p-2 rounded text-sm">
          {error}
        </p>
      )}

      <button
        className="bg-black text-white p-2 rounded disabled:opacity-50"
        onClick={doSignup}
        disabled={loading || !name || !email || !password || !apin}
      >
        {loading ? "Creating account..." : "Create account"}
      </button>
    </main>
  );
}