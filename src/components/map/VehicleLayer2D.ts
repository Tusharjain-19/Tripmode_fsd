import * as maplibregl from "maplibre-gl";
import type { Map as MLMap, Marker } from "maplibre-gl";
import type { AvatarId } from "@/lib/avatars";
import type { ConvoyStatus } from "../UI";
import type { VehicleState3D } from "./VehicleLayer3D";

const STATUS_CSS: Record<ConvoyStatus, string> = {
  Leading: "#1A73E8",
  "In formation": "#1E8E3E",
  Drifting: "#E37400",
  Separated: "#D93025",
  Arrived: "#5F6368",
  Offline: "#80868B",
  Waiting: "#5F6368",
  Live: "#1E8E3E",
};

function makeSpriteSvg(avatar: AvatarId, colour: string): string {
  const isBike = avatar === "scooter" || avatar === "motorbike";
  if (avatar === "puck") {
    return `<svg viewBox="0 0 36 36" width="36" height="36"><path d="M18 4L30 30L18 24L6 30Z" fill="${colour}" stroke="#fff" stroke-width="2.5"/></svg>`;
  }
  if (isBike) {
    return `<svg viewBox="0 0 36 36" width="36" height="36"><rect x="13" y="5" width="10" height="26" rx="5" fill="${colour}" stroke="#fff" stroke-width="2"/><rect x="10" y="9" width="16" height="3" rx="1.5" fill="#202124"/></svg>`;
  }
  return `<svg viewBox="0 0 36 36" width="36" height="36"><rect x="9" y="4" width="18" height="28" rx="6" fill="${colour}" stroke="#fff" stroke-width="2"/><rect x="11" y="10" width="14" height="7" rx="2" fill="#202124" opacity="0.75"/></svg>`;
}

function formatPillLabel(v: VehicleState3D): string {
  const name = v.isMe ? `${v.label || "You"} (You)` : (v.label ?? "Friend");
  const details: string[] = [];
  if (v.vehicleLabel && !v.isMe) details.push(v.vehicleLabel);
  if (!v.online) {
    details.push("Offline");
  } else {
    if (typeof v.speedKmh === "number" && v.speedKmh > 0) details.push(`${v.speedKmh} km/h`);
    if (v.gapText) details.push(v.gapText);
  }
  return details.length > 0 ? `${name} · ${details.join(" · ")}` : name;
}

export class VehicleLayer2D {
  private map: MLMap;
  private markers = new Map<string, { marker: Marker; pill?: Marker; state: VehicleState3D }>();

  constructor(map: MLMap) {
    this.map = map;
  }

  syncAll(list: VehicleState3D[]) {
    const active = new Set(list.map((v) => v.id));
    for (const [id, entry] of this.markers.entries()) {
      if (!active.has(id)) {
        entry.marker.remove();
        entry.pill?.remove();
        this.markers.delete(id);
      }
    }

    for (const v of list) {
      let entry = this.markers.get(v.id);
      const ringColor = v.online ? (STATUS_CSS[v.status] ?? "#1E8E3E") : "#80868B";

      if (!entry) {
        const el = document.createElement("div");
        el.className = "relative flex items-center justify-center cursor-pointer";
        el.style.width = v.isMe ? "46px" : "40px";
        el.style.height = v.isMe ? "46px" : "40px";
        el.innerHTML = `
          <div data-role="ring" class="absolute inset-0 rounded-full border-[3px] opacity-85"></div>
          <div data-role="sprite" class="transition-transform duration-200"></div>
        `;
        const marker = new maplibregl.Marker({ element: el })
          .setLngLat([v.lng, v.lat])
          .addTo(this.map);

        let pill: Marker | undefined;
        if (v.label) {
          const pillEl = document.createElement("button");
          pillEl.type = "button";
          pillEl.className =
            "rounded-full px-2.5 py-1 text-[11px] font-semibold text-white shadow-2 border border-white/80 whitespace-nowrap cursor-pointer hover:scale-105 transition-transform";
          pill = new maplibregl.Marker({ element: pillEl, offset: [0, v.isMe ? -30 : -34] })
            .setLngLat([v.lng, v.lat])
            .addTo(this.map);
        }
        entry = pill ? { marker, pill, state: v } : { marker, state: v };
        el.onclick = () => entry?.state.onClick?.();
        if (pill) pill.getElement().onclick = () => entry?.state.onClick?.();
        this.markers.set(v.id, entry);
      } else {
        entry.state = v;
        entry.marker.setLngLat([v.lng, v.lat]);
        entry.pill?.setLngLat([v.lng, v.lat]);
      }

      const el = entry.marker.getElement();
      el.style.opacity = v.online ? "1" : "0.45";
      const ring = el.querySelector<HTMLElement>('[data-role="ring"]');
      if (ring) {
        ring.style.borderColor = ringColor;
        ring.style.backgroundColor = `${ringColor}33`;
      }
      const sprite = el.querySelector<HTMLElement>('[data-role="sprite"]');
      if (sprite) {
        sprite.innerHTML = makeSpriteSvg(v.avatar, v.colour);
        sprite.style.transform = `rotate(${Math.round(v.headingDeg)}deg)`;
      }

      if (entry.pill) {
        const pel = entry.pill.getElement();
        pel.style.backgroundColor = v.isMe ? "#1A73E8" : ringColor;
        pel.textContent = formatPillLabel(v);
      }
    }
  }

  dispose() {
    for (const entry of this.markers.values()) {
      entry.marker.remove();
      entry.pill?.remove();
    }
    this.markers.clear();
  }
}
