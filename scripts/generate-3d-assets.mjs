import fs from "node:fs/promises";
import path from "node:path";
import * as THREE from "three";
import { GLTFExporter } from "three/examples/jsm/exporters/GLTFExporter.js";

// Minimal FileReader polyfill for Three.js GLTFExporter binary mode in Node.js
if (typeof globalThis.FileReader === "undefined") {
  globalThis.FileReader = class FileReader {
    readAsArrayBuffer(blob) {
      blob.arrayBuffer().then((buf) => {
        this.result = buf;
        this.onloadend?.({ target: this });
        this.onload?.({ target: this });
      });
    }
    readAsDataURL(blob) {
      blob.arrayBuffer().then((buf) => {
        const b64 = Buffer.from(buf).toString("base64");
        this.result = `data:${blob.type || "application/octet-stream"};base64,${b64}`;
        this.onloadend?.({ target: this });
        this.onload?.({ target: this });
      });
    }
  };
}

function makeMaterials() {
  return {
    body: new THREE.MeshStandardMaterial({
      name: "Body",
      color: 0xffffff,
      roughness: 0.25,
      metalness: 0.1,
    }),
    trim: new THREE.MeshStandardMaterial({
      name: "Trim",
      color: 0x262a30,
      roughness: 0.72,
      metalness: 0.1,
    }),
    glass: new THREE.MeshStandardMaterial({
      name: "Glass",
      color: 0x1b2b3d,
      roughness: 0.08,
      metalness: 0.42,
    }),
    tyre: new THREE.MeshStandardMaterial({
      name: "Tyre",
      color: 0x191b1f,
      roughness: 0.88,
      metalness: 0.04,
    }),
    alloy: new THREE.MeshStandardMaterial({
      name: "Alloy",
      color: 0xe6e9ed,
      roughness: 0.22,
      metalness: 0.74,
    }),
    headlight: new THREE.MeshStandardMaterial({
      name: "Light",
      color: 0xfff8dc,
      emissive: 0xffe599,
      emissiveIntensity: 0.55,
      roughness: 0.2,
    }),
    taillight: new THREE.MeshStandardMaterial({
      name: "TailLight",
      color: 0xea4335,
      emissive: 0xd93025,
      emissiveIntensity: 0.45,
      roughness: 0.25,
    }),
  };
}

/**
 * Watertight rounded, optionally tapered box aligned with Z-up (+Y forward).
 * Never produces ExtrudeGeometry miter spikes or self-intersections.
 */
function makeRoundedBox(w, l, h, radius, { segs = 8, taperTopX = 1, taperTopY = 1 } = {}) {
  const geo = new THREE.BoxGeometry(w, l, h, segs, segs, segs);
  const pos = geo.attributes.position;
  const r = Math.max(0.01, Math.min(radius, w * 0.42, l * 0.42, h * 0.42));
  const hx = Math.max(0, w / 2 - r);
  const hy = Math.max(0, l / 2 - r);
  const hz = Math.max(0, h / 2 - r);

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);

    const cx = Math.max(-hx, Math.min(hx, x));
    const cy = Math.max(-hy, Math.min(hy, y));
    const cz = Math.max(-hz, Math.min(hz, z));

    const dx = x - cx;
    const dy = y - cy;
    const dz = z - cz;
    const len = Math.hypot(dx, dy, dz);

    let nx = x;
    let ny = y;
    let nz = z;
    if (len > 1e-6) {
      nx = cx + (dx / len) * r;
      ny = cy + (dy / len) * r;
      nz = cz + (dz / len) * r;
    }

    // Smoothly taper upper half for Google Maps style cabin/windshield slope
    const t = Math.max(0, Math.min(1, (nz + h / 2) / h));
    nx *= 1 - (1 - taperTopX) * t;
    ny *= 1 - (1 - taperTopY) * t;

    pos.setXYZ(i, nx, ny, nz);
  }
  geo.computeVertexNormals();
  return geo;
}

/** Add a clean rounded box part whose bottom rests at zBottom. */
function addPart(group, w, l, h, x, y, zBottom, radius, mat, opts = {}) {
  const mesh = new THREE.Mesh(makeRoundedBox(w, l, h, radius, opts), mat);
  mesh.position.set(x, y, zBottom + h / 2);
  group.add(mesh);
  return mesh;
}

