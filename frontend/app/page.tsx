"use client";

import { useEffect, useState } from "react";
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
  const [events, setEvents] = useState<any[]>([]);
  const [eventsError, setEventsError] = useState("");

  async function loadEvents() {
    try {
      const list = await apiFetch<any[]>("/events");
      setEvents(list);
    } catch (e: any) {
      setEventsError(e.message || "failed to load events");
    }
  }

  useEffect(() => {
    loadEvents();
  }, []);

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
      setUrl("");
      setRawText("");
      await loadEvents();
    } catch (e: any) {
      setError(e.message || "failed");
    } finally {
      setLoading(false);
    }
  }

  function logout() {
    setToken(null);
    setResult(null);
    setEvents([]);
    setError("");
    setUrl("");
    setRawText("");
    window.location.href = "/login";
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
        rows={4}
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

      <section className="mt-6 border-t pt-4">
        <h2 className="text-lg font-semibold mb-2">
          Your events ({events.length})
        </h2>
        {eventsError && <p className="text-red-600 text-sm">{eventsError}</p>}
        <ul className="flex flex-col gap-2">
          {events.map((ev) => (
            <li key={ev.id}>
              <a
                href={`/events/${ev.id}`}
                className="block border border-gray-300 p-3 rounded text-sm hover:bg-gray-50"
              >
                <div className="font-semibold">{ev.name}</div>
                <div className="text-xs text-gray-600">
                  {ev.type} · {ev.status}
                </div>
              </a>
            </li>
          ))}
        </ul>
      </section>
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