import type {
  DoorColor, ModelDialogueTurn, ModelEditContext, ModelFireWeatherContext, ModelImageInput, ModelIndoorContext, ModelPlanOptions, ModelReasoningEffort,
  ModelResult, ModelRoute, ModelSceneContext, ModelSceneObjectSummary, ModelServiceTier, ModelStructureMotionMode, ModelStructureResult, ModelSurfaceContext, ModelTeleportContext, ModelWaterContext,
} from '../../contracts/services/planner.ts';
import { readModelFireWeather } from './fire-weather-candidate.ts';
import { isRecord } from './json.ts';
import { readModelEntityQuery } from './query-candidate.ts';
import { maxGridCandidateBytes, readGridBoxCandidate } from './structure-candidate.ts';
import { expandStructureTemplate } from './structure-templates.ts';
import { readModelEditContext, readModelStructureEdit } from './structure-edit-candidate.ts';
import { readModelSurface } from './surface-candidate.ts';
import { readModelTeleport } from './teleport-candidate.ts';
import { readModelWaterIntent } from './water-candidate.ts';
import { readModelWorldBatch } from './world-batch-candidate.ts';

export { isRecord } from './json.ts';
export type {
  DoorColor, ModelCommand, ModelFireWeatherContext, ModelPlanFailure, ModelPlanOptions, ModelPlanResponse,
  ModelPlanStatus, ModelPlanSuccess, ModelReasoningEffort, ModelResult, ModelRoute, ModelServiceTier,
} from '../../contracts/services/planner.ts';

export const maxModelProtocolBytes = 1_048_576;
export const structureCapability = 'structure-v1';
export const structureEditCapability = 'structure-edit-v1';
export const structureMaterial = 'stone';
export const openCreationMaterials = [
  'stone', 'limestone', 'brick', 'wood', 'metal', 'steel', 'bronze', 'brass',
  'plaster', 'sandstone', 'terracotta', 'slate', 'clay', 'glass', 'grass',
  'water', 'soil', 'concrete', 'armor', 'emissive', 'fabric',
  'blue-stone', 'blue-glass',
] as const;
export const allowedOpenCreationMaterials: ReadonlySet<string> = new Set<string>(openCreationMaterials);
const encoder = new TextEncoder();

/** Legacy and structure-only modes use booleans. Only explicit edit negotiation carries a shortlist. */
export type ModelWireFormat = boolean | { readonly editContext?: ModelEditContext };
export type ModelImageMode = ModelImageInput['mode'];
export type ModelQueryMode = NonNullable<ModelPlanOptions['query']>;

export const modelReasoningEfforts = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'] as const satisfies readonly ModelReasoningEffort[];

export function isModelId(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.-]{0,79}$/.test(value);
}

export function isModelReasoningEffort(value: unknown): value is ModelReasoningEffort {
  return typeof value === 'string' && (modelReasoningEfforts as readonly string[]).includes(value);
}

export function isModelServiceTier(value: unknown): value is ModelServiceTier {
  return value === 'default' || value === 'priority';
}

function readModelIndoorContext(value: unknown): ModelIndoorContext | undefined {
  if (!isRecord(value)) return undefined;
  const keys = Object.keys(value);
  if (keys.length !== 6) return undefined;
  if (typeof value.roomTitle !== 'string' || !value.roomTitle.trim() || value.roomTitle.length > 60) return undefined;
  const nums = [
    value.forwardMinMeters, value.forwardMaxMeters,
    value.rightMinMeters, value.rightMaxMeters,
    value.ceilingHeightMeters,
  ];
  if (nums.some(n => typeof n !== 'number' || !Number.isFinite(n) || Math.abs(n) > 64)) return undefined;
  const forwardMinMeters = Math.round((value.forwardMinMeters as number) * 4) / 4;
  const forwardMaxMeters = Math.round((value.forwardMaxMeters as number) * 4) / 4;
  const rightMinMeters = Math.round((value.rightMinMeters as number) * 4) / 4;
  const rightMaxMeters = Math.round((value.rightMaxMeters as number) * 4) / 4;
  const ceilingHeightMeters = Math.round((value.ceilingHeightMeters as number) * 4) / 4;
  if (forwardMaxMeters <= forwardMinMeters || rightMaxMeters <= rightMinMeters || ceilingHeightMeters < 1) return undefined;
  return {
    roomTitle: value.roomTitle.trim(),
    forwardMinMeters,
    forwardMaxMeters,
    rightMinMeters,
    rightMaxMeters,
    ceilingHeightMeters,
  };
}

