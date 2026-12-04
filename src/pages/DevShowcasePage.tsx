import { useEffect, useState } from "react";
import { BottomSheet, type SheetSnap } from "@/components/BottomSheet";
import { ConvoyMap, type VehicleMarker } from "@/components/ConvoyMap";
import { Layout } from "@/components/Layout";
import {
  Badge,
  Button,
  Card,
  Chip,
  Icon,
  Input,
  Modal,
  Segmented,
  Toast,
  VehicleChip,
} from "@/components/UI";
import { ROUTES } from "@/lib/geo";

/** Dev-only showcase route (/dev) verifying F0 UI kit + ConvoyMap in light & dark mode. */
export function DevShowcasePage() {
  const [text, setText] = useState("Jaipur");
  const [km, setKm] = useState<2 | 3 | 5>(3);
  const [chipSelected, setChipSelected] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [snap, setSnap] = useState<SheetSnap>("peek");
  const [tick, setTick] = useState(0);

  const route = ROUTES[0]?.coords ?? [];

  useEffect(() => {
    const id = setInterval(() => setTick((t) => (t + 1) % Math.max(2, route.length)), 1200);
    return () => clearInterval(id);
  }, [route.length]);

  const demoVehicles: VehicleMarker[] =
    route.length > 5
      ? [
          {
            id: "a",
            lng: route[Math.min(route.length - 1, tick + 4)]![0],
            lat: route[Math.min(route.length - 1, tick + 4)]![1],
            heading: 210,
            speedKmh: 72,
            color: "v1",
            status: "Leading",
            label: "Syed",
            isMe: true,
            accuracyM: 12,
          },
          {
            id: "b",
            lng: route[Math.min(route.length - 1, tick + 2)]![0],
            lat: route[Math.min(route.length - 1, tick + 2)]![1],
            heading: 210,
            speedKmh: 68,
            color: "v2",
            vehicleType: "bike",
            status: "In formation",
            label: "Rahul",
          },
          {
            id: "c",
            lng: route[Math.min(route.length - 1, tick)]![0],
            lat: route[Math.min(route.length - 1, tick)]![1],
            heading: 210,
            speedKmh: 41,
            color: "v3",
            status: "Separated",
            label: "Ayaan",
          },
        ]
      : [];

  return (
    <Layout title="F0 Design Showcase (/dev)" back="/" maxWidth="max-w-4xl">
      <div className="space-y-6 pb-28">
        <Card className="space-y-4">
          <h2 className="text-[22px] font-medium">Buttons</h2>
          <div className="flex flex-wrap gap-3">
            <Button variant="filled">Primary Action</Button>
            <Button variant="tonal">Tonal Action</Button>
            <Button variant="outlined">Outlined</Button>
            <Button variant="text">Text</Button>
            <Button variant="danger">Danger</Button>
            <Button loading>Loading</Button>
          </div>
        </Card>

        <Card className="space-y-4">
          <h2 className="text-[22px] font-medium">Inputs, Chips & Segmented</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Input label="Origin" value={text} onChange={(e) => setText(e.target.value)} />
            <Input
              label="With Error"
              value=""
              onChange={() => undefined}
              error="Destination is required"
            />
          </div>
          <div className="flex flex-wrap gap-2">
            <Chip selected={chipSelected} onClick={() => setChipSelected((s) => !s)}>
              Fuel Stop
            </Chip>
            <Chip icon="restaurant">Food</Chip>
            <Chip icon="warning" onClick={() => setToast("Toast example shown!")}>
              Show Toast
            </Chip>
            <Chip icon="open_in_new" onClick={() => setModalOpen(true)}>
              Open Modal
            </Chip>
          </div>
          <Segmented
            label="Gap threshold"
            value={km}
            onChange={setKm}
            options={[
              { value: 2, label: "2 km" },
              { value: 3, label: "3 km" },
              { value: 5, label: "5 km" },
            ]}
          />
        </Card>

        <Card className="space-y-4">
          <h2 className="text-[22px] font-medium">Status Badges & Vehicle Chips</h2>
          <div className="flex flex-wrap gap-2">
            <Badge status="Leading" />
            <Badge status="In formation" />
            <Badge status="Drifting" />
            <Badge status="Separated" />
            <Badge status="Arrived" />
            <Badge status="Offline" />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <VehicleChip letter="A" color="v1" name="Syed" vehicleLabel="Swift" />
            <VehicleChip letter="B" color="v2" type="bike" name="Rahul" vehicleLabel="Activa" />
            <VehicleChip letter="C" color="v3" name="Ayaan" vehicleLabel="Creta" />
          </div>
        </Card>

        <Card className="p-0 overflow-hidden h-80">
          <ConvoyMap mode="live" route={route} vehicles={demoVehicles} camera="overview" />
        </Card>
      </div>

      <BottomSheet
        snap={snap}
        onSnapChange={setSnap}
        header={<div className="text-[16px] font-medium">BottomSheet ({snap})</div>}
      >
        <p className="text-[14px] text-on-surface-muted">
          Snap points: peek (96px), half (52vh), full (90vh). Renders as a 408px left side panel on
          desktop (≥1024px).
        </p>
      </BottomSheet>

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title="Confirm Action"
        actions={
          <>
            <Button variant="text" onClick={() => setModalOpen(false)}>
              Cancel
            </Button>
            <Button variant="filled" onClick={() => setModalOpen(false)}>
              Confirm
            </Button>
          </>
        }
      >
        Press Escape or click outside to close this modal dialog.
      </Modal>

      <Toast message={toast} onClose={() => setToast(null)} />
    </Layout>
  );
}
