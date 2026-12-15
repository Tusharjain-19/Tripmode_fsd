import { useEffect, useRef, useState } from "react";
import {
  AVATARS,
  COLOURS,
  DEFAULT_AVATAR,
  getAvatar,
  getColourName,
  type AvatarId,
} from "@/lib/avatars";
import { hapticTap } from "@/lib/native";
import { cn } from "@/lib/utils";
import { Button, Icon } from "./UI";

function LiveAvatarPreview3D({ avatarId, colour }: { avatarId: AvatarId; colour: string }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<{
    ready: boolean;
    swapModel: (nextAvatar: AvatarId, nextColour: string) => void;
    nudgeYaw: (deltaRad: number) => void;
  } | null>(null);
  const dragRef = useRef<{ active: boolean; lastX: number }>({ active: false, lastX: 0 });
  const latestRef = useRef({ avatarId, colour });
  latestRef.current = { avatarId, colour };

  // Mount ONE WebGLRenderer for the open modal and clean it up with forceContextLoss() on close
  useEffect(() => {
    const container = hostRef.current;
    if (!container) return;

    let disposed = false;
    let rafId = 0;
    let cleanup: (() => void) | null = null;

    void (async () => {
      const THREE = await import("three");
      const { RoomEnvironment } =
        await import("three/examples/jsm/environments/RoomEnvironment.js");
      const SkeletonUtils = await import("three/examples/jsm/utils/SkeletonUtils.js");
      const {
        buildPuckMesh,
        createContactShadowTexture,
        loadVehicleTemplate,
        upgradeVehicleMaterials,
      } = await import("./map/vehiclePbr");
      if (disposed || !container) return;

      const width = container.clientWidth || 260;
      const height = container.clientHeight || 160;
      const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(width, height);
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.12;
      container.innerHTML = "";
      container.appendChild(renderer.domElement);

      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(35, width / height, 0.1, 50);
      camera.position.set(3.2, -3.7, 2.15);
      camera.up.set(0, 0, 1);
      camera.lookAt(0, 0, 0.42);

      let envRT: import("three").WebGLRenderTarget | null = null;
      const isCoarsePointer =
        typeof window !== "undefined" &&
        (window.matchMedia?.("(pointer: coarse)").matches ?? false);
      if (!isCoarsePointer) {
        try {
          const pmrem = new THREE.PMREMGenerator(renderer);
          envRT = pmrem.fromScene(new RoomEnvironment(), 0.04);
          scene.environment = envRT.texture;
          pmrem.dispose();
        } catch {
          // Fallback cleanly to direct lighting
        }
      }

      scene.add(new THREE.HemisphereLight(0xf8fbff, 0x6f7680, 1.0));
      const keyLight = new THREE.DirectionalLight(0xfffdf8, 1.45);
      keyLight.position.set(4, -5, 6);
      scene.add(keyLight);
      const rimLight = new THREE.DirectionalLight(0xdbeafe, 0.65);
      rimLight.position.set(-4, 5, 3);
      scene.add(rimLight);

      // Google Maps blue status ring + soft elliptical contact shadow
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(1.48, 1.66, 56),
        new THREE.MeshBasicMaterial({
          color: 0x1a73e8,
          side: THREE.DoubleSide,
          transparent: true,
          opacity: 0.85,
        }),
      );
      ring.position.z = 0.008;
      scene.add(ring);

      const shadowTex = createContactShadowTexture();
      const shadowPlane = new THREE.Mesh(
        new THREE.PlaneGeometry(1.75, 2.8),
        new THREE.MeshBasicMaterial({
          map: shadowTex,
          transparent: true,
          opacity: 0.88,
          depthWrite: false,
        }),
      );
      shadowPlane.position.z = 0.012;

      const pivot = new THREE.Group();
      pivot.add(shadowPlane);
      const modelSlot = new THREE.Group();
      pivot.add(modelSlot);
      scene.add(pivot);

      let activeSwapKey = "";
      let userYawOffset = -0.35;

      const clearSlot = () => {
        while (modelSlot.children.length > 0) {
          const child = modelSlot.children[modelSlot.children.length - 1]!;
          modelSlot.remove(child);
          child.traverse((obj) => {
            const m = obj as import("three").Mesh;
            if (m.geometry) m.geometry.dispose();
            if (Array.isArray(m.material)) m.material.forEach((x) => x.dispose());
            else if (m.material) m.material.dispose();
          });
        }
      };

      const swapModel = (nextAvatar: AvatarId, nextColour: string) => {
        const key = `${nextAvatar}:${nextColour}`;
        if (activeSwapKey === key) return;
        activeSwapKey = key;
        const def = getAvatar(nextAvatar);
        const isBike = def.vehicleType === "bike";
        shadowPlane.scale.set(isBike ? 0.55 : 1, nextAvatar === "puck" ? 0.65 : 1, 1);

        clearSlot();

        if (!def.modelUrl) {
          const { root } = buildPuckMesh(nextColour);
          root.position.z = 0.04;
          modelSlot.add(root);
          return;
        }

        void loadVehicleTemplate(def.modelUrl).then((template) => {
          if (disposed || !template || activeSwapKey !== key) return;
          const model = SkeletonUtils.clone(template);
          const scale = def.vehicleType === "bike" ? 1.18 : 2.75 / Math.max(1.5, def.lengthMeters);
          model.scale.setScalar(scale);
          upgradeVehicleMaterials(model, nextColour, true);
          modelSlot.add(model);
        });
      };

      stageRef.current = {
        ready: true,
        swapModel,
        nudgeYaw: (deltaRad) => {
          userYawOffset += deltaRad;
        },
      };

      // Load initially selected avatar
      swapModel(latestRef.current.avatarId, latestRef.current.colour);

      let lastTs = performance.now();
      const renderLoop = (now: number) => {
        if (disposed) return;
        const dt = Math.min(0.05, (now - lastTs) / 1000);
        lastTs = now;
        if (!dragRef.current.active) {
          userYawOffset += dt * ((Math.PI * 2) / 11);
        }
        pivot.rotation.z = userYawOffset;
        renderer.render(scene, camera);
        rafId = requestAnimationFrame(renderLoop);
      };
      rafId = requestAnimationFrame(renderLoop);

      cleanup = () => {
        stageRef.current = null;
        cancelAnimationFrame(rafId);
        clearSlot();
        scene.traverse((obj) => {
          const m = obj as import("three").Mesh;
          if (m.geometry) m.geometry.dispose();
          if (Array.isArray(m.material)) m.material.forEach((x) => x.dispose());
          else if (m.material) m.material.dispose();
        });
        scene.environment = null;
        envRT?.dispose();
        shadowTex?.dispose();
        try {
          renderer.forceContextLoss();
        } catch {
          // ignore
        }
        renderer.dispose();
        container.innerHTML = "";
      };
    })();

    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      cleanup?.();
    };
  }, []);

  useEffect(() => {
    stageRef.current?.swapModel(avatarId, colour);
  }, [avatarId, colour]);

  return (
    <div
      ref={hostRef}
      onPointerDown={(e) => {
        dragRef.current = { active: true, lastX: e.clientX };
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        if (!dragRef.current.active) return;
        const dx = e.clientX - dragRef.current.lastX;
        dragRef.current.lastX = e.clientX;
        stageRef.current?.nudgeYaw(dx * 0.014);
      }}
      onPointerUp={() => {
        dragRef.current.active = false;
      }}
      onPointerCancel={() => {
        dragRef.current.active = false;
      }}
      className="h-[128px] sm:h-[160px] w-full flex items-center justify-center touch-pan-y cursor-grab active:cursor-grabbing"
      aria-label={`3D preview of ${getAvatar(avatarId).label}. Drag to rotate.`}
    />
  );
}

