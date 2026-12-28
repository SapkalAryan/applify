"use client";

import { useEffect, useRef, useState } from "react";
import { useParams } from "next/navigation";
import AuthGuard from "../../components/AuthGuard";
import { apiFetch } from "../../../lib/api";

function EventDetailInner() {
  const params = useParams();
  const eventId = String(params?.eventId || "");
  const [event, setEvent] = useState<any>(null);
  const [messages, setMessages] = useState<any[]>([]);
  const [prompt, setPrompt] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const endRef = useRef<HTMLDivElement | null>(null);

  async function load() {
    try {
      const ev = await apiFetch<any>(`/events/${eventId}`);
      setEvent(ev);
      const msgs = await apiFetch<any[]>(`/events/${eventId}/chat`);
      setMessages(msgs);
    } catch (e: any) {
      setError(e.message || "failed");
    }
  }

  useEffect(() => {
    if (eventId) load();
  }, [eventId]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length]);

  async function answer(msgId: string, value: string, type = "text") {
    if (busy) return;
    setBusy(true);
    // optimistic
    setMessages((prev) =>
      prev.map((m) =>
        m.id === msgId
          ? { ...m, answered: true, answer: { type, value } }
          : m
      )
    );
    try {
      await apiFetch(`/events/${eventId}/chat/answer`, {
        method: "POST",
        body: JSON.stringify({
          message_id: msgId,
          answer_type: type,
          value,
        }),
      });
      await load();
    } catch (e: any) {
      setError(e.message || "failed to answer");
    } finally {
      setBusy(false);
    }
  }

  async function skip(msgId: string) {
    if (busy) return;
    setBusy(true);
    setMessages((prev) =>
      prev.map((m) =>
        m.id === msgId
          ? { ...m, answered: true, answer: { type: "skipped", value: null } }
          : m
      )
    );
    try {
      await apiFetch(`/events/${eventId}/chat/skip`, {
        method: "POST",
        body: JSON.stringify({ message_id: msgId }),
      });
      await load();
    } catch (e: any) {
      setError(e.message || "failed to skip");
    } finally {
      setBusy(false);
    }
  }

  async function sendPrompt() {
    if (!prompt.trim() || busy) return;
    setBusy(true);
    try {
      await apiFetch(`/events/${eventId}/chat/prompt`, {
        method: "POST",
        body: JSON.stringify({ content: prompt.trim() }),
      });
      setPrompt("");
      await load();
    } catch (e: any) {
      setError(e.message || "failed to send prompt");
    } finally {
      setBusy(false);
    }
  }

  if (error) return <main className="p-8 text-red-600">{error}</main>;
  if (!event) return <main className="p-8">Loading...</main>;

  const pendingQuestion = messages.find(
    (m) => m.role === "ai" && m.kind === "question" && !m.answered
  );

  return (
    <main className="min-h-screen bg-white text-black p-6 max-w-3xl mx-auto flex flex-col gap-4">
      <h1 className="text-2xl font-bold">{event.name}</h1>
      <p className="text-sm text-gray-600">
        {event.type} · {event.status}
      </p>

      <section className="flex flex-col gap-3">
        {messages.map((m) => {
          const isPending =
            m.role === "ai" && m.kind === "question" && !m.answered;
          return (
            <div
              key={m.id}
              className={`border p-3 rounded ${
                m.role === "user_guide"
                  ? "bg-blue-50 border-blue-300"
                  : "bg-gray-50 border-gray-300"
              }`}
            >
              <div className="text-xs font-semibold text-gray-600 mb-1">
                {m.role === "user_guide" ? "You" : "Applify"} · {m.kind}
              </div>
              <div className="text-sm">{m.content}</div>

              {isPending && (
                <div className="mt-3 flex flex-col gap-2">
                  {m.options && m.options.length > 0 && (
                    <div className="flex flex-wrap gap-2">
                      {m.options.map((opt: any, i: number) => (
                        <button
                          key={i}
                          disabled={busy}
                          className="border px-3 py-1 rounded text-sm bg-white hover:bg-gray-100 disabled:opacity-50"
                          onClick={() => answer(m.id, opt.value, "option")}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  )}

                  <div className="flex gap-2 items-center">
                    <input
                      className="border p-2 rounded text-sm flex-1"
                      placeholder="Type answer..."
                      disabled={busy}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          const val = (e.target as HTMLInputElement).value;
                          if (val.trim()) answer(m.id, val.trim(), "text");
                        }
                      }}
                    />
                    <button
                      disabled={busy}
                      className="bg-black text-white px-3 py-1 rounded text-sm disabled:opacity-50"
                      onClick={(e) => {
                        const input = (e.currentTarget
                          .previousSibling as HTMLInputElement);
                        if (input && input.value.trim()) {
                          answer(m.id, input.value.trim(), "text");
                          input.value = "";
                        }
                      }}
                    >
                      Send
                    </button>
                    <button
                      disabled={busy}
                      className="border px-3 py-1 rounded text-sm disabled:opacity-50"
                      onClick={() => skip(m.id)}
                    >
                      Skip
                    </button>
                  </div>
                </div>
              )}

              {m.answered && (
                <div className="text-sm mt-2 text-green-700">
                  {m.answer?.type === "skipped"
                    ? "Skipped"
                    : `Answered: ${m.answer?.value ?? ""}`}
                </div>
              )}
            </div>
          );
        })}
        <div ref={endRef} />
      </section>

      <div className="flex gap-2 mt-4">
        <input
          className="border p-2 rounded flex-1 text-sm"
          placeholder="Guide Applify (e.g. deadline is IST, ignore prizes)"
          value={prompt}
          disabled={busy}
          onChange={(e) => setPrompt(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") sendPrompt();
          }}
        />
        <button
          className="bg-black text-white px-4 rounded text-sm disabled:opacity-50"
          disabled={busy}
          onClick={sendPrompt}
        >
          Send
        </button>
      </div>

      {pendingQuestion && (
        <p className="text-xs text-gray-500">
          One question at a time. Answer or skip it above.
        </p>
      )}
    </main>
  );
}

export default function EventDetailPage() {
  return (
    <AuthGuard>
      <EventDetailInner />
    </AuthGuard>
  );
}