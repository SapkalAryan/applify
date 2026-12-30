"use client";

import { memo, useEffect, useRef, useState } from "react";
import { useParams } from "next/navigation";
import AuthGuard from "../../components/AuthGuard";
import PendingVaultConfirm, {
  PendingVaultItem,
} from "../../components/PendingVaultConfirm";
import RecursiveBrief from "../../components/RecursiveBrief";
import { apiFetch, apiUpload } from "../../lib/api";

const AttachmentThumb = memo(function AttachmentThumb({ id }: { id: string }) {
  const [src, setSrc] = useState<string | null>(null);
  const objectUrlRef = useRef<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    (async () => {
      try {
        const token = localStorage.getItem("applify_token");
        const apiBase =
          process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000";
        const res = await fetch(`${apiBase}/attachments/${id}`, {
          headers: token ? { Authorization: `Bearer ${token}` } : {},
        });
        if (!res.ok) return;
        const blob = await res.blob();
        if (objectUrlRef.current) URL.revokeObjectURL(objectUrlRef.current);
        const url = URL.createObjectURL(blob);
        objectUrlRef.current = url;
        if (!cancelled) setSrc(url);
      } catch {
        // ignore
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [id]);

  useEffect(() => {
    return () => {
      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current);
        objectUrlRef.current = null;
      }
    };
  }, []);

  if (!src) {
    return (
      <span className="text-[10px] text-gray-500 border px-2 py-1 rounded">
        attachment
      </span>
    );
  }

  return (
    <a href={src} target="_blank" rel="noreferrer">
      <img
        src={src}
        alt="attachment"
        className="h-14 w-14 object-cover rounded border border-gray-300"
      />
    </a>
  );
});

