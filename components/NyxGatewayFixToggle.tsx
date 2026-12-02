"use client";

import { useHaulerStore } from "@/lib/store";

const TOOLTIP =
  "In current Star Citizen 4.x, Pyro contracts often omit Nyx Gateway or show it as “location” or as a duplicate of another stop. When checked, an OCR scan fills those with Nyx Gateway (Pyro). You can still change the place in Edit. Off by default so only you turn it on.";

export function NyxGatewayFixToggle() {
  const on = useHaulerStore((s) => s.nyxGatewayFix);
  const setOn = useHaulerStore((s) => s.setNyxGatewayFix);

  return (
    <label
      className="flex items-center gap-2 cursor-pointer select-none px-2 py-1 rounded border border-elevated/80 bg-ink/40"
      title={TOOLTIP}
    >
      <input
        type="checkbox"
        checked={on}
        onChange={(e) => setOn(e.target.checked)}
        className="accent-gold w-3.5 h-3.5"
      />
      <span className="text-[11px] leading-tight text-accent/70 whitespace-nowrap">
        Nyx Gateway fix (4.x bug)
      </span>
    </label>
  );
}
