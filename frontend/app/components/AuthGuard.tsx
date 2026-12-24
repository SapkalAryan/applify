"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { apiFetch, getToken, setToken } from "../../lib/api";

export default function AuthGuard({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const [checked, setChecked] = useState(false);

  useEffect(() => {
    const token = getToken();
    if (!token) {
      router.replace("/login");
      return;
    }
    apiFetch("/auth/me")
      .then(() => setChecked(true))
      .catch(() => {
        setToken(null);
        router.replace("/login");
      });
  }, [router]);

  if (!checked) {
    return (
      <div className="min-h-screen bg-white text-black flex items-center justify-center text-sm text-gray-500">
        Checking session...
      </div>
    );
  }
  return <>{children}</>;
}