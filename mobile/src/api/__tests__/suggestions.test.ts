/**
 * The one request that may take longer than the others: the server gives the
 * model 45 seconds, and the shared client gives up after 15.
 */
const mockPost = jest.fn(async (..._a: unknown[]) => ({ data: {} }));
jest.mock('../client', () => ({ api: { post: (...a: unknown[]) => mockPost(...a) } }));

import { askForSuggestions, dismissSuggestion } from '../suggestions';

beforeEach(() => mockPost.mockClear());

it('has an entry read with 55 seconds to answer, and sends nothing of its own', async () => {
  await askForSuggestions('event-1');
  expect(mockPost).toHaveBeenCalledWith('/site-log-events/event-1/suggestions', undefined, {
    timeout: 55_000,
  });
});

it('says no within the usual time', async () => {
  await dismissSuggestion('s-1');
  expect(mockPost).toHaveBeenCalledWith('/suggestions/s-1/dismiss');
});