// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { createMockServices, mockChallenges } from '@/app/testing';
import { evaluateEmptyMachine } from './sim';

describe('evaluateEmptyMachine (review M4)', () => {
  it('runs the challenge world with no machine to the end and returns a scored baseline, not a DQ', async () => {
    const services = createMockServices();
    const spec = mockChallenges()[0];
    const r = await evaluateEmptyMachine(services, spec, 5000);
    expect(r.score.disqualified).toBeNull();
    expect(Number.isFinite(r.fitness)).toBe(true);
  });

  it('reports engines that cannot run to the end', async () => {
    const services = createMockServices();
    const spec = mockChallenges()[0];
    const open = services.openLive.bind(services);
    services.openLive = async (g, id) => { const s = await open(g, id); return { ...s, seek: undefined }; };
    await expect(evaluateEmptyMachine(services, spec, 1000)).rejects.toThrow(/cannot run the empty world/);
  });
});