/** Add a tyre + alloy rim cylinder oriented along X, bottom at Z=0. */
function addWheel(group, radius, width, x, y, m) {
  const sideSign = x >= 0 ? 1 : -1;
  const tyreGeo = new THREE.CylinderGeometry(radius, radius, width, 24);
  tyreGeo.rotateZ(Math.PI / 2);
  const tyre = new THREE.Mesh(tyreGeo, m.tyre);
  tyre.position.set(x, y, radius);
  group.add(tyre);

  const rimGeo = new THREE.CylinderGeometry(radius * 0.56, radius * 0.56, width + 0.03, 20);
  rimGeo.rotateZ(Math.PI / 2);
  const rim = new THREE.Mesh(rimGeo, m.alloy);
  rim.position.set(x + sideSign * 0.008, y, radius);
  group.add(rim);
}

/** Build a clean, cute Google Maps-style 3D vehicle with zero overlapping/z-fighting surfaces. */
function buildCar({
  width,
  length,
  beltZ,
  roofZ,
  cabinCenterY,
  cabinLength,
  wheelR,
  clearance,
  roofRails = false,
  pickupBed = false,
  rearWing = false,
}) {
  const g = new THREE.Group();
  const m = makeMaterials();
  const halfL = length / 2;
  const hullH = beltZ - clearance;

  // 1. Lower sculpted body hull (clean rounded pontoon, no internal hollow overlap)
  addPart(g, width, length, hullH, 0, 0, clearance, 0.16, m.body, {
    segs: 10,
    taperTopX: 0.96,
    taperTopY: 0.97,
  });

  // 2. Dark lower bumper trim front & rear (proud by 0.03m so zero z-fighting)
  addPart(g, width * 0.68, 0.1, 0.14, 0, halfL - 0.01, clearance + 0.06, 0.03, m.trim, {
    segs: 4,
  });
  addPart(g, width * 0.72, 0.1, 0.14, 0, -halfL + 0.01, clearance + 0.06, 0.03, m.trim, {
    segs: 4,
  });

  // 3. Wrap-around tinted glass cabin greenhouse (sits cleanly above beltZ, tapered inward)
  const glassH = roofZ - beltZ;
  addPart(g, width * 0.84, cabinLength, glassH, 0, cabinCenterY, beltZ - 0.04, 0.12, m.glass, {
    segs: 8,
    taperTopX: 0.84,
    taperTopY: 0.76,
  });

  // 4. Painted roof cap cleanly above the glass top (no coplanar overlap with glass)
  const roofCapW = width * 0.72;
  const roofCapL = cabinLength * 0.74;
  addPart(g, roofCapW, roofCapL, 0.1, 0, cabinCenterY - 0.04, roofZ - 0.09, 0.04, m.body, {
    segs: 6,
    taperTopX: 0.94,
    taperTopY: 0.92,
  });

  // 5. Side mirrors (iconic Google Maps top-down cue)
  const mirrorY = cabinCenterY + cabinLength * 0.28;
  const mirrorX = width * 0.54;
  addPart(g, 0.18, 0.12, 0.1, -mirrorX, mirrorY, beltZ - 0.05, 0.04, m.body, { segs: 4 });
  addPart(g, 0.18, 0.12, 0.1, mirrorX, mirrorY, beltZ - 0.05, 0.04, m.body, { segs: 4 });

  if (pickupBed) {
    addPart(
      g,
      width * 0.76,
      length * 0.34,
      0.08,
      0,
      -halfL + length * 0.22,
      beltZ - 0.02,
      0.02,
      m.trim,
      { segs: 4 },
    );
  }

  if (roofRails) {
    addPart(
      g,
      0.07,
      roofCapL * 0.85,
      0.06,
      -roofCapW * 0.38,
      cabinCenterY - 0.04,
      roofZ + 0.01,
      0.02,
      m.alloy,
      { segs: 4 },
    );
    addPart(
      g,
      0.07,
      roofCapL * 0.85,
      0.06,
      roofCapW * 0.38,
      cabinCenterY - 0.04,
      roofZ + 0.01,
      0.02,
      m.alloy,
      { segs: 4 },
    );
  }

  if (rearWing) {
    addPart(g, width * 0.84, 0.22, 0.06, 0, -halfL + 0.22, beltZ + 0.06, 0.02, m.body, {
      segs: 4,
    });
  }

  // 6. Bright headlights (+Y) and taillights (-Y), proud of hull
  addPart(g, 0.32, 0.12, 0.11, -width * 0.32, halfL - 0.03, clearance + 0.24, 0.03, m.headlight, {
    segs: 4,
  });
  addPart(g, 0.32, 0.12, 0.11, width * 0.32, halfL - 0.03, clearance + 0.24, 0.03, m.headlight, {
    segs: 4,
  });
  addPart(g, 0.34, 0.1, 0.1, -width * 0.31, -halfL + 0.02, clearance + 0.32, 0.03, m.taillight, {
    segs: 4,
  });
  addPart(g, 0.34, 0.1, 0.1, width * 0.31, -halfL + 0.02, clearance + 0.32, 0.03, m.taillight, {
    segs: 4,
  });

  // 7. 4 chunky tires + bright silver rims clearly visible on sides
  const wx = width * 0.47;
  const wy = length * 0.31;
  addWheel(g, wheelR, 0.28, -wx, wy, m);
  addWheel(g, wheelR, 0.28, wx, wy, m);
  addWheel(g, wheelR, 0.28, -wx, -wy, m);
  addWheel(g, wheelR, 0.28, wx, -wy, m);

  return g;
}

