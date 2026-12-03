import type { BookingPayload } from '@/components/booking/types'

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const PHONE_FR = /^(?:(?:\+|00)33|0)\s?[1-9](?:[\s.-]?\d{2}){4}$/

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isValidDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false

  const date = new Date(`${value}T00:00:00.000Z`)
  return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value
}

function isExtra(value: unknown): value is BookingPayload['extra'] {
  if (!isRecord(value)) return false

  return Object.values(value).every(
    (field) => typeof field === 'string' || (typeof field === 'number' && Number.isFinite(field)),
  )
}

function isBookingPayload(value: unknown): value is BookingPayload {
  if (!isRecord(value)) return false

  return (
    typeof value.site === 'string' &&
    value.site.trim().length > 0 &&
    typeof value.service === 'string' &&
    isValidDate(typeof value.date === 'string' ? value.date : '') &&
    typeof value.slot === 'string' &&
    value.slot.trim().length > 0 &&
    typeof value.name === 'string' &&
    value.name.trim().length >= 2 &&
    typeof value.email === 'string' &&
    EMAIL.test(value.email.trim()) &&
    typeof value.phone === 'string' &&
    PHONE_FR.test(value.phone.trim()) &&
    typeof value.message === 'string' &&
    isExtra(value.extra) &&
    value.consent === true &&
    typeof value.submittedAt === 'string' &&
    !Number.isNaN(Date.parse(value.submittedAt))
  )
}

export async function POST(request: Request) {
  const contentType = request.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase()

  if (contentType !== 'application/json') {
    return Response.json({ error: 'Content-Type doit être application/json.' }, { status: 415 })
  }

  let payload: unknown
  try {
    payload = await request.json()
  } catch (error) {
    if (error instanceof SyntaxError) {
      return Response.json({ error: 'Le corps de la demande doit être un JSON valide.' }, { status: 400 })
    }

    throw error
  }

  if (!isBookingPayload(payload)) {
    return Response.json({ error: 'Les informations de réservation sont invalides.' }, { status: 400 })
  }

  return Response.json(
    {
      ok: true,
      demo: true,
      message: 'Demande reçue par le webhook de démonstration. Aucune réservation n’a été enregistrée.',
    },
    { headers: { 'Cache-Control': 'no-store' } },
  )
}
