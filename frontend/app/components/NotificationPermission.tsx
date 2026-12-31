"use client";

import { useEffect, useState } from "react";
import { ensurePushSubscription } from "../lib/push";

export default function NotificationPermission() {
  const [status, setStatus] = useState<"idle" | "granted" | "denied" | "unsupported">("idle");

  useEffect(() => {
    if (typeof window === "undefined") return;
    if (!("Notification" in window) || !("serviceWorker" in navigator)) {
      setStatus("unsupported");
      return;
    }
    if (Notification.permission === "granted") setStatus("granted");
    else if (Notification.permission === "denied") setStatus("denied");
  }, []);

  async function enable() {
    const ok = await ensurePushSubscription();
    if (ok) setStatus("granted");
    else if (Notification.permission === "denied") setStatus("denied");
  }

  if (status === "unsupported") return null;
  if (status === "granted") {
    return (
      <p className="text-xs text-emerald-700">
        Notifications enabled for deadline reminders.
      </p>
    );
  }
  if (status === "denied") {
    return (
      <p className="text-xs text-gray-500">
        Notifications are blocked in browser settings. Enable them to receive
        reminders.
      </p>
    );
  }
  return (
    <div className="border border-blue-300 bg-blue-50 p-3 rounded flex items-center justify-between gap-2">
      <span className="text-xs text-blue-900">
        Enable notifications for deadline and follow-up reminders.
      </span>
      <button
        className="bg-black text-white px-3 py-1 rounded text-xs"
        onClick={enable}
      >
        Enable
      </button>
    </div>
  );
}