import { relations } from 'drizzle-orm';
import { integer, numeric, pgTable, serial, text, timestamp } from 'drizzle-orm/pg-core';

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull().unique(),
  displayName: text('display_name').notNull().default(''),
  role: text('role').notNull().default('viewer'), // 'admin' | 'rolling_operator' | 'steel_operator' | 'viewer'
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const roleInvites = pgTable('role_invites', {
  id: serial('id').primaryKey(),
  email: text('email').notNull().unique(),
  role: text('role').notNull().default('viewer'), // 'admin' | 'rolling_operator' | 'steel_operator' | 'viewer'
  note: text('note').notNull().default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const rollingShifts = pgTable('rolling_shifts', {
  id: serial('id').primaryKey(),
  shiftDate: text('shift_date').notNull(), // YYYY-MM-DD
  productSize: text('product_size').notNull(), // e.g., '8 mm', '10 mm', '12 mm', '16 mm'
  startTime: text('start_time').notNull(), // e.g., '7:00 AM'
  endTime: text('end_time').notNull(), // e.g., '11:00 PM'
  slotDurationMin: integer('slot_duration_min').notNull().default(60),
  chargeType: text('charge_type').notNull().default('Both'), // 'Hot Charging' | 'Reheat (বাত্তি)' | 'Both'
  initialBilletWeightKg: numeric('initial_billet_weight_kg', { precision: 10, scale: 2 })
    .notNull()
    .default('120.00'),
  billetFt: numeric('billet_ft', { precision: 6, scale: 2 }).notNull().default('5.00'),
  hotBurningLossPct: numeric('hot_burning_loss_pct', { precision: 6, scale: 3 })
    .notNull()
    .default('1.500'),
  reheatBurningLossPct: numeric('reheat_burning_loss_pct', { precision: 6, scale: 3 })
    .notNull()
    .default('3.000'),
  headTailLossKg: numeric('head_tail_loss_kg', { precision: 10, scale: 2 })
    .notNull()
    .default('2.00'),
  coldShearLossPct: numeric('cold_shear_loss_pct', { precision: 6, scale: 3 })
    .notNull()
    .default('1.000'),
  notes: text('notes').notNull().default(''),
  createdByUid: text('created_by_uid').notNull(),
  createdByEmail: text('created_by_email').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const rollingHourlyLogs = pgTable('rolling_hourly_logs', {
  id: serial('id').primaryKey(),
  shiftId: integer('shift_id')
    .references(() => rollingShifts.id, { onDelete: 'cascade' })
    .notNull(),
  slotOrder: integer('slot_order').notNull(),
  timeSlot: text('time_slot').notNull(),
  counterReading: integer('counter_reading'), // null when slot has no reading
  hourlyPcs: integer('hourly_pcs').notNull().default(0),
  cumulativePcs: integer('cumulative_pcs').notNull().default(0),
  heatingType: text('heating_type').notNull().default('Hot Charging'), // 'Hot Charging' | 'Reheat (বাত্তি)'
  billetFt: numeric('billet_ft', { precision: 6, scale: 2 }),
  billetWeightKg: numeric('billet_weight_kg', { precision: 10, scale: 2 }),
  notes: text('notes').notNull().default(''),
});

export const rollingFaultLogs = pgTable('rolling_fault_logs', {
  id: serial('id').primaryKey(),
  shiftId: integer('shift_id')
    .references(() => rollingShifts.id, { onDelete: 'cascade' })
    .notNull(),
  startTime: text('start_time').notNull(),
  endTime: text('end_time').notNull(),
  category: text('category').notNull().default('Other'), // 'Other' | 'Mechanical' | 'Electrical' | 'Power Outage' | 'Setup'
  description: text('description').notNull().default(''),
});

export const steelHeats = pgTable('steel_heats', {
  id: serial('id').primaryKey(),
  heatDate: text('heat_date').notNull(), // YYYY-MM-DD
  dayBn: text('day_bn').notNull().default(''),
  heatNumber: text('heat_number').notNull(), // e.g., '05', '06', '07', '13'
  patchingLife: integer('patching_life').notNull().default(0),
  shiftName: text('shift_name').notNull(), // 'Day Shift' | 'Night Shift'
  startTime: text('start_time').notNull(), // e.g., '06:00'
  endTime: text('end_time').notNull(), // e.g., '08:20'
  durationMin: integer('duration_min').notNull(),
  billetFt: numeric('billet_ft', { precision: 6, scale: 2 }).notNull().default('5.00'),
  fieldPcs: integer('field_pcs').notNull(),
  hotChargingPcs: integer('hot_charging_pcs').notNull().default(0),
  totalWeightKg: numeric('total_weight_kg', { precision: 12, scale: 2 }).notNull(),
  burningLossPct: numeric('burning_loss_pct', { precision: 6, scale: 3 })
    .notNull()
    .default('1.500'),
  electricityUnitsTotal: numeric('electricity_units_total', { precision: 12, scale: 2 })
    .notNull()
    .default('0.00'),
  electricityKwhPerMt: numeric('electricity_kwh_per_mt', { precision: 10, scale: 2 })
    .notNull()
    .default('0.00'),
  chemicalKgTotal: numeric('chemical_kg_total', { precision: 10, scale: 2 })
    .notNull()
    .default('0.00'),
  chemicalGPerKg: numeric('chemical_g_per_kg', { precision: 10, scale: 2 })
    .notNull()
    .default('0.00'),
  malLossKg: numeric('mal_loss_kg', { precision: 10, scale: 2 }).notNull().default('0.00'),
  ladleReturnKg: numeric('ladle_return_kg', { precision: 10, scale: 2 }).notNull().default('0.00'),
  loadKw: numeric('load_kw', { precision: 10, scale: 2 }).notNull().default('0.00'),
  notes: text('notes').notNull().default(''),
  supervisor: text('supervisor').notNull().default(''),
  createdByUid: text('created_by_uid').notNull(),
  createdByEmail: text('created_by_email').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const rollingShiftsRelations = relations(rollingShifts, ({ many }) => ({
  hourlyLogs: many(rollingHourlyLogs),
  faultLogs: many(rollingFaultLogs),
}));

export const rollingHourlyLogsRelations = relations(rollingHourlyLogs, ({ one }) => ({
  shift: one(rollingShifts, {
    fields: [rollingHourlyLogs.shiftId],
    references: [rollingShifts.id],
  }),
}));

export const rollingFaultLogsRelations = relations(rollingFaultLogs, ({ one }) => ({
  shift: one(rollingShifts, {
    fields: [rollingFaultLogs.shiftId],
    references: [rollingShifts.id],
  }),
}));
