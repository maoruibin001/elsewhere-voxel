import { defineService } from '../kernel.ts';

export interface HelpSource {
  readonly path: string;
  readonly revision: string;
  readonly label: string;
}

export interface HelpTopic {
  readonly id: string;
  readonly title: string;
  readonly summary: string;
  readonly body: readonly string[];
  readonly source: HelpSource;
}

export interface HelpCase {
  readonly id: string;
  readonly title: string;
  readonly summary: string;
  readonly reviewStatus: 'candidate' | 'reviewed';
  readonly tags: readonly string[];
  readonly source: HelpSource;
}

export interface HelpCaseDetail extends HelpCase { readonly design: readonly string[] }

export interface HelpSearchResult {
  readonly status: 'ok' | 'unknown-topic' | 'disabled-tool' | 'invalid';
  readonly query: string;
  readonly indexRevision: string;
  readonly message?: string;
  readonly topics: readonly HelpTopic[];
  readonly cases: readonly HelpCase[];
}

export type HelpCaseResult =
  | { readonly status: 'ok'; readonly indexRevision: string; readonly entry: HelpCaseDetail }
  | { readonly status: 'unknown-case'; readonly indexRevision: string; readonly message: string };

export interface HelpService {
  search(query: string): HelpSearchResult;
  openCase(caseId: string): HelpCaseResult;
  mount(host: { readonly root: HTMLElement }): { show(query: string): HelpSearchResult; dispose(): void };
}

export const HelpService = defineService<HelpService>('help@1');
