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
      roughness: 0.24,
      metalness: 0.14,
    }),
    trim: new THREE.MeshStandardMaterial({
      name: "Trim",
      color: 0x2a2e33,
      roughness: 0.65,
      metalness: 0.15,
    }),
    glass: new THREE.MeshStandardMaterial({
      name: "Glass",
      color: 0x1e2b37,
      roughness: 0.1,
      metalness: 0.62,
    }),
    tyre: new THREE.MeshStandardMaterial({
      name: "Tyre",
      color: 0x1b1d20,
      roughness: 0.88,
      metalness: 0.04,
    }),
    alloy: new THREE.MeshStandardMaterial({
      name: "Alloy",
      color: 0xdadce0,
      roughness: 0.28,
      metalness: 0.72,
    }),
    headlight: new THREE.MeshStandardMaterial({
      name: "Light",
      color: 0xfff8dc,
      emissive: 0xffe599,
      emissiveIntensity: 0.5,
      roughness: 0.2,
    }),
    taillight: new THREE.MeshStandardMaterial({
      name: "TailLight",
      color: 0xea4335,
      emissive: 0xd93025,
      emissiveIntensity: 0.4,
      roughness: 0.25,
    }),
    shadow: new THREE.MeshBasicMaterial({
      name: "Shadow",
      color: 0x111417,
      transparent: true,
      opacity: 0.22,
      depthWrite: false,
    }),
  };
}

/**
 * Extrude a 2D side-profile drawn in (Y_forward, Z_up) across X width, centered on X=0.
 * Shape coords: x = longitudinal (+Y forward), y = vertical (+Z up).
 */
function extrudeSideProfile(shape, totalWidth, bevelSize, bevelThickness, bevelSegments = 1) {
  const innerSpan = Math.max(0.1, totalWidth - bevelThickness * 2);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: innerSpan,
    bevelEnabled: true,
    bevelSize,
    bevelThickness,
    bevelSegments,
    curveSegments: 4,
  });
  // ExtrudeGeometry builds along +Z from (x2d, y2d).
  // Center along Z first, then rotate: x_out = z_extrude, y_out = x2d, z_out = y2d.
  geo.translate(0, 0, -innerSpan / 2);
  const m = new THREE.Matrix4().set(0, 0, 1, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 1);
  geo.applyMatrix4(m);
  geo.computeVertexNormals();
  return geo;
}

/** Add a rounded capsule-like box aligned with Z-up (+Y forward). */
function addRoundedPart(group, w, l, h, x, y, z, radius, mat) {
  const r = Math.min(radius, l * 0.4, h * 0.4, w * 0.35);
  const s = new THREE.Shape();
  const hy = l / 2 - r;
  const hz = h / 2 - r;
  s.moveTo(-hy, -hz - r);
  s.lineTo(hy, -hz - r);
  s.quadraticCurveTo(hy + r, -hz - r, hy + r, -hz);
  s.lineTo(hy + r, hz);
  s.quadraticCurveTo(hy + r, hz + r, hy, hz + r);
  s.lineTo(-hy, hz + r);
  s.quadraticCurveTo(-hy - r, hz + r, -hy - r, hz);
  s.lineTo(-hy - r, -hz);
  s.quadraticCurveTo(-hy - r, -hz - r, -hy, -hz - r);
  const geo = extrudeSideProfile(s, w, r, r, 1);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(x, y, z + h / 2);
  group.add(mesh);
  return mesh;
}

/** Add soft elliptical contact shadow under vehicle at Z=0.015. */
function addShadowOval(group, width, length, mat) {
  const geo = new THREE.CircleGeometry(0.5, 16);
  geo.scale(width * 1.12, length * 1.06, 1);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(0, 0, 0.015);
  group.add(mesh);
}

