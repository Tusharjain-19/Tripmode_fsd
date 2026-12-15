import * as maplibregl from "maplibre-gl";
import type { CustomLayerInterface, Map as MLMap, Marker } from "maplibre-gl";
import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import * as SkeletonUtils from "three/examples/jsm/utils/SkeletonUtils.js";
import { getAvatar, type AvatarId } from "@/lib/avatars";
import type { ConvoyStatus } from "../UI";
import {
  buildPuckMesh,
  createContactShadowTexture,
  createHeadlightBeamTexture,
  createStatusRingTexture,
  loadVehicleTemplate,
  upgradeVehicleMaterials,
} from "./vehiclePbr";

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
  curLng: number;
  curLat: number;
  t0: number;
  duration: number;
  group: THREE.Group;
  modelSlot: THREE.Group;
  haloMesh: THREE.Mesh;
  haloMat: THREE.MeshBasicMaterial;
  shadowMesh: THREE.Mesh;
  beamMesh: THREE.Mesh;
  bodyMats: THREE.MeshStandardMaterial[];
  pillMarker?: Marker;
  lastPillHidden?: boolean;
  lastPillOffsetY?: number;
  avatarLoadedKey: string;
};

function shortestAngleDelta(fromDeg: number, toDeg: number): number {
  return ((toDeg - fromDeg + 540) % 360) - 180;
}

