import * as migration_20261203_153412_booking_payload from './20261203_153412_booking_payload';
import * as migration_20261203_153942_booking_enable_toggle from './20261203_153942_booking_enable_toggle';
import * as migration_20261204_085210_booking_form_toggles from './20261204_085210_booking_form_toggles';
import * as migration_20261204_093613_booking_payment from './20261204_093613_booking_payment';
import * as migration_20261204_104200_stripe_credentials_in_payload from './20261204_104200_stripe_credentials_in_payload';
import * as migration_20261204_120915_stripe_connect from './20261204_120915_stripe_connect';
import * as migration_20261204_122107_stripe_connect_admin_settings from './20261204_122107_stripe_connect_admin_settings';
import * as migration_20261204_123548_booking_appointment_mode from './20261204_123548_booking_appointment_mode';
import * as migration_20261217_102716_booking_exceptions from './20261217_102716_booking_exceptions';

export const migrations = [
  {
    up: migration_20261203_153412_booking_payload.up,
    down: migration_20261203_153412_booking_payload.down,
    name: '20261203_153412_booking_payload',
  },
  {
    up: migration_20261203_153942_booking_enable_toggle.up,
    down: migration_20261203_153942_booking_enable_toggle.down,
    name: '20261203_153942_booking_enable_toggle',
  },
  {
    up: migration_20261204_085210_booking_form_toggles.up,
    down: migration_20261204_085210_booking_form_toggles.down,
    name: '20261204_085210_booking_form_toggles',
  },
  {
    up: migration_20261204_093613_booking_payment.up,
    down: migration_20261204_093613_booking_payment.down,
    name: '20261204_093613_booking_payment',
  },
  {
    up: migration_20261204_104200_stripe_credentials_in_payload.up,
    down: migration_20261204_104200_stripe_credentials_in_payload.down,
    name: '20261204_104200_stripe_credentials_in_payload',
  },
  {
    up: migration_20261204_120915_stripe_connect.up,
    down: migration_20261204_120915_stripe_connect.down,
    name: '20261204_120915_stripe_connect',
  },
  {
    up: migration_20261204_122107_stripe_connect_admin_settings.up,
    down: migration_20261204_122107_stripe_connect_admin_settings.down,
    name: '20261204_122107_stripe_connect_admin_settings',
  },
  {
    up: migration_20261204_123548_booking_appointment_mode.up,
    down: migration_20261204_123548_booking_appointment_mode.down,
    name: '20261204_123548_booking_appointment_mode',
  },
  {
    up: migration_20261217_102716_booking_exceptions.up,
    down: migration_20261217_102716_booking_exceptions.down,
    name: '20261217_102716_booking_exceptions'
  },
];
