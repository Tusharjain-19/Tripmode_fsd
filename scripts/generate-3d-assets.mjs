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
      roughness: 0.2,
      metalness: 0.18,
    }),
    trim: new THREE.MeshStandardMaterial({
      name: "Trim",
      color: 0x22262c,
      roughness: 0.68,
      metalness: 0.12,
    }),
    glass: new THREE.MeshStandardMaterial({
      name: "Glass",
      color: 0x162436,
      roughness: 0.06,
      metalness: 0.35,
    }),
    tyre: new THREE.MeshStandardMaterial({
      name: "Tyre",
      color: 0x17191d,
      roughness: 0.86,
      metalness: 0.05,
    }),
    alloy: new THREE.MeshStandardMaterial({
      name: "Alloy",
      color: 0xe8ecf1,
      roughness: 0.18,
      metalness: 0.82,
    }),
    headlight: new THREE.MeshStandardMaterial({
      name: "Light",
      color: 0xfffbe6,
      emissive: 0xffe9a3,
      emissiveIntensity: 0.75,
      roughness: 0.15,
    }),
    taillight: new THREE.MeshStandardMaterial({
      name: "TailLight",
      color: 0xf23b2f,
      emissive: 0xd93025,
      emissiveIntensity: 0.6,
      roughness: 0.2,
    }),
  };
}

/**
 * Extrude a 2D side-profile Shape (drawn in XY where +X = forward/+Y_world, +Y = up/+Z_world)
 * centered along the vehicle width, then rotate into Z-up (+Y forward) space and apply
 * gentle automotive planform/tumblehome contouring so bodies curve like real cars.
 */
function extrudeSideProfile(
  profilePts,
  width,
  {
    bevelThickness = 0.12,
    bevelSize = 0.08,
    bevelSegments = 3,
    curveSegments = 10,
    taperWidthAtEnds = 0.08,
    tumblehome = 0.06,
    minZForContour = 0.25,
    maxZForContour = 1.5,
  } = {},
) {
  const shape = new THREE.Shape();
  shape.moveTo(profilePts[0][0], profilePts[0][1]);
  for (let i = 1; i < profilePts.length; i++) {
    const pt = profilePts[i];
    if (pt.length === 4) {
      shape.quadraticCurveTo(pt[0], pt[1], pt[2], pt[3]);
    } else {
      shape.lineTo(pt[0], pt[1]);
    }
  }
  shape.closePath();

  const innerW = Math.max(0.06, width - bevelThickness * 2);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: innerW,
    bevelEnabled: true,
    bevelThickness,
    bevelSize,
    bevelSegments,
    curveSegments,
  });

  // Center extrusion along local Z, then map: localX (+fwd) -> +Y, localY (+up) -> +Z, localZ -> -X
  geo.translate(0, 0, -innerW / 2);
  geo.rotateY(Math.PI / 2);
  geo.rotateX(Math.PI / 2);

  // Subtle planform rounding (narrower at nose & tail, gentle cabin tumblehome)
  geo.computeBoundingBox();
  const bb = geo.boundingBox;
  const maxHalfY = Math.max(0.5, (bb.max.y - bb.min.y) / 2);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);

    const ny = Math.min(1, Math.abs(y) / maxHalfY);
    const endTaper = 1 - taperWidthAtEnds * Math.pow(ny, 2.4);
    const zNorm = Math.max(
      0,
      Math.min(1, (z - minZForContour) / Math.max(0.2, maxZForContour - minZForContour)),
    );
    const sideSlope = 1 - tumblehome * Math.pow(zNorm, 1.35);

    x *= endTaper * sideSlope;
    pos.setX(i, x);
  }
  geo.computeVertexNormals();
  return geo;
}

