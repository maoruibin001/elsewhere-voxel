import type { ModuleDef } from '../../contracts/kernel.ts';
import { ParserRules, RouterService } from '../../contracts/services/router.ts';
import { normalizeLocalText, parsePrairiePhrase } from './internal/parser.ts';

export const module: ModuleDef = {
  id: 'local',
  provides: [RouterService],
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
  },
};
