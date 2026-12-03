import { expect, test } from '@playwright/test'

test.describe('Frontend', () => {
  test('shows the booking module on the homepage', async ({ page }) => {
    await page.goto('http://localhost:3000')

    await expect(page).toHaveTitle(/Payload Blank Template/)
    await expect(
      page.getByRole('heading', { name: 'Réservation', level: 2 }),
    ).toBeVisible()
  })
})
