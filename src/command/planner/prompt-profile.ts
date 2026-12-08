import { openCreationMaterials } from './protocol.ts';

export type PlannerPromptIntent =
  | 'template-creature'
  | 'simple-prop'
  | 'walkable-structure'
  | 'edit-existing'
  | 'freeform';

const TEMPLATE_CREATURE_PATTERN = /(?:小马|马|pony|horse|飞机|airplane|plane|aircraft|小鸟|鸟|bird)/iu;
const SIMPLE_PROP_PATTERN = /(?:箱|木箱|盒|椅|长椅|凳|桌|茶几|沙发|床|书架|柜|桶|灯|花盆|盆栽|手推车|crate|box|chair|bench|stool|table|desk|sofa|couch|bed|shelf|cabinet|lamp|barrel)/iu;
const WALKABLE_STRUCTURE_PATTERN = /(?:驿站|拱门|石门|大门|门洞|楼|小屋|木屋|房子|桥|亭|塔|泳池|游泳池|水池|池塘|喷泉|浴池|inn|arch|gate|doorway|house|cabin|bridge|tower|pool|pond|fountain)/iu;
const EDIT_EXISTING_PATTERN = /(?:删除|删掉|移除|移动|挪到|旋转|转一下|转90|左移|右移|前移|后移|动起来|走起来|跑起来|飞起来|停下来|别动|静止|停止|停在地面|降落|着陆|落地|起飞|升空|变大|变小|放大|缩小|改色|改成|换色|换成|染色|变蓝|变红|重命名|改名|加装|长出|长一双|戴上|加上|翅膀|升级|变成|delete|remove|move|rotate|walk|trot|fly|stop|animate|land|takeoff|scale|resize|recolor|color|rename|attach|wings|upgrade|transform)/iu;

/**
 * Classifies player input so the sidecar can send an intent-slimmed, coarse-outline-first
 * instruction prompt while strictly preserving single-source materials and template hooks.
 */
export function classifyPlannerPromptIntent(input: string, hasEditContext = false): PlannerPromptIntent {
  const trimmed = input.trim();
  if (!trimmed) return 'freeform';
  if (hasEditContext && EDIT_EXISTING_PATTERN.test(trimmed)) return 'edit-existing';
  if (TEMPLATE_CREATURE_PATTERN.test(trimmed)) return 'template-creature';
  if (SIMPLE_PROP_PATTERN.test(trimmed) && !WALKABLE_STRUCTURE_PATTERN.test(trimmed)) return 'simple-prop';
  if (WALKABLE_STRUCTURE_PATTERN.test(trimmed)) return 'walkable-structure';
  return 'freeform';
}

export interface SlimStructurePromptOptions {
  readonly input?: string;
  readonly hasEditContext?: boolean;
  readonly commandInstructions: readonly string[];
}

/**
 * Builds intent-slimmed, small-outline-first structure instructions from single-source
 * `openCreationMaterials` and template definitions.
 */
