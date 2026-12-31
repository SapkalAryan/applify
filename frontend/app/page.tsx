"use client";

import { useEffect, useMemo, useState } from "react";
import AuthGuard from "./components/AuthGuard";
import { apiFetch } from "./lib/api";
import NotificationPermission from "./components/NotificationPermission";

type Milestone = {
  label: string;
  kind: string;
  datetime: string;
  t: number;
};

const ACTIVE_STATUSES = new Set(["todo", "applied", "in_progress"]);

function buildMilestones(ev: any): Milestone[] {
  const dates = Array.isArray(ev.dates) ? ev.dates : [];
  const out: Milestone[] = [];
  for (const d of dates) {
    if (!d?.datetime) continue;
    const t = new Date(d.datetime).getTime();
    if (Number.isNaN(t)) continue;
    out.push({
      label: (d.label || d.kind || "Event").toString(),
      kind: (d.kind || "event").toString().toLowerCase(),
      datetime: d.datetime,
      t,
    });
  }
  out.sort((a, b) => a.t - b.t);
  return out;
}

function latestMilestoneTime(ev: any): number {
  const ms = buildMilestones(ev);
  return ms.length ? ms[ms.length - 1].t : 0;
}

function isEffectivelyActive(ev: any): boolean {
  const status = (ev.status || "").toLowerCase();
  if (status === "completed" || status === "expired" || status === "archived") {
    return false;
  }
  if (!ACTIVE_STATUSES.has(status)) return false;
  const latest = latestMilestoneTime(ev);
  if (latest > 0 && latest < Date.now()) return false;
  return true;
}

function relativeTime(ts: number): string {
  const diff = ts - Date.now();
  const abs = Math.abs(diff);
  const day = 24 * 3600 * 1000;
  if (abs < 3600 * 1000) {
    const mins = Math.round(abs / 60000);
    return diff >= 0 ? `in ${mins}m` : `${mins}m ago`;
  }
  if (abs < day) {
    const hrs = Math.round(abs / 3600000);
    return diff >= 0 ? `in ${hrs}h` : `${hrs}h ago`;
  }
  const days = Math.round(abs / day);
  return diff >= 0 ? `in ${days}d` : `${days}d ago`;
}

function urgencyDot(ts: number): string {
  const diff = ts - Date.now();
  if (diff < 0) return "bg-red-500";
  if (diff < 3 * 24 * 3600 * 1000) return "bg-amber-500";
  return "bg-blue-500";
}

function pickPrimaryMilestone(ms: Milestone[]): Milestone | null {
  if (!ms.length) return null;
  const now = Date.now();
  const upcoming = ms.find((m) => m.t >= now);
  return upcoming || ms[ms.length - 1];
}

function statusLabel(status: string): string {
  const s = (status || "").toLowerCase();
  if (!s) return "todo";
  return s.replace("_", " ");
}

