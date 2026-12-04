import * as maplibregl from "maplibre-gl";
import type { CustomLayerInterface, Map as MLMap, Marker } from "maplibre-gl";
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import * as SkeletonUtils from "three/examples/jsm/utils/SkeletonUtils.js";
import { getAvatar, type AvatarId } from "@/lib/avatars";
import type { ConvoyStatus } from "../UI";

export interface VehicleState3D {
  id: string;
  avatar: AvatarId;
  colour: string;
  lng: number;
  lat: number;
  headingDeg: number;
  status: ConvoyStatus;
  label?: string;
  vehicleLabel?: string;
  speedKmh?: number;
  gapText?: string;
  isMe: boolean;
  online: boolean;
  accuracyM?: number;
  onClick?: () => void;
}

const STATUS_HEX: Record<ConvoyStatus, number> = {
  Leading: 0x1a73e8,
  "In formation": 0x1e8e3e,
  Drifting: 0xe37400,
  Separated: 0xd93025,
  Arrived: 0x5f6368,
  Offline: 0x80868b,
  Waiting: 0x5f6368,
  Live: 0x1e8e3e,
};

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

type VehicleInstance = {
  state: VehicleState3D;
  fromLng: number;
  fromLat: number;
  fromHeading: number;
  toLng: number;
  toLat: number;
  toHeading: number;
  t0: number;
  duration: number;
  group: THREE.Group;
  haloMat: THREE.MeshBasicMaterial;
  bodyMats: THREE.MeshStandardMaterial[];
  pillMarker?: Marker;
  avatarLoadedKey: string;
};

function shortestAngleDelta(fromDeg: number, toDeg: number): number {
  return ((toDeg - fromDeg + 540) % 360) - 180;
}

// Compensate MapLibre's South (+Y) Mercator axis on the camera projection so scene stays right-handed (+det).
const FLIP_MERCATOR_Y = new THREE.Matrix4().makeScale(1, -1, 1);