/** Add a tyre + alloy rim cylinder oriented along X, bottom at Z=0. */
function addWheel(group, radius, width, x, y, m) {
  const sideSign = x >= 0 ? 1 : -1;
  const tyreGeo = new THREE.CylinderGeometry(radius, radius, width, 12);
  tyreGeo.rotateZ(Math.PI / 2);
  const tyre = new THREE.Mesh(tyreGeo, m.tyre);
  tyre.position.set(x, y, radius);
  group.add(tyre);

  const rimGeo = new THREE.CylinderGeometry(radius * 0.56, radius * 0.56, width + 0.02, 10);
  rimGeo.rotateZ(Math.PI / 2);
  const rim = new THREE.Mesh(rimGeo, m.alloy);
  rim.position.set(x + sideSign * 0.005, y, radius);
  group.add(rim);
}

/** Build a sculpted Google Maps style car from continuous curved side profiles. */
function buildCar({
  width,
  length,
  beltZ,
  roofZ,
  hoodY,
  windshieldTopY,
  roofRearY,
  trunkY,
  wheelR,
  clearance,
  fastback = false,
  roofRails = false,
  pickupBed = false,
  rearWing = false,
}) {
  const g = new THREE.Group();
  const m = makeMaterials();
  const halfL = length / 2;

  addShadowOval(g, width, length, m.shadow);

  // Main sculpted vehicle silhouette in (Y, Z)
  const bodyShape = new THREE.Shape();
  bodyShape.moveTo(-halfL + 0.16, clearance);
  bodyShape.lineTo(halfL - 0.18, clearance);
  // Smooth front bumper curve
  bodyShape.quadraticCurveTo(halfL + 0.05, clearance + 0.05, halfL, clearance + 0.28);
  // Sloped bonnet / hood up to cowl
  bodyShape.lineTo(hoodY, beltZ);
  // Windshield up to roof
  bodyShape.lineTo(windshieldTopY, roofZ);
  // Gentle arched roof
  bodyShape.quadraticCurveTo((windshieldTopY + roofRearY) / 2, roofZ + 0.05, roofRearY, roofZ);
  // Rear pillar / trunk / pickup cab drop
  if (pickupBed) {
    bodyShape.lineTo(roofRearY - 0.12, beltZ + 0.04);
    bodyShape.lineTo(-halfL + 0.08, beltZ + 0.04);
  } else if (fastback) {
    bodyShape.lineTo(-halfL + 0.12, clearance + 0.44);
  } else {
    bodyShape.lineTo(trunkY, beltZ);
    bodyShape.lineTo(-halfL + 0.08, beltZ - 0.05);
  }
  // Curved rear bumper
  bodyShape.quadraticCurveTo(-halfL - 0.02, clearance + 0.12, -halfL + 0.16, clearance);

  const bodyGeo = extrudeSideProfile(bodyShape, width, 0.09, 0.14, 2);
  g.add(new THREE.Mesh(bodyGeo, m.body));

  // Tapered beveled cabin / wraparound tinted glass greenhouse
  const glassShape = new THREE.Shape();
  const cowlZ = beltZ - 0.03;
  const gTopZ = roofZ - 0.06;
  glassShape.moveTo(roofRearY - (pickupBed ? 0.06 : fastback ? 0.55 : 0.28), cowlZ);
  glassShape.lineTo(hoodY - 0.06, cowlZ);
  glassShape.lineTo(windshieldTopY + 0.02, gTopZ);
  glassShape.lineTo(roofRearY - 0.02, gTopZ);
  glassShape.closePath();

  const glassGeo = extrudeSideProfile(glassShape, width * 0.86, 0.04, 0.06, 1);
  g.add(new THREE.Mesh(glassGeo, m.glass));

  // Dark lower aero rocker skirt + dark grille intake
  addRoundedPart(g, width * 0.98, length * 0.88, 0.1, 0, 0, clearance - 0.03, 0.04, m.trim);
  addRoundedPart(g, width * 0.56, 0.08, 0.16, 0, halfL - 0.01, clearance + 0.09, 0.03, m.trim);

  // Side mirrors (iconic Google Maps top-down cue)
  const mirrorY = hoodY - 0.18;
  const mirrorX = width * 0.53;
  addRoundedPart(g, 0.16, 0.11, 0.09, -mirrorX, mirrorY, beltZ - 0.02, 0.03, m.body);
  addRoundedPart(g, 0.16, 0.11, 0.09, mirrorX, mirrorY, beltZ - 0.02, 0.03, m.body);

  if (pickupBed) {
    // Dark bed liner inset
    addRoundedPart(
      g,
      width * 0.78,
      halfL + roofRearY - 0.3,
      0.08,
      0,
      (-halfL + roofRearY) / 2 - 0.05,
      beltZ + 0.01,
      0.02,
      m.trim,
    );
  }

  if (roofRails) {
    const railLen = Math.max(1.2, windshieldTopY - roofRearY - 0.25);
    const railCenterY = (windshieldTopY + roofRearY) / 2;
    addRoundedPart(g, 0.07, railLen, 0.06, -width * 0.31, railCenterY, roofZ + 0.04, 0.02, m.alloy);
    addRoundedPart(g, 0.07, railLen, 0.06, width * 0.31, railCenterY, roofZ + 0.04, 0.02, m.alloy);
  }

  if (rearWing) {
    addRoundedPart(g, width * 0.86, 0.22, 0.05, 0, -halfL + 0.22, beltZ + 0.1, 0.02, m.body);
    addRoundedPart(g, 0.08, 0.12, 0.12, -width * 0.28, -halfL + 0.22, beltZ - 0.02, 0.02, m.trim);
    addRoundedPart(g, 0.08, 0.12, 0.12, width * 0.28, -halfL + 0.22, beltZ - 0.02, 0.02, m.trim);
  }

  // Swept wrap-around LED headlights (+Y) and taillights (-Y)
  addRoundedPart(
    g,
    0.3,
    0.14,
    0.11,
    -width * 0.33,
    halfL - 0.08,
    clearance + 0.22,
    0.03,
    m.headlight,
  );
  addRoundedPart(
    g,
    0.3,
    0.14,
    0.11,
    width * 0.33,
    halfL - 0.08,
    clearance + 0.22,
    0.03,
    m.headlight,
  );
  addRoundedPart(
    g,
    0.34,
    0.1,
    0.1,
    -width * 0.31,
    -halfL + 0.05,
    clearance + 0.34,
    0.03,
    m.taillight,
  );
  addRoundedPart(
    g,
    0.34,
    0.1,
    0.1,
    width * 0.31,
    -halfL + 0.05,
    clearance + 0.34,
    0.03,
    m.taillight,
  );

  // 4 alloy wheels
  const wx = width * 0.45;
  const wy = length * 0.31;
  addWheel(g, wheelR, 0.22, -wx, wy, m);
  addWheel(g, wheelR, 0.22, wx, wy, m);
  addWheel(g, wheelR, 0.22, -wx, -wy, m);
  addWheel(g, wheelR, 0.22, wx, -wy, m);

  return g;
}

