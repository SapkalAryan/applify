"use client";

import { usePathname, useRouter } from "next/navigation";
import { setToken } from "../../lib/api";

export default function AppNav() {
  const pathname = usePathname();
  const router = useRouter();

  const links = [
    { href: "/", label: "Home" },
    { href: "/events", label: "Events" },
    { href: "/profile", label: "Profile" },
  ];

  function logout() {
    setToken(null);
    window.location.href = "/login";
  }

  return (
    <nav className="border-b border-gray-200 bg-white px-4 py-2 flex items-center justify-between max-w-6xl mx-auto">
      <div className="flex items-center gap-4">
        <span className="font-bold text-lg">Applify</span>
        <div className="flex gap-1">
          {links.map((l) => {
            const active =
              l.href === "/"
                ? pathname === "/"
                : pathname.startsWith(l.href);
            return (
              <a
                key={l.href}
                href={l.href}
                className={`px-3 py-1 rounded text-sm ${
                  active
                    ? "bg-black text-white"
                    : "text-gray-700 hover:bg-gray-100"
                }`}
              >
                {l.label}
              </a>
            );
          })}
        </div>
      </div>
      <button
        onClick={logout}
        className="border border-gray-400 px-3 py-1 rounded text-sm"
      >
        Log out
      </button>
    </nav>
  );
}