import type { CommandReceipt, WorldCommitted } from './command.ts';
import { defineEvent } from './kernel.ts';

export interface EventMap {
  worldCommitted: WorldCommitted;
  commandResolved: CommandReceipt;
}

export type Event = { [Kind in keyof EventMap]: {
  readonly type: Kind;
  readonly payload: EventMap[Kind];
} }[keyof EventMap];

export function eventToken<Kind extends keyof EventMap & string>(kind: Kind) {
  return defineEvent<EventMap[Kind]>(kind);
}

export const worldCommitted = eventToken('worldCommitted');
export const commandResolved = eventToken('commandResolved');
