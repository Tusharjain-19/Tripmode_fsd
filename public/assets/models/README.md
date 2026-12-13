# 3D Vehicle Models (`public/assets/models/`)

Local binary glTF 2.0 (`.glb`) vehicle models used by `VehicleLayer3D` and `AvatarPicker`.

## Included Assets

- `hatch.glb` (3.8 m hatchback)
- `sedan.glb` (4.5 m sedan)
- `suv.glb` (4.4 m SUV)
- `pickup.glb` (5.1 m pickup truck)
- `sport.glb` (4.4 m sports coupe)
- `scooter.glb` (1.85 m scooter)
- `motorbike.glb` (2.1 m motorcycle)

## Model Conventions (for replacing with Blender models)

1. Forward direction faces **+Y (north)**, wheels touch **Z = 0**, origin at base center.
2. Paintable body mesh uses a material named **`Body`** (tinted dynamically per driver).
3. Glass uses **`Glass`**, tyres use **`Tyre`**, lights use **`Light`**.
4. Target `< 15,000` triangles and `< 300 KB` per `.glb`.