function makeRoundedBox(w, l, h, radius, { segs = 4, taperTopX = 1, taperTopY = 1 } = {}) {
  const geo = new THREE.BoxGeometry(w, l, h, segs, segs, segs);
  const pos = geo.attributes.position;
  const r = Math.max(0.008, Math.min(radius, w * 0.42, l * 0.42, h * 0.42));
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
    const t = Math.max(0, Math.min(1, (nz + h / 2) / h));
    nx *= 1 - (1 - taperTopX) * t;
    ny *= 1 - (1 - taperTopY) * t;
    pos.setXYZ(i, nx, ny, nz);
  }
  geo.computeVertexNormals();
  return geo;
}

function addPart(group, w, l, h, x, y, zBottom, radius, mat, opts = {}) {
  const mesh = new THREE.Mesh(makeRoundedBox(w, l, h, radius, opts), mat);
  mesh.position.set(x, y, zBottom + h / 2);
  group.add(mesh);
  return mesh;
}

/** Add realistic sculpted wheel: curved torus/lathe tyre + dark barrel + 5-spoke alloy rim + hub. */
function addWheel(group, radius, width, x, y, m, spokes = 5) {
  const sideSign = x >= 0 ? 1 : -1;
  const wg = new THREE.Group();
  wg.position.set(x, y, radius);

  // Curved sidewall tyre built from a cylinder core + rounded edge torus rings
  const coreGeo = new THREE.CylinderGeometry(radius * 0.98, radius * 0.98, width * 0.72, 16);
  coreGeo.rotateZ(Math.PI / 2);
  wg.add(new THREE.Mesh(coreGeo, m.tyre));

  const shoulderR = radius * 0.78;
  const tubeR = radius * 0.22;
  const treadGeo = new THREE.TorusGeometry(shoulderR, tubeR, 8, 16);
  treadGeo.rotateY(Math.PI / 2);
  const outerTread = new THREE.Mesh(treadGeo, m.tyre);
  outerTread.position.x = sideSign * (width * 0.18);
  wg.add(outerTread);

  const innerTread = new THREE.Mesh(treadGeo, m.tyre);
  innerTread.position.x = -sideSign * (width * 0.18);
  wg.add(innerTread);

  // Dark inner brake/wheel backing disc
  const backingGeo = new THREE.CylinderGeometry(radius * 0.62, radius * 0.62, width * 0.85, 14);
  backingGeo.rotateZ(Math.PI / 2);
  wg.add(new THREE.Mesh(backingGeo, m.trim));

  // Bright outer alloy lip ring
  const lipGeo = new THREE.TorusGeometry(radius * 0.57, radius * 0.055, 6, 16);
  lipGeo.rotateY(Math.PI / 2);
  const lip = new THREE.Mesh(lipGeo, m.alloy);
  lip.position.x = sideSign * (width * 0.41);
  wg.add(lip);

  // Spoke star
  const spokeLen = radius * 0.56;
  const spokeGeo = new THREE.BoxGeometry(0.035, spokeLen, radius * 0.09);
  for (let s = 0; s < spokes; s++) {
    const angle = (s / spokes) * Math.PI * 2;
    const spoke = new THREE.Mesh(spokeGeo, m.alloy);
    spoke.position.set(
      sideSign * (width * 0.4),
      Math.cos(angle) * (spokeLen * 0.45),
      Math.sin(angle) * (spokeLen * 0.45),
    );
    spoke.rotation.x = angle - Math.PI / 2;
    wg.add(spoke);
  }

  // Center cap
  const hubGeo = new THREE.CylinderGeometry(radius * 0.16, radius * 0.16, 0.05, 14);
  hubGeo.rotateZ(Math.PI / 2);
  const hub = new THREE.Mesh(hubGeo, m.alloy);
  hub.position.x = sideSign * (width * 0.42);
  wg.add(hub);

  group.add(wg);
}