export default function HomePage() {
  const [events, setEvents] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const [showCompleted, setShowCompleted] = useState(false);
  const [typeFilter, setTypeFilter] = useState<string>("all");

  const [showAdd, setShowAdd] = useState(false);
  const [url, setUrl] = useState("");
  const [rawText, setRawText] = useState("");
  const [adding, setAdding] = useState(false);
  const [addError, setAddError] = useState("");

  async function loadEvents() {
    setLoading(true);
    setError("");
    try {
      const list = await apiFetch<any[]>("/events");
      setEvents(list);
    } catch (e: any) {
      setError(e.message || "failed to load events");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadEvents();
  }, []);

  async function addEvent() {
    if (!url.trim() && !rawText.trim()) return;
    setAdding(true);
    setAddError("");
    try {
      await apiFetch("/events", {
        method: "POST",
        body: JSON.stringify({
          url: url.trim(),
          raw_text: rawText.trim() || null,
        }),
      });
      setUrl("");
      setRawText("");
      setShowAdd(false);
      await loadEvents();
    } catch (e: any) {
      setAddError(e.message || "failed to add event");
    } finally {
      setAdding(false);
    }
  }

  async function deleteEvent(eventId: string, name: string) {
    if (!window.confirm(`Delete "${name}" and its chat? This cannot be undone.`)) return;
    try {
      await apiFetch(`/events/${eventId}`, { method: "DELETE" });
      await loadEvents();
    } catch (e: any) {
      setError(e.message || "failed to delete");
    }
  }

  async function toggleArchive(eventId: string, currentStatus: string) {
    const target = currentStatus === "archived" ? "todo" : "archived";
    try {
      await apiFetch(`/events/${eventId}/status`, {
        method: "PATCH",
        body: JSON.stringify({ status: target }),
      });
      await loadEvents();
    } catch (e: any) {
      setError(e.message || "failed to update status");
    }
  }

  const dynamicTypes = useMemo(() => {
    const set = new Set<string>();
    for (const ev of events) {
      const t = (ev.type || "other").toLowerCase().trim();
      if (t) set.add(t);
    }
    return ["all", ...Array.from(set).sort()];
  }, [events]);

  const filteredEvents = useMemo(() => {
    return events.filter((ev) => {
      const active = isEffectivelyActive(ev);
      if (!showCompleted && !active) return false;
      if (
        typeFilter !== "all" &&
        (ev.type || "other").toLowerCase() !== typeFilter
      ) {
        return false;
      }
      return true;
    });
  }, [events, showCompleted, typeFilter]);

  const eventCards = useMemo(() => {
    const cards = filteredEvents.map((ev) => {
      const ms = buildMilestones(ev);
      const primary = pickPrimaryMilestone(ms);
      const upcoming = ms.filter((m) => m.t >= Date.now());
      const extraCount = Math.max(0, upcoming.length - (primary ? 1 : 0));
      return { ev, ms, primary, extraCount };
    });

    cards.sort((a, b) => {
      const ta = a.primary ? a.primary.t : Number.MAX_SAFE_INTEGER;
      const tb = b.primary ? b.primary.t : Number.MAX_SAFE_INTEGER;
      return ta - tb;
    });
    return cards;
  }, [filteredEvents]);

  return (
    <AuthGuard>
      <main className="max-w-4xl mx-auto p-4 md:p-6 flex flex-col gap-4">
        <div className="flex items-center justify-between">
          <h1 className="text-2xl font-bold">Timeline</h1>
          <button
            className="bg-black text-white px-3 py-1.5 rounded text-sm"
            onClick={() => setShowAdd((s) => !s)}
          >
            {showAdd ? "Close" : "+ Quick Add"}
          </button>
        </div>

        <NotificationPermission />

        {showAdd && (
          <section className="border border-gray-300 rounded p-4 flex flex-col gap-3 bg-gray-50">
            <h2 className="font-semibold text-sm">Add Event</h2>
            <input
              type="url"
              className="border border-gray-400 p-2 rounded text-sm bg-white"
              placeholder="Paste event / internship URL"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
            />
            <textarea
              rows={4}
              className="border border-gray-400 p-2 rounded text-sm bg-white"
              placeholder="Optional: paste WhatsApp / message / page text"
              value={rawText}
              onChange={(e) => setRawText(e.target.value)}
            />
            {addError && (
              <p className="text-red-600 text-xs bg-red-50 border border-red-300 p-2 rounded whitespace-pre-wrap">
                {addError}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <button
                className="border border-gray-400 px-3 py-1 rounded text-sm"
                onClick={() => setShowAdd(false)}
                disabled={adding}
              >
                Cancel
              </button>
              <button
                className="bg-black text-white px-3 py-1 rounded text-sm disabled:opacity-50"
                onClick={addEvent}
                disabled={adding || (!url.trim() && !rawText.trim())}
              >
                {adding ? "Extracting..." : "Add Event"}
              </button>
            </div>
          </section>
        )}

        <div className="flex flex-wrap items-center gap-2 justify-between">
          <div className="flex flex-wrap gap-1.5">
            {dynamicTypes.map((t) => (
              <button
                key={t}
                onClick={() => setTypeFilter(t)}
                className={`px-2.5 py-1 rounded-full text-xs capitalize border ${
                  typeFilter === t
                    ? "bg-black text-white border-black"
                    : "bg-white text-gray-700 border-gray-300 hover:bg-gray-100"
                }`}
              >
                {t}
              </button>
            ))}
          </div>

          <label className="flex items-center gap-2 text-xs text-gray-700">
            <input
              type="checkbox"
              checked={showCompleted}
              onChange={(e) => setShowCompleted(e.target.checked)}
            />
            Show completed / expired / archived
          </label>
        </div>

        {error && (
          <p className="text-red-600 text-sm bg-red-50 border border-red-300 p-2 rounded">
            {error}
          </p>
        )}

        {loading ? (
          <p className="text-sm text-gray-500">Loading timeline...</p>
        ) : eventCards.length === 0 ? (
          <p className="text-sm text-gray-500 border border-dashed border-gray-300 p-6 rounded text-center">
            No upcoming dates for active events. Use Quick Add to add one.
          </p>
        ) : (
          <section className="flex flex-col gap-2">
            {eventCards.map(({ ev, primary, extraCount }) => {
              const dt = primary ? new Date(primary.datetime) : null;
              const rel = primary ? relativeTime(primary.t) : "";
              const added = ev.created_at
                ? new Date(ev.created_at).toLocaleDateString(undefined, {
                    month: "short",
                    day: "numeric",
                    year: "numeric",
                  })
                : null;
              const isArchived = (ev.status || "").toLowerCase() === "archived";

              return (
                <div
                  key={ev.id}
                  className={`border rounded p-3 flex items-center justify-between gap-3 ${
                    isArchived
                      ? "border-gray-200 bg-gray-50 text-gray-500"
                      : "border-gray-300 bg-white hover:bg-gray-50"
                  }`}
                >
                  <a
                    href={`/events/${ev.id}`}
                    className="flex-1 flex items-center justify-between gap-3 min-w-0"
                  >
                    <div className="flex flex-col gap-1 min-w-0">
                      <span className="font-semibold text-sm truncate">
                        {ev.name}
                      </span>
                      <span className="text-xs text-gray-600 flex items-center gap-1.5 flex-wrap">
                        <span className="px-1.5 py-0.5 rounded bg-gray-200 text-gray-800 capitalize">
                          {(ev.type || "other").toLowerCase()}
                        </span>
                        <span className="px-1.5 py-0.5 rounded bg-blue-100 text-blue-800 capitalize">
                          {statusLabel(ev.status)}
                        </span>
                        {added && (
                          <span className="text-[11px] text-gray-500">
                            Added {added}
                          </span>
                        )}
                      </span>
                      {primary && (
                        <span className="text-[11px] text-gray-600 truncate">
                          Next: <span className="font-medium">{primary.label}</span>
                          {extraCount > 0 && (
                            <span className="text-gray-400"> · +{extraCount} more</span>
                          )}
                        </span>
                      )}
                    </div>

                    {dt && primary && (
                      <div className="text-right text-xs whitespace-nowrap flex flex-col items-end gap-1">
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`inline-block w-2 h-2 rounded-full ${urgencyDot(
                              primary.t
                            )}`}
                          />
                          <span className="font-mono font-medium">
                            {dt.toLocaleDateString(undefined, {
                              month: "short",
                              day: "numeric",
                              year: "numeric",
                            })}
                          </span>
                        </div>
                        <div className="text-gray-500">{rel}</div>
                      </div>
                    )}
                  </a>

                  <div className="flex flex-col gap-1">
                    <button
                      className="text-xs border border-gray-300 text-gray-700 px-2 py-1 rounded hover:bg-gray-100"
                      onClick={() => toggleArchive(ev.id, (ev.status || "").toLowerCase())}
                    >
                      {isArchived ? "Unarchive" : "Archive"}
                    </button>
                    <button
                      className="text-xs border border-red-300 text-red-700 px-2 py-1 rounded hover:bg-red-50"
                      onClick={() => deleteEvent(ev.id, ev.name)}
                    >
                      Delete
                    </button>
                  </div>
                </div>
              );
            })}
          </section>
        )}
      </main>
    </AuthGuard>
  );
}