/** Build a sculpted Google Maps style Scooter or Motorbike. */
function buildBike({ isScooter }) {
  const g = new THREE.Group();
  const m = makeMaterials();
  const wheelR = isScooter ? 0.24 : 0.32;
  const length = isScooter ? 1.86 : 2.12;

  addShadowOval(g, 0.85, length, m.shadow);

  // Inline rubber + alloy wheels
  addWheel(g, wheelR, 0.14, 0, length * 0.34, m);
  addWheel(g, wheelR, 0.16, 0, -length * 0.34, m);

  if (isScooter) {
    // Rear rounded painted fairing shell
    addRoundedPart(g, 0.46, 0.85, 0.36, 0, -0.32, wheelR * 0.72, 0.12, m.body);
    // Step-through floorboard
    addRoundedPart(g, 0.38, 0.56, 0.1, 0, 0.14, wheelR * 0.65, 0.04, m.trim);
    // Sculpted front leg shield & apron
    const apron = new THREE.Shape();
    apron.moveTo(0.28, wheelR * 0.7);
    apron.lineTo(0.55, wheelR * 0.7);
    apron.quadraticCurveTo(0.68, wheelR * 1.4, 0.46, 1.05);
    apron.lineTo(0.25, 1.02);
    apron.closePath();
    g.add(new THREE.Mesh(extrudeSideProfile(apron, 0.42, 0.06, 0.08, 1), m.body));
    // Plush dark saddle seat
    addRoundedPart(g, 0.32, 0.7, 0.14, 0, -0.22, wheelR * 0.72 + 0.34, 0.06, m.trim);
    // Flyscreen + handlebar pod
    addRoundedPart(g, 0.64, 0.12, 0.08, 0, 0.4, 1.06, 0.03, m.trim);
    addRoundedPart(g, 0.26, 0.08, 0.2, 0, 0.43, 1.08, 0.03, m.glass);
    // Headlamp & taillight
    addRoundedPart(g, 0.18, 0.1, 0.14, 0, 0.56, 0.82, 0.04, m.headlight);
    addRoundedPart(g, 0.18, 0.08, 0.1, 0, -0.74, 0.62, 0.03, m.taillight);
  } else {
    // Motorbike chassis & belly pan
    addRoundedPart(g, 0.36, 1.15, 0.34, 0, -0.05, wheelR * 0.9, 0.08, m.trim);
    // Teardrop painted fuel tank
    addRoundedPart(g, 0.42, 0.54, 0.28, 0, 0.18, wheelR * 0.95 + 0.26, 0.1, m.body);
    // Tail cowl (paintable)
    addRoundedPart(g, 0.32, 0.46, 0.16, 0, -0.45, wheelR * 0.95 + 0.28, 0.06, m.body);
    // Rider dual seat
    addRoundedPart(g, 0.28, 0.62, 0.13, 0, -0.22, wheelR * 0.95 + 0.38, 0.05, m.trim);
    // Front fork + tinted sport windscreen + fairing cowl
    addRoundedPart(g, 0.32, 0.26, 0.32, 0, 0.52, wheelR * 1.25, 0.07, m.body);
    addRoundedPart(g, 0.26, 0.18, 0.26, 0, 0.55, wheelR * 1.25 + 0.26, 0.05, m.glass);
    // Clip-on handlebars
    addRoundedPart(g, 0.72, 0.09, 0.07, 0, 0.44, wheelR * 1.25 + 0.32, 0.03, m.trim);
    // Exhaust pipe
    addRoundedPart(g, 0.1, 0.72, 0.11, 0.21, -0.38, wheelR * 0.75, 0.04, m.alloy);
    // Headlight & taillight
    addRoundedPart(g, 0.22, 0.09, 0.14, 0, 0.65, wheelR * 1.4, 0.04, m.headlight);
    addRoundedPart(g, 0.16, 0.08, 0.09, 0, -0.7, wheelR * 1.35 + 0.22, 0.03, m.taillight);
  }

  return g;
}