/** Build a sculpted car from a true automotive side-profile spline + contoured greenhouse + wheel arches. */
function buildSculptedCar({
  width,
  length,
  wheelR,
  wheelBaseHalf,
  clearance,
  beltZ,
  roofZ,
  bodyProfile,
  glassProfile,
  roofCap,
  pillarFront,
  pillarRear,
  grilleW = width * 0.54,
  grilleH = 0.18,
  roofRails = false,
  sunroof = true,
  pickupBed = null,
  rearWing = false,
  sportDiffuser = false,
}) {
  const g = new THREE.Group();
  const m = makeMaterials();
  const halfL = length / 2;

  // 1. Sculpted main body hull (true curved profile)
  const hullGeo = extrudeSideProfile(bodyProfile, width, {
    bevelThickness: 0.11,
    bevelSize: 0.07,
    bevelSegments: 3,
    taperWidthAtEnds: 0.09,
    tumblehome: 0.08,
    minZForContour: clearance,
    maxZForContour: roofZ,
  });
  g.add(new THREE.Mesh(hullGeo, m.body));

  // 2. Sculpted dark under-chassis / rocker skirt (grounds the car visually)
  addPart(g, width * 0.88, length * 0.84, 0.09, 0, 0, clearance * 0.72, 0.03, m.trim, {
    segs: 4,
  });

  // 3. Dark wheel-arch backing wells so wheels sit inside recessed fenders
  const wxWell = width * 0.4;
  for (const wy of [wheelBaseHalf, -wheelBaseHalf]) {
    for (const side of [-1, 1]) {
      const wellGeo = new THREE.CylinderGeometry(wheelR * 1.18, wheelR * 1.18, 0.28, 20);
      wellGeo.rotateZ(Math.PI / 2);
      const well = new THREE.Mesh(wellGeo, m.trim);
      well.position.set(side * wxWell, wy, wheelR + 0.02);
      g.add(well);
    }
  }

  // 4. Sculpted wrap-around tinted glass cabin greenhouse
  const glassGeo = extrudeSideProfile(glassProfile, width * 0.86, {
    bevelThickness: 0.07,
    bevelSize: 0.045,
    bevelSegments: 3,
    taperWidthAtEnds: 0.14,
    tumblehome: 0.18,
    minZForContour: beltZ - 0.05,
    maxZForContour: roofZ,
  });
  g.add(new THREE.Mesh(glassGeo, m.glass));

  // 5. Painted roof cap + optional panoramic glass sunroof
  if (roofCap) {
    addPart(g, width * 0.73, roofCap.len, 0.085, 0, roofCap.y, roofZ - 0.065, 0.035, m.body, {
      segs: 6,
      taperTopX: 0.92,
      taperTopY: 0.9,
    });
    if (sunroof) {
      addPart(
        g,
        width * 0.48,
        roofCap.len * 0.48,
        0.025,
        0,
        roofCap.y + roofCap.len * 0.04,
        roofZ + 0.005,
        0.01,
        m.glass,
        { segs: 4 },
      );
    }
  }

  // 6. Crisp body-colored A & C pillars flanking the cabin so windshield/side glass read distinctly
  if (pillarFront) {
    for (const side of [-1, 1]) {
      const pMesh = new THREE.Mesh(
        makeRoundedBox(0.065, 0.09, pillarFront.len, 0.02, { segs: 3 }),
        m.body,
      );
      pMesh.position.set(side * (width * 0.375), pillarFront.y, pillarFront.z);
      pMesh.rotation.x = pillarFront.tilt;
      pMesh.rotation.y = side * -0.22;
      g.add(pMesh);
    }
  }
  if (pillarRear) {
    for (const side of [-1, 1]) {
      const pMesh = new THREE.Mesh(
        makeRoundedBox(0.075, 0.12, pillarRear.len, 0.02, { segs: 3 }),
        m.body,
      );
      pMesh.position.set(side * (width * 0.375), pillarRear.y, pillarRear.z);
      pMesh.rotation.x = pillarRear.tilt;
      pMesh.rotation.y = side * -0.2;
      g.add(pMesh);
    }
  }

  // 7. Aerodynamic side mirrors on stalks
  const mirrorY = pillarFront ? pillarFront.y - 0.06 : 0.35;
  for (const side of [-1, 1]) {
    addPart(g, 0.17, 0.11, 0.085, side * (width * 0.515), mirrorY, beltZ - 0.04, 0.035, m.body, {
      segs: 4,
      taperTopX: 0.85,
    });
  }

  // 8. Front grille, lower splitter, and rear bumper diffuser
  addPart(g, grilleW, 0.08, grilleH, 0, halfL - 0.005, clearance + 0.14, 0.03, m.trim, { segs: 4 });
  addPart(g, width * 0.82, 0.12, 0.075, 0, halfL - 0.03, clearance + 0.015, 0.025, m.trim, {
    segs: 4,
  });
  addPart(g, width * 0.78, 0.1, 0.1, 0, -halfL + 0.01, clearance + 0.03, 0.03, m.trim, { segs: 4 });

  if (sportDiffuser) {
    for (const sx of [-0.34, 0.34]) {
      const exGeo = new THREE.CylinderGeometry(0.055, 0.055, 0.14, 12);
      exGeo.rotateX(Math.PI / 2);
      const ex = new THREE.Mesh(exGeo, m.alloy);
      ex.position.set(sx, -halfL - 0.02, clearance + 0.08);
      g.add(ex);
    }
  }

  // 9. Recessed pickup bed liner + side rails
  if (pickupBed) {
    addPart(g, width * 0.78, pickupBed.len, 0.08, 0, pickupBed.y, beltZ - 0.04, 0.02, m.trim, {
      segs: 4,
    });
    for (const side of [-1, 1]) {
      addPart(
        g,
        0.055,
        pickupBed.len * 0.92,
        0.045,
        side * (width * 0.43),
        pickupBed.y,
        beltZ + 0.03,
        0.015,
        m.trim,
        { segs: 3 },
      );
    }
  }

  // 10. SUV roof rails
  if (roofRails && roofCap) {
    for (const side of [-1, 1]) {
      addPart(
        g,
        0.055,
        roofCap.len * 0.88,
        0.055,
        side * (width * 0.28),
        roofCap.y,
        roofZ + 0.015,
        0.02,
        m.alloy,
        { segs: 4 },
      );
    }
  }

  // 11. Sports rear GT wing on twin uprights
  if (rearWing) {
    addPart(g, width * 0.88, 0.23, 0.045, 0, -halfL + 0.24, beltZ + 0.18, 0.018, m.body, {
      segs: 4,
    });
    for (const side of [-1, 1]) {
      addPart(
        g,
        0.05,
        0.12,
        0.17,
        side * (width * 0.26),
        -halfL + 0.24,
        beltZ + 0.02,
        0.015,
        m.trim,
        {
          segs: 3,
        },
      );
    }
  }

  // 12. Swept wrap-around LED headlights (+Y) and LED tail-bar/taillights (-Y)
  for (const side of [-1, 1]) {
    addPart(
      g,
      0.34,
      0.13,
      0.095,
      side * (width * 0.34),
      halfL - 0.04,
      clearance + 0.24,
      0.03,
      m.headlight,
      { segs: 4 },
    );
    addPart(
      g,
      0.36,
      0.1,
      0.09,
      side * (width * 0.33),
      -halfL + 0.025,
      clearance + 0.34,
      0.025,
      m.taillight,
      { segs: 4 },
    );
  }
  // Subtle LED connecting tail strip
  addPart(g, width * 0.56, 0.06, 0.04, 0, -halfL + 0.015, clearance + 0.365, 0.015, m.taillight, {
    segs: 3,
  });

  // 13. 4 multi-part alloy wheels seated cleanly at Z = 0
  const wx = width * 0.465;
  addWheel(g, wheelR, 0.27, -wx, wheelBaseHalf, m);
  addWheel(g, wheelR, 0.27, wx, wheelBaseHalf, m);
  addWheel(g, wheelR, 0.27, -wx, -wheelBaseHalf, m);
  addWheel(g, wheelR, 0.27, wx, -wheelBaseHalf, m);

  return g;
}