function readModelRecentDialogue(value: unknown): readonly ModelDialogueTurn[] | undefined {
  if (!Array.isArray(value) || value.length > 10) return undefined;
  const turns: ModelDialogueTurn[] = [];
  for (const item of value) {
    if (!isRecord(item) || Object.keys(item).length !== 2) return undefined;
    if (item.role !== 'player' && item.role !== 'assistant') return undefined;
    if (typeof item.text !== 'string') return undefined;
    const text = item.text.trim();
    if (!text || text.length > 240) return undefined;
    turns.push({ role: item.role, text });
  }
  return turns;
}

export function readModelSceneContext(value: unknown): ModelSceneContext | undefined {
  if (!isRecord(value) || !Array.isArray(value.existingStructures)) return undefined;
  const keys = Object.keys(value);
  if (keys.some(key => key !== 'existingStructures' && key !== 'indoorContext' && key !== 'recentDialogue')) return undefined;
  if (value.existingStructures.length > 24) return undefined;
  const existingStructures: ModelSceneObjectSummary[] = [];
  for (const item of value.existingStructures) {
    if (!isRecord(item) || typeof item.title !== 'string' || !item.title.trim() || item.title.length > 80) return undefined;
    const nums = [item.forwardMeters, item.rightMeters, item.widthMeters, item.heightMeters, item.depthMeters];
    if (nums.some(n => typeof n !== 'number' || !Number.isFinite(n) || Math.abs(n) > 128)) return undefined;
    const ref = typeof item.ref === 'string' && /^[A-Za-z][A-Za-z0-9._:-]{0,63}$/u.test(item.ref) ? item.ref : undefined;
    const mobility = item.mobility === 'static' || item.mobility === 'pushable' || item.mobility === 'flying'
      ? item.mobility : undefined;
    const motion = item.motion === 'static' || item.motion === 'walk' || item.motion === 'trot' ||
      item.motion === 'orbit' || item.motion === 'figure8'
      ? item.motion as ModelStructureMotionMode : undefined;
    const altitudeMeters = typeof item.altitudeMeters === 'number' && Number.isFinite(item.altitudeMeters) &&
      Math.abs(item.altitudeMeters) <= 64
      ? Math.round(item.altitudeMeters * 4) / 4 : undefined;
    existingStructures.push({
      title: item.title.trim(),
      ...(ref !== undefined ? { ref } : {}),
      ...(mobility !== undefined ? { mobility } : {}),
      ...(motion !== undefined ? { motion } : {}),
      ...(altitudeMeters !== undefined ? { altitudeMeters } : {}),
      forwardMeters: Math.round((item.forwardMeters as number) * 4) / 4,
      rightMeters: Math.round((item.rightMeters as number) * 4) / 4,
      widthMeters: Math.round((item.widthMeters as number) * 4) / 4,
      heightMeters: Math.round((item.heightMeters as number) * 4) / 4,
      depthMeters: Math.round((item.depthMeters as number) * 4) / 4,
    });
  }
  let indoorContext: ModelIndoorContext | undefined;
  if (value.indoorContext !== undefined) {
    indoorContext = readModelIndoorContext(value.indoorContext);
    if (!indoorContext) return undefined;
  }
  let recentDialogue: readonly ModelDialogueTurn[] | undefined;
  if (value.recentDialogue !== undefined) {
    recentDialogue = readModelRecentDialogue(value.recentDialogue);
    if (!recentDialogue) return undefined;
  }
  return {
    existingStructures,
    ...(indoorContext && { indoorContext }),
    ...(recentDialogue && recentDialogue.length > 0 && { recentDialogue }),
  };
}

