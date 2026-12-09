# Fabrication notes and limits

> **Simulated inventions are not validated real-world designs.**
> Invention Machine evolves mechanisms inside a simplified planar rigid-body
> simulation. A design that scores well here has only shown that it works in
> that model. It has not been checked for strength, fatigue, manufacturability,
> tolerances, or safety. Use the exports as a starting point for your own
> engineering, prototyping and testing, not as a finished design.

Every export carries a short form of this notice: the SVG title block, the
glTF `asset.extras.disclaimer`, the binary STL header, the STL zip `README.txt`,
and the genome JSON envelope (`disclaimer`).

## 1. What the exporters produce

| Export | Function | Contents |
|---|---|---|
| Genome JSON | `exportGenomeJson` / `importGenomeJson` | The genome itself (format v1), optionally wrapped with a disclaimer |
| SVG drawing | `genomeToSvg` | Engineering-style sheet (A3/A4, mm): outlines, centre marks, joint symbols, motors, sensors, gear pitch circles, dimensions, scale bar, legend, title block |
| GLB | `genomeToGlb`, `replayToGlb` | Extruded parts as glTF 2.0 meshes in metres; replays carry a baked animation |
| STL | `genomeToStl`, `genomeToStlZip` | Watertight extruded plates in mm, with optional pin holes; the zip holds one flat part per file plus the assembly |
| CSV | `resultsToCsv` | Per-generation statistics, or per-individual objectives, metrics and physical summary |
| Replay / snapshot | `encodeReplay`, `encodeSnapshot` | Compressed binary containers for recordings and whole experiments |

## 2. Geometry model

The simulation is **planar** (2D). Each part is a flat profile, and the exporters
extrude that profile to give it thickness:

| Part | Exported profile |
|---|---|
| beam | Rectangle `length × thickness`. In STL the ends are rounded by default (`roundedBeamEnds`), so a pin hole at each end has material around it. The ends then reach `thickness/2` past the simulated length. |
| plate | Rectangle `width × height` |
| wheel, weight | Disc of `radius` |
| gear | Disc of **pitch** radius. Teeth are not modelled (see §5). |
| cam | Convex hull of the base circle (at the origin) and the lobe circle (centred `eccentricity` along local +x). The simulation collider is the *union* of the two discs. The hull fills the waist between them, so it holds a little more material. |
| polygon | Convex hull of its vertices |

* **Mass.** The simulation uses *areal* density (kg/m²): mass = density × planar area.
  The mass in the SVG title block is computed this way. It does not depend on
  the extrusion thickness you choose. A real plate of thickness *t* made of a
  material with volumetric density ρ has areal density ρ·t. Pick materials and
  thicknesses so that ρ·t matches the evolved density if you want the same
  dynamics. For example, 6 mm aluminium (2700 kg/m³) is about 16 kg/m² and 6 mm
  PLA is about 7.4 kg/m². Both fall below the simulator's 20 kg/m² minimum, so
  most evolved parts are heavier per area than a thin printed or cut plate.
  Add weight, or accept different dynamics.
* **Layers and stacking.** Each part sits on one of four collision layers (0–3).
  Parts on different layers pass over each other, as in a real planar linkage
  built on offset planes. The exporters stack layers in +z:
  `z = layer × (thickness + layerGap)`. GLB defaults are 20 mm and 5 mm, and STL
  defaults are 6 mm and 1 mm. A real build needs spacers or washers between
  layers, and pins long enough to cross every layer they join. The simulation
  ignores the out-of-plane offset completely. Bending moments from stacked,
  offset loads are not modelled.

## 3. Joints, pins, clearances and tolerances

* **Revolute joints** become pin holes in the STL export (`pinHoles: true`):
  * hole radius = `pinDiameter / 2 + clearance`. Defaults are a 3 mm pin and
    0.15 mm radial clearance, a typical running fit for FDM printing. Laser-cut
    acrylic usually needs about 0.05–0.1 mm. Machined parts should follow an
    ISO 286 fit such as H7/g6.
  * a hole is cut only when it fits inside the outline with at least `minWall`
    of material (default 1.2 mm) and does not overlap another hole. Holes that
    do not fit are skipped and reported in `PartSolid.skippedHoles` and in the
    zip README. Anchors that lie outside a part are skipped the same way.
  * two joints that share an anchor on the same part share one hole.
  * holes on mount-side ends are not cut. Mounts belong to the challenge
    environment, and you must provide your own fixed frame for them.
* **Bearings.** The simulation treats hinges as frictionless and backlash-free.
  For anything beyond a light demo, use a bushing or a ball bearing instead of
  a bare printed hole, and enlarge the hole to the bearing's outer diameter.
* **Prismatic joints** (sliders) are drawn with their axis and travel limits.
  No guide or rail geometry is exported, so you must design the guide yourself.
  A real slide has friction, play and stick-slip. The simulated one has none.
