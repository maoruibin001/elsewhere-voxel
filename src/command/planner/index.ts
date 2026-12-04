import type { ModuleDef } from '../../contracts/kernel.ts';
import { LggCompiler } from '../../contracts/services/content.ts';
import { EntityQueryService } from '../../contracts/services/entity-query.ts';
import { HelpService } from '../../contracts/services/help.ts';
import { PlannerService } from '../../contracts/services/planner.ts';
import { RuleKinds, RuleService } from '../../contracts/services/rules.ts';
import { getModelCatalog, getModelPlanStatus, requestModelPlan } from './client.ts';
import { fireWeatherAuthorization } from './fire-weather-candidate.ts';
import { createHelpCatalog } from './help/catalog.ts';
import { connectHelpPanel } from './help/panel.ts';
import { surfaceAuthorization } from './surface-candidate.ts';
import { teleportAuthorization } from './teleport-candidate.ts';

export const module: ModuleDef = {
  id: 'planner',
  provides: [PlannerService, HelpService],
  capabilities: ['BL-02', 'AI-04', 'AI-06', 'QS-07'],
  deterministic: false,

  install(ctx) {
    ctx.provide(PlannerService, {
      status: getModelPlanStatus,
      models: getModelCatalog,
      plan: requestModelPlan,
      teleportAuthorization,
      surfaceAuthorization,
      fireWeatherAuthorization,
    });
    const registry = ctx.registry(RuleKinds);
    let catalog: ReturnType<typeof createHelpCatalog> | undefined;
    let previous = '';
    function help() {
      const structure = !!ctx.tryUse(LggCompiler);
      const entityQuery = !!ctx.tryUse(EntityQueryService);
      const ruleKinds = ctx.tryUse(RuleService) ? registry.list().map(([kind]) => kind) : [];
      const key = JSON.stringify([structure, entityQuery, ruleKinds]);
      if (!catalog || key !== previous) {
        previous = key;
        catalog = createHelpCatalog({ structure, entityQuery, ruleKinds });
      }
      return catalog;
    }
    const reader = { search: (query: string) => help().search(query), openCase: (caseId: string) => help().openCase(caseId) };
    ctx.provide(HelpService, { ...reader, mount: host => connectHelpPanel(reader, host) });
  },
};