/** Build a sculpted modern Scooter or Sport Motorbike with forks, handlebars, windscreen, and exhaust. */
function buildSculptedBike({ isScooter }) {
  const g = new THREE.Group();
  const m = makeMaterials();
  const wheelR = isScooter ? 0.24 : 0.33;
  const frontY = isScooter ? 0.62 : 0.74;
  const rearY = isScooter ? -0.62 : -0.74;

  // Front & rear multi-part wheels
  addWheel(g, wheelR, isScooter ? 0.14 : 0.16, 0, frontY, m, 6);
  addWheel(g, wheelR, isScooter ? 0.16 : 0.2, 0, rearY, m, 6);

  // Twin front fork tubes angled back toward headstock
  const forkLen = isScooter ? 0.58 : 0.72;
  const forkGeo = new THREE.CylinderGeometry(0.032, 0.028, forkLen, 10);
  for (const side of [-1, 1]) {
    const fork = new THREE.Mesh(forkGeo, isScooter ? m.alloy : m.alloy);
    fork.position.set(side * 0.095, frontY - 0.12, wheelR + forkLen * 0.4);
    fork.rotation.x = 0.36;
    g.add(fork);
  }

  // Front mudguard over front wheel
  const fenderGeo = new THREE.CylinderGeometry(
    wheelR + 0.05,
    wheelR + 0.05,
    0.17,
    16,
    1,
    true,
    -0.7,
    1.5,
  );
  fenderGeo.rotateZ(Math.PI / 2);
  const fender = new THREE.Mesh(fenderGeo, m.body);
  fender.position.set(0, frontY, wheelR);
  g.add(fender);

  if (isScooter) {
    // Sculpted rear cowl profile
    const rearCowl = extrudeSideProfile(
      [
        [-0.78, 0.3],
        [-0.84, 0.56],
        [-0.65, 0.72],
        [-0.08, 0.74],
        [0.08, 0.42],
        [-0.12, 0.22],
      ],
      0.5,
      { bevelThickness: 0.09, bevelSize: 0.06, bevelSegments: 3, taperWidthAtEnds: 0.15 },
    );
    g.add(new THREE.Mesh(rearCowl, m.body));

    // Step-through floorboard
    addPart(g, 0.42, 0.56, 0.09, 0, 0.16, 0.2, 0.035, m.trim, { segs: 4 });

    // Sculpted front apron & leg shield
    const frontShield = extrudeSideProfile(
      [
        [0.24, 0.24],
        [0.34, 0.95],
        [0.44, 1.05],
        [0.56, 0.82],
        [0.62, 0.42],
        [0.44, 0.22],
      ],
      0.44,
      { bevelThickness: 0.08, bevelSize: 0.05, bevelSegments: 3, taperWidthAtEnds: 0.18 },
    );
    g.add(new THREE.Mesh(frontShield, m.body));

    // Stepped saddle seat
    addPart(g, 0.34, 0.72, 0.14, 0, -0.28, 0.68, 0.06, m.trim, { segs: 5 });

    // Handlebar + grips + windscreen + mirrors
    addPart(g, 0.68, 0.08, 0.06, 0, 0.36, 1.02, 0.025, m.trim, { segs: 4 });
    addPart(g, 0.32, 0.07, 0.26, 0, 0.42, 1.05, 0.025, m.glass, { segs: 4 });
    for (const side of [-1, 1]) {
      addPart(g, 0.11, 0.07, 0.06, side * 0.26, 0.38, 1.13, 0.02, m.trim, { segs: 3 });
    }

    // Chrome exhaust on right
    const exGeo = new THREE.CylinderGeometry(0.048, 0.042, 0.54, 12);
    exGeo.rotateX(Math.PI / 2 - 0.15);
    const ex = new THREE.Mesh(exGeo, m.alloy);
    ex.position.set(0.22, -0.42, 0.3);
    g.add(ex);

    // Headlamp & tail light
    addPart(g, 0.19, 0.1, 0.14, 0, 0.56, 0.82, 0.04, m.headlight, { segs: 4 });
    addPart(g, 0.2, 0.08, 0.1, 0, -0.82, 0.56, 0.03, m.taillight, { segs: 4 });
  } else {
    // Dark engine & chassis belly
    addPart(g, 0.34, 0.82, 0.36, 0, -0.02, 0.28, 0.08, m.trim, { segs: 5 });

    // Sculpted sportbike fuel tank + front nose fairing + swept tail cowl
    const tankFairing = extrudeSideProfile(
      [
        [-0.08, 0.64],
        [-0.02, 0.9],
        [0.24, 0.96],
        [0.44, 0.88],
        [0.64, 0.78],
        [0.62, 0.56],
        [0.16, 0.54],
      ],
      0.44,
      { bevelThickness: 0.08, bevelSize: 0.055, bevelSegments: 3, taperWidthAtEnds: 0.2 },
    );
    g.add(new THREE.Mesh(tankFairing, m.body));

    // Swept tail cowl
    const tailCowl = extrudeSideProfile(
      [
        [-0.84, 0.84],
        [-0.78, 0.94],
        [-0.36, 0.84],
        [-0.24, 0.66],
        [-0.58, 0.68],
      ],
      0.32,
      { bevelThickness: 0.05, bevelSize: 0.04, bevelSegments: 3, taperWidthAtEnds: 0.25 },
    );
    g.add(new THREE.Mesh(tailCowl, m.body));

    // Sport rider saddle
    addPart(g, 0.28, 0.52, 0.11, 0, -0.26, 0.68, 0.045, m.trim, { segs: 4 });

    // Tinted aero bubble windscreen + clip-on handlebars + mirrors
    addPart(g, 0.28, 0.24, 0.2, 0, 0.5, 0.86, 0.04, m.glass, { segs: 4 });
    addPart(g, 0.72, 0.07, 0.055, 0, 0.42, 0.88, 0.02, m.trim, { segs: 3 });
    for (const side of [-1, 1]) {
      addPart(g, 0.12, 0.07, 0.055, side * 0.28, 0.48, 1.0, 0.02, m.trim, { segs: 3 });
    }

    // Swept chrome sport muffler
    const exGeo = new THREE.CylinderGeometry(0.052, 0.04, 0.64, 12);
    exGeo.rotateX(Math.PI / 2 - 0.26);
    const ex = new THREE.Mesh(exGeo, m.alloy);
    ex.position.set(0.21, -0.44, 0.44);
    g.add(ex);

    // Twin/split sport headlamp & LED tail
    addPart(g, 0.24, 0.1, 0.12, 0, 0.64, 0.72, 0.035, m.headlight, { segs: 4 });
    addPart(g, 0.18, 0.08, 0.08, 0, -0.82, 0.82, 0.025, m.taillight, { segs: 3 });
  }

  return g;
}

