# HO Railway Simulator — User guide

*[Version française](../fr/user-guide.md)*

The HO Railway Simulator lets you **design an HO scale (1:87) model railway** with the
**Fleischmann Profi-Gleis** track system, **sculpt the relief** of the baseboard,
**place scenery models** (buildings, trees, roads…) and **run Fleischmann trains**
on the layout, in a 2D plan view and a 3D view.

Everything runs in your browser: nothing is sent to a server. Your layout is saved
automatically in the browser and can be exported to a `.json` file.

---

## 1. Screen overview

| Area | Content |
|---|---|
| **Top bar** | New / Open / Save / Layouts… (example layouts), Export… (link, parts list, plan, 3D picture), undo / redo, view mode (Plan, Split, 3D), language, help |
| **Left panel** | Four tabs: **Track** (Fleischmann catalogue), **Relief** (terrain brushes), **Models** (scenery) and **Trains** (rolling stock and consists) |
| **Centre** | The **plan** (2D, top view) and/or the **3D view**, with the time of day and the sound |
| **Right panel** | **Driver's cab** (train controls), **Properties** of the selection, **Plan check**, **Layout** (baseboard size, statistics, parts list) |

### Navigating

* **Plan**: mouse wheel = zoom, right or middle button drag (or <kbd>Space</kbd> + drag) = pan,
  <kbd>⤢</kbd> = fit the baseboard. On a touch screen, pinch to zoom.
* **3D view** (*Orbit* mode): left drag = rotate, right drag = pan, wheel = zoom.
  *Follow* puts the camera behind the selected train, *Cab* shows the driver's view.

---

## 2. Laying track

All pieces come from the **Fleischmann HO Profi-Gleis** range (see the catalogue in §10).

### Placing a first piece

1. Open the **Track** tab and click a piece (for example **6101**).
2. Move the mouse over the plan: a ghost of the piece follows the cursor.
   <kbd>Q</kbd>/<kbd>E</kbd> rotate it by 9° (hold <kbd>Shift</kbd> for 1°).
3. Click to place it. Near an open track end the ghost **snaps** to it automatically.
4. <kbd>Esc</kbd> leaves the placement mode.

### Chaining pieces (the fast way)

1. With the **Select** tool, click a **red dot**: this is an *open end*. It becomes the
   **chaining anchor** (blue circle).
2. Click pieces in the catalogue: each one is attached to the anchor, and the anchor
   moves to the far end of the new piece. A full oval takes a few seconds!
3. <kbd>F</kbd> **flips** the last piece: a curve turning left will turn right, a turnout
   is connected by another end, etc.
4. <kbd>Backspace</kbd> removes the last piece and goes back one step.
5. <kbd>Esc</kbd> stops chaining.

Pieces whose ends meet (within 2.5 mm and 2.5°) are connected automatically, even when
you close a loop. Open ends remain shown as red dots and are counted in the statistics.

### Selecting, moving, deleting

* Click a piece or model to select it, <kbd>Shift</kbd>/<kbd>Ctrl</kbd>+click to add to the selection,
  drag on an empty area to draw a selection box, **double-click** a piece to select all
  the track connected to it, <kbd>Ctrl</kbd>+<kbd>A</kbd> selects everything.
* Drag the selection to move it. When you release it close to an open end, it **snaps**
  and rotates to connect.
* <kbd>Q</kbd>/<kbd>E</kbd> rotate the selection by 9°, <kbd>R</kbd> by 90°.
* <kbd>Delete</kbd> removes the selection.
* <kbd>Ctrl</kbd>+<kbd>Z</kbd> / <kbd>Ctrl</kbd>+<kbd>Y</kbd> undo / redo.

### Flexible track: joining two ends

The flexible track **6106** closes loops that do not quite meet.

1. Click **6106** in the catalogue, then a first open end (red dot).
2. Move to a second open end: the track is drawn with its length and its tightest radius,
   in green if it is possible, in red otherwise.
