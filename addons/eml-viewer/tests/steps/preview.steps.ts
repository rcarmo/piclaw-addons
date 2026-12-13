import { expect } from '../../../../tests/addon-e2e/support/world';
import type { StepDefinition } from '../../../../tests/addon-e2e/support/gherkin-runner';

const html = `<!doctype html><html><head><style>
  .message { color: #333; }
  .eml-headers { color: #333; }
</style></head><body><p class="message">HTML email fixture</p></body></html>`;
const plain = 'First line\r\nSecond line';

export const steps: StepDefinition[] = [
  {
    pattern: 'the browser is in dark mode',
    handler: async ({ page }) => { await page.emulateMedia({ colorScheme: 'dark' }); },
  },
  {
    pattern: /^I preview the (HTML|plain text) email fixture$/,
    handler: async ({ page }, kind) => {
      const isHtml = kind === 'HTML';
      const body = [
        'From: sender@example.test',
        'Subject: Contrast fixture',
        `Content-Type: text/${isHtml ? 'html' : 'plain'}; charset=utf-8`,
        '',
        isHtml ? html : plain,
      ].join('\r\n');
      const filename = isHtml ? 'html-contrast.eml' : 'plain-contrast.eml';
      const uploaded = await page.request.post('/media/upload', {
        multipart: { file: { name: filename, mimeType: 'message/rfc822', buffer: Buffer.from(body) } },
      });
      expect(uploaded.ok(), `POST /media/upload: HTTP ${uploaded.status()}`).toBe(true);
      const { id } = await uploaded.json();
      expect(id).toBeGreaterThan(0);
      const response = await page.goto(`/eml-viewer/?media=${id}&name=${filename}`);
      expect(response?.status()).toBe(200);
      await expect(page.locator('.eml-headers')).toContainText('Contrast fixture');
    },
  },
  {
    pattern: 'the email body has a readable light canvas and the headers stay dark',
    handler: async ({ page }) => {
      await expect(page.locator('iframe.html-body')).toHaveAttribute('sandbox', '');
      const email = page.frameLocator('iframe.html-body');
      await expect(email.locator('.message')).toHaveText('HTML email fixture');
      await expect(email.locator('.message')).toHaveCSS('color', 'rgb(51, 51, 51)');
      await expect(email.locator('body')).toHaveCSS('background-color', 'rgb(255, 255, 255)');
      await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(13, 17, 23)');
      await expect(page.locator('.eml-headers')).toHaveCSS('color', 'rgb(139, 148, 158)');
    },
  },
  {
    pattern: 'the plain text body stays readable on the dark canvas',
    handler: async ({ page }) => {
      await expect(page.locator('iframe.html-body')).toHaveCount(0);
      await expect(page.locator('.body')).toHaveText('First line Second line');
      await expect(page.locator('.body')).toHaveCSS('white-space', 'pre-wrap');
      await expect(page.locator('.body')).toHaveCSS('color', 'rgb(201, 209, 217)');
      await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(13, 17, 23)');
    },
  },
];
