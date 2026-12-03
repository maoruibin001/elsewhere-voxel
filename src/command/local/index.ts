import type { ModuleDef } from '../../contracts/kernel.ts';
import { ParserRules, RouterService } from '../../contracts/services/router.ts';
import { ViewSelectionService } from '../../contracts/services/selection.ts';
import { StoredStructureService, StructureEditService } from '../../contracts/services/stored-structures.ts';
import { normalizeLocalText, parsePrairiePhrase } from './internal/parser.ts';
import { prepareStructureEdit } from './internal/structure-edit.ts';
import { createViewSelectionService } from './internal/view-selection.ts';

export const module: ModuleDef = {
  id: 'local',
  provides: [RouterService, StructureEditService, ViewSelectionService],
  capabilities: ['BL-08', 'QS-03'],
  deterministic: true,
  install(ctx) {
    ctx.extend(ParserRules, 'prairie', { parse: parsePrairiePhrase });
    const rules = ctx.registry(ParserRules);

    ctx.provide(RouterService, {
      parseLocal(text) {
        const phrase = normalizeLocalText(text);
        if (!phrase) return null;

        for (const [, rule] of rules.list()) {
          const command = rule.parse(phrase);
          if (command !== null) return command;
        }
        return null;
      },
    });
    ctx.provide(ViewSelectionService, createViewSelectionService());
    ctx.provide(StructureEditService, {
      prepare(state, request) {
        const authority = ctx.tryUse(StoredStructureService);
        if (!authority?.readPose || !authority.planEdit) {
          return { ok: false, reason: 'SERVICE_UNAVAILABLE', message: '当前场景未启用结构编辑。' };
        }
        const candidate = prepareStructureEdit(state, request, id => authority.readPose?.(state, id)?.pivotCells);
        return candidate.ok ? authority.planEdit(state, candidate) : candidate;
      },
    });
  },
};