function createHaloTexture(): THREE.CanvasTexture | null {
  if (typeof document === "undefined") return null;
  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  const c = size / 2;
  const g = ctx.createRadialGradient(c, c, size * 0.05, c, c, size * 0.48);
  g.addColorStop(0, "rgba(18, 22, 28, 0.34)");
  g.addColorStop(0.42, "rgba(255, 255, 255, 0.14)");
  g.addColorStop(0.72, "rgba(255, 255, 255, 0.45)");
  g.addColorStop(0.82, "rgba(255, 255, 255, 0.22)");
  g.addColorStop(1, "rgba(255, 255, 255, 0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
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

// Module-level shared GLTF template cache so route/2D-3D switches never re-download .glb assets
const SHARED_GLTF_LOADER = new GLTFLoader();
const SHARED_MODEL_CACHE = new Map<string, Promise<THREE.Object3D | null>>();

export class VehicleLayer3D implements CustomLayerInterface {
  id = "vehicles-3d";
  type = "custom" as const;
  renderingMode = "3d" as const;

  private map: MLMap | null = null;
  private renderer: THREE.WebGLRenderer | null = null;
  private scene = new THREE.Scene();
  private camera = new THREE.Camera();
  private vehicles = new Map<string, VehicleInstance>();
  private haloTexture: THREE.CanvasTexture | null = null;
  private quality: "high" | "low" = "high";
  private disposed = false;

  onAdd(map: MLMap, gl: WebGLRenderingContext | WebGL2RenderingContext) {
    this.map = map;
    this.renderer = new THREE.WebGLRenderer({
      canvas: map.getCanvas(),
      context: gl,
      antialias: this.quality === "high",
    });
    this.renderer.autoClear = false;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    if (!this.haloTexture) {
      this.haloTexture = createHaloTexture();
    }

    const hemi = new THREE.HemisphereLight(0xffffff, 0x6f7680, 1.35);
    hemi.position.set(0, 0, 1);
    this.scene.add(hemi);
    this.scene.add(new THREE.AmbientLight(0xffffff, 0.55));
    const dir = new THREE.DirectionalLight(0xfffdf8, 1.75);
    dir.position.set(0.45, -0.35, 1.3).normalize();
    this.scene.add(dir);
    const rim = new THREE.DirectionalLight(0xdbeafe, 0.7);
    rim.position.set(-0.6, 0.5, 0.9).normalize();
    this.scene.add(rim);

    for (const inst of this.vehicles.values()) {
      if (!this.scene.children.includes(inst.group)) {
        this.scene.add(inst.group);
      }
      if (inst.pillMarker) inst.pillMarker.addTo(map);
    }
  }

  onRemove() {
    this.disposed = true;
    for (const id of Array.from(this.vehicles.keys())) {
      this.remove(id);
    }
    this.renderer?.dispose();
    this.renderer = null;
    this.haloTexture?.dispose();
    this.haloTexture = null;
    this.map = null;
  }

  setQuality(q: "high" | "low") {
    this.quality = q;
  }

  private loadModel(avatarId: AvatarId): Promise<THREE.Object3D | null> {
    const def = getAvatar(avatarId);
    if (!def.modelUrl) return Promise.resolve(null);
    const existing = SHARED_MODEL_CACHE.get(def.modelUrl);
    if (existing) return existing;

    const p = SHARED_GLTF_LOADER.loadAsync(def.modelUrl)
      .then((gltf) => gltf.scene)
      .catch(() => {
        SHARED_MODEL_CACHE.delete(def.modelUrl!);
        return null;
      });
    SHARED_MODEL_CACHE.set(def.modelUrl, p);
    return p;
  }

  private buildPuckMesh(colour: string): {
    root: THREE.Group;
    bodyMats: THREE.MeshStandardMaterial[];
  } {
    const root = new THREE.Group();
    const disc = new THREE.Mesh(
      new THREE.CylinderGeometry(1.12, 1.16, 0.14, 24),
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.25, metalness: 0.08 }),
    );
    disc.rotation.x = Math.PI / 2;
    disc.position.z = 0.08;
    root.add(disc);

    const shape = new THREE.Shape();
    shape.moveTo(0, 0.78);
    shape.lineTo(0.56, -0.45);
    shape.lineTo(0, -0.2);
    shape.lineTo(-0.56, -0.45);
    shape.closePath();

    const bodyMat = new THREE.MeshStandardMaterial({
      name: "Body",
      color: new THREE.Color(colour),
      roughness: 0.22,
      metalness: 0.14,
    });
    const arrow = new THREE.Mesh(
      new THREE.ExtrudeGeometry(shape, {
        depth: 0.16,
        bevelEnabled: true,
        bevelThickness: 0.045,
        bevelSize: 0.04,
        bevelSegments: 2,
      }),
      bodyMat,
    );
    arrow.position.z = 0.16;
    root.add(arrow);
    return { root, bodyMats: [bodyMat] };
  }

  private attachModelToInstance(inst: VehicleInstance, avatarId: AvatarId, colour: string) {
    const key = `${avatarId}:${colour}`;
    if (inst.avatarLoadedKey === key) return;
    inst.avatarLoadedKey = key;

    // Remove previous vehicle mesh children (preserve smooth halo plane at index 0)
    while (inst.group.children.length > 1) {
      const child = inst.group.children[inst.group.children.length - 1]!;
      inst.group.remove(child);
    }
    inst.bodyMats = [];

    if (avatarId === "puck") {
      const { root, bodyMats } = this.buildPuckMesh(colour);
      root.position.z = 0.08;
      inst.bodyMats = bodyMats;
      inst.group.add(root);
      this.map?.triggerRepaint();
      return;
    }

    void this.loadModel(avatarId).then((template) => {
      if (this.disposed || !template || inst.avatarLoadedKey !== key) return;
      const clone = SkeletonUtils.clone(template);
      clone.position.z = 0.04;
      clone.traverse((obj) => {
        if ((obj as { isMesh?: boolean }).isMesh) {
          const mesh = obj as THREE.Mesh;
          const orig = mesh.material as THREE.MeshStandardMaterial;
          if (orig && orig.name === "Body") {
            const mat = orig.clone();
            mat.color.set(colour);
            mat.emissive.set(colour);
            mat.emissiveIntensity = inst.state.online ? 0.05 : 0.02;
            mat.roughness = 0.24;
            mat.metalness = 0.1;
            mat.transparent = !inst.state.online;
            mat.opacity = inst.state.online ? 1 : 0.4;
            mesh.material = mat;
            inst.bodyMats.push(mat);
          }
        }
      });
      inst.group.add(clone);
      this.map?.triggerRepaint();
    });
  }

  upsert(v: VehicleState3D) {
    const now = performance.now();
    let inst = this.vehicles.get(v.id);

    if (!inst) {
      const group = new THREE.Group();
      const haloMat = new THREE.MeshBasicMaterial({
        color: STATUS_HEX[v.status] ?? 0x1e8e3e,
        map: this.haloTexture ?? createHaloTexture(),
        transparent: true,
        opacity: v.isMe ? 0.55 : 0.72,
        depthWrite: false,
      });

      const halo = new THREE.Mesh(new THREE.PlaneGeometry(4.6, 4.6), haloMat);
      halo.position.z = 0.01;
      group.add(halo);

      let pillMarker: Marker | undefined;
      if (v.label) {
        const pill = document.createElement("button");
        pill.type = "button";
        pill.className =
          "rounded-full px-2.5 py-1 text-[11px] font-semibold text-white shadow-2 border border-white/80 whitespace-nowrap cursor-pointer hover:scale-105 transition-transform flex items-center gap-1";
        pill.style.backgroundColor = v.isMe ? "#1A73E8" : (STATUS_CSS[v.status] ?? "#1E8E3E");
        pill.textContent = formatPillLabel(v);
        pill.onclick = () => inst?.state.onClick?.();
        pillMarker = new maplibregl.Marker({
          element: pill,
          offset: [0, v.isMe ? -34 : -40],
        }).setLngLat([v.lng, v.lat]);
        if (this.map) pillMarker.addTo(this.map);
      }

      inst = {
        state: v,
        fromLng: v.lng,
        fromLat: v.lat,
        fromHeading: v.headingDeg,
        toLng: v.lng,
        toLat: v.lat,
        toHeading: v.headingDeg,
        t0: now,
        duration: 0,
        group,
        haloMat,
        bodyMats: [],
        ...(pillMarker ? { pillMarker } : {}),
        avatarLoadedKey: "",
      };
      this.vehicles.set(v.id, inst);
      this.scene.add(group);
    } else {
      const elapsed = Math.min(3000, Math.max(250, now - inst.t0));
      const curProgress = inst.duration > 0 ? Math.min(1, (now - inst.t0) / inst.duration) : 1;
      inst.fromLng = inst.fromLng + (inst.toLng - inst.fromLng) * curProgress;
      inst.fromLat = inst.fromLat + (inst.toLat - inst.fromLat) * curProgress;
      inst.fromHeading =
        inst.fromHeading + shortestAngleDelta(inst.fromHeading, inst.toHeading) * curProgress;

      inst.toLng = v.lng;
      inst.toLat = v.lat;
      inst.toHeading = v.headingDeg;
      inst.t0 = now;
      inst.duration = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? 0 : elapsed;
      inst.state = v;

      const ringColor = v.online ? (STATUS_HEX[v.status] ?? 0x1e8e3e) : 0x80868b;
      inst.haloMat.color.setHex(ringColor);
      inst.haloMat.opacity = v.online ? (v.isMe ? 0.55 : 0.72) : 0.35;
      for (const bm of inst.bodyMats) {
        bm.transparent = !v.online;
        bm.opacity = v.online ? 1 : 0.4;
      }

      if (inst.pillMarker) {
        inst.pillMarker.setLngLat([v.lng, v.lat]);
        const el = inst.pillMarker.getElement();
        el.style.backgroundColor = v.isMe
          ? "#1A73E8"
          : v.online
            ? (STATUS_CSS[v.status] ?? "#1E8E3E")
            : "#80868B";
        el.textContent = formatPillLabel(v);
      }
    }

    this.attachModelToInstance(inst, v.avatar, v.colour);
    this.map?.triggerRepaint();
  }

  remove(id: string) {
    const inst = this.vehicles.get(id);
    if (!inst) return;
    this.scene.remove(inst.group);
    inst.group.traverse((obj) => {
      const m = obj as THREE.Mesh;
      if (m.geometry) m.geometry.dispose();
      if (Array.isArray(m.material)) m.material.forEach((x) => x.dispose());
      else if (m.material) m.material.dispose();
    });
    inst.pillMarker?.remove();
    this.vehicles.delete(id);
  }

  syncAll(list: VehicleState3D[]) {
    const active = new Set(list.map((v) => v.id));
    for (const id of Array.from(this.vehicles.keys())) {
      if (!active.has(id)) this.remove(id);
    }
    for (const v of list) this.upsert(v);
  }

  render(
    gl: WebGLRenderingContext | WebGL2RenderingContext,
    options: maplibregl.CustomRenderMethodInput,
  ) {
    if (!this.renderer || !this.map) return;
    // Sync Three.js viewport to MapLibre's full WebGL drawing buffer without altering canvas CSS
    this.renderer.setSize(gl.drawingBufferWidth, gl.drawingBufferHeight, false);
    const matrix = options.defaultProjectionData?.mainMatrix ?? options.modelViewProjectionMatrix;

    const now = performance.now();
    const zoom = this.map.getZoom();
    // Zoom-compensated scale so ONLY the 3D bike/car stands out crisply floating above roads
    const pxMeters =
      (40075016 * Math.cos((this.map.getCenter().lat * Math.PI) / 180)) / (512 * Math.pow(2, zoom));
    const desiredWorldLength = Math.max(7.5, pxMeters * 54);
    let animating = false;

    for (const inst of this.vehicles.values()) {
      const t = inst.duration > 0 ? Math.min(1, (now - inst.t0) / inst.duration) : 1;
      if (t < 1) animating = true;

      const lng = inst.fromLng + (inst.toLng - inst.fromLng) * t;
      const lat = inst.fromLat + (inst.toLat - inst.fromLat) * t;
      const heading = inst.fromHeading + shortestAngleDelta(inst.fromHeading, inst.toHeading) * t;

      // Keep car just above the road plane; positive scale preserves CCW winding with FLIP_MERCATOR_Y.
      const merc = maplibregl.MercatorCoordinate.fromLngLat([lng, lat], 0.45);
      const meterScale = merc.meterInMercatorCoordinateUnits();
      const def = getAvatar(inst.state.avatar);
      const selfBoost = inst.state.isMe ? 1.2 : 1;
      const s = meterScale * (desiredWorldLength / Math.max(1.8, def.lengthMeters)) * selfBoost;

      inst.group.position.set(merc.x, -merc.y, merc.z ?? 0);
      inst.group.scale.set(s, s, s);
      // In right-handed (East=+X, North=+Y, Up=+Z), clockwise heading rotates around Z negatively.
      inst.group.rotation.set(0, 0, -(heading * Math.PI) / 180);
    }

    this.camera.projectionMatrix = new THREE.Matrix4()
      .fromArray(Array.from(matrix))
      .multiply(FLIP_MERCATOR_Y);
    this.renderer.resetState();
    gl.clear(gl.DEPTH_BUFFER_BIT);
    this.renderer.render(this.scene, this.camera);

    if (animating) {
      this.map.triggerRepaint();
    }
  }
}
