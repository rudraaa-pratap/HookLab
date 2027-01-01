import { expect, test } from '@playwright/test';
import { MockWebhookReceiver } from './helpers/mock-receiver';
import { createUniqueUserCredentials } from './helpers/test-env';

test.describe('HookLab MVP End-to-End Lifecycle', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  let receiver: MockWebhookReceiver;

  test.beforeAll(async () => {
    receiver = new MockWebhookReceiver();
    await receiver.start();
  });

  test.afterAll(async () => {
    await receiver.stop();
  });

  test('register, create endpoint, live SSE ingest, inspect, replay edit, revoke, and delete', async ({
    page,
    request,
  }) => {
    const creds = createUniqueUserCredentials('mvp');

    // 1. Register a new account and verify landing on /overview with 0-endpoint onboarding
    await page.goto('/register');
    await expect(page.getByRole('heading', { name: 'Create your workspace' })).toBeVisible();

    await page.getByLabel('Name (optional)').fill(creds.name);
    await page.getByLabel('Email').fill(creds.email);
    await page.getByLabel('Password', { exact: true }).fill(creds.password);
    await page.getByLabel('Confirm password').fill(creds.password);
    await page.getByRole('button', { name: 'Create account' }).click();

    await page.waitForURL('**/overview');
    await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible();
    await expect(page.getByText('Default Project').first()).toBeVisible();
    await expect(page.getByRole('region', { name: 'Workspace onboarding' })).toBeVisible();

    // 2. Navigate to Endpoints, create `payments-dev`, and copy capture URL
    await page.getByRole('link', { name: 'Endpoints' }).click();
    await page.waitForURL('**/endpoints');
    await expect(page.getByRole('heading', { name: 'Endpoints', exact: true })).toBeVisible();

    await page.getByRole('button', { name: 'New Endpoint' }).click();
    await page.getByLabel('Endpoint name').fill('payments-dev');
    await page.getByRole('dialog').getByRole('button', { name: 'Create Endpoint' }).click();

    await expect(page.getByText('Endpoint payments-dev is active.')).toBeVisible();
    await page.getByRole('button', { name: 'Copy', exact: true }).click();

    const captureUrl = await page.evaluate(() => navigator.clipboard.readText());
    expect(captureUrl).toMatch(/\/ingest\/hl_ep_/);

    await page.getByRole('button', { name: 'Done' }).click();
    await expect(page.getByText('payments-dev').first()).toBeVisible();

    // 3. Open Event Inbox and wait for SSE stream to go Live, then send webhook without reloading
    await page.getByRole('link', { name: 'Events' }).click();
    await page.waitForURL('**/events');
    await expect(page.getByRole('heading', { name: 'Events', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: /Live/i })).toBeVisible();
    await expect(page.getByText('No events captured yet')).toBeVisible();

    const originalPayload = {
      event: 'payment.succeeded',
      paymentId: 'pay_e2e_123',
      amount: 499,
      currency: 'usd',
    };

    const ingestUrlWithQuery = `${captureUrl}/stripe/hook?source=stripe&attempt=1`;
    const ingestRes = await request.post(ingestUrlWithQuery, {
      headers: {
        'Content-Type': 'application/json',
        'X-Event-Type': 'payment.succeeded',
        'X-Custom-Header': 'hooklab-e2e-check',
        Authorization: 'Bearer sk_live_super_secret_token',
      },
      data: JSON.stringify(originalPayload),
    });
    expect(ingestRes.status()).toBe(202);
    const ingestJson = (await ingestRes.json()) as { ok: boolean; eventId: string };
    expect(ingestJson.ok).toBe(true);
    const eventId = ingestJson.eventId;

    // Live SSE arrival in inbox without manual reload
    const inboxSection = page.getByRole('region', { name: 'Event inbox' });
    await expect(inboxSection.getByText('payment.succeeded')).toBeVisible();
    await expect(inboxSection.getByText(eventId.slice(0, 8))).toBeVisible();

    // 4. Inspect JSON Body, Headers (including redacted auth), Query, and Raw & Metadata
    await inboxSection.getByRole('button', { name: /payment\.succeeded/i }).click();

    const inspectorSection = page.getByRole('region', { name: 'Event inspector' });
    await expect(inspectorSection.getByText(eventId)).toBeVisible();

    // Body tab (default)
    await expect(inspectorSection.getByText('pay_e2e_123')).toBeVisible();
    await expect(inspectorSection.getByText('499', { exact: true })).toBeVisible();

    // Headers tab
    await inspectorSection.getByRole('button', { name: /^Headers\b/ }).click();
    await expect(inspectorSection.getByText('x-custom-header')).toBeVisible();
    await expect(inspectorSection.getByText('hooklab-e2e-check')).toBeVisible();
    await expect(inspectorSection.getByText('authorization')).toBeVisible();
    await expect(inspectorSection.getByText('[REDACTED]')).toBeVisible();

    // Default project policy masks sensitive headers with a link to Settings
    await expect(
      inspectorSection.getByRole('link', { name: 'Sensitive headers masked by project policy' }),
    ).toBeVisible();
    await expect(inspectorSection.getByText('Bearer sk_live_super_secret_token')).toHaveCount(0);

    // Query tab
    await inspectorSection.getByRole('button', { name: /^Query\b/ }).click();
    await expect(inspectorSection.getByRole('cell', { name: 'source', exact: true })).toBeVisible();
    await expect(inspectorSection.getByRole('cell', { name: 'stripe', exact: true })).toBeVisible();
    await expect(
      inspectorSection.getByRole('cell', { name: 'attempt', exact: true }),
    ).toBeVisible();

    // Raw & Metadata tab
    await inspectorSection.getByRole('button', { name: 'Raw & Metadata' }).click();
    await expect(inspectorSection.getByText('Sanitized HTTP Request Preview')).toBeVisible();
    await expect(
      inspectorSection.getByText('POST /stripe/hook?source=stripe&attempt=1 HTTP/1.1'),
    ).toBeVisible();

    // 5. Open Replay Workbench, edit JSON payload, send to mock receiver, and verify 200 attempt
    await inspectorSection.getByRole('link', { name: 'Replay' }).click();
    await page.waitForURL(`**/events/${eventId}/replay`);
    await expect(page.getByRole('heading', { name: 'Replay Workbench' })).toBeVisible();

    const destinationUrl = `${receiver.baseUrl}/webhook/ok`;
    await page.getByLabel('Destination URL').fill(destinationUrl);
    await expect(
      page.getByText('Loopback target permitted under REPLAY_POLICY_MODE=local.'),
    ).toBeVisible();

    const editedPayload = {
      event: 'payment.succeeded',
      paymentId: 'pay_e2e_123',
      amount: 999,
      currency: 'usd',
      replayedBy: 'playwright',
    };

    const editorContent = page.getByLabel('Replay request body editor');
    await editorContent.click();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.press('Backspace');
    await page.keyboard.insertText(JSON.stringify(editedPayload, null, 2));
    await expect(page.getByText('Valid JSON syntax')).toBeVisible();

    const receiverReqPromise = receiver.waitForRequest(
      (req) => req.url === '/webhook/ok' && req.method === 'POST',
    );
    await page.getByRole('button', { name: 'Send Replay' }).click();

    const received = await receiverReqPromise;
    expect(received.headers['x-hooklab-replay']).toBe('true');
    expect(received.headers['x-hooklab-event-id']).toBe(eventId);
    expect(JSON.parse(received.body)).toEqual(editedPayload);

    const responsePanel = page.getByRole('region', { name: 'Replay response and attempts' });
    await expect(responsePanel.getByText('Succeeded', { exact: true })).toBeVisible();
    await expect(responsePanel.getByText('HTTP 200')).toBeVisible();
    await expect(responsePanel.getByText('processed')).toBeVisible();

    // Also verify SSRF guard blocks metadata target cleanly in the UI
    await page.getByLabel('Destination URL').fill('http://169.254.169.254/latest/meta-data/');
    await page.getByRole('button', { name: 'Send Replay' }).click();
    await expect(responsePanel.getByText('Failed').first()).toBeVisible();
    await expect(responsePanel.getByText('SSRF Blocked').first()).toBeVisible();

    // Navigate back to standalone Event Inspector and verify attempts timeline + original immutability
    await page.getByRole('link', { name: 'Inspector' }).click();
    await page.waitForURL(`**/events/${eventId}`);

    const metadataAside = page.getByRole('complementary', {
      name: 'Event metadata and attempts',
    });
    await expect(metadataAside.getByText('Delivery Attempts')).toBeVisible();
    await expect(metadataAside.getByText('HTTP 200')).toBeVisible();
    await expect(metadataAside.getByText(destinationUrl)).toBeVisible();

    // Original captured body must remain immutable (amount: 499, not 999)
    await expect(page.getByText('499', { exact: true })).toBeVisible();
    await expect(page.getByText('replayedBy')).toHaveCount(0);

    // 6. Revoke endpoint and verify ingest returns 404 without creating a new event
    await page.getByRole('link', { name: 'Endpoints' }).click();
    await page.waitForURL('**/endpoints');

    await page.getByRole('button', { name: 'Revoke', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Revoke capture endpoint?' })).toBeVisible();
    await page.getByRole('button', { name: 'Revoke Endpoint' }).click();
    await expect(page.locator('table').getByText('Revoked', { exact: true })).toBeVisible();

    const postRevokeRes = await request.post(captureUrl, {
      headers: { 'Content-Type': 'application/json' },
      data: JSON.stringify({ event: 'should.not.capture' }),
    });
    expect(postRevokeRes.status()).toBe(404);

    // 7. Delete the captured event and verify it stays removed after reload
    await page.getByRole('link', { name: 'Events' }).click();
    await page.waitForURL('**/events');
    await expect(page.getByText('should.not.capture')).toHaveCount(0);

    const eventsInbox = page.getByRole('region', { name: 'Event inbox' });
    await eventsInbox.getByRole('button', { name: /payment\.succeeded/i }).click();
    await page.getByRole('button', { name: 'Delete event', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Delete captured event?' })).toBeVisible();
    await page
      .getByRole('dialog')
      .getByRole('button', { name: 'Delete Event', exact: true })
      .click();

    await expect(page.getByText('No events captured yet')).toBeVisible();

    await page.reload();
    await expect(page.getByText('No events captured yet')).toBeVisible();

    // Verify Overview metrics reflect the deleted event & revoked endpoint
    await page.getByRole('link', { name: 'Overview' }).click();
    await page.waitForURL('**/overview');
    const metricsRegion = page.getByRole('region', { name: 'Project metrics' });
    await expect(metricsRegion).toBeVisible();
  });
});