export function buildSlimStructureInstructions(options: SlimStructurePromptOptions): readonly string[] {
  const intent = options.input ? classifyPlannerPromptIntent(options.input, options.hasEditContext) : 'freeform';
  const materialsLine =
    'Available materials: ' + openCreationMaterials.join(', ') +
    '. Use "blue-stone" for opaque blue masonry/solid parts, "blue-glass" for blue glass/crystal, and "glass" for clear glass.';

  const core = [
    'You plan one unambiguous player request in a 3D voxel world. Return only the provided schema.',
    'Small-outline-first: emit the coarse plan (plan.bounds + plan.modules) BEFORE detailed modules so the scene shows the placement wireframe immediately while detailed modules stream.',
    ...options.commandInstructions,
    'Use action build ONLY when the player specifically asks for a default small house/cabin (小屋/木屋/房子).',
    'For action structure set color and message to null. Choose a supported compact template first when it satisfies the full request.',
    'HIGH-DETAIL VOXEL CRAFT MANDATE (CRITICAL): NEVER generate barebones 1-box placeholders, flat 4-bar outlines, or minimalist blocky stubs! Every freeform creation MUST be rich, multi-layered, sculpted, and unmistakable from front, side, and 3/4 views, using 3..6 complementary materials from Available materials (structural base, primary body, trim/frame, contrasting accents, and emissive lights/eyes/lanterns where appropriate).',
    'Keep base footprint centered around X=0, Z=0 with base on Y=0 and +Z facing the player. One cell is 0.25 m. Bounds are half-open [min, max).',
    'Model-estimated placement: ALWAYS set plan.placement = { forwardMeters, rightMeters } relative to the player’s facing direction (+forwardMeters ahead, +rightMeters right, -rightMeters left). Estimate a natural distance from object size (small prop 2.5..4.5 m, medium structure 5.5..8.5 m, large pool/stadium/landmark 8..14 m), honor spatial words (左/右/旁边/近/远), and avoid overlapping objects listed in sceneContext.existingStructures.',
    'Conversation continuity: sceneContext.recentDialogue lists recent player/assistant turns in chronological order. Always resolve short follow-ups or pronouns (e.g. "新建一个", "好的", "再来一个", "让它动起来", "把它移到左边") using sceneContext.recentDialogue and editContext.objects instead of asking what the player meant when the prior turn already makes it clear.',
    'Indoor room-aware placement: when sceneContext.indoorContext is present, the player is INSIDE roomTitle (free interior span forwardMinMeters..forwardMaxMeters ahead, rightMinMeters..rightMaxMeters sideways, ceiling ceilingHeightMeters). For indoor furniture/props (沙发/桌/椅/床/柜/茶几/灯/书架/盆栽), size the object so it fits cleanly inside the room (height <= ceilingHeightMeters - 0.35 m, footprint comfortably smaller than room span) while keeping rich multi-part craft (legs, armrests, cushions, trim, shelves, books/lamps), and set plan.placement strictly INSIDE [forwardMinMeters, forwardMaxMeters] x [rightMinMeters, rightMaxMeters] (e.g. forwardMeters 1.25..2.0, rightMeters 0).',
    'Real swimming pools, waterfalls & water features (游泳池/水池/池塘/瀑布/喷泉/溪流): craft rich 14..28 module designs! For pools, include tiled stone/limestone deck rims, 4 solid outer walls (4..5 cells tall), easy WASD-walkable entry steps where EVERY riser is strictly 1 cell (0.25 m) tall (NEVER a 2-cell/0.5 m step!), poolside trim/diving board/emissive lanterns/benches, and interior materialId "water" modules (3..4 cells deep = 0.75..1.0 m) below the rim. For waterfalls/fountains, sculpt layered rocky cliffs/tiers, vertical falling "water" columns, and a lower plunge basin.',
    'Composite & complex scenes (e.g. 足球场+足球, 公园, 城堡, 小山带树, 悬崖瀑布): build full multi-part detail — for multi-entity interactive scenes (like a static stadium + pushable soccer ball), use world-batch with multiple spawn ops where EACH entity is richly detailed (e.g. a soccer pitch with white touchlines, penalty boxes, midfield line, 3D goal frames with back nets, side bleacher stands, corner floodlight towers with emissive lamps; AND a rounded multi-panel black-and-white voxel soccer ball using plaster + slate patches, never a 1-cube block!).',
    'Broad creative compatibility: prefer fulfilling open-ended 3D creation requests directly by mapping requested shapes and colors to the closest valid materialId in Available materials; only use clarify if truly impossible or genuinely ambiguous.',
    'Set plan.title to a concise display name in the player’s language. Contacting parts must meet at shared integer faces and NEVER share overlapping interior cells.',
    'No fake ground/lawn slabs: the prairie world ALREADY has real grass ground and dirt paths. When the player says "放草坪上" / "放在地上" / "停在草地上" / "在左边放一个XX", NEVER add a grass/soil base plate or lawn pad module underneath the object — place the object’s own legs/wheels/base directly on Y=0 and use plan.placement (forwardMeters, rightMeters) to position it on the grass! (Central dirt path is near rightMeters ≈ 0; grass lawn is at |rightMeters| >= 3.0 m.)',
    'Grounded airplane shortcut: if the player asks for an airplane placed/parked on the ground/grass (e.g. "在我左边生成一个飞机，放草坪上"), emit a 2-step world-batch: [{ op: "spawn", bindRef: "$plane", structure: { template: "aircraft-v1" } }, { op: "patch", objectRef: "$plane", mobility: "static", motion: "static", snapToGround: true, destination: { kind: "player-relative", forwardMeters: 5.5, rightMeters: -4.5 }, altitudeMeters: null, quarterTurns: null, scaleFactor: null, recolor: null, rename: null }] so the clean propeller airplane sits directly on the real prairie grass with NO fake grass slab and can cleanly take off later!',
    'Fit every module inside plan.bounds using richly detailed non-overlapping solid modules (target 10..34 modules depending on subject complexity, hard max 64), lowercase IDs, acyclic dependsOn, revision 1, kind grid-box-v1 (with cutout/cutouts for crisp windows, archways, and recesses).',
    materialsLine,
  ];

  const templateBlock = [
    'Templates: default/flying/circling/low-altitude airplane (飞机/小飞机/低空盘旋飞机) -> { template: "aircraft-v1" } (automatically circles overhead at low altitude with a spinning propeller); static/walking/trotting pony -> { template: "pony-v2", size: "small"|"standard", coat: "chestnut"|"dark"|"light", motion?: "static"|"walk"|"trot" }; flying/circling/low-altitude/static bird -> { template: "bird-v1", motion: "orbit"|"figure8"|"static" }. Emit only the template object when it matches; otherwise build a richly detailed freeform voxel structure.',
  ];

  const mobilityBlock = [
    'Set plan.mobility to "pushable" (massKg 12..80) for movable props/furniture/crates/benches/balls, or "static" (massKg null) for buildings, stadiums, gates, arches, hills, trees, and static figures.',
  ];

  const propBlock = [
    'Detailed props & furniture: use 8..16 non-overlapping modules with distinct legs/supports, frame/trim, cushions/panels, armrests/backrests, and contrasting material accents — never emit a bare 1..3 box stub.',
    ...mobilityBlock,
  ];

  const walkableBlock = [
    'Walkable openings (拱洞/石门/门洞): player capsule is 0.46 m wide x 0.98 m tall (2x4 cells); leave a clear opening Y=0..>=9 (>=2.25 m tall) and >=6 cells (1.5 m) wide along X open through Z.',
    'Detailed buildings, arenas & landmarks: use 18..34 non-overlapping modules with layered foundations, columns/pillars, recessed doorway & window cutouts, stepped eaves/roof ridges, railings, plaques/decorations, and emissive lanterns/lights.',
    ...mobilityBlock,
  ];

  const richSculptBlock = [
    'Detailed creatures, monsters, mechs & landscapes: use 16..32 non-overlapping modules. For creatures/monsters/statues, sculpt articulated multi-segment legs/claws, layered torso/armor, neck, open jaw/fangs, emissive eyes, horns/crest/wings/tail. For hills/mountains/gardens/forests, sculpt asymmetric stepped terrain tiers (stone + soil + grass), multiple varied-height trees (wood trunks + multi-tier grass canopies), scattered boulders, paths, and scenic props.',
  ];

  if (intent === 'template-creature') {
    return [...core, ...templateBlock, ...mobilityBlock];
  }
  if (intent === 'simple-prop') {
    return [...core, ...propBlock];
  }
  if (intent === 'walkable-structure') {
    return [...core, ...walkableBlock];
  }
  if (intent === 'edit-existing') {
    return [...core, ...mobilityBlock];
  }
  return [...core, ...templateBlock, ...propBlock, ...walkableBlock, ...richSculptBlock];
}
