import { expect, test } from '@playwright/test';
import { createUniqueUserCredentials, E2E_WEB_URL } from './helpers/test-env';

test.describe('Cross-user Isolation & Session Lifecycle', () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test('prevents another authenticated user from viewing, mutating, or replaying another project event', async ({
    browser,
    baseURL,
  }) => {
    const userA = createUniqueUserCredentials('user-a');
    const userB = createUniqueUserCredentials('user-b');

    const contextA = await browser.newContext({ baseURL });
    const contextB = await browser.newContext({ baseURL });

    try {
      const pageA = await contextA.newPage();

      // Register User A via UI
      await pageA.goto('/register');
      await pageA.getByLabel('Email').fill(userA.email);
      await pageA.getByLabel('Password', { exact: true }).fill(userA.password);
      await pageA.getByLabel('Confirm password').fill(userA.password);
      await pageA.getByRole('button', { name: 'Create account' }).click();
      await pageA.waitForURL('**/overview');

      // Fetch User A's project and create an endpoint + ingest an event using User A's session
      const meRes = await contextA.request.get('/api/v1/auth/me');
      expect(meRes.status()).toBe(200);
      const meJson = (await meRes.json()) as { projects: Array<{ id: string }> };
      const projectAId = meJson.projects[0]?.id;
      expect(projectAId).toBeTruthy();

      const endpointRes = await contextA.request.post(`/api/v1/projects/${projectAId}/endpoints`, {
        headers: { origin: E2E_WEB_URL },
        data: { name: 'private-endpoint' },
      });
      expect(endpointRes.status()).toBe(201);
      const endpointJson = (await endpointRes.json()) as {
        endpoint: { id: string; captureUrl: string };
      };

      const ingestRes = await contextA.request.post(endpointJson.endpoint.captureUrl, {
        headers: {
          'Content-Type': 'application/json',
          'X-Event-Type': 'invoice.paid',
        },
        data: JSON.stringify({ secret: 'user-a-confidential-payload' }),
      });
      expect(ingestRes.status()).toBe(202);
      const ingestJson = (await ingestRes.json()) as { eventId: string };
      const eventAId = ingestJson.eventId;

      // Register User B in an isolated browser context
      const pageB = await contextB.newPage();
      await pageB.goto('/register');
      await pageB.getByLabel('Email').fill(userB.email);
      await pageB.getByLabel('Password', { exact: true }).fill(userB.password);
      await pageB.getByLabel('Confirm password').fill(userB.password);
      await pageB.getByRole('button', { name: 'Create account' }).click();
      await pageB.waitForURL('**/overview');

      // User B visiting User A's standalone event & replay URLs sees Event Not Found
      await pageB.goto(`/events/${eventAId}`);
      await expect(pageB.getByText('Event Not Found')).toBeVisible();
      await expect(pageB.getByText('user-a-confidential-payload')).toHaveCount(0);

      await pageB.goto(`/events/${eventAId}/replay`);
      await expect(pageB.getByText('Event Not Found')).toBeVisible();

      // User B calling API routes for User A's project/event is rejected with 404
      const eventGetRes = await contextB.request.get(`/api/v1/events/${eventAId}`);
      expect(eventGetRes.status()).toBe(404);

      const attemptsGetRes = await contextB.request.get(`/api/v1/events/${eventAId}/attempts`);
      expect(attemptsGetRes.status()).toBe(404);

      const replayPostRes = await contextB.request.post(`/api/v1/events/${eventAId}/replay`, {
        headers: { origin: E2E_WEB_URL },
        data: { destinationUrl: 'http://localhost:9999/hook' },
      });
      expect(replayPostRes.status()).toBe(404);

      const deleteRes = await contextB.request.delete(`/api/v1/events/${eventAId}`, {
        headers: { origin: E2E_WEB_URL },
      });
      expect(deleteRes.status()).toBe(404);

      const listProjectEventsRes = await contextB.request.get(
        `/api/v1/projects/${projectAId}/events`,
      );
      expect(listProjectEventsRes.status()).toBe(404);

      // User B signs out from Settings and is redirected to /login; /overview requires auth
      await pageB.goto('/settings');
      await expect(pageB.getByRole('heading', { name: 'Settings' })).toBeVisible();
      await pageB.getByRole('main').getByRole('button', { name: 'Sign out' }).click();
      await pageB.waitForURL('**/login');

      await pageB.goto('/overview');
      await pageB.waitForURL('**/login');
    } finally {
      await contextA.close();
      await contextB.close();
    }
  });
});
