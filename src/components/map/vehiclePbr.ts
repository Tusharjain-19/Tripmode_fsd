import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";

const SHARED_GLTF_LOADER = new GLTFLoader();
const SHARED_MODEL_CACHE = new Map<string, Promise<THREE.Object3D | null>>();

/** Shared GLB template loader cached across VehicleLayer3D and AvatarPicker. */
export function loadVehicleTemplate(modelUrl: string | null): Promise<THREE.Object3D | null> {
  if (!modelUrl) return Promise.resolve(null);
  const existing = SHARED_MODEL_CACHE.get(modelUrl);
  if (existing) return existing;

  const p = SHARED_GLTF_LOADER.loadAsync(modelUrl)
    .then((gltf) => gltf.scene)
    .catch(() => {
      SHARED_MODEL_CACHE.delete(modelUrl);
      return null;
    });
  SHARED_MODEL_CACHE.set(modelUrl, p);
  return p;
}

/** Build the classic Google Maps beveled 3D arrow puck with clearcoat finish. */
export function buildPuckMesh(colour: string): {
  root: THREE.Group;
  bodyMats: THREE.MeshStandardMaterial[];
} {
  const root = new THREE.Group();
  const disc = new THREE.Mesh(
    new THREE.CylinderGeometry(1.12, 1.16, 0.14, 28),
    new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      roughness: 0.2,
      metalness: 0.08,
      clearcoat: 0.7,
      clearcoatRoughness: 0.15,
    }),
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

  const bodyMat = new THREE.MeshPhysicalMaterial({
    name: "Body",
    color: new THREE.Color(colour),
    roughness: 0.18,
    metalness: 0.16,
    clearcoat: 0.9,
    clearcoatRoughness: 0.1,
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

/** Upgrade cloned vehicle materials to automotive clearcoat PBR + crisp reflective glass. */
export function upgradeVehicleMaterials(
  root: THREE.Object3D,
  colour: string,
  online = true,
): THREE.MeshStandardMaterial[] {
  const bodyMats: THREE.MeshStandardMaterial[] = [];
  const paintColor = new THREE.Color(colour);

  root.traverse((obj) => {
    if (!(obj as { isMesh?: boolean }).isMesh) return;
    const mesh = obj as THREE.Mesh;
    const orig = mesh.material as THREE.MeshStandardMaterial | undefined;
    if (!orig) return;

    if (orig.name === "Body") {
      const mat = new THREE.MeshPhysicalMaterial({
        name: "Body",
        color: paintColor,
        roughness: 0.2,
        metalness: 0.16,
        clearcoat: 0.92,
        clearcoatRoughness: 0.12,
        envMapIntensity: 1.35,
        emissive: paintColor,
        emissiveIntensity: online ? 0.035 : 0.015,
        transparent: !online,
        opacity: online ? 1 : 0.45,
      });
      mesh.material = mat;
      bodyMats.push(mat);
    } else if (orig.name === "Glass") {
      const mat = new THREE.MeshPhysicalMaterial({
        name: "Glass",
        color: 0x152538,
        roughness: 0.05,
        metalness: 0.15,
        clearcoat: 1.0,
        clearcoatRoughness: 0.05,
        envMapIntensity: 1.7,
        transparent: !online,
        opacity: online ? 1 : 0.45,
      });
      mesh.material = mat;
      bodyMats.push(mat);
    } else if (orig.name === "Alloy") {
      const mat = orig.clone();
      mat.metalness = 0.85;
      mat.roughness = 0.16;
      mat.envMapIntensity = 1.4;
      mat.transparent = !online;
      mat.opacity = online ? 1 : 0.45;
      mesh.material = mat;
      bodyMats.push(mat);
    } else {
      const mat = orig.clone();
      mat.transparent = !online;
      mat.opacity = online ? 1 : 0.45;
      mesh.material = mat;
      bodyMats.push(mat);
    }
  });

  return bodyMats;
}

/** Soft elliptical ambient-occlusion ground shadow under the vehicle chassis. */
export function createContactShadowTexture(): THREE.CanvasTexture | null {
  if (typeof document === "undefined") return null;
  const w = 128;
  const h = 256;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  ctx.save();
  ctx.translate(w / 2, h / 2);
  ctx.scale(1, h / w);
  const g = ctx.createRadialGradient(0, 0, w * 0.08, 0, 0, w * 0.46);
  g.addColorStop(0, "rgba(12, 16, 22, 0.52)");
  g.addColorStop(0.55, "rgba(12, 16, 22, 0.3)");
  g.addColorStop(1, "rgba(12, 16, 22, 0)");
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(0, 0, w * 0.48, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

/** Crisp Google Maps style status ring beneath the vehicle. */
export function createStatusRingTexture(): THREE.CanvasTexture | null {
  if (typeof document === "undefined") return null;
  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  const c = size / 2;
  const fill = ctx.createRadialGradient(c, c, size * 0.1, c, c, size * 0.44);
  fill.addColorStop(0, "rgba(255, 255, 255, 0.06)");
  fill.addColorStop(0.85, "rgba(255, 255, 255, 0.14)");
  fill.addColorStop(1, "rgba(255, 255, 255, 0)");
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.arc(c, c, size * 0.44, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = "rgba(255, 255, 255, 0.92)";
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.arc(c, c, size * 0.41, 0, Math.PI * 2);
  ctx.stroke();

  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

/** Soft forward warm-white headlight cone projected onto the road in night mode. */
export function createHeadlightBeamTexture(): THREE.CanvasTexture | null {
  if (typeof document === "undefined") return null;
  const w = 128;
  const h = 256;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  const g = ctx.createLinearGradient(0, h, 0, 0);
  g.addColorStop(0, "rgba(255, 248, 214, 0.42)");
  g.addColorStop(0.55, "rgba(255, 248, 214, 0.14)");
  g.addColorStop(1, "rgba(255, 248, 214, 0)");

  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.moveTo(w * 0.36, h);
  ctx.lineTo(w * 0.06, 0);
  ctx.lineTo(w * 0.94, 0);
  ctx.lineTo(w * 0.64, h);
  ctx.closePath();
  ctx.fill();

  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}
