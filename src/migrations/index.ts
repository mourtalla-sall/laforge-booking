import * as migration_20261203_153412_booking_payload from './20261203_153412_booking_payload';
import * as migration_20261203_153942_booking_enable_toggle from './20261203_153942_booking_enable_toggle';
import * as migration_20261204_085210_booking_form_toggles from './20261204_085210_booking_form_toggles';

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
    name: '20261204_085210_booking_form_toggles'
  },
];
