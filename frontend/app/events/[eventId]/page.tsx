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
  const [user, setUser] = useState<any>(null);
  const [prompt, setPrompt] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [flashId, setFlashId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editValue, setEditValue] = useState("");
  const endRef = useRef<HTMLDivElement | null>(null);

  async function load() {
    try {
      const ev = await apiFetch<any>(`/events/${eventId}`);
      setEvent(ev);
      const msgs = await apiFetch<any[]>(`/events/${eventId}/chat`);
      setMessages(msgs);
      if (!user) {
        const me = await apiFetch<any>("/auth/me");
        setUser(me);
      }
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

  async function answer(
    msgId: string,
    value: string,
    type = "text",
    credentialId?: string
  ) {
    if (busy) return;
    setBusy(true);
    setFlashId(msgId);
    setTimeout(() => setFlashId(null), 220);

    setMessages((prev) =>
      prev.map((m) =>
        m.id === msgId
          ? {
              ...m,
              answered: true,
              answer: { type, value, credential_id: credentialId ?? null },
            }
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
          credential_id: credentialId ?? null,
        }),
      });
      setEditingId(null);
      setEditValue("");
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

  const userName = user?.name || "You";

  return (
    <main className="min-h-screen bg-white text-black p-6 max-w-3xl mx-auto flex flex-col gap-4">
      <header className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold">{event.name}</h1>
          <p className="text-sm text-gray-600">
            {event.type} · {event.status}
          </p>
        </div>
        <a
          href="/"
          className="border border-gray-400 px-3 py-1 rounded text-sm"
        >
          Home
        </a>
      </header>

      <section className="flex flex-col gap-3">
        {messages.map((m) => {
          const isQuestion = m.role === "ai" && m.kind === "question";
          const isPending = isQuestion && !m.answered;
          const isEditing = editingId === m.id;
          const showControls = isPending || isEditing;
          const flashing = flashId === m.id;

          return (
            <div
              key={m.id}
              className={`border p-3 rounded transition-colors duration-200 ${
                m.role === "user_guide"
                  ? "bg-indigo-50 border-indigo-300"
                  : "bg-gray-50 border-gray-300"
              } ${flashing ? "ring-2 ring-emerald-500 bg-emerald-50" : ""}`}
            >
              <div className="text-xs font-semibold text-gray-600 mb-1">
                {m.role === "user_guide" ? userName : "Applify"} · {m.kind}
              </div>
              <div className="text-sm">{m.content}</div>

              {showControls && isQuestion && (
                <div className="mt-3 flex flex-col gap-2">
                  {m.options && m.options.length > 0 && (
                    <div className="flex flex-wrap gap-2">
                      {m.options.map((opt: any, i: number) => (
                        <button
                          key={i}
                          disabled={busy}
                          className="border px-3 py-1 rounded text-sm bg-white hover:bg-gray-100 disabled:opacity-50"
                          onClick={() =>
                            answer(
                              m.id,
                              opt.masked ? opt.label : opt.value,
                              "option",
                              opt.masked ? opt.value : undefined
                            )
                          }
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
                      value={isEditing ? editValue : undefined}
                      onChange={
                        isEditing
                          ? (e) => setEditValue(e.target.value)
                          : undefined
                      }
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          const val = isEditing
                            ? editValue
                            : (e.target as HTMLInputElement).value;
                          if (val.trim()) answer(m.id, val.trim(), "text");
                        }
                      }}
                    />
                    <button
                      disabled={busy}
                      className="bg-black text-white px-3 py-1 rounded text-sm disabled:opacity-50"
                      onClick={(e) => {
                        if (isEditing) {
                          if (editValue.trim())
                            answer(m.id, editValue.trim(), "text");
                        } else {
                          const input = e.currentTarget
                            .previousSibling as HTMLInputElement;
                          if (input && input.value.trim()) {
                            answer(m.id, input.value.trim(), "text");
                            input.value = "";
                          }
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
                    {isEditing && (
                      <button
                        disabled={busy}
                        className="border px-3 py-1 rounded text-sm disabled:opacity-50"
                        onClick={() => {
                          setEditingId(null);
                          setEditValue("");
                        }}
                      >
                        Cancel
                      </button>
                    )}
                  </div>
                </div>
              )}

              {m.answered && !isEditing && (
                <div className="text-sm mt-2 flex items-center justify-between gap-2">
                  <span
                    className={`${
                      m.answer?.type === "skipped"
                        ? "text-gray-500"
                        : "text-emerald-700 font-medium"
                    }`}
                  >
                    {m.answer?.type === "skipped"
                      ? "Skipped"
                      : `Answered: ${m.answer?.value ?? ""}`}
                  </span>
                  {isQuestion && (
                    <button
                      disabled={busy}
                      className="border px-2 py-0.5 rounded text-xs"
                      onClick={() => {
                        setEditingId(m.id);
                        setEditValue(
                          m.answer?.type === "text" ||
                            m.answer?.type === "option"
                            ? String(m.answer?.value ?? "")
                            : ""
                        );
                      }}
                    >
                      Edit
                    </button>
                  )}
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