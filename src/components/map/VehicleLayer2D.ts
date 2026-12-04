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

export class VehicleLayer2D {
  private map: MLMap;
  private markers = new Map<string, { marker: Marker; pill?: Marker }>();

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
        if (v.onClick) el.addEventListener("click", v.onClick);
        const marker = new maplibregl.Marker({ element: el })
          .setLngLat([v.lng, v.lat])
          .addTo(this.map);

        let pill: Marker | undefined;
        if (!v.isMe && v.label) {
          const pillEl = document.createElement("div");
          pillEl.className =
            "rounded-full px-2.5 py-0.5 text-[11px] font-medium text-white shadow-2 whitespace-nowrap";
          pill = new maplibregl.Marker({ element: pillEl, offset: [0, -30] })
            .setLngLat([v.lng, v.lat])
            .addTo(this.map);
        }
        entry = pill ? { marker, pill } : { marker };
        this.markers.set(v.id, entry);
      } else {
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
        pel.style.backgroundColor = ringColor;
        pel.textContent = !v.online
          ? `${v.label ?? "Driver"} · Offline`
          : v.gapText
            ? `${v.label ?? "Driver"} · ${v.gapText}`
            : (v.label ?? "");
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