function EventDetailInner() {
  const params = useParams();
  const eventId = String(params?.eventId || "");
  const [event, setEvent] = useState<any>(null);
  const [messages, setMessages] = useState<any[]>([]);
  const [user, setUser] = useState<any>(null);
  const [credentials, setCredentials] = useState<any[]>([]);
  const [prompt, setPrompt] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [flashId, setFlashId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editValue, setEditValue] = useState("");
  const [tab, setTab] = useState<"chat" | "brief">("chat");
  const [pendingImage, setPendingImage] = useState<{
    id: string;
    url: string;
    preview: string;
  } | null>(null);
  const [uploading, setUploading] = useState(false);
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
      const creds = await apiFetch<any[]>("/credentials");
      setCredentials(creds);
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

  async function uploadImage(file: File) {
    if (!["image/png", "image/jpeg", "image/webp"].includes(file.type)) {
      setError("Only PNG, JPEG, WebP images are supported");
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setError("Image too large (max 5 MB)");
      return;
    }
    setUploading(true);
    setError("");
    try {
      const res = await apiUpload<{ id: string; url: string }>(
        `/events/${eventId}/attachments`,
        file
      );
      const reader = new FileReader();
      reader.onload = () => {
        setPendingImage({
          id: res.id,
          url: res.url,
          preview: String(reader.result),
        });
      };
      reader.readAsDataURL(file);
    } catch (e: any) {
      setError(e.message || "upload failed");
    } finally {
      setUploading(false);
    }
  }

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
              attachments: pendingImage
                ? [...(m.attachments || []), { id: pendingImage.id }]
                : m.attachments,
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
          attachment_ids: pendingImage ? [pendingImage.id] : [],
        }),
      });
      setEditingId(null);
      setEditValue("");
      setPendingImage(null);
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

  async function reopenChat() {
    if (busy) return;
    setBusy(true);
    try {
      await apiFetch(`/events/${eventId}/chat/reopen`, {
        method: "POST",
      });
      await load();
    } catch (e: any) {
      setError(e.message || "failed to reopen");
    } finally {
      setBusy(false);
    }
  }

  async function editBrief(path: string, value: any) {
    try {
      await apiFetch(`/events/${eventId}/brief`, {
        method: "PATCH",
        body: JSON.stringify({ path, value }),
      });
      await load();
    } catch (e: any) {
      setError(e.message || "failed to edit brief");
    }
  }

  function matchingCredentials(m: any) {
    const hay = `${m.content || ""} ${m.field_path || ""}`.toLowerCase();
    if (hay.includes("email") || hay.includes("e-mail")) {
      return credentials.filter((c) => c.kind === "email");
    }
    if (hay.includes("phone") || hay.includes("mobile")) {
      return credentials.filter((c) => c.kind === "phone");
    }
    if (hay.includes("password") || hay.includes("passcode")) {
      return credentials.filter((c) => c.kind === "password");
    }
    if (hay.includes("username")) {
      return credentials.filter((c) => c.kind === "username");
    }
    if (hay.includes("api key") || hay.includes("apikey")) {
      return credentials.filter((c) => c.kind === "api_key");
    }
    return [];
  }

  if (error) return <main className="p-8 text-red-600">{error}</main>;
  if (!event) return <main className="p-8">Loading...</main>;

  const userName = user?.name || "You";
  const lastMsg = messages[messages.length - 1];
  const isFinalized =
    lastMsg && lastMsg.role === "ai" && lastMsg.kind === "finalized";

  const pendingVaultItems: PendingVaultItem[] = [];
  if (
    event?.brief_json?._pending_vault &&
    typeof event.brief_json._pending_vault === "object"
  ) {
    for (const [path, raw] of Object.entries(
      event.brief_json._pending_vault as Record<string, any>
    )) {
      if (raw && typeof raw === "object" && !raw.confirmed) {
        pendingVaultItems.push({
          path,
          question: String(raw.question || "Sensitive value"),
          answer_type: String(raw.answer_type || "text"),
          kind: String(raw.kind || "other"),
          value: String(raw.value || ""),
          confirmed: false,
        });
      }
    }
  }

  const chatPanel = (
    <div className="flex flex-col gap-3">
      <section className="flex flex-col gap-3">
        {messages.map((m) => {
          const isQuestion = m.role === "ai" && m.kind === "question";
          const isPending = isQuestion && !m.answered;
          const isEditing = editingId === m.id;
          const showControls = isPending || isEditing;
          const flashing = flashId === m.id;
          const matchedCreds = isEditing ? matchingCredentials(m) : [];

          return (
            <div
              key={m.id}
              onPaste={(e) => {
                if (!isQuestion || m.answered) return;
                const items = e.clipboardData?.items || [];
                for (const item of items) {
                  if (item.type.startsWith("image/")) {
                    e.preventDefault();
                    const file = item.getAsFile();
                    if (file) uploadImage(file);
                  }
                }
              }}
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

                  {isEditing && matchedCreds.length > 0 && (
                    <div className="flex flex-wrap gap-2 border-t pt-2">
                      <span className="text-xs text-gray-500 self-center">
                        Switch to saved credential:
                      </span>
                      {matchedCreds.map((c) => (
                        <button
                          key={c.id}
                          disabled={busy}
                          className="border px-2 py-1 rounded text-xs bg-amber-50 hover:bg-amber-100"
                          onClick={() =>
                            answer(m.id, c.masked_hint, "option", c.id)
                          }
                        >
                          {c.kind}: {c.masked_hint}
                        </button>
                      ))}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-2 border-t pt-2">
                    <label className="text-xs border border-gray-400 px-2 py-1 rounded cursor-pointer bg-white hover:bg-gray-100">
                      {uploading ? "Uploading..." : "Attach image"}
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        className="hidden"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) uploadImage(file);
                          e.target.value = "";
                        }}
                      />
                    </label>
                    <span className="text-[11px] text-gray-500">
                      or paste (Ctrl+V)
                    </span>
                    {pendingImage && (
                      <div className="flex items-center gap-2">
                        <img
                          src={pendingImage.preview}
                          alt="attached"
                          className="h-12 w-12 object-cover rounded border"
                        />
                        <button
                          className="text-xs text-red-600"
                          onClick={() => setPendingImage(null)}
                        >
                          Remove
                        </button>
                      </div>
                    )}
                  </div>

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
                      onPaste={(e) => {
                        const items = e.clipboardData?.items || [];
                        for (const item of items) {
                          if (item.type.startsWith("image/")) {
                            e.preventDefault();
                            const file = item.getAsFile();
                            if (file) uploadImage(file);
                          }
                        }
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          const val = isEditing
                            ? editValue
                            : (e.target as HTMLInputElement).value;
                          if (val.trim() || pendingImage) {
                            answer(m.id, val.trim(), "text");
                          }
                        }
                      }}
                    />
                    <button
                      disabled={busy}
                      className="bg-black text-white px-3 py-1 rounded text-sm disabled:opacity-50"
                      onClick={(e) => {
                        if (isEditing) {
                          if (editValue.trim() || pendingImage) {
                            answer(m.id, editValue.trim(), "text");
                          }
                        } else {
                          const input = e.currentTarget
                            .previousSibling as HTMLInputElement;
                          const val = input?.value?.trim() || "";
                          if (val || pendingImage) {
                            answer(m.id, val, "text");
                            if (input) input.value = "";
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
                          setPendingImage(null);
                        }}
                      >
                        Cancel
                      </button>
                    )}
                  </div>
                </div>
              )}

              {m.answered && !isEditing && (
                <div className="text-sm mt-2 flex flex-col gap-2">
                  <div className="flex items-center justify-between gap-2">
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

                  {m.attachments && m.attachments.length > 0 && (
                    <div className="flex flex-wrap gap-2">
                      {m.attachments.map((att: any) => {
                        const attId =
                          typeof att === "string" ? att : att?.id;
                        if (!attId) return null;
                        return <AttachmentThumb key={attId} id={attId} />;
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
        <div ref={endRef} />
      </section>

      {isFinalized && (
        <div className="flex justify-center">
          <button
            disabled={busy}
            className="border border-gray-400 px-3 py-1 rounded text-xs text-gray-700 hover:bg-gray-100"
            onClick={reopenChat}
          >
            Reopen chat
          </button>
        </div>
      )}

      <div className="flex gap-2 mt-2 sticky bottom-0 bg-white pt-2">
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
    </div>
  );

  const briefPanel = (
    <div className="flex flex-col gap-2">
      <div className="text-xs text-gray-500">
        Recursive free-form Brief. Hover a value and click Edit to modify.
      </div>
      <PendingVaultConfirm
        eventId={eventId}
        items={pendingVaultItems}
        onDone={load}
      />
      <RecursiveBrief
        data={event.brief_json}
        sources={event.brief_sources}
        onEdit={editBrief}
      />
    </div>
  );

  return (
    <main className="min-h-screen bg-white text-black p-4 md:p-6 max-w-6xl mx-auto flex flex-col gap-4">
      <header className="flex items-center justify-between gap-2">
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

      <div className="flex md:hidden border-b">
        <button
          className={`flex-1 py-2 text-sm font-medium ${
            tab === "chat" ? "border-b-2 border-black" : "text-gray-500"
          }`}
          onClick={() => setTab("chat")}
        >
          Chat
        </button>
        <button
          className={`flex-1 py-2 text-sm font-medium ${
            tab === "brief" ? "border-b-2 border-black" : "text-gray-500"
          }`}
          onClick={() => setTab("brief")}
        >
          Event Brief
        </button>
      </div>

      <div className="hidden md:grid md:grid-cols-2 gap-6">
        <div>
          <h2 className="text-sm font-semibold mb-2">Chat</h2>
          {chatPanel}
        </div>
        <div>
          <h2 className="text-sm font-semibold mb-2">Event Brief</h2>
          {briefPanel}
        </div>
      </div>

      <div className="md:hidden">
        {tab === "chat" ? chatPanel : briefPanel}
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