const MODELS = {
  hatch: () =>
    buildSculptedCar({
      width: 1.84,
      length: 3.88,
      wheelR: 0.34,
      wheelBaseHalf: 1.22,
      clearance: 0.16,
      beltZ: 0.78,
      roofZ: 1.4,
      bodyProfile: [
        [-1.82, 0.22],
        [-1.88, 0.68],
        [-1.7, 0.86],
        [-1.34, 1.32],
        [-0.36, 1.36],
        [0.62, 1.32],
        [1.18, 0.86],
        [1.82, 0.7],
        [1.88, 0.24],
      ],
      glassProfile: [
        [-1.56, 0.82],
        [-1.26, 1.28],
        [-0.34, 1.33],
        [0.54, 1.28],
        [1.06, 0.82],
      ],
      roofCap: { y: -0.36, len: 1.78 },
      pillarFront: { y: 0.84, z: 1.07, len: 0.56, tilt: -0.78 },
      pillarRear: { y: -1.44, z: 1.06, len: 0.5, tilt: 0.52 },
    }),

  sedan: () =>
    buildSculptedCar({
      width: 1.88,
      length: 4.46,
      wheelR: 0.35,
      wheelBaseHalf: 1.38,
      clearance: 0.15,
      beltZ: 0.77,
      roofZ: 1.34,
      bodyProfile: [
        [-2.14, 0.2],
        [-2.18, 0.72],
        [-1.68, 0.84],
        [-1.12, 1.28],
        [-0.2, 1.32],
        [0.52, 1.27],
        [1.16, 0.84],
        [2.12, 0.68],
        [2.18, 0.22],
      ],
      glassProfile: [
        [-1.44, 0.8],
        [-1.02, 1.24],
        [-0.18, 1.29],
        [0.44, 1.24],
        [1.02, 0.8],
      ],
      roofCap: { y: -0.26, len: 1.48 },
      pillarFront: { y: 0.76, z: 1.04, len: 0.58, tilt: -0.82 },
      pillarRear: { y: -1.24, z: 1.03, len: 0.55, tilt: 0.76 },
    }),

  suv: () =>
    buildSculptedCar({
      width: 1.98,
      length: 4.5,
      wheelR: 0.4,
      wheelBaseHalf: 1.4,
      clearance: 0.22,
      beltZ: 0.92,
      roofZ: 1.64,
      roofRails: true,
      bodyProfile: [
        [-2.15, 0.28],
        [-2.2, 0.86],
        [-2.02, 1.04],
        [-1.72, 1.56],
        [-0.36, 1.6],
        [0.7, 1.54],
        [1.24, 0.98],
        [2.12, 0.88],
        [2.18, 0.3],
      ],
      glassProfile: [
        [-1.9, 0.96],
        [-1.64, 1.5],
        [-0.34, 1.56],
        [0.62, 1.5],
        [1.12, 0.94],
      ],
      roofCap: { y: -0.48, len: 2.18 },
      pillarFront: { y: 0.9, z: 1.24, len: 0.62, tilt: -0.7 },
      pillarRear: { y: -1.82, z: 1.26, len: 0.56, tilt: 0.42 },
      grilleW: 1.15,
      grilleH: 0.26,
    }),

  pickup: () =>
    buildSculptedCar({
      width: 2.02,
      length: 4.98,
      wheelR: 0.42,
      wheelBaseHalf: 1.54,
      clearance: 0.24,
      beltZ: 0.96,
      roofZ: 1.66,
      sunroof: false,
      bodyProfile: [
        [-2.38, 0.32],
        [-2.42, 0.94],
        [-0.58, 0.96],
        [-0.38, 1.58],
        [0.72, 1.56],
        [1.26, 1.02],
        [2.36, 0.94],
        [2.42, 0.34],
      ],
      glassProfile: [
        [-0.46, 0.98],
        [-0.36, 1.52],
        [0.64, 1.51],
        [1.14, 0.98],
      ],
      roofCap: { y: 0.18, len: 1.04 },
      pillarFront: { y: 0.92, z: 1.26, len: 0.6, tilt: -0.68 },
      pillarRear: { y: -0.4, z: 1.27, len: 0.54, tilt: 0.2 },
      pickupBed: { y: -1.46, len: 1.72 },
      grilleW: 1.24,
      grilleH: 0.3,
    }),

  sport: () =>
    buildSculptedCar({
      width: 1.98,
      length: 4.38,
      wheelR: 0.34,
      wheelBaseHalf: 1.36,
      clearance: 0.13,
      beltZ: 0.68,
      roofZ: 1.18,
      rearWing: true,
      sportDiffuser: true,
      bodyProfile: [
        [-2.1, 0.18],
        [-2.14, 0.68],
        [-1.54, 0.78],
        [-0.9, 1.13],
        [-0.12, 1.16],
        [0.44, 1.1],
        [1.14, 0.74],
        [2.12, 0.54],
        [2.16, 0.18],
      ],
      glassProfile: [
        [-1.34, 0.72],
        [-0.84, 1.09],
        [-0.12, 1.13],
        [0.36, 1.08],
        [1.0, 0.71],
      ],
      roofCap: { y: -0.24, len: 1.12 },
      pillarFront: { y: 0.7, z: 0.9, len: 0.54, tilt: -0.92 },
      pillarRear: { y: -1.12, z: 0.9, len: 0.52, tilt: 0.9 },
      grilleW: 1.18,
      grilleH: 0.14,
    }),

  scooter: () => buildSculptedBike({ isScooter: true }),
  motorbike: () => buildSculptedBike({ isScooter: false }),
};