3. Click to lay it. It is cut to length; beyond 800 mm it is made of several pieces. It is
   refused below R1 (356.5 mm).

### Copy and paste

<kbd>Ctrl</kbd>+<kbd>C</kbd> copies the selection (track, models and the signals standing on it),
<kbd>Ctrl</kbd>+<kbd>V</kbd> pastes it at the pointer and <kbd>Ctrl</kbd>+<kbd>D</kbd> duplicates it alongside.

### Turnouts

Turnouts, three-way turnouts and double slips have a **route** (straight / diverging…).
The active route is drawn with bright rails, the other ones are dimmed, and a small
orange (manual) or yellow (electric) dot marks the turnout.

Change the route:
* with the **Operate turnouts** tool, by clicking the turnout on the plan;
* by clicking the turnout in the **3D view**;
* in the **Properties** panel.

A train that runs through a turnout from the frog side while it is set against it
**forces** it (like a trailable turnout) and a message is displayed. A turnout occupied by a
train cannot be thrown.

### Gradients and viaducts

Each piece has a **height at each end** (in mm above the baseboard), editable in
**Properties**. The height is shared with the connected piece. Useful tools:

* **Make ramp %**: sets the far end so that the piece has the requested gradient
  (2–3 % is realistic, 4 % is a maximum for most trains).
* **Continuous ramp**: select several pieces that follow each other; both ends are marked **A**
  and **B** on the plan. Enter the two heights: the gradient is spread evenly and shown before
  you apply it.
* With several pieces selected, **+5 mm / −5 mm** raises or lowers them.
* New pieces attached to a raised end take its height.

Track higher than the terrain is automatically carried by **piers** in 3D. In the
plan, the height is shown next to the reference (▲40 = 40 mm).

### Plan check

The **Plan check** panel constantly verifies that the layout can be built. Click a line to go to
the place concerned. It reports:

* steep gradients and height steps at the joints;
* track beyond the baseboard or too close to its edge;
* bridges that are too low (78 mm needed between both tracks);
* overlapping tracks, or tracks too close to each other (45 mm between centres needed);
* models standing in the way of the trains;
* open ends, for information.

---

## 3. Relief

Open the **Relief** tab and drag on the plan:

| Brush | Effect |
|---|---|
| **Raise** / **Lower** | builds hills or digs valleys (keep the button pressed to go on) |
| **Smooth** | softens slopes |
| **Flatten** | levels the terrain to the height where you started dragging |
| **Paint** | paints the ground cover: grass, meadow, soil, rock, sand, snow |

* **Radius** and **Strength** set the brush size and speed.
* **Tunnels**: tracks keep their own height. Where the terrain rises more than 85 mm
  above a track, the track runs in a **tunnel**: the 3D view digs a cutting up to the
  hill, opens the mouth, builds a stone **portal** (a double portal for parallel
  tracks) and a vaulted tube inside. In the plan, tunnel sections are shaded and dashed.
* **Cuttings**: terrain slightly higher than a track is dug away automatically in 3D
  so the track always stays visible.
* **Bridges**: track more than 20 mm above the ground is carried on steel plate
  girders and stone piers (no pier is placed on a track passing underneath).
* **Water**: terrain lowered below −8 mm becomes a lake or a river.
* **Build embankments under raised tracks** fills the terrain under elevated track with
  realistic slopes, instead of piers.

---

## 4. Scenery models

The **Models** tab offers generic HO models: station building, platform, engine shed,
signal box, water tower, semaphore signal, houses, half-timbered house, church, factory,
town houses with shops, barn, trees, bushes, rocks, roads, street lamps, fences,
people, tunnel portals and cars. Buildings have textured walls (plaster, brick,
half-timbering), tiled roofs, windows, doors and chimneys.