const MODELS = {
  hatch: () =>
    buildCar({
      width: 1.76,
      length: 3.85,
      beltZ: 0.74,
      roofZ: 1.32,
      hoodY: 0.9,
      windshieldTopY: 0.36,
      roofRearY: -1.12,
      trunkY: -1.62,
      wheelR: 0.32,
      clearance: 0.16,
    }),
  sedan: () =>
    buildCar({
      width: 1.84,
      length: 4.5,
      beltZ: 0.72,
      roofZ: 1.28,
      hoodY: 0.95,
      windshieldTopY: 0.35,
      roofRearY: -0.78,
      trunkY: -1.45,
      wheelR: 0.33,
      clearance: 0.16,
    }),
  suv: () =>
    buildCar({
      width: 1.92,
      length: 4.45,
      beltZ: 0.86,
      roofZ: 1.54,
      hoodY: 0.95,
      windshieldTopY: 0.42,
      roofRearY: -1.52,
      trunkY: -1.96,
      wheelR: 0.38,
      clearance: 0.22,
      roofRails: true,
    }),
  pickup: () =>
    buildCar({
      width: 1.98,
      length: 5.05,
      beltZ: 0.9,
      roofZ: 1.58,
      hoodY: 1.15,
      windshieldTopY: 0.68,
      roofRearY: -0.45,
      trunkY: -2.25,
      wheelR: 0.4,
      clearance: 0.24,
      pickupBed: true,
    }),
  sport: () =>
    buildCar({
      width: 1.92,
      length: 4.4,
      beltZ: 0.64,
      roofZ: 1.12,
      hoodY: 0.78,
      windshieldTopY: 0.15,
      roofRearY: -0.75,
      trunkY: -1.78,
      wheelR: 0.32,
      clearance: 0.13,
      fastback: true,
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
