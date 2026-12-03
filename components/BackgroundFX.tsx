"use client";

import { usePathname } from "next/navigation";
import dynamic from "next/dynamic";

const Starfield = dynamic(() => import("./visual/Starfield"), { ssr: false });

export default function BackgroundFX() {
  const pathname = usePathname() || "";

  // Dedicated focused workspaces render their own domain-specific visual environments
  const hideUniverse =
    pathname.startsWith("/link") ||
    pathname.startsWith("/miniapp") ||
    pathname.startsWith("/admin");

  if (hideUniverse) {
    return null;
  }

  return (
    <div
      className="fixed inset-0 pointer-events-none z-0 overflow-hidden bg-[#05040A]"
      aria-hidden="true"
    >
      {/* 1. Clean 4-Layer 3D Starfield + Gentle Winter Snowfall */}
      <Starfield />

      {/* 2. Subtle Winter Aurora Ambient Lighting (Frost Cyan + Deep Violet) */}
      <div
        className="absolute inset-0"
        style={{
          background:
            "radial-gradient(ellipse 80% 48% at 22% -5%, rgba(139, 92, 246, 0.16) 0%, transparent 60%), radial-gradient(ellipse 70% 42% at 82% 8%, rgba(56, 189, 248, 0.1) 0%, transparent 56%), radial-gradient(circle at 50% 95%, rgba(168, 85, 247, 0.08) 0%, transparent 50%)",
        }}
      />
    </div>
  );
}
