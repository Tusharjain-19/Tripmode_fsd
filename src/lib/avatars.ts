export type AvatarId =
  "puck" | "hatch" | "sedan" | "suv" | "pickup" | "sport" | "scooter" | "motorbike";

export type AvatarDef = {
  id: AvatarId;
  label: string;
  vehicleType: "car" | "bike";
  modelUrl: string | null;
  thumbUrl: string;
  lengthMeters: number;
};

export type ColourDef = {
  id: string;
  name: string;
  hex: string;
};

export const COLOURS: ColourDef[] = [
  { id: "white", name: "Pearl white", hex: "#F5F5F5" },
  { id: "black", name: "Obsidian black", hex: "#1A1A1A" },
  { id: "grey", name: "Slate grey", hex: "#7B8A96" },
  { id: "red", name: "Crimson red", hex: "#F0444F" },
  { id: "blue", name: "Sky blue", hex: "#1E9BFF" },
  { id: "yellow", name: "Taxi yellow", hex: "#FFD000" },
  { id: "teal", name: "Deep teal", hex: "#007C89" },
  { id: "amber", name: "Sunset orange", hex: "#E8710A" },
];

export const DEFAULT_AVATAR: { avatarId: AvatarId; colour: string } = {
  avatarId: "puck",
  colour: "#1E9BFF",
};

export const AVATARS: AvatarDef[] = [
  {
    id: "puck",
    label: "Arrow puck",
    vehicleType: "car",
    modelUrl: null,
    thumbUrl: "/assets/avatars/puck.svg",
    lengthMeters: 3.0,
  },
  {
    id: "hatch",
    label: "Hatchback",
    vehicleType: "car",
    modelUrl: "/assets/models/hatch.glb",
    thumbUrl: "/assets/avatars/hatch.svg",
    lengthMeters: 3.8,
  },
  {
    id: "sedan",
    label: "Sedan",
    vehicleType: "car",
    modelUrl: "/assets/models/sedan.glb",
    thumbUrl: "/assets/avatars/sedan.svg",
    lengthMeters: 4.5,
  },
  {
    id: "suv",
    label: "SUV",
    vehicleType: "car",
    modelUrl: "/assets/models/suv.glb",
    thumbUrl: "/assets/avatars/suv.svg",
    lengthMeters: 4.4,
  },
  {
    id: "pickup",
    label: "Pickup",
    vehicleType: "car",
    modelUrl: "/assets/models/pickup.glb",
    thumbUrl: "/assets/avatars/pickup.svg",
    lengthMeters: 5.1,
  },
  {
    id: "sport",
    label: "Sports car",
    vehicleType: "car",
    modelUrl: "/assets/models/sport.glb",
    thumbUrl: "/assets/avatars/sport.svg",
    lengthMeters: 4.4,
  },
  {
    id: "scooter",
    label: "Scooter",
    vehicleType: "bike",
    modelUrl: "/assets/models/scooter.glb",
    thumbUrl: "/assets/avatars/scooter.svg",
    lengthMeters: 1.85,
  },
  {
    id: "motorbike",
    label: "Motorbike",
    vehicleType: "bike",
    modelUrl: "/assets/models/motorbike.glb",
    thumbUrl: "/assets/avatars/motorbike.svg",
    lengthMeters: 2.1,
  },
];

export function getAvatar(id: string | undefined): AvatarDef {
  return AVATARS.find((a) => a.id === id) ?? AVATARS[0]!;
}

export function getColourName(hex: string): string {
  return COLOURS.find((c) => c.hex.toLowerCase() === hex.toLowerCase())?.name ?? "Custom";
}
