"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { apiFetch, getToken, setToken } from "../../lib/api";
import AppNav from "./AppNav";

export default function AuthGuard({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const [user, setUser] = useState<{ id: string } | null>(null);

  useEffect(() => {
    const token = getToken();
    if (!token) {
      router.replace("/login");
      return;
    }
    apiFetch<{ id: string; name: string; email: string }>("/auth/me")
      .then((u) => setUser(u))
      .catch(() => {
        setToken(null);
        router.replace("/login");
      });
  }, [router]);

  if (!user) {
    return (
      <div className="min-h-screen bg-white flex items-center justify-center text-sm text-gray-500">
        Checking session...
      </div>
    );
  }
  return (
    <div key={user.id} className="min-h-screen bg-white text-black">
      <AppNav />
      {children}
    </div>
  );
}