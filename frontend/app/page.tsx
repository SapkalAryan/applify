"use client";

import { useEffect, useMemo, useState } from "react";
import AuthGuard from "./components/AuthGuard";
import { apiFetch } from "./lib/api";

type TimelineItem = {
  eventId: string;
  eventName: string;
  eventType: string;
  eventStatus: string;
  label: string;
  kind: string;
  datetime: string;
};

const ACTIVE_STATUSES = new Set(["todo", "applied", "in_progress"]);

function eventLatestTime(ev: any): number {
  const dates = Array.isArray(ev.dates) ? ev.dates : [];
  let latest = 0;
  for (const d of dates) {
    if (!d?.datetime) continue;
    const t = new Date(d.datetime).getTime();
    if (!Number.isNaN(t) && t > latest) latest = t;
  }
  return latest;
}

function eventIsEffectivelyActive(ev: any): boolean {
  const status = (ev.status || "").toLowerCase();
  if (status === "completed" || status === "expired") return false;
  if (!ACTIVE_STATUSES.has(status)) return false;
  const latest = eventLatestTime(ev);
  if (latest > 0 && latest < Date.now()) return false;
  return true;
}

function relativeTime(iso: string): string {
  const t = new Date(iso).getTime();
  const now = Date.now();
  const diff = t - now;
  const abs = Math.abs(diff);
  const day = 24 * 3600 * 1000;
  if (abs < 3600 * 1000) {
    const mins = Math.round(abs / 60000);
    return diff >= 0 ? `in ${mins} min` : `${mins} min ago`;
  }
  if (abs < day) {
    const hrs = Math.round(abs / 3600000);
    return diff >= 0 ? `in ${hrs} h` : `${hrs} h ago`;
  }
  const days = Math.round(abs / day);
  return diff >= 0 ? `in ${days} d` : `${days} d ago`;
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

  const filteredEvents = useMemo(() => {
    return events.filter((ev) => {
      const active = eventIsEffectivelyActive(ev);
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

  const timelineItems: TimelineItem[] = useMemo(() => {
    const items: TimelineItem[] = [];
    for (const ev of filteredEvents) {
      const dates = Array.isArray(ev.dates) ? ev.dates : [];
      for (const d of dates) {
        if (!d || !d.datetime) continue;
        items.push({
          eventId: ev.id,
          eventName: ev.name,
          eventType: ev.type || "other",
          eventStatus: ev.status,
          label: d.label || d.kind || "Event",
          kind: d.kind || "event",
          datetime: d.datetime,
        });
      }
    }
    items.sort(
      (a, b) => new Date(a.datetime).getTime() - new Date(b.datetime).getTime()
    );
    return items;
  }, [filteredEvents]);

  const typeChips = ["all", "internship", "hackathon", "job", "other"];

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
            {typeChips.map((t) => (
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
            Show completed / expired
          </label>
        </div>

        {error && (
          <p className="text-red-600 text-sm bg-red-50 border border-red-300 p-2 rounded">
            {error}
          </p>
        )}

        {loading ? (
          <p className="text-sm text-gray-500">Loading timeline...</p>
        ) : timelineItems.length === 0 ? (
          <p className="text-sm text-gray-500 border border-dashed border-gray-300 p-6 rounded text-center">
            No upcoming dates for active events. Use Quick Add to add one.
          </p>
        ) : (
          <section className="flex flex-col gap-2">
            {timelineItems.map((item, idx) => {
              const dt = new Date(item.datetime);
              const isPast = dt.getTime() < Date.now();
              const isSoon =
                !isPast && dt.getTime() - Date.now() < 3 * 24 * 3600 * 1000;
              const rel = relativeTime(item.datetime);

              return (
                <div
                  key={`${item.eventId}-${idx}`}
                  className={`border rounded p-3 flex items-center justify-between gap-3 ${
                    isPast
                      ? "border-gray-200 bg-gray-50 text-gray-500"
                      : isSoon
                      ? "border-amber-400 bg-amber-50"
                      : "border-gray-300"
                  }`}
                >
                  <a
                    href={`/events/${item.eventId}`}
                    className="flex-1 flex items-center justify-between gap-3 hover:opacity-80"
                  >
                    <div className="flex flex-col gap-1">
                      <span className="font-semibold text-sm">
                        {item.eventName}
                      </span>
                      <span className="text-xs text-gray-600 flex items-center gap-1.5 flex-wrap">
                        <span className="px-1.5 py-0.5 rounded bg-gray-200 text-gray-800 capitalize">
                          {item.eventType}
                        </span>
                        <span className="px-1.5 py-0.5 rounded bg-blue-100 text-blue-800 capitalize">
                          {item.eventStatus.replace("_", " ")}
                        </span>
                        <span className="px-1.5 py-0.5 rounded bg-purple-100 text-purple-800 capitalize">
                          {item.kind}
                        </span>
                      </span>
                    </div>
                    <div className="text-right text-xs whitespace-nowrap">
                      <div className="font-mono font-medium">
                        {dt.toLocaleDateString(undefined, {
                          month: "short",
                          day: "numeric",
                          year: "numeric",
                        })}
                      </div>
                      <div className="text-gray-500">
                        {dt.toLocaleTimeString(undefined, {
                          hour: "2-digit",
                          minute: "2-digit",
                        })}{" "}
                        · {rel}
                      </div>
                    </div>
                  </a>
                  <button
                    className="text-xs border border-red-300 text-red-700 px-2 py-1 rounded hover:bg-red-50"
                    onClick={() => deleteEvent(item.eventId, item.eventName)}
                  >
                    Delete
                  </button>
                </div>
              );
            })}
          </section>
        )}
      </main>
    </AuthGuard>
  );
}