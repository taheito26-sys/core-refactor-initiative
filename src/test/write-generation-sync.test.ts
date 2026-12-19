import { beforeEach, describe, expect, it } from 'vitest';
import {
  bumpTrackerWriteGeneration,
  getTrackerWriteGeneration,
  syncTrackerWriteGenerationToAtLeast,
  writeGenerationSuperseded,
} from '@/lib/tracker-backup';

describe('write generation fence', () => {
  beforeEach(() => localStorage.clear());

  it('does not cancel a save that began before a cloud load caught the counter up', () => {
    const captured = getTrackerWriteGeneration();
    syncTrackerWriteGenerationToAtLeast(captured + 40);
    expect(writeGenerationSuperseded(captured)).toBe(false);
  });

  it('still cancels a save that began before a clear or replace', () => {
    const captured = getTrackerWriteGeneration();
    bumpTrackerWriteGeneration();
    expect(writeGenerationSuperseded(captured)).toBe(true);
  });

  it('cancels when a clear happens after the catch-up', () => {
    const captured = getTrackerWriteGeneration();
    syncTrackerWriteGenerationToAtLeast(captured + 40);
    bumpTrackerWriteGeneration();
    expect(writeGenerationSuperseded(captured)).toBe(true);
  });
});