export function AvatarPicker({
  open,
  value,
  onDone,
  onClose,
}: {
  open: boolean;
  value: { avatarId: AvatarId; colour: string };
  onDone: (next: { avatarId: AvatarId; colour: string }) => void;
  onClose: () => void;
}) {
  const [avatarId, setAvatarId] = useState<AvatarId>(value.avatarId);
  const [colour, setColour] = useState<string>(value.colour);

  useEffect(() => {
    if (open) {
      setAvatarId(value.avatarId);
      setColour(value.colour);
    }
  }, [open, value.avatarId, value.colour]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
        const idx = AVATARS.findIndex((a) => a.id === avatarId);
        const nextIdx =
          e.key === "ArrowRight"
            ? (idx + 1) % AVATARS.length
            : (idx - 1 + AVATARS.length) % AVATARS.length;
        setAvatarId(AVATARS[nextIdx]!.id);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, avatarId, onClose]);

  if (!open) return null;

  const activeColour = avatarId === "puck" ? DEFAULT_AVATAR.colour : colour;

  return (
    <div
      className="fixed inset-0 z-[95] flex items-end sm:items-center justify-center bg-scrim p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Choose driving avatar"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[440px] max-h-[90dvh] flex flex-col overflow-hidden rounded-t-[20px] sm:rounded-[20px] bg-surface shadow-3"
      >
        {/* Pinned Header */}
        <div className="flex items-center justify-between px-5 pt-4 pb-3 border-b border-outline/60 shrink-0">
          <h2 className="text-[18px] sm:text-[20px] font-medium text-on-surface">
            Choose driving avatar
          </h2>
          <button
            type="button"
            aria-label="Close dialog"
            onClick={onClose}
            className="h-10 w-10 rounded-full bg-surface-dim flex items-center justify-center hover:bg-surface-variant cursor-pointer"
          >
            <Icon name="close" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto no-scrollbar px-5 py-3 space-y-3.5">
          {/* Live Rotating 3D Preview of Selected Avatar */}
          <div className="rounded-[16px] bg-surface-dim/70 py-1">
            <LiveAvatarPreview3D avatarId={avatarId} colour={activeColour} />
            <div className="text-center pb-2 text-[14px] font-medium text-on-surface">
              {getAvatar(avatarId).label}
            </div>
          </div>

          {/* Horizontal Snap Carousel of Pre-Rendered Thumbnails */}
          <div
            className="flex gap-2.5 overflow-x-auto snap-x snap-mandatory no-scrollbar py-1 px-1"
            role="listbox"
            aria-label="Driving avatars"
          >
            {AVATARS.map((av) => {
              const selected = av.id === avatarId;
              return (
                <button
                  key={av.id}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  onClick={() => {
                    void hapticTap("light");
                    setAvatarId(av.id);
                  }}
                  className={cn(
                    "snap-center shrink-0 flex flex-col items-center gap-1 rounded-[14px] p-2 w-20 border-2 transition-all cursor-pointer",
                    selected
                      ? "border-primary bg-primary-container/60 scale-105"
                      : "border-transparent bg-surface-dim hover:bg-surface-variant",
                  )}
                >
                  <img src={av.thumbUrl} alt={av.label} className="h-10 w-10 object-contain" />
                  <span className="text-[11px] font-medium truncate w-full text-center">
                    {av.label}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Colour Picker (8 swatches in 2x4; puck defaults to Sky blue) */}
          <div className="space-y-2 pb-1">
            <div className="flex items-baseline justify-between">
              <span className="text-[14px] font-medium text-on-surface">Colour</span>
              <span className="text-[12px] text-on-surface-muted">
                {getColourName(activeColour)}
              </span>
            </div>

            <div
              role="radiogroup"
              aria-label="Vehicle colour"
              className="grid grid-cols-4 gap-2.5 justify-items-center"
            >
              {(avatarId === "puck" ? [COLOURS[4]!] : COLOURS).map((c) => {
                const selected = activeColour.toLowerCase() === c.hex.toLowerCase();
                return (
                  <button
                    key={c.id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    aria-label={c.name}
                    onClick={() => {
                      void hapticTap("light");
                      setColour(c.hex);
                    }}
                    style={{ backgroundColor: c.hex }}
                    className={cn(
                      "h-9 w-9 sm:h-10 sm:w-10 rounded-full border cursor-pointer transition-transform",
                      selected
                        ? "ring-2 ring-offset-2 ring-primary scale-110 border-on-surface"
                        : "border-outline",
                    )}
                  />
                );
              })}
            </div>
          </div>
        </div>

        {/* Pinned Reset & Done Footer */}
        <div className="grid grid-cols-2 gap-3 px-5 pt-3 pb-[max(env(safe-area-inset-bottom),16px)] border-t border-outline/60 bg-surface shrink-0">
          <Button
            type="button"
            variant="tonal"
            onClick={() => {
              void hapticTap("light");
              setAvatarId(DEFAULT_AVATAR.avatarId);
              setColour(DEFAULT_AVATAR.colour);
            }}
            className="h-12 w-full"
          >
            Reset
          </Button>
          <button
            type="button"
            onClick={() => {
              void hapticTap("success");
              onDone({ avatarId, colour: activeColour });
              onClose();
            }}
            className="h-12 w-full rounded-full bg-primary text-on-primary font-semibold text-[15px] hover:bg-primary-hover active:scale-[0.98] cursor-pointer shadow-1"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