export function isModelImageMode(value: unknown): value is ModelImageMode {
  return value === 'analyze' || value === 'author';
}

export function isModelQueryMode(value: unknown): value is ModelQueryMode {
  return value === 'allow' || value === 'only';
}

export function readModelWireFormat(accepts: unknown, editContext: unknown): ModelWireFormat | undefined {
  if (accepts === structureEditCapability) {
    if (editContext === undefined) return {};
    const context = readModelEditContext(editContext);
    return context ? { editContext: context } : undefined;
  }
  if (editContext !== undefined) return undefined;
  if (accepts === undefined) return false;
  return accepts === structureCapability ? true : undefined;
}

export const doorColors = ['#aa3a2b', '#315ebf', '#307e57', '#cb9129', '#995d39'] as const satisfies readonly DoorColor[];

export function isRoute(value: unknown): value is ModelRoute {
  if (!isRecord(value) || value.kind !== 'codex' || value.provider !== 'openai') return false;
  if (value.serviceTier !== undefined && value.serviceTier !== 'priority') return false;
  if (value.requestedReasoningEffort !== undefined && !isModelReasoningEffort(value.requestedReasoningEffort)) return false;
  return [value.model, value.threadId, value.turnId].every(item => typeof item === 'string' && item.length > 0);
}

function imageAnalysis(kind: unknown, message: unknown): ModelResult | undefined {
  if (typeof message !== 'string') return undefined;
  const text = message.trim();
  if (!text) return undefined;
  if (kind === 'image-analysis' && text.length <= 2_000) return { kind, message: text };
  if (kind === 'clarification' && text.length <= 240) return { kind, message: text };
  return undefined;
}

