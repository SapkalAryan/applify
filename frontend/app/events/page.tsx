"use client";

import { useEffect, useMemo, useState } from "react";
import AuthGuard from "../components/AuthGuard";
import { apiFetch } from "../lib/api";

const STATUSES = ["todo", "applied", "in_progress", "completed", "expired", "archived"];

function statusLabel(s: string) {
  return (s || "todo").replace("_", " ");
}

export default function EventsPage() {
  const [events, setEvents] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [typeFilter, setTypeFilter] = useState("all");
  const [showArchived, setShowArchived] = useState(false);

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

  async function changeStatus(eventId: string, status: string) {
    try {
      await apiFetch(`/events/${eventId}/status`, {
        method: "PATCH",
        body: JSON.stringify({ status }),
      });
      await loadEvents();
    } catch (e: any) {
      setError(e.message || "failed to update status");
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
    await changeStatus(eventId, target);
  }

  const dynamicTypes = useMemo(() => {
    const set = new Set<string>();
    for (const ev of events) {
      const t = (ev.type || "other").toLowerCase().trim();
      if (t) set.add(t);
    }
    return ["all", ...Array.from(set).sort()];
  }, [events]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return events.filter((ev) => {
      const st = (ev.status || "todo").toLowerCase();
      if (!showArchived && st === "archived") return false;
      if (statusFilter !== "all" && st !== statusFilter) return false;
      if (typeFilter !== "all" && (ev.type || "other").toLowerCase() !== typeFilter) {
        return false;
      }
      if (q) {
        const hay = `${ev.name} ${ev.type} ${ev.status} ${ev.source_url || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [events, search, statusFilter, typeFilter, showArchived]);

  return (
    <AuthGuard>
      <main className="max-w-4xl mx-auto p-4 md:p-6 flex flex-col gap-4">
        <div className="flex items-center justify-between">
          <h1 className="text-2xl font-bold">Events</h1>
          <a
            href="/"
            className="border border-gray-400 px-3 py-1 rounded text-sm"
          >
            Timeline
          </a>
        </div>

        <div className="flex flex-col md:flex-row gap-2">
          <input
            type="text"
            className="border border-gray-400 p-2 rounded text-sm flex-1"
            placeholder="Search by name, type, status, URL..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <select
            className="border border-gray-400 p-2 rounded text-sm"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
          >
            <option value="all">All statuses</option>
            {STATUSES.map((s) => (
              <option key={s} value={s}>
                {statusLabel(s)}
              </option>
            ))}
          </select>
          <select
            className="border border-gray-400 p-2 rounded text-sm"
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
          >
            {dynamicTypes.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
          <label className="flex items-center gap-1.5 text-xs text-gray-700 whitespace-nowrap">
            <input
              type="checkbox"
              checked={showArchived}
              onChange={(e) => setShowArchived(e.target.checked)}
            />
            Show archived
          </label>
        </div>

        {error && (
          <p className="text-red-600 text-sm bg-red-50 border border-red-300 p-2 rounded">
            {error}
          </p>
        )}

        {loading ? (
          <p className="text-sm text-gray-500">Loading events...</p>
        ) : filtered.length === 0 ? (
          <p className="text-sm text-gray-500 border border-dashed border-gray-300 p-6 rounded text-center">
            No events match the current filters.
          </p>
        ) : (
          <section className="flex flex-col gap-2">
            {filtered.map((ev) => {
              const isArchived = (ev.status || "").toLowerCase() === "archived";
              return (
                <div
                  key={ev.id}
                  className={`border rounded p-3 flex flex-col gap-2 ${
                    isArchived
                      ? "border-gray-200 bg-gray-50 text-gray-600"
                      : "border-gray-300 bg-white"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <a
                      href={`/events/${ev.id}`}
                      className="font-semibold text-base hover:underline truncate"
                    >
                      {ev.name}
                    </a>
                    <div className="flex items-center gap-1.5 flex-wrap justify-end">
                      <span className="px-1.5 py-0.5 rounded bg-gray-200 text-gray-800 text-xs capitalize">
                        {(ev.type || "other").toLowerCase()}
                      </span>
                      <span className="px-1.5 py-0.5 rounded bg-blue-100 text-blue-800 text-xs capitalize">
                        {statusLabel(ev.status)}
                      </span>
                    </div>
                  </div>

                  {ev.source_url && ev.source_url !== "pasted-text" && (
                    <a
                      href={ev.source_url}
                      target="_blank"
                      rel="noreferrer"
                      className="text-xs text-blue-700 underline truncate"
                    >
                      {ev.source_url}
                    </a>
                  )}

                  <div className="flex items-center justify-between flex-wrap gap-2 pt-1 border-t border-gray-100">
                    <div className="flex items-center gap-2">
                      <a
                        href={`/events/${ev.id}`}
                        className="text-xs bg-black text-white px-2.5 py-1 rounded"
                      >
                        Open Chat & Brief
                      </a>
                      <select
                        className="text-xs border border-gray-300 rounded px-1.5 py-1 bg-white"
                        value={(ev.status || "todo").toLowerCase()}
                        onChange={(e) => changeStatus(ev.id, e.target.value)}
                      >
                        {STATUSES.map((s) => (
                          <option key={s} value={s}>
                            {statusLabel(s)}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        className="text-xs border border-gray-300 px-2 py-1 rounded hover:bg-gray-100"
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
                </div>
              );
            })}
          </section>
        )}
      </main>
    </AuthGuard>
  );
}