"use client";

import { useEffect, useState } from "react";
import AuthGuard from "../components/AuthGuard";
import LockedSection from "../components/LockedSection";
import { apiFetch, setToken } from "../lib/api";
import {
  decryptDekWithKek,
  deriveApinVerifier,
  deriveKek,
  encryptDekWithKek,
  randomHex,
} from "../lib/crypto";

function ProfileInner() {
  const [me, setMe] = useState<any>(null);
  const [prefs, setPrefs] = useState<{ default_emails: string[]; quiet_hours: any }>({
    default_emails: [],
    quiet_hours: { start: "22:00", end: "08:00" },
  });
  const [newEmail, setNewEmail] = useState("");
  const [prefsMsg, setPrefsMsg] = useState("");

  // Change password
  const [pwCode, setPwCode] = useState("");
  const [pwNew, setPwNew] = useState("");
  const [pwMsg, setPwMsg] = useState("");
  const [pwDevCode, setPwDevCode] = useState<string | null>(null);

  // Change APIN
  const [pinOld, setPinOld] = useState("");
  const [pinCode, setPinCode] = useState("");
  const [pinNew, setPinNew] = useState("");
  const [pinNew2, setPinNew2] = useState("");
  const [pinMsg, setPinMsg] = useState("");
  const [pinDevCode, setPinDevCode] = useState<string | null>(null);

  async function loadMe() {
    try {
      const u = await apiFetch<any>("/auth/me");
      setMe(u);
      const stored = localStorage.getItem("applify_prefs");
      if (stored) {
        try {
          const p = JSON.parse(stored);
          setPrefs({
            default_emails: p.default_emails || [],
            quiet_hours: p.quiet_hours || { start: "22:00", end: "08:00" },
          });
        } catch {}
      }
    } catch (e: any) {
      setPrefsMsg(e.message || "failed");
    }
  }

  useEffect(() => {
    loadMe();
  }, []);

  async function savePrefs(next: typeof prefs) {
    setPrefs(next);
    localStorage.setItem("applify_prefs", JSON.stringify(next));
    try {
      await apiFetch("/auth/preferences", {
        method: "PATCH",
        body: JSON.stringify(next),
      });
      setPrefsMsg("Saved preferences.");
    } catch (e: any) {
      setPrefsMsg(e.message || "failed to save preferences");
    }
  }

  function addEmail() {
    const e = newEmail.trim().toLowerCase();
    if (!e || prefs.default_emails.includes(e)) return;
    const next = { ...prefs, default_emails: [...prefs.default_emails, e] };
    setNewEmail("");
    savePrefs(next);
  }

  function removeEmail(e: string) {
    const next = {
      ...prefs,
      default_emails: prefs.default_emails.filter((x) => x !== e),
    };
    savePrefs(next);
  }

  function setQuiet(field: "start" | "end", value: string) {
    const next = {
      ...prefs,
      quiet_hours: { ...prefs.quiet_hours, [field]: value },
    };
    savePrefs(next);
  }

  async function exportData() {
    try {
      const data = await apiFetch<any>("/auth/export");
      const blob = new Blob([JSON.stringify(data, null, 2)], {
        type: "application/json",
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "applify-export.json";
      a.click();
      URL.revokeObjectURL(url);
    } catch (e: any) {
      alert(e.message || "export failed");
    }
  }

  async function deleteAccount() {
    if (
      !window.confirm(
        "Delete your account and all events, chats, and credentials? This cannot be undone."
      )
    )
      return;
    try {
      await apiFetch("/auth/account", { method: "DELETE" });
      setToken(null);
      window.location.href = "/signup";
    } catch (e: any) {
      alert(e.message || "delete failed");
    }
  }

  async function requestPwCode() {
    setPwMsg("");
    try {
      const r = await apiFetch<any>("/auth/2fa/request", {
        method: "POST",
        body: JSON.stringify({ purpose: "password_reset" }),
      });
      if (r.dev_code) setPwDevCode(r.dev_code);
      setPwMsg("Code requested. Check terminal or email.");
    } catch (e: any) {
      setPwMsg(e.message || "Failed to request code");
    }
  }

  async function submitPwChange() {
    setPwMsg("");
    try {
      await apiFetch("/auth/change-password", {
        method: "POST",
        body: JSON.stringify({ code: pwCode, new_password: pwNew }),
      });
      setPwMsg("Password changed.");
      setPwCode("");
      setPwNew("");
      setPwDevCode(null);
    } catch (e: any) {
      setPwMsg(e.message || "Failed to change password");
    }
  }

  async function requestPinCode() {
    setPinMsg("");
    try {
      const r = await apiFetch<any>("/auth/2fa/request", {
        method: "POST",
        body: JSON.stringify({ purpose: "pin_reset" }),
      });
      if (r.dev_code) setPinDevCode(r.dev_code);
      setPinMsg("Code requested. Check terminal or email.");
    } catch (e: any) {
      setPinMsg(e.message || "Failed to request code");
    }
  }

  async function submitPinChange() {
    setPinMsg("");
    if (pinNew.length < 6) return setPinMsg("APIN must be at least 6 digits");
    if (pinNew !== pinNew2) return setPinMsg("APIN entries do not match");
    if (pinOld.length < 6) return setPinMsg("Enter current APIN");

    try {
      const info = await apiFetch<{
        vault_pin_salt: string | null;
        apin_verifier: string | null;
      }>("/auth/vault-info");
      if (!info.vault_pin_salt || !info.apin_verifier) {
        throw new Error("Vault not initialized");
      }
      const oldVerifier = await deriveApinVerifier(pinOld, info.vault_pin_salt);
      if (oldVerifier !== info.apin_verifier) {
        throw new Error("Incorrect current APIN");
      }

      const oldKek = await deriveKek(pinOld, info.vault_pin_salt);
      const newSalt = randomHex(16);
      const newVerifier = await deriveApinVerifier(pinNew, newSalt);
      const newKek = await deriveKek(pinNew, newSalt);

      const events = await apiFetch<any[]>("/events");
      for (const ev of events) {
        const entries = await apiFetch<any[]>(`/events/${ev.id}/vault`);
        for (const entry of entries) {
          try {
            const dekHex = await decryptDekWithKek(
              entry.encrypted_dek,
              entry.dek_iv || entry.iv,
              entry.dek_auth_tag || entry.auth_tag,
              oldKek
            );
            const rewrapped = await encryptDekWithKek(dekHex, newKek);
            await apiFetch(`/vault/${entry.id}`, {
              method: "PATCH",
              body: JSON.stringify({
                encrypted_dek: rewrapped.encryptedDek,
                dek_iv: rewrapped.iv,
                dek_auth_tag: rewrapped.authTag,
              }),
            });
          } catch {
            // Skip legacy entries that were not encrypted with APIN
          }
        }
      }

      const creds = await apiFetch<any[]>("/credentials");
      for (const c of creds) {
        if (!c.encrypted_dek) continue;
        try {
          const dekHex = await decryptDekWithKek(
            c.encrypted_dek,
            c.dek_iv || c.iv,
            c.dek_auth_tag || c.auth_tag,
            oldKek
          );
          const rewrapped = await encryptDekWithKek(dekHex, newKek);
          await apiFetch(`/credentials/${c.id}`, {
            method: "PATCH",
            body: JSON.stringify({
              encrypted_dek: rewrapped.encryptedDek,
              dek_iv: rewrapped.iv,
              dek_auth_tag: rewrapped.authTag,
            }),
          });
        } catch {
          // Skip legacy credentials
        }
      }

      await apiFetch("/auth/change-apin", {
        method: "POST",
        body: JSON.stringify({
          code: pinCode,
          new_vault_pin_salt: newSalt,
          new_apin_verifier: newVerifier,
        }),
      });

      setPinMsg("APIN changed and vault re-encrypted.");
      setPinCode("");
      setPinNew("");
      setPinNew2("");
      setPinOld("");
      setPinDevCode(null);
    } catch (e: any) {
      setPinMsg(e.message || "Failed to change APIN");
    }
  }

  if (!me) return <main className="p-8">Loading profile...</main>;

  return (
    <main className="max-w-2xl mx-auto p-4 md:p-6 flex flex-col gap-6">
      <h1 className="text-2xl font-bold">Profile</h1>

      <section className="border border-gray-300 p-4 rounded flex flex-col gap-1">
        <h2 className="text-sm font-semibold">Account</h2>
        <p className="text-sm">{me.name}</p>
        <p className="text-sm text-gray-600">{me.email}</p>
      </section>

      <section className="border border-gray-300 p-4 rounded flex flex-col gap-2">
        <h2 className="text-lg font-semibold">Default emails</h2>
        <p className="text-xs text-gray-500">
          Used by Applify as selectable options when asking for your email.
        </p>
        <div className="flex gap-2">
          <input
            className="border border-gray-400 p-2 rounded text-sm flex-1"
            placeholder="name@example.com"
            value={newEmail}
            onChange={(e) => setNewEmail(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") addEmail();
            }}
          />
          <button
            className="bg-black text-white px-3 rounded text-sm"
            onClick={addEmail}
          >
            Add
          </button>
        </div>
        <ul className="flex flex-col gap-1 mt-1">
          {prefs.default_emails.map((e) => (
            <li
              key={e}
              className="flex items-center justify-between border border-gray-200 rounded px-2 py-1 text-sm"
            >
              <span>{e}</span>
              <button
                className="text-xs text-red-600"
                onClick={() => removeEmail(e)}
              >
                Remove
              </button>
            </li>
          ))}
        </ul>
        {prefsMsg && <p className="text-xs text-gray-600">{prefsMsg}</p>}
      </section>

      <section className="border border-gray-300 p-4 rounded flex flex-col gap-2">
        <h2 className="text-lg font-semibold">Quiet hours</h2>
        <div className="flex gap-2 items-center text-sm">
          <span>From</span>
          <input
            type="time"
            className="border border-gray-400 p-1 rounded"
            value={prefs.quiet_hours?.start || "22:00"}
            onChange={(e) => setQuiet("start", e.target.value)}
          />
          <span>to</span>
          <input
            type="time"
            className="border border-gray-400 p-1 rounded"
            value={prefs.quiet_hours?.end || "08:00"}
            onChange={(e) => setQuiet("end", e.target.value)}
          />
        </div>
      </section>

      <LockedSection />

      <section className="border border-gray-300 p-4 rounded flex flex-col gap-2">
        <h2 className="text-lg font-semibold">Data</h2>
        <button
          className="border border-gray-400 px-3 py-1 rounded text-sm w-fit"
          onClick={exportData}
        >
          Export my data (JSON)
        </button>
        <button
          className="border border-red-300 text-red-700 px-3 py-1 rounded text-sm w-fit"
          onClick={deleteAccount}
        >
          Delete account
        </button>
      </section>

      <details className="border border-gray-300 p-4 rounded">
        <summary className="cursor-pointer text-lg font-semibold">
          Security settings (password / APIN)
        </summary>
        <div className="mt-4 flex flex-col gap-4">
          <section className="border border-gray-200 p-4 rounded flex flex-col gap-2">
            <h2 className="text-base font-semibold">Change password</h2>
            <button
              className="bg-gray-200 p-2 rounded text-sm"
              onClick={requestPwCode}
            >
              1. Request email code
            </button>
            <input
              autoComplete="off"
              name="pw-code"
              className="border border-gray-400 p-2 rounded"
              placeholder="6-digit code"
              value={pwCode}
              onChange={(e) => setPwCode(e.target.value)}
            />
            <input
              autoComplete="new-password"
              name="pw-new"
              className="border border-gray-400 p-2 rounded"
              placeholder="New password (min 8 chars)"
              type="password"
              value={pwNew}
              onChange={(e) => setPwNew(e.target.value)}
            />
            <button
              className="bg-black text-white p-2 rounded disabled:opacity-50"
              onClick={submitPwChange}
              disabled={!pwCode || !pwNew}
            >
              2. Change password
            </button>
            {pwMsg && <p className="text-sm">{pwMsg}</p>}
          </section>

          <section className="border border-gray-200 p-4 rounded flex flex-col gap-2">
            <h2 className="text-base font-semibold">Change APIN</h2>
            <button
              className="bg-gray-200 p-2 rounded text-sm"
              onClick={requestPinCode}
            >
              1. Request email code
            </button>
            <input
              autoComplete="off"
              name="pin-code"
              className="border border-gray-400 p-2 rounded"
              placeholder="6-digit code"
              value={pinCode}
              onChange={(e) => setPinCode(e.target.value)}
            />
            <input
              autoComplete="off"
              name="pin-old"
              className="border border-gray-400 p-2 rounded"
              placeholder="Current APIN"
              type="password"
              inputMode="numeric"
              value={pinOld}
              onChange={(e) => setPinOld(e.target.value.replace(/\D/g, ""))}
            />
            <input
              autoComplete="off"
              name="pin-new"
              className="border border-gray-400 p-2 rounded"
              placeholder="New APIN (6+ digits)"
              type="password"
              inputMode="numeric"
              value={pinNew}
              onChange={(e) => setPinNew(e.target.value.replace(/\D/g, ""))}
            />
            <input
              autoComplete="off"
              name="pin-new2"
              className="border border-gray-400 p-2 rounded"
              placeholder="Confirm new APIN"
              type="password"
              inputMode="numeric"
              value={pinNew2}
              onChange={(e) => setPinNew2(e.target.value.replace(/\D/g, ""))}
            />
            <button
              className="bg-black text-white p-2 rounded disabled:opacity-50"
              onClick={submitPinChange}
              disabled={!pinCode || !pinNew || !pinNew2 || !pinOld}
            >
              2. Change APIN
            </button>
            {pinMsg && <p className="text-sm">{pinMsg}</p>}
          </section>
        </div>
      </details>
    </main>
  );
}

export default function ProfilePage() {
  return (
    <AuthGuard>
      <ProfileInner />
    </AuthGuard>
  );
}