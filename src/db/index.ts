import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema.ts';

declare global {
  var _postgresPool: Pool | undefined;
  var _schemaReadyPromise: Promise<void> | undefined;
}

export function isDatabaseConfigured(): boolean {
  return Boolean(
    process.env['DATABASE_URL']?.trim() ||
      (process.env['SQL_HOST']?.trim() && process.env['SQL_DB_NAME']?.trim()),
  );
}

export const createPool = () => {
  if (!global._postgresPool) {
    const databaseUrl = process.env['DATABASE_URL']?.trim();
    if (databaseUrl) {
      const isLocal = /localhost|127\.0\.0\.1/i.test(databaseUrl);
      global._postgresPool = new Pool({
        connectionString: databaseUrl,
        ssl: isLocal ? false : { rejectUnauthorized: false },
        max: 5,
        connectionTimeoutMillis: 15000,
      });
    } else {
      global._postgresPool = new Pool({
        host: process.env['SQL_HOST'],
        user: process.env['SQL_USER'],
        password: process.env['SQL_PASSWORD'],
        database: process.env['SQL_DB_NAME'],
        max: 10,
        connectionTimeoutMillis: 15000,
      });
    }

    global._postgresPool.on('error', (err) => {
      console.error('Unexpected error on idle SQL pool client:', err);
    });
  }
  return global._postgresPool;
};

const pool = createPool();
export const db = drizzle(pool, { schema });

export async function ensureDatabaseSchema(): Promise<void> {
  if (!process.env['DATABASE_URL']?.trim()) {
    return;
  }
  if (!global._schemaReadyPromise) {
    global._schemaReadyPromise = (async () => {
      await pool.query(`
        CREATE TABLE IF NOT EXISTS users (
          id SERIAL PRIMARY KEY,
          uid TEXT NOT NULL UNIQUE,
          email TEXT NOT NULL UNIQUE,
          display_name TEXT NOT NULL DEFAULT '',
          role TEXT NOT NULL DEFAULT 'viewer',
          created_at TIMESTAMP NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMP NOT NULL DEFAULT NOW()
        );

        CREATE TABLE IF NOT EXISTS role_invites (
          id SERIAL PRIMARY KEY,
          email TEXT NOT NULL UNIQUE,
          role TEXT NOT NULL DEFAULT 'viewer',
          note TEXT NOT NULL DEFAULT '',
          created_at TIMESTAMP NOT NULL DEFAULT NOW()
        );

        CREATE TABLE IF NOT EXISTS rolling_shifts (
          id SERIAL PRIMARY KEY,
          shift_date TEXT NOT NULL,
          product_size TEXT NOT NULL,
          start_time TEXT NOT NULL,
          end_time TEXT NOT NULL,
          slot_duration_min INTEGER NOT NULL DEFAULT 60,
          charge_type TEXT NOT NULL DEFAULT 'Both',
          initial_billet_weight_kg NUMERIC(10, 2) NOT NULL DEFAULT 120.00,
          billet_ft NUMERIC(6, 2) NOT NULL DEFAULT 5.00,
          hot_burning_loss_pct NUMERIC(6, 3) NOT NULL DEFAULT 1.500,
          reheat_burning_loss_pct NUMERIC(6, 3) NOT NULL DEFAULT 3.000,
          head_tail_loss_kg NUMERIC(10, 2) NOT NULL DEFAULT 2.00,
          cold_shear_loss_pct NUMERIC(6, 3) NOT NULL DEFAULT 1.000,
          notes TEXT NOT NULL DEFAULT '',
          created_by_uid TEXT NOT NULL,
          created_by_email TEXT NOT NULL,
          created_at TIMESTAMP NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMP NOT NULL DEFAULT NOW()
        );

        CREATE TABLE IF NOT EXISTS rolling_hourly_logs (
          id SERIAL PRIMARY KEY,
          shift_id INTEGER NOT NULL REFERENCES rolling_shifts(id) ON DELETE CASCADE,
          slot_order INTEGER NOT NULL,
          time_slot TEXT NOT NULL,
          counter_reading INTEGER,
          hourly_pcs INTEGER NOT NULL DEFAULT 0,
          cumulative_pcs INTEGER NOT NULL DEFAULT 0,
          heating_type TEXT NOT NULL DEFAULT 'Hot Charging',
          billet_ft NUMERIC(6, 2),
          billet_weight_kg NUMERIC(10, 2),
          notes TEXT NOT NULL DEFAULT ''
        );

        ALTER TABLE rolling_shifts ADD COLUMN IF NOT EXISTS billet_ft NUMERIC(6, 2) NOT NULL DEFAULT 5.00;
        ALTER TABLE rolling_hourly_logs ADD COLUMN IF NOT EXISTS billet_ft NUMERIC(6, 2);
        ALTER TABLE rolling_hourly_logs ADD COLUMN IF NOT EXISTS billet_weight_kg NUMERIC(10, 2);

        CREATE TABLE IF NOT EXISTS rolling_fault_logs (
          id SERIAL PRIMARY KEY,
          shift_id INTEGER NOT NULL REFERENCES rolling_shifts(id) ON DELETE CASCADE,
          start_time TEXT NOT NULL,
          end_time TEXT NOT NULL,
          category TEXT NOT NULL DEFAULT 'Other',
          description TEXT NOT NULL DEFAULT ''
        );

        CREATE TABLE IF NOT EXISTS steel_heats (
          id SERIAL PRIMARY KEY,
          heat_date TEXT NOT NULL,
          day_bn TEXT NOT NULL DEFAULT '',
          heat_number TEXT NOT NULL,
          patching_life INTEGER NOT NULL DEFAULT 0,
          shift_name TEXT NOT NULL,
          start_time TEXT NOT NULL,
          end_time TEXT NOT NULL,
          duration_min INTEGER NOT NULL,
          billet_ft NUMERIC(6, 2) NOT NULL DEFAULT 5.00,
          field_pcs INTEGER NOT NULL,
          hot_charging_pcs INTEGER NOT NULL DEFAULT 0,
          total_weight_kg NUMERIC(12, 2) NOT NULL,
          burning_loss_pct NUMERIC(6, 3) NOT NULL DEFAULT 1.500,
          electricity_units_total NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
          electricity_kwh_per_mt NUMERIC(10, 2) NOT NULL DEFAULT 0.00,
          chemical_kg_total NUMERIC(10, 2) NOT NULL DEFAULT 0.00,
          chemical_g_per_kg NUMERIC(10, 2) NOT NULL DEFAULT 0.00,
          mal_loss_kg NUMERIC(10, 2) NOT NULL DEFAULT 0.00,
          ladle_return_kg NUMERIC(10, 2) NOT NULL DEFAULT 0.00,
          load_kw NUMERIC(10, 2) NOT NULL DEFAULT 0.00,
          notes TEXT NOT NULL DEFAULT '',
          supervisor TEXT NOT NULL DEFAULT '',
          created_by_uid TEXT NOT NULL,
          created_by_email TEXT NOT NULL,
          created_at TIMESTAMP NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMP NOT NULL DEFAULT NOW()
        );
      `);
    })().catch((err) => {
      global._schemaReadyPromise = undefined;
      throw err;
    });
  }
  await global._schemaReadyPromise;
}
