import { createHmac } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import {
  loadDescriptorDirectory,
  type ConnectionDescriptor,
  type HttpResourceDescriptor,
  type SqlResourceDescriptor,
} from '@apihub/source-descriptor';
import type { CallOutcome, EngineObserver, PseudonymProvider } from '../src/index.js';

export const PILOT_DESCRIPTORS = fileURLToPath(
  new URL('../../../infra/pilot/descriptors', import.meta.url),
);

export function pilotSet() {
  const { set, issues } = loadDescriptorDirectory(PILOT_DESCRIPTORS);
  const errors = issues.filter((issue) => issue.severity === 'error');
  if (errors.length > 0) throw new Error(`Deskriptor pilot tidak sah: ${JSON.stringify(errors)}`);
  return set;
}

export function resource(id: string) {
  const found = pilotSet().resources.find((item) => item.descriptor.id === id);
  if (!found) throw new Error(`Deskriptor ${id} tidak ada.`);
  return found.descriptor;
}

export function sqlResource(id: string): SqlResourceDescriptor {
  const descriptor = resource(id);
  if (descriptor.strategy === 'http') throw new Error(`${id} bukan SQL.`);
  return descriptor;
}

export function httpResource(id: string): HttpResourceDescriptor {
  const descriptor = resource(id);
  if (descriptor.strategy !== 'http') throw new Error(`${id} bukan http.`);
  return descriptor;
}

export function connection(id: string): ConnectionDescriptor {
  const found = pilotSet().connections.find((item) => item.descriptor.id === id);
  if (!found) throw new Error(`Koneksi ${id} tidak ada.`);
  return found.descriptor;
}

/** Pseudonim uji dengan bentuk sama seperti Data Service (awalan + 20 karakter). */
export const testPseudonyms: PseudonymProvider = (domain, prefix) => (natural) =>
  `${prefix}_${createHmac('sha256', `uji-${domain}`).update(natural).digest('hex').slice(0, 20)}`;

export class RecordingObserver implements EngineObserver {
  readonly calls: CallOutcome[] = [];
  invalid = 0;
  call(outcome: CallOutcome): void {
    this.calls.push(outcome);
  }
  invalidRecords(count: number): void {
    this.invalid += count;
  }
}
