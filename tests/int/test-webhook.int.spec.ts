import { describe, expect, it } from 'vitest'
import { POST } from '../../src/app/test-webhook/route'

const payload = {
  site: 'localhost',
  service: 'p1',
  date: '2027-01-14',
  slot: '09:00',
  name: 'Marie Martin',
  email: 'marie@example.com',
  phone: '0612345678',
  message: '',
  extra: {},
  consent: true,
  submittedAt: '2027-01-10T09:12:00.000Z',
}

function jsonRequest(body: string, contentType = 'application/json') {
  return new Request('http://localhost/test-webhook', {
    method: 'POST',
    headers: { 'Content-Type': contentType },
    body,
  })
}

describe('demo booking webhook', () => {
  it('accepts a valid booking request without saving it', async () => {
    const response = await POST(jsonRequest(JSON.stringify(payload)))

    expect(response.status).toBe(200)
    await expect(response.json()).resolves.toMatchObject({ ok: true, demo: true })
  })

  it('rejects invalid booking details', async () => {
    const response = await POST(
      jsonRequest(JSON.stringify({ ...payload, consent: false })),
    )

    expect(response.status).toBe(400)
  })

  it('rejects malformed JSON', async () => {
    const response = await POST(jsonRequest('{'))

    expect(response.status).toBe(400)
  })

  it('requires a JSON content type', async () => {
    const response = await POST(jsonRequest(JSON.stringify(payload), 'text/plain'))

    expect(response.status).toBe(415)
  })
})