1. Click a model, then click on the plan to place it (<kbd>Q</kbd>/<kbd>E</kbd> rotate the ghost).
2. Select a placed model to change its rotation, **scale** or height.
   Models sit automatically on the terrain; set a height to force it
   (e.g. for a decorative portal at track level; portals are otherwise created
   automatically at every tunnel mouth).

---

## 5. Trains

### Composing and placing a train

1. Open the **Trains** tab.
2. Click locomotives, coaches and wagons to build the **consist** (click a chip to remove
   it), or choose a **ready-made train**.
3. Click **Place on track**, then click on a track in the plan. The arrow shows the
   running direction; <kbd>F</kbd> reverses it. The train is laid out behind the clicked
   point (it is pushed forward if there is not enough track).

Without a locomotive you place a **rake**: it stands on the track until a locomotive comes to
couple to it.

### Driving

Each train has a card in the **Driver's cab** panel:

* the **throttle** slider sets the target speed (up to the locomotive's top speed);
  the train accelerates and brakes progressively;
* the speed is shown in **scale km/h**;
* **Reverse** changes direction (the train must be stopped — a first click stops it);
* **📯** blows the whistle or horn (with the sound on);
* **↔ Shuttle**: the train automatically reverses when it reaches a buffer stop;
* **✕** removes the train;
* **Pause** freezes the simulation, **Emergency stop** stops all trains.

Click a card (or a train on the plan) to make it the **active train**, used by the
*Follow* and *Cab* cameras. Its card shows all the controls; <kbd>↑</kbd> and <kbd>↓</kbd> set its
speed and <kbd>H</kbd> blows its whistle. The name of a train is edited directly on its card.

Trains stop at the end of the track and when they would hit another train.

### Coupling and uncoupling

* **Coupling**: run the locomotive up to standing wagons, at **40 scale km/h at most**. A rake
  without a locomotive couples by itself. Against another train with a locomotive both stop,
  and the **🔗 Couple** button appears. Any faster is a collision.
* **Uncoupling**: on the card of the standing train the front is on the left; click the
  **scissors** ✂ between two vehicles.

In the simulator you can uncouple anywhere. The uncoupling tracks **6112** and **6114** are there
to plan their place on the real layout and to count them in the parts list.

The **Shunting puzzle** example is made for this: five wagons to sort on three sidings with a
V 60 shunter.

---

## 6. Signals and operation

At the bottom of the **Track** tab, **Signalling** offers two signals. Click beside a track: the
signal stands on the side you point at and applies to trains that have it **on their right**.

| Signal | Effect |
|---|---|
| **Block signal** | Turns red while the track up to the next signal is occupied. Trains brake, wait in front of it and leave again by themselves. |
| **Station stop** (H) | Trains halt there, then leave after the time you choose. By default 8 s, and only trains with coaches. |

* To run several trains on the same track, divide it into **blocks**: you need at least **one
  more block than trains**, each longer than the longest train.
* An approaching train **reserves** the next block: two trains are never let onto the same
  turnout or single line together, provided a signal protects every way in.
* With the **Operate turnouts** tool, or in the 3D view, clicking a block signal switches it
  from automatic to **stop**, then **clear**. A yellow ring on the plan shows that it is set by
  hand. A signal held at clear no longer protects anything.
* **Properties** sets the aspect, the stopping time, the trains concerned and the direction.

The *Semaphore (decoration)* of the Models tab is purely decorative.

---

## 7. Files, sharing and parts list

* The layout is **saved automatically** in your browser.
* **Save** downloads a `.json` file, **Open** loads one.
* **Export… → Copy a link** puts a link on the clipboard that holds the whole layout: whoever
  opens it sees your layout. The link is not sent to any server, and a current layout is only
  replaced after confirmation.
* **Export… → Plan (PNG)** and **3D picture (PNG)** save an image.
* **Export… → Parts list (CSV)** exports the Fleischmann references and quantities needed to build
  the layout for real (semicolon separated, opens in Excel/LibreOffice).
* The **Layout** panel shows the baseboard size (editable), the number of pieces, the
  total track length, the number of open ends and the parts list.
* **Layouts…** opens the library of example layouts (see §8).

---

## 8. Example layouts

| Layout | Level | Content |
|---|---|---|
| **Shunting puzzle** | ★☆☆ | Shelf layout: headshunt, three sidings, five wagons to sort with a V 60 — 1.42 × 0.38 m |
| **Starter oval** | ★☆☆ | R1 oval, one siding with buffer stop, small station — 1.8 × 1.0 m |
| **Branch line** | ★★☆ | Point to point: terminus with run-round loop and goods siding, S-curve in a tunnel, halt; BR 64 shuttle — 3.05 × 0.65 m |
| **Village station** | ★★☆ | R2 oval, passing loop, siding with engine shed, tunnel under a hill, lake — 2.4 × 1.2 m |
| **Figure of eight** | ★★☆ | Figure of eight on the 36° crossing 6160, goods siding, lake, village — 3.2 × 0.95 m |
| **Express line (large radii)** | ★★☆ | Double track on R3/R4 curves (6131/6133), crossovers, TEE and express in both directions — 3.2 × 1.35 m |
| **Double-track main line** | ★★★ | Double track R1/R2 (63.5 mm apart), two crossovers, through station with a platform loop, three-track yard with engine shed, town, double-track tunnel, blocks on both tracks — 3.6 × 1.6 m |
| **Mountain line** | ★★★ | Two-level figure of eight: 3 % climb on a viaduct over a lake, crossing over itself, mountain station with siding, long tunnel — 3.8 × 1.1 m |
| **Main station** | ★★★ | 146 pieces: double track R3/R4, four-track station with two platform loops, yard with three-way turnout, engine depot, town, double tunnel, river bridges, eight trains — 4.8 × 1.8 m |

All example layouts are made of real Fleischmann pieces: their parts list can be
exported and the loops close exactly.

---

## 9. 3D view, time and sound

* Textured terrain (grass, rock on steep slopes, sand, snow), grass tufts, animated
  water, gravel ballast, wooden sleepers and rails with a bright running surface.
* Detailed rolling stock: liveries with windows and lettering, bogies, spoked wheels
  that turn, steam-locomotive coupling and connecting rods, smoke.
* Lights: white head lamps at the front of the train and red tail lamps on a locomotive
  at the rear. **In tunnels** the head lamps switch to full beam (glow and a light cone
  on the vault) and the coach interior lights come on; they dim again when the train
  leaves the tunnel.
* Turnouts: the blades move, the lantern turns and a green ribbon briefly shows the new route.
* **Time of day**: the slider at the top right goes from morning to night; 🕐 lets time pass (a
  day in 8 minutes). At night windows, street lamps, coaches and head lamps light up.
* **Sound**: 🔇/🔊 turns it on. Steam exhaust in time with the wheels, diesel and electric motors,
  rail joints, couplings, whistles, echo in the tunnels. The sounds are synthesised, they are
  not recordings.
* The resolution adapts to the power of the machine.
* Cameras: **Orbit**, **Follow** (behind the active train) and **Cab** (driver's view,
  even through the tunnels).

---

## 10. Fleischmann Profi-Gleis catalogue

| Ref. | Piece | Geometry |
|---|---|---|
| 6101 | Straight | 200 mm |
| 6102 | Straight | 105 mm |
| 6103 | Straight | 100 mm |
| 6110 | Adjustable straight | 80–120 mm (length in Properties) |
| 6106 | Flexible track | up to 800 mm, bent to join two ends (R ≥ 356.5 mm) |
| 6112 / 6114 | Uncoupling track, electric / manual | 100 mm |
| 6116 | Buffer stop track | 105 mm |
| 6120 | Curve R1 | R 356.5 mm, 36° (10 per circle) |
| 6122 | Curve R1 | R 356.5 mm, 18° |
| 6125 | Curve R2 | R 420 mm, 36° |
| 6127 | Curve R2 | R 420 mm, 18° |
| 6131 | Curve R3 | R 483.5 mm, 18° |
| 6133 | Curve R4 | R 547 mm, 18° |
| 6139 | Curve R 788 | R 788 mm, 7.5° |
| 6138 | Turnout counter-curve | R 647 mm, 18° |
| 6170 / 6171 | Turnout left / right, manual | 200 mm, 18°, branch R 647 mm |
| 6172 / 6173 | Turnout left / right, electric | 200 mm, 18°, branch R 647 mm |
| 6174 / 6175 | Curved turnout left / right | R1 36° inner / R2 36° outer (approximation) |
| 6157 | Three-way turnout | 200 mm, 18° left and right |
| 6160 | Crossing | 36°, 105 mm |
| 6162 / 6163 | Crossing left / right | 18°, 200 / 210 mm |
| 6164 / 6165 | Double slip left / right, manual | 18°, 200 mm |
| 6166 / 6167 | Double slip left / right, electric | 18°, 200 mm |

Tips:
* A turnout followed by a **6138** on its branch gives a parallel track at **≈ 63.5 mm**,
  the same spacing as between R1 and R2.
* Ten 36° curves (or twenty 18°) make a full circle.

### Rolling stock

| Ref. | Model | Length | Top speed |
|---|---|---|---|
| 4170 | Steam locomotive BR 01 220 (DB) | 277 mm | 130 km/h |
| 4175 | Steam locomotive BR 50 with cabin tender (DB) | 263 mm | 80 km/h |
| 4064 | Tank locomotive BR 64 (DB) | 143 mm | 90 km/h |
| 4225 | Diesel shunter V 60 (DB) | 120 mm | 60 km/h |
| 4234 | Diesel locomotive BR 218, TEE livery (DB) | 189 mm | 140 km/h |
| 4375 | Electric locomotive BR 103, TEE livery (DB) | 224 mm | 200 km/h |
| 5161 | TEE/IC open coach, 1st class (DB) | 303 mm | – |
| 5160 | Express coach (ÖBB) | 303 mm | – |
| 5125 | City-Bahn coach, Silberling type (DB) | 303 mm | – |
| 5205 | Open wagon Omm (DB) | 116 mm | – |
| 5220 | Bolster wagon, two-axle (DB) | 99 mm | – |

Lengths are approximate (over buffers) and the 3D models are simplified.

---

## 11. Keyboard shortcuts

| Key | Action |
|---|---|
| <kbd>Esc</kbd> | leave the current tool / stop chaining / clear the selection |
| <kbd>F</kbd> | flip the last chained piece · cycle the connecting end · reverse the train placement direction |
| <kbd>Q</kbd> / <kbd>E</kbd> | rotate (9°, <kbd>Shift</kbd> = 1°) |
| <kbd>R</kbd> | rotate the selection by 90° |
| <kbd>Delete</kbd> | delete the selection |
| <kbd>Backspace</kbd> | remove the last chained piece (or delete the selection) |
| <kbd>Ctrl</kbd>+<kbd>Z</kbd> / <kbd>Ctrl</kbd>+<kbd>Y</kbd> | undo / redo |
| <kbd>Ctrl</kbd>+<kbd>S</kbd> | save to a file |
| <kbd>Ctrl</kbd>+<kbd>A</kbd> | select everything |
| <kbd>Ctrl</kbd>+<kbd>C</kbd> / <kbd>V</kbd> / <kbd>D</kbd> | copy / paste at the pointer / duplicate |
| <kbd>↑</kbd> / <kbd>↓</kbd> | speed up / slow down the active train |
| <kbd>H</kbd> | whistle or horn of the active train |
| <kbd>Space</kbd> + drag | pan the plan |

---

*Fleischmann and Profi-Gleis are trademarks of their respective owners. This project is
an independent, non-commercial simulator and is not affiliated with Fleischmann.*
