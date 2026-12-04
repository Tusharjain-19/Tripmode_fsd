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
  ringMat: THREE.MeshBasicMaterial;
  discMat: THREE.MeshBasicMaterial;
  bodyMats: THREE.MeshStandardMaterial[];
  pillMarker?: Marker;
  avatarLoadedKey: string;
};

function shortestAngleDelta(fromDeg: number, toDeg: number): number {
  return ((toDeg - fromDeg + 540) % 360) - 180;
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

    const hemi = new THREE.HemisphereLight(0xffffff, 0x9aa0a6, 1.05);
    hemi.position.set(0, 0, 1);
    this.scene.add(hemi);
    this.scene.add(new THREE.AmbientLight(0xffffff, 0.7));
    const dir = new THREE.DirectionalLight(0xffffff, 1.55);
    dir.position.set(0.35, 0.45, 1.4).normalize();
    this.scene.add(dir);
    const rim = new THREE.DirectionalLight(0xe8f0fe, 0.65);
    rim.position.set(-0.5, -0.6, 0.9).normalize();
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

    // Remove previous vehicle mesh children (preserve ring & disc at index 0,1)
    while (inst.group.children.length > 2) {
      const child = inst.group.children[inst.group.children.length - 1]!;
      inst.group.remove(child);
    }
    inst.bodyMats = [];

    if (avatarId === "puck") {
      const { root, bodyMats } = this.buildPuckMesh(colour);
      root.position.z = 0.85;
      inst.bodyMats = bodyMats;
      inst.group.add(root);
      this.map?.triggerRepaint();
      return;
    }

    void this.loadModel(avatarId).then((template) => {
      if (this.disposed || !template || inst.avatarLoadedKey !== key) return;
      const clone = SkeletonUtils.clone(template);
      clone.position.z = 0.85;
      clone.traverse((obj) => {
        if ((obj as { isMesh?: boolean }).isMesh) {
          const mesh = obj as THREE.Mesh;
          const orig = mesh.material as THREE.MeshStandardMaterial;
          if (orig && orig.name === "Body") {
            const mat = orig.clone();
            mat.color.set(colour);
            mat.emissive.set(colour);
            mat.emissiveIntensity = inst.state.online ? 0.16 : 0.04;
            mat.roughness = 0.28;
            mat.metalness = 0.12;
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
      const ringMat = new THREE.MeshBasicMaterial({
        color: STATUS_HEX[v.status] ?? 0x1e8e3e,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.65,
      });
      const discMat = new THREE.MeshBasicMaterial({
        color: STATUS_HEX[v.status] ?? 0x1e8e3e,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.14,
      });

      const ring = new THREE.Mesh(new THREE.RingGeometry(2.4, 2.7, 36), ringMat);
      ring.position.z = 0.02;
      const disc = new THREE.Mesh(new THREE.CircleGeometry(2.4, 36), discMat);
      disc.position.z = 0.01;
      group.add(ring, disc);

      let pillMarker: Marker | undefined;
      if (!v.isMe && v.label) {
        const pill = document.createElement("div");
        pill.className =
          "rounded-full px-2.5 py-0.5 text-[11px] font-medium text-white shadow-2 whitespace-nowrap cursor-pointer";
        pill.style.backgroundColor = STATUS_CSS[v.status] ?? "#1E8E3E";
        pill.textContent = v.gapText ? `${v.label} · ${v.gapText}` : v.label;
        if (v.onClick) pill.addEventListener("click", v.onClick);
        pillMarker = new maplibregl.Marker({ element: pill, offset: [0, -40] }).setLngLat([
          v.lng,
          v.lat,
        ]);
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
        ringMat,
        discMat,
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
      inst.ringMat.color.setHex(ringColor);
      inst.discMat.color.setHex(ringColor);
      for (const bm of inst.bodyMats) {
        bm.transparent = !v.online;
        bm.opacity = v.online ? 1 : 0.4;
      }

      if (inst.pillMarker) {
        inst.pillMarker.setLngLat([v.lng, v.lat]);
        const el = inst.pillMarker.getElement();
        el.style.backgroundColor = v.online ? (STATUS_CSS[v.status] ?? "#1E8E3E") : "#80868B";
        el.textContent = !v.online
          ? `${v.label ?? "Driver"} · Offline`
          : v.gapText
            ? `${v.label ?? "Driver"} · ${v.gapText}`
            : (v.label ?? "");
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
    const desiredWorldLength = Math.max(8, pxMeters * 64);
    let animating = false;

    for (const inst of this.vehicles.values()) {
      const t = inst.duration > 0 ? Math.min(1, (now - inst.t0) / inst.duration) : 1;
      if (t < 1) animating = true;

      const lng = inst.fromLng + (inst.toLng - inst.fromLng) * t;
      const lat = inst.fromLat + (inst.toLat - inst.fromLat) * t;
      const heading = inst.fromHeading + shortestAngleDelta(inst.fromHeading, inst.toHeading) * t;

      // Float 3.5 m above the 2D flat road plane so route casing & tiles stay cleanly beneath
      const merc = maplibregl.MercatorCoordinate.fromLngLat([lng, lat], 3.5);
      const meterScale = merc.meterInMercatorCoordinateUnits();
      const def = getAvatar(inst.state.avatar);
      const selfBoost = inst.state.isMe ? 1.22 : 1;
      const scaleFactor = (desiredWorldLength / Math.max(1.8, def.lengthMeters)) * selfBoost;

      inst.group.position.set(merc.x, merc.y, merc.z ?? 0);
      // Negative Y compensates MapLibre Mercator's South (+Y) axis to keep faces CCW and nose North at heading 0
      inst.group.scale.set(
        meterScale * scaleFactor,
        -meterScale * scaleFactor,
        meterScale * scaleFactor,
      );
      // Positive heading rotates North (-Y mercator) clockwise toward East (+X mercator)
      inst.group.rotation.set(0, 0, (heading * Math.PI) / 180);
    }

    this.camera.projectionMatrix = new THREE.Matrix4().fromArray(Array.from(matrix));
    this.renderer.resetState();
    gl.clear(gl.DEPTH_BUFFER_BIT);
    this.renderer.render(this.scene, this.camera);

    if (animating) {
      this.map.triggerRepaint();
    }
  }
}