export function readModelResult(
  value: unknown,
  format: ModelWireFormat,
  imageMode?: ModelImageMode,
  queryMode?: ModelQueryMode,
  waterContext?: ModelWaterContext,
  teleportContext?: ModelTeleportContext,
  surfaceContext?: ModelSurfaceContext,
  fireWeatherContext?: ModelFireWeatherContext,
): ModelResult | undefined {
  const hasWorldAction = waterContext || teleportContext || surfaceContext || fireWeatherContext;
  if (!isRecord(value) || (imageMode && (queryMode || hasWorldAction)) || (queryMode === 'only' && hasWorldAction)) return undefined;
  if (fireWeatherContext) {
    if (waterContext || teleportContext || surfaceContext || (typeof format === 'object' && format.editContext) ||
        Object.keys(value).length !== 2) return undefined;
    if (value.kind === 'clarification') return imageAnalysis(value.kind, value.message);
    if (value.kind !== 'fire-weather') return undefined;
    const fireWeather = readModelFireWeather(value.fireWeather, fireWeatherContext);
    return fireWeather ? { kind: 'fire-weather', fireWeather } : undefined;
  }
  if (surfaceContext) {
    if (waterContext || teleportContext || (typeof format === 'object' && format.editContext) || Object.keys(value).length !== 2) return;
    if (value.kind === 'clarification') return imageAnalysis(value.kind, value.message);
    if (value.kind !== 'surface') return;
    const surface = readModelSurface(value.surface, surfaceContext);
    return surface ? { kind: 'surface', surface } : undefined;
  }
  if (teleportContext && teleportContext.targets.length !== 1 && value.kind !== 'clarification') return undefined;
  if (imageMode === 'analyze') return Object.keys(value).length === 2 ? imageAnalysis(value.kind, value.message) : undefined;
  if (imageMode === 'author' && value.kind !== 'structure' && value.kind !== 'clarification') return undefined;
  if (value.kind === 'query') {
    if (!queryMode || imageMode || Object.keys(value).length !== 2) return undefined;
    const query = readModelEntityQuery(value.query);
    return query ? { kind: 'query', query } : undefined;
  }
  if (value.kind === 'water') {
    if (!waterContext || Object.keys(value).length !== 2) return undefined;
    const water = readModelWaterIntent(value.water, waterContext);
    return water ? { kind: 'water', water } : undefined;
  }
  if (value.kind === 'teleport') {
    if (!teleportContext || Object.keys(value).length !== 2) return undefined;
    const teleport = readModelTeleport(value.teleport, teleportContext);
    return teleport ? { kind: 'teleport', teleport } : undefined;
  }
  if (queryMode === 'only' && value.kind !== 'clarification') return undefined;
  if (value.kind === 'world-batch') {
    if (format === false || imageMode || Object.keys(value).length !== 2) return undefined;
    const editContext = typeof format === 'object' ? format.editContext : undefined;
    const operations = readModelWorldBatch(value.operations, editContext, allowedOpenCreationMaterials, raw =>
      isRecord(raw) && raw.kind === 'structure' && Object.keys(raw).length === 3
        ? readStructure({ plan: raw.plan, modules: raw.modules }, imageMode)
        : undefined,
    );
    return operations ? { kind: 'world-batch', operations } : undefined;
  }
  if (value.kind === 'edit') {
    if (typeof format !== 'object' || Object.keys(value).length !== 2) return undefined;
    const edit = readModelStructureEdit(value.edit, format.editContext);
    return edit ? { kind: 'edit', edit } : undefined;
  }
  if (value.kind === 'structure') {
    if (format === false || Object.keys(value).length !== 3) return undefined;
    return readStructure({ plan: value.plan, modules: value.modules }, imageMode);
  }
  if (value.kind === 'clarification') {
    if ((queryMode || hasWorldAction) && Object.keys(value).length !== 2) return undefined;
    if (typeof value.message === 'string' && value.message.trim().length > 0 && value.message.length <= 240) {
      return { kind: 'clarification', message: value.message };
    }
    return undefined;
  }
  if (value.kind !== 'command' || !isRecord(value.command) || ((queryMode || hasWorldAction) && Object.keys(value).length !== 2)) return undefined;
  const command = value.command;
  if (command.type === 'paint-door' && Object.keys(command).length === 2) {
    const color = doorColors.find(color => color === command.color);
    if (color) return { kind: 'command', command: { type: 'paint-door', color } };
  }
  if (Object.keys(command).length === 1 &&
      (command.type === 'build' || command.type === 'add-floor' || command.type === 'undo')) {
    return { kind: 'command', command: { type: command.type } };
  }
  return undefined;
}

function readStructure(value: unknown, imageMode?: ModelImageMode): ModelStructureResult | undefined {
  const expanded = expandStructureTemplate(value);
  const candidate = readGridBoxCandidate(expanded ?? value);
  if (!candidate.ok || candidate.modules.some(module =>
      typeof module.description.materialId !== 'string' || !allowedOpenCreationMaterials.has(module.description.materialId))) {
    return undefined;
  }
  if (imageMode === 'author' && (candidate.plan.mobility === 'flying' || candidate.plan.motionIntent?.kind === 'low-flight')) {
    return undefined;
  }
  return { kind: 'structure', plan: candidate.plan, modules: candidate.modules };
}

