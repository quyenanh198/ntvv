// Bản đồ trang trại: nền là bức vẽ asset/scene/map.webp, mọi vị trí trong game được đọc từ điểm ảnh của bức đó.
// x runs to the right, z toward the viewer. Pure data and arithmetic, so tests can read it in node.
export const HOME = { x: 2.5, z: 2.5 };                   // the crossroads between the four beds
const SIZE = [1586, 992], CROSS = [783, 523], SCALE = 28; // picture size, its crossroads, pixels per world unit
const TALL = 1.343;                                       // the ground is seen at an angle, so a pixel covers more of it in z
const at = (px, py) => [HOME.x + (px - CROSS[0]) / SCALE, HOME.z + (py - CROSS[1]) * TALL / SCALE];
const rect = (x0, y0, x1, y1) => [...at(x0, y0), ...at(x1, y1)];
export const pixelAt = at, toWorld = at;                  // a point of the picture
export const toPicture = (x, z) => [CROSS[0] + (x - HOME.x) * SCALE, CROSS[1] + (z - HOME.z) * SCALE / TALL];
export const LIFT = 18.7;                                 // pixels of the picture per unit of height
export const PICTURE = rect(0, 0, ...SIZE);

export const ROAD_X = 2.5, ROAD_W = 6, STOP_Z = 23.4;     // the lane south of the gate, and where the buffalo cart waits
export const GATE = at(733, 878);                         // where a guest stops
export const STALL = at(535, 880), CART = at(954, 894);
export const MILL = at(1232, 735);                        // the flour mill, beside the depot
export const POND = { x: at(195, 0)[0], z: at(0, 755)[1], rx: 4.4, rz: 3.6 };
export const GALLERY = { x: -8.5, z: 34 };                // lawn south of the picture for owned decorations and pets
export const LANE = rect(461, 338, 1108, 715);            // the paved lane around the beds

// Plots sit on the mounds of the picture. Each bed gives its three plots nearest the crossroads first,
// so a new farm is one compact group; the beds then fill outward.
const MOUNDS = [
  [[[561, 391], [630, 391], [700, 391]], [[559, 437], [629, 437], [700, 437]], [[557, 483], [628, 483], [700, 483]]],
  [[[858, 391], [928, 391], [998, 391]], [[860, 437], [931, 437], [1002, 437]], [[861, 483], [934, 483], [1006, 483]]],
  [[[557, 557], [629, 557], [701, 557]], [[556, 607], [629, 607], [701, 607]], [[554, 657], [628, 657], [702, 657]]],
  [[[863, 557], [936, 557], [1007, 557]], [[863, 607], [937, 607], [1011, 607]], [[864, 657], [940, 657], [1015, 657]]],
];
export const BED_PLOTS = 36;
const beds = MOUNDS.map((bed) => bed.flat().map(([x, y]) => at(x, y)).sort((a, b) => Math.hypot(a[0] - HOME.x, a[1] - HOME.z) - Math.hypot(b[0] - HOME.x, b[1] - HOME.z)));
const plots = [0, 3, 6].flatMap((from) => beds.flatMap((bed) => bed.slice(from, from + 3)).sort((a, b) => a[1] - b[1] || a[0] - b[0]));
export const bedPlot = (i) => plots[i];

// where the animals live
export const YARD = rect(975, 215, 1155, 306);            // the fenced yard beside the barn
export const PASTURE = rect(1296, 712, 1474, 838);        // open grass at the bottom of the meadow
export const POND_WATER = rect(130, 778, 222, 806);

const inRect = (x, z, [x0, z0, x1, z1], gap) => x > x0 - gap && x < x1 + gap && z > z0 - gap && z < z1 + gap;
/** Ground that is already in use: the picture, the road and the gallery. */
export const occupied = (x, z) => inRect(x, z, PICTURE, 1) || (Math.abs(x - ROAD_X) < ROAD_W / 2 + 0.8 && z > 0)
  || inRect(x, z, [GALLERY.x - 5.5, GALLERY.z - 7, GALLERY.x + 5.5, GALLERY.z + 6], 0);
