import { useEffect, useRef, useState } from "react";
import {
  AVATARS,
  COLOURS,
  DEFAULT_AVATAR,
  getAvatar,
  getColourName,
  type AvatarId,
} from "@/lib/avatars";
import { cn } from "@/lib/utils";
import { Button, Icon } from "./UI";

function LiveAvatarPreview3D({ avatarId, colour }: { avatarId: AvatarId; colour: string }) {
  const hostRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const container = hostRef.current;
    if (!container) return;

    let disposed = false;
    let rafId = 0;
    let cleanup: (() => void) | null = null;

    const def = getAvatar(avatarId);

    void (async () => {
      const THREE = await import("three");
      const { GLTFLoader } = await import("three/examples/jsm/loaders/GLTFLoader.js");
      if (disposed || !container) return;

      const width = container.clientWidth || 220;
      const height = container.clientHeight || 150;
      const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(width, height);
      container.innerHTML = "";
      container.appendChild(renderer.domElement);

      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(36, width / height, 0.1, 50);
      camera.position.set(3.4, -3.8, 2.4);
      camera.up.set(0, 0, 1);
      camera.lookAt(0, 0, 0.45);

      scene.add(new THREE.HemisphereLight(0xf8fbff, 0x80868b, 0.95));
      const keyLight = new THREE.DirectionalLight(0xffffff, 1.25);
      keyLight.position.set(4, -5, 6);
      scene.add(keyLight);
      const rimLight = new THREE.DirectionalLight(0xe8f0fe, 0.45);
      rimLight.position.set(-4, 5, 3);
      scene.add(rimLight);

      // Google Maps primary blue halo ring + subtle contact shadow
      const ringGeo = new THREE.RingGeometry(1.45, 1.65, 48);
      const ringMat = new THREE.MeshBasicMaterial({
        color: 0x1a73e8,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.85,
      });
      const ring = new THREE.Mesh(ringGeo, ringMat);
      ring.position.z = 0.01;
      scene.add(ring);

      const pivot = new THREE.Group();
      scene.add(pivot);

      if (!def.modelUrl) {
        // Beveled Google Maps 3D navigation puck
        const disc = new THREE.Mesh(
          new THREE.CylinderGeometry(1.08, 1.12, 0.12, 32),
          new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.25, metalness: 0.08 }),
        );
        disc.rotation.x = Math.PI / 2;
        disc.position.z = 0.07;
        pivot.add(disc);

        const shape = new THREE.Shape();
        shape.moveTo(0, 0.72);
        shape.lineTo(0.52, -0.44);
        shape.lineTo(0, -0.2);
        shape.lineTo(-0.52, -0.44);
        shape.closePath();
        const arrow = new THREE.Mesh(
          new THREE.ExtrudeGeometry(shape, {
            depth: 0.14,
            bevelEnabled: true,
            bevelThickness: 0.045,
            bevelSize: 0.04,
            bevelSegments: 2,
          }),
          new THREE.MeshStandardMaterial({
            color: new THREE.Color(colour),
            roughness: 0.22,
            metalness: 0.14,
          }),
        );
        arrow.position.z = 0.15;
        pivot.add(arrow);
      } else {
        const loader = new GLTFLoader();
        try {
          const gltf = await loader.loadAsync(def.modelUrl);
          if (disposed) return;
          const model = gltf.scene;
          const scale = 2.6 / Math.max(1.5, def.lengthMeters);
          model.scale.setScalar(scale);
          model.traverse((obj) => {
            if ((obj as { isMesh?: boolean }).isMesh) {
              const mesh = obj as import("three").Mesh;
              const mat = mesh.material as import("three").MeshStandardMaterial;
              if (mat && mat.name === "Body") {
                const cloned = mat.clone();
                cloned.color.set(colour);
                mesh.material = cloned;
              }
            }
          });
          pivot.add(model);
        } catch {
          // ignore if aborted
        }
      }

      const start = performance.now();
      const renderLoop = (now: number) => {
        if (disposed) return;
        // 12 seconds per 360 degree turntable rotation
        pivot.rotation.z = ((now - start) / 12000) * Math.PI * 2;
        renderer.render(scene, camera);
        rafId = requestAnimationFrame(renderLoop);
      };
      rafId = requestAnimationFrame(renderLoop);

      cleanup = () => {
        cancelAnimationFrame(rafId);
        scene.traverse((obj) => {
          const m = obj as import("three").Mesh;
          if (m.geometry) m.geometry.dispose();
          if (Array.isArray(m.material)) m.material.forEach((x) => x.dispose());
          else if (m.material) m.material.dispose();
        });
        renderer.dispose();
        container.innerHTML = "";
      };
    })();

    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      cleanup?.();
    };
  }, [avatarId, colour]);

  return (
    <div
      ref={hostRef}
      className="h-[148px] w-full flex items-center justify-center"
      aria-label={`3D preview of ${getAvatar(avatarId).label}`}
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
      className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center bg-scrim p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Choose driving avatar"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[440px] rounded-t-[20px] sm:rounded-[20px] bg-surface p-5 pb-[max(env(safe-area-inset-bottom),20px)] shadow-3 space-y-4"
      >
        <div className="flex items-center justify-between">
          <h2 className="text-[20px] font-medium text-on-surface">Choose driving avatar</h2>
          <button
            type="button"
            aria-label="Close avatar picker"
            onClick={onClose}
            className="h-10 w-10 rounded-full bg-surface-dim flex items-center justify-center hover:bg-surface-variant cursor-pointer"
          >
            <Icon name="close" />
          </button>
        </div>

        {/* Live Rotating 3D Preview of Selected Avatar */}
        <div className="rounded-[16px] bg-surface-dim/70 py-1">
          <LiveAvatarPreview3D avatarId={avatarId} colour={activeColour} />
          <div className="text-center pb-2 text-[14px] font-medium text-on-surface">
            {getAvatar(avatarId).label}
          </div>
        </div>

        {/* Horizontal Snap Carousel of Pre-Rendered Thumbnails */}
        <div
          className="flex gap-2.5 overflow-x-auto snap-x snap-mandatory no-scrollbar py-1 px-2"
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
                onClick={() => setAvatarId(av.id)}
                className={cn(
                  "snap-center shrink-0 flex flex-col items-center gap-1 rounded-[14px] p-2 w-20 border-2 transition-all cursor-pointer",
                  selected
                    ? "border-primary bg-primary-container/60 scale-105"
                    : "border-transparent bg-surface-dim hover:bg-surface-variant",
                )}
              >
                <img src={av.thumbUrl} alt={av.label} className="h-11 w-11 object-contain" />
                <span className="text-[11px] font-medium truncate w-full text-center">
                  {av.label}
                </span>
              </button>
            );
          })}
        </div>

        {/* Colour Picker (8 swatches in 2x4; puck defaults to Sky blue) */}
        <div className="space-y-2">
          <div className="flex items-baseline justify-between">
            <span className="text-[14px] font-medium text-on-surface">Colour</span>
            <span className="text-[12px] text-on-surface-muted">{getColourName(activeColour)}</span>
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
                  onClick={() => setColour(c.hex)}
                  style={{ backgroundColor: c.hex }}
                  className={cn(
                    "h-10 w-10 rounded-full border cursor-pointer transition-transform",
                    selected
                      ? "ring-2 ring-offset-2 ring-primary scale-110 border-on-surface"
                      : "border-outline",
                  )}
                />
              );
            })}
          </div>
        </div>

        {/* Reset & Done Footer (56px rounded-full) */}
        <div className="grid grid-cols-2 gap-3 pt-2">
          <Button
            type="button"
            variant="tonal"
            onClick={() => {
              setAvatarId(DEFAULT_AVATAR.avatarId);
              setColour(DEFAULT_AVATAR.colour);
            }}
            className="h-14 w-full"
          >
            Reset
          </Button>
          <button
            type="button"
            onClick={() => {
              onDone({ avatarId, colour: activeColour });
              onClose();
            }}
            className="h-14 w-full rounded-full bg-primary text-on-primary font-semibold text-[15px] hover:bg-primary-hover active:scale-[0.98] cursor-pointer shadow-1"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