/** Build a sculpted Google Maps style Scooter or Motorbike. */
function buildBike({ isScooter }) {
  const g = new THREE.Group();
  const m = makeMaterials();
  const wheelR = isScooter ? 0.24 : 0.32;
  const length = isScooter ? 1.86 : 2.12;

  addWheel(g, wheelR, 0.16, 0, length * 0.34, m);
  addWheel(g, wheelR, 0.18, 0, -length * 0.34, m);

  if (isScooter) {
    addPart(g, 0.48, 0.85, 0.36, 0, -0.32, wheelR * 0.72, 0.12, m.body, { segs: 6 });
    addPart(g, 0.38, 0.54, 0.1, 0, 0.14, wheelR * 0.65, 0.04, m.trim, { segs: 4 });
    addPart(g, 0.44, 0.34, 0.72, 0, 0.44, wheelR * 0.7, 0.1, m.body, {
      segs: 6,
      taperTopX: 0.82,
      taperTopY: 0.85,
    });
    addPart(g, 0.34, 0.7, 0.14, 0, -0.22, wheelR * 0.72 + 0.34, 0.06, m.trim, { segs: 4 });
    addPart(g, 0.64, 0.12, 0.08, 0, 0.42, 1.06, 0.03, m.trim, { segs: 4 });
    addPart(g, 0.26, 0.08, 0.2, 0, 0.46, 1.08, 0.03, m.glass, { segs: 4 });
    addPart(g, 0.18, 0.1, 0.14, 0, 0.58, 0.82, 0.04, m.headlight, { segs: 4 });
    addPart(g, 0.18, 0.08, 0.1, 0, -0.74, 0.62, 0.03, m.taillight, { segs: 4 });
  } else {
    addPart(g, 0.36, 1.15, 0.34, 0, -0.05, wheelR * 0.9, 0.08, m.trim, { segs: 6 });
    addPart(g, 0.44, 0.54, 0.28, 0, 0.18, wheelR * 0.95 + 0.26, 0.1, m.body, { segs: 6 });
    addPart(g, 0.32, 0.46, 0.16, 0, -0.45, wheelR * 0.95 + 0.28, 0.06, m.body, { segs: 4 });
    addPart(g, 0.28, 0.62, 0.13, 0, -0.22, wheelR * 0.95 + 0.38, 0.05, m.trim, { segs: 4 });
    addPart(g, 0.34, 0.28, 0.34, 0, 0.52, wheelR * 1.25, 0.08, m.body, { segs: 6 });
    addPart(g, 0.26, 0.18, 0.26, 0, 0.55, wheelR * 1.25 + 0.26, 0.05, m.glass, { segs: 4 });
    addPart(g, 0.72, 0.09, 0.07, 0, 0.44, wheelR * 1.25 + 0.32, 0.03, m.trim, { segs: 4 });
    addPart(g, 0.1, 0.72, 0.11, 0.21, -0.38, wheelR * 0.75, 0.04, m.alloy, { segs: 4 });
    addPart(g, 0.22, 0.09, 0.14, 0, 0.65, wheelR * 1.4, 0.04, m.headlight, { segs: 4 });
    addPart(g, 0.16, 0.08, 0.09, 0, -0.7, wheelR * 1.35 + 0.22, 0.03, m.taillight, { segs: 4 });
  }

  return g;
}

const MODELS = {
  hatch: () =>
    buildCar({
      width: 1.82,
      length: 3.85,
      beltZ: 0.78,
      roofZ: 1.38,
      cabinCenterY: -0.32,
      cabinLength: 2.15,
      wheelR: 0.34,
      clearance: 0.16,
    }),
  sedan: () =>
    buildCar({
      width: 1.88,
      length: 4.45,
      beltZ: 0.76,
      roofZ: 1.34,
      cabinCenterY: -0.18,
      cabinLength: 2.1,
      wheelR: 0.35,
      clearance: 0.16,
    }),
  suv: () =>
    buildCar({
      width: 1.96,
      length: 4.45,
      beltZ: 0.9,
      roofZ: 1.62,
      cabinCenterY: -0.28,
      cabinLength: 2.55,
      wheelR: 0.4,
      clearance: 0.22,
      roofRails: true,
    }),
  pickup: () =>
    buildCar({
      width: 2.0,
      length: 4.95,
      beltZ: 0.94,
      roofZ: 1.64,
      cabinCenterY: 0.24,
      cabinLength: 1.75,
      wheelR: 0.42,
      clearance: 0.24,
      pickupBed: true,
    }),
  sport: () =>
    buildCar({
      width: 1.96,
      length: 4.35,
      beltZ: 0.66,
      roofZ: 1.18,
      cabinCenterY: -0.22,
      cabinLength: 1.95,
      wheelR: 0.34,
      clearance: 0.13,
      rearWing: true,
    }),
  scooter: () => buildBike({ isScooter: true }),
  motorbike: () => buildBike({ isScooter: false }),
};