/** Interpret the final assistant text without rewriting the text used as provenance. */
export function parseModelOutput(
  output: string,
  format: ModelWireFormat = false,
  imageMode?: ModelImageMode,
  queryMode?: ModelQueryMode,
  waterContext?: ModelWaterContext,
  teleportContext?: ModelTeleportContext,
  surfaceContext?: ModelSurfaceContext,
  fireWeatherContext?: ModelFireWeatherContext,
): ModelResult | undefined {
  const hasWorldAction = waterContext || teleportContext || surfaceContext || fireWeatherContext;
  if ((imageMode && (queryMode || hasWorldAction)) || (queryMode === 'only' && hasWorldAction)) return undefined;
  const byteLimit = queryMode === 'only' || surfaceContext || fireWeatherContext
    ? 8_192
    : format === false ? maxModelProtocolBytes : maxGridCandidateBytes;
  if (output.length > byteLimit || encoder.encode(output).byteLength > byteLimit) return undefined;
  let value: unknown;
  try {
    value = JSON.parse(output);
  } catch {
    return undefined;
  }
  if (imageMode === 'analyze') {
    if (!isRecord(value) || Object.keys(value).length !== 2) return undefined;
    const kind = value.action === 'clarify' ? 'clarification' : value.action;
    return imageAnalysis(kind, value.message);
  }
  if (queryMode === 'only') {
    if (!isRecord(value) || Object.keys(value).length !== 3) return undefined;
    if (value.action === 'clarify' && value.query === null) return imageAnalysis('clarification', value.message);
    if (value.action !== 'query' || value.message !== null) return undefined;
    const query = readModelEntityQuery(value.query, true);
    return query ? { kind: 'query', query } : undefined;
  }
  const editNegotiated = typeof format === 'object';
  const fieldCount = 3 + Number(format !== false) + Number(editNegotiated) + Number(queryMode === 'allow') +
    Number(!!waterContext) + Number(!!teleportContext) + Number(!!surfaceContext) + Number(!!fireWeatherContext);
  if (!isRecord(value) || Object.keys(value).length !== fieldCount) return undefined;
  if (fireWeatherContext) {
    if (waterContext || teleportContext || surfaceContext || (editNegotiated && format.editContext) ||
        value.color !== null || (format !== false && value.structure !== null) ||
        (editNegotiated && value.edit !== null) || (queryMode === 'allow' && value.query !== null)) return undefined;
    if (value.action === 'clarify' && value.fireWeather === null) return imageAnalysis('clarification', value.message);
    if (value.action !== 'fire-weather' || value.message !== null) return undefined;
    const fireWeather = readModelFireWeather(value.fireWeather, fireWeatherContext);
    return fireWeather ? { kind: 'fire-weather', fireWeather } : undefined;
  }
  if (surfaceContext) {
    if (waterContext || teleportContext || (editNegotiated && format.editContext) || value.color !== null ||
        (format !== false && value.structure !== null) || (editNegotiated && value.edit !== null) ||
        (queryMode === 'allow' && value.query !== null)) return;
    if (value.action === 'clarify' && value.surface === null) return imageAnalysis('clarification', value.message);
    if (value.action !== 'surface' || value.message !== null) return;
    const surface = readModelSurface(value.surface, surfaceContext);
    return surface ? { kind: 'surface', surface } : undefined;
  }
  if (teleportContext && teleportContext.targets.length !== 1 && value.action !== 'clarify') return undefined;
  if (imageMode === 'author' && value.action !== 'structure' && value.action !== 'clarify') return undefined;
  if (teleportContext) {
    if (value.action === 'teleport') {
      if (value.message !== null || value.color !== null || (format !== false && value.structure !== null) ||
          (editNegotiated && value.edit !== null) || (queryMode === 'allow' && value.query !== null) ||
          (waterContext && value.water !== null)) return undefined;
      const teleport = readModelTeleport(value.teleport, teleportContext);
      return teleport ? { kind: 'teleport', teleport } : undefined;
    }
    if (value.teleport !== null) return undefined;
  }
  if (waterContext) {
    if (value.action === 'water') {
      if (value.message !== null || value.color !== null || (format !== false && value.structure !== null) ||
          (editNegotiated && value.edit !== null) || (queryMode === 'allow' && value.query !== null)) return undefined;
      const water = readModelWaterIntent(value.water, waterContext, true);
      return water ? { kind: 'water', water } : undefined;
    }
    if (value.water !== null) return undefined;
  }
  if (queryMode === 'allow') {
    if (value.action === 'query') {
      if (value.message !== null || value.color !== null || (format !== false && value.structure !== null) ||
          (editNegotiated && value.edit !== null)) return undefined;
      const query = readModelEntityQuery(value.query, true);
      return query ? { kind: 'query', query } : undefined;
    }
    if (value.query !== null) return undefined;
  }
  if (editNegotiated) {
    if (value.action === 'edit' && value.color === null && value.message === null && value.structure === null) {
      if (isRecord(value.edit) && value.edit.operation === 'patch-world' && Object.keys(value.edit).length === 2) {
        const operations = readModelWorldBatch(value.edit.operations, format.editContext, allowedOpenCreationMaterials,
          raw => readStructure(raw, imageMode));
        return operations ? { kind: 'world-batch', operations } : undefined;
      }
      const edit = readModelStructureEdit(value.edit, format.editContext);
      return edit ? { kind: 'edit', edit } : undefined;
    }
    if (value.edit !== null) return undefined;
  }
  if (format !== false) {
    if (value.action === 'structure' && value.color === null && value.message === null) {
      if (!imageMode && isRecord(value.structure) && value.structure.batch === true && Object.keys(value.structure).length === 2) {
        const editContext = typeof format === 'object' ? format.editContext : undefined;
        const operations = readModelWorldBatch(value.structure.operations, editContext, allowedOpenCreationMaterials,
          raw => readStructure(raw, imageMode));
        return operations ? { kind: 'world-batch', operations } : undefined;
      }
      return readStructure(value.structure, imageMode);
    }
    if (value.structure !== null) return undefined;
  }
  if (value.action === 'clarify' && value.color === null && typeof value.message === 'string' &&
      value.message.trim().length > 0 && value.message.length <= 240) {
    return { kind: 'clarification', message: value.message.trim() };
  }
  if (value.message !== null) return undefined;
  if (value.action === 'paint-door') {
    const color = doorColors.find(item => item === value.color);
    if (color) return { kind: 'command', command: { type: 'paint-door', color } };
  }
  if ((value.action === 'build' || value.action === 'add-floor' || value.action === 'undo') && value.color === null) {
    return { kind: 'command', command: { type: value.action } };
  }
  return undefined;
}