* **Welds** are perfectly rigid connections. In practice they become screws,
  glue or real welds. Weld strength is not modelled unless the genome sets a
  `breakForce`, and even then the break limit is idealised.
* **Dimensional tolerances.** Exported coordinates come straight from the
  simulator (float32 in STL and GLB). The simulator's contact solver tolerates
  small overlaps, so evolved parts may intersect slightly in the build pose.
  Check for interference before you fabricate.

## 4. Units and scaling

* GLB uses metres, the glTF convention.
* STL uses millimetres by default (`unitScale: 1000`). `modelScale` builds a scale
  model, for example `0.1` for 1:10. Pin diameter, clearance, wall and thickness
  are given in **output** units, so they stay printable at any model scale.
  Note that a scale model does **not** behave like the full-size machine:
  masses scale with L³, but stiffness, friction and motor torque scale
  differently.
* SVG sheets are in mm. The title block states the plotted scale (for example
  `1:9.8`) for true-size printing of the sheet. Dimensions are full-size values
  in mm.

## 5. What is idealised

These elements are mathematical constraints or ideal sources in the simulation,
not physical components. The SVG legend draws them in the "IDEALISED" style,
and the GLB marks them with `idealised: true` extras and a translucent material.

* **Gear meshing (`GearCoupling`)** is a velocity constraint
  ω(B) = ratio × ω(A) between two revolute joints. Gears collide as plain discs
  of pitch radius. There are no teeth, no tooth contact forces, no backlash, no
  mesh losses and no contact-ratio effects. Ratios also need not match the gear
  radii or tooth counts. To build one, design real gears (involute profile,
  module ≈ 2 × pitch radius / teeth, as shown on the drawing) that give the
  stated ratio at the stated centre distance. If the evolved ratio and geometry
  disagree, you need an idler or a belt.
* **Springs and dampers** are massless, perfectly linear spring-dampers with no
  coils, no solid length, no buckling and no hysteresis. Torsional joint springs
  are ideal too.
* **Distance links and ropes** are massless and either perfectly rigid or
  perfectly inextensible. Ropes have no sag, stretch, pulley friction or
  wrap-around.
* **Motors** are ideal torque or force sources with a speed target and a
  torque cap. They have no rotor inertia, gearbox, back-EMF, current or thermal
  limit, torque ripple or supply sag. The challenge power and energy budgets are
  the only "electrical" constraints.
* **Sensors** are noise-free, latency-free and perfectly calibrated (contact,
  ray distance, joint angle, tilt, speed).
* **Controllers** (constant, oscillator, neuron, threshold, sequence) are exact
  maths at the physics rate. They have no sampling jitter, quantisation,
  firmware or wiring.

## 6. What is not modelled at all

* **3D effects**: out-of-plane bending, torsion, wobble, layer offsets, gravity
  components outside the plane, and the inertia of the third dimension.
* **Material behaviour**: elasticity and flexure of parts (everything is
  perfectly rigid), yield, fracture, creep, **fatigue**, wear, and thermal
  expansion.
* **Joint behaviour**: **backlash**, play, joint friction and preload, bearing
  losses, lubrication, and pin shear or bearing stress.
* **Contact and friction**: a single Coulomb coefficient with a simple
  restitution coefficient. There is no rolling resistance, no separate static
  and kinetic coefficients, no velocity-dependent friction, no stick-slip, and
  no surface deformation.
* **Numerical artefacts**: integrity monitoring rejects obvious explosions and
  energy gains. Evolution is still very good at finding behaviour that depends
  on solver tolerances, joint drift or contact quirks, and that behaviour will
  not transfer to reality.
* **Manufacturing**: draft, kerf, minimum feature size, support material,
  fasteners, assembly order, and access for tools.
* **Safety**: pinch points, stored spring energy, motor stall currents, and
  guarding. Treat any powered prototype with appropriate care.

## 7. Recommended path from simulation to prototype

1. Re-evaluate the design under every challenge variation (robust evaluation) and
   look at the worst case, not just the best score.
2. Export the SVG and check the proportions, layers and idealised elements.
3. Replace every idealised element with a real component: gears with teeth,
   springs from a catalogue, motors with real torque-speed curves, and real
   sensors.
4. Size parts for the loads seen in the simulation (peak joint force appears in
   the CSV physical summary). Then add generous safety factors, because the
   simulation does not model stress.
5. Print or cut the STL parts (`genomeToStlZip`), check the pin fits on a test
   coupon, assemble with spacers between layers, and test carefully.
6. Expect differences. Use the physical prototype, not the simulation, as the
   reference from then on.

## 8. Untrusted files

Imported genomes, replays and snapshots are treated as untrusted. They are
size-capped, checked structurally against `GENOME_LIMITS` and the
format limits, protected against prototype pollution, and never evaluated as
code. Compressed payloads are inflated incrementally and stop as soon as they
exceed their declared size (zip-bomb guard). A snapshot's embedded challenge is
returned as unvalidated data and must go through the challenge validator before
use.