function makeThumbSvg(id) {
  const isBike = id === "scooter" || id === "motorbike";
  if (id === "puck") {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120">
  <defs>
    <radialGradient id="halo" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="#1A73E8" stop-opacity="0.2"/>
      <stop offset="100%" stop-color="#1A73E8" stop-opacity="0.06"/>
    </radialGradient>
  </defs>
  <circle cx="60" cy="60" r="46" fill="url(#halo)" stroke="#FFFFFF" stroke-width="4"/>
  <path d="M60 24L88 80L60 68V24Z" fill="#1765CC"/>
  <path d="M60 24L32 80L60 68V24Z" fill="#1A73E8"/>
</svg>`;
  }
  if (isBike) {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120">
  <ellipse cx="60" cy="94" rx="34" ry="7" fill="#202124" fill-opacity="0.16"/>
  <circle cx="34" cy="76" r="14" fill="#202124"/>
  <circle cx="34" cy="76" r="7" fill="#DADCE0"/>
  <circle cx="86" cy="76" r="14" fill="#202124"/>
  <circle cx="86" cy="76" r="7" fill="#DADCE0"/>
  <path d="M28 74C34 52 50 48 64 50L78 44L88 72L64 68C52 66 38 74 28 74Z" fill="#1A73E8"/>
  <path d="M68 38C74 36 80 42 82 50L68 50Z" fill="#1E2B37"/>
</svg>`;
  }
  const bodyPath =
    id === "suv"
      ? "M18 76C18 62 22 52 34 50L44 33H84C92 33 98 42 100 54C104 58 104 72 98 76Z"
      : id === "pickup"
        ? "M16 74L18 54H54L60 34H84L92 52C100 54 104 64 102 74Z"
        : id === "sport"
          ? "M16 76C18 62 28 54 44 50L56 38H76C86 38 96 50 104 60C106 66 102 76 96 76Z"
          : id === "hatch"
            ? "M20 76C20 62 24 54 34 52L44 36H78C86 36 96 48 100 60C102 68 98 76 92 76Z"
            : "M16 76C18 62 24 54 36 52L46 35H74C84 35 92 48 102 58C104 66 100 76 94 76Z";
  const glassPath =
    id === "suv"
      ? "M42 50L48 37H82L88 50Z"
      : id === "pickup"
        ? "M60 52L64 38H81L87 52Z"
        : id === "sport"
          ? "M47 51L58 41H75L84 51Z"
          : "M42 51L49 38H76L84 51Z";
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120">
  <ellipse cx="60" cy="88" rx="44" ry="8" fill="#202124" fill-opacity="0.16"/>
  <path d="${bodyPath}" fill="#1A73E8"/>
  <path d="${glassPath}" fill="#1E2B37"/>
  <circle cx="38" cy="76" r="11" fill="#202124"/>
  <circle cx="38" cy="76" r="5.5" fill="#DADCE0"/>
  <circle cx="84" cy="76" r="11" fill="#202124"/>
  <circle cx="84" cy="76" r="5.5" fill="#DADCE0"/>
</svg>`;
}

const outModels = path.resolve("public/assets/models");
const outAvatars = path.resolve("public/assets/avatars");
await fs.mkdir(outModels, { recursive: true });
await fs.mkdir(outAvatars, { recursive: true });

const exporter = new GLTFExporter();

for (const [id, builder] of Object.entries(MODELS)) {
  const scene = new THREE.Scene();
  scene.add(builder());
  const glb = await exporter.parseAsync(scene, { binary: true });
  const buf = Buffer.from(glb);
  await fs.writeFile(path.join(outModels, `${id}.glb`), buf);
  console.log(`Generated ${id}.glb (${buf.byteLength} bytes)`);
}

for (const id of ["puck", ...Object.keys(MODELS)]) {
  await fs.writeFile(path.join(outAvatars, `${id}.svg`), makeThumbSvg(id));
}
console.log("Generated all Google Maps style 3D models & SVG thumbnails!");