function easeOutQuad(t: number): number {
  return 1 - (1 - t) * (1 - t);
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

function pillPriority(v: VehicleState3D): number {
  if (!v.online) return 0;
  if (v.isMe) return 1;
  if (v.status === "Separated") return 5;
  if (v.status === "Drifting") return 4;
  if (v.status === "Leading") return 3;
  return 2;
}

function disableFrustumCulling(root: THREE.Object3D) {
  root.traverse((obj) => {
    obj.frustumCulled = false;
  });
}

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
  private shadowTexture: THREE.CanvasTexture | null = null;
  private beamTexture: THREE.CanvasTexture | null = null;
  private unitPlaneGeo: THREE.PlaneGeometry | null = null;
  private envRT: THREE.WebGLRenderTarget | null = null;
  private quality: "high" | "low" = "high";
  private followMode = false;
  private disposed = false;

  // Reusable math scratch objects (zero per-frame GC allocations)
  private readonly _localToMerc = new THREE.Matrix4();
  private readonly _clipFromMeters = new THREE.Matrix4();
  private readonly _camWorld = new THREE.Matrix4();
  private readonly _eye = new THREE.Vector3();
  private readonly _fwd = new THREE.Vector3();
  private readonly _right = new THREE.Vector3();
  private readonly _camUp = new THREE.Vector3();
  private readonly _back = new THREE.Vector3();
  private readonly _rayOrigin = new THREE.Vector3();
  private readonly _rayTarget = new THREE.Vector3();
  private readonly _raycaster = new THREE.Raycaster();

  onAdd(map: MLMap, gl: WebGLRenderingContext | WebGL2RenderingContext) {
    this.map = map;
    this.disposed = false;
    this.camera.matrixAutoUpdate = false;
    this.renderer = new THREE.WebGLRenderer({
      canvas: map.getCanvas(),
      context: gl,
      antialias: this.quality === "high",
    });
    this.renderer.autoClear = false;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.1;

    if (!this.haloTexture) this.haloTexture = createStatusRingTexture();
    if (!this.shadowTexture) this.shadowTexture = createContactShadowTexture();
    if (!this.beamTexture) this.beamTexture = createHeadlightBeamTexture();
    if (!this.unitPlaneGeo) this.unitPlaneGeo = new THREE.PlaneGeometry(1, 1);

    const isCoarsePointer =
      typeof window !== "undefined" && (window.matchMedia?.("(pointer: coarse)").matches ?? false);
    if (!this.envRT && this.quality === "high" && !isCoarsePointer) {
      try {
        const pmrem = new THREE.PMREMGenerator(this.renderer);
        this.envRT = pmrem.fromScene(new RoomEnvironment(), 0.04);
        this.scene.environment = this.envRT.texture;
        pmrem.dispose();
        this.renderer.resetState();
      } catch {
        // Fallback cleanly to direct lighting if PMREM fails on constrained GPUs
      }
    }

    const hemi = new THREE.HemisphereLight(0xf8fbff, 0x5c6470, 1.1);
    hemi.position.set(0, 0, 1);
    this.scene.add(hemi);
    this.scene.add(new THREE.AmbientLight(0xffffff, 0.35));
    const key = new THREE.DirectionalLight(0xfffdf8, 1.85);
    key.position.set(0.55, -0.45, 1.4).normalize();
    this.scene.add(key);
    const rim = new THREE.DirectionalLight(0xdbeafe, 0.85);
    rim.position.set(-0.65, 0.55, 0.85).normalize();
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
    this.scene.environment = null;
    this.envRT?.dispose();
    this.envRT = null;
    this.renderer?.dispose();
    this.renderer = null;
    this.haloTexture?.dispose();
    this.haloTexture = null;
    this.shadowTexture?.dispose();
    this.shadowTexture = null;
    this.beamTexture?.dispose();
    this.beamTexture = null;
    this.unitPlaneGeo?.dispose();
    this.unitPlaneGeo = null;
    this.map = null;
  }

  setQuality(q: "high" | "low") {
    this.quality = q;
  }

  setFollowMode(follow: boolean) {
    if (this.followMode === follow) return;
    this.followMode = follow;
    this.declutterPills();
  }

  private updateFootprint(inst: VehicleInstance, avatarId: AvatarId) {
    const def = getAvatar(avatarId);
    const isBike = def.vehicleType === "bike";
    const isPuck = avatarId === "puck";

    // Tight footprint directly underneath the vehicle (no oversized halo puddle)
    const shadowW = isPuck ? 2.4 : isBike ? 1.0 : 2.25;
    const shadowL = isPuck ? 2.4 : isBike ? 2.25 : def.lengthMeters * 1.06;
    inst.shadowMesh.scale.set(shadowW, shadowL, 1);

    const ringSize = isPuck ? 3.1 : isBike ? 2.5 : Math.max(3.6, def.lengthMeters * 0.98);
    inst.haloMesh.scale.set(ringSize, ringSize, 1);

    const frontY = isBike ? 0.95 : def.lengthMeters * 0.48;
    inst.beamMesh.position.set(0, frontY + 2.2, 0.025);
    inst.beamMesh.scale.set(isBike ? 1.6 : 2.6, 4.4, 1);
  }

  private disposeModelSlot(slot: THREE.Group) {
    while (slot.children.length > 0) {
      const child = slot.children[slot.children.length - 1]!;
      slot.remove(child);
      child.traverse((obj) => {
        const m = obj as THREE.Mesh;
        if (m.geometry) m.geometry.dispose();
        if (Array.isArray(m.material)) m.material.forEach((x) => x.dispose());
        else if (m.material) m.material.dispose();
      });
    }
  }

  private attachModelToInstance(inst: VehicleInstance, avatarId: AvatarId, colour: string) {
    const key = `${avatarId}:${colour}`;
    if (inst.avatarLoadedKey === key) return;
    inst.avatarLoadedKey = key;

    this.disposeModelSlot(inst.modelSlot);
    inst.bodyMats = [];
    this.updateFootprint(inst, avatarId);

    if (avatarId === "puck") {
      const { root, bodyMats } = buildPuckMesh(colour);
      root.position.z = 0.03;
      disableFrustumCulling(root);
      inst.bodyMats = bodyMats;
      inst.modelSlot.add(root);
      this.map?.triggerRepaint();
      return;
    }

    const def = getAvatar(avatarId);
    void loadVehicleTemplate(def.modelUrl).then((template) => {
      if (this.disposed || !template || inst.avatarLoadedKey !== key) return;
      const clone = SkeletonUtils.clone(template);
      clone.position.z = 0.01;
      inst.bodyMats = upgradeVehicleMaterials(clone, colour, inst.state.online);
      disableFrustumCulling(clone);
      inst.modelSlot.add(clone);
      this.map?.triggerRepaint();
    });
  }

  upsert(v: VehicleState3D) {
    const now = performance.now();
    let inst = this.vehicles.get(v.id);

    if (!inst) {
      const group = new THREE.Group();

      if (!this.haloTexture) this.haloTexture = createStatusRingTexture();
      if (!this.shadowTexture) this.shadowTexture = createContactShadowTexture();
      if (!this.beamTexture) this.beamTexture = createHeadlightBeamTexture();
      if (!this.unitPlaneGeo) this.unitPlaneGeo = new THREE.PlaneGeometry(1, 1);

      const haloMat = new THREE.MeshBasicMaterial({
        color: STATUS_HEX[v.status] ?? 0x1e8e3e,
        map: this.haloTexture,
        transparent: true,
        opacity: v.isMe ? 0.5 : 0.56,
        depthWrite: false,
      });
      const haloMesh = new THREE.Mesh(this.unitPlaneGeo, haloMat);
      haloMesh.position.z = 0.01;
      haloMesh.frustumCulled = false;
      group.add(haloMesh);

      const shadowMat = new THREE.MeshBasicMaterial({
        map: this.shadowTexture,
        transparent: true,
        opacity: v.online ? 0.86 : 0.35,
        depthWrite: false,
      });
      const shadowMesh = new THREE.Mesh(this.unitPlaneGeo, shadowMat);
      shadowMesh.position.z = 0.02;
      shadowMesh.frustumCulled = false;
      group.add(shadowMesh);

      const beamMat = new THREE.MeshBasicMaterial({
        map: this.beamTexture,
        transparent: true,
        opacity: 0.72,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      const beamMesh = new THREE.Mesh(this.unitPlaneGeo, beamMat);
      beamMesh.visible = false;
      beamMesh.frustumCulled = false;
      group.add(beamMesh);

      const modelSlot = new THREE.Group();
      modelSlot.frustumCulled = false;
      group.add(modelSlot);

      let pillMarker: Marker | undefined;
      if (v.label) {
        const pill = document.createElement("button");
        pill.type = "button";
        pill.className =
          "rounded-full px-2.5 py-1 text-[11px] font-semibold text-white shadow-2 border border-white/80 whitespace-nowrap cursor-pointer hover:scale-105 transition-transform flex items-center gap-1";
        pill.style.backgroundColor = v.isMe ? "#1A73E8" : (STATUS_CSS[v.status] ?? "#1E8E3E");
        pill.textContent = formatPillLabel(v);
        pill.onclick = (e) => {
          e.stopPropagation();
          inst?.state.onClick?.();
        };
        pillMarker = new maplibregl.Marker({
          element: pill,
          offset: [0, v.isMe ? -36 : -40],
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
        curLng: v.lng,
        curLat: v.lat,
        t0: now,
        duration: 0,
        group,
        modelSlot,
        haloMesh,
        haloMat,
        shadowMesh,
        beamMesh,
        bodyMats: [],
        ...(pillMarker ? { pillMarker } : {}),
        avatarLoadedKey: "",
      };
      this.vehicles.set(v.id, inst);
      this.scene.add(group);
    } else {
      const rawProgress = inst.duration > 0 ? Math.min(1, (now - inst.t0) / inst.duration) : 1;
      const curProgress = easeOutQuad(rawProgress);
      const curLng = inst.fromLng + (inst.toLng - inst.fromLng) * curProgress;
      const curLat = inst.fromLat + (inst.toLat - inst.fromLat) * curProgress;
      const curHeading =
        inst.fromHeading + shortestAngleDelta(inst.fromHeading, inst.toHeading) * curProgress;

      // Suppress GPS heading micro-jitter when nearly stationary
      const movedTiny = Math.abs(v.lng - inst.toLng) < 1e-5 && Math.abs(v.lat - inst.toLat) < 1e-5;
      const headingDiff = Math.abs(shortestAngleDelta(curHeading, v.headingDeg));
      const stableHeading =
        movedTiny && (v.speedKmh ?? 0) < 3 && headingDiff < 8 ? curHeading : v.headingDeg;

      const elapsed = Math.min(2200, Math.max(220, now - inst.t0));
      inst.fromLng = curLng;
      inst.fromLat = curLat;
      inst.fromHeading = curHeading;
      inst.curLng = curLng;
      inst.curLat = curLat;

      inst.toLng = v.lng;
      inst.toLat = v.lat;
      inst.toHeading = stableHeading;
      inst.t0 = now;
      inst.duration = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? 0 : elapsed;
      inst.state = v;

      const ringColor = v.online ? (STATUS_HEX[v.status] ?? 0x1e8e3e) : 0x80868b;
      inst.haloMat.color.setHex(ringColor);
      inst.haloMat.opacity = v.online ? (v.isMe ? 0.5 : 0.56) : 0.25;
      (inst.shadowMesh.material as THREE.MeshBasicMaterial).opacity = v.online ? 0.86 : 0.35;

      for (const bm of inst.bodyMats) {
        bm.transparent = !v.online;
        bm.opacity = v.online ? 1 : 0.45;
      }

      if (inst.pillMarker) {
        inst.pillMarker.setLngLat([curLng, curLat]);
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
      if (m.geometry && m.geometry !== this.unitPlaneGeo) m.geometry.dispose();
      if (Array.isArray(m.material)) m.material.forEach((x) => x.dispose());
      else if (m.material) m.material.dispose();
    });
    inst.pillMarker?.remove();
    this.vehicles.delete(id);
  }

  syncAll(list: VehicleState3D[], opts?: { followMode?: boolean }) {
    if (opts?.followMode !== undefined) {
      this.followMode = opts.followMode;
    }
    const active = new Set(list.map((v) => v.id));
    for (const id of Array.from(this.vehicles.keys())) {
      if (!active.has(id)) this.remove(id);
    }
    for (const v of list) this.upsert(v);
    this.declutterPills();
  }

  /** Hide redundant "You" pill in follow mode and resolve screen-space pill collisions. */
  private declutterPills() {
    if (!this.map) return;
    const placed: Array<{ x: number; y: number }> = [];
    const entries = Array.from(this.vehicles.values()).sort(
      (a, b) => pillPriority(b.state) - pillPriority(a.state),
    );

    for (const inst of entries) {
      if (!inst.pillMarker) continue;
      const el = inst.pillMarker.getElement();

      // Suppress own badge in follow mode so it never blocks the driver's road ahead
      if (this.followMode && inst.state.isMe) {
        if (inst.lastPillHidden !== true) {
          el.style.display = "none";
          inst.lastPillHidden = true;
        }
        continue;
      }

      const pt = this.map.project([inst.curLng, inst.curLat]);
      const baseOffsetY = inst.state.isMe ? -36 : -40;
      let offsetY = baseOffsetY;
      let hideOverlap = false;

      for (const box of placed) {
        if (Math.abs(pt.x - box.x) < 108 && Math.abs(pt.y + offsetY - box.y) < 30) {
          if (!inst.state.online) {
            hideOverlap = true;
            break;
          }
          offsetY -= 32;
        }
      }

      if (hideOverlap) {
        if (inst.lastPillHidden !== true) {
          el.style.display = "none";
          inst.lastPillHidden = true;
        }
        continue;
      }

      if (inst.lastPillHidden !== false) {
        el.style.display = "flex";
        inst.lastPillHidden = false;
      }
      if (inst.lastPillOffsetY !== offsetY) {
        inst.pillMarker.setOffset([0, offsetY]);
        inst.lastPillOffsetY = offsetY;
      }
      placed.push({ x: pt.x, y: pt.y + offsetY });
    }
  }

  /** Raycast a canvas click against 3D vehicle meshes and return true if a vehicle was tapped. */
  handleMapClick(point: { x: number; y: number }): boolean {
    const hit = this.pickVehicle(point);
    if (!hit) return false;
    hit.state.onClick?.();
    return true;
  }

  /** Return the VehicleInstance under a canvas point, if any. */
  hitTest(point: { x: number; y: number }): boolean {
    return Boolean(this.pickVehicle(point));
  }

  private pickVehicle(point: { x: number; y: number }): VehicleInstance | null {
    if (!this.map || this.vehicles.size === 0) return null;
    const canvas = this.map.getCanvas();
    const w = canvas.clientWidth || canvas.width;
    const h = canvas.clientHeight || canvas.height;
    if (!w || !h) return null;

    const ndcX = (point.x / w) * 2 - 1;
    const ndcY = -(point.y / h) * 2 + 1;

    this._rayOrigin.set(ndcX, ndcY, -1).applyMatrix4(this.camera.projectionMatrixInverse);
    this._rayTarget.set(ndcX, ndcY, 1).applyMatrix4(this.camera.projectionMatrixInverse);
    this._rayOrigin.applyMatrix4(this.camera.matrixWorld);
    this._rayTarget.applyMatrix4(this.camera.matrixWorld);
    const dir = this._rayTarget.sub(this._rayOrigin).normalize();
    this._raycaster.set(this._rayOrigin, dir);

    let closestInst: VehicleInstance | null = null;
    let closestDist = Infinity;

    for (const inst of this.vehicles.values()) {
      const hits = this._raycaster.intersectObject(inst.modelSlot, true);
      if (hits.length > 0 && hits[0]!.distance < closestDist) {
        closestDist = hits[0]!.distance;
        closestInst = inst;
      }
    }
    return closestInst;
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
    const center = this.map.getCenter();
    const darkNow =
      typeof document !== "undefined" && document.documentElement.classList.contains("dark");

    // 1. Float64 local-meter reference centered at current map center (eliminates Float32 ULP explosions!)
    const refMerc = maplibregl.MercatorCoordinate.fromLngLat([center.lng, center.lat], 0);
    const u = refMerc.meterInMercatorCoordinateUnits();
    const pxMeters =
      (40075016 * Math.cos((center.lat * Math.PI) / 180)) / (512 * Math.pow(2, zoom));

    // Map local metric scene (East=+X, North=+Y, Up=+Z) -> MapLibre Mercator [0..1] (East=+X, South=+Y, Up=+Z)
    this._localToMerc.set(u, 0, 0, refMerc.x, 0, -u, 0, refMerc.y, 0, 0, u, 0, 0, 0, 0, 1);
    this._clipFromMeters.fromArray(Array.from(matrix)).multiply(this._localToMerc);

    // 2. Construct true metric eye View matrix for accurate PBR reflections, glass & clearcoat highlights
    const pitchRad = (this.map.getPitch() * Math.PI) / 180;
    const bearingRad = (this.map.getBearing() * Math.PI) / 180;
    const eyeDist = Math.max(80, pxMeters * 650);

    this._eye.set(
      -eyeDist * Math.sin(pitchRad) * Math.sin(bearingRad),
      -eyeDist * Math.sin(pitchRad) * Math.cos(bearingRad),
      Math.max(1, eyeDist * Math.cos(pitchRad)),
    );
    this._fwd.copy(this._eye).negate().normalize();
    this._right.set(Math.cos(bearingRad), -Math.sin(bearingRad), 0);
    this._camUp.crossVectors(this._right, this._fwd).normalize();
    this._back.copy(this._fwd).negate();

    this._camWorld.makeBasis(this._right, this._camUp, this._back);
    this._camWorld.setPosition(this._eye);

    this.camera.matrixWorld.copy(this._camWorld);
    this.camera.matrixWorldInverse.copy(this._camWorld).invert();
    this.camera.projectionMatrix.copy(this._clipFromMeters).multiply(this._camWorld);
    this.camera.projectionMatrixInverse.copy(this.camera.projectionMatrix).invert();

    // 3. Position & scale every vehicle cleanly in local metric units (~1..70 m, zero precision loss)
    const desiredMeters = Math.max(6.5, pxMeters * 46);
    let animating = false;

    for (const inst of this.vehicles.values()) {
      const rawT = inst.duration > 0 ? Math.min(1, (now - inst.t0) / inst.duration) : 1;
      if (rawT < 1) animating = true;
      const t = easeOutQuad(rawT);

      const lng = inst.fromLng + (inst.toLng - inst.fromLng) * t;
      const lat = inst.fromLat + (inst.toLat - inst.fromLat) * t;
      const heading = inst.fromHeading + shortestAngleDelta(inst.fromHeading, inst.toHeading) * t;
      inst.curLng = lng;
      inst.curLat = lat;

      if (inst.pillMarker && animating) {
        inst.pillMarker.setLngLat([lng, lat]);
      }

      const merc = maplibregl.MercatorCoordinate.fromLngLat([lng, lat], 0);
      const dxMeters = (merc.x - refMerc.x) / u;
      const dyMeters = -(merc.y - refMerc.y) / u;

      const def = getAvatar(inst.state.avatar);
      const proportionRatio = Math.max(0.74, Math.min(1.12, def.lengthMeters / 4.35));
      const selfBoost = inst.state.isMe ? 1.12 : 1;
      const s = ((desiredMeters * proportionRatio) / Math.max(1.8, def.lengthMeters)) * selfBoost;

      inst.beamMesh.visible = darkNow && inst.state.online && inst.state.avatar !== "puck";
      inst.group.position.set(dxMeters, dyMeters, 0.04);
      inst.group.scale.set(s, s, s);
      // In right-handed (East=+X, North=+Y, Up=+Z), clockwise heading rotates around Z negatively.
      inst.group.rotation.set(0, 0, -(heading * Math.PI) / 180);
    }

    this.declutterPills();

    this.renderer.resetState();
    gl.clear(gl.DEPTH_BUFFER_BIT);
    this.renderer.render(this.scene, this.camera);

    if (animating) {
      this.map.triggerRepaint();
    }
  }
}