/** Isometric / 3/4 crisp SVG thumbnail matching each sculpted vehicle silhouette. */
function makeThumbSvg(id) {
  const isBike = id === "scooter" || id === "motorbike";
  if (id === "puck") {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120">
  <defs>
    <radialGradient id="halo" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="#1A73E8" stop-opacity="0.22"/>
      <stop offset="100%" stop-color="#1A73E8" stop-opacity="0.04"/>
    </radialGradient>
  </defs>
  <circle cx="60" cy="60" r="46" fill="url(#halo)" stroke="#FFFFFF" stroke-width="4"/>
  <path d="M60 22L88 82L60 68V22Z" fill="#1765CC"/>
  <path d="M60 22L32 82L60 68V22Z" fill="#1A73E8"/>
</svg>`;
  }
  if (isBike) {
    const fairing =
      id === "scooter"
        ? `<path d="M30 74C30 58 42 54 58 54L68 38C74 36 82 44 82 64L74 74Z" fill="#1A73E8"/><path d="M67 30L76 28L79 40L69 40Z" fill="#90CAF9" opacity="0.85"/>`
        : `<path d="M24 62L46 60L62 46L82 48L88 64L52 68Z" fill="#1A73E8"/><path d="M68 42L80 42L84 50L70 50Z" fill="#1E2B37"/>`;
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120">
  <ellipse cx="60" cy="94" rx="34" ry="7" fill="#202124" fill-opacity="0.18"/>
  <circle cx="34" cy="76" r="14" fill="#1A1D21"/>
  <circle cx="34" cy="76" r="7.5" fill="#E8EAED"/>
  <circle cx="86" cy="76" r="14" fill="#1A1D21"/>
  <circle cx="86" cy="76" r="7.5" fill="#E8EAED"/>
  ${fairing}
  <rect x="40" y="52" width="24" height="6" rx="3" fill="#262A30"/>
</svg>`;
  }
  const bodyPath =
    id === "suv"
      ? "M16 76C16 62 20 50 32 48L42 30H86C94 30 100 40 102 54C106 58 106 72 100 76Z"
      : id === "pickup"
        ? "M14 74L16 54H54L59 32H84L92 50C102 52 106 62 104 74Z"
        : id === "sport"
          ? "M14 76C16 64 26 54 42 50L55 37H76C88 37 98 48 106 60C108 68 104 76 98 76Z"
          : id === "hatch"
            ? "M18 76C18 62 22 52 32 50L42 34H80C88 34 98 46 102 58C104 68 100 76 94 76Z"
            : "M14 76C16 62 22 52 34 50L45 34H74C86 34 94 46 104 56C106 66 102 76 96 76Z";
  const glassPath =
    id === "suv"
      ? "M40 48L46 34H84L90 48Z"
      : id === "pickup"
        ? "M60 50L64 36H81L87 50Z"
        : id === "sport"
          ? "M47 50L58 40H75L85 50Z"
          : "M42 50L49 37H76L85 50Z";
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120">
  <ellipse cx="60" cy="88" rx="45" ry="8" fill="#202124" fill-opacity="0.18"/>
  <path d="${bodyPath}" fill="#1A73E8"/>
  <path d="${glassPath}" fill="#182636"/>
  <circle cx="36" cy="76" r="11" fill="#1A1D21"/>
  <circle cx="36" cy="76" r="5.5" fill="#E8EAED"/>
  <circle cx="84" cy="76" r="11" fill="#1A1D21"/>
  <circle cx="84" cy="76" r="5.5" fill="#E8EAED"/>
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
console.log("Generated all sculpted 3D models & SVG thumbnails!");
