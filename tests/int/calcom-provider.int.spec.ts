import { createElement } from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BookingConfig } from '../../src/components/booking/types'

const { getCalApiMock, calApiMock } = vi.hoisted(() => ({
  getCalApiMock: vi.fn(),
  calApiMock: vi.fn(),
}))

vi.mock('@calcom/embed-react', async () => {
  const React = await import('react')

  return {
    default: ({
      calLink,
      calOrigin,
      namespace,
      config,
    }: {
      calLink: string
      calOrigin?: string
      namespace?: string
      config?: Record<string, string>
    }) =>
      React.createElement('div', {
        'data-testid': 'cal-inline',
        'data-cal-link': calLink,
        'data-cal-origin': calOrigin,
        'data-cal-namespace': namespace,
        'data-cal-layout': config?.layout,
        'data-cal-slots-view': config?.useSlotsViewOnSmallScreen,
        'data-cal-config': JSON.stringify(config),
      }),
    getCalApi: getCalApiMock,
  }
})

import Booking from '../../src/components/booking/Booking'

const calLink = 'coach/exemple'
const origin = 'https://cal.example.com'

function makeConfig(
  display: 'inline' | 'popup',
  onEvent?: BookingConfig['onEvent'],
  collectAppointmentDetails = false,
): BookingConfig {
  return {
    provider: 'calcom',
    privacyUrl: '/confidentialite',
    calcom: {
      calLink,
      origin,
      display,
      buttonLabel: 'Choisir un créneau',
      ...(collectAppointmentDetails && { collectAppointmentDetails }),
      ...(display === 'inline' && {
        namespace: '30min',
        forwardQueryParams: true,
        layout: 'month_view' as const,
        hideEventTypeDetails: false,
        useSlotsViewOnSmallScreen: true,
      }),
    },
    onEvent,
  }
}

describe('Cal.com booking provider', () => {
  afterEach(() => cleanup())

  beforeEach(() => {
    getCalApiMock.mockReset().mockResolvedValue(calApiMock)
    calApiMock.mockReset().mockImplementation(() => undefined)
    Object.defineProperty(window, 'Cal', {
      configurable: true,
      value: Object.assign(calApiMock, { config: {} }),
    })
  })

  it('renders the inline calendar with its configured link and origin', async () => {
    render(createElement(Booking, { config: makeConfig('inline') }))

    const calendar = await screen.findByTestId('cal-inline')
    expect(calendar.getAttribute('data-cal-link')).toBe(calLink)
    expect(calendar.getAttribute('data-cal-origin')).toBe(origin)
    expect(calendar.getAttribute('data-cal-namespace')).toBe('30min')
    expect(calendar.getAttribute('data-cal-layout')).toBe('month_view')
    expect(calendar.getAttribute('data-cal-slots-view')).toBe('true')
    await waitFor(() => {
      expect(getCalApiMock).toHaveBeenCalledWith({ namespace: '30min' })
      expect(calApiMock).toHaveBeenCalledWith('ui', {
        layout: 'month_view',
        hideEventTypeDetails: false,
      })
    })
    expect(window.Cal.config?.forwardQueryParams).toBe(true)
  })

  it('requires a home address and forwards appointment details to Cal.com', async () => {
    render(
      createElement(Booking, {
        config: makeConfig('inline', undefined, true),
      }),
    )

    const mode = screen.getByRole('combobox', { name: /Mode de rendez-vous/ })
    expect(screen.queryByRole('textbox', { name: /Adresse du rendez-vous/ })).toBeNull()
    fireEvent.change(mode, { target: { value: 'domicile' } })
    expect(screen.getByRole('textbox', { name: /Adresse du rendez-vous/ })).toBeTruthy()
    fireEvent.click(screen.getByRole('checkbox'))
    fireEvent.click(screen.getByRole('button', { name: 'Continuer vers le calendrier' }))

    expect(await screen.findByText('Veuillez saisir l’adresse du rendez-vous.')).toBeTruthy()
    expect(screen.queryByTestId('cal-inline')).toBeNull()

    fireEvent.change(screen.getByRole('textbox', { name: /Adresse du rendez-vous/ }), {
      target: { value: '10 rue des Fleurs, 75001 Paris' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Continuer vers le calendrier' }))

    const calendar = await screen.findByTestId('cal-inline')
    const configText = calendar.getAttribute('data-cal-config')
    if (!configText) throw new Error('The Cal.com embed config is missing.')
    const embedConfig = JSON.parse(configText) as Record<string, string>
    expect(embedConfig).toMatchObject({
      'metadata[appointmentMode]': 'domicile',
      'metadata[appointmentAddress]': '10 rue des Fleurs, 75001 Paris',
      notes: expect.stringContaining('Adresse du rendez-vous : 10 rue des Fleurs, 75001 Paris'),
    })
    expect(JSON.parse(embedConfig.location)).toEqual({
      value: 'attendeeInPerson',
      optionValue: '10 rue des Fleurs, 75001 Paris',
    })
  })

  it('loads the popup on click and reports booking success', async () => {
    const onEvent = vi.fn()
    render(createElement(Booking, { config: makeConfig('popup', onEvent) }))

    expect(getCalApiMock).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Choisir un créneau' }))

    await waitFor(() => {
      expect(calApiMock).toHaveBeenCalledWith('modal', {
        calLink,
        calOrigin: origin,
      })
    })
    expect(calApiMock).toHaveBeenCalledWith('init', { origin })
    expect(onEvent).toHaveBeenCalledWith({ type: 'open', provider: 'calcom' })

    const successSubscription = calApiMock.mock.calls.find(
      ([method, options]) =>
        method === 'on' && options.action === 'bookingSuccessfulV2',
    )
    expect(successSubscription).toBeDefined()
    successSubscription?.[1].callback(new CustomEvent('bookingSuccessfulV2'))
    expect(onEvent).toHaveBeenCalledWith({ type: 'success', provider: 'calcom' })
  })

  it('shows an error when the popup SDK cannot be loaded', async () => {
    const onEvent = vi.fn()
    getCalApiMock.mockRejectedValueOnce(new Error('Network unavailable'))
    render(createElement(Booking, { config: makeConfig('popup', onEvent) }))

    fireEvent.click(screen.getByRole('button', { name: 'Choisir un créneau' }))

    const error = await screen.findByRole('alert')
    expect(error.textContent).toContain('Le calendrier Cal.com n’a pas pu être chargé')
    expect(onEvent).toHaveBeenCalledWith({ type: 'error', provider: 'calcom' })
  })
})
