"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { apiFetch, setToken } from "../../lib/api";

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function doLogin() {
    setError("");
    setLoading(true);
    try {
      const res = await apiFetch<{ token: string; user: any }>("/auth/login", {
        method: "POST",
        body: JSON.stringify({ email, password }),
      });
      setToken(res.token);
      router.push("/");
    } catch (e: any) {
      setError(e.message || "Login failed");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="min-h-screen bg-white text-black p-8 max-w-xl mx-auto flex flex-col gap-3">
      <h1 className="text-2xl font-bold">Log in to Applify</h1>

      <input
        className="border border-gray-400 p-2 rounded"
        placeholder="Email"
        type="email"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
      />
      <input
        className="border border-gray-400 p-2 rounded"
        placeholder="Password"
        type="password"
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") doLogin();
        }}
      />

      {error && (
        <p className="text-red-600 bg-red-50 border border-red-300 p-2 rounded text-sm whitespace-pre-wrap">
          {error}
        </p>
      )}

      <button
        className="bg-black text-white p-2 rounded disabled:opacity-50"
        onClick={doLogin}
        disabled={loading || !email || !password}
      >
        {loading ? "Logging in..." : "Log in"}
      </button>

      <p className="text-sm text-gray-600 mt-2">
        No account?{" "}
        <a className="underline" href="/signup">
          Create one
        </a>
      </p>
    </main>
  );
}