export function isModelOutputFor(
  output: unknown,
  result: ModelResult,
  format: ModelWireFormat,
  imageMode?: ModelImageMode,
  queryMode?: ModelQueryMode,
  waterContext?: ModelWaterContext,
  teleportContext?: ModelTeleportContext,
  surfaceContext?: ModelSurfaceContext,
  fireWeatherContext?: ModelFireWeatherContext,
): output is string {
  if (typeof output !== 'string') return false;
  const parsed = parseModelOutput(output, format, imageMode, queryMode, waterContext, teleportContext, surfaceContext, fireWeatherContext);
  if (!parsed || parsed.kind !== result.kind) return false;
  if (parsed.kind === 'clarification') {
    return result.kind === 'clarification' && parsed.message === result.message;
  }
  if (parsed.kind === 'structure') {
    return result.kind === 'structure' &&
      JSON.stringify(parsed.plan) === JSON.stringify(result.plan) &&
      JSON.stringify(parsed.modules) === JSON.stringify(result.modules);
  }
  if (parsed.kind === 'edit') return result.kind === 'edit' && JSON.stringify(parsed.edit) === JSON.stringify(result.edit);
  if (parsed.kind === 'world-batch') {
    return result.kind === 'world-batch' && JSON.stringify(parsed.operations) === JSON.stringify(result.operations);
  }
  if (parsed.kind === 'image-analysis') return result.kind === 'image-analysis' && parsed.message === result.message;
  if (parsed.kind === 'query') return result.kind === 'query' && JSON.stringify(parsed.query) === JSON.stringify(result.query);
  if (parsed.kind === 'water') return result.kind === 'water' && JSON.stringify(parsed.water) === JSON.stringify(result.water);
  if (parsed.kind === 'teleport') return result.kind === 'teleport' && parsed.teleport.targetRef === result.teleport.targetRef;
  if (parsed.kind === 'surface') return result.kind === 'surface' && JSON.stringify(parsed.surface) === JSON.stringify(result.surface);
  if (parsed.kind === 'fire-weather') {
    return result.kind === 'fire-weather' && JSON.stringify(parsed.fireWeather) === JSON.stringify(result.fireWeather);
  }
  return parsed.kind === 'command' && result.kind === 'command' && parsed.command.type === result.command.type &&
    (parsed.command.type !== 'paint-door' ||
      (result.command.type === 'paint-door' && parsed.command.color === result.command.color));
}
