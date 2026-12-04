import { describe, it, expect, vi } from 'vitest';
import { retryWithBackoff } from '../lib/ai/gemini';

describe('Resilience & Retry Logic', () => {
  it('succeeds on first attempt without retrying', async () => {
    const fn = vi.fn().mockResolvedValue('success');
    const result = await retryWithBackoff(fn, 3, 10);
    expect(result).toBe('success');
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('retries and recovers when encountering 429 RESOURCE_EXHAUSTED', async () => {
    const fn = vi
      .fn()
      .mockRejectedValueOnce(new Error('429 RESOURCE_EXHAUSTED: quota exceeded'))
      .mockResolvedValueOnce('recovered');

    const result = await retryWithBackoff(fn, 3, 10);
    expect(result).toBe('recovered');
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('retries and recovers when encountering 503 UNAVAILABLE', async () => {
    const fn = vi
      .fn()
      .mockRejectedValueOnce(new Error('503 Service UNAVAILABLE'))
      .mockResolvedValueOnce('recovered_503');

    const result = await retryWithBackoff(fn, 3, 10);
    expect(result).toBe('recovered_503');
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('fails after exceeding maximum allowed retries', async () => {
    const fn = vi.fn().mockRejectedValue(new Error('429 RESOURCE_EXHAUSTED'));
    await expect(retryWithBackoff(fn, 2, 5)).rejects.toThrow('RESOURCE_EXHAUSTED');
    expect(fn).toHaveBeenCalledTimes(2);
  });
});
