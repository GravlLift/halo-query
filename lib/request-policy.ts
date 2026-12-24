import { requestPolicy } from '@gravllift/halo-helpers';

export const waypointXboxRequestPolicy = requestPolicy;

class ThrottledResponseError extends Error {
  constructor(public readonly response: Response) {
    super('Request was throttled');
  }
}

export async function fetchWithThrottleRetries(
  send: () => Promise<Response>,
): Promise<Response> {
  try {
    return await waypointXboxRequestPolicy.execute(async () => {
      const response = await send();
      if (response.status === 429) throw new ThrottledResponseError(response);
      return response;
    });
  } catch (error) {
    if (error instanceof ThrottledResponseError) return error.response;
    throw error;
  }
}
