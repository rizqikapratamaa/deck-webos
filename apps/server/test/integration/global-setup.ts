import type { TestProject } from 'vitest/node';
import { dockerAvailable, startStack, type StackInfo } from '../../../../e2e/stack.js';

declare module 'vitest' {
  export interface ProvidedContext {
    deckStack: StackInfo | null;
  }
}

export default function setup(project: TestProject) {
  if (process.env.DECK_SKIP_DOCKER === '1' || !dockerAvailable()) {
    console.warn('\n[integration] Docker is not available: integration tests are SKIPPED.\n');
    project.provide('deckStack', null);
    return;
  }
  project.provide('deckStack', startStack({ fresh: true }));
}
