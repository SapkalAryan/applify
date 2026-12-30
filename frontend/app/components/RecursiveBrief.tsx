"use client";

import { useState } from "react";
import { apiFetch } from "../lib/api";
import UnmaskDialog from "./UnmaskDialog";

type Props = {
  data: any;
  sources?: Record<string, string>;
  pathPrefix?: string;
  onEdit?: (path: string, value: any) => Promise<void>;
};

export default function RecursiveBrief({
  data,
  sources = {},
  pathPrefix = "",
  onEdit,
}: Props) {
  const [unmaskEntry, setUnmaskEntry] = useState<any | null>(null);

  if (data === null || data === undefined) {
    return (
      <div className="text-sm text-gray-500 italic py-1">
        Not captured yet
        {pathPrefix && (
          <span className="ml-2 text-xs text-gray-400">({pathPrefix})</span>
        )}
      </div>
    );
  }

  if (
    typeof data === "string" ||
    typeof data === "number" ||
    typeof data === "boolean"
  ) {
    return (
      <Leaf
        value={data}
        path={pathPrefix}
        source={sources[pathPrefix]}
        onEdit={onEdit}
      />
    );
  }

  if (Array.isArray(data)) {
    if (data.length === 0) {
      return (
        <div className="text-sm text-gray-500 italic py-1">
          Empty list
          {pathPrefix && (
            <span className="ml-2 text-xs text-gray-400">({pathPrefix})</span>
          )}
        </div>
      );
    }
    return (
      <ul className="list-disc pl-5 flex flex-col gap-1">
        {data.map((item, idx) => {
          const p = pathPrefix ? `${pathPrefix}.${idx}` : `${idx}`;
          return (
            <li key={idx} className="text-sm">
              <RecursiveBrief
                data={item}
                sources={sources}
                pathPrefix={p}
                onEdit={onEdit}
              />
            </li>
          );
        })}
      </ul>
    );
  }

  if (typeof data === "object") {
    if ("__vault_ref__" in data) {
      return (
        <>
          <div className="text-sm flex items-center gap-2">
            <span className="font-mono bg-gray-200 px-2 py-0.5 rounded">
              {data.masked || "******"}
            </span>
            <span className="text-xs text-amber-700 bg-amber-100 px-1.5 py-0.5 rounded">
              Vault
            </span>
            <button
              className="text-xs border border-gray-400 px-2 py-0.5 rounded hover:bg-gray-100"
              onClick={async () => {
                try {
                  const entry = await apiFetch<any>(
                    `/vault/${data.__vault_ref__}`
                  );
                  setUnmaskEntry(entry);
                } catch (e: any) {
                  alert(e.message || "failed to load vault entry");
                }
              }}
            >
              Unmask
            </button>
          </div>
          {unmaskEntry && (
            <UnmaskDialog
              open={true}
              onClose={() => setUnmaskEntry(null)}
              entry={unmaskEntry}
            />
          )}
        </>
      );
    }

    if ("masked" in data && !("__vault_ref__" in data)) {
      return (
        <div className="text-sm flex items-center gap-2">
          <span className="font-mono bg-gray-200 px-2 py-0.5 rounded">
            {data.masked || "******"}
          </span>
          <span className="text-xs text-amber-700 bg-amber-100 px-1.5 py-0.5 rounded">
            Masked
          </span>
        </div>
      );
    }

    return (
      <div className="flex flex-col gap-2">
        {Object.entries(data).map(([key, value]) => {
          const p = pathPrefix ? `${pathPrefix}.${key}` : key;
          return (
            <CollapsibleSection key={key} title={key} defaultOpen>
              <RecursiveBrief
                data={value}
                sources={sources}
                pathPrefix={p}
                onEdit={onEdit}
              />
            </CollapsibleSection>
          );
        })}
      </div>
    );
  }

  return null;
}

function CollapsibleSection({
  title,
  children,
  defaultOpen = true,
}: {
  title: string;
  children: React.ReactNode;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="border border-gray-200 rounded p-2 bg-white">
      <button
        type="button"
        className="flex items-center gap-1 text-xs font-semibold text-gray-700 w-full text-left"
        onClick={() => setOpen((o) => !o)}
      >
        <span>{open ? "▾" : "▸"}</span>
        <span className="capitalize">{title.replace(/_/g, " ")}</span>
      </button>
      {open && <div className="mt-2 pl-2">{children}</div>}
    </div>
  );
}

function Leaf({
  value,
  path,
  source,
  onEdit,
}: {
  value: any;
  path: string;
  source?: string;
  onEdit?: (path: string, value: any) => Promise<void>;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(String(value));
  const [busy, setBusy] = useState(false);

  const badge = source ? badgeLabel(source) : null;
  const isUrl = typeof value === "string" && /^https?:\/\//i.test(value);

  async function save() {
    if (!onEdit || !path) return;
    setBusy(true);
    try {
      await onEdit(path, draft);
      setEditing(false);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex items-center gap-2 text-sm py-0.5 group">
      {editing ? (
        <>
          <input
            className="border border-gray-400 p-1 rounded text-sm flex-1"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            disabled={busy}
          />
          <button
            className="bg-black text-white px-2 py-0.5 rounded text-xs disabled:opacity-50"
            onClick={save}
            disabled={busy}
          >
            Save
          </button>
          <button
            className="border px-2 py-0.5 rounded text-xs"
            onClick={() => {
              setEditing(false);
              setDraft(String(value));
            }}
            disabled={busy}
          >
            Cancel
          </button>
        </>
      ) : (
        <>
          {isUrl ? (
            <a
              href={String(value)}
              target="_blank"
              rel="noreferrer"
              className="break-all underline text-blue-700"
            >
              {String(value)}
            </a>
          ) : (
            <span className="break-words">{String(value)}</span>
          )}
          {badge}
          {onEdit && path && (
            <button
              className="ml-auto text-xs text-gray-500 opacity-0 group-hover:opacity-100 border px-1.5 py-0.5 rounded"
              onClick={() => {
                setDraft(String(value));
                setEditing(true);
              }}
            >
              Edit
            </button>
          )}
        </>
      )}
    </div>
  );
}

function badgeLabel(source: string) {
  const map: Record<string, { label: string; cls: string }> = {
    ai_extracted: { label: "AI", cls: "bg-blue-100 text-blue-800" },
    user_answer: { label: "You", cls: "bg-emerald-100 text-emerald-800" },
    manual_edit: { label: "Edited", cls: "bg-purple-100 text-purple-800" },
    vault_ref: { label: "Vault", cls: "bg-amber-100 text-amber-800" },
    masked_manual: { label: "Masked", cls: "bg-amber-100 text-amber-800" },
    vision_extracted: { label: "Vision", cls: "bg-blue-100 text-blue-800" },
    pending_vault_confirm: {
      label: "Pending Vault",
      cls: "bg-amber-100 text-amber-800",
    },
    pending_vault_confirm_vision: {
      label: "Pending Vault",
      cls: "bg-amber-100 text-amber-800",
    },
  };
  const entry = map[source] || {
    label: source,
    cls: "bg-gray-100 text-gray-700",
  };
  return (
    <span className={`text-[10px] px-1.5 py-0.5 rounded ${entry.cls}`}>
      {entry.label}
    </span>
  );
}