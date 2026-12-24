"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import AuthGuard from "./components/AuthGuard";
import { apiFetch, setToken } from "../lib/api";

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000";

function HomeInner() {
  const router = useRouter();
  const [url, setUrl] = useState("");
  const [rawText, setRawText] = useState("");
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<any>(null);
  const [error, setError] = useState("");

  async function submit() {
    if (!url.trim() && !rawText.trim()) return;
    setLoading(true);
    setError("");
    setResult(null);
    try {
      const res = await apiFetch<any>("/events", {
        method: "POST",
        body: JSON.stringify({
          url: url.trim(),
          raw_text: rawText.trim() || null,
        }),
      });
      setResult(res);
    } catch (e: any) {
      setError(e.message || "failed");
    } finally {
      setLoading(false);
    }
  }

  function logout() {
    setToken(null);
    router.replace("/login");
  }

  return (
    <main className="min-h-screen bg-white text-black p-8 max-w-3xl mx-auto flex flex-col gap-4">
      <div className="flex items-center justify-between">
        <h1 className="text-3xl font-bold text-black">Applify</h1>
        <div className="flex gap-2">
          <a
            href="/profile"
            className="border border-gray-400 px-3 py-1 rounded text-sm"
          >
            Profile
          </a>
          <button
            className="border border-gray-400 px-3 py-1 rounded text-sm"
            onClick={logout}
          >
            Log out
          </button>
        </div>
      </div>

      <input
        type="url"
        className="border border-gray-400 p-2 rounded text-black bg-white placeholder-gray-500"
        placeholder="Paste event/internship URL"
        value={url}
        onChange={(e) => setUrl(e.target.value)}
      />

      <textarea
        rows={5}
        className="border border-gray-400 p-2 rounded text-black bg-white placeholder-gray-500"
        placeholder="Optional: paste WhatsApp / message / page text here"
        value={rawText}
        onChange={(e) => setRawText(e.target.value)}
      />

      <button
        type="button"
        className="bg-black text-white p-2 rounded disabled:opacity-50 cursor-pointer"
        onClick={submit}
        disabled={(!url.trim() && !rawText.trim()) || loading}
      >
        {loading ? "Extracting..." : "Add Event"}
      </button>

      {error && (
        <p className="text-red-600 bg-red-50 border border-red-300 p-3 rounded whitespace-pre-wrap text-sm">
          {error}
        </p>
      )}

      {result && (
        <pre className="bg-gray-100 text-black p-4 rounded overflow-auto text-xs border border-gray-300">
          {JSON.stringify(result, null, 2)}
        </pre>
      )}
    </main>
  );
}

export default function Home() {
  return (
    <AuthGuard>
      <HomeInner />
    </AuthGuard>
  );
}